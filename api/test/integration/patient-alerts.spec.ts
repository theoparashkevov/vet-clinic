import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Patient Alerts Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string; otherPatientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `alerts-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Dr. Alerts',
        email,
        passwordHash: hashPassword('alertspass123'),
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
      .send({ email, password: 'alertspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Alerts Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Bella', species: 'cat', ownerId: owner.id },
    });
    const other = await prisma.patient.create({
      data: { name: 'Max', species: 'dog', ownerId: owner.id },
    });

    return {
      token: loginRes.body.token,
      patientId: patient.id,
      otherPatientId: other.id,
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

  it('manages alerts scoped to a patient', async () => {
    const { token, patientId, otherPatientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/alerts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'allergy', severity: 'critical', description: 'Severe peanut allergy' })
      .expect(201);

    const alertId = createRes.body.id;
    expect(createRes.body.severity).toBe('critical');

    const listRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/alerts`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.length).toBe(1);

    await request(app.getHttpServer())
      .put(`/v1/patients/${otherPatientId}/alerts/${alertId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ description: 'Hijacked' })
      .expect(404);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/patients/${patientId}/alerts/${alertId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ severity: 'warning' })
      .expect(200);

    expect(updateRes.body.severity).toBe('warning');

    await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/alerts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'unknown', severity: 'critical', description: 'X' })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}/alerts/${alertId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const emptyRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/alerts`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(emptyRes.body.length).toBe(0);
  });

  it('manages nested vaccinations and vaccination status', async () => {
    const { token, patientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/vaccinations`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'core',
        name: 'Rabies',
        givenDate: isoDaysFromNow(-350),
        dueDate: isoDaysFromNow(15),
      })
      .expect(201);

    const vacId = createRes.body.id;

    const listRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/vaccinations`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.data.length).toBe(1);

    const statusRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/vaccination-status`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(statusRes.body.status).toBe('due-soon');

    await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/vaccinations`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'core',
        name: 'Distemper',
        givenDate: isoDaysFromNow(-400),
        dueDate: isoDaysFromNow(-5),
      })
      .expect(201);

    const overdueRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/vaccination-status`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(overdueRes.body.status).toBe('overdue');

    await request(app.getHttpServer())
      .put(`/v1/patients/${patientId}/vaccinations/${vacId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Rabies 1-year' })
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}/vaccinations/${vacId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('manages nested weight history', async () => {
    const { token, patientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/weight-history`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weight: 4.5, date: '2026-12-01' })
      .expect(201);

    const recordId = createRes.body.id;

    const listRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/weight-history`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(listRes.body)).toBe(true);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/patients/${patientId}/weight-history/${recordId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weight: 4.8 })
      .expect(200);

    expect(updateRes.body.weight).toBe(4.8);

    await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/weight-history`)
      .set('Authorization', `Bearer ${token}`)
      .send({ weight: 'heavy', date: '2026-12-01' })
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}/weight-history/${recordId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}/weight-history/${recordId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/patients/any/alerts').expect(401);
  });
});
