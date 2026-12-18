import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Prescriptions Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; patientId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `rx-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Dr. RX',
        email,
        passwordHash: hashPassword('rxpass123'),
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
      .send({ email, password: 'rxpass123' });

    const owner = await prisma.owner.create({
      data: { name: 'RX Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: {
        name: 'Rex',
        species: 'dog',
        ownerId: owner.id,
        allergies: 'Carprofen',
        chronicConditions: 'Chronic kidney disease',
      },
    });

    return { token: loginRes.body.token, patientId: patient.id };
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

  it('creates, lists, checks interactions, refills, updates and deletes prescriptions', async () => {
    const { token, patientId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/prescriptions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        medication: 'Meloxicam',
        dosage: '1mg/kg',
        frequency: 'Once daily',
        duration: '7 days',
        expiresAt: isoDaysFromNow(30),
        refillsTotal: 2,
      })
      .expect(201);

    expect(createRes.body.medication).toBe('Meloxicam');
    expect(createRes.body.refillsTotal).toBe(2);
    expect(createRes.body.refillsRemaining).toBe(2);
    const rxId = createRes.body.id;

    const listForPatientRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/prescriptions`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listForPatientRes.body.length).toBe(1);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/prescriptions?patientId=${patientId}&medication=melox`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(1);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/prescriptions/${rxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.id).toBe(rxId);
    expect(getRes.body.patient.id).toBe(patientId);

    const interactionsRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/prescriptions/check-interactions?medication=Carprofen`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(interactionsRes.body)).toBe(true);
    expect(interactionsRes.body.some((w: string) => w.startsWith('ALLERGY ALERT'))).toBe(true);
    expect(interactionsRes.body.some((w: string) => w.startsWith('DRUG INTERACTION'))).toBe(true);
    expect(interactionsRes.body.some((w: string) => w.startsWith('CONTRAINDICATION'))).toBe(true);

    await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}/prescriptions/check-interactions`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    const refill1 = await request(app.getHttpServer())
      .post(`/v1/prescriptions/${rxId}/refill`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(refill1.body.refillsRemaining).toBe(1);

    await request(app.getHttpServer())
      .post(`/v1/prescriptions/${rxId}/refill`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/prescriptions/${rxId}/refill`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/prescriptions/${rxId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Give with food' })
      .expect(200);

    expect(updateRes.body.notes).toBe('Give with food');

    await request(app.getHttpServer())
      .delete(`/v1/prescriptions/${rxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/prescriptions/${rxId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, patientId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post(`/v1/patients/${patientId}/prescriptions`)
      .set('Authorization', `Bearer ${token}`)
      .send({ medication: 'Meloxicam', refillsTotal: 150 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/patients/nonexistent/prescriptions')
      .set('Authorization', `Bearer ${token}`)
      .send({ medication: 'Meloxicam' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/prescriptions/nonexistent/refill')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/prescriptions/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/prescriptions').expect(401);
  });
});
