-- CreateTable
CREATE TABLE "image_gen_model_configs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" "LlmProvider" NOT NULL,
    "base_url" TEXT NOT NULL,
    "api_key_cipher" TEXT,
    "api_key_hint" TEXT,
    "model_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "image_gen_model_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "image_gen_model_configs_user_id_idx" ON "image_gen_model_configs"("user_id");

-- 每个用户至多一条默认文生图配置。
-- partial unique index 无法在 Prisma schema 里声明（prisma 不支持 WHERE 子句），
-- 只在此处维护；后续若改动这里，务必同步 prisma/schema.prisma 的注释。
CREATE UNIQUE INDEX "image_gen_model_configs_user_default_key" ON "image_gen_model_configs"("user_id") WHERE "is_default";

-- AddForeignKey
ALTER TABLE "image_gen_model_configs" ADD CONSTRAINT "image_gen_model_configs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;