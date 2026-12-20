-- Extension guard：镜像 init 已启用 pgvector，这里幂等补一句，保证任何库重放迁移都不依赖镜像配置
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'personal',
    "source_type" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" vector(1024),
    "embedding_model" TEXT,
    "embedded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "knowledge_chunks_user_scope_idx" ON "knowledge_chunks"("user_id", "scope", "source_type");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_scope_source_idx" ON "knowledge_chunks"("scope", "source_type", "source_id", "chunk_index");

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HNSW 余弦索引（KnowledgeChunk 检索主路径）
-- 故意写成 partial index（WHERE embedding IS NOT NULL）：Prisma 7.10 的 @@index 不支持 Hnsw 类型，
-- 普通索引会在下次 migrate dev 时被判为漂移误删，而 schema engine 会忽略 partial index（同 partial unique 先例）。
CREATE INDEX IF NOT EXISTS "knowledge_chunks_embedding_idx"
  ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops)
  WHERE "embedding" IS NOT NULL;

-- RenameIndex
ALTER INDEX "post_views_post_id_viewer_key_day_idx" RENAME TO "post_views_post_id_viewer_key_day_key";
