import { Body, Controller, Get, HttpCode, Patch, UseGuards } from '@nestjs/common';
import {
  UpdateAgentBudgetInputSchema,
  type AgentBudgetSettingsDto,
  type UpdateAgentBudgetInput,
  type Viewer,
} from '@maple/shared';
import { SessionGuard } from '../../common/auth/session.guard.js';
import { CurrentViewer } from '../../common/auth/current-viewer.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { AgentsService } from './agents.service.js';

/**
 * 用户级智能体 token 预算设置（/api/agent-budget）。
 *
 * 刻意不挂 AgentsEnabledGuard：这是「设置」而不是「能力」——站点总开关关掉时
 * /api/agents/* 一律 404，但用户仍应能在 /settings/ai 里维护自己的额度，
 * 而不是让设置页对着 404 报错。预算的生效口径在 run 时才被读取。
 */
@Controller('agent-budget')
@UseGuards(SessionGuard)
export class AgentBudgetController {
  constructor(private readonly agents: AgentsService) {}

  @Get()
  getBudget(@CurrentViewer() viewer: Viewer): Promise<AgentBudgetSettingsDto> {
    return this.agents.getBudgetSettings(viewer);
  }

  @Patch()
  @HttpCode(200)
  updateBudget(
    @Body(new ZodValidationPipe(UpdateAgentBudgetInputSchema)) input: UpdateAgentBudgetInput,
    @CurrentViewer() viewer: Viewer,
  ): Promise<AgentBudgetSettingsDto> {
    return this.agents.updateBudgetSettings(viewer, input);
  }
}
