import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type MutableRefObject } from 'react';
import { MAX_BANK_MINUTES, MAX_PLAYERS, MAX_ROUNDS, type Language } from '../shared/game';
import type { Translate } from '../shared/i18n';
import type { RoomView } from '../shared/projection';
import type { ErrorCode, Session } from '../shared/protocol';
import { timeDisplay, useRoom, type Input } from './connection';
import { Dialog, RulesDialog } from './rules';
import { SpendingHeatmap } from './spending-heatmap';

type Props = {
  session: Session; t: Translate; language: Language;
  onLeave: () => void; onError: (code: ErrorCode) => void;
};

function hasRead(code: string) {
  try { return sessionStorage.getItem(`timebudget.rules.${code}`) === 'yes'; } catch { return false; }
}

export function RoomScreen({ session, t, language, onLeave, onError }: Props) {
  const { view, status, send, offset, pairing, retry } = useRoom(session, onError);
  const [showRules, setShowRules] = useState(() => !hasRead(session.code));
  const [dialog, setDialog] = useState<'invite' | 'pairing' | null>(null);
  const [notice, setNotice] = useState('');
  const connected = status === 'connected';
  const observingHost = view?.host && view.role === 'spectator';
  const format = view && t('roomFormat', { rounds: view.rules.rounds, time: timeDisplay(view.rules.bankMs, language) });
  const closeRules = () => {
    try { sessionStorage.setItem(`timebudget.rules.${session.code}`, 'yes'); } catch { /* In-memory dismissal still works. */ }
    setShowRules(false);
  };

  function addBot() {
    const names = new Set(view?.players.map(({ name }) => name));
    let number = 1;
    while (names.has(t('botName', { number }))) number++;
    send({ type: 'add_bot', name: t('botName', { number }) });
  }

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
    {view?.status === 'finished'
      ? <AuctionResults t={t} view={view} language={language} session={session} onLeave={onLeave} onDownload={download} />
      : view && <div className="room-grid">
      <section className="room-main">
        {view.status === 'lobby' ? <div className="lobby-content">
          <h1>{t('lobby')}</h1>
          <div className="display-code" aria-label={t('code')}>{session.code}</div>
          <p className="lede">{t(observingHost ? 'hostingObserver' : view.host ? 'invite' : 'waiting')}</p>
          <p className="small">{format}</p>
          {view.role === 'player' && <p className="small">{t('spendingNotice')}</p>}
          {view.role !== 'tv' && <button className="secondary" onClick={() => setDialog('invite')}>{t('invite')}</button>}
          {view.host && <div className="host-controls">
            <div className="host-options">
              <button className="secondary" disabled={!connected || view.players.length >= MAX_PLAYERS} onClick={addBot}>{t('addBot')}</button>
              <button className="secondary" disabled={!connected} onClick={() => { if (send({ type: 'pair_tv' })) setDialog('pairing'); }}>{t('pairing')}</button>
            </div>
            <label className="toggle"><input type="checkbox" checked={!!observingHost} disabled={!connected || (observingHost && view.players.length >= MAX_PLAYERS)}
              onChange={(event) => send({ type: 'host_mode', mode: event.currentTarget.checked ? 'spectator' : 'player', name: t('defaultHostName') })} />{t('hostObserver')}</label>
            <label className="toggle"><input type="checkbox" checked={view.agentsAllowed} disabled={!connected} onChange={(event) => send({ type: 'setup', agentsAllowed: event.target.checked })} />{t('agents')}</label>
            <AuctionSettings view={view} t={t} connected={connected} send={send} />
            {view.players.length < 2 && <p className="small">{t('needSeats')}</p>}
          </div>}
        </div> : <Auction t={t} language={language} view={view} offset={offset} send={send} connected={connected} />}
      </section>
      <Scoreboard view={view} t={t} language={language} connected={connected}
        onRemoveBot={view.host && view.status === 'lobby' ? (id) => { send({ type: 'remove_bot', id }); } : undefined} />
    </div>}
    <span className="sr-only" role="status">{notice}</span>
    {view && view.role === 'player' && showRules && <RulesDialog t={t} language={language} summary={format ?? undefined} gate close={closeRules} />}
    {dialog === 'invite' && <Invite code={session.code} t={t} close={() => setDialog(null)} />}
    {dialog === 'pairing' && <Dialog title={t('pairing')} closeLabel={t('close')} close={() => setDialog(null)}>
      <p>{t('pairingHint')}</p><output className="display-code" aria-live="polite">{pairing || '······'}</output><p className="small">{t('pairingExpired')}</p>
    </Dialog>}
  </main>;
}

