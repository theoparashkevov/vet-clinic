import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Tasks Integration Test', () => {
  let app: INestApplication;
  let prisma: PrismaClient;

  async function seedAndLogin(): Promise<{
    token: string;
    userId: string;
    patientId: string;
    ownerId: string;
  }> {
    await prisma.role.upsert({
      where: { name: 'doctor' },
      update: {},
      create: { name: 'doctor', isSystem: true },
    });

    const email = `tasks-${Date.now()}-${Math.random()}@test.com`;
    const user = await prisma.user.create({
      data: {
        name: 'Dr. Tasks',
        email,
        passwordHash: hashPassword('taskspass123'),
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
      .send({ email, password: 'taskspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Tasks Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Buddy', species: 'dog', ownerId: owner.id },
    });

    return {
      token: loginRes.body.token,
      userId: user.id,
      patientId: patient.id,
      ownerId: owner.id,
    };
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

  it('creates, lists, filters, updates and deletes tasks', async () => {
    const { token, userId, patientId, ownerId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Follow up on bloodwork',
        description: 'Call the lab',
        patientId,
        ownerId,
        assignedTo: userId,
        priority: 'high',
        dueDate: '2026-12-20',
      })
      .expect(201);

    expect(createRes.body.title).toBe('Follow up on bloodwork');
    expect(createRes.body.type).toBe('general');
    expect(createRes.body.status).toBe('pending');
    expect(createRes.body.priority).toBe('high');
    expect(createRes.body.patient.id).toBe(patientId);
    expect(createRes.body.owner.id).toBe(ownerId);
    expect(createRes.body.assignedToUser.id).toBe(userId);
    const taskId = createRes.body.id;

    await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Low priority chore', priority: 'low' })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get('/v1/tasks?status=pending&limit=1&page=1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(2);
    expect(listRes.body.data.length).toBe(1);
    expect(['high', 'low']).toContain(listRes.body.data[0].priority);

    const filteredRes = await request(app.getHttpServer())
      .get(`/v1/tasks?assignedTo=${userId}&priority=high`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(filteredRes.body.meta.total).toBe(1);
    expect(filteredRes.body.data[0].id).toBe(taskId);

    const assignedRes = await request(app.getHttpServer())
      .get('/v1/tasks/assigned')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(assignedRes.body.data.length).toBe(1);
    expect(assignedRes.body.data[0].id).toBe(taskId);

    const getRes = await request(app.getHttpServer())
      .get(`/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(getRes.body.data.id).toBe(taskId);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'completed' })
      .expect(200);

    expect(updateRes.body.status).toBe('completed');
    expect(updateRes.body.completedAt).toBeTruthy();
    expect(updateRes.body.completedBy).toBe(userId);

    const doneListRes = await request(app.getHttpServer())
      .get('/v1/tasks?status=completed')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(doneListRes.body.meta.total).toBe(1);

    await request(app.getHttpServer())
      .delete(`/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('rejects invalid payloads and unknown relation ids', async () => {
    const { token, patientId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'X', priority: 'critical' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'X', status: 'done' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'X', patientId: 'nonexistent' })
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'X', assignedTo: 'nonexistent' })
      .expect(404);

    const created = await request(app.getHttpServer())
      .post('/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Valid', patientId })
      .expect(201);

    await request(app.getHttpServer())
      .put(`/v1/tasks/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ priority: 'critical' })
      .expect(400);

    await request(app.getHttpServer())
      .get('/v1/tasks/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete('/v1/tasks/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/tasks').expect(401);
    await request(app.getHttpServer()).get('/v1/tasks/assigned').expect(401);
  });
});
