import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  UseGuards,
  HttpStatus,
  HttpException,
  Logger,
} from '@nestjs/common';
import { AuthGuard } from '@/common/guards/auth.guard';
import { CurrentUser } from '@/common/decorators/user.decorator';
import { User } from '@/types';
import { DatabaseService } from './database.service';

/**
 * Managed per-project Postgres provisioning.
 *
 *   POST   /api/projects/:projectId/database  → provision (idempotent); returns
 *                                               the connection string once.
 *   GET    /api/projects/:projectId/database  → status only, never credentials.
 *   DELETE /api/projects/:projectId/database  → drop schema + role + row.
 *
 * Provisioning rides on the global per-IP rate limit guard (no extra limiter).
 */
@Controller('api/projects')
@UseGuards(AuthGuard)
export class DatabaseController {
  private readonly logger = new Logger(DatabaseController.name);

  constructor(private readonly database: DatabaseService) {}

  @Post(':projectId/database')
  async provision(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    await this.assertOwnership(user.id, projectId);
    try {
      const database = await this.database.provision(projectId);
      return { success: true, database };
    } catch (err) {
      this.logger.error(
        `provision(${projectId}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new HttpException(
        { success: false, error: 'Database provisioning failed' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  @Get(':projectId/database')
  async status(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    await this.assertOwnership(user.id, projectId);
    const database = await this.database.getStatus(projectId);
    if (!database) {
      throw new HttpException(
        { success: false, error: 'No database provisioned for this project' },
        HttpStatus.NOT_FOUND,
      );
    }
    return { success: true, database };
  }

  @Delete(':projectId/database')
  async deprovision(@CurrentUser() user: User, @Param('projectId') projectId: string) {
    await this.assertOwnership(user.id, projectId);
    try {
      const removed = await this.database.deprovision(projectId);
      if (!removed) {
        throw new HttpException(
          { success: false, error: 'No database provisioned for this project' },
          HttpStatus.NOT_FOUND,
        );
      }
      return { success: true, projectId };
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(
        `deprovision(${projectId}) failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new HttpException(
        { success: false, error: 'Database deprovisioning failed' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  private async assertOwnership(userId: string, projectId: string): Promise<void> {
    const owned = await this.database.assertProjectOwnership(userId, projectId);
    if (!owned) {
      throw new HttpException({ success: false, error: 'Project not found' }, HttpStatus.NOT_FOUND);
    }
  }
}
