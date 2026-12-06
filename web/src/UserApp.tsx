import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactElement } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { ApiError, native } from './transport';
import type { Equipment, Reservation } from '../../shared/contract';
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
import { dayAvailability } from './availability';
import { ModalPanel } from './ModalPanel';
import { PhotoEvidence } from './PhotoEvidence';
import './user.css';

type Page = 'catalog' | 'reservations' | 'active' | 'history' | 'notices' | 'report';
type Shot = { data: string; capturedAt: number };
const labelStatus: Record<string, string> = {
  ready: 'Ispravna',
  maintenance: 'U održavanju',
  disabled: 'Privremeno isključena',
  confirmed: 'Potvrđena',
  active: 'U toku',
  completed: 'Završena',
  expired: 'Istekla',
  unavailable: 'Neostvarena',
  cancelled: 'Otkazana',
};
const localInput = (value: number) => belgradeInput(value);

export default function UserApp() {
  const { view, now, stale, refresh, mutate, captureTicket } = useApp();
  const [page, setPage] = useState<Page>('catalog');
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('Sve');
  const [start, setStart] = useState('');
  const [offeredRate, setOfferedRate] = useState(0);
  const [end, setEnd] = useState('');
  const [calendarDay, setCalendarDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [issueEquipment, setIssueEquipment] = useState('');
  const [issueReservation, setIssueReservation] = useState('');
  const [issueText, setIssueText] = useState('');
  const [issuePhoto, setIssuePhoto] = useState<Shot | null>(null);
  const [returning, setReturning] = useState<string | null>(null);
  const [returnShot, setReturnShot] = useState<Shot | null>(null);
  const [cameraTarget, setCameraTarget] = useState<'issue' | 'return' | null>(null);
  const cameraOpen = cameraTarget !== null;
  const cameraGeneration = useRef(0);
  const [cameraError, setCameraError] = useState('');
  const [ticket, setTicket] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // The shared shell supplies a server-synchronised, continuously advancing clock.
  useEffect(() => () => stopCamera(), []);

  const equipment = view.equipment;
  const reservations = view.reservations;
  const selectedEquipment = equipment.find((x) => x.id === selected) ?? null;
  const filtered = useMemo(
    () =>
      equipment.filter(
        (item) =>
          (kind === 'Sve' || item.type === kind) &&
          `${item.name} ${item.type} ${item.id}`
            .toLocaleLowerCase('sr')
            .includes(query.toLocaleLowerCase('sr')),
      ),
    [equipment, kind, query],
  );
  const current = reservations.filter((x) => x.status === 'active');
  const upcoming = reservations
    .filter((x) => x.status === 'confirmed')
    .sort((a, b) => a.start - b.start);
  const terminal = reservations.filter((x) => x.status !== 'confirmed').sort((a, b) => b.end - a.end);
  const past = reservations.filter((x) => x.status === 'completed').sort((a, b) => b.end - a.end);
  const itemFor = (r: Reservation) => equipment.find((e) => e.id === r.equipmentId);
  const daySlots = selectedEquipment
    ? dayAvailability(calendarDay, selectedEquipment, view.calendar, now)
    : [];
  const isWaiting = (id: string) =>
    view.calendar.some((row) => row.equipmentId === id && row.status === 'active' && now >= row.end);
  function clearFeedback() {
    setError('');
    setSuccess('');
  }
  function navigate(next: Page) {
    clearFeedback();
    setSelected(null);
    setPage(next);
  }
  function showItem(id: string) {
    clearFeedback();
    setSelected(id);
    setPage('catalog');
    const e = equipment.find((x) => x.id === id);
    if (e) {
      setOfferedRate(e.rateCents);
      const proposed = Math.ceil((now + 5 * 60_000) / 60_000) * 60_000;
      setStart(localInput(proposed));
      setEnd(localInput(proposed + 3_600_000));
      setCalendarDay(localInput(now).slice(0, 10));
    }
  }
  async function action(
    fn: () => Promise<{ id: string }>,
    message: string | ((id: string) => string),
  ): Promise<boolean> {
    setBusy(true);
    clearFeedback();
    try {
      const result = await fn();
      setSuccess(typeof message === 'function' ? message(result.id) : message);
      return true;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Akcija nije uspela. Proverite vezu i pokušajte ponovo.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }
  function formTime(value: string) {
    const parsed = parseBelgrade(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  function sendReservation() {
    if (!selectedEquipment) return;
    if (selectedEquipment.rateCents !== offeredRate) {
      setOfferedRate(selectedEquipment.rateCents);
      setError('Satnica je promenjena. Pregledajte novu cenu i ponovo potvrdite rezervaciju.');
      return;
    }
    const s = formTime(start),
      e = formTime(end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) {
      setError('Unesite početak i završetak termina.');
      return;
    }
    if (s < now) {
      setError('Početak rezervacije ne može biti u prošlosti.');
      return;
    }
    if (e <= s) {
      setError('Završetak mora biti posle početka.');
      return;
    }
    if (s % 60_000 || e % 60_000) {
      setError('Izaberite vreme sa preciznošću do minuta.');
      return;
    }
    void action(
      () =>
        mutate('POST', '/reservations', {
          equipmentId: selectedEquipment.id,
          start: s,
          end: e,
          expectedRateCents: selectedEquipment.rateCents,
        }),
      'Rezervacija je potvrđena.',
    );
  }
  function pickup(r: Reservation) {
    void action(
      () => mutate('POST', `/reservations/${encodeURIComponent(r.id)}/pickup`, {}),
      'Preuzimanje je evidentirano. Iznajmljivanje je aktivno.',
    );
  }
  async function beginReturn(r: Reservation) {
    clearFeedback();
    setReturning(r.id);
    setReturnShot(null);
    setTicket('');
    setCameraError('');
    try {
      setTicket(await captureTicket(r.id));
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Nije moguće pripremiti novo fotografisanje. Pokušajte ponovo.',
      );
      setReturning(null);
    }
  }
  async function submitReturn() {
    const r = reservations.find((x) => x.id === returning);
    if (!r || !returnShot || !ticket) {
      setError('Pri vraćanju je obavezna nova fotografija opreme kamerom.');
      return;
    }
    const body = { ticket, photo: { data: returnShot.data } };
    setBusy(true);
    clearFeedback();
    try {
      await mutate('POST', `/reservations/${encodeURIComponent(r.id)}/return`, body);
      setSuccess('Vraćanje je sačuvano. Konačan obračun je dostupan u istoriji.');
      setReturning(null);
      setReturnShot(null);
      setTicket('');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Vraćanje nije potvrđeno. Pokušajte ponovo.';
      if (e instanceof ApiError && e.status === 403) {
        setReturnShot(null);
        setTicket('');
        setError(`${message} Pripremite novo snimanje i napravite novu fotografiju.`);
      } else {
        setError(
          `${message} Proverite da li je iznajmljivanje još aktivno. Možete ponoviti potvrdu istim snimkom.`,
        );
      }
    } finally {
      setBusy(false);
    }
  }
  function openIssue(equipmentId = '', reservationId = '') {
    clearFeedback();
    setIssueEquipment(equipmentId);
    setIssueReservation(reservationId);
    setIssueText('');
    setIssuePhoto(null);
    setPage('report');
    setSelected(null);
  }
  async function submitIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!issueText.trim() || issueText.trim().length > 500) {
      setError('Unesite opis od 1 do 500 znakova.');
      return;
    }
    if (!issuePhoto) {
      setError('Dodajte fotografiju problema kamerom.');
      return;
    }
    const saved = await action(
      () =>
        mutate('POST', '/problems', {
          equipmentId: issueEquipment,
          ...(issueReservation ? { reservationId: issueReservation } : {}),
          description: issueText.trim(),
          photo: { data: issuePhoto.data },
        }),
      (id) => `Prijava problema je poslata. Oznaka prijave: ${id}.`,
    );
    if (saved) {
      setIssuePhoto(null);
      setIssueText('');
    }
  }
  function chooseIssuePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      setError('Izaberite JPEG ili PNG fotografiju.');
      event.target.value = '';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Fotografija ne sme biti veća od 4 MiB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setIssuePhoto({ data: reader.result, capturedAt: Date.now() });
        clearFeedback();
      }
    };
    reader.onerror = () => setError('Fotografija ne može da se učita. Pokušajte ponovo.');
    reader.readAsDataURL(file);
  }
  async function openCamera(target: 'return' | 'issue') {
    setCameraError('');
    if (target === 'return' && (!returning || !ticket)) {
      setCameraError('Prvo pripremite fotografisanje vraćanja.');
      return;
    }
    if (native) {
      try {
        const photo = await Camera.getPhoto({
          quality: 80,
          width: 1600,
          height: 1600,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Camera,
          allowEditing: false,
          correctOrientation: true,
        });
        if (!photo.dataUrl) throw new Error('Kamera nije vratila fotografiju. Pokušajte ponovo.');
        if (photo.dataUrl.length * 0.75 > 4 * 1024 * 1024)
          throw new Error('Fotografija je veća od dozvoljenih 4 MiB. Snimite je ponovo.');
        const shot = { data: photo.dataUrl, capturedAt: Date.now() };
        if (target === 'return') setReturnShot(shot);
        else setIssuePhoto(shot);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Kamera nije dostupna.';
        setCameraError(message);
        setError(message);
      }
      return;
    }
    const generation = ++cameraGeneration.current;
    setCameraTarget(target);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error(
          'Pregledač ne podržava kameru. Otvorite aplikaciju preko HTTPS veze i dozvolite pristup kameri.',
        );
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (generation !== cameraGeneration.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch (e) {
      if (generation !== cameraGeneration.current) return;
      const detail =
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Pristup kameri je odbijen. Dozvolite kameru u podešavanjima i otvorite je ponovo.'
          : 'Kamera nije dostupna. Proverite uređaj i dozvole, pa je otvorite ponovo.';
      setCameraError(detail);
      setError(
        target === 'return' ? detail + ' Iznajmljivanje je i dalje aktivno i obračun traje.' : detail,
      );
    }
  }
  function takePhoto(target: 'return' | 'issue') {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setCameraError('Kamera se još pokreće. Sačekajte trenutak.');
      return;
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL('image/jpeg', 0.82);
    for (let quality = 0.72; data.length * 0.75 > 4 * 1024 * 1024 && quality > 0.42; quality -= 0.1)
      data = canvas.toDataURL('image/jpeg', quality);
    if (data.length * 0.75 > 4 * 1024 * 1024) {
      const message = 'Fotografija je veća od dozvoljenih 4 MiB. Pokušajte ponovo.';
      setCameraError(message);
      setError(message);
      return;
    }
    const shot = { data, capturedAt: Date.now() };
    if (target === 'return') setReturnShot(shot);
    else setIssuePhoto(shot);
    stopCamera();
    setCameraTarget(null);
  }
  function stopCamera() {
    ++cameraGeneration.current;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  const statusBadge = (status: string) => (
    <span className={`u-badge u-${status}`}>{labelStatus[status] ?? status}</span>
  );
  const photo = (item: Equipment, cls = '') => (
    <ProtectedPhoto id={item.photoId} alt={item.name} className={cls} />
  );
  const liveElapsed = (r: Reservation) =>
    Math.max(0, Math.floor((now - (r.actualStart ?? r.start)) / 1000));
  const noticeRows = view.notifications.slice().sort((a, b) => b.at - a.at);

  return (
    <div className="user-app">
      <header className="u-header">
        <button
          className="u-brand"
          onClick={() => navigate('catalog')}
          aria-label="Inventar opreme, katalog"
        >
          <span className="u-mark">IO</span>
          <span>
            Inventar
            <br />
            <b>opreme</b>
          </span>
        </button>
        <div className="u-header-right">
          <span className="u-time">BEOGRAD · {formatTime(now)}</span>
          <button
            className="u-icon-button"
            onClick={() => navigate('notices')}
            aria-label="Obaveštenja"
          >
            <span aria-hidden>◉</span>
          </button>
          <AccountButton />
        </div>
      </header>
      {stale && (
        <div className="u-stale" role="status">
          <span>Poslednje učitani podaci možda nisu aktuelni.</span>
          <button onClick={() => void refresh().catch(() => {})}>Osveži</button>
        </div>
      )}
      {(error || success) && (
        <div
          className={`u-feedback ${error ? 'is-error' : 'is-success'}`}
          role={error ? 'alert' : 'status'}
        >
          <span>{error || success}</span>
          {error && returning && !ticket && (
            <button
              onClick={() => {
                const r = reservations.find((x) => x.id === returning);
                if (r) void beginReturn(r);
              }}
            >
              Pripremi novo snimanje
            </button>
          )}
          <button onClick={clearFeedback} aria-label="Zatvori poruku">
            ×
          </button>
        </div>
      )}
      <main className="u-main">
        <nav className="u-nav" aria-label="Glavna navigacija">
          {(
            [
              ['catalog', 'Katalog'],
              ['reservations', 'Rezervacije'],
              ['active', 'Aktivno'],
              ['history', 'Istorija'],
              ['notices', 'Obaveštenja'],
              ['report', 'Prijavi problem'],
            ] as [Page, string][]
          ).map(([target, text]) => (
            <button
              key={target}
              className={page === target && !selected ? 'is-current' : ''}
              onClick={() => navigate(target)}
            >
              {text}
            </button>
          ))}
        </nav>

        {page === 'catalog' && !selected && (
          <>
            <section className="u-catalog-head">
              <div>
                <h1>Katalog opreme</h1>
              </div>
              <div className="u-controls">
                <label className="u-search">
                  <span aria-hidden>⌕</span>
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Pretraži inventar"
                    aria-label="Pretraži inventar"
                  />
                </label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  aria-label="Filtriraj po vrsti"
                >
                  <option value="Sve">Sve vrste</option>
                  {[...new Set(equipment.map((x) => x.type))].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </div>
            </section>
            {filtered.length ? (
              <section className="u-grid">
                {filtered.map((item) => (
                  <article className="u-card" key={item.id}>
                    <button
                      className="u-card-photo"
                      onClick={() => showItem(item.id)}
                      aria-label={`Detalji: ${item.name}`}
                    >
                      {photo(item)}
                    </button>
                    <div className="u-card-body">
                      <div className="u-card-meta">
                        <span>{item.type}</span>
                        {statusBadge(item.status)}
                      </div>
                      <h3>{item.name}</h3>
                      <p>{item.description}</p>
                      <div className="u-card-foot">
                        <strong>
                          {money(item.rateCents)}
                          <small> / sat</small>
                        </strong>
                        <button onClick={() => showItem(item.id)} aria-label={`Pogledaj ${item.name}`}>
                          Detalji <span>↗</span>
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </section>
            ) : (
              <Empty
                title="Nema pronađenih primeraka"
                body="Promenite pretragu ili izaberite drugu vrstu opreme."
              />
            )}
          </>
        )}

        {page === 'catalog' && selected && selectedEquipment && (
          <section className="u-detail">
            <button className="u-back" onClick={() => setSelected(null)}>
              ← Nazad na katalog
            </button>
            <div className="u-detail-layout">
              <div className="u-detail-photo">{photo(selectedEquipment)}</div>
              <div className="u-detail-info">
                <p className="u-kicker">
                  {selectedEquipment.type} / PRIMERAK {selectedEquipment.id}
                </p>
                <h1>{selectedEquipment.name}</h1>
                <div className="u-detail-status">
                  {statusBadge(selectedEquipment.status)}
                  <strong>
                    {money(selectedEquipment.rateCents)} <small>/ sat</small>
                  </strong>
                </div>
                <p className="u-description">{selectedEquipment.description}</p>
                <section className="u-calendar">
                  <div className="u-calendar-heading">
                    <h2>Dostupnost</h2>
                    <label>
                      Dan
                      <input
                        type="date"
                        value={calendarDay}
                        onChange={(e) => setCalendarDay(e.target.value)}
                      />
                    </label>
                  </div>
                  {daySlots.length ? (
                    <ul>
                      {daySlots.map((slot, i) => (
                        <li className={slot.free ? 'is-free' : 'is-busy'} key={`${slot.start}-${i}`}>
                          <span>
                            {formatTime(slot.start)} – {formatTime(slot.end)}
                          </span>
                          <small>{slot.label}</small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Izaberite datum da biste pregledali dostupnost.</p>
                  )}
                  <small>
                    Periodi drugih korisnika prikazuju se bez identiteta. Konačnu dostupnost proverava
                    server.
                  </small>
                </section>
                {selectedEquipment.status === 'ready' && !isWaiting(selectedEquipment.id) ? (
                  <form
                    className="u-booking"
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendReservation();
                    }}
                  >
                    <div className="u-booking-title">
                      <div>
                        <h2>Odaberi termin</h2>
                        <p>
                          Vreme se prikazuje za Beograd. Rezervacija se potvrđuje nakon provere
                          dostupnosti.
                        </p>
                      </div>
                    </div>
                    <div className="u-time-fields">
                      <label>
                        Početak
                        <input
                          type="datetime-local"
                          value={start}
                          onChange={(e) => setStart(e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        Završetak
                        <input
                          type="datetime-local"
                          value={end}
                          onChange={(e) => setEnd(e.target.value)}
                          required
                        />
                      </label>
                    </div>
                    <button className="u-button u-primary" disabled={busy}>
                      Potvrdi rezervaciju · {money(selectedEquipment.rateCents)} / sat <span>→</span>
                    </button>
                  </form>
                ) : (
                  <div className="u-unavailable">
                    Ovaj primerak trenutno nije dostupan za rezervisanje.
                    {selectedEquipment.statusReason && <small>{selectedEquipment.statusReason}</small>}
                  </div>
                )}
                <button className="u-text-link" onClick={() => openIssue(selectedEquipment.id)}>
                  Prijavi problem sa ovim primerkom ↗
                </button>
              </div>
            </div>
          </section>
        )}

        {page === 'reservations' && (
          <>
            <PageTitle
              eyebrow="MOJE REZERVACIJE"
              title="Rezervacije"
              intro="Predstojeći termini i sva završna stanja rezervacija."
            />
            {upcoming.length > 0 && (
              <div className="u-list">
                {upcoming.map((r) => (
                  <ReservationCard
                    key={r.id}
                    r={r}
                    item={itemFor(r)}
                    badge={statusBadge}
                    waiting={r.status === 'confirmed' && isWaiting(r.equipmentId)}
                    onPickup={() => pickup(r)}
                    busy={busy}
                    now={now}
                    onReport={() => openIssue(r.equipmentId)}
                  />
                ))}
              </div>
            )}
            {terminal.length > 0 && (
              <section className="u-terminal">
                <h2>Ranije rezervacije</h2>
                <div className="u-list">
                  {terminal.map((r) => (
                    <ReservationCard
                      key={r.id}
                      r={r}
                      item={itemFor(r)}
                      badge={statusBadge}
                      waiting={r.status === 'confirmed' && isWaiting(r.equipmentId)}
                      onPickup={() => pickup(r)}
                      busy={busy}
                      now={now}
                      onReport={() => openIssue(r.equipmentId)}
                    />
                  ))}
                </div>
              </section>
            )}
            {upcoming.length === 0 && terminal.length === 0 && (
              <Empty
                title="Nema rezervacija"
                body="Pronađi primerak u katalogu i izaberi termin za preuzimanje."
                cta="Otvori katalog"
                onCta={() => navigate('catalog')}
              />
            )}
          </>
        )}

        {page === 'active' && (
          <>
            <PageTitle
              eyebrow="AKTIVNO IZNAJMLJIVANJE"
              title="Iznajmljivanje u toku"
              intro="Stvarno trajanje i tekući obračun korišćenja."
            />
            {current.length ? (
              <div className="u-list">
                {current.map((r) => (
                  <article className="u-live-card" key={r.id}>
                    <div className="u-live-image">{itemFor(r) && photo(itemFor(r)!)}</div>
                    <div className="u-live-content">
                      <div className="u-card-meta">
                        <span>
                          {itemFor(r)?.type} / {r.id}
                        </span>
                        {statusBadge('active')}
                      </div>
                      <h2>{itemFor(r)?.name ?? 'Oprema'}</h2>
                      <p>Stvarni početak · {formatTime(r.actualStart ?? r.start)}</p>
                      <p>
                        Planirani završetak · {formatTime(r.end)} · {money(r.rateCents)} / sat
                      </p>
                      {now >= r.end && (
                        <p className="u-reason">
                          Kašnjenje sa vraćanjem. Obračun se nastavlja do evidentiranog povratka.
                        </p>
                      )}
                      <div className="u-live-stats">
                        <div>
                          <small>TRAJANJE</small>
                          <strong>{duration(liveElapsed(r))}</strong>
                        </div>
                        <div>
                          <small>TRENUTNI OBRAČUN</small>
                          <strong>
                            {money(Math.floor((r.rateCents * liveElapsed(r) + 1800) / 3600))}
                          </strong>
                        </div>
                      </div>
                      <div className="u-actions">
                        <button className="u-button u-primary" onClick={() => void beginReturn(r)}>
                          Vrati opremu <span>→</span>
                        </button>
                        <button
                          className="u-button u-secondary"
                          onClick={() => openIssue(r.equipmentId, r.id)}
                        >
                          Prijavi problem
                        </button>
                      </div>
                      {returning === r.id && (
                        <div className="u-return-panel">
                          <div className="u-panel-heading">
                            <div>
                              <span className="u-step">DOKAZ VRAĆANJA</span>
                              <h3>Fotografiši vraćenu opremu</h3>
                            </div>
                            <button
                              className="u-close"
                              onClick={() => {
                                setReturning(null);
                                setReturnShot(null);
                              }}
                              aria-label="Zatvori"
                            >
                              ×
                            </button>
                          </div>
                          <p>Snimite opremu kamerom. Pre potvrde možete ponoviti snimanje.</p>
                          {returnShot ? (
                            <div className="u-shot-preview">
                              <img src={returnShot.data} alt="Nova fotografija opreme za vraćanje" />
                              <div>
                                <strong>Nova fotografija spremna</strong>
                                <small>Snimljeno {formatTime(returnShot.capturedAt)}</small>
                                <button className="u-text-link" onClick={() => setReturnShot(null)}>
                                  Ukloni i snimi ponovo
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              className="u-button u-secondary"
                              onClick={() => void openCamera('return')}
                            >
                              ◎ Otvori kameru
                            </button>
                          )}
                          <button
                            className="u-button u-primary"
                            disabled={!returnShot || busy || !ticket}
                            onClick={() => void submitReturn()}
                          >
                            Potvrdi vraćanje <span>→</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <Empty
                title="Nema aktivnog iznajmljivanja"
                body="Kada preuzmeš rezervisanu opremu, trajanje i obračun pojaviće se ovde."
              />
            )}
          </>
        )}

        {page === 'history' && (
          <>
            <PageTitle
              eyebrow="ZAVRŠENA IZNAJMLJIVANJA"
              title="Istorija"
              intro="Trajanje, konačan obračun i fotografije sačuvane pri vraćanju."
            />
            {past.length ? (
              <div className="u-list">
                {past.map((r) => (
                  <article className="u-history-card" key={r.id}>
                    <div className="u-history-thumb">{itemFor(r) && photo(itemFor(r)!)}</div>
                    <div className="u-history-info">
                      <div className="u-card-meta">
                        <span>
                          {itemFor(r)?.type} / {r.id}
                        </span>
                        {statusBadge(r.status)}
                      </div>
                      <h3>{itemFor(r)?.name ?? 'Oprema'}</h3>
                      <p>
                        Stvarni početak · {formatTime(r.actualStart!)}
                        <br />
                        Stvarni završetak · {formatTime(r.actualEnd!)}
                      </p>
                      <div className="u-history-total">
                        {r.actualStart != null && r.actualEnd != null && (
                          <span>
                            {duration(Math.max(0, Math.floor((r.actualEnd - r.actualStart) / 1000)))}
                          </span>
                        )}
                        <strong>{money(r.totalCents)}</strong>
                      </div>
                      <details>
                        <summary>Detalji iznajmljivanja</summary>
                        <p>
                          Rezervisani termin · {formatTime(r.start)} — {formatTime(r.end)}
                        </p>
                        <p>Sačuvana satnica · {money(r.rateCents)} / sat</p>
                        <div className="u-saved-photos">
                          {(r.photoIds ?? []).map((id) => (
                            <PhotoEvidence key={id} id={id} alt="Fotografija opreme pri vraćanju" />
                          ))}
                        </div>
                      </details>
                      <button className="u-text-link" onClick={() => openIssue(r.equipmentId, r.id)}>
                        Prijavi problem u vezi sa ovim iznajmljivanjem
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <Empty
                title="Nema završenih iznajmljivanja"
                body="Po vraćanju opreme, konačan iznos i fotografije biće sačuvani ovde."
              />
            )}
          </>
        )}

        {page === 'notices' && (
          <>
            <PageTitle
              eyebrow="OBAVEŠTENJA"
              title="Tvoje aktivnosti"
              intro="Potvrde o početku i završetku iznajmljivanja."
            />
            {noticeRows.length ? (
              <div className="u-notices">
                {noticeRows.map((n) => (
                  <article key={n.id}>
                    <span className="u-notice-icon">{n.type === 'start' ? '↗' : '✓'}</span>
                    <div>
                      <p className="u-kicker">
                        {n.type === 'start' ? 'IZNAJMLJIVANJE ZAPOČETO' : 'OPREMA VRAĆENA'}
                      </p>
                      <h3>{n.text}</h3>
                      <time>{formatTime(n.at)}</time>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <Empty
                title="Nema novih obaveštenja"
                body="Ovde se čuvaju potvrde o početku i završetku korišćenja."
              />
            )}
          </>
        )}

        {page === 'report' && (
          <>
            <PageTitle
              eyebrow="PRIJAVA PROBLEMA"
              title="Prijavi problem"
              intro="Opiši šta si primetio/la, pa dodaj fotografiju kamerom ili izaberi JPEG/PNG fajl."
            />
            <form className="u-issue-form" onSubmit={submitIssue}>
              <label>
                Primerak opreme
                <select
                  value={issueEquipment}
                  onChange={(e) => {
                    setIssueEquipment(e.target.value);
                    setIssueReservation('');
                  }}
                  required
                >
                  <option value="">Izaberi primerak</option>
                  {equipment.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Povezano iznajmljivanje <span className="u-optional">(opciono)</span>
                <select value={issueReservation} onChange={(e) => setIssueReservation(e.target.value)}>
                  <option value="">Nije povezano sa iznajmljivanjem</option>
                  {reservations
                    .filter(
                      (r) =>
                        r.equipmentId === issueEquipment && ['active', 'completed'].includes(r.status),
                    )
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.id} · {labelStatus[r.status]}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Opis problema <span className="u-optional">({issueText.length}/500)</span>
                <textarea
                  rows={5}
                  maxLength={500}
                  value={issueText}
                  onChange={(e) => setIssueText(e.target.value)}
                  placeholder="Kratko opiši šta se dogodilo…"
                  required
                />
              </label>
              <div className="u-photo-upload">
                <div>
                  <span className="u-step">FOTOGRAFIJA</span>
                  <h3>Dokaz problema</h3>
                  <p>JPEG ili PNG, najviše 4 MiB.</p>
                </div>
                {issuePhoto && (
                  <div className="u-shot-preview">
                    <img src={issuePhoto.data} alt="Fotografija prijavljenog problema" />
                    <div>
                      <strong>Fotografija dodata</strong>
                      <small>{formatTime(issuePhoto.capturedAt)}</small>
                      <button type="button" className="u-text-link" onClick={() => setIssuePhoto(null)}>
                        Ukloni fotografiju
                      </button>
                    </div>
                  </div>
                )}
                <div className="u-photo-actions">
                  <button
                    type="button"
                    className="u-button u-secondary"
                    onClick={() => void openCamera('issue')}
                  >
                    ◎ Otvori kameru
                  </button>
                  <label className="u-button u-secondary u-file-button">
                    Izaberi JPEG/PNG
                    <input type="file" accept="image/jpeg,image/png" onChange={chooseIssuePhoto} />
                  </label>
                </div>
                {cameraError && !cameraOpen && (
                  <p className="u-camera-error" role="alert">
                    {cameraError}
                  </p>
                )}
              </div>
              <button type="submit" className="u-button u-primary" disabled={busy || !issueEquipment}>
                Pošalji prijavu <span>→</span>
              </button>
            </form>
            {view.problems.length > 0 && (
              <section className="u-sent-problems">
                <h2>Moje prijave</h2>
                {view.problems
                  .slice()
                  .sort((a, b) => b.at - a.at)
                  .map((p) => (
                    <article key={p.id}>
                      <strong>
                        {equipment.find((e) => e.id === p.equipmentId)?.name ?? p.equipmentId}
                      </strong>
                      <p>{p.description}</p>
                      <small>
                        {formatTime(p.at)} · {p.id}
                      </small>
                      <p>{p.decision ? 'Obrađena · ' + p.decision.reason : 'Nova prijava'}</p>
                    </article>
                  ))}
              </section>
            )}
          </>
        )}
      </main>
      <footer className="u-footer">
        <span>INVENTAR OPREME</span>
        <a href="/credits.html">Fotografije i licence</a>
      </footer>
      {cameraOpen && (
        <ModalPanel
          className="u-camera-modal"
          titleId="camera-title"
          close={() => {
            stopCamera();
            setCameraTarget(null);
          }}
        >
          <div className="u-panel-heading">
            <div>
              <p className="u-kicker">NOVI SNIMAK / KAMERA UREĐAJA</p>
              <h2 id="camera-title">Fotografiši opremu</h2>
            </div>
            <button
              className="u-close"
              onClick={() => {
                stopCamera();
                setCameraTarget(null);
              }}
              aria-label="Zatvori kameru"
            >
              ×
            </button>
          </div>
          <video ref={videoRef} playsInline muted aria-label="Pregled uživo sa kamere" />
          {cameraError && (
            <p role="alert" className="u-camera-error">
              {cameraError}
            </p>
          )}
          <div className="u-actions">
            <button
              className="u-button u-secondary"
              onClick={() => {
                stopCamera();
                setCameraTarget(null);
              }}
            >
              Otkaži
            </button>
            <button
              className="u-button u-primary"
              onClick={() => cameraTarget && takePhoto(cameraTarget)}
            >
              Snimi fotografiju
            </button>
          </div>
        </ModalPanel>
      )}
    </div>
  );
}

function PageTitle({ eyebrow, title, intro }: { eyebrow: string; title: string; intro: string }) {
  return (
    <header className="u-page-title">
      <p className="u-kicker">{eyebrow}</p>
      <h1>{title}</h1>
      <p>{intro}</p>
    </header>
  );
}
function Empty({
  title,
  body,
  cta,
  onCta,
}: {
  title: string;
  body: string;
  cta?: string;
  onCta?: () => void;
}) {
  return (
    <div className="u-empty">
      <span aria-hidden>◌</span>
      <h2>{title}</h2>
      <p>{body}</p>
      {cta && (
        <button className="u-button u-primary" onClick={onCta}>
          {cta} →
        </button>
      )}
    </div>
  );
}
function ReservationCard({
  r,
  item,
  badge,
  onPickup,
  waiting = false,
  busy,
  now,
  onReport,
}: {
  r: Reservation;
  item?: Equipment;
  badge: (s: string) => ReactElement;
  onPickup: () => void;
  waiting?: boolean;
  busy: boolean;
  now: number;
  onReport: () => void;
}) {
  return (
    <article className="u-reservation-card">
      <div className="u-res-image">{item && <ProtectedPhoto id={item.photoId} alt={item.name} />}</div>
      <div className="u-res-content">
        <div className="u-card-meta">
          <span>
            {item?.type} / {r.id}
          </span>
          {badge(r.status)}
        </div>
        <h2>{item?.name ?? 'Oprema'}</h2>
        <div className="u-res-date">
          <span>
            <small>POČETAK</small>
            {formatTime(r.start)}
          </span>
          <span>
            <small>ZAVRŠETAK</small>
            {formatTime(r.end)}
          </span>
        </div>
        <p className="u-rate">
          Sačuvana satnica <strong>{money(r.rateCents)} / sat</strong>
        </p>
        {r.reason && <p className="u-reason">{r.reason}</p>}
        {waiting && (
          <p className="u-reason">Prethodni korisnik kasni. Preuzimanje čeka vraćanje opreme.</p>
        )}
        {r.status === 'confirmed' && (
          <div className="u-actions">
            <button
              className="u-button u-primary"
              disabled={busy || waiting || now < r.start - 3_600_000 || now >= r.end}
              onClick={onPickup}
            >
              {now < r.start - 3_600_000
                ? `Preuzimanje od ${formatTime(r.start - 3_600_000)}`
                : 'Potvrdi preuzimanje'}{' '}
              <span>→</span>
            </button>
            <button className="u-button u-secondary" onClick={onReport}>
              Prijavi problem
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
