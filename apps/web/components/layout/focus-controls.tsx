"use client";

import * as React from "react";
import { Focus, Maximize, Minimize, X } from "lucide-react";
import { toast } from "sonner";

export function useFocusMode() {
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !document.fullscreenElement &&
          !document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"]')) {
        setFocused(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focused]);
  return { focused, setFocused };
}

export function FocusControls({ focused, setFocused, label }: ReturnType<typeof useFocusMode> & { label: string }) {
  const [available, setAvailable] = React.useState(false);
  const [full, setFull] = React.useState(false);
  const owned = React.useRef(false);
  React.useEffect(() => {
    function sync() {
      setFull(!!document.fullscreenElement);
      if (!document.fullscreenElement) owned.current = false;
    }
    setAvailable(!!document.fullscreenEnabled);
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (owned.current && document.fullscreenElement === document.documentElement)
        void document.exitFullscreen().catch(() => {});
    };
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        owned.current = true;
      }
    } catch {
      toast.error("浏览器未允许切换全屏，可使用专注模式");
    }
  }
  const focusLabel = focused ? "退出专注模式" : label;
  const fullLabel = full ? "退出全屏" : "浏览器全屏";
  const style = "grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground";
  return (
    <div className="focus-controls flex shrink-0 items-center">
      <button type="button" className={style} aria-pressed={focused} title={focusLabel} aria-label={focusLabel}
        onClick={event => { event.currentTarget.blur(); setFocused(!focused); }}>
        {focused ? <X size={17} /> : <Focus size={17} />}
      </button>
      {available && (
        <button type="button" className={style} title={fullLabel} aria-label={fullLabel} onClick={toggleFullscreen}>
          {full ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      )}
    </div>
  );
}
