BEGIN;

CREATE TABLE "knowledge_links" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "source_type" TEXT NOT NULL CHECK ("source_type" IN ('post', 'journal', 'note', 'growth_memory')),
    "source_id" TEXT NOT NULL,
    "target_type" TEXT NOT NULL CHECK ("target_type" IN ('post', 'journal', 'note', 'growth_memory')),
    "target_id" TEXT NOT NULL,
    "origin" TEXT NOT NULL CHECK ("origin" IN ('manual', 'draft', 'journal', 'memory', 'review')),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (("source_type", "source_id") <> ("target_type", "target_id"))
);
CREATE INDEX "knowledge_links_user_id_source_type_source_id_idx"
    ON "knowledge_links" ("user_id", "source_type", "source_id");
CREATE INDEX "knowledge_links_user_id_target_type_target_id_idx"
    ON "knowledge_links" ("user_id", "target_type", "target_id");

-- 首次添加确定方向，从任一端重复添加（含并发）都只保留一条。
CREATE UNIQUE INDEX "knowledge_links_pair_key" ON "knowledge_links" (
    "user_id",
    LEAST("source_type" || ':' || "source_id", "target_type" || ':' || "target_id"),
    GREATEST("source_type" || ':' || "source_id", "target_type" || ':' || "target_id")
);

CREATE TABLE "writing_materials" (
    "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "source_type" TEXT NOT NULL CHECK ("source_type" IN ('post', 'journal', 'note', 'growth_memory')),
    "source_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "source_type", "source_id")
);

-- 多态引用无法声明普通外键。所有删除路径（含后台批量删空间）与清理同一事务；
-- 写引用时对两端取行锁，避免校验后、写入前被删除。
CREATE FUNCTION "remove_personal_references"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "knowledge_links" WHERE
        ("source_type" = TG_ARGV[0] AND "source_id" = OLD.id)
        OR ("target_type" = TG_ARGV[0] AND "target_id" = OLD.id);
    DELETE FROM "writing_materials" WHERE "source_type" = TG_ARGV[0] AND "source_id" = OLD.id;
    RETURN OLD;
END;
$$;

CREATE TRIGGER "remove_post_references" AFTER DELETE ON "posts"
    FOR EACH ROW EXECUTE FUNCTION "remove_personal_references"('post');
CREATE TRIGGER "remove_journal_references" AFTER DELETE ON "daily_entries"
    FOR EACH ROW EXECUTE FUNCTION "remove_personal_references"('journal');
CREATE TRIGGER "remove_note_references" AFTER DELETE ON "sticky_notes"
    FOR EACH ROW EXECUTE FUNCTION "remove_personal_references"('note');
CREATE TRIGGER "remove_growth_references" AFTER DELETE ON "growth_records"
    FOR EACH ROW EXECUTE FUNCTION "remove_personal_references"('growth_memory');

COMMIT;
