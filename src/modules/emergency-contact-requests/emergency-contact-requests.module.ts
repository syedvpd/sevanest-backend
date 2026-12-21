import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { WorkersModule } from '../workers/workers.module';
import {
  AdminEmergencyContactRequestsController,
  WorkerEmergencyContactRequestsController,
} from './emergency-contact-requests.controller';
import { EmergencyContactRequestsRepository } from './emergency-contact-requests.repository';
import { EmergencyContactRequestsService } from './emergency-contact-requests.service';

@Module({
  imports: [WorkersModule, UsersModule],
  controllers: [WorkerEmergencyContactRequestsController, AdminEmergencyContactRequestsController],
  providers: [EmergencyContactRequestsRepository, EmergencyContactRequestsService],
  exports: [EmergencyContactRequestsService],
})
export class EmergencyContactRequestsModule {}
