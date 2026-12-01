"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BoxesIcon,
  CheckIcon,
  ChevronDownIcon,
  ImageIcon,
  LayoutGridIcon,
  LogOutIcon,
  MenuIcon,
  PenLineIcon,
  SearchIcon,
  SettingsIcon,
  UserRoundIcon,
} from "lucide-react";
import { toast } from "sonner";

import { SearchCommand, OPEN_SEARCH_EVENT } from "@/components/search/search-command";
import { ThemeControls } from "@/components/theme/theme-controls";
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
import { cn } from "@/lib/utils";
import type { SpaceDto, Viewer } from "@maple/shared";

type SiteHeaderProps = {
  viewer: Viewer;
  spaces: SpaceDto[];
  siteName?: string;
};

function Brand({ siteName = "Mosaic" }: { siteName?: string }) {
  return (
    <Link
      href="/"
      aria-label={`${siteName} 首页`}
      className="group flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
    >
      <span className="relative grid size-9 place-items-center overflow-hidden rounded-[0.7rem] bg-primary text-primary-foreground ring-1 ring-primary/25 transition-transform duration-200 group-hover:-rotate-3">
        <span aria-hidden className="font-serif text-lg leading-none font-semibold transition-transform duration-300 ease-[var(--ease-maple)] group-hover:-rotate-6">
          M
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_12%,rgb(255_255_255/0.45),transparent_62%)]"
        />
      </span>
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
  onNavigate,
}: {
  spaces: SpaceDto[];
  currentSpaceId?: string;
  onNavigate?: () => void;
}) {
  if (spaces.length === 0) {
    return (
      <p className="px-2 py-3 text-sm text-muted-foreground">
        还没有空间。登录后可以在「设置 / 空间管理」里创建。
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
            {space.id === currentSpaceId && <CheckIcon className="size-3.5 shrink-0" aria-hidden />}
            {space.visibility === "private" && (
              <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-0.5 text-[0.6rem] text-muted-foreground">
                私密
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SpacesMenu({ spaces, currentSpace }: { spaces: SpaceDto[]; currentSpace?: SpaceDto }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={currentSpace ? `切换空间，当前为 ${currentSpace.name}` : "切换空间"}
          className="gap-1.5 rounded-full text-muted-foreground hover:text-foreground"
        >
          <BoxesIcon className="size-4 shrink-0" aria-hidden />
          <span className="max-w-40 truncate">{currentSpace?.name ?? "空间"}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-60 transition-transform duration-[var(--motion-standard)] ease-[var(--ease-maple)] data-[state=open]:rotate-180" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-72 border-border/70 bg-popover/85 p-2 backdrop-blur-xl"
      >
        <DropdownMenuLabel className="px-2 pb-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
          切换空间
        </DropdownMenuLabel>
        {spaces.length === 0 ? (
          <p className="px-2 pb-2 text-xs text-muted-foreground">暂无空间</p>
        ) : (
          spaces.map((space) => (
            <DropdownMenuItem
              key={space.id}
              asChild
              className={cn(
                "items-start gap-2 py-2",
                space.id === currentSpace?.id && "bg-accent",
              )}
            >
              <Link href={`/${space.slug}`} aria-current={space.id === currentSpace?.id ? "page" : undefined}>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{space.name}</span>
                  {space.description && (
                    <span className="mt-0.5 truncate text-xs text-muted-foreground">
                      {space.description}
                    </span>
                  )}
                </span>
                {space.id === currentSpace?.id && (
                  <CheckIcon className="size-4 shrink-0 text-accent-foreground" aria-hidden />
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
  const targetSpace = currentSpace ?? spaces[0];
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
    >
      <Link href={href}>
        <PenLineIcon className="size-4" aria-hidden />
        <span className="hidden sm:inline">{label}</span>
      </Link>
    </Button>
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

  const initial = (viewer.user?.username ?? "M").slice(0, 1).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`账户菜单：${viewer.user?.username ?? "站长"}`}
          className="grid size-9 place-items-center rounded-full border border-border/70 bg-card/70 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          {initial}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-56 border-border/70 bg-popover/85 backdrop-blur-xl"
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {viewer.user?.username ?? "站长"}
        </DropdownMenuLabel>
        <DropdownMenuGroup>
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
}: {
  viewer: Viewer;
  spaces: SpaceDto[];
  currentSpace?: SpaceDto;
}) {
  const [open, setOpen] = React.useState(false);
  const router = useRouter();
  const [signingOut, setSigningOut] = React.useState(false);
  const close = () => setOpen(false);
  const writeSpace = currentSpace ?? spaces[0];
  const writeHref = writeSpace ? `/${writeSpace.slug}/posts/new` : null;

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

          <div className="flex flex-col gap-1.5">
            <p className="px-1 text-[0.65rem] uppercase tracking-[0.18em] text-muted-foreground">
              空间
            </p>
            <SpaceList spaces={spaces} currentSpaceId={currentSpace?.id} onNavigate={close} />
          </div>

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
              {writeHref && (
                <Button asChild variant="default" className="w-full justify-center gap-2">
                  <Link href={writeHref} onClick={close}>
                    <PenLineIcon className="size-4" aria-hidden />
                    写文章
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

export function SiteHeader({ viewer, spaces, siteName = "Mosaic" }: SiteHeaderProps) {
  const pathname = usePathname();
  const currentSpace = spaces.find(
    (space) => pathname === `/${space.slug}` || pathname.startsWith(`/${space.slug}/`),
  );

  return (
    <header
      id="top"
      className={cn(
        "sticky top-0 z-40 border-b border-border/60",
        "bg-background/70 backdrop-blur-xl backdrop-saturate-150",
        "supports-[backdrop-filter]:bg-background/60",
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Brand siteName={siteName} />

        <div className="ml-2 hidden md:flex">
          <SpacesMenu spaces={spaces} currentSpace={currentSpace} />
        </div>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <SearchCommand spaces={spaces} />
          <WritePostButton viewer={viewer} spaces={spaces} currentSpace={currentSpace} />
          <ThemeControls className="hidden lg:flex" />
          <div className="hidden md:flex">
            <AccountArea viewer={viewer} />
          </div>
          <MobileNav viewer={viewer} spaces={spaces} currentSpace={currentSpace} />
        </div>
      </div>
    </header>
  );
}
