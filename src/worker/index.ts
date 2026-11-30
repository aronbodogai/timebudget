import { browserCreateInput, joinInput, roomCode, token } from '../shared/protocol';
import { createRoom, joinRoom, json, readJson, respond } from './api';
import type { Env } from './env';
import { fingerprint } from './identity';
import { handleMcp, resourceMetadata } from './mcp';
import { approveTvPairing, createTvPairing, redeemTvPairing } from './tv-pairing';

export { Directory } from './directory';
export { Room } from './room';

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname === '/mcp') return handleMcp(request, env);
    if (pathname === '/.well-known/oauth-protected-resource/mcp' || pathname === '/.well-known/oauth-protected-resource') return resourceMetadata(request, env);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin && origin !== env.PUBLIC_ORIGIN) return respond({ ok: false, code: 'forbidden' });
      if (pathname === '/api/health' && request.method === 'GET' && env.LOCAL_DEV === '1') {
        const known = await env.DIRECTORY.getByName('local-health').list();
        const rooms = await Promise.all(known.map(({ code }) => env.ROOMS.getByName(code).diagnostics()));
        return json({ rooms: rooms.filter(Boolean), time: Date.now() });
      }
      const owner = `ip:${await fingerprint(request.headers.get('CF-Connecting-IP') ?? 'local')}`;
      if (request.method === 'POST' && pathname === '/api/tv-pairings') return await createTvPairing(env, owner);
      const tvRequest = token.safeParse(/^\/api\/tv-pairings\/([^/]+)$/.exec(pathname)?.[1]);
      if (request.method === 'POST' && tvRequest.success) return await redeemTvPairing(request, env, owner, tvRequest.data);
      if (pathname === '/api/rooms' && request.method === 'POST') {
        const input = browserCreateInput.safeParse(await readJson(request));
        return input.success ? respond(await createRoom(env, owner, input.data, null)) : respond({ ok: false, code: 'bad_input' });
      }
      const [, rawCode, operation] = /^\/api\/rooms\/([^/]+)\/(join|socket|export|spending|approve-tv)$/.exec(pathname) ?? [];
      const code = roomCode.safeParse(rawCode);
      if (!code.success) return respond({ ok: false, code: 'not_found' });
      if (operation === 'approve-tv' && request.method === 'POST') return await approveTvPairing(request, env, owner, code.data);
      if (operation === 'join' && request.method === 'POST') {
        const input = joinInput.safeParse(await readJson(request));
        return input.success ? respond(await joinRoom(env, owner, code.data, input.data, null)) : respond({ ok: false, code: 'bad_input' });
      }
      if (operation === 'socket' && request.method === 'GET') {
        if (!await env.DIRECTORY.getByName(owner).consume('socket')) return respond({ ok: false, code: 'rate_limit' });
        return env.ROOMS.getByName(code.data).fetch(request);
      }
      if (request.method === 'GET' && (operation === 'export' || operation === 'spending')) {
        const secret = token.safeParse(request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]);
        if (!secret.success) return respond({ ok: false, code: 'unauthorized' });
        const room = env.ROOMS.getByName(code.data);
        return respond(operation === 'export' ? await room.export(secret.data) : await room.spending(secret.data));
      }
      return respond({ ok: false, code: 'not_found' });
    } catch {
      console.error(JSON.stringify({ event: 'error', error: 'internal' }));
      return respond({ ok: false, code: 'internal' });
    }
  },
} satisfies ExportedHandler<Env>;
