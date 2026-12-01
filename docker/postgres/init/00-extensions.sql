-- ============================================================================
-- Maple 数据库初始化脚本（幂等）
--
-- 执行者：POSTGRES_USER（initdb 阶段的 docker-entrypoint 与一次性 db-init 服务都是它）。
--         创建 zhparser 扩展需要 superuser，故不能换成普通业务账号。
-- 挂载点：
--   1) /docker-entrypoint-initdb.d/00-extensions.sql —— 仅空数据卷首次 initdb 时执行；
--   2) db-init 服务 /init/00-extensions.sql —— 每次 infra:up 都执行，保证已有数据卷也能就位。
-- 因此本文件里的每条语句都必须可重复执行。
--
-- 边界：这里只装扩展与文本检索配置。业务表（posts.search_vector、GIN/trigram 索引、
--       share_links 部分唯一索引）由 Prisma 迁移负责，本脚本不触碰任何业务表。
-- ============================================================================

-- ---- 1. 扩展 ---------------------------------------------------------------
-- vector   : 语义检索保留能力（本期不建 embedding 列）
-- zhparser : 中文解析器（依赖 /usr/lib/postgresql/16/lib/zhparser.so + tsearch_data 词典）
-- pg_trgm  : 标题模糊兜底，中文切词不准时仍可 ILIKE/相似度命中
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS zhparser WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- ---- 2. 中文文本检索配置 public.chinese ------------------------------------
-- 新建的 TEXT SEARCH CONFIGURATION 没有 token 映射，必须先建配置再补映射。
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_ts_config c
          JOIN pg_namespace n ON n.oid = c.cfgnamespace
         WHERE c.cfgname = 'chinese'
           AND n.nspname = 'public'
    ) THEN
        CREATE TEXT SEARCH CONFIGURATION public.chinese (PARSER = public.zhparser);
    END IF;
END
$$;

-- ---- 3. token → dictionary 映射 --------------------------------------------
-- 映射名词、动词、形容词、成语、习语、数词、量词、时间词、处所词、名形词、状态词、
-- 区别词、名动词、简称略语、前接成分、后接成分、语素、非语素字、语气词、叹词、拟声词、
-- 未知词；与计划 §11 的清单逐字一致，刻意不映射 w（标点）。
-- 实测提醒（ts_debug）：zhparser 把中文标点「，」「。」归为 u（助词）而不是 w，
-- 因此这两类字符仍会作为 lexeme 进入 tsvector；这与计划给定的映射表相符，不去额外过滤。
-- w 不映射是为了防漂移：换解析器或词典后若标点被归为 w，会自然被丢弃，无需改脚本。
-- 整段映射放在 DO 里判空，保证重复执行不报 "mapping for token type ... already exists"。
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_ts_config_map WHERE mapcfg = 'public.chinese'::regconfig
    ) THEN
        ALTER TEXT SEARCH CONFIGURATION public.chinese
            ADD MAPPING FOR n, v, a, i, e, l, m, t, s, f, b, z, j, h, k, g, o, p, q, r, u, y, x
            WITH simple;
    END IF;
END
$$;

-- ---- 4. 验证查询（注释保留，不在此执行） ----------------------------------
-- 扩展列表：应含 vector / zhparser / pg_trgm
--   SELECT extname, extversion FROM pg_extension ORDER BY 1;
--
-- 分词效果：应切出 中文 / 分词 / 测试 三个 lexeme（顺序按词典切分结果）
--   SELECT to_tsvector('public.chinese', '中文分词测试');
--
-- 逐词诊断（token 类型、是否被丢弃、命中的词典）：
--   SELECT alias, description, token, dictionaries, dictionary
--     FROM ts_debug('public.chinese', '中文分词测试，标点应被丢弃。');
--
-- 映射确认（应列出 23 种 token 类型，不含 w）：
--   SELECT tt.alias, m.maptokentype
--     FROM pg_ts_config_map m
--     JOIN ts_token_type('public.zhparser') tt ON tt.tokid = m.maptokentype
--    WHERE m.mapcfg = 'public.chinese'::regconfig
--    ORDER BY m.maptokentype;
--
-- 业务侧完整检索（posts 表由 Prisma 迁移创建，届时可用）：
--   SELECT id, title
--     FROM posts
--    WHERE search_vector @@ websearch_to_tsquery('public.chinese', '中文 分词')
--    ORDER BY ts_rank_cd(search_vector, websearch_to_tsquery('public.chinese', '中文 分词')) DESC
--    LIMIT 20;
