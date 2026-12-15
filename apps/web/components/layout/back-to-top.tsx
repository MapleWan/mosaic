"use client";

import * as React from "react";
import { ArrowUpIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 阅读到一定位置后出现，避免在页首与主要内容争抢注意力。 */
export function BackToTop({ raised = false }: { raised?: boolean }) {
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const update = () => setVisible(window.scrollY > 480);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  function scrollToTop() {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label="回到顶部"
      tabIndex={visible ? 0 : -1}
      aria-hidden={!visible}
      onClick={scrollToTop}
      /* 与智能体入口按钮同一条右缘基线：贴着页面主体而不是视口最右侧 */
      style={{ right: "max(1rem, calc((100vw - var(--container-page)) / 2))" }}
      className={cn(
        "fixed z-30 rounded-full border-border/70 bg-card/85 px-3 shadow-sm backdrop-blur-md",
        // 右下角已经有智能体浮层按钮时往上让一档，并在它上方留出呼吸间隙
        raised ? "bottom-[5.25rem]" : "bottom-5",
        "transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <ArrowUpIcon className="size-3.5" aria-hidden />
      回到顶部
    </Button>
  );
}
