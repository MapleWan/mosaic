-- 文章阅读量：Post 上加累计列 view_count，另建 post_views 明细做去重。
--
-- 口径：
-- - 登录用户按 userId 去重；匿名按 sha256(ip|ua) 前 32 位去重；
-- - day 使用 Asia/Shanghai 自然日（与每日记录同口径）；
-- - 同一 (post_id, viewer_key, day) 只计一次，跨零点重新计数；
-- - owner 自己访问不写入本表（业务侧判断，非 DDL 约束）。

-- AlterTable
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "view_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE IF NOT EXISTS "post_views" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "viewer_key" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "post_views_post_id_viewer_key_day_idx"
    ON "post_views"("post_id", "viewer_key", "day");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "post_views_post_id_day_idx"
    ON "post_views"("post_id", "day");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'post_views_post_id_fkey'
    ) THEN
        ALTER TABLE "post_views"
            ADD CONSTRAINT "post_views_post_id_fkey"
            FOREIGN KEY ("post_id") REFERENCES "posts"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
