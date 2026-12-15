import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Lab Results Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `labres-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Lab Res',
        email,
        passwordHash: hashPassword('labrespass123'),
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
      .send({ email, password: 'labrespass123' });

    const owner = await prisma.owner.create({
      data: { name: 'LabRes Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Lassie', species: 'dog', ownerId: owner.id },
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

  it('creates panels with nested tests, records results, lists and updates them', async () => {
    const { token, patientId } = await seedAndLogin();

    const panelRes = await request(app.getHttpServer())
      .post('/v1/lab-panels')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Chemistry Panel',
        category: 'chemistry',
        species: 'dog',
        isCommon: true,
        tests: [
          {
            name: 'Glucose',
            abbreviation: 'GLU',
            unit: 'mg/dL',
            refRangeDogMin: 70,
            refRangeDogMax: 140,
            criticalLow: 50,
            criticalHigh: 300,
            sortOrder: 1,
          },
        ],
      })
      .expect(201);

    const panelId = panelRes.body.data.id;
    expect(panelRes.body.data.tests.length).toBe(1);
    const testId = panelRes.body.data.tests[0].id;

    const panelsRes = await request(app.getHttpServer())
      .get('/v1/lab-panels?species=dog')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(panelsRes.body.length).toBe(1);

    const updatePanelRes = await request(app.getHttpServer())
      .put(`/v1/lab-panels/${panelId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Full Chemistry Panel' })
      .expect(200);

    expect(updatePanelRes.body.data.name).toBe('Full Chemistry Panel');

    const createRes = await request(app.getHttpServer())
      .post('/v1/lab-results')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        panelId,
        testDate: '2026-12-15',
        externalLab: 'VetLab',
        values: [{ testId, value: 25 }],
      })
      .expect(201);

    const resultId = createRes.body.data.id;
    expect(createRes.body.data.status).toBe('critical');
    expect(createRes.body.data.criticalCount).toBe(1);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/lab-results?patientId=${patientId}&status=critical&page=1&limit=5`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(1);
    expect(listRes.body.data.length).toBe(1);
    expect(listRes.body.data[0].id).toBe(resultId);

    const dateFilteredRes = await request(app.getHttpServer())
      .get(`/v1/lab-results?patientId=${patientId}&fromDate=2026-12-16`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(dateFilteredRes.body.meta.total).toBe(0);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/lab-results/${resultId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.id).toBe(resultId);
    expect(getRes.body.data.values[0].status).toBe('critical_low');

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/lab-results/${resultId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'normal', interpretation: 'Hypoglycemia treated' })
      .expect(200);

    expect(updateRes.body.data.status).toBe('normal');
    expect(updateRes.body.data.interpretation).toBe('Hypoglycemia treated');

    const byPatientRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/lab-results`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(byPatientRes.body.data.length).toBe(1);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, patientId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/lab-results')
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId, panelId: 'nonexistent', testDate: '2026-12-15', values: [] })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/lab-results')
      .set('Authorization', `Bearer ${token}`)
      .send({ panelId: 'nonexistent', testDate: '2026-12-15', values: [] })
      .expect(400);

    await request(app.getHttpServer())
      .get('/v1/lab-results/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/lab-results/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'normal' })
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/lab-results/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/patients/nonexistent/lab-results')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/lab-results').expect(401);
    await request(app.getHttpServer()).get('/v1/lab-panels').expect(401);
  });
});
