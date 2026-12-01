import { describe, expect, it } from 'vitest';
import {
  HEADLINE_SOURCE_SQL,
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  escapeHtml,
  renderHighlight,
} from './search-highlight.util.js';

describe('escapeHtml', () => {
  it('转义 & < > " \' 五个字符', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('& 只转义一次，不会产生 &amp;lt; 之类的二次转义', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  it('中文与哨兵字符原样保留', () => {
    expect(escapeHtml(`中文${HIGHLIGHT_START}内容${HIGHLIGHT_END}`)).toBe(
      `中文${HIGHLIGHT_START}内容${HIGHLIGHT_END}`,
    );
  });
});

describe('renderHighlight', () => {
  it('把哨兵替换为唯一的 <mark> 标签', () => {
    const headline = `${HIGHLIGHT_START}中文${HIGHLIGHT_END}搜索`;

    expect(renderHighlight(headline, '标题')).toBe('<mark>中文</mark>搜索');
  });

  it('先转义再替换哨兵：恶意 <script> 输入不会进入响应', () => {
    const headline = `${HIGHLIGHT_START}<script>alert(1)</script>${HIGHLIGHT_END}`;
    const html = renderHighlight(headline, '标题');

    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toBe('<mark>&lt;script&gt;alert(1)&lt;/script&gt;</mark>');
    // 除 mark 外不允许出现任何原始标签
    expect(html.replace(/<\/?mark>/g, '')).not.toContain('<');
  });

  it('转义引号与 &，避免属性逃逸与实体二次解析', () => {
    expect(renderHighlight('a & b "c" \'d\'', '标题')).toBe(
      'a &amp; b &quot;c&quot; &#39;d&#39;',
    );
  });

  it('headline 为空 / 空白 / null 时回退标题', () => {
    expect(renderHighlight('', '回退标题')).toBe('回退标题');
    expect(renderHighlight('   ', '回退标题')).toBe('回退标题');
    expect(renderHighlight(null, '回退标题')).toBe('回退标题');
    expect(renderHighlight(undefined, '回退标题')).toBe('回退标题');
  });

  it('标题回退同样被转义', () => {
    expect(renderHighlight(null, '<img src=x onerror=alert(1)>')).toBe(
      '&lt;img src=x onerror=alert(1)&gt;',
    );
  });

  it('只有结尾哨兵时不产生未转义内容', () => {
    expect(renderHighlight(`内容${HIGHLIGHT_END}`, '标题')).toBe('内容</mark>');
  });
});

/** 与 HEADLINE_SOURCE_SQL 同构的取文逻辑：摘要命中用摘要，否则回退正文 */
function pickHeadlineSource(
  summary: string,
  contentMd: string,
  title: string,
  keyword: string,
): string {
  if (summary !== '' && summary.includes(keyword)) {
    return summary;
  }
  if (contentMd !== '') {
    return contentMd.slice(0, 1200);
  }
  if (summary !== '') {
    return summary;
  }
  return title;
}

describe('HEADLINE_SOURCE_SQL：摘要无命中时回退正文', () => {
  it('SQL 片段包含正文回退分支（否则关键词只在正文时没有 <mark>）', () => {
    expect(HEADLINE_SOURCE_SQL).toContain('p.summary');
    expect(HEADLINE_SOURCE_SQL).toContain('p.content_md');
    expect(HEADLINE_SOURCE_SQL).toContain('ILIKE q.pattern');
  });

  it('摘要命中关键词时优先用摘要', () => {
    expect(pickHeadlineSource('这里提到了关键词', '正文无命中', '标题', '关键词')).toBe(
      '这里提到了关键词',
    );
  });

  it('关键词仅在正文：取正文片段，渲染结果必须含 <mark>', () => {
    const keyword = 'MapleOnlyInBody';
    const summary = '一篇与关键词无关的摘要';
    const contentMd = `开头铺垫…正文里提到了 ${keyword} 这个词，后面还有内容。`;

    const source = pickHeadlineSource(summary, contentMd, '标题', keyword);
    expect(source).toBe(contentMd);

    // 模拟 ts_headline 在命中处插入哨兵，再走安全渲染
    const headline = source.replace(keyword, `${HIGHLIGHT_START}${keyword}${HIGHLIGHT_END}`);
    const html = renderHighlight(headline, '标题');

    expect(html).toContain(`<mark>${keyword}</mark>`);
  });
});
