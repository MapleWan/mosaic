-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('memory', 'rule', 'skill');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('pending', 'active', 'archived', 'stale');

-- CreateEnum
CREATE TYPE "MemoryCategory" AS ENUM ('preference', 'fact', 'lesson');

-- CreateEnum
CREATE TYPE "AssetScope" AS ENUM ('user', 'project');

-- CreateTable
CREATE TABLE "project_anchors" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "remote_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_anchors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_assets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL DEFAULT 'pending',
    "scope" "AssetScope" NOT NULL DEFAULT 'user',
    "project_anchor_id" TEXT,
    "category" "MemoryCategory",
    "title" TEXT NOT NULL DEFAULT '',
    "tags" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "raw_input" TEXT,
    "source_harness" TEXT,
    "promoted_to_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "personal_access_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token_hint" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "personal_access_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_audit_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_id" TEXT,
    "action" TEXT NOT NULL,
    "result" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_anchors_fingerprint_key" ON "project_anchors"("fingerprint");

-- CreateIndex
CREATE INDEX "project_anchors_user_id_idx" ON "project_anchors"("user_id");

-- CreateIndex
CREATE INDEX "agent_assets_user_id_type_status_idx" ON "agent_assets"("user_id", "type", "status");

-- CreateIndex
CREATE INDEX "agent_assets_user_id_scope_status_idx" ON "agent_assets"("user_id", "scope", "status");

-- CreateIndex
CREATE INDEX "agent_assets_project_anchor_id_idx" ON "agent_assets"("project_anchor_id");

-- CreateIndex
CREATE UNIQUE INDEX "personal_access_tokens_token_hash_key" ON "personal_access_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "personal_access_tokens_user_id_idx" ON "personal_access_tokens"("user_id");

-- CreateIndex
CREATE INDEX "asset_audit_logs_user_id_created_at_idx" ON "asset_audit_logs"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "project_anchors" ADD CONSTRAINT "project_anchors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_assets" ADD CONSTRAINT "agent_assets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_assets" ADD CONSTRAINT "agent_assets_project_anchor_id_fkey" FOREIGN KEY ("project_anchor_id") REFERENCES "project_anchors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "personal_access_tokens" ADD CONSTRAINT "personal_access_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

