import { getVersion } from "@tauri-apps/api/app";
import { isTauriRuntime } from "./tauri";

export const APP_FALLBACK_VERSION =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.1.1";

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) {
    return APP_FALLBACK_VERSION;
  }
  try {
    const version = await getVersion();
    return version.trim() || APP_FALLBACK_VERSION;
  } catch {
    return APP_FALLBACK_VERSION;
  }
}
