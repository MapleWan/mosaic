import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  AddLinksSchema, CountLinksSchema, PersonalQuerySchema,
  PersonalRefSchema, type AddLinks, type CountLinks,
  type PersonalQuery, type PersonalRef, type Viewer,
} from '@maple/shared';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { PersonalKnowledgeService } from './personal-knowledge.service.js';

// 只对本人 Web 会话开放，不使用资产检索的 AnyAuthGuard。
@Controller('personal-knowledge')
@UseGuards(SessionGuard)
export class PersonalKnowledgeController {
  constructor(private readonly knowledge: PersonalKnowledgeService) {}

  @Get('records')
  @Header('Cache-Control', 'private, no-store')
  records(@CurrentViewer() viewer: Viewer,
    @Query(new ZodValidationPipe(PersonalQuerySchema)) input: PersonalQuery) {
    return this.knowledge.find(viewer.user!.id, input);
  }

  @Get('links')
  @Header('Cache-Control', 'private, no-store')
  links(@CurrentViewer() viewer: Viewer,
    @Query(new ZodValidationPipe(PersonalRefSchema)) input: PersonalRef) {
    return this.knowledge.links(viewer.user!.id, input);
  }

  @Get('counts')
  @Header('Cache-Control', 'private, no-store')
  counts(@CurrentViewer() viewer: Viewer,
    @Query(new ZodValidationPipe(CountLinksSchema)) input: CountLinks) {
    return this.knowledge.counts(viewer.user!.id, input.type);
  }

  @Post('links')
  @HttpCode(200)
  add(@CurrentViewer() viewer: Viewer,
    @Body(new ZodValidationPipe(AddLinksSchema)) input: AddLinks) {
    return this.knowledge.add(viewer.user!.id, input);
  }

  @Delete('links/:id')
  @HttpCode(204)
  remove(@CurrentViewer() viewer: Viewer, @Param('id', new ZodValidationPipe(PersonalRefSchema.shape.id)) id: string) {
    return this.knowledge.remove(viewer.user!.id, id);
  }
}
