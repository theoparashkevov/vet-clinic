import { Controller, Get, Param } from '@nestjs/common';
import { StaffAccess } from '../auth/staff-access.decorator';
import { LabResultsService } from './lab-results.service';

@StaffAccess()
@Controller('patients')
export class PatientLabResultsController {
  constructor(private readonly service: LabResultsService) {}

  @Get(':id/lab-results')
  async getByPatient(@Param('id') id: string) {
    const results = await this.service.getPatientLabResults(id);
    return { data: results };
  }
}
