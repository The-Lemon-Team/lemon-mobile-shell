import { CapacitorPluginListenerHandle, getCapacitor, isCapacitorNative } from './runtime.js';
import { minimizeApp } from './nativeBridge.js';

/**
 * Return `true` if the back action was consumed (e.g. closed a modal/sheet or navigated up).
 * Return `false` to let lower-priority handlers or default behavior run.
 */
export type BackButtonHandler = () => boolean;

interface BackHandlerEntry {
  id: number;
  priority: number;
  handler: BackButtonHandler;
}

let nextId = 1;
const entries: BackHandlerEntry[] = [];
let nativeHandle: CapacitorPluginListenerHandle | null = null;
let bridgeInitialized = false;
let fallbackHistoryBack = true;

function sortEntries(): void {
  // Higher priority first; for equal priority, most recently registered (LIFO) runs first
  entries.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.id - a.id));
}

export function dispatchBackButton(canGoBack = false): boolean {
  for (const entry of [...entries]) {
    try {
      if (entry.handler()) {
        return true;
      }
    } catch {
      // ignore faulty handler and continue chain
    }
  }

  if (fallbackHistoryBack && canGoBack && typeof window !== 'undefined') {
    window.history.back();
    return true;
  }

  if (isCapacitorNative()) {
    void minimizeApp();
    return true;
  }

  return false;
}

/**
 * Ensures the native Capacitor App `backButton` listener is attached once.
 */
export async function initBackButtonBridge(options?: {
  fallbackHistoryBack?: boolean;
}): Promise<void> {
  if (typeof options?.fallbackHistoryBack === 'boolean') {
    fallbackHistoryBack = options.fallbackHistoryBack;
  }
  if (bridgeInitialized || !isCapacitorNative()) return;

  const appPlugin = getCapacitor()?.Plugins?.App;
  if (!appPlugin?.addListener) return;

  bridgeInitialized = true;
  try {
    nativeHandle = await appPlugin.addListener('backButton', (ev: { canGoBack?: boolean }) => {
      dispatchBackButton(Boolean(ev?.canGoBack));
    });
  } catch {
    bridgeInitialized = false;
  }
}

/**
 * Registers a hardware back button handler. Returns an unsubscribe function.
 * Higher `priority` runs first (e.g. modals = 100, bottom sheets = 50, views = 10).
 */
export function registerBackHandler(handler: BackButtonHandler, priority = 0): () => void {
  const id = nextId++;
  entries.push({ id, priority, handler });
  sortEntries();
  void initBackButtonBridge();

  return () => {
    const idx = entries.findIndex((e) => e.id === id);
    if (idx !== -1) entries.splice(idx, 1);
  };
}

export function resetBackHandlersForTests(): void {
  entries.length = 0;
  fallbackHistoryBack = true;
  void nativeHandle?.remove?.();
  nativeHandle = null;
  bridgeInitialized = false;
}
