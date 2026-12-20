import type { PlatformTarget } from "./types.ts";

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.__TAURI_INTERNALS__ || win.__TAURI__);
}

export function getPlatformTarget(): PlatformTarget {
  return isTauriRuntime() ? "tauri" : "web";
}
