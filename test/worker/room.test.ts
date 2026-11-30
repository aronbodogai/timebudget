import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Session, ServerMessage } from '../../src/shared/protocol';
import type { Env } from '../../src/worker/env';

const bindings = env as unknown as Env;
const post = (path: string, body: unknown, secret?: string) => SELF.fetch(`http://localhost${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify(body),
});

async function seat(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json() as { data: Session }).data;
}

async function connect(session: Session) {
  const response = await SELF.fetch(`http://localhost/api/rooms/${session.code}/socket`, { headers: { Upgrade: 'websocket' } });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const frames: ServerMessage[] = [];
  socket.addEventListener('message', (event) => { frames.push(JSON.parse(event.data as string) as ServerMessage); });
  socket.accept();
  socket.send(JSON.stringify({ type: 'auth', token: session.token }));
  await expect.poll(() => frames.find(({ type }) => type === 'view')).toBeDefined();
  return { socket, frames, send: (value: unknown) => socket.send(JSON.stringify(value)) };
}

const view = (frames: ServerMessage[]) => frames.filter((frame) => frame.type === 'view').at(-1);

describe('Durable Object transport', () => {
  it('lets only the host change roles and remove bots in the lobby without reusing seat IDs', async () => {
    const host = await seat(await SELF.fetch('http://localhost/api/rooms', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' },
      body: JSON.stringify({ name: 'Host', language: 'en', agentsAllowed: false }),
    }));
    const guest = await seat(await post(`/api/rooms/${host.code}/join`, { name: 'Guest', role: 'player' }));
    const watcher = await seat(await post(`/api/rooms/${host.code}/join`, { name: 'Watcher', role: 'spectator' }));
    const [control, player, publicView] = await Promise.all([connect(host), connect(guest), connect(watcher)]);
    try {
      expect(view(control.frames)?.view).toMatchObject({ role: 'player', host: true, mine: { id: 's1' } });
      expect(view(publicView.frames)?.view).toMatchObject({ role: 'spectator', host: false, mine: null });
      publicView.send({ type: 'host_mode', mode: 'player', name: 'Fake host', seq: 1 });
      await expect.poll(() => publicView.frames.at(-1)).toMatchObject({ type: 'error', code: 'forbidden' });
      control.send({ type: 'host_mode', mode: 'spectator', name: 'Ignored', seq: 1 });
      await expect.poll(() => view(control.frames)?.view).toMatchObject({ role: 'spectator', host: true, mine: null, players: [{ id: 's2', name: 'Guest' }] });
      control.send({ type: 'host_mode', mode: 'player', name: 'Ignored', seq: 2 });
      await expect.poll(() => view(control.frames)?.view).toMatchObject({ role: 'player', host: true, mine: { id: 's1' } });
      expect(view(control.frames)?.view.players).toContainEqual(expect.objectContaining({ id: 's1', name: 'Host' }));
      control.send({ type: 'host_mode', mode: 'spectator', name: 'Ignored', seq: 3 });
      control.send({ type: 'setup', rounds: 1, bankMs: 1000, seq: 4 });
      await expect.poll(() => view(player.frames)?.view.rules).toMatchObject({ rounds: 1, bankMs: 1000 });
      control.send({ type: 'start', seq: 5 });
      await expect.poll(() => control.frames.at(-1)).toMatchObject({ type: 'error', code: 'need_players' });
      control.send({ type: 'add_bot', name: 'Bot', seq: 6 });
      await expect.poll(() => view(control.frames)?.view.players.map(({ id }) => id)).toEqual(['s2', 's3']);
      player.send({ type: 'remove_bot', id: 's3', seq: 1 });
      await expect.poll(() => player.frames.at(-1)).toMatchObject({ type: 'error', code: 'forbidden' });
      control.send({ type: 'remove_bot', id: 's2', seq: 7 });
      await expect.poll(() => control.frames.at(-1)).toMatchObject({ type: 'error', code: 'bad_input' });
      control.send({ type: 'remove_bot', id: 's3', seq: 8 });
      await expect.poll(() => view(control.frames)?.view.players.map(({ id }) => id)).toEqual(['s2']);
      control.send({ type: 'add_bot', name: 'Bot', seq: 9 });
      await expect.poll(() => view(control.frames)?.view.players.map(({ id }) => id)).toEqual(['s2', 's4']);
      control.send({ type: 'start', seq: 10 });
      await expect.poll(() => view(control.frames)?.view.round?.phase).toBe('ready');
      control.send({ type: 'remove_bot', id: 's4', seq: 11 });
      await expect.poll(() => control.frames.at(-1)).toMatchObject({ type: 'error', code: 'game_started' });
      control.send({ type: 'host_mode', mode: 'player', name: 'Ignored', seq: 12 });
      await expect.poll(() => control.frames.at(-1)).toMatchObject({ type: 'error', code: 'game_started' });
      control.send({ type: 'press', round: 1, seq: 13 });
      await expect.poll(() => control.frames.at(-1)).toMatchObject({ type: 'error', code: 'forbidden' });
      player.send({ type: 'press', round: 1, seq: 2 });
      await expect.poll(() => view(control.frames)?.view.round?.phase).toBe('entry');
    } finally { control.socket.close(); player.socket.close(); publicView.socket.close(); }
  });

  it('requires the room host to approve the TV request and redeems it consistently across retries', async () => {
    const host = await seat(await post('/api/rooms', { name: 'Host', language: 'en', agentsAllowed: false }));
    const guest = await seat(await post(`/api/rooms/${host.code}/join`, { name: 'Guest', role: 'player' }));
    const qr = await post('/api/tv-pairings', {});
    expect(qr.status).toBe(200);
    const { data: { id, token } } = await qr.json() as { data: { id: string; token: string } };
    const status = `/api/tv-pairings/${id}`;
    const approve = `/api/rooms/${host.code}/approve-tv`;

    expect(await (await post(status, {}, token)).json()).toMatchObject({ ok: true, data: { room: null } });
    expect((await post(approve, { id }, guest.token)).status).toBe(403);
    expect((await post(approve, { id }, host.token)).status).toBe(200);
    await evictDurableObject(bindings.DIRECTORY.getByName(`tv-request:${id}`));
    expect(await (await post(status, {}, guest.token)).json()).toEqual({ ok: false, code: 'pair_invalid' });
    for (const response of await Promise.all([post(status, {}, token), post(status, {}, token)])) {
      expect(await response.json()).toEqual({ ok: true, data: { room: host.code } });
    }
    const tv = await connect({ code: host.code, token });
    try {
      expect(view(tv.frames)?.view).toMatchObject({ role: 'tv', mine: null, players: [{ name: 'Host' }, { name: 'Guest' }] });
      const room = bindings.ROOMS.getByName(host.code);
      const snapshot = await runInDurableObject(room, (_instance, state) => state.storage.sql.exec<{ data: string }>('SELECT data FROM snapshot').one().data);
      const { credentials } = JSON.parse(snapshot) as { credentials: { role: string }[] };
      expect(credentials.filter(({ role }) => role === 'tv')).toHaveLength(1);
    } finally { tv.socket.close(); }
  });

  it('persists bids and sequence numbers, suppresses private frames, and settles on alarms', async () => {
    const host = await seat(await post('/api/rooms', { name: 'Host', language: 'en', agentsAllowed: false }));
    const guest = await seat(await post(`/api/rooms/${host.code}/join`, { name: 'Guest', role: 'player' }));
    const watcher = await seat(await post(`/api/rooms/${host.code}/join`, { name: 'Watcher', role: 'spectator' }));
    const first = await connect(host);
    const second = await connect(guest);
    const publicView = await connect(watcher);
    try {
      second.send({ type: 'start', seq: 1 });
      await expect.poll(() => second.frames.at(-1)).toMatchObject({ type: 'error', code: 'forbidden' });
      first.send({ type: 'start', seq: 1 });
      await expect.poll(() => view(publicView.frames)?.view.round?.phase).toBe('ready');
      const privateBoundary = [second.frames.length, publicView.frames.length];
      first.send({ type: 'press', seq: 2, round: 1 });
      await expect.poll(() => view(first.frames)?.view.mine?.bid).toBe('held');
      first.send({ type: 'press', seq: 2, round: 1 });
      await expect.poll(() => first.frames.filter((frame) => frame.type === 'ack' && frame.seq === 2).length).toBe(2);
      expect([second.frames.length, publicView.frames.length]).toEqual(privateBoundary);
      const room = bindings.ROOMS.getByName(host.code);
      const snapshot = await runInDurableObject(room, (_instance, state) => state.storage.sql.exec<{ data: string }>('SELECT data FROM snapshot').one().data);
      expect(JSON.parse(snapshot)).toMatchObject({ game: { round: { bids: [{ id: 's1', state: 'held' }] } }, credentials: [{ lastSeq: 2 }, { lastSeq: 0 }, { lastSeq: 0 }] });
      expect(snapshot).not.toContain(host.token);
      first.socket.close();
      await evictDurableObject(room);
      const returned = await connect(host);
      expect(view(returned.frames)).toMatchObject({ lastSeq: 2, view: { mine: { id: 's1', bid: 'idle' } } });
      second.send({ type: 'press', seq: 2, round: 1 });
      returned.send({ type: 'press', seq: 3, round: 1 });
      await expect.poll(() => view(publicView.frames)?.view.round?.phase).toBe('entry');
      returned.send({ type: 'release', seq: 4, round: 1 });
      second.send({ type: 'release', seq: 3, round: 1 });
      await expect.poll(() => view(returned.frames)?.view.mine?.bid).toBe('out');
      expect(await runDurableObjectAlarm(room)).toBe(true);
      await expect.poll(() => view(publicView.frames)?.view.round?.phase, { timeout: 6500 }).toBe('result');
      expect(view(publicView.frames)?.view.round?.result?.winner).toBeNull();
      returned.socket.close();
    } finally {
      first.socket.close(); second.socket.close(); publicView.socket.close();
    }
  }, 12_000);

  it('validates malformed messages and enforces the per-socket message window', async () => {
    const host = await seat(await post('/api/rooms', { name: 'Owner', language: 'ko', agentsAllowed: false }));
    const { send, frames, socket } = await connect(host);
    try {
      for (const input of [null, [], {}, { type: 'press', seq: -1, round: 1 }, { type: 'start', seq: 1, result: 500 }, { type: 'auth', token: '' }]) send(input);
      await expect.poll(() => frames.filter((f) => f.type === 'error' && f.code === 'bad_input').length).toBe(6);
      expect(view(frames)?.view.status).toBe('lobby');
      for (let index = 0; index < 24; index++) send({ type: 'ping', sentAt: index });
      await expect.poll(() => frames.some((frame) => frame.type === 'error' && frame.code === 'rate_limit')).toBe(true);
    } finally { socket.close(); }
  });

  it('refuses missing MCP authentication and invalid browser body and origin', async () => {
    const mcp = await SELF.fetch('http://localhost/mcp', { method: 'POST' });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get('WWW-Authenticate')).toContain('resource_metadata');
    const response = await post('/api/rooms', { name: '  ', language: 'EN', agentsAllowed: 'true' });
    expect(await response.json()).toEqual({ ok: false, code: 'bad_input' });
    expect((await SELF.fetch('http://localhost/api/health', { headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403);
  });

  it('runs five separate full-capacity rooms and enforces viewer and host limits', async () => {
    await Promise.all(Array.from({ length: 5 }, async (_, index) => {
      const code = `LOAD${index + 2}`;
      const owner = `test-owner-${index}`;
      const room = bindings.ROOMS.getByName(code);
      const first = await room.initialize(code, owner, { name: 'Host', language: 'en', agentsAllowed: true }, owner);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const pairing = await room.agentAction(first.data.token, owner, { type: 'pair_tv', seq: 1 });
      if (!pairing.ok) throw Error('Could not obtain pairing code');
      const joined = await Promise.all([
        ...Array.from({ length: 15 }, (_, seat) => room.join({ name: `Player ${seat}`, role: 'player' }, null)),
        ...Array.from({ length: 8 }, () => room.join({ name: 'Watcher', role: 'spectator' }, null)),
        ...Array.from({ length: 4 }, () => room.join({ name: 'TV', role: 'tv', pairing: pairing.data.pairing! }, null)),
      ]);
      expect(joined.every((entry) => entry.ok)).toBe(true);
      expect(await room.join({ name: 'Extra', role: 'player' }, null)).toMatchObject({ ok: false, code: 'room_full' });
      expect(await room.join({ name: 'Extra', role: 'spectator' }, null)).toMatchObject({ ok: false, code: 'viewer_full' });
      expect(await room.agentAction(first.data.token, `${owner}-wrong`, { type: 'start', seq: 2 })).toMatchObject({ ok: false, code: 'forbidden' });
      expect(await room.agentAction(first.data.token, owner, { type: 'start', seq: 2 })).toMatchObject({ ok: true });
      const current = await room.agentView(first.data.token, owner);
      expect(current).toMatchObject({ ok: true, data: { view: { status: 'running' } } });
      if (!current.ok) return;
      const changed = room.agentView(first.data.token, owner, current.data.view.version);
      await room.agentAction(first.data.token, owner, { type: 'press', seq: 3, round: 1 });
      expect(await changed).toMatchObject({ ok: true, data: { view: { mine: { bid: 'held' } } } });
    }));
    const directory = bindings.DIRECTORY.getByName('test-limit');
    for (let index = 0; index < 3; index++) expect(await directory.reserve(`TEST${index}`, Date.now() + 5000, 3)).toBe(true);
    expect(await directory.reserve('TEST4', Date.now() + 5000, 3)).toBe(false);
    for (let index = 0; index < 10; index++) expect(await directory.consume('join')).toBe(true);
    expect(await directory.consume('join')).toBe(false);
  });
});
