import { useStore } from "zustand";

import {
  type SaveStatus,
  type WhiteboardCommander,
  type WhiteboardState,
  whiteboardCommander,
  whiteboardStore,
} from "@/whiteboard/store";

export type { SaveStatus, WhiteboardCommander, WhiteboardState };

/**
 * Commander for the whiteboard: a stable bundle of store actions with no
 * state of its own. Components read reactive state through
 * {@link useWhiteboardStore} and perform work through this hook, so the
 * underlying state library can be replaced without touching consumers.
 */
export function useWhiteboard(): WhiteboardCommander {
  return whiteboardCommander;
}

/**
 * Reactive subscription into the whiteboard store. Returns the selected
 * slice; components re-render only when the slice changes identity.
 */
export function useWhiteboardStore<T>(
  selector: (state: WhiteboardState) => T,
): T {
  return useStore(whiteboardStore, selector);
}
