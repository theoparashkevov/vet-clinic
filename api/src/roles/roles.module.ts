import { Module } from '@nestjs/common';
import { RolesController } from './roles.controller';
import { UserRolesController } from './user-roles.controller';
import { RolesService } from './roles.service';

@Module({
  controllers: [RolesController, UserRolesController],
  providers: [RolesService],
  exports: [RolesService],
})
export class RolesModule {}
