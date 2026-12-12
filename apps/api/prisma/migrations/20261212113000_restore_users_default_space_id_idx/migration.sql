-- 恢复 users.default_space_id 上的索引。
--
-- 背景：该索引由 20261208103000_user_home_view_default_space 的手写 SQL 创建，
-- 但当时没有在 prisma/schema.prisma 的 model User 里声明 @@index([defaultSpaceId])。
-- 20261212021708（migrate dev 自动生成）把「迁移历史里有、schema 里没有」判定为漂移并 drop 掉了它。
-- 现已在 schema 里补上声明，这里把索引重建回来。
--
-- 用 IF NOT EXISTS：生产库从未跑过 20261212021708，索引仍在；本地库已被 drop，需要重建。
-- 不加这个判断，prisma migrate deploy 会在生产库上报 "relation already exists" 直接失败。
CREATE INDEX IF NOT EXISTS "users_default_space_id_idx" ON "users"("default_space_id");
