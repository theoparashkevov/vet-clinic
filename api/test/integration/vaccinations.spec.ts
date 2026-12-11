import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Vaccinations Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `vax-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Dr. Vax',
        email,
        passwordHash: hashPassword('vaxpass123'),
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
      .send({ email, password: 'vaxpass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Vax Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Fluffy', species: 'dog', ownerId: owner.id },
    });

    return { token: loginRes.body.token, patientId: patient.id };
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

  function isoDaysFromNow(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  it('creates, lists, summarizes, updates and deletes vaccinations', async () => {
    const { token, patientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/vaccinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        name: 'Rabies',
        type: 'core',
        administeredAt: isoDaysFromNow(-365),
        dueDate: isoDaysFromNow(60),
        batchNumber: 'B-123',
        veterinarian: 'Dr. Vax',
      })
      .expect(201);

    expect(createRes.body.data.patientId).toBe(patientId);
    expect(createRes.body.data.name).toBe('Rabies');
    expect(createRes.body.data.status).toBe('current');
    expect(createRes.body.data.batchNumber).toBe('B-123');
    const vaxId = createRes.body.data.id;

    await request(app.getHttpServer())
      .post('/v1/vaccinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        name: 'Distemper',
        type: 'core',
        administeredAt: isoDaysFromNow(-300),
        dueDate: isoDaysFromNow(10),
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/v1/vaccinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        name: 'Leptospirosis',
        type: 'non-core',
        administeredAt: isoDaysFromNow(-400),
        dueDate: isoDaysFromNow(-5),
      })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/vaccinations?patientId=${patientId}&limit=2&page=2`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(3);
    expect(listRes.body.meta.page).toBe(2);
    expect(listRes.body.meta.limit).toBe(2);
    expect(listRes.body.data.length).toBe(1);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/vaccinations/${vaxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.id).toBe(vaxId);
    expect(getRes.body.data.status).toBe('current');

    const statusRes = await request(app.getHttpServer())
      .get(`/v1/vaccinations/patients/${patientId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(statusRes.body.status).toBe('overdue');
    expect(statusRes.body.summary).toEqual({
      current: 1,
      dueSoon: 1,
      overdue: 1,
      total: 3,
    });
    expect(statusRes.body.vaccinations.length).toBe(3);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/vaccinations/${vaxId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Booster given', dueDate: isoDaysFromNow(365) })
      .expect(200);

    expect(updateRes.body.data.notes).toBe('Booster given');
    expect(updateRes.body.data.status).toBe('current');

    await request(app.getHttpServer())
      .delete(`/v1/vaccinations/${vaxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/vaccinations/${vaxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, patientId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/vaccinations')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, name: 'Rabies', type: 'core', administeredAt: isoDaysFromNow(-1) })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/vaccinations')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId: 'nonexistent',
        name: 'Rabies',
        type: 'core',
        administeredAt: isoDaysFromNow(-1),
        dueDate: isoDaysFromNow(365),
      })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/vaccinations/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/vaccinations/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Rabies' })
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/vaccinations/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('reports an empty patient as current with zero counts', async () => {
    const { token } = await seedAndLogin();

    const res = await request(app.getHttpServer())
      .get('/v1/vaccinations/patients/nonexistent/status')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body.status).toBe('current');
    expect(res.body.summary).toEqual({
      current: 0,
      dueSoon: 0,
      overdue: 0,
      total: 0,
    });
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/vaccinations').expect(401);
  });
});
