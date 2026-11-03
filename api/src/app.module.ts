import { Module, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { HealthController } from './health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { DemoModule, DemoRateLimitMiddleware } from './demo';
import { OwnersModule } from './owners/owners.module';
import { PatientsModule } from './patients/patients.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { MedicalRecordsModule } from './medical-records/medical-records.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { PatientAlertsModule } from './patient-alerts/patient-alerts.module';
import { VaccinationsModule } from './vaccinations/vaccinations.module';
import { WeightRecordsModule } from './weight-records/weight-records.module';
import { ClientPortalModule } from './client-portal/client-portal.module';
import { PrescriptionsModule } from './prescriptions/prescriptions.module';
import { RemindersModule } from './reminders/reminders.module';
import { TasksModule } from './tasks/tasks.module';
import { SMSModule } from './sms/sms.module';
import { LabCatalogModule } from './lab-catalog/lab-catalog.module';
import { LabResultsModule } from './lab-results/lab-results.module';
import { ImportModule } from './import/import.module';
import { LoggerModule } from './logger/logger.module';
import { PhotosModule } from './photos/photos.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { RolesModule } from './roles/roles.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { SettingsModule } from './settings/settings.module';
import { BotModule } from './bot/bot.module';
import { AIModule } from './ai/ai.module';
import { InvoicesModule } from './invoices/invoices.module';
import { NotificationsModule } from './notifications/notifications.module';

@Module({
  imports: [
    PrismaModule,
    DemoModule,
    OwnersModule,
    PatientsModule,
    AppointmentsModule,
    MedicalRecordsModule,
    UsersModule,
    AuthModule,
    PatientAlertsModule,
    VaccinationsModule,
    WeightRecordsModule,
    ClientPortalModule,
    PrescriptionsModule,
    RemindersModule,
    TasksModule,
    SMSModule,
    LabCatalogModule,
    LabResultsModule,
    ImportModule,
    LoggerModule,
    PhotosModule,
    AnalyticsModule,
    RolesModule,
    AuditLogModule,
    SettingsModule,
    BotModule,
    AIModule,
    InvoicesModule,
    NotificationsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(DemoRateLimitMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}