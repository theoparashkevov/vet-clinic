import { Module } from '@nestjs/common';
import { DoctorsController } from './doctors.controller';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [DoctorsController, UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
