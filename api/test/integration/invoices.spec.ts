import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../../src/app.module';
import { hashPassword } from '../../src/auth/password';
import { AuditLogInterceptor } from '../../src/audit-log/audit-log.interceptor';

describe('Invoices Integration Test', () => {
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

    const email = `inv-${Date.now()}-${Math.random()}@test.com`;
    const user = await prisma.user.create({
      data: {
        name: 'Dr. Bills',
        email,
        passwordHash: hashPassword('billspass123'),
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
      .send({ email, password: 'billspass123' });

    const owner = await prisma.owner.create({
      data: { name: 'Bills Owner', phone: `555-${Date.now().toString().slice(-4)}` },
    });
    const patient = await prisma.patient.create({
      data: { name: 'Cash', species: 'dog', ownerId: owner.id },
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

  it('creates, lists, records payments and voids invoices', async () => {
    const { token, userId, patientId, ownerId } = await seedAndLogin();

    const createRes = await request(app.getHttpServer())
      .post('/v1/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        createdById: userId,
        issueDate: '2026-12-16',
        dueDate: '2026-12-30',
        items: [
          { description: 'Consultation', quantity: 2, unitPrice: 50 },
        ],
      })
      .expect(201);

    const invoiceId = createRes.body.data.id;
    expect(createRes.body.data.status).toBe('draft');
    expect(createRes.body.data.totalAmount).toBe(100);

    await request(app.getHttpServer())
      .post('/v1/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        createdById: userId,
        issueDate: '2026-12-16',
        dueDate: '2026-12-30',
        status: 'sent',
        items: [{ description: 'Nail trim', quantity: 1, unitPrice: 25 }],
      })
      .expect(201);

    const listRes = await request(app.getHttpServer())
      .get(`/v1/invoices?patientId=${patientId}&status=sent`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(1);
    expect(listRes.body.data[0].status).toBe('sent');

    const partialRes = await request(app.getHttpServer())
      .post(`/v1/invoices/${invoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 40, paymentMethod: 'cash', processedById: userId })
      .expect(201);

    expect(partialRes.body.data.status).toBe('partially_paid');
    expect(partialRes.body.data.amountPaid).toBe(40);
    expect(partialRes.body.data.balanceDue).toBe(60);

    await request(app.getHttpServer())
      .post(`/v1/invoices/${invoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 70, paymentMethod: 'cash', processedById: userId })
      .expect(400);

    const paidRes = await request(app.getHttpServer())
      .post(`/v1/invoices/${invoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 60, paymentMethod: 'credit_card', processedById: userId })
      .expect(201);

    expect(paidRes.body.data.status).toBe('paid');
    expect(paidRes.body.data.balanceDue).toBe(0);

    await request(app.getHttpServer())
      .post(`/v1/invoices/${invoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 1, paymentMethod: 'cash', processedById: userId })
      .expect(400);

    const updateRes = await request(app.getHttpServer())
      .put(`/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Paid in full' })
      .expect(200);

    expect(updateRes.body.data.notes).toBe('Paid in full');

    const voidRes = await request(app.getHttpServer())
      .delete(`/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(voidRes.body.data.status).toBe('cancelled');

    await request(app.getHttpServer())
      .delete(`/v1/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    await request(app.getHttpServer())
      .post(`/v1/invoices/${invoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 5, paymentMethod: 'cash', processedById: userId })
      .expect(400);
  });

  it('rejects invalid payloads and unknown ids', async () => {
    const { token, userId, patientId, ownerId } = await seedAndLogin();

    await request(app.getHttpServer())
      .post('/v1/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        createdById: userId,
        issueDate: '2026-12-16',
        dueDate: '2026-12-30',
        status: 'unknown_status',
        items: [{ description: 'X', quantity: 1, unitPrice: 10 }],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        patientId,
        ownerId,
        createdById: userId,
        issueDate: '2026-12-16',
        dueDate: '2026-12-30',
        items: [{ description: 'X', quantity: 0, unitPrice: 10 }],
      })
      .expect(400);

    await request(app.getHttpServer())
      .get('/v1/invoices/nonexistent')
      .set('Authorization', `Bearer ${token}`)
      .expect(404);

    await request(app.getHttpServer())
      .post('/v1/invoices/nonexistent/payments')
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 10, paymentMethod: 'cash', processedById: userId })
      .expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer()).get('/v1/invoices').expect(401);
    await request(app.getHttpServer()).post('/v1/invoices').send({}).expect(401);
  });
});
