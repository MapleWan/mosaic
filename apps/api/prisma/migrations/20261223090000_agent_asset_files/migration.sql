-- CreateTable
CREATE TABLE "agent_asset_files" (
    "id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "is_executable" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_asset_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_asset_files_asset_id_idx" ON "agent_asset_files"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_asset_files_asset_id_path_key" ON "agent_asset_files"("asset_id", "path");

-- AddForeignKey
ALTER TABLE "agent_asset_files" ADD CONSTRAINT "agent_asset_files_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "agent_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
