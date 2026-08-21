import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminAiController } from './admin-ai.controller';
import { AdminService } from './admin.service';
import { AdminAgentService } from './admin-agent.service';
import { AdminAiService } from './admin-ai.service';
import { AdminAuthGuard } from './admin.guard';
import { JobQueueModule } from '@/modules/job-queue/job-queue.module';

@Module({
  imports: [JobQueueModule],
  controllers: [AdminController, AdminAiController],
  providers: [AdminService, AdminAgentService, AdminAiService, AdminAuthGuard],
  exports: [AdminService, AdminAgentService, AdminAiService, AdminAuthGuard],
})
export class AdminModule {}
