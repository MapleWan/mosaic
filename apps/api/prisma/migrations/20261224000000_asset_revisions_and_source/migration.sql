-- CreateEnum
CREATE TYPE "AssetGenerationMethod" AS ENUM ('ai', 'human', 'imported', 'derived');

-- AlterTable
ALTER TABLE "agent_assets" ADD COLUMN     "author_name" TEXT,
ADD COLUMN     "author_url" TEXT,
ADD COLUMN     "current_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "derived_from_id" TEXT,
ADD COLUMN     "generation_method" "AssetGenerationMethod",
ADD COLUMN     "source_url" TEXT;

-- CreateTable
CREATE TABLE "asset_revisions" (
    "id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "content" TEXT NOT NULL DEFAULT '',
    "tags" TEXT NOT NULL DEFAULT '',
    "category" "MemoryCategory",
    "scope" "AssetScope" NOT NULL DEFAULT 'user',
    "files_snapshot" JSONB NOT NULL DEFAULT '[]',
    "change_note" TEXT,
    "changed_by" TEXT NOT NULL DEFAULT 'web',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_revisions_asset_id_version_idx" ON "asset_revisions"("asset_id", "version" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "asset_revisions_asset_id_version_key" ON "asset_revisions"("asset_id", "version");

-- AddForeignKey
ALTER TABLE "asset_revisions" ADD CONSTRAINT "asset_revisions_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "agent_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
