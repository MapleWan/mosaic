/**
 * 记忆提炼服务：将原始素材经 LLM 提取为结构化记忆条目。
 *
 * 降级策略：无 LLM 配置 / 超时 / 失败时原样入库，不阻断捕获（需求原则5）。
 */

import { Injectable, Logger } from '@nestjs/common';
import { ChatModelFactory } from '../llm/chat-model.factory.js';
import type { MemoryCategory } from '@maple/shared';

export type RefinementResult = {
  title: string;
  content: string;
  category: MemoryCategory;
  tags: string;
  /** 是否经过 LLM 提炼（false = 降级原样入库） */
  refined: boolean;
};

const REFINEMENT_TIMEOUT_MS = 15_000;

const SYSTEM_PROMPT = `你是一个记忆提炼助手。用户会给你一段来自 AI 编程会话的原始素材，你需要从中提取出一条结构化的「记忆」。

记忆是结论性的、可复用的知识点——不是会话日志。

请严格按以下 JSON 格式输出（不要输出其他内容）：
{
  "title": "一句话结论标题（≤30字，用于快速索引）",
  "content": "完整结论与必要上下文（保留关键细节，去除会话噪音）",
  "category": "preference|fact|lesson",
  "tags": "标签1,标签2"
}

类别判断标准：
- preference：用户的偏好、习惯、约定（如"始终用 pnpm"、"commit 用中文"）
- fact：项目事实、架构决策、配置信息（如"数据库用 PostgreSQL 16"）
- lesson：踩坑教训、问题解法（如"OKLCH 下 color-mix 会把色相拽向暖黄"）

注意：
- 标题必须是一句话结论，不是话题描述
- 正文保留足够的上下文使结论可理解、可执行
- 如果素材中包含密钥、token、密码等敏感信息，在 content 中用 [REDACTED] 替代
- 如果素材过于模糊无法提炼出有意义的结论，title 写"无法提炼"，category 写 "fact"`;

@Injectable()
export class RefinementService {
  private readonly logger = new Logger(RefinementService.name);

  constructor(private readonly chatModelFactory: ChatModelFactory) {}

  /**
   * 提炼原始素材为结构化记忆。
   * 失败时降级：标题取首行截断、正文原样、category 默认 fact。
   */
  async refine(userId: string, rawInput: string): Promise<RefinementResult> {
    try {
      const handle = await this.chatModelFactory.create({
        userId,
        streaming: false,
      });

      // 使用 AbortController 做超时控制
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REFINEMENT_TIMEOUT_MS);

      try {
        const response = await handle.model.invoke(
          [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: rawInput },
          ],
          { signal: controller.signal },
        );

        clearTimeout(timeout);

        const text =
          typeof response.content === 'string'
            ? response.content
            : response.content
                .map((c) => (typeof c === 'string' ? c : ((c as { text?: string }).text ?? '')))
                .join('');

        return this.parseResponse(text, rawInput);
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      this.logger.warn(`记忆提炼降级（原样入库）：${String(err)}`);
      return this.fallback(rawInput);
    }
  }

  private parseResponse(text: string, rawInput: string): RefinementResult {
    try {
      // 尝试从响应中提取 JSON
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return this.fallback(rawInput);

      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;

      const title =
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim().slice(0, 200)
          : (rawInput.split('\n')[0]?.slice(0, 200) ?? '');

      const content =
        typeof parsed.content === 'string' && parsed.content.trim() ? parsed.content.trim() : rawInput;

      const category = (['preference', 'fact', 'lesson'] as const).includes(parsed.category as MemoryCategory)
        ? (parsed.category as MemoryCategory)
        : 'fact';

      const tags = typeof parsed.tags === 'string' ? parsed.tags.slice(0, 500) : '';

      // 标题为"无法提炼"时降级
      if (title === '无法提炼') return this.fallback(rawInput);

      return { title, content, category, tags, refined: true };
    } catch {
      return this.fallback(rawInput);
    }
  }

  private fallback(rawInput: string): RefinementResult {
    const firstLine = rawInput.split('\n')[0]?.trim() ?? '';
    return {
      title: firstLine.slice(0, 200) || '未命名记忆',
      content: rawInput,
      category: 'fact',
      tags: '',
      refined: false,
    };
  }
}
