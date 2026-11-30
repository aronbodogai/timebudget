export const MAX_PLAYERS = 16;
export const MAX_ROUNDS = 24;
export const MAX_BANK_MINUTES = 60;
export const GAME_LIMIT = 4 * 60 * 60 * 1000;
export const LOBBY_LIMIT = 30 * 60 * 1000;
export const languages = ['en', 'hu', 'ko'] as const;
export type Language = (typeof languages)[number];

export interface Rules {
  rounds: number;
  bankMs: number;
  entryMs: number;
  resultMs: number;
  revealMs: number;
  readyTogether?: true | undefined;
}

export const rules: Rules = { rounds: 19, bankMs: 600_000, entryMs: 5_000, resultMs: 4_000, revealMs: 2_500, readyTogether: true };

export interface LobbySettings {
  language?: Language | undefined;
  agentsAllowed?: boolean | undefined;
  rounds?: number | undefined;
  bankMs?: number | undefined;
}

export interface Player {
  id: string;
  name: string;
  kind: 'human' | 'bot' | 'agent';
  bank: number;
  tokens: number;
}

interface Bid {
  id: string;
  state: 'held' | 'out' | 'done';
  spent: number;
  botReleaseAt?: number;
}

export interface Round {
  number: number;
  phase: 'ready' | 'entry' | 'bidding' | 'result';
  entryEndsAt: number | null;
  resultEndsAt?: number;
  revealAt?: number;
  bids: Bid[];
  result?: RoundResult;
}

export interface RoundResult {
  round: number;
  winner: string | null;
  tied?: true;
}

export interface Game {
  seed: number;
  rng: number;
  rules: Rules;
  language: Language;
  agentsAllowed: boolean;
  host: string;
  status: 'lobby' | 'running' | 'finished';
  players: Player[];
  round: Round | null;
  history: RoundResult[];
  endsAt: number | null;
  revision: number;
}

export type Action =
  | { type: 'join'; id: string; name: string; kind: Player['kind']; at: number }
  | { type: 'host_mode'; mode: 'player' | 'spectator'; name: string; at: number }
  | { type: 'remove_bot'; id: string; at: number }
  | ({ type: 'setup'; at: number } & LobbySettings)
  | { type: 'start'; at: number }
  | { type: 'press' | 'release'; id: string; round: number; at: number }
  | { type: 'tick'; at: number };

export type GameError = 'game_started' | 'room_full' | 'need_players' | 'agents_disabled' | 'bid_closed' | 'no_time' | 'stale_round' | 'bad_input';

export function createGame(seed: number, host: string, language: Language, agentsAllowed: boolean, gameRules = rules): Game {
  return {
    seed,
    rng: seed || 1,
    rules: gameRules,
    language,
    agentsAllowed,
    host,
    status: 'lobby',
    players: [],
    round: null,
    history: [],
    endsAt: null,
    revision: 0,
  };
}

function random(game: Game): number {
  let value = game.rng;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  game.rng = value >>> 0;
  return game.rng / 0x1_0000_0000;
}

function allReady(game: Game, round: Round) {
  return game.players.every((player) => player.kind === 'bot' || player.bank === 0
    || round.bids.some((bid) => bid.id === player.id && bid.state === 'held'));
}

function startEntry(game: Game, round: Round, at: number) {
  const entryEndsAt = at + game.rules.entryMs;
  const roundsLeft = game.rules.rounds - round.number + 1;
  round.phase = 'entry';
  round.entryEndsAt = entryEndsAt;
  for (const player of game.players) {
    if (player.kind !== 'bot' || player.bank === 0 || random(game) < 0.22) continue;
    const budget = Math.max(1, Math.round((player.bank / roundsLeft) * (0.25 + random(game) * 1.1)));
    round.bids.push({ id: player.id, state: 'held', spent: 0, botReleaseAt: entryEndsAt + Math.min(player.bank, budget) });
  }
  game.revision++;
}

function openRound(game: Game, number: number, at: number) {
  const round: Round = { number, phase: 'ready', entryEndsAt: null, bids: [] };
  game.round = round;
  if (!game.rules.readyTogether || allReady(game, round)) startEntry(game, round, at);
  else game.revision++;
}

