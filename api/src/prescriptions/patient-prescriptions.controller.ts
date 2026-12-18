import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { PrescriptionsService } from './prescriptions.service';
import { CreatePrescriptionDto, CreateFromTemplateDto } from './prescriptions.dto';
import { StaffAccess } from '../auth/staff-access.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth.types';
import { Roles } from '../common/decorators/roles.decorator';
import { USER_ROLES } from '../auth/roles.constants';

@StaffAccess()
@Controller('patients/:patientId/prescriptions')
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  listForPatient(@Param('patientId') patientId: string) {
    return this.prescriptions.listForPatient(patientId);
  }

  @Roles(USER_ROLES.doctor)
  @Post()
  create(
    @Param('patientId') patientId: string,
    @Body() dto: CreatePrescriptionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.prescriptions.create({ ...dto, patientId }, user.sub);
  }

  @Roles(USER_ROLES.doctor)
  @Post('from-template')
  createFromTemplate(
    @Param('patientId') patientId: string,
    @Body() dto: CreateFromTemplateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.prescriptions.createFromTemplate(patientId, dto, user.sub);
  }

  @Get('check-interactions')
  checkInteractions(
    @Param('patientId') patientId: string,
    @Query('medication') medication: string,
  ) {
    return this.prescriptions.checkDrugInteractions(patientId, medication);
  }
}
