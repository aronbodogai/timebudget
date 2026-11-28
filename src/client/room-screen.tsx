import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import { languages, MAX_PLAYERS, type Language } from '../shared/game';
import { languageNames, type Translate } from '../shared/i18n';
import type { RoomView } from '../shared/projection';
import type { ErrorCode, Session } from '../shared/protocol';
import { timeDisplay, useRoom, type Input } from './connection';
import { Dialog, RulesDialog } from './rules';

type Props = {
  session: Session; t: Translate; language: Language; onLanguage: (language: Language) => void;
  onLeave: () => void; onError: (code: ErrorCode) => void;
};

function hasRead(code: string) {
  try { return sessionStorage.getItem(`timebudget.rules.${code}`) === 'yes'; } catch { return false; }
}

export function RoomScreen({ session, t, language, onLanguage, onLeave, onError }: Props) {
  const { view, status, send, offset, pairing, retry } = useRoom(session, onError);
  const [showRules, setShowRules] = useState(() => !hasRead(session.code));
  const [dialog, setDialog] = useState<'invite' | 'pairing' | null>(null);
  const [notice, setNotice] = useState('');
  const roomLanguage = view?.language;
  useEffect(() => { if (roomLanguage) onLanguage(roomLanguage); }, [onLanguage, roomLanguage]);
  const connected = status === 'connected';
  const closeRules = () => {
    try { sessionStorage.setItem(`timebudget.rules.${session.code}`, 'yes'); } catch { /* In-memory dismissal still works. */ }
    setShowRules(false);
  };

  async function download() {
    try {
      const response = await fetch(`/api/rooms/${session.code}/export`, { headers: { Authorization: `Bearer ${session.token}` } });
      const result = await response.json() as { ok: true; data: unknown } | { ok: false; code: ErrorCode };
      if (!result.ok) { onError(result.code); return; }
      const url = URL.createObjectURL(new Blob([JSON.stringify(result.data)], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `timebudget-${session.code}.json`; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      setNotice(t('replaySaved'));
    } catch { onError('offline'); }
  }

  return <main id="main" className={`room-shell${view?.role === 'tv' ? ' tv-room' : ''}`}>
    <div className="room-bar">
      <button className="text-button" onClick={onLeave}>{t('leave')}</button>
      <span className="room-code">{t('room', { code: session.code })}</span>
      <span className={`connection ${connected ? 'connected' : ''}`} role="status"><i />{t(connected ? 'open' : status === 'replaced' ? 'replaced' : status === 'expired' ? 'errors.not_found' : 'reconnect')}</span>
    </div>
    {(status === 'replaced' || status === 'expired') && <div className="connection-actions"><button className="secondary" onClick={retry}>{t('retry')}</button><button className="text-button" onClick={onLeave}>{t('home')}</button></div>}
    {view && <div className="room-grid">
      <section className="room-main">
        {view.status === 'lobby' ? <div className="lobby-content">
          <h1>{t('lobby')}</h1>
          <div className="display-code" aria-label={t('code')}>{session.code}</div>
          <p className="lede">{t(view.host ? 'invite' : 'waiting')}</p>
          {view.role !== 'tv' && <button className="secondary" onClick={() => setDialog('invite')}>{t('invite')}</button>}
          {view.host && <div className="host-controls">
            <div className="host-options">
              <button className="secondary" disabled={!connected || view.players.length >= MAX_PLAYERS} onClick={() => send({ type: 'add_bot', name: t('botName', { number: view.players.filter(({ kind }) => kind === 'bot').length + 1 }) })}>{t('addBot')}</button>
              <button className="secondary" disabled={!connected} onClick={() => { if (send({ type: 'pair_tv' })) setDialog('pairing'); }}>{t('pairing')}</button>
            </div>
            <label>{t('language')}<select value={view.language} disabled={!connected} onChange={(event) => send({ type: 'setup', language: event.target.value as Language, agentsAllowed: view.agentsAllowed })}>
              {languages.map((item) => <option key={item} value={item} lang={item}>{languageNames[item]}</option>)}
            </select></label>
            <label className="toggle"><input type="checkbox" checked={view.agentsAllowed} disabled={!connected} onChange={(event) => send({ type: 'setup', language: view.language, agentsAllowed: event.target.checked })} />{t('agents')}</label>
            <button className="primary full" disabled={!connected || view.players.length < 2} onClick={() => send({ type: 'start' })}>{t('start')}</button>
            {view.players.length < 2 && <p className="small">{t('needSeats')}</p>}
          </div>}
        </div> : view.status === 'finished' ? <div className="final-content">
          <p className="eyebrow"><span aria-hidden="true" />{t('round', { round: view.round?.number ?? view.rules.rounds, total: view.rules.rounds })}</p>
          <h1>{t('complete')}</h1>
          <div className="outcomes">
            <div><span>{t('piece')}</span><strong>{view.players.find(({ id }) => id === view.outcome?.piece)?.name}</strong></div>
            <div><span>{t('eliminated')}</span><strong>{view.players.find(({ id }) => id === view.outcome?.eliminated)?.name}</strong></div>
          </div>
          <div className="host-options">
            {view.host && <button className="secondary" onClick={() => void download()}>{t('replay')}</button>}
            <button className="primary" onClick={onLeave}>{t('home')}</button>
          </div>
        </div> : <Auction t={t} language={language} view={view} offset={offset} send={send} connected={connected} />}
      </section>
      <Scoreboard view={view} t={t} language={language} />
    </div>}
    <span className="sr-only" role="status">{notice}</span>
    {view && view.role === 'player' && showRules && <RulesDialog t={t} language={language} gate close={closeRules} />}
    {dialog === 'invite' && <Invite code={session.code} t={t} close={() => setDialog(null)} />}
    {dialog === 'pairing' && <Dialog title={t('pairing')} closeLabel={t('close')} close={() => setDialog(null)}>
      <p>{t('pairingHint')}</p><output className="display-code" aria-live="polite">{pairing || '······'}</output><p className="small">{t('pairingExpired')}</p>
    </Dialog>}
  </main>;
}

function Invite({ code, t, close }: { code: string; t: Translate; close: () => void }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const link = new URL('/', location.href);
  link.searchParams.set('room', code);
  const href = link.href;
  useEffect(() => {
    let active = true;
    void import('qrcode').then((makeQR) => makeQR.toDataURL(href, { margin: 2, width: 264 })).then((image) => { if (active) setQr(image); });
    return () => { active = false; };
  }, [href]);
  async function copy() {
    try { await navigator.clipboard.writeText(href); setCopied(true); }
    catch { field.current?.select(); setCopied(document.execCommand('copy')); }
  }
  return <Dialog title={t('invite')} closeLabel={t('close')} close={close}>
    {qr && <img className="qr" src={qr} alt={t('qr', { code })} width={224} height={224} />}
    <label>{t('room', { code })}<input ref={field} readOnly value={href} /></label>
    <button className="primary full" onClick={() => void copy()}>{t('copy')}</button>
    {copied && <p className="small" role="status">{t('copied')}</p>}
  </Dialog>;
}

function Scoreboard({ view, t, language }: { view: RoomView; t: Translate; language: Language }) {
  const final = view.status === 'finished';
  const entries = final ? view.players : [...view.players].sort((a, b) => b.tokens - a.tokens);
  return <section className="scoreboard" aria-labelledby="scoreboard-title">
    <h2 id="scoreboard-title">{t(view.status === 'lobby' ? 'playersLabel' : 'standings')}</h2>
    <table>
      <thead><tr><th scope="col">{t('tablePlayer')}</th><th scope="col">{t('token')}</th>{final && <th scope="col">{t('timeLeft')}</th>}</tr></thead>
      <tbody>{entries.map((player, index) => <tr key={player.id}>
        <th scope="row"><span className="seat-mark" aria-hidden="true" style={{ '--seat': index % 4 } as CSSProperties} />
          <span className="player-name">{player.name}{player.id === view.mine?.id && <small>{t('you')}</small>}{player.kind !== 'human' && <small>{t(player.kind)}</small>}</span>
        </th><td>{new Intl.NumberFormat(language).format(player.tokens)}</td>{final && <td>{timeDisplay(player.bank ?? 0, language, true)}</td>}
      </tr>)}</tbody>
    </table>
    {view.status === 'lobby' && <p className="small">{new Intl.NumberFormat(language).format(view.players.length)} / {MAX_PLAYERS}</p>}
  </section>;
}

function Auction({ t, language, view, offset, send, connected }: {
  t: Translate; language: Language; view: RoomView; offset: MutableRefObject<number>; send: (input: Input) => boolean; connected: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const [pressed, setPressed] = useState(false);
  const physical = useRef<number | null>(null);
  const round = view.round;
  const roundNumber = round?.number;
  const mine = view.mine;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 80);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { physical.current = null; setPressed(false); }, [roundNumber]);
  function end() {
    if (physical.current === null) return;
    const number = physical.current;
    physical.current = null;
    setPressed(false);
    send({ type: 'release', round: number });
  }
  useEffect(() => {
    const interrupt = () => {
      if (physical.current !== null && document.visibilityState === 'hidden') {
        send({ type: 'release', round: physical.current });
        physical.current = null;
        setPressed(false);
      }
    };
    document.addEventListener('visibilitychange', interrupt);
    return () => document.removeEventListener('visibilitychange', interrupt);
  }, [send]);
  if (!round) return null;
  const serverTime = now + offset.current;
  const entryRemaining = Math.min(view.rules.entryMs, Math.max(0, round.entryEndsAt - serverTime));
  const active = mine?.bid === 'held' || pressed;
  const spent = round.phase === 'bidding' && active ? Math.min(mine?.bank ?? 0, Math.max(0, serverTime - round.entryEndsAt)) : mine?.spent ?? 0;
  const currentBank = Math.max(0, (mine?.bank ?? 0) - (mine?.bid === 'held' ? spent : 0));
  const canPress = connected && mine && mine.bank > 0 && mine.bid === 'idle' && entryRemaining > 0 && round.phase === 'entry';
  const canStop = active && round.phase !== 'result';
  const winner = view.players.find(({ id }) => id === round.result?.winner);
  const label = active ? (pressed ? (round.phase === 'entry' ? 'hold' : 'release') : 'resumeBid') : 'bidNow';

  function begin() {
    if (canPress && physical.current === null && roundNumber && send({ type: 'press', round: roundNumber })) {
      physical.current = roundNumber;
      setPressed(true);
    }
  }

  return <div className="auction">
    <p className="eyebrow"><span aria-hidden="true" />{t('round', { round: round.number, total: view.rules.rounds })}</p>
    <div className="round-track" aria-hidden="true" style={{ '--count': view.rules.rounds } as CSSProperties}>
      {Array.from({ length: view.rules.rounds }, (_, index) => <i key={index} className={index < round.number - 1 ? 'past' : index === round.number - 1 ? 'current' : ''} />)}
    </div>
    <h1>{t(round.phase)}</h1>
    {round.phase === 'result' ? <div className="round-summary" role="status">
      <strong>{winner ? t('winner', { name: winner.name }) : t('noWinner')}</strong>
      {mine && <p>{mine.bid === 'done' ? `${t('spent')} ${timeDisplay(mine.spent, language, true)}` : t('skipped')}</p>}
      {round.resultEndsAt && <p className="small">{t('nextRound', { time: timeDisplay(round.resultEndsAt - serverTime, language) })}</p>}
    </div> : <>
      {round.phase === 'entry' && <output className="entry-count" aria-label={t('entry')}>{timeDisplay(entryRemaining, language)}</output>}
      {mine ? <>
        <button className={`bid-button${active ? ' holding' : ''}`} type="button" aria-label={t(label)} aria-disabled={!canPress && !canStop}
          style={{ '--remaining': `${currentBank / view.rules.bankMs * 360}deg` } as CSSProperties}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            if (canStop && !pressed && roundNumber) { send({ type: 'release', round: roundNumber }); return; }
            if (canPress) { event.currentTarget.setPointerCapture(event.pointerId); begin(); }
          }}
          onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            if (event.repeat) return;
            if (canStop && !pressed && roundNumber) send({ type: 'release', round: roundNumber });
            else begin();
          }}
          onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); end(); } }}
          onBlur={end}
          onClick={(event) => { if (event.detail === 0) { if (physical.current !== null) end(); else if (canStop && roundNumber) send({ type: 'release', round: roundNumber }); else begin(); } }}>
          <span className="bid-bank-label">{t('privateBank')}</span><strong>{timeDisplay(currentBank, language, true)}</strong>
          <span className="bid-action">{t(!canPress && !canStop ? mine.bank === 0 ? 'noTime' : 'waitingResult' : label)}</span>
        </button>
        <p className="bid-help">{t(round.phase === 'entry' ? active ? 'freeExit' : 'stay' : 'bidDetails')}</p>
      </> : <div className="watch-view"><span aria-hidden="true">◷</span><p>{t('waitingResult')}</p></div>}
    </>}
  </div>;
}