function finishBid(player: Player, bid: Bid, entryEndsAt: number, at: number) {
  bid.spent = Math.min(player.bank, Math.max(0, at - entryEndsAt));
  player.bank -= bid.spent;
  bid.state = 'done';
}

function compareStanding(first: Player, second: Player) {
  return second.tokens - first.tokens || second.bank - first.bank;
}

export function standings(game: Game): Player[] {
  return [...game.players].sort(compareStanding);
}

export function finalOutcome(ranked: Player[]) {
  const [first, second] = ranked;
  const last = ranked.at(-1);
  const penultimate = ranked.at(-2);
  return {
    piece: first && (!second || compareStanding(first, second) !== 0) ? first.id : null,
    eliminated: last && (!penultimate || compareStanding(last, penultimate) !== 0) ? last.id : null,
  };
}

type OnRoundSettled = (round: Readonly<Round>) => void;

function settle(game: Game, round: Round, at: number, onRoundSettled?: OnRoundSettled) {
  let winner: Player | undefined;
  let longest = 0;
  let tied = false;
  for (const bid of round.bids) {
    const player = game.players.find((seat) => seat.id === bid.id);
    if (!player || !bid.spent) continue;
    if (!winner || bid.spent > longest || (bid.spent === longest && player.bank > winner.bank)) {
      winner = player;
      longest = bid.spent;
      tied = false;
    } else if (bid.spent === longest && player.bank === winner.bank) tied = true;
  }
  if (winner && !tied) winner.tokens++;
  round.phase = 'result';
  round.result = tied ? { round: round.number, winner: null, tied: true } : { round: round.number, winner: winner?.id ?? null };
  round.resultEndsAt = at + game.rules.resultMs;
  game.history.push(round.result);
  if (round.number === game.rules.rounds || (game.endsAt !== null && at >= game.endsAt)) game.status = 'finished';
  game.revision++;
  onRoundSettled?.(round);
}

function scheduleResult(game: Game, round: Round, entryEndsAt: number, at: number) {
  const interval = game.rules.revealMs;
  const bucket = Math.floor((at - entryEndsAt) / interval) + 1;
  round.revealAt = entryEndsAt + bucket * interval;
}

export function nextDeadline(game: Game): number | null {
  const round = game.round;
  if (game.status !== 'running' || !round || game.endsAt === null) return null;
  if (round.phase === 'result') return Math.min(game.endsAt, round.resultEndsAt ?? game.endsAt);
  const entryEndsAt = round.entryEndsAt;
  if (entryEndsAt === null) return game.endsAt;
  if (round.phase === 'entry') return Math.min(game.endsAt, entryEndsAt);
  let deadline = Math.min(game.endsAt, round.revealAt ?? game.endsAt);
  for (const player of game.players) {
    const bid = round.bids.find((entry) => entry.id === player.id);
    if (bid?.state === 'held') deadline = Math.min(deadline, bid.botReleaseAt ?? entryEndsAt + player.bank);
  }
  return deadline;
}

function advance(game: Game, now: number, onRoundSettled?: OnRoundSettled) {
  let deadline = nextDeadline(game);
  while (deadline !== null && deadline <= now && game.round) {
    const round = game.round;
    const expired = deadline === game.endsAt;
    if (round.phase === 'result') {
      if (expired) {
        game.status = 'finished';
        game.revision++;
      } else {
        openRound(game, round.number + 1, deadline);
      }
    } else if (round.entryEndsAt === null) {
      settle(game, round, deadline, onRoundSettled);
    } else {
      const entryEndsAt = round.entryEndsAt;
      if (round.phase === 'entry') {
        round.phase = 'bidding';
        game.revision++;
      }
      for (const player of game.players) {
        const bid = round.bids.find((entry) => entry.id === player.id);
        if (bid?.state !== 'held') continue;
        if (expired || (bid.botReleaseAt ?? entryEndsAt + player.bank) <= deadline) finishBid(player, bid, entryEndsAt, deadline);
      }
      if (expired || round.revealAt === deadline) settle(game, round, deadline, onRoundSettled);
      else if (!round.bids.some((bid) => bid.state === 'held')) {
        if (round.bids.some((bid) => bid.spent > 0)) scheduleResult(game, round, entryEndsAt, deadline);
        else settle(game, round, deadline, onRoundSettled);
      }
    }
    deadline = nextDeadline(game);
  }
}

