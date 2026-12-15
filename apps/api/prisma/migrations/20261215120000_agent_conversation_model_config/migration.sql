-- 会话级模型记忆：每条会话记住自己切换到的模型配置。
-- null = 跟随「设置 → AI 模型」里的默认模型；不建外键，模型配置被删后这里悬空，前端回落默认。
ALTER TABLE "agent_conversations" ADD COLUMN IF NOT EXISTS "model_config_id" TEXT;
