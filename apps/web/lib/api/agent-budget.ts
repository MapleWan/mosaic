/**
 * 用户级智能体 token 预算设置（浏览器端）。
 *
 * - GET /agent-budget：自己的自定义值 + 生效值 + 站点天花板/硬下限
 * - PATCH /agent-budget：字段省略 = 不修改；null = 清除自定义、跟随站点默认
 *
 * 接口只挂 SessionGuard，不挂 AgentsEnabledGuard：站点关闭智能体时
 * 设置页也要能维护额度，而不是对着 404 报错。
 */
import type { AgentBudgetSettingsDto, UpdateAgentBudgetInput } from "@maple/shared";

import { CSRF_HEADER, api, ensureCsrfToken } from "./client";

export async function getAgentBudget(): Promise<AgentBudgetSettingsDto> {
  return api.get<AgentBudgetSettingsDto>("/agent-budget");
}

export async function updateAgentBudget(
  input: UpdateAgentBudgetInput,
): Promise<AgentBudgetSettingsDto> {
  const token = await ensureCsrfToken();
  return api.patch<AgentBudgetSettingsDto>("/agent-budget", input, {
    headers: token ? { [CSRF_HEADER]: token } : {},
  });
}
