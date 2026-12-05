import { IsDateString, IsOptional, IsString, MinLength } from 'class-validator';

export class CreateAppointmentRequestDto {
  @IsString()
  petId!: string;

  @IsDateString()
  preferredDate!: string;

  @IsString()
  @MinLength(3)
  reason!: string;

  @IsString()
  @IsOptional()
  notes?: string;
}
