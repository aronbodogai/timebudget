import { z } from 'zod';
import { token } from '../shared/protocol';
import { readJson, respond } from './api';
import type { Env } from './env';
import { fingerprint, makeToken } from './identity';

const lifetime = 5 * 60 * 1000;
const approval = z.strictObject({ id: token });
const bearer = (request: Request) => token.safeParse(request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]).data;
const relay = (env: Env, id: string) => env.DIRECTORY.getByName(`tv-request:${id}`);

export async function createTvPairing(env: Env, owner: string) {
  if (!await env.DIRECTORY.getByName(owner).consume('tvPairing')) return respond({ ok: false, code: 'rate_limit' });
  const id = makeToken();
  const secret = makeToken();
  const proof = await fingerprint(secret);
  await relay(env, id).createTvRequest(proof, Date.now() + lifetime);
  return respond({ ok: true, data: { id, token: secret, lifetime } });
}

export async function approveTvPairing(request: Request, env: Env, owner: string, room: string) {
  const secret = bearer(request);
  if (!secret) return respond({ ok: false, code: 'unauthorized' });
  const input = approval.safeParse(await readJson(request));
  if (!input.success) return respond({ ok: false, code: 'bad_input' });
  if (!await env.DIRECTORY.getByName(owner).consume('tvPairing')) return respond({ ok: false, code: 'rate_limit' });
  const allowed = await env.ROOMS.getByName(room).checkTvHost(secret);
  if (!allowed.ok) return respond(allowed);
  if (!await relay(env, input.data.id).approveTvRequest(room)) return respond({ ok: false, code: 'pair_invalid' });
  return respond({ ok: true, data: null });
}

export async function redeemTvPairing(request: Request, env: Env, owner: string, id: string) {
  const secret = bearer(request);
  if (!secret) return respond({ ok: false, code: 'unauthorized' });
  if (!await env.DIRECTORY.getByName(owner).consume('tvStatus')) return respond({ ok: false, code: 'rate_limit' });
  const proof = await fingerprint(secret);
  const pending = await relay(env, id).readTvRequest(proof);
  if (!pending) return respond({ ok: false, code: 'pair_invalid' });
  if (pending.room) {
    const joined = await env.ROOMS.getByName(pending.room).joinApprovedTv(proof);
    if (!joined.ok) return respond(joined);
  }
  return respond({ ok: true, data: { room: pending.room } });
}
