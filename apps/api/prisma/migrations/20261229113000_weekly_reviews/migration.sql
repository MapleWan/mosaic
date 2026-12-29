-- 每用户每周至多一份 AI 复盘。重新生成、删除报告都不改动已经采纳的待办。
CREATE TABLE "weekly_reviews" (
    "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "week_start" DATE NOT NULL,
    "report" JSONB NOT NULL,
    "source_version" TEXT NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "weekly_reviews_pkey" PRIMARY KEY ("user_id", "week_start")
);

CREATE TABLE "review_actions" (
    "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "week_start" DATE NOT NULL,
    "suggestion" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "todo_id" TEXT REFERENCES "todo_items"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "review_actions_pkey" PRIMARY KEY ("user_id", "week_start", "suggestion")
);
CREATE INDEX "review_actions_todo_id_idx" ON "review_actions"("todo_id");
