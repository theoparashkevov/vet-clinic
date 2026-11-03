import { Module } from '@nestjs/common';
import { PatientAlertsController } from './patient-alerts.controller';
import { PatientAlertsService } from './patient-alerts.service';

@Module({
  controllers: [PatientAlertsController],
  providers: [PatientAlertsService],
  exports: [PatientAlertsService],
})
export class PatientAlertsModule {}