function AuctionResults({ t, view, language, session, onLeave, onDownload }: {
  t: Translate; view: RoomView; language: Language; session: Session; onLeave: () => void; onDownload: () => Promise<void>;
}) {
  const winner = view.players.find(({ id }) => id === view.outcome?.piece);
  const eliminated = view.players.find(({ id }) => id === view.outcome?.eliminated);

  return <div className="room-grid results-grid">
    <section className="room-main results-summary" aria-labelledby="results-title">
      <h1 id="results-title">{t('complete')}</h1>
      <dl className="outcomes">
        <div><dt>{t('auctionWinner')}</dt><dd>{winner?.name ?? t('tie')}</dd></div>
        <div><dt>{t(eliminated ? 'eliminated' : 'noElimination')}</dt><dd>{eliminated?.name ?? t('tie')}</dd></div>
      </dl>
      <div className="host-options">
        {view.host && <button className="secondary" onClick={() => void onDownload()}>{t('replay')}</button>}
        <button className="primary" onClick={onLeave}>{t('home')}</button>
      </div>
    </section>
    <SpendingHeatmap session={session} view={view} t={t} language={language} />
    <Scoreboard view={view} t={t} language={language} />
    <RoundHistory view={view} t={t} language={language} />
  </div>;
}

function RoundHistory({ view, t, language }: { view: RoomView; t: Translate; language: Language }) {
  const number = new Intl.NumberFormat(language);
  const change = new Intl.NumberFormat(language, { signDisplay: 'exceptZero' });
  return <section className="round-history" aria-labelledby="round-history-title">
    <h2 id="round-history-title">{t('roundHistory')}</h2>
    <table>
      <thead><tr><th scope="col">{t('roundNumber')}</th><th scope="col">{t('result')}</th><th scope="col">{t('token')}</th></tr></thead>
      <tbody>{view.history.map((result) => {
        const winner = view.players.find(({ id }) => id === result.winner);
        return <tr key={result.round}>
          <th scope="row">{number.format(result.round)}</th>
          <td>{winner ? <strong>{winner.name}</strong> : t(result.tied ? 'tie' : 'noWinner')}</td>
          <td className={winner ? 'token-awarded' : undefined}>{change.format(winner ? 1 : 0)}</td>
        </tr>;
      })}</tbody>
    </table>
  </section>;
}

function AuctionSettings({ view, t, connected, send }: {
  view: RoomView; t: Translate; connected: boolean; send: (input: Input) => boolean;
}) {
  const [error, setError] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const rounds = Number(fields.get('rounds'));
    const bankMs = (Number(fields.get('minutes')) * 60 + Number(fields.get('seconds'))) * 1000;
    if (bankMs < 1000 || bankMs > MAX_BANK_MINUTES * 60_000) { setError(true); return; }
    if (rounds !== view.rules.rounds || bankMs !== view.rules.bankMs) {
      if (!send({ type: 'setup', rounds, bankMs })) return;
    }
    if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'start') send({ type: 'start' });
  }

  return <form className="auction-settings" onSubmit={submit} onChange={() => setError(false)}>
    <div className="auction-settings-fields">
      <label>{t('roundsLabel')}<input name="rounds" type="number" inputMode="numeric" min={1} max={MAX_ROUNDS} defaultValue={view.rules.rounds} disabled={!connected} required /></label>
      <fieldset disabled={!connected}>
        <legend>{t('bankLabel')}</legend>
        <label>{t('minutes')}<input name="minutes" type="number" inputMode="numeric" min={0} max={MAX_BANK_MINUTES} defaultValue={Math.floor(view.rules.bankMs / 60_000)} required /></label>
        <label>{t('seconds')}<input name="seconds" type="number" inputMode="numeric" min={0} max={59} defaultValue={Math.floor(view.rules.bankMs / 1000) % 60} required /></label>
      </fieldset>
    </div>
    {error && <p className="small" role="alert">{t('bankLimits', { max: MAX_BANK_MINUTES })}</p>}
    <div className="host-options">
      <button type="submit" className="secondary" disabled={!connected}>{t('saveSettings')}</button>
      <button type="submit" value="start" className="primary" disabled={!connected || view.players.length < 2}>{t('start')}</button>
    </div>
  </form>;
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

