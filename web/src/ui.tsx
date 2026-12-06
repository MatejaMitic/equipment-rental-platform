import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { request, token } from './transport';
import type { ActionResult, View } from '../../shared/contract';
export interface AppState {
  view: View;
  now: number;
  stale: boolean;
  refresh: () => Promise<void>;
  mutate: (method: 'POST' | 'PUT', path: string, body: object) => Promise<ActionResult>;
  captureTicket: (id: string) => Promise<string>;
  account: () => void;
}
export const AppContext = createContext<AppState | null>(null);
export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('Nedostaje prijavljena sesija.');
  return ctx;
}
const dateFmt = new Intl.DateTimeFormat('sr-Latn-RS', {
  timeZone: 'Europe/Belgrade',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const inputFmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Belgrade',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const cashFmt = new Intl.NumberFormat('sr-Latn-RS', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const formatTime = (t: number) => dateFmt.format(t);
export const money = (cents: number) => cashFmt.format(cents / 100) + ' RSD';
export const duration = (secs: number) =>
  [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, Math.floor(secs) % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
export const belgradeInput = (t: number) => inputFmt.format(t).replace(' ', 'T');
export function parseBelgrade(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const utc = Date.parse(value + 'Z');
  if (!Number.isFinite(utc)) return NaN;
  // The first occurrence of a repeated autumn minute is shown first in the calendar.
  return [utc - 7200000, utc - 3600000].find((t) => belgradeInput(t) === value) ?? NaN;
}
export function ProtectedPhoto({
  id,
  alt,
  className,
  onLoaded,
}: {
  id: string;
  alt: string;
  className?: string;
  onLoaded?: (ok: boolean) => void;
}) {
  const [src, setSrc] = useState(''),
    [error, setError] = useState(false),
    [attempt, retry] = useState(0);
  const callback = useRef(onLoaded);
  callback.current = onLoaded;
  const currentToken = token();
  useEffect(() => {
    let active = true,
      url = '';
    setSrc('');
    setError(false);
    callback.current?.(false);
    request<Blob>('/photos/' + encodeURIComponent(id), 'GET', undefined, undefined, true)
      .then((blob) => {
        if (active) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch(() => {
        if (active) {
          setError(true);
          callback.current?.(false);
        }
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, currentToken, attempt]);
  if (error)
    return (
      <span className="missing-photo" role="status">
        Fotografija nije dostupna.{' '}
        <button type="button" onClick={() => retry((n) => n + 1)}>
          Učitaj ponovo
        </button>
      </span>
    );
  if (!src) return <span className={className} aria-label={'Učitavanje fotografije: ' + alt} />;
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      onLoad={() => callback.current?.(true)}
      onError={() => {
        setError(true);
        callback.current?.(false);
      }}
    />
  );
}
export function AccountButton() {
  const { view, account } = useApp();
  return (
    <button type="button" className="account-trigger" onClick={account} aria-label="Moj profil">
      <span aria-hidden="true">
        {view.me.firstName.slice(0, 1)}
        {view.me.lastName.slice(0, 1)}
      </span>{' '}
      Moj profil
    </button>
  );
}
