import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Client Portal Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seed(): Promise<{
    staffToken: string;
    staffId: string;
    clientToken: string;
    ownerId: string;
    otherOwnerId: string;
    otherPatientId: string;
  }> {
    for (const name of ['doctor', 'client']) {
      await prisma.role.upsert({
        where: { name },
        update: {},
        create: { name, isSystem: true },
      });
    }

    const staffEmail = `staff-${Date.now()}-${Math.random()}@test.com`;
    const staff = await prisma.user.create({
      data: {
        name: 'Dr. Staff',
        email: staffEmail,
        passwordHash: hashPassword('staffpass123'),
        isSuperAdmin: false,
        userRoles: {
          create: { role: { connect: { name: 'doctor' } } },
        },
      },
    });

    const staffLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: staffEmail, password: 'staffpass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Client Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const clientEmail = `client-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Client User',
        email: clientEmail,
        passwordHash: hashPassword('clientpass123'),
        isSuperAdmin: false,
        ownerId: owner.id,
        userRoles: {
          create: { role: { connect: { name: 'client' } } },
        },
      },
    });

    const clientLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: clientEmail, password: 'clientpass123' });

    const otherOwner = await prisma.owner.create({
      data: { name: 'Other Owner', phone: `555-${Date.now().toString().slice(-3)}9` },
    });
    const otherPatient = await prisma.patient.create({
      data: { name: 'Not Yours', species: 'cat', ownerId: otherOwner.id },
    });

    return {
      staffToken: staffLogin.body.token,
      staffId: staff.id,
      clientToken: clientLogin.body.token,
      ownerId: owner.id,
      otherOwnerId: otherOwner.id,
      otherPatientId: otherPatient.id,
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

  it('serves a client their pets, appointments and appointment requests', async () => {
    const { staffToken, staffId, clientToken, ownerId, otherPatientId } = await seed();

    const petRes = await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ ownerId, name: 'Bella', species: 'dog' })
      .expect(201);

    const petId = petRes.body.data.id;

    const startsAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 30 * 60 * 1000);

    await request(app.getHttpServer())
      .post('/v1/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        patientId: petId,
        ownerId,
        doctorId: staffId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        reason: 'Checkup',
      })
      .expect(201);

    const petsRes = await request(app.getHttpServer())
      .get('/v1/client/pets')
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(200);

    expect(Array.isArray(petsRes.body)).toBe(true);
    expect(petsRes.body.length).toBe(1);
    expect(petsRes.body[0].id).toBe(petId);

    const petDetailsRes = await request(app.getHttpServer())
      .get(`/v1/client/pets/${petId}`)
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(200);

    expect(petDetailsRes.body.name).toBe('Bella');
    expect(petDetailsRes.body.upcomingAppointments.length).toBe(1);

    await request(app.getHttpServer())
      .get(`/v1/client/pets/${otherPatientId}`)
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(404);

    const appointmentsRes = await request(app.getHttpServer())
      .get('/v1/client/appointments')
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(200);

    expect(appointmentsRes.body.length).toBe(1);
    expect(appointmentsRes.body[0].patient.id).toBe(petId);

    const requestRes = await request(app.getHttpServer())
      .post('/v1/client/appointment-requests')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        petId,
        preferredDate: isoDaysFromNow(5),
        reason: 'Ear infection follow-up',
        notes: 'Prefer morning',
      })
      .expect(201);

    expect(requestRes.body.status).toBe('pending');
    expect(requestRes.body.message).toContain('submitted');

    const requestsRes = await request(app.getHttpServer())
      .get('/v1/client/appointment-requests')
      .set('Authorization', `Bearer ${clientToken}`)
      .expect(200);

    expect(requestsRes.body.length).toBe(1);
    expect(requestsRes.body[0].status).toBe('pending');
  });

  it('rejects invalid appointment requests', async () => {
    const { staffToken, clientToken, ownerId, otherPatientId } = await seed();

    const petRes = await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ ownerId, name: 'Rex', species: 'dog' })
      .expect(201);

    const petId = petRes.body.data.id;

    await request(app.getHttpServer())
      .post('/v1/client/appointment-requests')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ petId, preferredDate: isoDaysFromNow(-1), reason: 'Too late' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/client/appointment-requests')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ petId: otherPatientId, preferredDate: isoDaysFromNow(3), reason: 'Wrong owner' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/client/appointment-requests')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ petId, preferredDate: isoDaysFromNow(3), reason: 'ab' })
      .expect(400);
  });

  it('denies staff users access to client routes', async () => {
    const { staffToken } = await seed();

    await request(app.getHttpServer())
      .get('/v1/client/pets')
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);

    await request(app.getHttpServer()).get('/v1/client/pets').expect(401);
  });
});
