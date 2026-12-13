import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Reminders Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{
    token: string;
    userId: string;
    patientId: string;
  }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `reminders-${Date.now()}-${Math.random()}@test.com`;
    const user = await prisma.user.create({
      data: {
        name: 'Dr. Remind',
        email,
        passwordHash: hashPassword('remindpass123'),
        isSuperAdmin: false,
        userRoles: {
          create: {
            role: { connect: { name: 'doctor' } },
          },
        },
      },
    });

    const loginRes = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email, password: 'remindpass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Remind Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Mittens', species: 'cat', ownerId: owner.id },
    });

    return {
      token: loginRes.body.token,
      userId: user.id,
      patientId: patient.id,
    };
  }

  function isoDaysFromNow(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  beforeAll(async () => {
    prisma = new PrismaClient();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.setGlobalPrefix('v1', {
      exclude: [{ path: 'health', method: RequestMethod.GET }],
    });

    const auditLogInterceptor = app.get(AuditLogInterceptor);
    app.useGlobalInterceptors(auditLogInterceptor);

    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('creates, lists, completes and deletes reminders', async () => {
    const { token, userId, patientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        type: 'recheck',
        title: 'Recheck in 2 weeks',
        dueDate: isoDaysFromNow(-2),
        priority: 'high',
        assignedTo: userId,
      })
      .expect(201);

    expect(createRes.body.patientId).toBe(patientId);
    expect(createRes.body.status).toBe('pending');
    expect(createRes.body.priority).toBe('high');
    const reminderId = createRes.body.id;

    const futureRes = await request(app.getHttpServer())
      .post('/v1/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        type: 'lab_results',
        title: 'Check lab results',
        dueDate: isoDaysFromNow(5),
      })
      .expect(201);

    expect(futureRes.body.priority).toBe('normal');
    expect(futureRes.body.assignedTo).toBe(userId);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/reminders?patientId=${patientId}&status=pending`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(2);

    const overdueRes = await request(app.getHttpServer())
      .get('/v1/reminders/overdue')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(overdueRes.body.data.length).toBe(1);
    expect(overdueRes.body.data[0].id).toBe(reminderId);

    const myRes = await request(app.getHttpServer())
      .get('/v1/reminders/my-reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(myRes.body.all.length).toBe(2);
    expect(myRes.body.overdue.length).toBe(1);

    const statsRes = await request(app.getHttpServer())
      .get('/v1/reminders/stats')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(statsRes.body.totalPending).toBe(2);
    expect(statsRes.body.overdue).toBe(1);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/reminders/${reminderId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.id).toBe(reminderId);

    const completeRes = await request(app.getHttpServer())
      .post(`/v1/reminders/${reminderId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(completeRes.body.status).toBe('completed');

    const listAfterRes = await request(app.getHttpServer())
      .get(`/v1/reminders?patientId=${patientId}&status=completed`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listAfterRes.body.meta.total).toBe(1);

    await request(app.getHttpServer())
      .delete(`/v1/reminders/${reminderId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/reminders/${reminderId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('creates a reminder from an appointment', async () => {
    const { token, userId, patientId } = await seedAndLogin();

    const appointment = await prisma.appointment.create({
      data: {
        patientId,
        ownerId: (await prisma.patient.findUnique({ where: { id: patientId } }))!.ownerId,
        doctorId: userId,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 30 * 60 * 1000),
        reason: 'Annual checkup',
      },
    });

    const res = await request(app.getHttpServer())
      .post(`/v1/reminders/from-appointment/${appointment.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'surgery_followup',
        title: 'Post-op check',
        dueDate: isoDaysFromNow(7),
      })
      .expect(201);

    expect(res.body.patientId).toBe(patientId);
    expect(res.body.appointmentId).toBe(appointment.id);
    expect(res.body.assignedTo).toBe(userId);
    expect(res.body.status).toBe('pending');

    await request(app.getHttpServer())
      .post('/v1/reminders/from-appointment/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'recheck', title: 'X', dueDate: isoDaysFromNow(1) })
      .expect(404);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, patientId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        type: 'unknown_type',
        title: 'X',
        dueDate: isoDaysFromNow(1),
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'recheck', title: 'X', dueDate: isoDaysFromNow(1) })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/reminders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId: 'nonexistent',
        type: 'recheck',
        title: 'X',
        dueDate: isoDaysFromNow(1),
      })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/reminders/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/reminders/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'X' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/reminders/nonexistent/complete')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/reminders').expect(401);
    await request(app.getHttpServer()).get('/v1/reminders/overdue').expect(401);
    await request(app.getHttpServer()).get('/v1/reminders/my-reminders').expect(401);
  });
});
