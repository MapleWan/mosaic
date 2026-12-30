"use client";

import { SpaceIcon } from "@/components/space-icon";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUpRight, Blocks, BookOpen, CalendarDays, Compass, ImageIcon, LockKeyhole,
  LogOutIcon, Menu, Palette, PanelLeft, PenLine, Plus, Search, SettingsIcon, Sparkles,
  StickyNote, UserRoundIcon, type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { MosaicMark } from "@/components/brand/mosaic-mark";
import { SpacesMenu } from "@/components/layout/spaces-menu";
import { imageUrl } from "@/components/post/post-card";
import { SearchCommand, OPEN_SEARCH_EVENT } from "@/components/search/search-command";
import { ThemeControls, ThemeMenuSection } from "@/components/theme/theme-controls";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger,
} from "@/components/ui/sheet";
import { NotesLauncher } from "@/components/notes/notes-launcher";
import { AgentLauncher } from "@/components/agents/agent-launcher";
import { signOut as requestSignOut } from "@/lib/api/auth";
import { SITE_HOME_HREF } from "@/lib/site-home";
import { cn } from "@/lib/utils";
import type { SpaceDto, Viewer } from "@maple/shared";

type SiteHeaderProps = {
  viewer: Viewer;
  spaces: SpaceDto[];
  siteName?: string;
  /** 站点开关 + 已登录：app/layout 已经合好，这里只管画不画入口 */
  agentsEnabled?: boolean;
};

function Brand({ siteName = "Mosaic" }: { siteName?: string }) {
  return (
    <Link
      href="/"
      aria-label={`${siteName} 站点主页`}
      className="group min-w-0 flex items-center gap-1.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
    >
      <MosaicMark animated className="size-9 shrink-0 transition-transform duration-200 group-hover:-rotate-3" />
      <span className="truncate font-serif text-xl font-semibold tracking-tight">{siteName}</span>
    </Link>
  );
}

function UserAvatar({
  user,
  className,
}: {
  user: { username?: string; avatarImageId?: string | null } | undefined;
  className?: string;
}) {
  const initial = (user?.username ?? "M").slice(0, 1).toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full border border-border/70 bg-card/70 font-medium text-foreground",
        className,
      )}
    >
      {user?.avatarImageId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl(user.avatarImageId)}
          alt=""
          className="size-full object-cover"
          width={40}
          height={40}
        />
      ) : (
        initial
      )}
    </span>
  );
}

