-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "input_attachments" JSONB NOT NULL DEFAULT '[]';
