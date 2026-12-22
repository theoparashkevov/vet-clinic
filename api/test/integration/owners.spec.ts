import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Owners Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function login(): Promise<string> {
    await prisma.role.upsert({
      where: { name: 'registrar' },
      update: {},
      create: { name: 'registrar', isSystem: true },
    });

    const email = `owners-${Date.now()}-${Math.random()}@test.com`;
    await prisma.user.create({
      data: {
        name: 'Registrar',
        email,
        passwordHash: hashPassword('registrarpass123'),
        isSuperAdmin: false,
        userRoles: {
          create: {
            role: { connect: { name: 'registrar' } },
          },
        },
      },
    });

    const loginRes = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email, password: 'registrarpass123' })
      .expect(200);

    return loginRes.body.token;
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

  it('creates, searches, updates and deletes owners', async () => {
    const token = await login();

    const createRes = await request(app.getHttpServer())
      .post('/v1/owners')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Alice Smith',
        phone: '555-1000',
        email: 'alice@example.com',
        city: 'Springfield',
      })
      .expect(201);

    const ownerId = createRes.body.data.id;
    expect(createRes.body.data.name).toBe('Alice Smith');

    await request(app.getHttpServer())
      .post('/v1/owners')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bob Jones', phone: '555-2000' })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get('/v1/owners?page=1&limit=100')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(2);
    const alice = listRes.body.data.find((o: any) => o.id === ownerId);
    expect(alice._count.patients).toBe(0);

    const searchRes = await request(app.getHttpServer())
      .get('/v1/owners?search=alice')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(searchRes.body.meta.total).toBe(1);
    expect(searchRes.body.data[0].id).toBe(ownerId);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/owners/${ownerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.email).toBe('alice@example.com');

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/owners/${ownerId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ city: 'Shelbyville', isActive: false })
      .expect(200);

    expect(updateRes.body.data.city).toBe('Shelbyville');
    expect(updateRes.body.data.isActive).toBe(false);

    const deleteRes = await request(app.getHttpServer())
      .delete(`/v1/owners/${ownerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(deleteRes.body.ok).toBe(true);
  });

  it('blocks deleting an owner who still has patients', async () => {
    const token = await login();

    const createRes = await request(app.getHttpServer())
      .post('/v1/owners')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Linked Owner', phone: '555-3000' })
      .expect(201);

    const ownerId = createRes.body.data.id;

    await request(app.getHttpServer())
      .post('/v1/patients')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Rex', species: 'dog', ownerId })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/v1/owners/${ownerId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const token = await login();

    await request(app.getHttpServer())
      .post('/v1/owners')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'No Phone' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/owners')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Bad Email', phone: '555-4000', email: 'not-an-email' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/v1/owners/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .put('/v1/owners/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .send({ city: 'Nowhere' })
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/owners/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/owners').expect(401);
  });
});
