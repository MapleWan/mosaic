import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import {
  CreatePatInputSchema,
  type CreatePatInput,
  type CreatePatResponse,
  type PatDto,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { PatGuard } from '../../common/auth/pat.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PatService } from './pat.service.js';

/**
 * PAT 管理端点：创建 / 列表 / 吊销走浏览器会话，验证走 PAT 自身。
 *
 * 路由前缀：/api/assets/tokens
 */
@Controller('assets/tokens')
export class PatController {
  constructor(private readonly patService: PatService) {}

  /** 创建 PAT — 浏览器会话保护 */
  @Post()
  @UseGuards(SessionGuard)
  create(
    @Body(new ZodValidationPipe(CreatePatInputSchema)) input: CreatePatInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<CreatePatResponse> {
    return this.patService.create(viewer.user!.id, input);
  }

  /** PAT 列表 — 浏览器会话保护 */
  @Get()
  @UseGuards(SessionGuard)
  list(@CurrentViewer() viewer: Viewer): Promise<PatDto[]> {
    return this.patService.list(viewer.user!.id);
  }

  /** 吊销 PAT — 浏览器会话保护 */
  @Delete(':id')
  @UseGuards(SessionGuard)
  @HttpCode(204)
  revoke(@Param('id') id: string, @CurrentViewer() viewer: Viewer): Promise<void> {
    return this.patService.revoke(viewer.user!.id, id);
  }

  /** 验证 PAT — PAT 自身保护（CLI login 验证用） */
  @Post('verify')
  @UseGuards(PatGuard)
  verify(@CurrentViewer() _viewer: Viewer): { valid: boolean } {
    // PatGuard 通过即证明 token 有效
    return { valid: true };
  }
}
