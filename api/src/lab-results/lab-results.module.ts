import { Module } from '@nestjs/common';
import { LabPanelsController } from './lab-panels.controller';
import { LabResultsController } from './lab-results.controller';
import { PatientLabResultsController } from './patient-lab-results.controller';
import { LabResultsService } from './lab-results.service';

@Module({
  controllers: [LabPanelsController, LabResultsController, PatientLabResultsController],
  providers: [LabResultsService],
})
export class LabResultsModule {}
