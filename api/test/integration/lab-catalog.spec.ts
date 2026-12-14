import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Lab Catalog Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `labs-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Labs',
        email,
        passwordHash: hashPassword('labspass123'),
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
      .send({ email, password: 'labspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Labs Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Scooby', species: 'dog', ownerId: owner.id },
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

  it('manages panels and tests, then records a patient result with abnormal status', async () => {
    const { token, patientId } = await seedAndLogin();

    const panelRes = await request(app.getHttpServer())
      .post('/v1/labs/panels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Complete Blood Count',
        category: 'hematology',
        species: 'dog',
        isCommon: true,
      })
      .expect(201);

    const panelId = panelRes.body.data.id;
    expect(panelRes.body.data.isCommon).toBe(true);

    const catPanelRes = await request(app.getHttpServer())
      .post('/v1/labs/panels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Feline Thyroid',
        category: 'endocrinology',
        species: 'cat',
      })
      .expect(201);

    const catPanelsRes = await request(app.getHttpServer())
      .get('/v1/labs/panels?species=cat')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(catPanelsRes.body.map((p: any) => p.id)).toEqual([catPanelRes.body.data.id]);

    const panelsRes = await request(app.getHttpServer())
      .get('/v1/labs/panels?species=dog')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(panelsRes.body.length).toBe(1);
    expect(panelsRes.body[0].id).toBe(panelId);

    const commonRes = await request(app.getHttpServer())
      .get('/v1/labs/panels/common?species=dog')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(commonRes.body.length).toBe(1);

    const testRes = await request(app.getHttpServer())
      .post('/v1/labs/tests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        panelId,
        name: 'Hemoglobin',
        abbreviation: 'HGB',
        unit: 'g/dL',
        refRangeDogMin: 12,
        refRangeDogMax: 18,
        criticalLow: 6,
        criticalHigh: 24,
        sortOrder: 1,
      })
      .expect(201);

    const testId = testRes.body.data.id;

    await request(app.getHttpServer())
      .post('/v1/labs/tests')
      .set('Authorization', `Bearer ${token}`)
      .send({ panelId, name: 'Red Blood Cells', unit: 'M/uL', sortOrder: 2 })
      .expect(201);

    const panelTestsRes = await request(app.getHttpServer())
      .get(`/v1/labs/panels/${panelId}/tests`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(panelTestsRes.body.length).toBe(2);
    expect(panelTestsRes.body[0].name).toBe('Hemoglobin');

    const updatePanelRes = await request(app.getHttpServer())
      .put(`/v1/labs/panels/${panelId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'CBC',
        category: 'hematology',
        species: 'dog',
        isCommon: true,
      })
      .expect(200);

    expect(updatePanelRes.body.data.name).toBe('CBC');

    const updateTestRes = await request(app.getHttpServer())
      .put(`/v1/labs/tests/${testId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ panelId, name: 'Hemoglobin (HGB)', unit: 'g/dL' })
      .expect(200);

    expect(updateTestRes.body.data.name).toBe('Hemoglobin (HGB)');

    const resultRes = await request(app.getHttpServer())
      .post(`/v1/labs/patients/${patientId}/results`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        panelId,
        testDate: '2026-12-14',
        values: [
          { testId, value: 4 },
          { testId: testRes.body.data.id, value: 15 },
        ],
      })
      .expect(201);

    const resultId = resultRes.body.data.id;
    expect(resultRes.body.data.status).toBe('critical');
    expect(resultRes.body.data.criticalCount).toBeGreaterThan(0);
    expect(resultRes.body.data.values.length).toBe(2);

    const pendingRes = await request(app.getHttpServer())
      .get(`/v1/labs/patients/${patientId}/results/pending`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(pendingRes.body.length).toBe(1);

    await request(app.getHttpServer())
      .put(`/v1/labs/results/${resultId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'normal', interpretation: 'Reviewed by vet' })
      .expect(200);

    const pendingAfterRes = await request(app.getHttpServer())
      .get(`/v1/labs/patients/${patientId}/results/pending`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(pendingAfterRes.body.length).toBe(0);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/labs/panels')
      .set('Authorization', `Bearer ${token}`)
      .send({ category: 'hematology' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/labs/tests')
      .set('Authorization', `Bearer ${token}`)
      .send({ panelId: 'nonexistent', name: 'HGB', unit: 'g/dL' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/labs/tests')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'HGB', unit: 'g/dL' })
      .expect(400);

    await request(app.getHttpServer())
      .put('/v1/labs/panels/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'X', category: 'y' })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/labs/results/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/labs/panels').expect(401);
    await request(app.getHttpServer()).get('/v1/labs/panels/common').expect(401);
  });
});
