-- CreateTable
CREATE TABLE "daily_todo_templates" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "daily_todo_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_todo_templates_user_id_idx" ON "daily_todo_templates"("user_id");

-- AddForeignKey
ALTER TABLE "daily_todo_templates" ADD CONSTRAINT "daily_todo_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
