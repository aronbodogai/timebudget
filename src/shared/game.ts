export const MAX_PLAYERS = 16;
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
}

export const rules: Rules = { rounds: 19, bankMs: 600_000, entryMs: 5_000, resultMs: 4_000, revealMs: 2_500 };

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
  phase: 'entry' | 'bidding' | 'result';
  entryEndsAt: number;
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
  | { type: 'setup'; language: Language; agentsAllowed: boolean; at: number }
  | { type: 'start'; at: number }
  | { type: 'press' | 'release'; id: string; round: number; at: number }
  | { type: 'tick'; at: number };

export type GameError = 'game_started' | 'room_full' | 'need_players' | 'agents_disabled' | 'bid_closed' | 'no_time' | 'stale_round';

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

function openRound(game: Game, number: number, at: number) {
  const entryEndsAt = at + game.rules.entryMs;
  const bids: Bid[] = [];
  const roundsLeft = game.rules.rounds - number + 1;
  for (const player of game.players) {
    if (player.kind !== 'bot' || player.bank === 0 || random(game) < 0.22) continue;
    const budget = Math.max(1, Math.round((player.bank / roundsLeft) * (0.25 + random(game) * 1.1)));
    bids.push({ id: player.id, state: 'held', spent: 0, botReleaseAt: entryEndsAt + Math.min(player.bank, budget) });
  }
  game.round = { number, phase: 'entry', entryEndsAt, bids };
  game.revision++;
}

function finishBid(player: Player, round: Round, bid: Bid, at: number) {
  bid.spent = Math.min(player.bank, Math.max(0, at - round.entryEndsAt));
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

function settle(game: Game, round: Round, at: number) {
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
}

function scheduleResult(game: Game, round: Round, at: number) {
  const interval = game.rules.revealMs;
  const bucket = Math.floor((at - round.entryEndsAt) / interval) + 1;
  round.revealAt = round.entryEndsAt + bucket * interval;
}

export function nextDeadline(game: Game): number | null {
  const round = game.round;
  if (game.status !== 'running' || !round || game.endsAt === null) return null;
  if (round.phase === 'entry') return Math.min(game.endsAt, round.entryEndsAt);
  if (round.phase === 'result') return Math.min(game.endsAt, round.resultEndsAt ?? game.endsAt);
  let deadline = Math.min(game.endsAt, round.revealAt ?? game.endsAt);
  for (const player of game.players) {
    const bid = round.bids.find((entry) => entry.id === player.id);
    if (bid?.state === 'held') deadline = Math.min(deadline, bid.botReleaseAt ?? round.entryEndsAt + player.bank);
  }
  return deadline;
}

function advance(game: Game, now: number) {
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
    } else {
      if (round.phase === 'entry') {
        round.phase = 'bidding';
        game.revision++;
      }
      for (const player of game.players) {
        const bid = round.bids.find((entry) => entry.id === player.id);
        if (bid?.state !== 'held') continue;
        if (expired || (bid.botReleaseAt ?? round.entryEndsAt + player.bank) <= deadline) finishBid(player, round, bid, deadline);
      }
      if (expired || round.revealAt === deadline) settle(game, round, deadline);
      else if (!round.bids.some((bid) => bid.state === 'held')) {
        if (round.bids.some((bid) => bid.spent > 0)) scheduleResult(game, round, deadline);
        else settle(game, round, deadline);
      }
    }
    deadline = nextDeadline(game);
  }
}

export function applyAction(previous: Game, action: Action): { game: Game; error?: GameError } {
  if (action.type === 'tick') {
    const deadline = nextDeadline(previous);
    if (deadline === null || action.at < deadline) return { game: previous };
    const game = structuredClone(previous);
    advance(game, action.at);
    return { game };
  }
  const game = structuredClone(previous);
  if (action.type === 'join' || action.type === 'setup' || action.type === 'start') {
    if (game.status !== 'lobby') return { game: previous, error: 'game_started' };
    if (action.type === 'join') {
      if (game.players.length >= MAX_PLAYERS) return { game: previous, error: 'room_full' };
      if (action.kind === 'agent' && !game.agentsAllowed && action.id !== game.host) return { game: previous, error: 'agents_disabled' };
      game.players.push({ id: action.id, name: action.name, kind: action.kind, bank: game.rules.bankMs, tokens: 0 });
    } else if (action.type === 'setup') {
      game.language = action.language;
      game.agentsAllowed = action.agentsAllowed;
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
    if (bid || round.phase !== 'entry') return { game: previous, error: 'bid_closed' };
    if (!player.bank) return { game: previous, error: 'no_time' };
    round.bids.push({ id: player.id, state: 'held', spent: 0 });
  } else {
    if (bid?.state !== 'held') return { game: previous, error: 'bid_closed' };
    if (round.phase === 'entry') bid.state = 'out';
    else {
      finishBid(player, round, bid, action.at);
      if (!round.bids.some((entry) => entry.state === 'held')) scheduleResult(game, round, action.at);
    }
  }
  return { game };
}
