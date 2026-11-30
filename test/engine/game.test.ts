import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_LIMIT, nextDeadline, rules, standings, type Action, type Game, type Rules } from '../../src/shared/game';
import { project } from '../../src/shared/projection';

const host = { role: 'player', seat: 's1' } as const;
const guest = { role: 'player', seat: 's2' } as const;
const spectator = { role: 'spectator', seat: 'spec' } as const;
const tv = { role: 'tv', seat: 'tv' } as const;
const missing = { role: 'player', seat: 'missing' } as const;
const setup = (rounds = 2, bankMs = 2000, entryMs = 500, resultMs = 100) => ({ rounds, bankMs, entryMs, resultMs, revealMs: 100 });
const reduce = (game: Game, action: Action) => applyAction(game, action).game;

function join(index: number, kind: 'human' | 'bot' | 'agent' = 'human'): Action {
  return { type: 'join', id: `s${index}`, name: `Player ${index}`, kind, at: 0 };
}

function lobby(count = 2, config: Rules = setup()) {
  return Array.from({ length: count }, (_, index) => join(index + 1)).reduce(reduce, createGame(0, 's1', 'en', false, config));
}

function bid(game: Game, seat: string, type: 'press' | 'release', at: number, round = 1) {
  return applyAction(game, { type, id: seat, at, round });
}

