import { z } from 'zod';
import { languages, MAX_BANK_MINUTES, MAX_ROUNDS, type GameError } from './game';
import type { RoomView } from './projection';

export const roomCode = z.string().regex(/^[A-HJ-NP-Z2-9]{5}$/);
export const token = z.string().regex(/^[a-f0-9]{32}$/);
export const displayName = z.string().trim().min(1).max(24).regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const language = z.enum(languages);
export const createInput = z.strictObject({ name: displayName, language, agentsAllowed: z.boolean() });
export const joinInput = z.strictObject({
  name: displayName,
  role: z.enum(['player', 'spectator', 'tv']),
  pairing: z.string().regex(/^[0-9]{6}$/).optional(),
});
const inputId = { seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) };
const round = z.number().int().min(1).max(MAX_ROUNDS);
const startingBank = z.number().int().min(1000).max(MAX_BANK_MINUTES * 60_000).multipleOf(1000);
export const intentSchemas = {
  setup: z.strictObject({
    type: z.literal('setup'), ...inputId, language: language.optional(), agentsAllowed: z.boolean().optional(),
    rounds: round.optional(), bankMs: startingBank.optional(),
  }),
  add_bot: z.strictObject({ type: z.literal('add_bot'), ...inputId, name: displayName }),
  remove_bot: z.strictObject({ type: z.literal('remove_bot'), ...inputId, id: z.string().regex(/^s[1-9]\d*$/).max(16) }),
  host_mode: z.strictObject({ type: z.literal('host_mode'), ...inputId, mode: z.enum(['player', 'spectator']), name: displayName }),
  start: z.strictObject({ type: z.literal('start'), ...inputId }),
  press: z.strictObject({ type: z.literal('press'), ...inputId, round }),
  release: z.strictObject({ type: z.literal('release'), ...inputId, round }),
  pair_tv: z.strictObject({ type: z.literal('pair_tv'), ...inputId }),
};
export const intent = z.discriminatedUnion('type', [
  intentSchemas.setup, intentSchemas.add_bot, intentSchemas.remove_bot, intentSchemas.host_mode,
  intentSchemas.start, intentSchemas.press, intentSchemas.release, intentSchemas.pair_tv,
]);
export const clientMessage = z.union([
  z.strictObject({ type: z.literal('auth'), token }),
  z.strictObject({ type: z.literal('ping'), sentAt: z.number().finite() }),
  intent,
]);
export type Intent = z.infer<typeof intent>;
export type ErrorCode = GameError | 'not_found' | 'forbidden' | 'rate_limit' | 'viewer_full' | 'pair_invalid'
  | 'room_limit' | 'offline' | 'internal' | 'conflict' | 'export_unavailable' | 'unauthorized';

export const errors = z.enum([
  'game_started', 'room_full', 'need_players', 'agents_disabled', 'bid_closed', 'no_time', 'stale_round', 'bad_input', 'not_found',
  'forbidden', 'rate_limit', 'viewer_full', 'pair_invalid', 'room_limit', 'offline', 'internal', 'conflict', 'export_unavailable', 'unauthorized',
]);
export const sessionSchema = z.strictObject({ code: roomCode, token });
export type Session = z.infer<typeof sessionSchema>;

export interface RoundSpending {
  round: number;
  spent: Record<string, number>;
}

const roundResult = z.strictObject({ round, winner: z.string().nullable(), tied: z.literal(true).optional() });
const ms = z.number().int().nonnegative();
export const viewSchema = z.strictObject({
  version: z.string(),
  status: z.enum(['lobby', 'running', 'finished']),
  language,
  rules: z.strictObject({ rounds: round, bankMs: ms, entryMs: ms, resultMs: ms, revealMs: ms, readyTogether: z.literal(true).optional() }),
  agentsAllowed: z.boolean(),
  host: z.boolean(),
  role: z.enum(['player', 'spectator', 'tv']),
  players: z.array(z.strictObject({ id: z.string(), name: displayName, kind: z.enum(['human', 'bot', 'agent']), tokens: ms, bank: ms.optional() })),
  mine: z.strictObject({ id: z.string(), hasTime: z.boolean(), bid: z.enum(['idle', 'held', 'out', 'done']) }).nullable(),
  round: z.strictObject({
    number: round, phase: z.enum(['ready', 'entry', 'bidding', 'result']), entryEndsAt: ms.nullable(), resultEndsAt: ms.nullable(), result: roundResult.nullable(),
  }).nullable(),
  history: z.array(roundResult),
  outcome: z.strictObject({ piece: z.string().nullable(), eliminated: z.string().nullable() }).nullable(),
}) satisfies z.ZodType<RoomView>;
export const seatView = z.strictObject({ view: viewSchema, serverNow: ms, lastSeq: ms });
export const intentReply = z.strictObject({ pairing: z.string().regex(/^[0-9]{6}$/).optional() });

export type ServerMessage =
  | { type: 'view'; view: RoomView; serverNow: number; lastSeq: number }
  | { type: 'pong'; sentAt: number; serverNow: number }
  | { type: 'ack'; seq: number; pairing?: string }
  | { type: 'error'; code: ErrorCode; seq?: number };
