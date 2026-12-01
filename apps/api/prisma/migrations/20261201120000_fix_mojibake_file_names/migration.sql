-- 修复历史 mojibake：busboy 曾按 latin1 解码 multipart 文件名，
-- 中文文件名以「ãå²é£…」这类乱码落库，并被编辑器写进正文图片 alt。
-- 这里把 latin1 字节流重新按 UTF-8 解码还原 images.original_name，
-- 再按图片 ID 定位正文中的 Markdown 图片语法，仅重写仍带乱码特征的 alt
-- （含 latin1 高位字符、且不含真正中文），作者自行改过的 alt 不受影响。
-- convert_to 遇到超出 latin1 的字符、convert_from 遇到非法 UTF-8 都会报错，
-- 统一被异常分支跳过；纯 ASCII 名字不进入循环。可重复执行。
DO $$
DECLARE
  r RECORD;
  fixed text;
  pattern text;
  replacement text;
BEGIN
  FOR r IN
    SELECT id, original_name
    FROM images
    WHERE original_name ~ ('[' || chr(128) || '-' || chr(255) || ']')
  LOOP
    BEGIN
      fixed := convert_from(convert_to(r.original_name, 'LATIN1'), 'UTF8');
    EXCEPTION WHEN others THEN
      CONTINUE;
    END;

    CONTINUE WHEN fixed IS NOT DISTINCT FROM r.original_name;

    UPDATE images SET original_name = fixed WHERE id = r.id;

    -- 按图片 ID 匹配 Markdown 图片语法；alt 兼容转义的反斜杠与方括号
    pattern := '!\[(?=[^\]]*[' || chr(128) || '-' || chr(255) || '])(?![^\]]*[' || chr(256) || '-' || chr(1114111) || '])(?:[^\]\\]|\\.)*\]\(/api/images/' || r.id || '\)';
    replacement := '![' || replace(fixed, '\', '\\') || '](/api/images/' || r.id || ')';

    UPDATE posts
    SET content_md = regexp_replace(content_md, pattern, replacement, 'g')
    WHERE content_md LIKE '%/api/images/' || r.id || '%';
  END LOOP;
END $$;