-- CreateEnum
CREATE TYPE "HomeView" AS ENUM ('site', 'space', 'journal');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "default_space_id" TEXT,
ADD COLUMN     "home_view" "HomeView" NOT NULL DEFAULT 'site';

-- CreateIndex
CREATE INDEX "users_default_space_id_idx" ON "users"("default_space_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_default_space_id_fkey" FOREIGN KEY ("default_space_id") REFERENCES "spaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;
