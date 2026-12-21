import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Patients Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{ token: string; userId: string; ownerId: string }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `patients-${Date.now()}-${Math.random()}@test.com`;
    const user = await prisma.user.create({
      data: {
        name: 'Dr. Pets',
        email,
        passwordHash: hashPassword('petspass123'),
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
      .send({ email, password: 'petspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Pets Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });

    return { token: loginRes.body.token, userId: user.id, ownerId: owner.id };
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

  it('creates, filters, updates and deletes patients', async () => {
    const { token, ownerId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        ownerId,
        name: 'Rex',
        species: 'dog',
        breed: 'Labrador',
        birthdate: '2022-05-10',
        sex: 'Male',
        isNeutered: true,
        microchipId: 'MC-12345',
        allergies: 'Penicillin',
      })
      .expect(201);

    const patientId = createRes.body.data.id;
    expect(createRes.body.data.name).toBe('Rex');
    expect(createRes.body.data.owner.id).toBe(ownerId);

    await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ ownerId, name: 'Whiskers', species: 'cat' })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/patients?ownerId=${ownerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(2);

    const speciesRes = await request(app.getHttpServer())
      .get(`/v1/patients?ownerId=${ownerId}&species=cat`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(speciesRes.body.meta.total).toBe(1);
    expect(speciesRes.body.data[0].name).toBe('Whiskers');

    const getRes = await request(app.getHttpServer())
      .get(`/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.microchipId).toBe('MC-12345');

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Gentle with strangers' })
      .expect(200);

    expect(updateRes.body.data.notes).toBe('Gentle with strangers');

    const deleteRes = await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(deleteRes.body.ok).toBe(true);
  });

  it('blocks deleting a patient with linked appointments', async () => {
    const { token, userId, ownerId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ ownerId, name: 'Booked', species: 'dog' })
      .expect(201);

    const patientId = createRes.body.data.id;

    await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        doctorId: userId,
        startsAt: '2027-02-01T10:00:00.000Z',
        endsAt: '2027-02-01T10:30:00.000Z',
      })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/v1/patients/${patientId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, ownerId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ ownerId, species: 'dog' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ ownerId: 'nonexistent', name: 'Ghost', species: 'dog' })
      .expect(404);

    await request(app.getHttpServer())
      .get('/v1/patients/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/patients/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Ghost' })
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/patients').expect(401);
  });
});
