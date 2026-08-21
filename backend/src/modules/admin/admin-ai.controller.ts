import { Body, Controller, Delete, Get, Param, Put, UseGuards } from '@nestjs/common';
import { AdminAiService } from './admin-ai.service';
import { AdminAuthGuard } from './admin.guard';
import { SetProviderKeyDto, SetProviderModelsDto, SetProviderPriorityDto, SetRoleModelsDto } from './dto';

/**
 * Admin-managed platform AI configuration (provider keys, failover priority,
 * per-provider and per-role model lists). All routes require an admin token;
 * responses never contain raw API keys. Response envelopes follow the admin
 * API `{ success: true, ... }` convention — see ADMIN_API.md for the shapes.
 */
@Controller('api/admin/ai')
@UseGuards(AdminAuthGuard)
export class AdminAiController {
  constructor(private readonly adminAi: AdminAiService) {}

  @Get('providers')
  async listProviders() {
    const providers = await this.adminAi.listProviders();
    return { success: true as const, providers };
  }

  @Put('providers/priority')
  async setPriority(@Body() dto: SetProviderPriorityDto) {
    const providers = await this.adminAi.setPriority(dto.order);
    return {
      success: true as const,
      order: [...providers].sort((a, b) => a.priority - b.priority).map((p) => p.id),
    };
  }

  @Put('providers/:provider/key')
  async setProviderKey(@Param('provider') provider: string, @Body() dto: SetProviderKeyDto) {
    const { validationWarning, ...info } = await this.adminAi.setProviderKey(provider, dto.apiKey);
    return {
      success: true as const,
      keyPreview: info.keyPreview,
      keySource: 'db' as const,
      validated: !validationWarning,
      ...(validationWarning ? { validationWarning } : {}),
    };
  }

  @Delete('providers/:provider/key')
  async clearProviderKey(@Param('provider') provider: string) {
    await this.adminAi.clearProviderKey(provider);
    return { success: true as const };
  }

  @Put('providers/:provider/models')
  async setProviderModels(@Param('provider') provider: string, @Body() dto: SetProviderModelsDto) {
    const info = await this.adminAi.setProviderModels(provider, dto.models);
    return { success: true as const, models: info.models };
  }

  @Delete('providers/:provider/models')
  async clearProviderModels(@Param('provider') provider: string) {
    const info = await this.adminAi.clearProviderModels(provider);
    return { success: true as const, models: info.models };
  }

  @Get('role-models')
  async getRoleModels() {
    const byRole = await this.adminAi.getRoleModels();
    const roles = Object.fromEntries(
      Object.entries(byRole).map(([role, v]) => [role, v.models]),
    );
    const sources = Object.fromEntries(
      Object.entries(byRole).map(([role, v]) => [role, v.source]),
    );
    return { success: true as const, roles, sources };
  }

  @Put('role-models/:role')
  async setRoleModels(@Param('role') role: string, @Body() dto: SetRoleModelsDto) {
    const result = await this.adminAi.setRoleModels(role, dto.models);
    return { success: true as const, models: result.models };
  }

  @Delete('role-models/:role')
  async clearRoleModels(@Param('role') role: string) {
    const result = await this.adminAi.clearRoleModels(role);
    return { success: true as const, models: result.models };
  }
}
