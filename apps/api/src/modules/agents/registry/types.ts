import type { AgentKey, ToolKey } from '@maple/shared';
import type { z } from 'zod';

/**
 * 智能体定义的形状。
 *
 * 一期只有主智能体（assistant）跑通，子智能体留空；但形状现在就定下来，是为了让
 * 「新增一个智能体」这件事只改注册表一行，而不需要动 supervisor 的 prompt 或图：
 * 能力清单、路由候选、catalog 全是从这里读出来的。
 *
 * 约定：prompt 与工具集是**代码**（随版本发布、可 review），数据库只存开关与模型绑定
 * （`agent_settings`），不允许运营侧改 system prompt —— 否则审计里的 version 就失去意义。
 */
export type AgentDefinition<TInput extends z.ZodType = z.ZodType> = {
  key: AgentKey;
  /** 语义化版本，写进 run 审计；灰度发布留的口子 */
  version: string;
  /** 面向用户的能力名 */
  title: string;
  /** 面向模型的能力描述：supervisor 靠它决定要不要交接 */
  description: string;
  systemPrompt: string;
  /** 引用 `tools/registry.ts` 里的 key，不在这里重复定义工具 */
  toolKeys: readonly ToolKey[];
  /**
   * 子智能体的入参 / 出参契约。以 subagent-as-tool 方式接入时，主智能体只会看到
   * outputSchema 校验过的结构化 artifact，看不到中间对话。
   */
  inputSchema: TInput;
  outputSchema: z.ZodType;
  modelPolicy: AgentModelPolicy;
  limits: {
    /** 该智能体单次执行允许的工具循环步数 */
    maxSteps: number;
    /** 单次执行的 token 上限，用于预算裁剪；省略则沿用 run 级预算 */
    tokenBudget?: number;
  };
  /** 是否会产生副作用：'none' 的工具集可自由并行，'write' 必须先出 Proposal */
  sideEffects: 'none' | 'read' | 'write';
};

export type AgentModelPolicy = {
  /**
   * 是否允许该智能体再往下调度子智能体。一期恒为 false —— 只有一层交接，
   * 递归交接会让步数预算和审计都变得难以解释。
   */
  allowHandoff: boolean;
  /** 送给模型的上下文上限（字符数近似口径），超了先截历史再重试 */
  maxContextChars: number;
};
