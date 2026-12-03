import {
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
  AdminUserListQuerySchema,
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

  /** 名下仍有空间 / 图片时 409，不做级联删除 */
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.admin.deleteUser(id);
  }
}
