import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { StaffAccess } from '../auth/staff-access.decorator';
import { LabResultsService } from './lab-results.service';
import { CreateLabResultDto, ListLabResultsQuery, UpdateLabResultDto } from './lab-results.dto';

@StaffAccess()
@Controller('lab-results')
export class LabResultsController {
  constructor(private readonly service: LabResultsService) {}

  @Get()
  list(@Query() query: ListLabResultsQuery) {
    return this.service.listResults(query);
  }

  @Post()
  async create(@Body() dto: CreateLabResultDto) {
    const result = await this.service.createResult(dto);
    return { data: result };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const result = await this.service.getResult(id);
    return { data: result };
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateLabResultDto) {
    const result = await this.service.updateResult(id, dto);
    return { data: result };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.service.deleteResult(id);
  }
}
