import { create } from "zustand";
import { persist } from "zustand/middleware";

export const CHAT_WIDTH = { min: 280, default: 360, max: 960 } as const;

export function clampChatWidth(width: number) {
  const max = Math.min(CHAT_WIDTH.max, window.innerWidth * 0.7);
  return Math.round(Math.max(CHAT_WIDTH.min, Math.min(max, width)));
}

type ChatState = {
  send: ((text: string) => void) | null;
  setSend: (send: ((text: string) => void) | null) => void;
  focus: ((nodeId: string) => void) | null;
  setFocus: (focus: ((nodeId: string) => void) | null) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  width: number;
  setWidth: (width: number) => void;
  /** The old chat-wide choice, used until a canvas saves Assistant settings. */
  assistantModel: string | null;
  showArchived: boolean;
  setShowArchived: (shown: boolean) => void;
};

export const useChatStore = create<ChatState>()(
  persist(
    (set) => ({
      send: null,
      setSend: (send) => set({ send }),
      focus: null,
      setFocus: (focus) => set({ focus }),
      collapsed: false,
      setCollapsed: (collapsed) => set({ collapsed }),
      width: CHAT_WIDTH.default,
      setWidth: (width) => set({ width }),
      assistantModel: null,
      showArchived: false,
      setShowArchived: (showArchived) => set({ showArchived }),
    }),
    {
      name: "lemmata-chat",
      partialize: ({ collapsed, width, assistantModel }) => ({
        collapsed,
        width,
        assistantModel,
      }),
    },
  ),
);
