import { DurableObject } from 'cloudflare:workers';
import type { z } from 'zod';
import { applyAction, createGame, GAME_LIMIT, LOBBY_LIMIT, nextDeadline, rules, type Action, type Game } from '../shared/game';
import { project, type RoomView, type Viewer } from '../shared/projection';
import { clientMessage, type createInput, type ErrorCode, type Intent, type joinInput, type RoundSpending, type ServerMessage } from '../shared/protocol';
import type { Env } from './env';
import { fingerprint, makeToken } from './identity';

const RESULTS_LIFETIME = 24 * 60 * 60 * 1000;
const PAIRING_LIFETIME = 10 * 60 * 1000;
const TV_LIMIT = 4;

interface Credential extends Viewer {
  hash: string;
  principal: string | null;
  lastSeq: number;
  lastPairing?: string;
}

interface RoomRecord {
  code: string;
  owner: string;
  game: Game;
  initial: Pick<Game, 'seed' | 'host' | 'language' | 'agentsAllowed' | 'rules'>;
  credentials: Credential[];
  expires: number;
  pairing: { code: string; expires: number } | null;
  hostName?: string;
  lastPlayerNumber: number;
  roundSpending?: RoundSpending[];
}

interface Attachment {
  seat?: string;
  version?: string;
  messages: number[];
}

type Reply<T> = { ok: true; data: T } | { ok: false; code: ErrorCode };

function reject(code: ErrorCode): Reply<never> {
  return { ok: false, code };
}

