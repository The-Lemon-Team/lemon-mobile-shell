export interface CapacitorPluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, any>;
}

declare global {
  interface Window {
    Capacitor?: CapacitorGlobal;
    __TAURI_INTERNALS__?: unknown;
    __LEMON_QUICK_MOBILE__?: boolean;
    LemonShareBridge?: {
      consumePendingShare?: () => string | null;
    };
    __LEMON_SHARE_READY__?: boolean;
  }
}

export type MobilePlatform = 'android' | 'ios' | 'web';
export type ShellRuntimeKind = 'capacitor-android' | 'capacitor-ios' | 'tauri' | 'web';

export function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  return window.Capacitor ?? null;
}

export function isCapacitorNative(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.());
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  if ('__TAURI_INTERNALS__' in window && window.__TAURI_INTERNALS__ != null) return true;
  const protocol = window.location?.protocol || '';
  const hostname = window.location?.hostname || '';
  return protocol === 'tauri:' || hostname === 'tauri.localhost';
}

export function getMobilePlatform(): MobilePlatform {
  const cap = getCapacitor();
  const raw = cap?.getPlatform?.();
  if (raw === 'android' || raw === 'ios') return raw;
  return 'web';
}

export function getShellRuntimeKind(): ShellRuntimeKind {
  if (isCapacitorNative()) {
    return getMobilePlatform() === 'ios' ? 'capacitor-ios' : 'capacitor-android';
  }
  if (isTauriRuntime()) return 'tauri';
  return 'web';
}

/**
 * True when running inside a native mobile shell (Capacitor, Tauri mobile, ShareBridge, or explicit flag).
 */
export function isMobileShellRuntime(extraEnvFlag = false): boolean {
  if (extraEnvFlag) return true;
  if (isCapacitorNative()) return true;
  if (isTauriRuntime()) return true;
  if (typeof window !== 'undefined') {
    if (window.__LEMON_QUICK_MOBILE__) return true;
    if ('LemonShareBridge' in window && window.LemonShareBridge) return true;
  }
  return false;
}

export function isNarrowViewport(maxWidthPx = 767): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(`(max-width: ${maxWidthPx}px)`).matches;
}

export function subscribeNarrowViewport(
  listener: (narrow: boolean) => void,
  maxWidthPx = 767,
): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(`(max-width: ${maxWidthPx}px)`);
  const onChange = (ev: MediaQueryListEvent) => listener(ev.matches);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
