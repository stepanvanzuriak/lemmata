import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { CHAT_WIDTH, clampChatWidth, useChatStore } from "../../stores/chat";

const STEP = 24;

export function ResizeHandle() {
  const width = useChatStore((state) => state.width);
  const setWidth = useChatStore((state) => state.setWidth);
  const drag = useRef<{ x: number; width: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
    document.body.classList.add("lm-resizing");
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    // The panel sits on the right, so dragging left widens it.
    setWidth(
      clampChatWidth(drag.current.width + drag.current.x - event.clientX),
    );
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    document.body.classList.remove("lm-resizing");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowLeft: STEP, ArrowRight: -STEP }[event.key];
    if (delta !== undefined) {
      event.preventDefault();
      setWidth(clampChatWidth(width + delta));
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      setWidth(clampChatWidth(event.key === "Home" ? 0 : Infinity));
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat"
      aria-valuemin={CHAT_WIDTH.min}
      aria-valuemax={CHAT_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setWidth(CHAT_WIDTH.default)}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors hover:after:bg-lm-accent focus-visible:after:bg-lm-accent"
    />
  );
}
