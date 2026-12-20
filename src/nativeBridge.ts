import { CapacitorPluginListenerHandle, getCapacitor, isCapacitorNative } from './runtime.js';

export type StatusBarTheme = 'light' | 'dark';
export type HapticStyle = 'light' | 'medium' | 'heavy';

export interface StatusBarOptions {
  theme: StatusBarTheme;
  backgroundColor?: string;
  overlaysWebView?: boolean;
}

export interface NetworkConnectionState {
  connected: boolean;
  connectionType: 'wifi' | 'cellular' | 'none' | 'unknown';
}

function getPlugin<T = any>(name: string): T | null {
  const cap = getCapacitor();
  return (cap?.Plugins?.[name] as T | undefined) ?? null;
}

/**
 * Syncs Android/iOS StatusBar and <meta name="theme-color"> with the active app theme.
 */
export async function syncStatusBar(options: StatusBarOptions): Promise<void> {
  const bg = options.backgroundColor ?? (options.theme === 'dark' ? '#0f172a' : '#faf8ff');
  if (typeof document !== 'undefined') {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta && document.head) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    if (meta) meta.content = bg;
  }

  if (!isCapacitorNative()) return;
  const statusBar = getPlugin('StatusBar');
  if (!statusBar) return;

  try {
    if (typeof statusBar.setOverlaysWebView === 'function') {
      await statusBar.setOverlaysWebView({ overlay: options.overlaysWebView ?? false });
    }
    if (typeof statusBar.setStyle === 'function') {
      // Capacitor StatusBar: DARK = light icons on dark bg, LIGHT = dark icons on light bg
      await statusBar.setStyle({ style: options.theme === 'dark' ? 'DARK' : 'LIGHT' });
    }
    if (typeof statusBar.setBackgroundColor === 'function') {
      await statusBar.setBackgroundColor({ color: bg });
    }
  } catch {
    // safe no-op if StatusBar plugin unavailable
  }
}

export async function tapHaptic(style: HapticStyle = 'light'): Promise<void> {
  if (!isCapacitorNative()) return;
  const haptics = getPlugin('Haptics');
  if (!haptics?.impact) return;
  const mapped = style === 'heavy' ? 'HEAVY' : style === 'medium' ? 'MEDIUM' : 'LIGHT';
  try {
    await haptics.impact({ style: mapped });
  } catch {
    // safe no-op
  }
}

export async function notifyHaptic(type: 'success' | 'warning' | 'error' = 'success'): Promise<void> {
  if (!isCapacitorNative()) return;
  const haptics = getPlugin('Haptics');
  if (!haptics?.notification) return;
  const mapped = type === 'error' ? 'ERROR' : type === 'warning' ? 'WARNING' : 'SUCCESS';
  try {
    await haptics.notification({ type: mapped });
  } catch {
    // safe no-op
  }
}

export async function dismissKeyboard(): Promise<void> {
  if (typeof document !== 'undefined') {
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function') {
      active.blur();
    }
  }
  if (!isCapacitorNative()) return;
  const keyboard = getPlugin('Keyboard');
  if (!keyboard?.hide) return;
  try {
    await keyboard.hide();
  } catch {
    // safe no-op
  }
}

/**
 * Opens an external URL in Android Chrome Custom Tabs / iOS SFSafariViewController when running
 * inside Capacitor with @capacitor/browser, falling back to window.open on web.
 */
export async function openExternalUrl(url: string, toolbarColor?: string): Promise<void> {
  const trimmed = (url || '').trim();
  if (!trimmed) return;

  if (isCapacitorNative()) {
    const browser = getPlugin('Browser');
    if (browser?.open) {
      try {
        await browser.open({
          url: trimmed,
          ...(toolbarColor ? { toolbarColor } : {}),
        });
        return;
      } catch {
        // fall through to window.open
      }
    }
  }

  if (typeof window !== 'undefined') {
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  }
}

export async function minimizeApp(): Promise<void> {
  if (!isCapacitorNative()) return;
  const app = getPlugin('App');
  try {
    await app?.minimizeApp?.();
  } catch {
    // safe no-op
  }
}

export async function getNetworkStatus(): Promise<NetworkConnectionState> {
  if (isCapacitorNative()) {
    const network = getPlugin('Network');
    if (network?.getStatus) {
      try {
        const res = await network.getStatus();
        return {
          connected: Boolean(res?.connected),
          connectionType: normalizeConnectionType(res?.connectionType),
        };
      } catch {
        // fall through
      }
    }
  }

  const online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  return {
    connected: online,
    connectionType: online ? 'unknown' : 'none',
  };
}

export async function subscribeNetworkStatus(
  listener: (status: NetworkConnectionState) => void,
): Promise<() => void> {
  if (isCapacitorNative()) {
    const network = getPlugin('Network');
    if (network?.addListener) {
      try {
        const handle: CapacitorPluginListenerHandle = await network.addListener(
          'networkStatusChange',
          (raw: any) => {
            listener({
              connected: Boolean(raw?.connected),
              connectionType: normalizeConnectionType(raw?.connectionType),
            });
          },
        );
        return () => {
          void handle?.remove?.();
        };
      } catch {
        // fall through to browser events
      }
    }
  }

  if (typeof window === 'undefined') return () => {};
  const onOnline = () => listener({ connected: true, connectionType: 'unknown' });
  const onOffline = () => listener({ connected: false, connectionType: 'none' });
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}

/**
 * Native key-value storage via @capacitor/preferences with automatic localStorage mirror/fallback.
 */
export async function storageGet(key: string): Promise<string | null> {
  if (isCapacitorNative()) {
    const prefs = getPlugin('Preferences');
    if (prefs?.get) {
      try {
        const res = await prefs.get({ key });
        if (typeof res?.value === 'string') return res.value;
      } catch {
        // fall back to localStorage
      }
    }
  }
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return null;
}

export async function storageSet(key: string, value: string): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // ignore
    }
  }
  if (isCapacitorNative()) {
    const prefs = getPlugin('Preferences');
    if (prefs?.set) {
      try {
        await prefs.set({ key, value });
      } catch {
        // ignore
      }
    }
  }
}

function normalizeConnectionType(raw: unknown): NetworkConnectionState['connectionType'] {
  if (raw === 'wifi' || raw === 'cellular' || raw === 'none') return raw;
  return 'unknown';
}
