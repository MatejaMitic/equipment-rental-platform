import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { Role } from '../../shared/contract';

export const native = Capacitor.isNativePlatform();
export const role: Role = !native && /^\/admin\/?$/.test(location.pathname) ? 'admin' : 'user';
const base = native
  ? (import.meta.env.VITE_NATIVE_API || 'http://localhost:4173/api').replace(/\/$/, '')
  : '/api';
const sessionKey = 'inventar.' + role;
export function token() {
  return sessionStorage.getItem(sessionKey) ?? '';
}
export function saveToken(value: string) {
  if (value) sessionStorage.setItem(sessionKey, value);
  else {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(sessionKey + '.retry');
  }
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  path: string,
  method = 'GET',
  body?: object,
  key?: string,
  image = false,
): Promise<T> {
  const auth = token();
  const headers: Record<string, string> = {};
  if (auth) headers.Authorization = 'Bearer ' + auth;
  if (body) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  let status: number, data: unknown;
  try {
    if (native) {
      const response = await CapacitorHttp.request({
        url: base + path,
        method,
        headers,
        data: body,
        connectTimeout: 10000,
        readTimeout: 25000,
        responseType: image ? 'arraybuffer' : 'json',
      });
      status = response.status;
      data = response.data;
      if (image && status === 200) {
        const mime =
          Object.entries(response.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ??
          'image/jpeg';
        const bytes = Uint8Array.from(atob(String(data)), (c) => c.charCodeAt(0));
        data = new Blob([bytes], { type: mime });
      }
    } else {
      const response = await fetch(base + path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: AbortSignal.timeout(25000),
      });
      status = response.status;
      data = image && response.ok ? await response.blob() : await response.json().catch(() => ({}));
    }
  } catch {
    throw new ApiError(0, 'Veza sa evidencijom nije dostupna. Proverite vezu i pokušajte ponovo.');
  }
  if (status < 200 || status >= 300) {
    if (status === 401 && auth && token() === auth && path !== '/login')
      window.dispatchEvent(new Event('inventar-expired'));
    throw new ApiError(
      status,
      (data as { error?: string } | null)?.error || 'Evidencija trenutno nije dostupna.',
    );
  }
  return data as T;
}

// Persist only a request fingerprint and key so a lost reply can be recovered after a refresh.
export async function keyFor(method: string, path: string, body: object) {
  const encoded = new TextEncoder().encode(JSON.stringify([token(), method, path, body]));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
  const storage = sessionKey + '.retry';
  const entries: Record<string, string> = JSON.parse(sessionStorage.getItem(storage) || '{}');
  const key = entries[hash] ?? crypto.randomUUID();
  entries[hash] = key;
  sessionStorage.setItem(storage, JSON.stringify(entries));
  return {
    key,
    clear: () => {
      const latest: Record<string, string> = JSON.parse(sessionStorage.getItem(storage) || '{}');
      delete latest[hash];
      sessionStorage.setItem(storage, JSON.stringify(latest));
    },
  };
}
