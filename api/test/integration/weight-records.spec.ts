import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Weight Records Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `weights-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Dr. Weights',
        email,
        passwordHash: hashPassword('weightspass123'),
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
      .send({ email, password: 'weightspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Weight Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Chonky', species: 'cat', ownerId: owner.id },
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

  it('creates, lists, summarizes, updates and deletes weight records', async () => {
    const { token, patientId } = await seedAndLogin();
    const firstRes = await request(app.getHttpServer())
      .post('/v1/weight-records')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, weight: 5, date: '2026-11-01', notes: 'First visit' })
      .expect(201);

    expect(firstRes.body.data.patientId).toBe(patientId);
    expect(firstRes.body.data.weight).toBe(5);
    expect(firstRes.body.data.notes).toBe('First visit');
    expect(firstRes.body.data.date).toBe('2026-11-01T00:00:00.000Z');

    const secondRes = await request(app.getHttpServer())
      .post('/v1/weight-records')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, weight: 5.05, date: '2026-12-01' })
      .expect(201);

    expect(secondRes.body.data.notes).toBeNull();
    const secondId = secondRes.body.data.id;

    const listRes = await request(app.getHttpServer())
      .get(`/v1/weight-records?patientId=${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.data.length).toBe(2);
    expect(listRes.body.meta.total).toBe(2);
    expect(listRes.body.data[0].date).toBe('2026-12-01T00:00:00.000Z');
    expect(listRes.body.data[1].date).toBe('2026-11-01T00:00:00.000Z');

    const pagedRes = await request(app.getHttpServer())
      .get(`/v1/weight-records?patientId=${patientId}&page=2&limit=1`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(pagedRes.body.data.length).toBe(1);
    expect(pagedRes.body.meta.page).toBe(2);
    expect(pagedRes.body.meta.limit).toBe(1);

    const summaryRes = await request(app.getHttpServer())
      .get(`/v1/weight-records/patients/${patientId}/summary`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(summaryRes.body.current).toBe(5.05);
    expect(summaryRes.body.previous).toBe(5);
    expect(summaryRes.body.trend.direction).toBe('stable');
    expect(summaryRes.body.records.length).toBe(2);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/weight-records/${secondId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.id).toBe(secondId);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/weight-records/${secondId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weight: 6, notes: 'Post-diet check' })
      .expect(200);

    expect(updateRes.body.data.weight).toBe(6);
    expect(updateRes.body.data.notes).toBe('Post-diet check');

    const gainRes = await request(app.getHttpServer())
      .get(`/v1/weight-records/patients/${patientId}/summary`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(gainRes.body.trend.direction).toBe('up');
    expect(gainRes.body.trend.percentage).toBeCloseTo(20);

    await request(app.getHttpServer())
      .delete(`/v1/weight-records/${secondId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/weight-records/${secondId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, patientId } = await seedAndLogin();
    await request(app.getHttpServer())
      .post('/v1/weight-records')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, date: '2026-12-01' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/weight-records')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, weight: 'heavy', date: '2026-12-01' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/weight-records')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId: 'nonexistent', weight: 5, date: '2026-12-01' })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/weight-records/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/weight-records/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ weight: 5 })
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/weight-records/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('returns an empty summary for a patient without records', async () => {
    const { token } = await seedAndLogin();

    const owner = await prisma.owner.create({
      data: { name: 'No Records Owner', phone: '555-0222' },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Slim', species: 'dog', ownerId: owner.id },
    });

    const res = await request(app.getHttpServer())
      .get(`/v1/weight-records/patients/${patient.id}/summary`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body.current).toBeNull();
    expect(res.body.previous).toBeNull();
    expect(res.body.trend).toBeNull();
    expect(res.body.records).toEqual([]);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/weight-records').expect(401);
  });
});
