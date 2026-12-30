"use client";

import * as React from "react";

interface Snapshot {
  text: string;
  start: number;
  end: number;
  top: number;
}

function snapshot(el: HTMLTextAreaElement): Snapshot {
  return { text: el.value, start: el.selectionStart, end: el.selectionEnd, top: el.scrollTop };
}

/** 源码、双栏共用，工具栏替换和缩进也作为一次可撤销编辑。 */
export function useSourceHistory(
  ref: React.RefObject<HTMLTextAreaElement | null>,
  active: boolean,
  current: string,
  change: (value: string) => void,
) {
  const history = React.useRef({
    undo: [] as Snapshot[], redo: [] as Snapshot[],
    before: null as Snapshot | null, last: "", time: 0, cursor: -1,
  });
  function reset() {
    history.current = { undo: [], redo: [], before: null, last: "", time: 0, cursor: -1 };
  }

  function record(value: string, type = "", composing = false) {
    const el = ref.current;
    if (!el) return;
    const h = history.current;
    const previous = h.before ?? { ...snapshot(el), text: current };
    h.before = null;
    if (previous.text === value) return;
    const now = Date.now();
    const group = composing ? "composition" : type;
    const continuation = h.last === group && (composing || (
      ["insertText", "deleteContentBackward", "deleteContentForward"].includes(type) &&
      now - h.time < 650 && previous.start === previous.end && previous.start === h.cursor
    ));
    if (!continuation) {
      h.undo.push(previous);
      if (h.undo.length > 100) h.undo.shift();
    }
    h.last = group;
    h.cursor = el.selectionEnd;
    h.time = now;
    h.redo.length = 0;
    change(value);
  }

  function travel(redo: boolean) {
    const el = ref.current;
    if (!el) return;
    const h = history.current;
    const target = (redo ? h.redo : h.undo).pop();
    if (!target) return;
    (redo ? h.undo : h.redo).push(snapshot(el));
    h.last = "";
    h.before = null;
    change(target.text);
    requestAnimationFrame(() => {
      if (ref.current !== el || el.value !== target.text) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(target.start, target.end);
      el.scrollTop = target.top;
    });
  }

  const onTravel = React.useEffectEvent(travel);
  React.useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    function beforeInput(event: InputEvent) {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        onTravel(event.inputType === "historyRedo");
      } else {
        history.current.before = snapshot(el!);
      }
    }
    function endComposition() { history.current.last = ""; }
    el.addEventListener("beforeinput", beforeInput);
    el.addEventListener("compositionend", endComposition);
    return () => {
      el.removeEventListener("beforeinput", beforeInput);
      el.removeEventListener("compositionend", endComposition);
      history.current.before = null;
      history.current.last = "";
    };
  }, [active, ref]);

  return { record, travel, reset };
}
