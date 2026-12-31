BEGIN;

CREATE OR REPLACE FUNCTION "remove_personal_references"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "knowledge_links" WHERE
        ("source_type" = TG_ARGV[0] AND "source_id" = OLD.id)
        OR ("target_type" = TG_ARGV[0] AND "target_id" = OLD.id);
    RETURN OLD;
END;
$$;

-- 保留既有关系和记忆正文，统一使用手动关联及原有的记忆来源类型。
ALTER TABLE "knowledge_links" DROP COLUMN "origin";
UPDATE "growth_records" SET "data" = jsonb_set("data", '{source}', '"manual"')
WHERE "data"->>'kind' = 'memory' AND "data"->>'source' IN ('note', 'journal');

-- 只在已有收藏时归档引用。空库不创建归档，应用不再访问此表。
LOCK TABLE "writing_materials" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "writing_materials") THEN
        CREATE SCHEMA IF NOT EXISTS "maple_archive";
        ALTER TABLE "writing_materials" SET SCHEMA "maple_archive";
    ELSE
        DROP TABLE "writing_materials";
    END IF;
END;
$$;

COMMIT;
