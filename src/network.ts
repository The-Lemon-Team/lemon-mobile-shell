import { getNetworkStatus, storageSet } from './nativeBridge.js';

export type LemonNetworkMode = 'lan' | 'tailscale';

export interface NetworkPreset {
  mode: LemonNetworkMode;
  shortLabel: string;
  label: string;
  description: string;
  defaultUrl: string;
}

export type CustomUrlsMap = Partial<Record<LemonNetworkMode, string>>;

export interface EndpointProbeResult {
  mode: LemonNetworkMode;
  url: string;
  ok: boolean;
  latencyMs: number | null;
  statusCode?: number;
  error?: string;
}

export interface NetworkEnvConfig {
  storagePrefix: string;
  presets: Record<LemonNetworkMode, NetworkPreset>;
  healthPath: string;
  defaultMode?: LemonNetworkMode;
  /** Optional legacy localStorage keys to read/write for seamless migration */
  modeStorageKey?: string;
  customUrlsStorageKey?: string;
}

export type NetworkEnvListener = (baseUrl: string, mode: LemonNetworkMode) => void;

export const LEMON_LAN_HOST = '192.168.1.100';
export const LEMON_TAILSCALE_HOST = '100.72.50.18';

export function buildStandardLemonPresets(options: {
  port: number;
  serviceLabel: string;
  lanHost?: string;
  tailscaleHost?: string;
}): Record<LemonNetworkMode, NetworkPreset> {
  const lanHost = options.lanHost ?? LEMON_LAN_HOST;
  const tsHost = options.tailscaleHost ?? LEMON_TAILSCALE_HOST;
  return {
    lan: {
      mode: 'lan',
      shortLabel: 'LAN',
      label: 'LAN (Домашняя сеть)',
      description: `Прямое подключение по домашнему Wi-Fi к ${options.serviceLabel}`,
      defaultUrl: `http://${lanHost}:${options.port}`,
    },
    tailscale: {
      mode: 'tailscale',
      shortLabel: 'Tailscale',
      label: 'Tailscale VPN',
      description: `Защищённый туннель вне дома к ${options.serviceLabel}`,
      defaultUrl: `http://${tsHost}:${options.port}`,
    },
  };
}

export function normalizeApiUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function probeEndpoint(
  mode: LemonNetworkMode,
  baseUrl: string,
  healthPath: string,
  timeoutMs = 3500,
): Promise<EndpointProbeResult> {
  const normalized = normalizeApiUrl(baseUrl);
  const path = healthPath.startsWith('/') ? healthPath : `/${healthPath}`;
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${normalized}${path}`, {
      method: 'GET',
      signal: controller.signal,
    });
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(1, Math.round(now - startedAt));
    if (!res.ok) {
      return {
        mode,
        url: normalized,
        ok: false,
        latencyMs,
        statusCode: res.status,
        error: `HTTP ${res.status}`,
      };
    }
    return {
      mode,
      url: normalized,
      ok: true,
      latencyMs,
      statusCode: res.status,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Таймаут подключения'
          : err.message
        : 'Нет ответа';
    return {
      mode,
      url: normalized,
      ok: false,
      latencyMs: null,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function createNetworkEnvManager(config: NetworkEnvConfig) {
  const modeKey = config.modeStorageKey ?? `${config.storagePrefix}_network_mode`;
  const customUrlsKey = config.customUrlsStorageKey ?? `${config.storagePrefix}_custom_urls`;
  const defaultMode: LemonNetworkMode = config.defaultMode ?? 'lan';
  const listeners = new Set<NetworkEnvListener>();

  function loadMode(): LemonNetworkMode {
    if (typeof window === 'undefined') return defaultMode;
    try {
      const saved = window.localStorage.getItem(modeKey);
      if (saved === 'lan' || saved === 'tailscale') return saved;
    } catch {
      // ignore storage error
    }
    return defaultMode;
  }

  function saveMode(mode: LemonNetworkMode): void {
    void storageSet(modeKey, mode);
  }

  function loadCustomUrls(): CustomUrlsMap {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(customUrlsKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as CustomUrlsMap;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveCustomUrls(urls: CustomUrlsMap): void {
    void storageSet(customUrlsKey, JSON.stringify(urls));
  }

  function resolveBaseUrl(
    mode: LemonNetworkMode = loadMode(),
    customUrls: CustomUrlsMap = loadCustomUrls(),
  ): string {
    const custom = customUrls[mode];
    if (typeof custom === 'string' && custom.trim().length > 0) {
      return normalizeApiUrl(custom);
    }
    return config.presets[mode].defaultUrl;
  }

  function notify(baseUrl: string, mode: LemonNetworkMode): void {
    listeners.forEach((cb) => {
      try {
        cb(baseUrl, mode);
      } catch {
        // ignore listener errors
      }
    });
  }

  function subscribe(cb: NetworkEnvListener): () => void {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }

  async function probe(
    mode: LemonNetworkMode,
    url?: string,
    timeoutMs = 3500,
  ): Promise<EndpointProbeResult> {
    const targetUrl = url ? normalizeApiUrl(url) : resolveBaseUrl(mode);
    return probeEndpoint(mode, targetUrl, config.healthPath, timeoutMs);
  }

  /**
   * Smart reachability check:
   * - If on cellular (via @capacitor/network), tries Tailscale first to avoid wasting timeout on LAN.
   * - Otherwise probes `preferredMode` first and falls back to the alternate mode.
   */
  async function autoSelectReachableMode(
    preferredMode: LemonNetworkMode = loadMode(),
    customUrls: CustomUrlsMap = loadCustomUrls(),
  ): Promise<{ mode: LemonNetworkMode; url: string; probe: EndpointProbeResult }> {
    const net = await getNetworkStatus();
    const firstMode: LemonNetworkMode =
      net.connectionType === 'cellular' ? 'tailscale' : preferredMode;
    const secondMode: LemonNetworkMode = firstMode === 'lan' ? 'tailscale' : 'lan';

    const firstUrl = resolveBaseUrl(firstMode, customUrls);
    const firstProbe = await probeEndpoint(firstMode, firstUrl, config.healthPath, 2500);
    if (firstProbe.ok) {
      return { mode: firstMode, url: firstUrl, probe: firstProbe };
    }

    const secondUrl = resolveBaseUrl(secondMode, customUrls);
    const secondProbe = await probeEndpoint(secondMode, secondUrl, config.healthPath, 3000);
    if (secondProbe.ok) {
      return { mode: secondMode, url: secondUrl, probe: secondProbe };
    }

    return { mode: preferredMode, url: resolveBaseUrl(preferredMode, customUrls), probe: firstProbe };
  }

  return {
    presets: config.presets,
    loadMode,
    saveMode,
    loadCustomUrls,
    saveCustomUrls,
    resolveBaseUrl,
    notify,
    subscribe,
    probe,
    autoSelectReachableMode,
  };
}
