import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomView } from '../shared/projection';
import type { ErrorCode, Intent, ServerMessage, Session } from '../shared/protocol';

type WithoutSequence<T> = T extends { seq: number } ? Omit<T, 'seq'> : never;
export type Input = WithoutSequence<Intent>;
export type ConnectionStatus = 'connecting' | 'connected' | 'replaced' | 'expired';

export function useRoom(session: Session, onError: (code: ErrorCode) => void) {
  const [view, setView] = useState<RoomView | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [pairing, setPairing] = useState('');
  const [attempt, setAttempt] = useState(0);
  const offset = useRef(0);
  const socket = useRef<WebSocket | null>(null);
  const authenticated = useRef(false);
  const seq = useRef(0);
  const pending = useRef(new Map<number, Intent>());
  const currentView = useRef<RoomView | null>(null);
  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    let closed = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let failures = 0;
    let calibrated = false;
    const connect = () => {
      const url = new URL(`/api/rooms/${session.code}/socket`, location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(url);
      socket.current = ws;
      const ping = () => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', sentAt: Date.now() }));
      };
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: session.token }));
      ws.onmessage = (event: MessageEvent<string>) => {
        if (closed) return;
        const message = JSON.parse(event.data) as ServerMessage;
        if (message.type === 'pong') {
          offset.current = message.serverNow - (message.sentAt + Date.now()) / 2;
          calibrated = true;
        } else if (message.type === 'view') {
          if (!calibrated) offset.current = message.serverNow - Date.now();
          currentView.current = message.view;
          setView(message.view);
          seq.current = Math.max(seq.current, message.lastSeq);
          if (authenticated.current) return;
          authenticated.current = true;
          setStatus('connected');
          failures = 0;
          ping();
          heartbeat = setInterval(ping, 5_000);
          for (const [number, intent] of pending.current) {
            if (number <= message.lastSeq && intent.type !== 'pair_tv') pending.current.delete(number);
            else if ((intent.type === 'press' || intent.type === 'release') && intent.round !== message.view.round?.number) pending.current.delete(number);
            else ws.send(JSON.stringify(intent));
          }
        } else if (message.type === 'ack') {
          pending.current.delete(message.seq);
          if (message.pairing) setPairing(message.pairing);
        } else {
          if (message.seq !== undefined) pending.current.delete(message.seq);
          if (message.code !== 'stale_round' && !(message.code === 'bid_closed' && message.seq !== undefined)) report.current(message.code);
        }
      };
      ws.onclose = ({ code }) => {
        clearInterval(heartbeat);
        authenticated.current = false;
        if (closed) return;
        if (currentView.current?.round?.phase === 'ready') {
          for (const [number, intent] of pending.current) if (intent.type === 'press') pending.current.delete(number);
        }
        if (code === 4001) return setStatus('replaced');
        if (code === 4004 || code === 1008 || (!currentView.current && failures >= 4)) return setStatus('expired');
        setStatus('connecting');
        timeout = setTimeout(connect, Math.min(250 * 2 ** failures++, 2000));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timeout);
      clearInterval(heartbeat);
      socket.current?.close();
      socket.current = null;
      authenticated.current = false;
    };
  }, [session, attempt]);

  const send = useCallback((input: Input) => {
    const active = socket.current;
    if (!authenticated.current || active?.readyState !== WebSocket.OPEN) {
      if (input.type !== 'release' || currentView.current?.round?.number !== input.round) return false;
    }
    const message: Intent = { ...input, seq: ++seq.current };
    pending.current.set(message.seq, message);
    if (active?.readyState === WebSocket.OPEN && authenticated.current) active.send(JSON.stringify(message));
    return true;
  }, []);

  const retry = () => { setStatus('connecting'); setAttempt((value) => value + 1); };
  return { view, status, send, offset, pairing, retry };
}

export function timeDisplay(ms: number, language: string, precision = false) {
  const seconds = precision ? Math.ceil(Math.max(0, ms) / 100) / 10 : Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  const integer = new Intl.NumberFormat(language, { minimumIntegerDigits: 2, useGrouping: false });
  const fraction = precision ? new Intl.NumberFormat(language, { minimumIntegerDigits: 2, minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }) : integer;
  return `${integer.format(minutes)}:${fraction.format(seconds - minutes * 60)}`;
}
