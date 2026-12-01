"use client";

import * as React from "react";
import { ArrowUpIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 阅读到一定位置后出现，避免在页首与主要内容争抢注意力。 */
export function BackToTop() {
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
      className={cn(
        "fixed right-4 bottom-5 z-30 rounded-full border-border/70 bg-card/85 px-3 shadow-sm backdrop-blur-md sm:right-6",
        "transition-all duration-[var(--motion-standard)] ease-[var(--ease-maple)]",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <ArrowUpIcon className="size-3.5" aria-hidden />
      回到顶部
    </Button>
  );
}
