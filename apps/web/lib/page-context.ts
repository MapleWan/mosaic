import type { AgentPageContext } from "@maple/shared";

/**
 * 「就当前页面提问」：从路由推导出随消息附带的页面标识。
 *
 * 契约是 packages/shared 的 AgentPageContextSchema——只带定位标识（slug / day / q），
 * 不带正文与 DOM 文本；模型拿标识走工具现取事实。这里解析不出实体（别人的文章、
 * 编辑器草稿、settings、分享页等读不到 / 不该读的页面）就返回 null，宁缺毋滥。
 *
 * 空间 slug 与顶级路由同层（/[space]/...），靠保留字名单区分——名单以
 * apps/web/app 下的真实路由目录为准，新增顶级目录时记得同步。
 */
const RESERVED_TOP_LEVEL = new Set([
  "about",
  "agents",
  "api",
  "images",
  "invite",
  "journal",
  "login",
  "s",
  "search",
  "settings",
  "u",
]);

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 顶级保留路径之外的 /[space]/... 才可能是空间页 */
function isSpaceSlug(segment: string): boolean {
  return !RESERVED_TOP_LEVEL.has(segment.toLowerCase());
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * 由 pathname + 查询串推导页面上下文。
 *
 * `search` 传 `window.location.search`（含 "?"）：usePathname 不带查询串，
 * 而浮层在根布局里用 useSearchParams 会牵连整页的静态渲染 bailout，
 * 所以由宿主在打开 / 路由变化时读一次 location，再传进来做纯函数解析。
 */
export function derivePageContext(
  pathname: string,
  search = "",
): AgentPageContext | null {
  const segments = pathname.split("/").filter(Boolean).map(decode);
  if (segments.length === 0) return null;

  const params = new URLSearchParams(search);
  const [head, second] = segments;

  switch (head) {
    case "about":
      return { kind: "page", name: "about" };
    case "search": {
      const q = params.get("q")?.trim();
      return q ? { kind: "search", q: q.slice(0, 100) } : null;
    }
    case "journal": {
      // /journal 时间线（?day= 选中）、/journal/log 今日日志、/journal/todos 待办、/journal/notes 便笺墙
      if (!second) {
        const day = params.get("day");
        return {
          kind: "journal",
          view: "timeline",
          ...(day && DAY_PATTERN.test(day) ? { day } : {}),
        };
      }
      if (segments.length === 2) {
        const view = { log: "log", todos: "todos", notes: "notes" }[second] as
          | "log"
          | "todos"
          | "notes"
          | undefined;
        return view ? { kind: "journal", view } : null;
      }
      return null;
    }
    default:
      break;
  }

  // /[space] 与 /[space]/{posts|series|tags}/...
  if (!isSpaceSlug(head)) return null;
  const spaceSlug = head;
  if (!second) return { kind: "space", spaceSlug };
  if (segments.length !== 3) {
    // /posts/new、/[slug]/edit、/[slug]/share 等：编辑器与管理页不带上下文
    return null;
  }
  const leaf = segments[2];
  switch (second) {
    case "posts":
      // posts/new 也是三段，但那是编辑器新建页
      return leaf === "new" ? null : { kind: "post", spaceSlug, slug: leaf };
    case "series":
      return { kind: "series", spaceSlug, slug: leaf };
    case "tags":
      return { kind: "tag", spaceSlug, tag: leaf.slice(0, 50) };
    default:
      return null;
  }
}

/** chip 上给用户看的一句话（不含实现细节，让用户知道「这一问会带上它」） */
export function describePageContext(context: AgentPageContext): string {
  switch (context.kind) {
    case "post":
      return "当前文章";
    case "space":
      return `空间「${context.spaceSlug}」`;
    case "series":
      return `系列「${context.slug}」`;
    case "tag":
      return `标签「${context.tag}」`;
    case "journal": {
      const label = {
        timeline: "日志时间线",
        log: "今日日志",
        todos: "待办清单",
        notes: "便笺墙",
      }[context.view];
      return context.day ? `${label}（${context.day}）` : label;
    }
    case "search":
      return `搜索结果「${context.q}」`;
    case "page":
      return "关于页";
  }
}
