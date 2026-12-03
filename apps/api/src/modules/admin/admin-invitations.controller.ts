import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateInvitationInputSchema,
  type CreateInvitationInput,
  type InvitationDto,
} from '@maple/shared';
import { AdminAuthGuard, CurrentAdmin } from '../../common/admin-auth/admin-auth.guard.js';
import type { AdminRequestContext } from '../../common/http/request-context.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AdminService } from './admin.service.js';

/** 邀请管理：生成（明文 token 仅返回一次）/ 列表 / 撤销 */
@Controller('admin/invitations')
@UseGuards(AdminAuthGuard)
export class AdminInvitationsController {
  constructor(private readonly admin: AdminService) {}

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateInvitationInputSchema)) input: CreateInvitationInput,
    @CurrentAdmin() admin: AdminRequestContext,
  ): Promise<InvitationDto> {
    return this.admin.createInvitation(admin.id, input);
  }

  @Get()
  list(): Promise<InvitationDto[]> {
    return this.admin.listInvitations();
  }

  /** 撤销：已使用的邀请 409；重复撤销幂等成功 */
  @Delete(':id')
  @HttpCode(204)
  revoke(@Param('id') id: string): Promise<void> {
    return this.admin.revokeInvitation(id);
  }
}
