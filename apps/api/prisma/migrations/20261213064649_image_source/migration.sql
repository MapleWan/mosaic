-- CreateEnum
CREATE TYPE "ImageSource" AS ENUM ('library', 'agent');

-- AlterTable
ALTER TABLE "images" ADD COLUMN     "source" "ImageSource" NOT NULL DEFAULT 'library';