export function applyAction(previous: Game, action: Action, onRoundSettled?: OnRoundSettled): { game: Game; error?: GameError } {
  if (action.type === 'tick') {
    const deadline = nextDeadline(previous);
    if (deadline === null || action.at < deadline) return { game: previous };
    const game = structuredClone(previous);
    advance(game, action.at, onRoundSettled);
    return { game };
  }
  const game = structuredClone(previous);
  if (action.type === 'join' || action.type === 'setup' || action.type === 'start' || action.type === 'host_mode' || action.type === 'remove_bot') {
    if (game.status !== 'lobby') return { game: previous, error: 'game_started' };
    if (action.type === 'join') {
      if (game.players.length >= MAX_PLAYERS) return { game: previous, error: 'room_full' };
      if (action.kind === 'agent' && !game.agentsAllowed && action.id !== game.host) return { game: previous, error: 'agents_disabled' };
      game.players.push({ id: action.id, name: action.name, kind: action.kind, bank: game.rules.bankMs, tokens: 0 });
    } else if (action.type === 'host_mode') {
      const current = game.players.find(({ id }) => id === game.host);
      if (action.mode === 'spectator') game.players = game.players.filter(({ id }) => id !== game.host);
      else if (!current) {
        if (game.players.length >= MAX_PLAYERS) return { game: previous, error: 'room_full' };
        game.players.push({ id: game.host, name: action.name, kind: 'human', bank: game.rules.bankMs, tokens: 0 });
      }
    } else if (action.type === 'remove_bot') {
      if (!game.players.some(({ id, kind }) => id === action.id && kind === 'bot')) return { game: previous, error: 'bad_input' };
      game.players = game.players.filter(({ id }) => id !== action.id);
    } else if (action.type === 'setup') {
      game.language = action.language ?? game.language;
      game.agentsAllowed = action.agentsAllowed ?? game.agentsAllowed;
      if (action.rounds !== undefined) game.rules.rounds = action.rounds;
      if (action.bankMs !== undefined) {
        game.rules.bankMs = action.bankMs;
        for (const player of game.players) player.bank = action.bankMs;
      }
    } else {
      if (game.players.length < 2) return { game: previous, error: 'need_players' };
      game.status = 'running';
      game.endsAt = action.at + GAME_LIMIT;
      openRound(game, 1, action.at);
    }
    game.revision++;
    return { game };
  }

  const round = game.round;
  if (round?.number !== action.round) return { game: previous, error: 'stale_round' };
  const player = game.players.find((seat) => seat.id === action.id);
  if (!player || game.status !== 'running' || round.phase === 'result') return { game: previous, error: 'bid_closed' };
  const bid = round.bids.find((entry) => entry.id === player.id);
  if (action.type === 'press') {
    if (bid || (round.phase !== 'ready' && round.phase !== 'entry')) return { game: previous, error: 'bid_closed' };
    if (!player.bank) return { game: previous, error: 'no_time' };
    round.bids.push({ id: player.id, state: 'held', spent: 0 });
    if (round.phase === 'ready' && allReady(game, round)) startEntry(game, round, action.at);
  } else {
    if (bid?.state !== 'held') return { game: previous, error: 'bid_closed' };
    if (round.phase === 'ready') round.bids = round.bids.filter((entry) => entry !== bid);
    else if (round.phase === 'entry') bid.state = 'out';
    else if (round.entryEndsAt !== null) {
      finishBid(player, bid, round.entryEndsAt, action.at);
      if (!round.bids.some((entry) => entry.state === 'held')) scheduleResult(game, round, round.entryEndsAt, action.at);
    }
  }
  return { game };
}
