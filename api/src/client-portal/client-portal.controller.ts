import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ClientPortalService } from './client-portal.service';
import { CreateAppointmentRequestDto } from './client-portal.dto';
import { ClientAccess } from '../auth/client-access.decorator';
import { AuthenticatedRequest } from '../auth/jwt-auth.guard';

@ClientAccess()
@Controller('client')
export class ClientPortalController {
  constructor(private readonly clientService: ClientPortalService) {}

  @Get('pets')
  async getMyPets(@Req() req: AuthenticatedRequest) {
    const userId = req.user!.sub;
    return this.clientService.getPetsForClient(userId);
  }

  @Get('pets/:id')
  async getPetDetails(@Param('id') petId: string, @Req() req: AuthenticatedRequest) {
    const userId = req.user!.sub;
    return this.clientService.getPetDetails(petId, userId);
  }

  @Get('appointments')
  async getMyAppointments(@Req() req: AuthenticatedRequest) {
    const userId = req.user!.sub;
    return this.clientService.getAppointmentsForClient(userId);
  }

  @Get('appointment-requests')
  async getMyAppointmentRequests(@Req() req: AuthenticatedRequest) {
    const userId = req.user!.sub;
    return this.clientService.getAppointmentRequestsForClient(userId);
  }

  @Post('appointment-requests')
  async requestAppointment(
    @Body() dto: CreateAppointmentRequestDto,
    @Req() req: AuthenticatedRequest,
  ) {
    const userId = req.user!.sub;
    return this.clientService.requestAppointment(userId, dto);
  }
}
