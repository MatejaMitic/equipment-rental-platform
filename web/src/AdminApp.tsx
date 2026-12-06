import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Equipment,
  Problem,
  Reservation,
  User,
  View,
  EquipmentStatus,
  Impact,
} from '../../shared/contract';
import {
  useApp,
  ProtectedPhoto,
  formatTime,
  money,
  duration,
  belgradeInput,
  parseBelgrade,
  AccountButton,
} from './ui';
import { ModalPanel } from './ModalPanel';
import { PhotoEvidence } from './PhotoEvidence';
import './admin.css';

type Page = 'pregled' | 'oprema' | 'iznajmljivanja' | 'kalendar' | 'prijave';
type Modal =
  | { kind: 'equipment'; item?: Equipment }
  | { kind: 'rental'; item: Reservation }
  | { kind: 'issue'; item: Problem }
  | { kind: 'status'; item: Equipment }
  | null;
type ImpactDetails = Impact & {
  affected: (Reservation & { user: User })[];
  active: (Reservation & { user: User })[];
};
type ImpactSnapshot = {
  version: number;
  status: EquipmentStatus;
  expectedImpact: string[];
  expectedActive: string[];
  problemVersion?: number;
  payload: ImpactDetails;
};
const STATUS: Record<EquipmentStatus, string> = {
  ready: 'Ispravna',
  maintenance: 'U održavanju',
  disabled: 'Privremeno isključena',
};
const RESERVATION: Record<string, string> = {
  confirmed: 'Potvrđena',
  active: 'Aktivno',
  completed: 'Završeno',
  expired: 'Nepreuzeta',
  unavailable: 'Neostvarena',
  cancelled: 'Otkazana',
};
const NAV: { id: Page; label: string; icon: string }[] = [
  { id: 'pregled', label: 'Pregled', icon: '◫' },
  { id: 'oprema', label: 'Oprema', icon: '▤' },
  { id: 'iznajmljivanja', label: 'Iznajmljivanja', icon: '◷' },
  { id: 'kalendar', label: 'Kalendar', icon: '▦' },
  { id: 'prijave', label: 'Prijave problema', icon: '△' },
];
const stamp = (n: number | null | undefined) => (n == null ? 'Još nije zabeleženo' : formatTime(n));
const timePart = (n: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('sr-Latn-RS', { timeZone: 'Europe/Belgrade', ...options }).format(n);
const fullName = (u?: User) => (u ? `${u.firstName} ${u.lastName}` : 'Korisnik');
const initials = (u: User) => `${u.firstName?.[0] ?? ''}${u.lastName?.[0] ?? ''}`;
const stateTone = (s: string) =>
  s === 'ready' || s === 'completed'
    ? 'good'
    : s === 'maintenance' || s === 'confirmed' || s === 'active' || s === 'new'
      ? 'warm'
      : 'quiet';
const userFor = (v: View, id: string) => v.users.find((u) => u.id === id);
const equipmentFor = (v: View, id: string) => v.equipment.find((e) => e.id === id);
const secondsBetween = (a: number, b: number) => Math.max(0, Math.floor((b - a) / 1000));
const reservationCost = (r: Reservation, now: number) =>
  r.status === 'completed'
    ? r.totalCents
    : Math.floor(
        (r.rateCents * secondsBetween(r.actualStart ?? now, r.actualEnd ?? now) + 1800) / 3600,
      );

export default function AdminApp() {
  const { view, now, stale, refresh, mutate } = useApp();
  const [page, setPage] = useState<Page>('pregled');
  const [modal, setModal] = useState<Modal>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [search, setSearch] = useState('');
  const [rentalFilter, setRentalFilter] = useState('all');
  const [fromDate, setFromDate] = useState(() => belgradeInput(now).slice(0, 10));
  const [toDate, setToDate] = useState(() => belgradeInput(now + 6 * 86400000).slice(0, 10));
  const [calendarEquipment, setCalendarEquipment] = useState('');
  const [impact, setImpact] = useState<ImpactSnapshot | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const staleRef = useRef(stale);
  staleRef.current = stale;

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    setError('');
    setImpact(null);
    setNeedsReview(false);
  }, [modal]);
  useEffect(() => {
    if (stale) return;
    if (modal?.kind === 'status') setImpact(makeImpact(modal.item, modal.item.status));
    if (modal?.kind === 'issue' && modal.item.status === 'new') {
      const equipment = equipmentFor(view, modal.item.equipmentId);
      if (equipment) setImpact(makeImpact(equipment, 'maintenance', view, modal.item));
    }
  }, [modal, stale]);

  const active = view.reservations.filter((r) => r.status === 'active');
  const upcoming = view.reservations.filter((r) => r.status === 'confirmed');
  const newIssues = view.problems.filter((p) => p.status === 'new');
  const filteredEquipment = view.equipment.filter((e) =>
    `${e.name} ${e.id} ${e.type}`.toLocaleLowerCase('sr').includes(search.toLocaleLowerCase('sr')),
  );
  const rentals = useMemo(
    () =>
      view.reservations
        .filter(
          (r) =>
            ['active', 'completed'].includes(r.status) &&
            (rentalFilter === 'all' || r.status === rentalFilter),
        )
        .slice()
        .sort((a, b) => (b.actualStart ?? 0) - (a.actualStart ?? 0)),
    [view.reservations, rentalFilter],
  );
  const from = parseBelgrade(`${fromDate}T00:00`);
  const to = parseBelgrade(`${toDate}T23:59`) + 60000;
  const calendarRows = view.reservations
    .filter((r) => {
      if (calendarEquipment && r.equipmentId !== calendarEquipment) return false;
      const recorded = r.start < to && r.end > from;
      const occupancyEnd = r.actualEnd ?? (r.status === 'active' && now >= r.end ? Infinity : r.end);
      const occupied = r.actualStart !== null && r.actualStart < to && occupancyEnd > from;
      return recorded || occupied;
    })
    .slice()
    .sort((a, b) => a.start - b.start);

  const tellError = (e: unknown) =>
    setError(e instanceof Error ? e.message : 'Zahtev nije uspeo. Podaci nisu potvrđeni.');
  const close = () => {
    if (!busy) setModal(null);
  };
  const refreshAfter = async (message: string) => {
    setModal(null);
    setToast(message);
  };
  const makeImpact = (
    item: Equipment,
    status: EquipmentStatus,
    source: View = viewRef.current,
    problem?: Problem,
  ): ImpactSnapshot => {
    const rows = source.reservations.filter((r) => r.equipmentId === item.id);
    const expectedImpact =
      status === 'ready'
        ? []
        : rows
            .filter((r) => r.status === 'confirmed')
            .map((r) => r.id)
            .sort();
    const expectedActive = rows
      .filter((r) => r.status === 'active')
      .map((r) => r.id)
      .sort();
    const affected = rows
      .filter((r) => expectedImpact.includes(r.id))
      .map((r) => ({ ...r, user: userFor(source, r.userId)! }));
    const activeRows = rows
      .filter((r) => expectedActive.includes(r.id))
      .map((r) => ({ ...r, user: userFor(source, r.userId)! }));
    const payload = {
      expectedVersion: item.version,
      expectedImpact,
      expectedActive,
      affected,
      active: activeRows,
    } as ImpactDetails;
    return {
      version: item.version,
      status,
      expectedImpact,
      expectedActive,
      payload,
      ...(problem ? { problemVersion: problem.version } : {}),
    };
  };

  async function saveEquipment(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!modal || modal.kind !== 'equipment') return;
    const form = new FormData(ev.currentTarget),
      id = String(form.get('code')).trim(),
      rate = String(form.get('rate')).trim();
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(rate) || Number(rate.replace(',', '.')) <= 0) {
      setError('Satnica mora biti pozitivan iznos sa najviše dve decimale.');
      return;
    }
    const file = form.get('photo') as File | null;
    let photo: { mime: string; base64: string } | undefined;
    if (file?.size) {
      if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 4 * 1024 * 1024) {
        setError('Izaberite JPEG ili PNG fotografiju do 4 MiB.');
        return;
      }
      try {
        photo = await fileToPhoto(file);
      } catch {
        setError('Izabrana fotografija nije učitana. Izaberite je ponovo.');
        return;
      }
    } else if (!modal.item) {
      setError('Fotografija opreme je obavezna.');
      return;
    }
    const body: Record<string, unknown> = {
      name: String(form.get('name')).trim(),
      type: String(form.get('type')).trim(),
      description: String(form.get('description')).trim(),
      rateCents: Math.round(Number(rate.replace(',', '.')) * 100),
      photo: photo ? { data: `data:${photo.mime};base64,${photo.base64}` } : undefined,
    };
    setBusy(true);
    setError('');
    try {
      if (modal.item) {
        body.expectedVersion = modal.item.version;
        await mutate('PUT', `/equipment/${encodeURIComponent(modal.item.id)}`, body);
      } else {
        body.id = id;
        body.status = String(form.get('status') || 'ready');
        await mutate('POST', '/equipment', body);
      }
      await refreshAfter(
        modal.item ? 'Podaci o opremi su sačuvani.' : 'Novi primerak je dodat u inventar.',
      );
    } catch (e) {
      tellError(e);
    } finally {
      setBusy(false);
    }
  }

  function getImpact(item: Equipment, status: EquipmentStatus, issue?: Problem) {
    if (staleRef.current) {
      setImpact(null);
      setError('Osvežite evidenciju pre pregleda posledica.');
      return;
    }
    setError('');
    setNeedsReview(false);
    setImpact(makeImpact(item, status, viewRef.current, issue));
  }

  async function saveStatus(ev: React.FormEvent<HTMLFormElement>, item: Equipment, issue?: Problem) {
    ev.preventDefault();
    const form = new FormData(ev.currentTarget),
      status = String(form.get('status')) as EquipmentStatus,
      reason = String(form.get('reason')).trim();
    if (reason.length < 1 || reason.length > 500) {
      setError('Unesite obrazloženje od 1 do 500 znakova.');
      return;
    }
    if (!impact || impact.status !== status) {
      setError('Pregled posledica je obavezan pre potvrde.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await refresh();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (staleRef.current)
        throw new Error(
          'Evidencija nije osvežena. Odluka nije sačuvana; pokušajte ponovo kada veza bude dostupna.',
        );
      const latest = viewRef.current;
      const currentItem = equipmentFor(latest, item.id);
      if (!currentItem) throw new Error('Oprema više nije dostupna. Osvežite evidenciju.');
      const currentProblem = issue && latest.problems.find((p) => p.id === issue.id);
      if (issue && currentProblem?.status !== 'new') {
        if (currentProblem) setModal({ kind: 'issue', item: currentProblem });
        setToast('Drugi administrator je već odlučio o ovoj prijavi.');
        return;
      }
      const fresh = makeImpact(currentItem, status, latest, currentProblem);
      const same =
        fresh.version === impact.version &&
        sameIds(fresh.expectedImpact, impact.expectedImpact) &&
        sameIds(fresh.expectedActive, impact.expectedActive) &&
        (!issue || latest.problems.find((p) => p.id === issue.id)?.version === impact.problemVersion);
      if (!same) {
        setImpact(fresh);
        setNeedsReview(true);
        setError(
          'Posledice su se promenile od pregleda. Pročitajte ažurirani spisak i ponovo potvrdite.',
        );
        return;
      }
      const body = {
        status,
        reason,
        expectedVersion: fresh.version,
        expectedImpact: fresh.expectedImpact,
        expectedActive: fresh.expectedActive,
        ...(issue ? { expectedProblemVersion: issue.version } : {}),
      };
      if (issue) await mutate('POST', `/problems/${encodeURIComponent(issue.id)}/decision`, body);
      else await mutate('POST', `/equipment/${encodeURIComponent(item.id)}/status`, body);
      await refreshAfter(issue ? 'Odluka o prijavi je evidentirana.' : 'Status opreme je promenjen.');
    } catch (e) {
      tellError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!view)
    return (
      <div className="admin-loading">
        <div className="admin-loading-mark">O.</div>
        <p>Učitavanje administratorskog radnog prostora…</p>
      </div>
    );

  const pageLabel = NAV.find((n) => n.id === page)?.label ?? 'Pregled';
  const visibleProblem =
    modal?.kind === 'issue'
      ? (view.problems.find((p) => p.id === modal.item.id) ?? modal.item)
      : undefined;
  const openIssue = (item: Problem) => {
    setPage('prijave');
    setModal({ kind: 'issue', item });
  };
  const showStatus = (item: Equipment) => {
    setModal({ kind: 'status', item });
  };

  return (
    <div className="admin-app">
      <aside className="admin-sidebar">
        <a
          className="admin-brand"
          href="#pregled"
          onClick={(e) => {
            e.preventDefault();
            setPage('pregled');
          }}
        >
          <span className="brand-glyph">✳</span>
          <span>
            oprema<span className="brand-dot">.</span>
          </span>
        </a>
        <div className="sidebar-kicker">
          SERVIS OPREME
          <br />
          ADMINISTRACIJA
        </div>
        <nav className="admin-nav" aria-label="Administratorska navigacija">
          {NAV.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? 'selected' : ''}
              onClick={() => setPage(item.id)}
              aria-current={page === item.id ? 'page' : undefined}
            >
              <span className="nav-icon" aria-hidden="true">
                {item.icon}
              </span>
              <span>{item.label}</span>
              {item.id === 'prijave' && newIssues.length > 0 && (
                <span className="nav-count">{newIssues.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-admin">
            <div className="admin-avatar">{initials(view.me)}</div>
            <div>
              <strong>{fullName(view.me)}</strong>
              <span>Administrator</span>
            </div>
          </div>
          <AccountButton />
          <div className="sidebar-note">
            SVI VREMENSKI PODACI
            <br />
            EUROPE / BELGRADE
          </div>
        </div>
      </aside>
      <div className="admin-body">
        <header className="admin-header">
          <div className="breadcrumb">
            <span>RADNI PROSTOR</span>
            <b>/</b>
            {pageLabel.toLocaleUpperCase('sr')}
          </div>
          <div className="header-right">
            <span className="live-clock">
              <i />
              EVIDENCIJA UŽIVO
            </span>
            <time>{formatTime(now)}</time>
            <button
              className="refresh-button"
              onClick={() => void refresh().catch(() => {})}
              aria-label="Osveži podatke"
            >
              ↻
            </button>
          </div>
        </header>
        <main className="admin-main">
          {stale && (
            <div className="stale-banner" role="alert">
              <b>Podaci možda nisu aktuelni.</b>
              <span>Poslednje osvežavanje nije uspelo.</span>
              <button onClick={() => void refresh().catch(() => {})}>Pokušaj ponovo ↗</button>
            </div>
          )}
          {page === 'pregled' && (
            <Dashboard
              view={view}
              active={active}
              upcoming={upcoming}
              newIssues={newIssues}
              now={now}
              onPage={setPage}
              onRental={(item) => setModal({ kind: 'rental', item })}
              onIssue={openIssue}
            />
          )}
          {page === 'oprema' && (
            <section className="page-section">
              <PageHeading
                eyebrow="INVENTAR"
                title="Oprema"
                copy="Svaki zapis predstavlja jedan fizički primerak."
                action={
                  <button
                    className="button button-dark"
                    onClick={() => setModal({ kind: 'equipment' })}
                  >
                    <span>＋</span> Dodaj primerak
                  </button>
                }
              />
              <div className="toolbar">
                <label className="search-field">
                  <span>⌕</span>
                  <input
                    aria-label="Pretraži opremu"
                    placeholder="Pretraži po nazivu, oznaci ili tipu"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <span className="result-count">
                  {filteredEquipment.length} / {view.equipment.length} PRIMERAKA
                </span>
              </div>
              <EquipmentTable
                items={filteredEquipment}
                onEdit={(item) => setModal({ kind: 'equipment', item })}
                onStatus={showStatus}
              />
            </section>
          )}
          {page === 'iznajmljivanja' && (
            <section className="page-section">
              <PageHeading
                eyebrow="EVIDENCIJA"
                title="Iznajmljivanja"
                copy="Stvarna vremena, kontakti, obračun i sačuvani dokazi."
              />
              <div className="segmented">
                <button
                  className={rentalFilter === 'all' ? 'active' : ''}
                  onClick={() => setRentalFilter('all')}
                >
                  Sva{' '}
                  <small>
                    {view.reservations.filter((r) => ['active', 'completed'].includes(r.status)).length}
                  </small>
                </button>
                <button
                  className={rentalFilter === 'active' ? 'active' : ''}
                  onClick={() => setRentalFilter('active')}
                >
                  Aktivna <small>{active.length}</small>
                </button>
                <button
                  className={rentalFilter === 'completed' ? 'active' : ''}
                  onClick={() => setRentalFilter('completed')}
                >
                  Završena
                </button>
              </div>
              <RentalsTable
                view={view}
                items={rentals}
                now={now}
                onOpen={(item) => setModal({ kind: 'rental', item })}
              />
            </section>
          )}
          {page === 'kalendar' && (
            <section className="page-section">
              <PageHeading
                eyebrow="PLANIRANJE"
                title="Kalendar rezervacija"
                copy="Sve evidencije u izabranom periodu, uključujući nepreuzete i otkazane."
              />
              <div className="calendar-filter">
                <label>
                  Od datuma
                  <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                </label>
                <label>
                  Do datuma
                  <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                </label>
                <label className="equipment-filter">
                  Primerak
                  <select
                    value={calendarEquipment}
                    onChange={(e) => setCalendarEquipment(e.target.value)}
                  >
                    <option value="">Sva oprema</option>
                    {view.equipment.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.id} · {e.name}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="calendar-zone">VREME / BEOGRAD</span>
              </div>
              {view.equipment
                .filter(
                  (e) => (!calendarEquipment || e.id === calendarEquipment) && e.status !== 'ready',
                )
                .map((e) => (
                  <p className="calendar-equipment-status" key={e.id}>
                    {e.id} · {e.name} · {STATUS[e.status]}
                    {e.statusReason ? ' · ' + e.statusReason : ''}
                  </p>
                ))}
              {Number.isFinite(from) && Number.isFinite(to) && from < to ? (
                <CalendarList
                  view={view}
                  rows={calendarRows}
                  now={now}
                  onOpen={(item) => setModal({ kind: 'rental', item })}
                />
              ) : (
                <p role="alert" className="drawer-error">
                  Izaberite ispravan period. Završni datum mora biti isti ili kasniji od početnog.
                </p>
              )}
            </section>
          )}
          {page === 'prijave' && (
            <section className="page-section">
              <PageHeading
                eyebrow="ODRŽAVANJE"
                title="Prijave problema"
                copy="Fotografije i kontekst uz svaku odluku o daljem postupanju."
              />
              <IssueList
                view={view}
                rows={view.problems.slice().sort((a, b) => b.at - a.at)}
                onOpen={openIssue}
              />
            </section>
          )}
        </main>
        <footer className="admin-footer">
          <span>OPREMA / SERVIS OPREME</span>
          <span>
            ZAJEDNIČKA EVIDENCIJA <i>·</i> {view.equipment.length} PRIMERAKA
          </span>
        </footer>
      </div>
      {modal && (
        <ModalPanel close={close} titleId="drawer-title" className="admin-drawer">
          <div className="drawer-head">
            <div>
              <div className="eyebrow">
                {modal.kind === 'equipment'
                  ? 'INVENTAR'
                  : modal.kind === 'rental'
                    ? 'KORIŠĆENJE'
                    : modal.kind === 'issue'
                      ? 'PRIJAVA / DOKAZI'
                      : 'STATUS OPREME'}
              </div>
              <h2 id="drawer-title">
                {modal.kind === 'equipment'
                  ? modal.item
                    ? 'Izmeni primerak'
                    : 'Dodaj opremu'
                  : modal.kind === 'rental'
                    ? 'Detalji iznajmljivanja'
                    : modal.kind === 'issue'
                      ? visibleProblem?.status === 'new'
                        ? 'Pregled i odluka'
                        : 'Evidentirana odluka'
                      : 'Promena statusa'}
              </h2>
            </div>
            <button className="drawer-close" onClick={close} aria-label="Zatvori detalje">
              ×
            </button>
          </div>
          {error && (
            <div className="drawer-error" role="alert">
              {error}
            </div>
          )}
          {modal.kind === 'equipment' && (
            <EquipmentForm item={modal.item} busy={busy} onSubmit={saveEquipment} onCancel={close} />
          )}
          {modal.kind === 'rental' && (
            <RentalDetail
              view={view}
              item={view.reservations.find((r) => r.id === modal.item.id) ?? modal.item}
              now={now}
            />
          )}
          {modal.kind === 'issue' && (
            <IssueDetail
              view={view}
              item={visibleProblem ?? modal.item}
              onRental={(r) => setModal({ kind: 'rental', item: r })}
              onDecision={(status) => {
                const item = equipmentFor(view, modal.item.equipmentId);
                if (item) getImpact(item, status, modal.item);
              }}
              busy={busy}
              impact={impact}
              needsReview={needsReview}
              onSubmit={(ev, item) => saveStatus(ev, item, modal.item)}
              onCancel={close}
            />
          )}
          {modal.kind === 'status' && (
            <StatusForm
              item={modal.item}
              busy={busy}
              impact={impact}
              needsReview={needsReview}
              onPreview={(status) => void getImpact(modal.item as Equipment, status)}
              onSubmit={(ev) => saveStatus(ev, modal.item as Equipment)}
              onCancel={close}
            />
          )}
        </ModalPanel>
      )}
      {toast && (
        <div className="admin-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function sameIds(a: string[], b: string[]) {
  return a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]);
}
async function fileToPhoto(file: File) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Fotografija ne može da se učita.'));
    reader.readAsDataURL(file);
  });
  const [head, base64] = data.split(',');
  return { mime: head.match(/data:(.*?);/)?.[1] || file.type, base64 };
}
function Badge({ value, label }: { value: string; label?: string }) {
  return (
    <span className={`status-badge tone-${stateTone(value)}`}>
      <i />
      {label || STATUS[value as EquipmentStatus] || RESERVATION[value] || value}
    </span>
  );
}
function PageHeading({
  eyebrow,
  title,
  copy,
  action,
}: {
  eyebrow: string;
  title: string;
  copy: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>
          {title}
          <span>.</span>
        </h1>
        <p>{copy}</p>
      </div>
      {action}
    </div>
  );
}
function Dashboard({
  view,
  active,
  upcoming,
  newIssues,
  now,
  onPage,
  onRental,
  onIssue,
}: {
  view: View;
  active: Reservation[];
  upcoming: Reservation[];
  newIssues: Problem[];
  now: number;
  onPage: (p: Page) => void;
  onRental: (r: Reservation) => void;
  onIssue: (p: Problem) => void;
}) {
  const ready = view.equipment.filter((e) => e.status === 'ready').length;
  const next = upcoming
    .slice()
    .sort((a, b) => a.start - b.start)
    .slice(0, 4);
  return (
    <section className="page-section dashboard">
      <PageHeading
        eyebrow={timePart(now, {
          weekday: 'long',
          day: '2-digit',
          month: 'long',
          year: 'numeric',
        }).toLocaleUpperCase('sr')}
        title="Radni pregled"
        copy="Stanje inventara, aktivna iznajmljivanja i naredne rezervacije."
        action={
          <button className="button button-dark" onClick={() => onPage('oprema')}>
            Otvori inventar ↗
          </button>
        }
      />
      <div className="metric-row">
        <Metric number={view.equipment.length} label="Primeraka u inventaru" />
        <Metric number={active.length} label="Aktivnih iznajmljivanja" />
        <Metric number={upcoming.length} label="Potvrđenih rezervacija" />
        <Metric number={newIssues.length} label="Novih prijava" accent={newIssues.length > 0} />
      </div>
      <div className="dashboard-grid">
        <section className="dashboard-section">
          <div className="section-title">
            <div>
              <div className="eyebrow">SLEDEĆI TERMINI</div>
              <h2>Naredna preuzimanja</h2>
            </div>
            <button className="text-link" onClick={() => onPage('kalendar')}>
              Ceo kalendar ↗
            </button>
          </div>
          {next.length ? (
            next.map((r) => {
              const e = equipmentFor(view, r.equipmentId),
                u = userFor(view, r.userId);
              return (
                <button className="next-row" key={r.id} onClick={() => onRental(r)}>
                  <span className="next-time">
                    {timePart(r.start, { hour: '2-digit', minute: '2-digit' })}
                    <small>{timePart(r.start, { day: '2-digit', month: 'short' })}</small>
                  </span>
                  <span className="next-photo">
                    {e && <ProtectedPhoto id={e.photoId} alt={e.name} />}
                  </span>
                  <span className="next-copy">
                    <b>{e?.name || r.equipmentId}</b>
                    <small>
                      {fullName(u)} · {r.id}
                    </small>
                  </span>
                  <span className="next-arrow">↗</span>
                </button>
              );
            })
          ) : (
            <Empty title="Nema narednih preuzimanja" text="Potvrđeni termini pojaviće se ovde." />
          )}
        </section>
        <aside className="dashboard-side">
          <section className="attention-card">
            <div className="section-title">
              <div>
                <div className="eyebrow">POTREBNA PAŽNJA</div>
                <h2>Za pregled</h2>
              </div>
              <span className="attention-total">{newIssues.length}</span>
            </div>
            {newIssues.slice(0, 2).map((p) => (
              <button className="attention-row" key={p.id} onClick={() => onIssue(p)}>
                <small>
                  {p.id} / {p.equipmentId}
                </small>
                <b>{equipmentFor(view, p.equipmentId)?.name || p.equipmentId}</b>
                <span>{p.description}</span>
                <u>Otvori prijavu ↗</u>
              </button>
            ))}
            {!newIssues.length && <p className="attention-clear">Nema novih prijava za obradu.</p>}
          </section>
          <section className="inventory-health">
            <div className="section-title">
              <div>
                <div className="eyebrow">STANJE INVENTARA</div>
                <h2>Raspoloživost</h2>
              </div>
              <span>
                {ready}
                <small> / {view.equipment.length}</small>
              </span>
            </div>
            <div className="health-track">
              {view.equipment.map((e) => (
                <i
                  key={e.id}
                  className={`health-${e.status}`}
                  title={`${e.name}: ${STATUS[e.status]}`}
                />
              ))}
            </div>
            <div className="health-legend">
              {Object.entries(STATUS).map(([s, n]) => (
                <span key={s}>
                  <i className={`dot-${s}`} />
                  {n}
                  <b>{view.equipment.filter((e) => e.status === s).length}</b>
                </span>
              ))}
            </div>
            <button className="text-link" onClick={() => onPage('oprema')}>
              Otvori inventar ↗
            </button>
          </section>
        </aside>
      </div>
    </section>
  );
}
function Metric({ number, label, accent }: { number: number; label: string; accent?: boolean }) {
  return (
    <div className={`metric ${accent ? 'metric-accent' : ''}`}>
      <strong>{number}</strong>
      <span>{label}</span>
    </div>
  );
}
function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="admin-empty">
      <span>∅</span>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  );
}
function EquipmentTable({
  items,
  onEdit,
  onStatus,
}: {
  items: Equipment[];
  onEdit: (e: Equipment) => void;
  onStatus: (e: Equipment) => void;
}) {
  return items.length ? (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead>
          <tr>
            <th>PRIMERAK</th>
            <th>TIP</th>
            <th>SATNICA</th>
            <th>STATUS</th>
            <th>VERZIJA</th>
            <th>UPRAVLJANJE</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id}>
              <td>
                <div className="table-equipment">
                  <ProtectedPhoto id={e.photoId} alt={e.name} />
                  <div>
                    <b>{e.name}</b>
                    <small>{e.id}</small>
                  </div>
                </div>
              </td>
              <td>{e.type}</td>
              <td>
                <strong>{money(e.rateCents)}</strong>
                <small className="cell-sub">po satu</small>
              </td>
              <td>
                <Badge value={e.status} />
                {e.statusReason && <small className="cell-sub">{e.statusReason}</small>}
              </td>
              <td>
                <code>v{e.version}</code>
              </td>
              <td>
                <div className="table-actions">
                  <button onClick={() => onEdit(e)}>Izmeni</button>
                  <button className="outline-action" onClick={() => onStatus(e)}>
                    Status ↗
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty title="Nema pronađenih primeraka" text="Promenite pretragu ili dodajte opremu u inventar." />
  );
}
function RentalsTable({
  view,
  items,
  now,
  onOpen,
}: {
  view: View;
  items: Reservation[];
  now: number;
  onOpen: (r: Reservation) => void;
}) {
  return items.length ? (
    <div className="admin-table-wrap">
      <table className="admin-table rentals-table">
        <thead>
          <tr>
            <th>OPREMA / KORISNIK</th>
            <th>STVARNI POČETAK</th>
            <th>STVARNI ZAVRŠETAK</th>
            <th>TRAJANJE</th>
            <th>IZNOS</th>
            <th>STANJE</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => {
            const e = equipmentFor(view, r.equipmentId),
              u = userFor(view, r.userId),
              elapsed = secondsBetween(r.actualStart ?? now, r.actualEnd ?? now);
            return (
              <tr key={r.id} onClick={() => onOpen(r)}>
                <td>
                  <div className="rental-person">
                    <b>{e?.name || r.equipmentId}</b>
                    <strong>{fullName(u)}</strong>
                    <small>
                      {u?.email} · {u?.phone}
                    </small>
                  </div>
                </td>
                <td>{stamp(r.actualStart)}</td>
                <td>{stamp(r.actualEnd)}</td>
                <td>{r.actualStart ? duration(elapsed) : '—'}</td>
                <td>
                  <strong>{money(reservationCost(r, now))}</strong>
                  <small className="cell-sub">
                    {r.status === 'active' ? 'Tekući obračun' : 'Konačan obračun'}
                  </small>
                </td>
                <td>
                  <Badge
                    value={r.status}
                    label={r.status === 'active' && r.end < now ? 'Kašnjenje' : undefined}
                  />
                </td>
                <td>
                  <button className="row-open" aria-label="Otvori detalje">
                    ↗
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty title="Nema iznajmljivanja" text="Aktivna i završena iznajmljivanja prikazaće se ovde." />
  );
}
function CalendarList({
  view,
  rows,
  now,
  onOpen,
}: {
  view: View;
  rows: Reservation[];
  now: number;
  onOpen: (r: Reservation) => void;
}) {
  return rows.length ? (
    <div className="calendar-list">
      <div className="calendar-list-head">
        <span>{rows.length} REZERVACIJA / EVIDENCIJA</span>
        <span>DATUM · VREME · STANJE</span>
      </div>
      {rows.map((r) => {
        const e = equipmentFor(view, r.equipmentId),
          u = userFor(view, r.userId),
          physicallyBusy = r.status === 'active' && !r.actualEnd;
        return (
          <button className="calendar-item" key={r.id} onClick={() => onOpen(r)}>
            <span className="calendar-time">
              <b>
                {timePart(r.start, { hour: '2-digit', minute: '2-digit' })} <i>—</i>{' '}
                {timePart(r.end, { hour: '2-digit', minute: '2-digit' })}
              </b>
              <small>
                {timePart(r.start, {
                  weekday: 'short',
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </small>
            </span>
            <span className="calendar-equipment">
              <b>{e?.name || r.equipmentId}</b>
              <small>
                {r.equipmentId} · {fullName(u)}
              </small>
            </span>
            <span className="calendar-state">
              {physicallyBusy && (
                <Badge
                  value="active"
                  label={r.end <= now ? 'Fizički zauzeto · kašnjenje' : 'Fizički zauzeto'}
                />
              )}
              <Badge value={r.status} />
              {r.reason && <small>{r.reason}</small>}
            </span>
            <span className="calendar-arrow">↗</span>
          </button>
        );
      })}
      <p className="calendar-explainer">
        <b>Napomena o zauzetosti</b>
        <span>
          Lista prikazuje sve rezervacije koje se presecaju sa periodom. „Fizički zauzeto” označava
          aktivno iznajmljivanje koje još nema zabeležen povratak; evidencija rezervacije ostaje
          vidljiva bez obzira na stvarnu dostupnost.
        </span>
      </p>
    </div>
  ) : (
    <Empty title="Nema rezervacija u periodu" text="Izaberite drugi period ili primerak opreme." />
  );
}
function ProtectedGallery({
  ids,
  title,
  onPhotoLoaded,
}: {
  ids: string[];
  title: string;
  onPhotoLoaded?: (id: string, ok: boolean) => void;
}) {
  return (
    <div className="photo-section">
      <div className="eyebrow">{title}</div>
      {ids.length ? (
        <div className="protected-gallery">
          {ids.map((id, i) => (
            <figure key={id}>
              <PhotoEvidence
                id={id}
                alt={`${title}, fotografija ${i + 1}`}
                onLoaded={(ok) => onPhotoLoaded?.(id, ok)}
              />
              <figcaption>DOKAZ / {String(i + 1).padStart(2, '0')}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="no-photos">Nema sačuvanih fotografija.</p>
      )}
    </div>
  );
}
function RentalDetail({ view, item, now }: { view: View; item: Reservation; now: number }) {
  const e = equipmentFor(view, item.equipmentId),
    u = userFor(view, item.userId),
    secs = secondsBetween(item.actualStart ?? now, item.actualEnd ?? now);
  return (
    <div className="drawer-content">
      <div className="detail-rental-hero">
        {e && <ProtectedPhoto id={e.photoId} alt={e.name} />}
        <div>
          <Badge value={item.status} />
          <h3>{e?.name || item.equipmentId}</h3>
          <small>
            {item.id} / {item.equipmentId}
          </small>
        </div>
      </div>
      <section className="contact-card">
        <div className="admin-avatar">{u ? initials(u) : '?'}</div>
        <div>
          <span className="eyebrow">KORISNIK / KONTAKT</span>
          <b>{fullName(u)}</b>
          <span>{u?.username || 'Nalog nije dostupan'}</span>
        </div>
        <div className="contact-lines">
          <a href={u?.email ? `mailto:${u.email}` : undefined}>{u?.email || 'Email nije dostupan'}</a>
          <a href={u?.phone ? `tel:${u.phone}` : undefined}>{u?.phone || 'Telefon nije dostupan'}</a>
        </div>
      </section>
      <div className="detail-grid">
        <Fact label="Rezervisano od" value={stamp(item.start)} />
        <Fact label="Rezervisano do" value={stamp(item.end)} />
        <Fact label="Stvarni početak" value={stamp(item.actualStart)} />
        <Fact label="Stvarni završetak" value={stamp(item.actualEnd)} />
        <Fact label="Trajanje korišćenja" value={item.actualStart ? duration(secs) : 'Nije započeto'} />
        <Fact label="Sačuvana satnica" value={`${money(item.rateCents)} / sat`} />
      </div>
      {item.reason && (
        <div className="reason-note">
          <b>Razlog / napomena</b>
          <p>{item.reason}</p>
        </div>
      )}
      <div className="billing-card">
        <span>
          {item.status === 'active'
            ? 'TEKUĆI OBRAČUN · AŽURIRANO SADA'
            : item.status === 'completed'
              ? 'KONAČAN OBRAČUN'
              : 'BEZ OBRAČUNA'}
        </span>
        <strong>{money(reservationCost(item, now))}</strong>
        <p>Obračun koristi sačuvanu satnicu i stvarno trajanje korišćenja.</p>
      </div>
      <ProtectedGallery ids={item.photoIds || []} title="FOTOGRAFIJE VRAĆANJA" />
    </div>
  );
}
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail-fact">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}
function IssueList({
  view,
  rows,
  onOpen,
}: {
  view: View;
  rows: Problem[];
  onOpen: (p: Problem) => void;
}) {
  return rows.length ? (
    <div className="issue-list">
      {rows.map((p, i) => {
        const e = equipmentFor(view, p.equipmentId),
          u = userFor(view, p.userId);
        return (
          <article className={`issue-card ${p.status === 'new' ? 'issue-new' : ''}`} key={p.id}>
            <div className="issue-topline">
              <span>
                {String(i + 1).padStart(2, '0')} / {p.id} · {p.equipmentId}
              </span>
              <Badge value={p.status} label={p.status === 'new' ? 'Nova prijava' : 'Obrađena'} />
            </div>
            <div className="issue-main">
              <div>
                <div className="eyebrow">{e?.type || 'OPREMA'}</div>
                <h2>{e?.name || p.equipmentId}</h2>
                <p>{p.description}</p>
                <div className="issue-meta">
                  <span>{fullName(u)}</span>
                  <span>{stamp(p.at)}</span>
                  <span>
                    {p.reservationId
                      ? `Iznajmljivanje ${p.reservationId}`
                      : 'Bez povezanog iznajmljivanja'}
                  </span>
                </div>
              </div>
              <ProtectedPhoto id={e?.photoId || ''} alt={e?.name || 'Oprema'} />
            </div>
            <div className="issue-bottom">
              <span>{p.photoIds.length} FOTOGRAFIJA / DOKAZA</span>
              <button onClick={() => onOpen(p)}>
                {p.status === 'new' ? 'Pregledaj i odluči ↗' : 'Otvori odluku ↗'}
              </button>
            </div>
          </article>
        );
      })}
    </div>
  ) : (
    <Empty title="Nema prijavljenih problema" text="Prijave korisnika pojaviće se ovde." />
  );
}
function IssueDetail({
  view,
  item,
  onRental,
  onDecision,
  busy,
  impact,
  needsReview,
  onSubmit,
  onCancel,
}: {
  view: View;
  item: Problem;
  onRental: (r: Reservation) => void;
  onDecision: (status: EquipmentStatus) => void;
  busy: boolean;
  impact: ImpactSnapshot | null;
  needsReview: boolean;
  onSubmit: (ev: React.FormEvent<HTMLFormElement>, e: Equipment) => void;
  onCancel: () => void;
}) {
  const [photoStates, setPhotoStates] = useState<Record<string, boolean>>({});
  const e = equipmentFor(view, item.equipmentId),
    u = userFor(view, item.userId),
    rental = item.reservationId
      ? view.reservations.find((r) => r.id === item.reservationId)
      : undefined;
  useEffect(() => setPhotoStates({}), [item.id]);
  const evidenceReady =
    item.photoIds.length > 0 && item.photoIds.every((id) => photoStates[id] === true);
  return (
    <div className="drawer-content">
      {e && (
        <div className="detail-rental-hero">
          {<ProtectedPhoto id={e.photoId} alt={e.name} />}
          <div>
            <Badge value={item.status} />
            <h3>{e.name}</h3>
            <small>
              {item.id} / {item.equipmentId}
            </small>
          </div>
        </div>
      )}
      <div className="issue-description">
        <span className="eyebrow">OPIS DOGAĐAJA</span>
        <p>{item.description}</p>
        <div>
          {fullName(u)} · {stamp(item.at)}
        </div>
      </div>
      <ProtectedGallery
        ids={item.photoIds}
        title="FOTOGRAFIJE PRIJAVE"
        onPhotoLoaded={(id, ok) =>
          setPhotoStates((current) => (current[id] === ok ? current : { ...current, [id]: ok }))
        }
      />
      {rental && (
        <button className="linked-rental" onClick={() => onRental(rental)}>
          <span>
            <small>POVEZANO IZNAJMLJIVANJE</small>
            <b>{rental.id}</b>
          </span>
          <span>Pregledaj detalje ↗</span>
        </button>
      )}
      {item.status === 'resolved' && item.decision ? (
        <div className="saved-decision">
          <span className="eyebrow">SAČUVANA ODLUKA</span>
          <Badge value={item.decision.status} />
          <p>{item.decision.reason}</p>
          <small>
            {stamp(item.decision.at)} · {fullName(userFor(view, item.decision.adminId))}
          </small>
        </div>
      ) : (
        e && (
          <form className="decision-form" onSubmit={(ev) => onSubmit(ev, e)}>
            <div className="eyebrow">EVIDENTIRAJ ODLUKU</div>
            <label>
              Odluka o statusu
              <select
                name="status"
                defaultValue="maintenance"
                onChange={(ev) => onDecision(ev.target.value as EquipmentStatus)}
              >
                <option value="ready">Ispravna</option>
                <option value="maintenance">U održavanju</option>
                <option value="disabled">Privremeno isključena</option>
              </select>
            </label>
            <ImpactPreview impact={impact} needsReview={needsReview} />
            <div className={`evidence-gate ${evidenceReady ? 'evidence-ready' : ''}`} role="status">
              {evidenceReady
                ? 'Sve fotografije prijave su učitane i dostupne za pregled.'
                : item.photoIds.some((id) => photoStates[id] === false)
                  ? 'Fotografija dokaza nije dostupna. Odluka je zaključana.'
                  : 'Učitavanje fotografija dokaza… Odluka će biti dostupna nakon pregleda.'}
            </div>
            <label>
              Obrazloženje i naredne aktivnosti
              <textarea
                name="reason"
                required
                minLength={1}
                maxLength={500}
                placeholder="Opišite šta je odlučeno i naredne korake…"
              />
            </label>
            <div className="drawer-actions">
              <button type="button" className="button button-light" onClick={onCancel}>
                Zatvori
              </button>
              <button disabled={busy || !impact || !evidenceReady} className="button button-dark">
                {busy ? 'Čuva se…' : 'Sačuvaj odluku'}
              </button>
            </div>
          </form>
        )
      )}
    </div>
  );
}
function ImpactPreview({
  impact,
  needsReview,
}: {
  impact: ImpactSnapshot | null;
  needsReview: boolean;
}) {
  if (!impact)
    return (
      <div className="impact-loading">
        <span className="impact-icon">↻</span>
        <div>
          <b>Pregled posledica je obavezan</b>
          <p>Izaberite status; posledice se učitavaju iz zajedničke evidencije.</p>
        </div>
      </div>
    );
  const affected = impact.payload.affected ?? [];
  const active = impact.payload.active ?? [];
  return (
    <div className={`impact-preview ${needsReview ? 'impact-updated' : ''}`}>
      <div className="impact-heading">
        <span className="impact-icon">{needsReview ? '!' : '!'}</span>
        <div>
          <b>
            {needsReview
              ? 'Posledice su ažurirane — pregledajte ih ponovo'
              : impact.status === 'ready'
                ? 'Oprema postaje raspoloživa'
                : `Biće pogođeno ${impact.expectedImpact.length} potvrđenih rezervacija`}
          </b>
          <p>
            {impact.status === 'ready'
              ? 'Ranije otkazani termini se ne obnavljaju.'
              : 'Potvrđene, nepreuzete rezervacije otkazuju se bez naknade.'}
          </p>
        </div>
      </div>
      {affected.length > 0 && (
        <ul className="impact-list">
          {affected.map((r, i) => (
            <li key={r.id}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <div>
                <b>
                  {r.id} · {fullName(r.user)}
                </b>
                <small>
                  {formatTime(r.start)} – {formatTime(r.end)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="impact-active">
        <span>AKTIVNA IZNAJMLJIVANJA / OSTAJU AKTIVNA</span>
        <b>{active.length || impact.expectedActive.length}</b>
        <small>
          {active.length
            ? 'Moguće je evidentirati vraćanje; obračun se nastavlja do povratka.'
            : 'Nema aktivnih iznajmljivanja.'}
        </small>
      </div>
      <div className="impact-version">
        PREGLEDANO / OPREMA v{impact.version} · {impact.expectedImpact.length} REZERVACIJA ·{' '}
        {impact.expectedActive.length} AKTIVNIH
      </div>
    </div>
  );
}
function EquipmentForm({
  item,
  busy,
  onSubmit,
  onCancel,
}: {
  item?: Equipment;
  busy: boolean;
  onSubmit: (ev: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  return (
    <form className="drawer-content equipment-form" onSubmit={onSubmit}>
      <div className="equipment-preview">
        {item ? (
          <ProtectedPhoto id={item.photoId} alt={item.name} />
        ) : (
          <div className="photo-placeholder">FOTOGRAFIJA / JPEG ILI PNG</div>
        )}
        <small>{item ? `SAČUVANA FOTOGRAFIJA · ${item.id}` : 'OBAVEZNA FOTOGRAFIJA · DO 4 MiB'}</small>
      </div>
      {!item && (
        <label>
          Jedinstvena oznaka
          <input name="code" required maxLength={30} placeholder="npr. KAM-04" />
        </label>
      )}
      <div className="field-pair">
        <label>
          Naziv
          <input name="name" required maxLength={100} defaultValue={item?.name} />
        </label>
        <label>
          Tip
          <input
            name="type"
            required
            maxLength={50}
            defaultValue={item?.type}
            placeholder="Kamera, audio…"
          />
        </label>
      </div>
      <label>
        Opis
        <textarea name="description" required maxLength={1000} defaultValue={item?.description} />
      </label>
      <div className="field-pair">
        <label>
          Satnica (RSD / sat)
          <input
            name="rate"
            inputMode="decimal"
            required
            defaultValue={item ? (item.rateCents / 100).toFixed(2) : ''}
            placeholder="npr. 120,00"
          />
        </label>
        {!item && (
          <label>
            Početni status
            <select name="status" defaultValue="ready">
              <option value="ready">Ispravna</option>
              <option value="maintenance">U održavanju</option>
              <option value="disabled">Privremeno isključena</option>
            </select>
          </label>
        )}
      </div>
      <label className="file-input">
        {item ? 'Zameni fotografiju (opciono)' : 'Dodaj fotografiju'}
        <input type="file" name="photo" accept="image/jpeg,image/png" required={!item} />
        <small>JPEG ili PNG · najviše 4 MiB</small>
      </label>
      {item && (
        <p className="form-note">
          Izmena satnice važi za nove rezervacije. Postojeća iznajmljivanja zadržavaju sačuvanu satnicu.
          Verzija zapisa: v{item.version}.
        </p>
      )}
      <div className="drawer-actions">
        <button type="button" className="button button-light" onClick={onCancel}>
          Odustani
        </button>
        <button disabled={busy} className="button button-dark">
          {busy ? 'Čuva se…' : item ? 'Sačuvaj izmene' : 'Dodaj primerak'}
        </button>
      </div>
    </form>
  );
}
function StatusForm({
  item,
  busy,
  impact,
  needsReview,
  onPreview,
  onSubmit,
  onCancel,
}: {
  item: Equipment;
  busy: boolean;
  impact: ImpactSnapshot | null;
  needsReview: boolean;
  onPreview: (s: EquipmentStatus) => void;
  onSubmit: (ev: React.FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  return (
    <form className="drawer-content decision-form" onSubmit={onSubmit}>
      <div className="detail-rental-hero">
        {<ProtectedPhoto id={item.photoId} alt={item.name} />}
        <div>
          <Badge value={item.status} />
          <h3>{item.name}</h3>
          <small>
            {item.id} · verzija v{item.version}
          </small>
        </div>
      </div>
      <label>
        Novi status
        <select
          name="status"
          defaultValue={item.status}
          onChange={(e) => onPreview(e.target.value as EquipmentStatus)}
        >
          <option value="ready">Ispravna — dozvoli korišćenje</option>
          <option value="maintenance">U održavanju</option>
          <option value="disabled">Privremeno isključena</option>
        </select>
      </label>
      <ImpactPreview impact={impact} needsReview={needsReview} />
      <label>
        Obrazloženje
        <textarea
          name="reason"
          required
          minLength={1}
          maxLength={500}
          placeholder="Razlog promene i naredne aktivnosti…"
        />
      </label>
      <div className="drawer-actions">
        <button type="button" className="button button-light" onClick={onCancel}>
          Odustani
        </button>
        <button disabled={busy || !impact} className="button button-dark">
          {busy ? 'Proverava se…' : 'Potvrdi promenu'}
        </button>
      </div>
    </form>
  );
}
