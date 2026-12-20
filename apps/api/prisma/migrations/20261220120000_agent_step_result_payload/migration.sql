-- 工具结果的结构化展示载荷（引用卡等）：可空 Json，旧行与未声明载荷的工具保持 NULL
ALTER TABLE "agent_steps" ADD COLUMN "result_payload" JSONB;