function AccountArea({ viewer }: { viewer: Viewer }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  async function signOut() {
    setPending(true);
    try {
      const result = await requestSignOut();
      if (!result.ok) {
        // 失败不能刷新/跳转：否则页面看起来已退出，实际会话仍在
        toast.error(result.message);
        return;
      }
      router.refresh();
      router.push("/");
    } finally {
      setPending(false);
    }
  }

  if (!viewer.authenticated) {
    return (
      <Button asChild variant="ghost" size="sm" className="rounded-full">
        <Link href="/login">
          <UserRoundIcon className="size-4" aria-hidden />
          登录
        </Link>
      </Button>
    );
  }

  const displayName = viewer.user?.displayName?.trim() || viewer.user?.username || "我的账户";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`账户菜单：${viewer.user?.username ?? "我的账户"}`}
          className="grid place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          <UserAvatar
            user={viewer.user}
            className="size-9 text-sm transition-colors hover:border-primary/40 hover:bg-card"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-2.5">
          <UserAvatar user={viewer.user} className="size-9 text-sm" />
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-sm font-medium text-foreground">{displayName}</span>
            {viewer.user && (
              <span className="truncate text-xs text-muted-foreground">@{viewer.user.username}</span>
            )}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuGroup>
          {viewer.user && (
            <DropdownMenuItem asChild>
              <Link href={`/u/${viewer.user.username}`} className="gap-2">
                <UserRoundIcon className="size-4" aria-hidden />
                个人主页
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href="/images" className="gap-2">
              <ImageIcon className="size-4" aria-hidden />
              图片库
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings" className="gap-2">
              <SettingsIcon className="size-4" aria-hidden />
              设置
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <ThemeMenuSection />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={pending}
          onSelect={(event) => {
            event.preventDefault();
            void signOut();
          }}
          className="gap-2"
        >
          <LogOutIcon className="size-4" aria-hidden />
          {pending ? "退出中…" : "退出登录"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Destination = { href: string; label: string; icon: LucideIcon; spaceIcon?: SpaceDto["icon"]; private?: boolean };

function NavigationLink({ item, active }: { item: Destination; active: boolean }) {
  return (
    <Link href={item.href} title={item.label} aria-label={item.label}
      aria-current={active ? "page" : undefined} className="work-link">
      {item.spaceIcon ? <SpaceIcon icon={item.spaceIcon} /> : <item.icon aria-hidden />}
      <span className="truncate">{item.label}</span>
      {item.private && <LockKeyhole className="ml-auto size-3.5!" aria-label="私密空间" />}
    </Link>
  );
}

const journal = { href: "/journal", label: "每日记录", icon: CalendarDays };
const notes = { href: "/journal/notes", label: "便笺", icon: StickyNote };
const settings = { href: "/settings", label: "设置", icon: SettingsIcon };

function openSearch() {
  window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
}

export function SiteHeader({ viewer, spaces, siteName = "Mosaic", agentsEnabled = false }: SiteHeaderProps) {
  const path = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [quick, setQuick] = React.useState(false);
  const mine = viewer.authenticated ? spaces.filter(s => s.canManage) : [];
  const current = mine.find(s => path === "/" + s.slug || path.startsWith("/" + s.slug + "/"));
  const fallback = mine.find(s => s.id === viewer.user?.defaultSpaceId) ?? mine[0];
  const target = current ?? fallback;
  const compose = target ? "/" + target.slug + "/posts/new" : "/settings/spaces";
  const preview = current && path === "/" + current.slug + "/public";
  const focus = /^\/[^/]+\/posts\/[^/]+(?:\/edit)?$/.test(path) || /^\/s\/[^/]+$/.test(path);
  const chat = path === "/agents";
  const work = viewer.authenticated && !focus && !preview &&
    (!!current || /^\/(journal|images|agents|assets|settings)(\/|$)/.test(path));
  const [previous, setPrevious] = React.useState("");
  const tools: Destination[] = [
    ...(agentsEnabled ? [{href: "/agents", label: "智能体", icon: Sparkles}] : []),
    {href: "/assets", label: "资产", icon: Blocks},
    {href: "/images", label: "图片库", icon: ImageIcon},
  ];
  const active = (href: string) => href === "/journal"
    ? path.startsWith("/journal") && !path.startsWith(notes.href)
    : path === href || path.startsWith(href + "/");
  const [chatExpanded, setChatExpanded] = React.useState(false);
  const compact = chat ? !chatExpanded : collapsed;
  const quickAvailable = viewer.authenticated && (path !== notes.href || agentsEnabled);

  React.useEffect(() => {
    setMore(false);
    setQuick(false);
    if (work) setPrevious(path + window.location.search);
  }, [path, work]);
  React.useEffect(() => {
    if (!quickAvailable) return;
    function toggle(e: KeyboardEvent) {
      if (e.altKey && e.code === "Slash") {
        e.preventDefault();
        setQuick(value => !value);
      }
    }
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [quickAvailable]);

  const search = <button type="button" className="work-link" aria-label="搜索" title="搜索 (⌘/Ctrl K)"
    onClick={() => {setMore(false); openSearch();}}>
    <Search /><span>搜索</span><kbd className="ml-auto text-xs text-muted-foreground">⌘ K</kbd>
  </button>;
  const quickButton = quickAvailable && <button type="button" className="work-link" title="快捷工具 (Alt + /)"
    aria-label="快捷工具" aria-expanded={quick} onClick={() => {setMore(false); setQuick(v => !v);}}>
    <PenLine /><span>快捷工具</span>
  </button>;

  return (
    <>
      <div hidden><SearchCommand spaces={spaces} viewer={viewer} /></div>
      {work ? (
        <>
          <aside id="top" className="work-side" data-compact={compact} aria-label="个人工作台">
            <div className="flex items-center justify-between gap-1 px-1 pb-4">
              {!compact && <Brand siteName={siteName} />}
              <button type="button" onClick={() => chat ? setChatExpanded(!chatExpanded) : setCollapsed(!collapsed)}
                className="rounded-md p-2 text-muted-foreground hover:bg-accent"
                aria-label={compact ? "展开导航" : "收起导航"} aria-expanded={!compact}>
                <PanelLeft className="size-4" />
              </button>
            </div>
            <nav className="min-h-0 flex-1 overflow-y-auto" aria-label="工作台导航">
              {search}
              {[journal,notes].map(item => <NavigationLink key={item.href} item={item} active={active(item.href)} />)}
              <p className="work-group">我的空间</p>
              {mine.map(s => <NavigationLink key={s.id} active={s.id === current?.id}
                item={{href: "/" + s.slug, label: s.name, spaceIcon: s.icon, icon: BookOpen, private: s.visibility === "private"}} />)}
              {!mine.length && <NavigationLink item={{...settings, href:"/settings/spaces",label:"创建空间",icon:Plus}} active={false} />}
              <p className="work-group">工具</p>
              {tools.map(item => <NavigationLink key={item.href} item={item} active={active(item.href)} />)}
              {quickButton}
              {(target && (!current || path !== "/" + current.slug)) && (
                <NavigationLink item={{href: compose, label: "写文章", icon: Plus}} active={false} />
              )}
            </nav>
            <Link className="work-link" href={SITE_HOME_HREF} title="社区" aria-label="社区"><Compass /><span>社区</span><ArrowUpRight className="ml-auto" /></Link>
            <div className="work-user">
              <AccountArea viewer={viewer} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{viewer.user?.displayName || viewer.user?.username}</span>
              {!compact && <Link href="/settings" aria-label="设置" className="p-2"><SettingsIcon className="size-4" /></Link>}
            </div>
          </aside>
          <nav className="work-bottom" aria-label="工作台导航">
            <SpacesMenu spaces={mine} currentSpace={current} defaultSpaceId={viewer.user?.defaultSpaceId} side="top" mobile />
            <Link href="/journal" aria-current={path.startsWith("/journal") ? "page" : undefined}><CalendarDays />每日</Link>
            <Link href={compose} aria-label={target ? "写文章" : "创建空间"}><Plus className="size-10! rounded-xl bg-primary p-2 text-primary-foreground" /></Link>
            <Link href={SITE_HOME_HREF}><Compass />社区</Link>
            <Sheet open={more} onOpenChange={setMore}>
              <SheetTrigger><Menu />更多</SheetTrigger>
              <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto p-4">
                <SheetHeader className="p-0"><SheetTitle>更多</SheetTitle></SheetHeader>
                <div className="work-menu" onClick={e => { if ((e.target as Element).closest("a")) setMore(false); }}>
                  {search}
                  {[notes,...tools,settings].map(item => <NavigationLink key={item.href} item={item} active={active(item.href)} />)}
                  {quickButton}
                  <div className="mt-3 flex items-center gap-3 border-t pt-3"><AccountArea viewer={viewer} />{viewer.user?.username}</div>
                </div>
              </SheetContent>
            </Sheet>
          </nav>
        </>
      ) : !focus && (
        <header id="top" className="sticky top-0 z-40 border-b border-border/60 bg-background/90 backdrop-blur-xl">
          <div className="mx-auto flex h-15 max-w-6xl items-center gap-2 px-4 sm:gap-5 sm:px-6">
            <Brand siteName={siteName} />
            <Link className="hidden text-sm text-muted-foreground hover:text-primary sm:inline" href={SITE_HOME_HREF}>社区</Link>
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
              <Button variant="ghost" size="icon-sm" aria-label="搜索" onClick={openSearch}><Search /></Button>
              {viewer.authenticated ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={preview ? "/" + current.slug : previous || (fallback ? "/" + fallback.slug : "/journal")}>
                    工作台 <ArrowUpRight className="hidden sm:block" />
                  </Link>
                </Button>
              ) : (
                <>
                  <ThemeControls className="max-sm:hidden" />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="sm:hidden" aria-label="外观设置">
                        <Palette />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      <ThemeMenuSection />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}
              <AccountArea viewer={viewer} />
            </div>
          </div>
        </header>
      )}
      {quickAvailable && (
        <div className="launcher-dock" role="toolbar" aria-label="快捷工具" hidden={!quick}>
          <NotesLauncher />
          {agentsEnabled && <AgentLauncher user={viewer.user} />}
          <button className="px-3 py-1" aria-label="关闭快捷工具" onClick={() => setQuick(false)}>×</button>
        </div>
      )}
    </>
  );
}
