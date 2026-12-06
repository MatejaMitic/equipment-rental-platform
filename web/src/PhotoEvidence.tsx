import { useId, useState } from 'react';
import { ModalPanel } from './ModalPanel';
import { ProtectedPhoto } from './ui';

export function PhotoEvidence({
  id,
  alt,
  onLoaded,
}: {
  id: string;
  alt: string;
  onLoaded?: (ok: boolean) => void;
}) {
  const [open, setOpen] = useState(false),
    [ready, setReady] = useState(false);
  const titleId = useId();
  return (
    <div className="photo-evidence">
      <ProtectedPhoto
        id={id}
        alt={alt}
        onLoaded={(ok) => {
          setReady(ok);
          onLoaded?.(ok);
        }}
      />
      {ready && (
        <button
          type="button"
          className="photo-enlarge"
          aria-label={'Otvori fotografiju: ' + alt}
          onClick={() => setOpen(true)}
        >
          Uvećaj ↗
        </button>
      )}
      {open && (
        <ModalPanel className="evidence-lightbox" titleId={titleId} close={() => setOpen(false)}>
          <header>
            <h2 id={titleId}>{alt}</h2>
            <button type="button" onClick={() => setOpen(false)}>
              Zatvori fotografiju ×
            </button>
          </header>
          <ProtectedPhoto id={id} alt={'Ceo snimak · ' + alt} className="full-photo" />
        </ModalPanel>
      )}
    </div>
  );
}