export class Room extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private changes = new Set<() => void>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  }

  private load(): RoomRecord | null {
    const row = this.sql.exec<{ data: string }>('SELECT data FROM snapshot WHERE id = 1').toArray()[0];
    if (!row) return null;
    const record = JSON.parse(row.data) as RoomRecord;
    record.lastPlayerNumber ??= Math.max(Number(record.game.host.slice(1)) || 0,
      ...record.game.players.map(({ id }) => Number(id.slice(1)) || 0));
    return record;
  }

  private persist(record: RoomRecord, action?: Action) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT OR REPLACE INTO snapshot VALUES (1, ?)', JSON.stringify(record));
      if (action) this.sql.exec('INSERT INTO events (data) VALUES (?)', JSON.stringify(action));
    });
    this.ctx.waitUntil(this.ctx.storage.setAlarm(Math.min(record.expires, nextDeadline(record.game) ?? record.expires)));
  }

  private log(room: RoomRecord, event: string, error?: ErrorCode) {
    console.log(JSON.stringify({ event, code: room.code, round: room.game.round?.number ?? 0, ...(error ? { error } : {}) }));
  }

  private nextPlayerId(record: RoomRecord) {
    record.lastPlayerNumber++;
    return `s${record.lastPlayerNumber}`;
  }

  async initialize(code: string, owner: string, data: z.infer<typeof createInput>, principal: string | null): Promise<Reply<{ code: string; token: string }>> {
    const secret = makeToken();
    const hash = await fingerprint(secret);
    if (this.load()) return reject('conflict');
    const id = 's1';
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
    const at = Date.now();
    const timing = this.env.LOCAL_DEV === '1' && this.env.TEST_TIMING === '1'
      ? { ...rules, bankMs: 5_000, entryMs: 1_200, resultMs: 250, revealMs: 100 }
      : rules;
    const game = createGame(seed, id, data.language, data.agentsAllowed, timing);
    const action: Action = { type: 'join', id, name: data.name, kind: principal ? 'agent' : 'human', at };
    const record: RoomRecord = {
      code, owner, game: applyAction(game, action).game,
      initial: { seed, host: id, language: game.language, agentsAllowed: game.agentsAllowed, rules: game.rules },
      credentials: [{ hash, role: 'player', seat: id, principal, lastSeq: 0 }],
      expires: at + LOBBY_LIMIT, pairing: null, lastPlayerNumber: 1,
    };
    this.persist(record, action);
    this.log(record, 'create');
    return { ok: true, data: { code, token: secret } };
  }

  async join(data: z.infer<typeof joinInput>, principal: string | null): Promise<Reply<{ code: string; token: string }>> {
    const secret = makeToken();
    const hash = await fingerprint(secret);
    const record = this.load();
    const at = Date.now();
    if (!record || at >= record.expires) return reject('not_found');
    if (data.role === 'tv' && (!record.pairing || record.pairing.code !== data.pairing || at >= record.pairing.expires)) return reject('pair_invalid');
    const viewerCount = record.credentials.filter((credential) => credential.role === data.role && credential.seat !== record.game.host).length;
    if ((data.role === 'tv' && viewerCount >= TV_LIMIT) || (data.role === 'spectator' && viewerCount >= 8)) return reject('viewer_full');
    const id = data.role === 'player' ? this.nextPlayerId(record) : `${data.role}${viewerCount + 1}`;
    const action: Action | undefined = data.role === 'player'
      ? { type: 'join', id, name: data.name, kind: principal ? 'agent' : 'human', at }
      : undefined;
    if (action) {
      const result = applyAction(record.game, action);
      if (result.error) return reject(result.error);
      record.game = result.game;
    }
    this.addCredential(record, { hash, seat: id, role: data.role, principal, lastSeq: 0 }, action);
    return { ok: true, data: { code: record.code, token: secret } };
  }

  async checkTvHost(secret: string): Promise<Reply<null>> {
    const hash = await fingerprint(secret);
    const record = this.load();
    if (!record || Date.now() >= record.expires) return reject('not_found');
    if (!record.credentials.some((actor) => actor.hash === hash && actor.seat === record.game.host && actor.principal === null)) return reject('forbidden');
    return { ok: true, data: null };
  }

  joinApprovedTv(hash: string): Reply<null> {
    const record = this.load();
    if (!record || Date.now() >= record.expires) return reject('not_found');
    const tvs = record.credentials.filter(({ role }) => role === 'tv');
    if (tvs.some((tv) => tv.hash === hash)) return { ok: true, data: null };
    if (tvs.length >= TV_LIMIT) return reject('viewer_full');
    this.addCredential(record, { hash, seat: `tv${tvs.length + 1}`, role: 'tv', principal: null, lastSeq: 0 });
    return { ok: true, data: null };
  }

  private addCredential(record: RoomRecord, credential: Credential, action?: Action) {
    record.credentials.push(credential);
    this.persist(record, action);
    this.log(record, 'join');
    this.publish(record);
  }

  fetch(request: Request) {
    const record = this.load();
    if (!record || Date.now() >= record.expires) return new Response(null, { status: 404 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
    if (this.ctx.getWebSockets().length >= 40) return new Response(null, { status: 429 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ messages: [] } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private send(socket: WebSocket, message: ServerMessage) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  private sendView(socket: WebSocket, attachment: Attachment, record: RoomRecord, credential: Credential) {
    const view = project(record.game, credential);
    if (view.version === attachment.version) return;
    attachment.version = view.version;
    socket.serializeAttachment(attachment);
    this.send(socket, { type: 'view', view, serverNow: Date.now(), lastSeq: credential.lastSeq });
  }

  private publish(record: RoomRecord) {
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = socket.deserializeAttachment() as Attachment;
      const credential = record.credentials.find(({ seat }) => seat === attachment.seat);
      if (credential) this.sendView(socket, attachment, record, credential);
    }
    for (const notify of this.changes) notify();
  }

  private tick(record: RoomRecord, at: number) {
    const action: Action = { type: 'tick', at };
    const result = applyAction(record.game, action);
    if (result.game !== record.game) this.saveGame(record, result.game, action);
  }

  private cancelReadyHold(record: RoomRecord, seat: string, at: number) {
    const round = record.game.round;
    if (round?.phase !== 'ready' || !round.bids.some((bid) => bid.id === seat)) return;
    const action: Action = { type: 'release', id: seat, round: round.number, at };
    const result = applyAction(record.game, action);
    if (result.game !== record.game) this.saveGame(record, result.game, action);
  }

  private saveGame(record: RoomRecord, game: Game, action: Action) {
    const previous = record.game;
    record.game = game;
    if (game.status === 'running' && previous.status === 'lobby') record.expires = (game.endsAt ?? Date.now() + GAME_LIMIT) + RESULTS_LIFETIME;
    if (game.status === 'finished' && previous.status !== 'finished') {
      record.expires = Date.now() + RESULTS_LIFETIME;
      this.ctx.waitUntil(this.env.DIRECTORY.getByName(record.owner).remove(record.code));
    }
    this.persist(record, action);
    if (action.type === 'start') this.log(record, 'start');
    if (action.type === 'join') this.log(record, 'join');
    for (const result of game.history.slice(previous.history.length)) {
      console.log(JSON.stringify({ event: 'settle', code: record.code, round: result.round }));
    }
    this.publish(record);
  }

  private applyIntent(record: RoomRecord, actor: Credential, message: Intent, at: number): Reply<{ pairing?: string }> {
    if (message.seq <= actor.lastSeq) {
      return { ok: true, data: message.seq === actor.lastSeq && actor.lastPairing ? { pairing: actor.lastPairing } : {} };
    }
    const isBid = message.type === 'press' || message.type === 'release';
    if (isBid ? actor.role !== 'player' : actor.seat !== record.game.host) return reject('forbidden');
    this.tick(record, at);
    if (message.type === 'pair_tv') {
      const number = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
      const pairing = (number % 1_000_000).toString().padStart(6, '0');
      record.pairing = { code: pairing, expires: at + PAIRING_LIFETIME };
      actor.lastSeq = message.seq;
      actor.lastPairing = pairing;
      this.persist(record);
      return { ok: true, data: { pairing } };
    }
    let action: Action;
    switch (message.type) {
      case 'add_bot':
        action = { type: 'join', kind: 'bot', id: this.nextPlayerId(record), name: message.name, at };
        break;
      case 'remove_bot':
        action = { type: 'remove_bot', id: message.id, at };
        break;
      case 'host_mode': {
        if (actor.principal !== null) return reject('forbidden');
        const name = record.hostName ?? record.game.players.find(({ id }) => id === actor.seat)?.name ?? message.name;
        action = { type: 'host_mode', mode: message.mode, name, at };
        break;
      }
      case 'press':
      case 'release':
        action = { type: message.type, id: actor.seat, round: message.round, at };
        break;
      case 'setup':
        action = { type: 'setup', language: message.language, agentsAllowed: message.agentsAllowed, rounds: message.rounds, bankMs: message.bankMs, at };
        break;
      case 'start':
        action = { type: 'start', at };
        break;
    }
    const result = applyAction(record.game, action);
    if (result.error) return reject(result.error);
    if (action.type === 'host_mode') {
      actor.role = action.mode;
      record.hostName = action.name;
    }
    actor.lastSeq = message.seq;
    delete actor.lastPairing;
    this.saveGame(record, result.game, action);
    return { ok: true, data: {} };
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    const at = Date.now();
    const attachment = socket.deserializeAttachment() as Attachment;
    attachment.messages = attachment.messages.filter((time) => time > at - 1000);
    if (attachment.messages.length >= 20) {
      this.send(socket, { type: 'error', code: 'rate_limit' });
      return;
    }
    attachment.messages.push(at);
    socket.serializeAttachment(attachment);
    let value: unknown;
    try {
      if (typeof raw === 'string' && raw.length <= 1024) value = JSON.parse(raw);
    } catch {
      value = undefined;
    }
    const parsed = clientMessage.safeParse(value);
    if (!parsed.success) {
      this.send(socket, { type: 'error', code: 'bad_input' });
      return;
    }
    const message = parsed.data;
    const hash = message.type === 'auth' && !attachment.seat ? await fingerprint(message.token) : null;
    const record = this.load();
    if (!record || at >= record.expires) {
      this.send(socket, { type: 'error', code: 'not_found' });
      socket.close(1008);
      return;
    }
    if (message.type === 'auth') {
      const credential = record.credentials.find((entry) => entry.hash === hash && entry.principal === null);
      if (!credential) {
        this.send(socket, { type: 'error', code: 'forbidden' });
        socket.close(1008);
        return;
      }
      for (const old of this.ctx.getWebSockets()) {
        if (old === socket || (old.deserializeAttachment() as Attachment).seat !== credential.seat) continue;
        old.close(4001);
      }
      attachment.seat = credential.seat;
      socket.serializeAttachment(attachment);
      const connectedAt = Date.now();
      this.tick(record, connectedAt);
      this.cancelReadyHold(record, credential.seat, connectedAt);
      this.sendView(socket, socket.deserializeAttachment() as Attachment, record, credential);
      return;
    }
    const credential = record.credentials.find(({ seat }) => seat === attachment.seat);
    if (!credential) {
      this.send(socket, { type: 'error', code: 'forbidden' });
      return;
    }
    if (message.type === 'ping') {
      this.send(socket, { type: 'pong', sentAt: message.sentAt, serverNow: Date.now() });
      return;
    }
    const result = this.applyIntent(record, credential, message, at);
    if (!result.ok) this.log(record, 'error', result.code);
    this.send(socket, result.ok ? { type: 'ack', seq: message.seq, ...result.data } : { type: 'error', code: result.code, seq: message.seq });
  }

  webSocketClose(socket: WebSocket, code: number) {
    const { seat } = socket.deserializeAttachment() as Attachment;
    if (seat && !this.ctx.getWebSockets().some((other) => other !== socket && other.readyState === WebSocket.OPEN
      && (other.deserializeAttachment() as Attachment).seat === seat)) {
      const record = this.load();
      if (record) this.cancelReadyHold(record, seat, Date.now());
    }
    socket.close(code === 1005 || code === 1006 || code === 1015 ? 1000 : code);
  }

  async alarm() {
    const record = this.load();
    if (!record) return;
    const at = Date.now();
    if (at >= record.expires) {
      for (const socket of this.ctx.getWebSockets()) socket.close(4004);
      await this.env.DIRECTORY.getByName(record.owner).remove(record.code);
      if (this.env.LOCAL_DEV === '1') await this.env.DIRECTORY.getByName('local-health').remove(record.code);
      await this.ctx.storage.deleteAll();
      return;
    }
    this.tick(record, at);
    await this.ctx.storage.setAlarm(Math.min(record.expires, nextDeadline(record.game) ?? record.expires));
  }

  async export(secret: string) {
    const hash = await fingerprint(secret);
    const record = this.load();
    if (!record) return reject('not_found');
    if (!record.credentials.some((actor) => actor.hash === hash && actor.seat === record.game.host && actor.principal === null)) return reject('forbidden');
    if (record.game.status !== 'finished') return reject('export_unavailable');
    const actions = this.sql.exec<{ data: string }>('SELECT data FROM events ORDER BY id').toArray().map(({ data }) => {
      const action = JSON.parse(data) as Action;
      if (action.type === 'join') return { ...action, name: action.id };
      if (action.type === 'host_mode') return { ...action, name: record.game.host };
      return action;
    });
    return { ok: true as const, data: { initial: record.initial, actions } };
  }

  async spending(secret: string): Promise<Reply<RoundSpending[]>> {
    const hash = await fingerprint(secret);
    const record = this.load();
    if (!record || Date.now() >= record.expires) return reject('not_found');
    if (!record.credentials.some((actor) => actor.hash === hash && actor.principal === null)) return reject('forbidden');
    if (record.game.status !== 'finished') return reject('forbidden');
    if (record.roundSpending) return { ok: true, data: record.roundSpending };

    const { seed, host, language, agentsAllowed, rules: initialRules } = record.initial;
    const spending: RoundSpending[] = [];
    let replay = createGame(seed, host, language, agentsAllowed, initialRules);
    for (const { data } of this.sql.exec<{ data: string }>('SELECT data FROM events ORDER BY id')) {
      replay = applyAction(replay, JSON.parse(data) as Action, ({ number, bids }) => {
        const spent = Object.fromEntries(bids.filter((bid) => bid.spent > 0).map((bid) => [bid.id, bid.spent]));
        spending.push({ round: number, spent });
      }).game;
    }

    if (replay.status !== 'finished' || spending.length !== record.game.history.length || spending.some(({ round }, index) => round !== record.game.history[index]?.round)
      || record.game.players.some(({ id, bank }, index) => replay.players[index]?.id !== id || replay.players[index]?.bank !== bank)) {
      return reject('internal');
    }
    record.roundSpending = spending;
    this.persist(record);
    return { ok: true, data: spending };
  }

  async diagnostics() {
    const record = this.load();
    return record ? { code: record.code, status: record.game.status, sockets: this.ctx.getWebSockets().length, alarm: await this.ctx.storage.getAlarm() } : null;
  }

  async agentAction(secret: string, principal: string, intent: Intent): Promise<Reply<{ pairing?: string }>> {
    const hash = await fingerprint(secret);
    const record = this.load();
    if (!record || Date.now() >= record.expires) return reject('not_found');
    const actor = record.credentials.find((entry) => entry.hash === hash && entry.principal === principal);
    if (!actor) return reject('forbidden');
    return this.applyIntent(record, actor, intent, Date.now());
  }

  async agentView(secret: string, principal: string, after?: string): Promise<Reply<{ view: RoomView; serverNow: number; lastSeq: number }>> {
    const hash = await fingerprint(secret);
    const record = this.load();
    if (!record || Date.now() >= record.expires) return reject('not_found');
    const actor = record.credentials.find((entry) => entry.hash === hash && entry.principal === principal);
    if (!actor) return reject('forbidden');
    this.tick(record, Date.now());
    const snapshot = (current: RoomRecord, credential: Credential) => ({ view: project(current.game, credential), serverNow: Date.now(), lastSeq: credential.lastSeq });
    const current = snapshot(record, actor);
    if (current.view.version !== after) return { ok: true, data: current };
    return new Promise((resolve) => {
      const finish = (response: Reply<typeof current>) => {
        clearTimeout(timeout);
        this.changes.delete(notify);
        resolve(response);
      };
      const notify = () => {
        const next = this.load();
        const credential = next?.credentials.find((entry) => entry.hash === hash && entry.principal === principal);
        if (!next || !credential || Date.now() >= next.expires) return finish(reject('not_found'));
        const data = snapshot(next, credential);
        if (data.view.version !== after) finish({ ok: true, data });
      };
      const timeout = setTimeout(() => {
        const latest = this.load();
        const credential = latest?.credentials.find((entry) => entry.hash === hash && entry.principal === principal);
        finish(latest && credential ? { ok: true, data: snapshot(latest, credential) } : reject('not_found'));
      }, 25_000);
      this.changes.add(notify);
    });
  }
}
