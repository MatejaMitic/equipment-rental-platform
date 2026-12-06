import { useState, type FormEvent } from 'react';
import { request } from './transport';
import { ModalPanel } from './ModalPanel';
import { useApp } from './ui';
export default function Account({ close, end }: { close: () => void; end: (msg: string) => void }) {
  const { view, refresh } = useApp(),
    u = view.me;
  const [page, setPage] = useState<'info' | 'pass' | 'exit'>('info'),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  function choose(p: typeof page) {
    setMessage('');
    setPage(p);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setMessage('');
    try {
      if (page === 'exit') {
        let msg = 'Uspešno ste se odjavili.';
        try {
          await request('/logout', 'POST', {});
        } catch {
          msg = 'Lokalni pristup je zatvoren. Server nije potvrdio odjavu.';
        }
        end(msg);
      } else if (page === 'pass') {
        await request('/password', 'POST', data);
        end('Lozinka je promenjena. Prijavite se novom lozinkom.');
      } else {
        await request('/profile', 'PUT', data);
        await refresh().catch(() => {});
        setMessage('Lični podaci su sačuvani.');
      }
    } catch (err) {
      setMessage((err as Error).message);
      if (page === 'pass') form.reset();
    } finally {
      setBusy(false);
    }
  }
  return (
    <ModalPanel
      className="sys-dialog"
      titleId="account-title"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="sys-dialog-top">
        <h2 id="account-title">Moj profil</h2>
        <button type="button" disabled={busy} onClick={close} aria-label="Zatvori profil">
          Zatvori ×
        </button>
      </div>
      <p>
        {u.username} · {u.role === 'admin' ? 'Administrator' : 'Korisnik'}
      </p>
      <div className="sys-tabs">
        {(
          [
            ['info', 'Lični podaci'],
            ['pass', 'Lozinka'],
            ['exit', 'Odjava'],
          ] as const
        ).map(([p, title]) => (
          <button key={p} aria-pressed={p === page} disabled={busy} onClick={() => choose(p)}>
            {title}
          </button>
        ))}
      </div>
      <form key={page} onSubmit={submit}>
        {page === 'info' ? (
          <>
            {(
              [
                ['firstName', 'Ime', 'text'],
                ['lastName', 'Prezime', 'text'],
                ['phone', 'Kontakt telefon', 'tel'],
                ['email', 'Email adresa', 'email'],
              ] as const
            ).map(([k, title, type]) => (
              <label key={k}>
                {title}
                <input required name={k} type={type} defaultValue={u[k]} />
              </label>
            ))}
          </>
        ) : page === 'pass' ? (
          <>
            {(
              [
                ['currentPassword', 'Postojeća lozinka'],
                ['newPassword', 'Nova lozinka'],
                ['confirmation', 'Ponovite novu lozinku'],
              ] as const
            ).map(([k, title]) => (
              <label key={k}>
                {title}
                <input
                  required
                  name={k}
                  type="password"
                  minLength={k === 'currentPassword' ? 1 : 8}
                  autoComplete={k === 'currentPassword' ? 'current-password' : 'new-password'}
                />
              </label>
            ))}
          </>
        ) : (
          <p>Želite li da završite sesiju? Aktivna iznajmljivanja nastavljaju da se obračunavaju.</p>
        )}
        {message && (
          <div role="status" className="sys-feedback">
            {message}
          </div>
        )}
        <button type="submit" className="sys-primary" disabled={busy}>
          {busy
            ? 'Sačekajte…'
            : page === 'info'
              ? 'Sačuvaj podatke'
              : page === 'pass'
                ? 'Promeni lozinku'
                : 'Potvrdi odjavu'}
        </button>
      </form>
    </ModalPanel>
  );
}