function Scoreboard({ view, t, language, connected = true, onRemoveBot }: {
  view: RoomView; t: Translate; language: Language; connected?: boolean; onRemoveBot?: ((id: string) => void) | undefined;
}) {
  const final = view.status === 'finished';
  const showBank = final || view.role === 'spectator';
  const entries = final ? view.players : [...view.players].sort((a, b) => b.tokens - a.tokens);
  const botActions = onRemoveBot && entries.some(({ kind }) => kind === 'bot');
  const number = new Intl.NumberFormat(language);
  let position = 0;
  return <section className={`scoreboard${final ? ' final-standings' : ''}`} aria-labelledby="scoreboard-title">
    <h2 id="scoreboard-title">{t(view.status === 'lobby' ? 'playersLabel' : 'standings')}</h2>
    <table>
      <thead><tr>{final && <th scope="col" className="position">{t('position')}</th>}<th scope="col">{t('tablePlayer')}</th><th scope="col">{t('token')}</th>{showBank && <th scope="col">{t('timeLeft')}</th>}
        {botActions && <th scope="col"><span className="sr-only">{t('botActions')}</span></th>}</tr></thead>
      <tbody>{entries.map((player, index) => {
        const previous = entries[index - 1];
        if (final && (player.tokens !== previous?.tokens || player.bank !== previous?.bank)) position = index + 1;
        return <tr key={player.id}>
          {final && <td className="position">{number.format(position)}</td>}
          <th scope="row">
            {!final && <span className="seat-mark" aria-hidden="true" style={{ '--seat': index % 4 } as CSSProperties} />}
            <span className="player-name">{player.name}{player.id === view.mine?.id && <small>{t('you')}</small>}{player.kind !== 'human' && <small>{t(player.kind)}</small>}</span>
          </th>
          <td>{number.format(player.tokens)}</td>
          {showBank && <td>{player.bank !== undefined && timeDisplay(player.bank, language, true)}</td>}
          {botActions && <td className="bot-action">{player.kind === 'bot' && <button className="text-button" type="button" disabled={!connected}
            aria-label={t('removeNamedBot', { name: player.name })} onClick={() => onRemoveBot(player.id)}>{t('removeBot')}</button>}</td>}
        </tr>;
      })}</tbody>
    </table>
    {view.status === 'lobby' && <p className="small">{number.format(view.players.length)} / {MAX_PLAYERS}</p>}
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
    if (round?.phase !== 'entry' && round?.phase !== 'result') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 80);
    return () => clearInterval(timer);
  }, [round?.phase]);
  useEffect(() => { physical.current = null; setPressed(false); }, [roundNumber]);
  useEffect(() => {
    if (!connected && round?.phase === 'ready') {
      physical.current = null;
      setPressed(false);
    }
  }, [connected, round?.phase]);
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
  const entryRemaining = round.entryEndsAt === null ? 0 : Math.min(view.rules.entryMs, Math.max(0, round.entryEndsAt - serverTime));
  const active = mine?.hasTime && (mine.bid === 'held' || pressed);
  const acceptingHolds = round.phase === 'ready' || (round.phase === 'entry' && entryRemaining > 0);
  const canPress = connected && mine?.hasTime && mine.bid === 'idle' && acceptingHolds;
  const canStop = active && round.phase !== 'result';
  const winner = view.players.find(({ id }) => id === round.result?.winner);
  const label = active ? (pressed ? (round.phase === 'bidding' ? 'release' : 'hold') : 'resumeBid') : 'bidNow';
  const actionLabel = canPress || canStop ? label : mine?.hasTime ? 'waitingResult' : 'noTime';
  const tone = mine?.hasTime ? active ? 'held' : 'available' : 'empty';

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
      <strong>{winner ? t('winner', { name: winner.name }) : t(round.result?.tied ? 'roundTie' : 'noWinner')}</strong>
      {mine && <p>{t(mine.bid === 'done' ? 'bidPlaced' : 'skipped')}</p>}
      {round.resultEndsAt && <p className="small">{t('nextRound', { time: timeDisplay(round.resultEndsAt - serverTime, language) })}</p>}
    </div> : <>
      {round.phase === 'entry' && <output className="entry-count" aria-label={t('entry')}>{timeDisplay(entryRemaining, language)}</output>}
      {mine ? <>
        <button className="bid-button" data-state={tone} type="button" aria-disabled={!canPress && !canStop}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            if (canStop && !pressed && roundNumber) { send({ type: 'release', round: roundNumber }); return; }
            if (canPress) { event.currentTarget.setPointerCapture(event.pointerId); begin(); }
          }}
          onPointerUp={(event) => { if (event.isPrimary) end(); }}
          onPointerCancel={(event) => { if (event.isPrimary) end(); }}
          onLostPointerCapture={end} onContextMenu={(event) => event.preventDefault()}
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
          <span className="bid-action">{t(actionLabel)}</span>
        </button>
        {mine.hasTime && <p className="bid-help">{t(round.phase === 'ready' ? 'waitForHolds' : round.phase === 'entry' ? active ? 'freeExit' : 'stay' : 'bidDetails')}</p>}
      </> : <div className="watch-view"><span aria-hidden="true">◷</span><p>{t(round.phase === 'ready' ? 'waitForHolds' : 'waitingResult')}</p></div>}
    </>}
  </div>;
}
