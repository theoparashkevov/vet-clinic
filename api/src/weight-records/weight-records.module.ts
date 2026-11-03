import { Module } from '@nestjs/common';
import { WeightRecordsController } from './weight-records.controller';
import { WeightRecordsService } from './weight-records.service';

@Module({
  controllers: [WeightRecordsController],
  providers: [WeightRecordsService],
  exports: [WeightRecordsService],
})
export class WeightRecordsModule {}
