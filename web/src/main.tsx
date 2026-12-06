import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext, formatTime } from './ui';
import { ApiError, keyFor, native, request, role, saveToken, token } from './transport';
import type { ActionResult, View } from '../../shared/contract';
import UserApp from './UserApp';
import AdminApp from './AdminApp';
import Account from './Account';
import './base.css';

function Login({ notice, onLogin }: { notice: string; onLogin: (t: string) => void }) {
  const [err, error] = useState(''),
    [busy, working] = useState(false);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    working(true);
    error('');
    try {
      const { token: t } = await request<{ token: string }>('/login', 'POST', {
        username: data.get('username'),
        password: data.get('password'),
        app: role,
      });
      onLogin(t);
    } catch (err) {
      error((err as Error).message);
    } finally {
      working(false);
    }
  }
  return (
    <main className="login-shell">
      <section className="login-art" aria-label="Inventar opreme">
        <div className="login-brand">
          <img src="/icon-192.png" alt="" /> Inventar opreme
        </div>
        <div className="login-display">
          Oprema za
          <br />
          vaš projekat<span>.</span>
        </div>
        <div className="login-image">
          <img src="/cover.jpg" alt="Kataloška kamera Canon EOS 80D" />
          <span>K–01&nbsp; / &nbsp;CANON EOS 80D</span>
        </div>
      </section>
      <section className="login-panel">
        <div className="login-role">
          {role === 'user' ? 'Korisnička aplikacija' : 'Administratorska aplikacija'}
        </div>
        <h1>Prijava</h1>
        <form onSubmit={login}>
          <label>
            Korisničko ime
            <input
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>
          <label>
            Lozinka
            <input name="password" type="password" required autoComplete="current-password" />
          </label>
          {(err || notice) && (
            <p role={err ? 'alert' : 'status'} className="sys-feedback">
              {err || notice}
            </p>
          )}
          <button className="sys-primary" disabled={busy}>
            {busy ? 'Prijavljivanje…' : 'Prijavi se'} <span aria-hidden="true">→</span>
          </button>
        </form>
        {!native && (
          <a className="switch-entry" href={role === 'user' ? '/admin' : '/'}>
            {role === 'user' ? 'Pristup za administratore' : 'Pristup za korisnike'} ↗
          </a>
        )}
        <a className="credits-link" href="/credits.html">
          Izvori fotografija i fontova
        </a>
      </section>
    </main>
  );
}
function App() {
  const [session, setSession] = useState(token),
    [notice, setNotice] = useState(''),
    [view, setView] = useState<View | null>(null);
  const [stale, setStale] = useState(false),
    [err, setErr] = useState(''),
    [now, setNow] = useState(0),
    [account, openAccount] = useState(false);
  const sync = useRef({ server: 0, mono: 0 }),
    seq = useRef(0);
  const end = useCallback((msg: string) => {
    seq.current++;
    saveToken('');
    setSession('');
    setView(null);
    setStale(false);
    setErr('');
    openAccount(false);
    setNotice(msg);
  }, []);
  useEffect(() => {
    const expired = () => end('Sesija je istekla. Prijavite se ponovo.');
    window.addEventListener('inventar-expired', expired);
    return () => window.removeEventListener('inventar-expired', expired);
  }, [end]);
  const refresh = useCallback(async () => {
    if (!session || token() !== session) return;
    const s = ++seq.current;
    try {
      const v = await request<View>('/view');
      if (token() !== session || s !== seq.current) return;
      if (v.me.role !== role) {
        end('Prijavite se u aplikaciju svoje uloge.');
        return;
      }
      sync.current = { server: v.serverNow, mono: performance.now() };
      setView(v);
      setNow(v.serverNow);
      setStale(false);
      setErr('');
    } catch (e) {
      if (s === seq.current && session === token()) {
        setErr((e as Error).message);
        setStale(true);
        setNow(sync.current.server);
      }
      throw e;
    }
  }, [session, end]);
  useEffect(() => {
    if (!session) return;
    const update = () => {
        void refresh().catch(() => {});
      },
      off = () => {
        ++seq.current;
        setStale(true);
        setNow(sync.current.server);
        setErr('Veza sa evidencijom je prekinuta.');
      };
    update();
    const t = setInterval(update, 8000);
    window.addEventListener('offline', off);
    window.addEventListener('online', update);
    window.addEventListener('focus', update);
    window.addEventListener('pageshow', update);
    return () => {
      clearInterval(t);
      window.removeEventListener('offline', off);
      window.removeEventListener('online', update);
      window.removeEventListener('focus', update);
      window.removeEventListener('pageshow', update);
    };
  }, [session, refresh]);
  useEffect(() => {
    if (!view || stale) return;
    const t = setInterval(
      () => setNow(sync.current.server + performance.now() - sync.current.mono),
      250,
    );
    return () => clearInterval(t);
  }, [view, stale]);
  const mutate = useCallback(
    async (method: 'POST' | 'PUT', path: string, body: object) => {
      const retry = await keyFor(method, path, body);
      try {
        const result = await request<ActionResult>(path, method, body, retry.key);
        retry.clear();
        await refresh().catch(() => {});
        return result;
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) retry.clear();
        await refresh().catch(() => {});
        throw e;
      }
    },
    [refresh],
  );
  const captureTicket = useCallback(
    async (id: string) =>
      (
        await request<{ ticket: string }>(
          '/reservations/' + encodeURIComponent(id) + '/capture',
          'POST',
          {},
        )
      ).ticket,
    [],
  );
  if (!session)
    return (
      <Login
        notice={notice}
        onLogin={(t) => {
          saveToken(t);
          setNotice('');
          setSession(t);
        }}
      />
    );
  if (!view)
    return (
      <main className="sys-loading">
        <h1>Inventar opreme</h1>
        <p role="status">{err || 'Učitavanje evidencije…'}</p>
        {err && <button onClick={() => void refresh().catch(() => {})}>Pokušaj ponovo</button>}{' '}
        <button
          onClick={() =>
            void request('/logout', 'POST', {})
              .catch(() => {})
              .finally(() => end('Lokalni pristup je zatvoren.'))
          }
        >
          Odjavi se
        </button>
      </main>
    );
  return (
    <AppContext.Provider
      value={{ view, now, stale, refresh, mutate, captureTicket, account: () => openAccount(true) }}
    >
      {stale && (
        <aside className="sys-stale" role="alert">
          {err} Poslednja potvrda podataka: {formatTime(view.serverNow)}.{' '}
          <button onClick={() => void refresh().catch(() => {})}>Pokušaj ponovo</button>
        </aside>
      )}
      {role === 'user' ? <UserApp /> : <AdminApp />}
      {account && <Account close={() => openAccount(false)} end={end} />}
    </AppContext.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
if ('serviceWorker' in navigator && !native && import.meta.env.PROD)
  navigator.serviceWorker.register('/sw.js').catch(() => {});
