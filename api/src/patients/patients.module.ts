import { Module } from '@nestjs/common';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { VaccinationsModule } from '../vaccinations/vaccinations.module';
import { WeightRecordsModule } from '../weight-records/weight-records.module';

@Module({
  imports: [VaccinationsModule, WeightRecordsModule],
  controllers: [PatientsController],
  providers: [PatientsService],
})
export class PatientsModule {}
