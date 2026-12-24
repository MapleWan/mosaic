/*
  Warnings:

  - A unique constraint covering the columns `[user_id,fingerprint]` on the table `project_anchors` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "project_anchors_fingerprint_key";

-- CreateIndex
CREATE UNIQUE INDEX "project_anchors_user_id_fingerprint_key" ON "project_anchors"("user_id", "fingerprint");
