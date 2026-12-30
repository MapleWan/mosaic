import { fromMarkdown } from 'mdast-util-from-markdown';

/** 只替换真实链接的目标，避免改动代码块、标题、alt 和原 Markdown 排版。 */
export async function rewritePostImages(
  text: string,
  resolve: (url: string) => Promise<string>,
): Promise<string> {
  const root = fromMarkdown(text);
  const refs: { start: number; url: string }[] = [];
  type Node = { type: string; position?: typeof root.position; children?: Node[]; url?: string };
  function visit(node: Node) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) {
      const raw = text.slice(start, end);
      if (node.url && (node.type === 'image' || node.type === 'link' || node.type === 'definition')) {
        const prefix = node.type === 'definition' ? ']:' : '](';
        const marker = raw.indexOf(prefix, (node.children?.at(-1)?.position?.end.offset ?? start) - start);
        const offset = raw.indexOf(node.url, marker + 2);
        if (marker >= 0 && offset >= 0) refs.push({ start: start + offset, url: node.url });
      } else if (node.type === 'html') {
        for (const match of raw.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/gi)) {
          refs.push({ start: start + match.index + match[0].length - match[2].length - 1, url: match[2] });
        }
      }
    }
    if (node.children) for (const child of node.children) visit(child);
  }
  visit(root);
  const output: string[] = [];
  let cursor = 0;
  for (const { start, url } of refs.sort((a, b) => a.start - b.start)) {
    output.push(text.slice(cursor, start), await resolve(url));
    cursor = start + url.length;
  }
  return output.join('') + text.slice(cursor);
}
