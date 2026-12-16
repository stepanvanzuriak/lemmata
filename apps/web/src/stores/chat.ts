import { create } from "zustand";
import { persist } from "zustand/middleware";

type ChatState = {
  send: ((text: string) => void) | null;
  setSend: (send: ((text: string) => void) | null) => void;
  focus: ((nodeId: string) => void) | null;
  setFocus: (focus: ((nodeId: string) => void) | null) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  assistantModel: string | null;
  setAssistantModel: (model: string | null) => void;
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
      assistantModel: null,
      showArchived: false,
      setShowArchived: (showArchived) => set({ showArchived }),
      setAssistantModel: (assistantModel) => set({ assistantModel }),
    }),
    {
      name: "lemmata-chat",
      partialize: ({ collapsed, assistantModel }) => ({
        collapsed,
        assistantModel,
      }),
    },
  ),
);
