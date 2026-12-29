"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { claimJournalAutoOpen } from "@/lib/api/journal";

// 挂在根布局，只在登录后首次进入、或隔天重新显示标签页时检查。
// 不监听午夜，也不在站内切换路由时重新触发。
export function JournalAutoOpen() {
  const router = useRouter();
  const pathname = usePathname();
  const editing = useRef(false);
  const [autoOpened, setAutoOpened] = useState(false);

  useEffect(() => {
    editing.current = false;
    if (pathname !== "/journal") setAutoOpened(false);
  }, [pathname]);

  useEffect(() => {
    let checkedDay = "";
    let cancelled = false;
    let interaction = 0;
    const interrupt = () => {
      interaction++;
    };
    function onInput() {
      editing.current = true;
      interrupt();
    }

    async function check() {
      if (document.hidden || cancelled || editing.current) return;
      const { pathname: path, href } = window.location;
      if (/^\/(login|invite|screensaver|s)(\/|$)/.test(path)) return;
      const day = new Date().toDateString();
      if (checkedDay === day) return;
      checkedDay = day;
      const start = interaction;
      try {
        const { open } = await claimJournalAutoOpen();
        // 直接进入每日记录也算当天已打开，不打断历史回看和日志编辑。
        if (!open || /^\/journal(\/|$)/.test(path)) return;
        if (cancelled || document.hidden || start !== interaction || location.href !== href) return;
        setAutoOpened(true);
        router.push("/journal");
      } catch {
        // 自动打开失败时保留原页面，下次进入可重试。
        checkedDay = "";
      }
    }

    function onVisibility() {
      if (document.hidden) interrupt();
      else void check();
    }
    // 等待一次挂载完成，避免 StrictMode 的试挂载消耗当天机会。
    const timer = window.setTimeout(check, 0);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("input", onInput);
    document.addEventListener("pointerdown", interrupt);
    document.addEventListener("keydown", interrupt);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("input", onInput);
      document.removeEventListener("pointerdown", interrupt);
      document.removeEventListener("keydown", interrupt);
    };
  }, [router]);

  if (!autoOpened || pathname !== "/journal") return null;
  return (
    <div className="mx-auto max-w-4xl px-4 pt-5 sm:px-6">
      <Button variant="outline" size="sm" onClick={() => router.back()}>
        <ArrowLeftIcon aria-hidden />
        返回原页面
      </Button>
    </div>
  );
}
