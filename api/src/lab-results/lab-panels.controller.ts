import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { StaffAccess } from '../auth/staff-access.decorator';
import { LabResultsService } from './lab-results.service';
import { CreateLabPanelDto, UpdateLabPanelDto } from './lab-results.dto';

@StaffAccess()
@Controller('lab-panels')
export class LabPanelsController {
  constructor(private readonly service: LabResultsService) {}

  @Get()
  list(@Query('species') species?: string) {
    return this.service.listPanels(species);
  }

  @Post()
  async create(@Body() dto: CreateLabPanelDto) {
    const panel = await this.service.createPanel(dto);
    return { data: panel };
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateLabPanelDto) {
    const panel = await this.service.updatePanel(id, dto);
    return { data: panel };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.service.deletePanel(id);
  }
}
