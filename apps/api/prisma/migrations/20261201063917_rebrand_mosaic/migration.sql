-- AlterTable
ALTER TABLE "site_settings" ALTER COLUMN "site_title" SET DEFAULT 'Mosaic';

-- 仅迁移旧默认站名，保留站长已自定义的描述。
UPDATE "site_settings"
SET "site_title" = 'Mosaic',
    "site_description" = CASE
        WHEN "site_description" = '' THEN '把零散的思考，拼成自己的风景。'
        ELSE "site_description"
    END
WHERE "site_title" IN ('Maple', 'mosaic');
