"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BoxesIcon,
  CheckIcon,
  ChevronDownIcon,
  HomeIcon,
  ImageIcon,
  LayoutGridIcon,
  LogOutIcon,
  MenuIcon,
  NotebookPenIcon,
  PenLineIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  UserRoundIcon,
} from "lucide-react";
import { toast } from "sonner";

import { MosaicMark } from "@/components/brand/mosaic-mark";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";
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
      className="group flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
    >
      <MosaicMark animated className="size-9 shrink-0 transition-transform duration-200 group-hover:-rotate-3" />
      <span className="flex flex-col leading-none">
        <span className="font-serif text-[1.05rem] font-semibold tracking-tight">{siteName}</span>
        <span className="mt-1.5 text-[0.6rem] uppercase tracking-[0.24em] text-muted-foreground">
          pieces of thought
        </span>
      </span>
    </Link>
  );
}

function SpaceList({
  spaces,
  currentSpaceId,
  defaultSpaceId,
  onNavigate,
}: {
  spaces: SpaceDto[];
  currentSpaceId?: string;
  defaultSpaceId?: string | null;
  onNavigate?: () => void;
}) {
  if (spaces.length === 0) {
    return (
      <p className="px-2 py-3 text-sm text-muted-foreground">
        还没有空间。可以在「设置 / 空间管理」里创建。
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-0.5">
      {spaces.map((space) => (
        <li key={space.id}>
          <Link
            href={`/${space.slug}`}
            onClick={onNavigate}
            aria-current={space.id === currentSpaceId ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2 py-2 text-sm text-foreground/90 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              space.id === currentSpaceId && "bg-accent font-medium text-accent-foreground",
            )}
          >
            <span
              aria-hidden
              className="grid size-6 shrink-0 place-items-center rounded-[calc(var(--radius)*0.5)] bg-accent text-accent-foreground"
            >
              <LayoutGridIcon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">{space.name}</span>
            {space.id === defaultSpaceId && (
              <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-[0.6rem] text-primary">
                默认
              </span>
            )}
            {space.id === currentSpaceId && <CheckIcon className="size-3.5 shrink-0" aria-hidden />}
            {/* 与桌面端 SpacesMenu 同口径：公开中性色、私密琥珀色醒目标注 */}
            <span
              className={cn(
                "shrink-0 rounded-full border px-1.5 py-0.5 text-[0.6rem]",
                space.visibility === "private"
                  ? "border-amber-500/30 text-amber-700 dark:text-amber-300"
                  : "border-border/70 text-muted-foreground",
              )}
            >
              {space.visibility === "private" ? "私密" : "公开"}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SpacesMenu({
  spaces,
  currentSpace,
  defaultSpaceId,
}: {
  spaces: SpaceDto[];
  currentSpace?: SpaceDto;
  defaultSpaceId?: string | null;
}) {
  // 只展示我拥有的空间（canManage）；别人的公共空间不进切换列表，
  // 匿名访客则在 SiteHeader 层直接不渲染本入口。
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={currentSpace ? `我的空间：当前为 ${currentSpace.name}，点击切换` : "我的空间"}
          title={currentSpace ? `我的空间：${currentSpace.name}` : "我的空间"}
          className="gap-1.5 rounded-full text-muted-foreground hover:text-foreground"
        >
          <BoxesIcon className="size-4 shrink-0" aria-hidden />
          {/* 空间名 lg 起展示（lg 收窄到 max-w-32 防撑爆，2xl 放宽到 max-w-40）；中间宽度只留图标 + tooltip */}
          <span className="hidden max-w-32 truncate lg:inline 2xl:max-w-40">
            {currentSpace?.name ?? "我的空间"}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-60 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] data-[state=open]:rotate-180" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="px-2 pb-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
          我的空间
        </DropdownMenuLabel>
        {spaces.length === 0 ? (
          <p className="px-2 pb-2 text-xs text-muted-foreground">
            还没有空间，可在「设置 / 空间管理」里创建。
          </p>
        ) : (
          spaces.map((space) => (
            <DropdownMenuItem
              key={space.id}
              asChild
              className={cn(
                "relative items-start gap-2 py-2",
                space.id === currentSpace?.id && "bg-accent/60 pr-6",
              )}
            >
              <Link href={`/${space.slug}`} aria-current={space.id === currentSpace?.id ? "page" : undefined}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{space.name}</span>
                    {/* 默认空间：首页默认打开的那一个 */}
                    {space.id === defaultSpaceId && (
                      <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-[0.6rem] text-primary">
                        默认
                      </span>
                    )}
                    {/* 公开 / 私密标记：私密用琥珀色与文章卡私密徽标同调 */}
                    <span
                      className={cn(
                        "shrink-0 rounded-full border px-1.5 py-0.5 text-[0.6rem]",
                        space.visibility === "private"
                          ? "border-amber-500/30 text-amber-700 dark:text-amber-300"
                          : "border-border/70 text-muted-foreground",
                      )}
                    >
                      {space.visibility === "private" ? "私密" : "公开"}
                    </span>
                  </span>
                  {space.description && (
                    <span className="mt-0.5 truncate text-xs text-muted-foreground">
                      {space.description}
                    </span>
                  )}
                </span>
                {space.id === currentSpace?.id && (
                  <CheckIcon
                    className="absolute right-2 top-1/2 size-4 shrink-0 -translate-y-1/2 text-primary"
                    aria-hidden
                  />
                )}
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function WritePostButton({
  viewer,
  spaces,
  currentSpace,
}: {
  viewer: Viewer;
  spaces: SpaceDto[];
  currentSpace?: SpaceDto;
}) {
  // 只能写自己 owner 的空间：优先当前所在的自己的空间，否则取自己第一个
  const manageable = spaces.filter((space) => space.canManage);
  const targetSpace =
    currentSpace?.canManage ? currentSpace : (manageable[0] ?? null);
  const target = targetSpace ? `/${targetSpace.slug}/posts/new` : "/settings/spaces";
  const href = viewer.authenticated
    ? target
    : `/login?next=${encodeURIComponent(target)}`;
  const label = targetSpace ? "写文章" : "先创建空间";

  return (
    <Button
      asChild
      size="sm"
      className="rounded-full"
      aria-label={viewer.authenticated ? label : `登录后${label}`}
      title={viewer.authenticated ? label : `登录后${label}`}
    >
      <Link href={href}>
        <PenLineIcon className="size-4" aria-hidden />
        <span className="hidden lg:inline">{label}</span>
      </Link>
    </Button>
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

function MobileNav({
  viewer,
  spaces,
  currentSpace,
  agentsEnabled = false,
}: {
  viewer: Viewer;
  spaces: SpaceDto[];
  currentSpace?: SpaceDto;
  agentsEnabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const [signingOut, setSigningOut] = React.useState(false);
  const close = () => setOpen(false);
  // 与桌面端 SpacesMenu 同口径：只有登录后的自己的空间；写文章也只在其中选
  const mySpaces = viewer.authenticated ? spaces.filter((space) => space.canManage) : [];
  const writeSpace = mySpaces.find((space) => space.id === currentSpace?.id) ?? (mySpaces[0] ?? null);
  const writeHref = writeSpace ? `/${writeSpace.slug}/posts/new` : null;
  const displayName = viewer.user?.displayName?.trim() || viewer.user?.username || "我的账户";

  async function signOut() {
    setSigningOut(true);
    try {
      const result = await requestSignOut();
      if (!result.ok) {
        // 失败保持登录态并给出提示，不关闭抽屉、不跳转
        toast.error(result.message);
        return;
      }
      setOpen(false);
      router.refresh();
      router.push("/");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full md:hidden"
          aria-label="打开导航菜单"
        >
          <MenuIcon className="size-4" aria-hidden />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="glass-panel w-[min(20rem,88vw)] gap-0 border-0 bg-popover/90 p-0 backdrop-blur-2xl"
      >
        <SheetHeader className="gap-1 px-4 pt-4 pb-3">
          <SheetTitle className="font-serif">导航</SheetTitle>
          <SheetDescription className="text-xs">
            {currentSpace ? `当前空间：${currentSpace.name}` : "空间、搜索与主题设置"}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">
          <Button
            variant="outline"
            className="justify-start gap-2 rounded-full"
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
            }}
          >
            <SearchIcon className="size-4" aria-hidden />
            搜索文章…
          </Button>

          {/* 与桌面端同口径：站点主页（社区 feed）与我的空间是两个并列入口。
             必须带 ?view=site：根路径会按「首页默认打开的页面」重定向到默认空间 / 每日记录 */}
          <Button asChild variant="ghost" className="justify-start gap-2 rounded-full">
            <Link href={SITE_HOME_HREF} onClick={close}>
              <HomeIcon className="size-4" aria-hidden />
              站点主页
            </Link>
          </Button>

          {viewer.authenticated && viewer.user && (
            <Link
              href={`/u/${viewer.user.username}`}
              onClick={close}
              className="flex items-center gap-3 rounded-[var(--radius-lg)] border border-border/60 bg-card/40 px-3 py-2.5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <UserAvatar user={viewer.user} className="size-11 text-base" />
              <span className="flex min-w-0 flex-col leading-tight text-left">
                <span className="truncate text-sm font-medium text-foreground">{displayName}</span>
                <span className="truncate text-xs text-muted-foreground">@{viewer.user.username}</span>
              </span>
            </Link>
          )}

          {viewer.authenticated && (
            <div className="flex flex-col gap-1.5">
              <p className="px-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
                我的空间
              </p>
              <SpaceList
                spaces={mySpaces}
                currentSpaceId={currentSpace?.id}
                defaultSpaceId={viewer.user?.defaultSpaceId}
                onNavigate={close}
              />
            </div>
          )}

          <Separator />

          <div className="flex flex-col gap-1.5">
            <p className="px-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
              主题
            </p>
            <ThemeControls />
          </div>
        </div>

        <SheetFooter className="gap-2 border-t border-border/60 px-4 py-4">
          {viewer.authenticated ? (
            <>
              {writeHref ? (
                <Button asChild variant="default" className="w-full justify-center gap-2">
                  <Link href={writeHref} onClick={close}>
                    <PenLineIcon className="size-4" aria-hidden />
                    写文章
                  </Link>
                </Button>
              ) : (
                <Button asChild variant="default" className="w-full justify-center gap-2">
                  <Link href="/settings/spaces" onClick={close}>
                    <PenLineIcon className="size-4" aria-hidden />
                    先创建空间
                  </Link>
                </Button>
              )}
              {/* 「我的主页」已升为抽屉顶部一级入口，脚部不再重复 */}
              <Button asChild variant="ghost" className="w-full justify-center gap-2">
                <Link href="/journal" onClick={close}>
                  <NotebookPenIcon className="size-4" aria-hidden />
                  每日记录
                </Link>
              </Button>
              {agentsEnabled && (
                <Button asChild variant="ghost" className="w-full justify-center gap-2">
                  <Link href="/agents" onClick={close}>
                    <SparklesIcon className="size-4" aria-hidden />
                    智能体
                  </Link>
                </Button>
              )}
              <Button asChild variant="ghost" className="w-full justify-center gap-2">
                <Link href="/settings" onClick={close}>
                  <SettingsIcon className="size-4" aria-hidden />
                  设置
                </Link>
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-center gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={signingOut}
                onClick={() => void signOut()}
              >
                <LogOutIcon className="size-4" aria-hidden />
                {signingOut ? "退出中…" : "退出登录"}
              </Button>
            </>
          ) : (
            <Button asChild className="w-full justify-center gap-2">
              <Link href="/login" onClick={close}>
                <UserRoundIcon className="size-4" aria-hidden />
                登录
              </Link>
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function SiteHeader({ viewer, spaces, siteName = "Mosaic", agentsEnabled = false }: SiteHeaderProps) {
  const pathname = usePathname();
  const currentSpace = spaces.find(
    (space) => pathname === `/${space.slug}` || pathname.startsWith(`/${space.slug}/`),
  );
  // 切换入口只对登录用户开放，且只列我拥有的空间（canManage）；
  // 别人的公共空间从首页聚合流进入，不混进「我的空间」导航。
  const mySpaces = viewer.authenticated ? spaces.filter((space) => space.canManage) : [];
  const myCurrentSpace = mySpaces.find((space) => space.id === currentSpace?.id);

  return (
    <header
      id="top"
      className={cn(
        "sticky top-0 z-40 border-b border-border/60",
        "bg-background/70 backdrop-blur-xl backdrop-saturate-150",
        "supports-[backdrop-filter]:bg-background/60",
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-page items-center gap-2 px-4 sm:px-6">
        <Brand siteName={siteName} />

        {/* 登录后的导航组：站点主页、我的空间（切换）、我的主页与每日记录并列一级入口 */}
        {viewer.authenticated && (
          <div className="ml-2 hidden items-center gap-1 md:flex">
            {/* 站点主页必须带 ?view=site：根路径会按「首页默认打开的页面」重定向，
               不带参数的话这个入口会被弹回用户自己的空间 */}
            <Button
              asChild
              variant="ghost"
              size="sm"
              aria-label="站点主页"
              title="站点主页"
              className={cn(
                "gap-1.5 rounded-full text-muted-foreground hover:text-foreground",
                pathname === "/" && "bg-accent font-medium text-foreground",
              )}
            >
              <Link href={SITE_HOME_HREF}>
                <HomeIcon className="size-4 shrink-0" aria-hidden />
                {/* lg 以下只留图标（aria-label + title 兼顾读屏与悬停），避免 header 一行撑爆 */}
                <span className="hidden lg:inline">站点主页</span>
              </Link>
            </Button>
            <SpacesMenu
              spaces={mySpaces}
              currentSpace={myCurrentSpace}
              defaultSpaceId={viewer.user?.defaultSpaceId}
            />
            {viewer.user && (
              <Button
                asChild
                variant="ghost"
                size="sm"
                aria-label="我的主页"
                title="我的主页"
                className={cn(
                  "gap-1.5 rounded-full text-muted-foreground hover:text-foreground",
                  (pathname === `/u/${viewer.user.username}` || pathname.startsWith(`/u/${viewer.user.username}/`)) &&
                    "bg-accent font-medium text-foreground",
                )}
              >
                <Link href={`/u/${viewer.user.username}`}>
                  <UserRoundIcon className="size-4 shrink-0" aria-hidden />
                  <span className="hidden lg:inline">我的主页</span>
                </Link>
              </Button>
            )}
            {/* 每日记录紧跟「我的主页」，作为一级入口直接可达 */}
            <Button
              asChild
              variant="ghost"
              size="sm"
              aria-label="每日记录"
              title="每日记录"
              className={cn(
                "gap-1.5 rounded-full text-muted-foreground hover:text-foreground",
                (pathname === "/journal" || pathname.startsWith("/journal/")) &&
                  "bg-accent font-medium text-foreground",
              )}
            >
              <Link href="/journal">
                <NotebookPenIcon className="size-4 shrink-0" aria-hidden />
                <span className="hidden lg:inline">每日记录</span>
              </Link>
            </Button>
            {/* 智能体跟每日记录同级，但受站点总开关控制：关掉就连入口一起消失 */}
            {agentsEnabled && (
              <Button
                asChild
                variant="ghost"
                size="sm"
                aria-label="智能体"
                title="智能体"
                className={cn(
                  "gap-1.5 rounded-full text-muted-foreground hover:text-foreground",
                  (pathname === "/agents" || pathname.startsWith("/agents/")) &&
                    "bg-accent font-medium text-foreground",
                )}
              >
                <Link href="/agents">
                  <SparklesIcon className="size-4 shrink-0" aria-hidden />
                  <span className="hidden lg:inline">智能体</span>
                </Link>
              </Button>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <SearchCommand spaces={spaces} viewer={viewer} />
          <WritePostButton viewer={viewer} spaces={spaces} currentSpace={currentSpace} />
          {/* 登录用户的主题切换收进头像菜单；匿名用户没有头像菜单，顶栏保留独立入口 */}
          {!viewer.authenticated && <ThemeControls className="hidden lg:flex" />}
          <div className="hidden md:flex">
            <AccountArea viewer={viewer} />
          </div>
          <MobileNav viewer={viewer} spaces={spaces} currentSpace={currentSpace} agentsEnabled={agentsEnabled} />
        </div>
      </div>
    </header>
  );
}