describe('concealed auction', () => {
  it('uses the documented production time, entry and round limits', () => {
    expect(rules).toMatchObject({ bankMs: 600000, entryMs: 5000, rounds: 19 });
    expect(nextDeadline(lobby())).toBeNull();
  });

  it('captures every round’s spending when one delayed tick settles several rounds', () => {
    const configured = [join(1, 'bot'), join(2, 'bot'), { type: 'start', at: 0 } as const]
      .reduce(reduce, createGame(1, 's1', 'en', false, { ...setup(4), readyTogether: true }));
    const spending = new Map<number, Map<string, number>>();
    const { game } = applyAction(configured, { type: 'tick', at: GAME_LIMIT }, ({ number, bids }) => {
      spending.set(number, new Map(bids.map(({ id, spent }) => [id, spent])));
    });
    expect(game.status).toBe('finished');
    expect([...spending.keys()]).toEqual([1, 2, 3, 4]);
    for (const player of game.players) {
      const spent = [...spending.values()].reduce((total, bids) => total + (bids.get(player.id) ?? 0), 0);
      expect(spent).toBe(configured.rules.bankMs - player.bank);
    }
  });

  it('rejects room bounds, early starting and closed agent seats', () => {
    expect(applyAction(lobby(1), { type: 'start', at: 0 }).error).toBe('need_players');
    expect(applyAction(lobby(16), join(17)).error).toBe('room_full');
    expect(applyAction(lobby(), join(3, 'agent')).error).toBe('agents_disabled');
    const configured = reduce(lobby(), { type: 'setup', language: 'ko', agentsAllowed: true, at: 0 });
    expect(configured.language).toBe('ko');
    expect(applyAction(configured, join(3, 'agent')).error).toBeUndefined();
  });

  it('replays lobby settings and waits for every funded human to hold before starting each countdown', () => {
    const initial = createGame(1, 's1', 'en', false, { ...setup(), readyTogether: true });
    const configured = [join(1), join(2), { type: 'setup', rounds: 2, bankMs: 1000, at: 0 } as const, join(3, 'bot')].reduce(reduce, initial);
    expect(initial.rules.bankMs).toBe(2000);
    expect(configured.rules.rounds).toBe(2);
    expect(configured.players.map(({ bank }) => bank)).toEqual([1000, 1000, 1000]);
    const started = reduce(configured, { type: 'start', at: 0 });
    expect(applyAction(started, { type: 'setup', rounds: 3, at: 1 }).error).toBe('game_started');
    expect(started.round).toMatchObject({ phase: 'ready', entryEndsAt: null });
    const held = bid(started, 's1', 'press', 100).game;
    const letGo = bid(held, 's1', 'release', 200).game;
    const waiting = bid(letGo, 's2', 'press', 300).game;
    expect(nextDeadline(waiting)).toBe(GAME_LIMIT);
    expect(reduce(waiting, { type: 'tick', at: 5000 })).toBe(waiting);
    const countdown = bid(waiting, 's1', 'press', 5100).game;
    expect(countdown.round).toMatchObject({ phase: 'entry', entryEndsAt: 5600 });
    const passed = bid(countdown, 's1', 'release', 5200).game;
    expect(bid(passed, 's1', 'press', 5300).error).toBe('bid_closed');
    const next = reduce(passed, { type: 'tick', at: 6800 });
    expect(next.players.map(({ bank }) => bank)).toEqual([1000, 0, 1000]);
    expect(next.round).toMatchObject({ number: 2, phase: 'ready', entryEndsAt: null });
    expect(bid(next, 's2', 'press', 6850, 2).error).toBe('no_time');
    expect(bid(next, 's1', 'press', 6900, 2).game.round).toMatchObject({ phase: 'entry', entryEndsAt: 7400 });
    expect(reduce(waiting, { type: 'tick', at: GAME_LIMIT }).status).toBe('finished');
  });

  it('opts out before entry ends and spends exactly server-measured time once committed', () => {
    let game = reduce(lobby(), { type: 'start', at: 0 });
    expect(applyAction(game, join(3)).error).toBe('game_started');
    expect(bid(game, 's1', 'release', 1).error).toBe('bid_closed');
    expect(bid(game, 's3', 'press', 1).error).toBe('bid_closed');
    expect(bid(game, 's1', 'press', 1, 2).error).toBe('stale_round');
    game = bid(game, 's1', 'press', 1).game;
    expect(bid(game, 's1', 'press', 2).error).toBe('bid_closed');
    game = bid(game, 's1', 'release', 499).game;
    game = bid(game, 's2', 'press', 4).game;
    expect(project(game, host).mine).toEqual({ id: 's1', bid: 'out', hasTime: true });
    expect(project(game, guest).mine).toEqual({ id: 's2', bid: 'held', hasTime: true });
    expect(game.players.map(({ bank }) => bank)).toEqual([2000, 2000]);
    game = reduce(game, { type: 'tick', at: 500 });
    expect(bid(game, 's1', 'press', 501).error).toBe('bid_closed');
    game = bid(game, 's2', 'release', 1000).game;
    expect(project(game, guest).mine).toEqual({ id: 's2', bid: 'done', hasTime: true });
    expect(game.players[1]?.bank).toBe(1500);
    expect(game.round?.bids.find(({ id }) => id === 's2')?.spent).toBe(500);
    expect(project(game, spectator).players.map(({ bank }) => bank)).toEqual([2000, 2000]);
    expect(project(game, guest).players[1]).not.toHaveProperty('bank');
    expect(project(game, tv).round).not.toHaveProperty('revealAt');
    expect(game.history).toEqual([]);
    game = reduce(game, { type: 'tick', at: 1100 });
    expect(game.history).toEqual([{ round: 1, winner: 's2' }]);
    expect(project(game, spectator).players.map(({ bank }) => bank)).toEqual([2000, 1500]);
    expect(project(game, tv).players[1]).not.toHaveProperty('bank');
    expect(project(game, tv).round?.result).toEqual({ round: 1, winner: 's2' });
    game = reduce(game, { type: 'tick', at: 1200 });
    expect(game.round?.number).toBe(2);
    expect(project(game, spectator).players.map(({ bank }) => bank)).toEqual([2000, 1500]);
  });

  it('applies exact exhaustion and finishes a round with no bidders', () => {
    let game = reduce(lobby(), { type: 'start', at: 0 });
    game = bid(game, 's1', 'press', 3).game;
    game = reduce(game, { type: 'tick', at: 499 });
    expect(game.round?.phase).toBe('entry');
    game = reduce(game, { type: 'tick', at: 2700 });
    expect(game.players[0]?.bank).toBe(0);
    expect(bid(game, 's1', 'press', 2700, 2).error).toBe('no_time');
    game = reduce(game, { type: 'tick', at: 3200 });
    expect(game.status).toBe('finished');
    expect(game.history).toEqual([{ round: 1, winner: 's1' }, { round: 2, winner: null }]);
    expect(project(game, tv).outcome).toEqual({ piece: 's1', eliminated: 's2' });
  });

  it('ranks players by token count and breaks unequal bids and scores by remaining time', () => {
    const game = lobby(4);
    Object.assign(game.players[0]!, { tokens: 1, bank: 900 });
    Object.assign(game.players[1]!, { tokens: 2, bank: 50 });
    Object.assign(game.players[2]!, { tokens: 1, bank: 800 });
    Object.assign(game.players[3]!, { tokens: 1, bank: 800 });
    const order = standings(game).map(({ id }) => id);
    expect(order.slice(0, 2)).toEqual(['s2', 's1']);
    expect(order.toSorted()).toEqual(['s1', 's2', 's3', 's4']);
    expect(project({ ...game, status: 'finished' }, tv).outcome).toEqual({ piece: 's2', eliminated: null });
    const bidding = reduce(lobby(3, setup(1)), { type: 'start', at: 0 });
    bidding.players[0]!.bank = 1000;
    const both = bid(bid(bidding, 's1', 'press', 1).game, 's2', 'press', 2).game;
    const entered = reduce(both, { type: 'tick', at: 500 });
    const waiting = bid(bid(entered, 's1', 'release', 700).game, 's2', 'release', 700).game;
    const settled = reduce(waiting, { type: 'tick', at: 800 });
    expect(settled.history[0]?.winner).toBe('s2');
  });

  it('keeps equal bids and equal remaining time tied without awarding a token or deciding a final position', () => {
    const started = reduce(lobby(2, setup(1)), { type: 'start', at: 0 });
    const both = bid(bid(started, 's1', 'press', 1).game, 's2', 'press', 2).game;
    const entered = reduce(both, { type: 'tick', at: 500 });
    const released = bid(bid(entered, 's1', 'release', 700).game, 's2', 'release', 700).game;
    const settled = reduce(released, { type: 'tick', at: 800 });
    expect(settled.players.map(({ bank, tokens }) => ({ bank, tokens }))).toEqual([
      { bank: 1800, tokens: 0 }, { bank: 1800, tokens: 0 },
    ]);
    expect(project(settled, tv)).toMatchObject({
      status: 'finished',
      history: [{ round: 1, winner: null, tied: true }],
      outcome: { piece: null, eliminated: null },
    });
    const tiedLeaders = lobby(3);
    tiedLeaders.players[0]!.tokens = tiedLeaders.players[1]!.tokens = 1;
    expect(project({ ...tiedLeaders, status: 'finished' }, tv).outcome).toEqual({ piece: null, eliminated: 's3' });
  });

  it('honors the four-hour limit during every phase', () => {
    const entry = reduce(lobby(2, setup(19, 600_000, GAME_LIMIT + 1)), { type: 'start', at: 0 });
    expect(reduce(entry, { type: 'tick', at: GAME_LIMIT }).status).toBe('finished');
    const result = reduce(lobby(2, setup(19, 600_000, 5, GAME_LIMIT)), { type: 'start', at: 0 });
    expect(reduce(result, { type: 'tick', at: GAME_LIMIT }).status).toBe('finished');
    let bidding = reduce(lobby(2, setup(19, GAME_LIMIT, 5)), { type: 'start', at: 0 });
    bidding = bid(bidding, 's1', 'press', 1).game;
    expect(reduce(bidding, { type: 'tick', at: GAME_LIMIT }).players[0]?.bank).toBe(5);
  });

  it('replays three legacy seeded 16-seat games byte-for-byte below the engine settlement target', () => {
    const started = performance.now();
    const { readyTogether: _readyTogether, ...legacyRules } = rules;
    const hashes = [7, 930, 48483].map((seed) => {
      const initial = createGame(seed, 's1', 'hu', false, legacyRules);
      const log: Action[] = Array.from({ length: 16 }, (_, index) => join(index + 1, 'bot'));
      log.push({ type: 'start', at: 1 });
      let game = log.reduce(reduce, initial);
      for (let deadline = nextDeadline(game); deadline !== null; deadline = nextDeadline(game)) {
        const tick = { type: 'tick', at: deadline } as const;
        log.push(tick);
        const before = performance.now();
        game = reduce(game, tick);
        expect(performance.now() - before).toBeLessThan(100);
      }
      expect(game.status).toBe('finished');
      expect(game.history).toHaveLength(19);
      expect(game.history.some(({ winner }) => winner !== null)).toBe(true);
      const replay = JSON.stringify(log.reduce(reduce, initial));
      expect(replay).toBe(JSON.stringify(game));
      expect(Buffer.byteLength(replay + JSON.stringify(log))).toBeLessThan(1_000_000);
      return createHash('sha256').update(replay).digest('hex');
    });
    expect(hashes).toMatchInlineSnapshot(`
      [
        "242777fc97fc6e9a50a3b0acbc421423e5dfd794b03299f77730f4528f829e7c",
        "7f7c2a8af8b3b158b7ad20a870088998c88b2ed9138aa9b33c323a9662010be3",
        "fd46a74f9200b63887900a221f39df16d560aee664195fb4adb6afe5d06ec430",
      ]
    `);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('viewer projections', () => {
  it('never changes an opponent or public view on a private action', () => {
    const lobbyState = lobby();
    expect(project(lobbyState, host)).toMatchObject({ host: true, round: null, outcome: null });
    expect(project(lobbyState, missing).mine).toBeNull();
    const started = reduce(lobbyState, { type: 'start', at: 0 });
    const pressed = bid(started, 's1', 'press', 1).game;
    const released = bid(pressed, 's1', 'release', 2).game;
    for (const watcher of [spectator, guest, tv, missing]) {
      expect(project(pressed, watcher)).toEqual(project(started, watcher));
      expect(project(released, watcher)).toEqual(project(started, watcher));
    }
    const view = project(pressed, host);
    expect(view.mine).toEqual({ id: 's1', bid: 'held', hasTime: true });
    const exhausted = { ...started, players: started.players.map((player) => player.id === 's1' ? { ...player, bank: 0 } : player) };
    expect(project(exhausted, host).mine?.hasTime).toBe(false);
    expect(view.round).not.toHaveProperty('bids');
    expect(view.players.every((player) => !('bank' in player))).toBe(true);
    expect(project({ ...started, status: 'finished' }, tv).players.every((player) => 'bank' in player)).toBe(true);
    expect(project({ ...lobby(0), status: 'finished' }, tv).outcome).toEqual({ piece: null, eliminated: null });
  });
});
