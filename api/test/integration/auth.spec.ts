import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Auth Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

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

  async function seedRole(name: string) {
    return prisma.role.upsert({
      where: { name },
      update: {},
      create: { name, isSystem: true },
    });
  }

  async function createUser(email: string, roleNames: string[], isSuperAdmin = false) {
    await Promise.all(roleNames.map(seedRole));
    return prisma.user.create({
      data: {
        name: `User ${email}`,
        email,
        passwordHash: hashPassword('password123'),
        isSuperAdmin,
        userRoles: {
          create: roleNames.map((name) => ({ role: { connect: { name } } })),
        },
      },
    });
  }

  it('logs in with valid credentials and rejects invalid ones', async () => {
    await createUser('login-ok@test.com', ['doctor']);

    const loginRes = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'login-ok@test.com', password: 'password123' })
      .expect(200);

    expect(typeof loginRes.body.token).toBe('string');
    expect(loginRes.body.user.email).toBe('login-ok@test.com');
    expect(loginRes.body.user.roles).toContain('doctor');

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'login-ok@test.com', password: 'wrongpassword' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'nobody@test.com', password: 'password123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'not-an-email', password: 'password123' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'login-ok@test.com', password: 'short' })
      .expect(400);
  });

  it('returns the current user for a valid token', async () => {
    await createUser('me-ok@test.com', ['nurse']);

    const loginRes = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'me-ok@test.com', password: 'password123' })
      .expect(200);

    const meRes = await request(app.getHttpServer())
      .get('/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .expect(200);

    expect(meRes.body.email).toBe('me-ok@test.com');
    expect(meRes.body.roles).toEqual(['nurse']);
    expect(meRes.body.isSuperAdmin).toBe(false);

    await request(app.getHttpServer()).get('/v1/auth/me').expect(401);

    await request(app.getHttpServer())
      .get('/v1/auth/me')
      .set('Authorization', 'Bearer not.a.token')
      .expect(401);
  });

  it('allows admins to register users and rejects non-admins', async () => {
    const adminRole = await seedRole('admin');
    await createUser('admin-ok@test.com', ['admin']);
    await createUser('plain-doc@test.com', ['doctor']);

    const adminLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'admin-ok@test.com', password: 'password123' })
      .expect(200);

    const registerRes = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({
        name: 'New Nurse',
        email: 'new-nurse@test.com',
        password: 'newpassword123',
        roleIds: [adminRole.id],
      })
      .expect(201);

    expect(registerRes.body.email).toBe('new-nurse@test.com');

    const newLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'new-nurse@test.com', password: 'newpassword123' })
      .expect(200);

    expect(newLogin.body.user.roles).toContain('admin');

    const docLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'plain-doc@test.com', password: 'password123' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .set('Authorization', `Bearer ${docLogin.body.token}`)
      .send({ name: 'Sneaky', email: 'sneaky@test.com', password: 'sneakypass123' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ name: 'Anon', email: 'anon@test.com', password: 'anonpass123' })
      .expect(401);
  });
});
