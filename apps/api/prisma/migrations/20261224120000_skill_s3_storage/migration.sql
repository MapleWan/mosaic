-- 技能文件正文迁移到对象存储（S3）：主文件与附属文件指针列
ALTER TABLE "agent_assets" ADD COLUMN "main_object_key" TEXT NOT NULL DEFAULT '';

ALTER TABLE "agent_asset_files" ADD COLUMN "object_key" TEXT NOT NULL DEFAULT '';

ALTER TABLE "asset_revisions" ADD COLUMN "main_object_key" TEXT NOT NULL DEFAULT '';
