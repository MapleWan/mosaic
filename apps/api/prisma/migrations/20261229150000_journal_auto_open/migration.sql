ALTER TABLE "users"
  ADD COLUMN "journal_auto_open" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "journal_opened_on" DATE;
