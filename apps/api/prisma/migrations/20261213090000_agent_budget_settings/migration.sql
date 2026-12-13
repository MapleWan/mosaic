-- 智能体预算与闸门配置入库：站点级（site_settings）+ 用户级（users）
-- 全部可空：null = 未自定义，运行时回落 AGENT_* 环境变量，再回落 packages/shared 的 AGENT_LIMITS 默认。

-- AlterTable: SiteSetting
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_max_steps" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_wall_clock_ms" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_user_concurrency" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_global_concurrency" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_busy_retry_after_seconds" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_token_budget_cap" INTEGER;
ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "agent_daily_token_limit_cap" INTEGER;

-- AlterTable: User
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "agent_token_budget" INTEGER;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "agent_daily_token_limit" INTEGER;
