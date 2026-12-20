export interface IncomingSharePayload {
  id: string;
  url: string;
  rawText: string;
  subject?: string;
  receivedAt: number;
  source: 'android' | 'query' | 'manual';
}

export interface RawAndroidShareData {
  text?: string | null;
  subject?: string | null;
  receivedAt?: number;
}

export const SHARE_INTENT_EVENT = 'lemon-share-intent';

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"'`]+/i;
const TRAILING_PUNCTUATION_RE = /[.,;:!?)\]}>»"']+$/;

export function extractSharedUrl(rawText?: string | null): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const match = rawText.match(URL_IN_TEXT_RE);
  if (!match) return null;

  let candidate = match[0].trim();
  while (candidate.length > 0 && TRAILING_PUNCTUATION_RE.test(candidate)) {
    const lastChar = candidate[candidate.length - 1];
    if (lastChar === ')') {
      const openCount = (candidate.match(/\(/g) || []).length;
      const closeCount = (candidate.match(/\)/g) || []).length;
      if (openCount >= closeCount) break;
    }
    candidate = candidate.slice(0, -1);
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildShareFallbackTitle(params: {
  subject?: string | null;
  rawText?: string | null;
  url: string;
}): string {
  const cleanSubject = (params.subject || '').trim();
  if (cleanSubject && !URL_IN_TEXT_RE.test(cleanSubject)) {
    return cleanSubject.slice(0, 180);
  }

  const rawWithoutUrl = (params.rawText || '')
    .replace(URL_IN_TEXT_RE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-–—:|•\s]+|[-–—:|•\s]+$/g, '')
    .trim();

  if (rawWithoutUrl.length >= 4) {
    return rawWithoutUrl.slice(0, 180);
  }

  try {
    const u = new URL(params.url);
    const host = u.hostname.replace(/^www\./i, '');
    const pathSegment = u.pathname.split('/').filter(Boolean).pop();
    if (pathSegment && pathSegment.length > 2) {
      const readable = decodeURIComponent(pathSegment)
        .replace(/[-_]+/g, ' ')
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .trim();
      if (readable.length >= 3) {
        return `${host}: ${readable}`.slice(0, 180);
      }
    }
    return host;
  } catch {
    return params.url.slice(0, 180);
  }
}

export function normalizeIncomingShare(
  raw: RawAndroidShareData | null | undefined,
  source: IncomingSharePayload['source'],
): IncomingSharePayload | null {
  if (!raw) return null;
  const rawText = String(raw.text || '').trim();
  const subject = raw.subject ? String(raw.subject).trim() : undefined;
  const url = extractSharedUrl(rawText) || extractSharedUrl(subject);
  if (!url) return null;

  const receivedAt =
    typeof raw.receivedAt === 'number' && raw.receivedAt > 0 ? raw.receivedAt : Date.now();
  return {
    id: `share-${receivedAt}-${Math.random().toString(36).slice(2, 7)}`,
    url,
    rawText: rawText || url,
    subject: subject || undefined,
    receivedAt,
    source,
  };
}

export function consumeNativePendingShare(): IncomingSharePayload | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.LemonShareBridge;
  if (!bridge || typeof bridge.consumePendingShare !== 'function') return null;

  try {
    const json = bridge.consumePendingShare();
    if (!json) return null;
    const parsed = JSON.parse(json) as RawAndroidShareData;
    return normalizeIncomingShare(parsed, 'android');
  } catch {
    return null;
  }
}

export function consumeQuerySharedUrl(): IncomingSharePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const sharedUrl = params.get('sharedUrl') || params.get('shareText') || params.get('url');
    if (!sharedUrl) return null;
    const subject = params.get('sharedTitle') || params.get('title') || undefined;
    const payload = normalizeIncomingShare({ text: sharedUrl, subject }, 'query');

    params.delete('sharedUrl');
    params.delete('shareText');
    params.delete('sharedTitle');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);
    return payload;
  } catch {
    return null;
  }
}

export function subscribeIncomingShares(
  handler: (payload: IncomingSharePayload) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};

  const onEvent = (evt: Event) => {
    const custom = evt as CustomEvent<RawAndroidShareData | string>;
    let data: RawAndroidShareData | null = null;
    if (typeof custom.detail === 'string') {
      try {
        data = JSON.parse(custom.detail) as RawAndroidShareData;
      } catch {
        data = { text: custom.detail };
      }
    } else if (custom.detail && typeof custom.detail === 'object') {
      data = custom.detail;
    }
    const payload = normalizeIncomingShare(data, 'android');
    if (payload) {
      handler(payload);
    }
  };

  window.__LEMON_SHARE_READY__ = true;
  window.addEventListener(SHARE_INTENT_EVENT, onEvent);

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      const pending = consumeNativePendingShare();
      if (pending) handler(pending);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const coldAndroid = consumeNativePendingShare();
  if (coldAndroid) {
    handler(coldAndroid);
  } else {
    const queryShare = consumeQuerySharedUrl();
    if (queryShare) handler(queryShare);
  }

  return () => {
    window.__LEMON_SHARE_READY__ = false;
    window.removeEventListener(SHARE_INTENT_EVENT, onEvent);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
