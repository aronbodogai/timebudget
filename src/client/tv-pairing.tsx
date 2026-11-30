import { useEffect, useState } from 'react';
import type { Translate } from '../shared/i18n';
import type { ErrorCode, Session } from '../shared/protocol';

type Reply<T> = { ok: true; data: T } | { ok: false; code: ErrorCode };

async function post<T>(path: string, options: RequestInit = {}): Promise<Reply<T>> {
  const response = await fetch(path, { ...options, method: 'POST' });
  return await response.json() as Reply<T>;
}

export function TvPairing({ t, onEnter }: { t: Translate; onEnter: (session: Session, role: 'tv') => void }) {
  const [attempt, setAttempt] = useState(0);
  const [qr, setQr] = useState<{ image: string; link: string }>();
  const [error, setError] = useState<ErrorCode>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function start() {
      try {
        const registered = await post<{ id: string; token: string; lifetime: number }>('/api/tv-pairings', { signal });
        if (signal.aborted) return;
        if (!registered.ok) { setError(registered.code); return; }
        const { id, token, lifetime } = registered.data;
        const deadline = performance.now() + lifetime;
        const url = new URL('/tv', location.href);
        url.searchParams.set('approve', id);
        const link = url.href;
        const { toDataURL } = await import('qrcode');
        const image = await toDataURL(link, { width: 264, margin: 4 });
        if (signal.aborted) return;
        setQr({ image, link });

        async function check() {
          if (performance.now() >= deadline) { setError('pair_invalid'); return; }
          try {
            const status = await post<{ room: string | null }>(`/api/tv-pairings/${id}`, {
              signal, headers: { Authorization: `Bearer ${token}` },
            });
            if (signal.aborted) return;
            if (!status.ok && status.code !== 'rate_limit' && status.code !== 'internal') { setError(status.code); return; }
            if (status.ok && status.data.room) { onEnter({ code: status.data.room, token }, 'tv'); return; }
          } catch {
            // A missed poll can retry using the same request until it expires.
          }
          if (!signal.aborted) timer = setTimeout(check, 2_500);
        }
        timer = setTimeout(check, 2_500);
      } catch {
        if (!signal.aborted) setError('offline');
      }
    }

    void start();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [attempt, onEnter]);

  return <div className="tv-pairing">
    {error ? <>
      <p role="alert">{t(error === 'pair_invalid' ? 'tvQrExpired' : `errors.${error}`)}</p>
      <button className="secondary" onClick={() => { setQr(undefined); setError(undefined); setAttempt(attempt + 1); }}>{t('tvQrRefresh')}</button>
    </> : qr ? <>
      <p>{t('tvScan')}</p>
      <a href={qr.link} target="_blank" rel="noreferrer">
        <img className="qr" width={224} height={224} src={qr.image} alt={t('tvQrAlt')} />
      </a>
      <p className="small" role="status">{t('tvQrWaiting')}</p>
    </> : <p role="status">{t('tvQrLoading')}</p>}
  </div>;
}

export function TvApproval({ t, id, host }: { t: Translate; id: string; host: (Session & { roomUrl: string }) | null }) {
  const [sending, setSending] = useState(false);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState<ErrorCode>();

  async function approve() {
    if (!host || sending) return;
    setSending(true);
    setError(undefined);
    try {
      const reply = await post<null>(`/api/rooms/${host.code}/approve-tv`, {
        headers: { Authorization: `Bearer ${host.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (reply.ok) setApproved(true);
      else setError(reply.code);
    } catch { setError('offline'); }
    finally { setSending(false); }
  }

  return <main className="viewer-entry" id="main">
    <section className="home-copy">
      <h1>{t('tvApprove')}</h1>
      {approved ? <p className="lede" role="status">{t('tvApproved')}</p>
        : host ? <div className="entry-form">
          <p className="lede">{t('tvApproveRoom', { code: host.code })}</p>
          <button className="primary full" disabled={sending} onClick={() => void approve()}>{t('tvApprove')}</button>
          {error && <p className="small" role="alert">{t(error === 'pair_invalid' ? 'tvQrExpired' : error === 'forbidden' ? 'tvApproveHostHint' : `errors.${error}`)}</p>}
        </div> : <p className="lede">{t('tvApproveHostHint')}</p>}
      {approved && host && <a className="text-button" href={host.roomUrl}>{t('tvBackToRoom')}</a>}
    </section>
  </main>;
}
