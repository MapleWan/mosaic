-- 图片显式可见性：默认 private，已有数据沿用「按空间判定」的旧行为，
-- 因此无需回填；站长可对单张图片显式设为 public（头像 / 分享正文另有多路放行）。
ALTER TABLE "images" ADD COLUMN "visibility" "Visibility" NOT NULL DEFAULT 'private';
