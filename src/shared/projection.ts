import { type Game, standings } from './game';

export interface Viewer {
  role: 'player' | 'spectator' | 'tv';
  seat: string;
}

export function project(game: Game, viewer: Viewer) {
  const player = viewer.role === 'player' ? game.players.find((seat) => seat.id === viewer.seat) : undefined;
  const bid = game.round?.bids.find((entry) => entry.id === player?.id);
  const final = game.status === 'finished' ? standings(game) : null;
  const round = game.round;
  const showBank = final !== null || viewer.role === 'spectator';
  // Restore charges from the current round until its result is published.
  const unsettled = viewer.role === 'spectator' && round?.phase === 'bidding'
    ? new Map(round.bids.map(({ id, spent }) => [id, spent]))
    : undefined;
  const players = (final ?? game.players).map(({ id, name, kind, tokens, bank }) => ({
    id,
    name,
    kind,
    tokens,
    ...(showBank ? { bank: bank + (unsettled?.get(id) ?? 0) } : {}),
  }));
  const mine = player ? {
    id: player.id,
    hasTime: player.bank > 0,
    bid: bid?.state ?? 'idle',
  } as const : null;
  return {
    version: `${game.revision}:${mine?.bid ?? ''}:${mine?.hasTime ?? ''}`,
    status: game.status,
    language: game.language,
    rules: game.rules,
    agentsAllowed: game.agentsAllowed,
    host: player?.id === game.host,
    role: viewer.role,
    players,
    mine,
    round: round ? {
      number: round.number,
      phase: round.phase,
      entryEndsAt: round.entryEndsAt,
      resultEndsAt: round.resultEndsAt ?? null,
      result: round.result ?? null,
    } : null,
    history: game.history,
    outcome: final ? { piece: final[0]?.id ?? null, eliminated: final.at(-1)?.id ?? null } : null,
  };
}

export type RoomView = ReturnType<typeof project>;
