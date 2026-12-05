import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ClientPortalService } from './client-portal.service';
import { PrismaService } from '../prisma/prisma.service';

function makePrisma(overrides: {
  user?: Record<string, jest.Mock>;
  patient?: Record<string, jest.Mock>;
  appointment?: Record<string, jest.Mock>;
  appointmentRequest?: Record<string, jest.Mock>;
} = {}) {
  return {
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      ...overrides.user,
    },
    patient: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      ...overrides.patient,
    },
    appointment: {
      findMany: jest.fn().mockResolvedValue([]),
      ...overrides.appointment,
    },
    appointmentRequest: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      ...overrides.appointmentRequest,
    },
  } as unknown as PrismaService;
}

const OWNER = { id: 'own-1', name: 'Ivan Petrov' };
const CLIENT_USER = { id: 'user-1', email: 'client@vetclinic.com', owner: OWNER };

const FUTURE_DATE = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const PAST_DATE = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

// ---------------------------------------------------------------------------
// getPetsForClient
// ---------------------------------------------------------------------------
describe('ClientPortalService.getPetsForClient', () => {
  it('returns an empty array when the user has no owner record', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1', owner: null }) },
    });
    const svc = new ClientPortalService(prisma);

    expect(await svc.getPetsForClient('user-1')).toEqual([]);
  });

  it('only queries pets belonging to the client owner', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
    });
    const svc = new ClientPortalService(prisma);

    await svc.getPetsForClient('user-1');

    const callArg = (prisma.patient.findMany as jest.Mock).mock.calls[0][0];
    expect(callArg.where).toEqual({ ownerId: OWNER.id });
  });

  it('maps pets with the worst-case vaccination status', async () => {
    const pet = {
      id: 'pet-1',
      name: 'Rex',
      species: 'Dog',
      breed: 'German Shepherd',
      birthdate: null,
      vaccinations: [
        { dueDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
        { dueDate: PAST_DATE },
      ],
      appointments: [{ id: 'apt-1' }],
    };
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
      patient: { findMany: jest.fn().mockResolvedValue([pet]) },
    });
    const svc = new ClientPortalService(prisma);

    const result = await svc.getPetsForClient('user-1');

    expect(result).toHaveLength(1);
    expect(result[0].vaccinations).toEqual({ status: 'overdue', count: 2 });
    expect(result[0].upcomingAppointments).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// getPetDetails
// ---------------------------------------------------------------------------
describe('ClientPortalService.getPetDetails', () => {
  it('throws ForbiddenException when the user has no owner record', async () => {
    const svc = new ClientPortalService(makePrisma());

    await expect(svc.getPetDetails('pet-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('scopes the pet lookup to the owner and throws NotFoundException otherwise', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
    });
    const svc = new ClientPortalService(prisma);

    await expect(svc.getPetDetails('pet-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);

    const callArg = (prisma.patient.findFirst as jest.Mock).mock.calls[0][0];
    expect(callArg.where).toEqual({ id: 'pet-1', ownerId: OWNER.id });
  });
});

// ---------------------------------------------------------------------------
// getAppointmentRequestsForClient
// ---------------------------------------------------------------------------
describe('ClientPortalService.getAppointmentRequestsForClient', () => {
  it('returns an empty array when the user has no owner record', async () => {
    const svc = new ClientPortalService(makePrisma());

    expect(await svc.getAppointmentRequestsForClient('user-1')).toEqual([]);
  });

  it('returns the owner requests with pet details', async () => {
    const request = {
      id: 'req-1',
      patient: { id: 'pet-1', name: 'Rex' },
      preferredAt: FUTURE_DATE,
      reason: 'Vaccination',
      notes: null,
      status: 'pending',
      reviewNote: null,
      createdAt: new Date(),
    };
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
      appointmentRequest: { findMany: jest.fn().mockResolvedValue([request]) },
    });
    const svc = new ClientPortalService(prisma);

    const result = await svc.getAppointmentRequestsForClient('user-1');

    const callArg = (prisma.appointmentRequest.findMany as jest.Mock).mock.calls[0][0];
    expect(callArg.where).toEqual({ ownerId: OWNER.id });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'req-1', status: 'pending', reason: 'Vaccination' });
  });
});

// ---------------------------------------------------------------------------
// requestAppointment
// ---------------------------------------------------------------------------
describe('ClientPortalService.requestAppointment', () => {
  const DTO = { petId: 'pet-1', preferredDate: FUTURE_DATE.toISOString(), reason: 'Vaccination' };

  it('throws ForbiddenException when the user has no owner record', async () => {
    const svc = new ClientPortalService(makePrisma());

    await expect(svc.requestAppointment('user-1', DTO)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('throws NotFoundException when the pet is not owned by the client', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
    });
    const svc = new ClientPortalService(prisma);

    await expect(svc.requestAppointment('user-1', DTO)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws BadRequestException for a preferred date in the past', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
      patient: { findFirst: jest.fn().mockResolvedValue({ id: 'pet-1' }) },
    });
    const svc = new ClientPortalService(prisma);

    await expect(
      svc.requestAppointment('user-1', { ...DTO, preferredDate: PAST_DATE.toISOString() }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws BadRequestException for an invalid preferred date', async () => {
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
      patient: { findFirst: jest.fn().mockResolvedValue({ id: 'pet-1' }) },
    });
    const svc = new ClientPortalService(prisma);

    await expect(
      svc.requestAppointment('user-1', { ...DTO, preferredDate: 'not-a-date' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('persists the request as pending for staff review', async () => {
    const created = {
      id: 'req-1',
      status: 'pending',
      preferredAt: FUTURE_DATE,
    };
    const prisma = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue(CLIENT_USER) },
      patient: { findFirst: jest.fn().mockResolvedValue({ id: 'pet-1' }) },
      appointmentRequest: { create: jest.fn().mockResolvedValue(created) },
    });
    const svc = new ClientPortalService(prisma);

    const result = await svc.requestAppointment('user-1', { ...DTO, notes: 'Afternoon please' });

    const callArg = (prisma.appointmentRequest.create as jest.Mock).mock.calls[0][0];
    expect(callArg.data).toEqual({
      patientId: 'pet-1',
      ownerId: OWNER.id,
      preferredAt: FUTURE_DATE,
      reason: 'Vaccination',
      notes: 'Afternoon please',
    });
    expect(result.id).toBe('req-1');
    expect(result.status).toBe('pending');
  });
});
