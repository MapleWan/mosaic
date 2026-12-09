import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  AdminResetUserPasswordInputSchema,
  AdminUserListQuerySchema,
  type AdminResetUserPasswordInput,
  type AdminUserListItemDto,
  type AdminUserListQuery,
  type Paginated,
} from '@maple/shared';
import { AdminAuthGuard } from '../../common/admin-auth/admin-auth.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AdminService } from './admin.service.js';

/** 站点用户管理：列表 / 禁用 / 启用 / 删除 */
@Controller('admin/users')
@UseGuards(AdminAuthGuard)
export class AdminUsersController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(AdminUserListQuerySchema)) query: AdminUserListQuery,
  ): Promise<Paginated<AdminUserListItemDto>> {
    return this.admin.listUsers(query);
  }

  /** 禁用即踢出：该用户全部会话同步删除 */
  @Patch(':id/disable')
  @HttpCode(200)
  disable(@Param('id') id: string): Promise<AdminUserListItemDto> {
    return this.admin.setUserDisabled(id, true);
  }

  @Patch(':id/enable')
  @HttpCode(200)
  enable(@Param('id') id: string): Promise<AdminUserListItemDto> {
    return this.admin.setUserDisabled(id, false);
  }

  /**
   * 重置站点用户密码：管理员指定新密码，无需旧密码。
   * 重置成功后该用户的全部会话立即失效。
   */
  @Patch(':id/password')
  @HttpCode(200)
  async resetPassword(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AdminResetUserPasswordInputSchema))
    input: AdminResetUserPasswordInput,
  ): Promise<{ ok: true }> {
    await this.admin.resetUserPassword(id, input);
    return { ok: true };
  }

  /** 名下仍有空间 / 图片时 409，不做级联删除 */
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.admin.deleteUser(id);
  }
}
