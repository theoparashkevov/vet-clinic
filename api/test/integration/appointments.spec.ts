import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Appointments Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{
    token: string;
    userId: string;
    patientId: string;
    ownerId: string;
  }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `appt-${Date.now()}-${Math.random()}@test.com`;
    const user = await prisma.user.create({
      data: {
        name: 'Dr. Calendar',
        email,
        passwordHash: hashPassword('calendarpass123'),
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
      .send({ email, password: 'calendarpass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Calendar Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Spot', species: 'dog', ownerId: owner.id },
    });

    return {
      token: loginRes.body.token,
      userId: user.id,
      patientId: patient.id,
      ownerId: owner.id,
    };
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

  it('creates, checks overlap and slots, updates, and cancels appointments', async () => {
    const { token, userId, patientId, ownerId } = await seedAndLogin();

    const start = new Date(2027, 0, 15, 10, 0, 0);
    const end = new Date(2027, 0, 15, 10, 30, 0);

    const createRes = await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        doctorId: userId,
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        reason: 'Annual exam',
        room: '1',
      })
      .expect(201);

    const appointmentId = createRes.body.data.id;
    expect(createRes.body.data.status.toLowerCase()).toBe('scheduled');
    expect(createRes.body.data.patient.id).toBe(patientId);

    await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        doctorId: userId,
        startsAt: new Date(2027, 0, 15, 10, 15, 0).toISOString(),
        endsAt: new Date(2027, 0, 15, 10, 45, 0).toISOString(),
      })
      .expect(409);

    await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        startsAt: end.toISOString(),
        endsAt: start.toISOString(),
      })
      .expect(400);

    const slotsRes = await request(app.getHttpServer())
      .get(`/v1/appointments/slots?date=2027-01-15&doctorId=${userId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(slotsRes.body.date).toBe('2027-01-15');
    expect(slotsRes.body.slots.length).toBe(17);
    expect(slotsRes.body.slots).not.toContain(start.toISOString());

    const listRes = await request(app.getHttpServer())
      .get(`/v1/appointments?patientId=${patientId}&date=2027-01-15`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(1);
    expect(listRes.body.data[0].id).toBe(appointmentId);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'arrived' })
      .expect(200);

    expect(updateRes.body.data.status).toBe('arrived');

    const cancelRes = await request(app.getHttpServer())
      .delete(`/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cancellationReason: 'Owner called to cancel' })
      .expect(200);

    expect(cancelRes.body.data.status).toBe('cancelled');
    expect(cancelRes.body.data.cancelledAt).toBeTruthy();

    await request(app.getHttpServer())
      .delete(`/v1/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(409);

    const slotsAfterCancelRes = await request(app.getHttpServer())
      .get(`/v1/appointments/slots?date=2027-01-15&doctorId=${userId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(slotsAfterCancelRes.body.slots.length).toBe(18);
    expect(slotsAfterCancelRes.body.slots).toContain(start.toISOString());
  });

  it('rejects invalid status and unknown ids', async () => {
    const { token, userId, patientId, ownerId } = await seedAndLogin();

    const created = await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        doctorId: userId,
        startsAt: '2027-01-16T10:00:00.000Z',
        endsAt: '2027-01-16T10:30:00.000Z',
      })
      .expect(201);

    await request(app.getHttpServer())
      .put(`/v1/appointments/${created.body.data.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'booked' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/v1/appointments/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/appointments/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/appointments').expect(401);
    await request(app.getHttpServer()).get('/v1/appointments/slots?date=2027-01-15').expect(401);
  });
});
