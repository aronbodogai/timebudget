import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { translator } from '../shared/i18n';
import { createInput, errors, intentReply, intentSchemas, joinInput, language, roomCode, seatView, sessionSchema, token, type ErrorCode } from '../shared/protocol';
import { createRoom, joinRoom, json, readJson } from './api';
import type { Env } from './env';
import { fingerprint } from './identity';

const rpc = z.strictObject({
  jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).optional(),
});
const session = { code: roomCode, token };
const tools = {
  create_room: createInput,
  join_room: joinInput.extend({ code: roomCode }),
  read_view: z.strictObject(session),
  wait_for_change: z.strictObject({ ...session, after: z.string().min(1).max(80) }),
  setup: intentSchemas.setup.omit({ type: true }).extend(session),
  add_bot: intentSchemas.add_bot.omit({ type: true }).extend(session),
  start: intentSchemas.start.omit({ type: true }).extend(session),
  press: intentSchemas.press.omit({ type: true }).extend(session),
  release: intentSchemas.release.omit({ type: true }).extend(session),
  pair_tv: intentSchemas.pair_tv.omit({ type: true }).extend(session),
};
const toolName = z.enum(['create_room', 'join_room', 'read_view', 'wait_for_change', 'setup', 'add_bot', 'start', 'press', 'release', 'pair_tv']);
const descriptions: Record<keyof typeof tools, string> = {
  create_room: 'Create a Time Budget room and return the host seat credential.',
  join_room: 'Join a room as a labelled agent player or viewer.',
  read_view: 'Read the room using this seat’s private projection.',
  wait_for_change: 'Wait for this seat’s view version to change or for 25 seconds.',
  setup: 'Change lobby language, agent access, round count, or starting bank in milliseconds as the host.',
  add_bot: 'Add a bot seat in the lobby as the host.',
  start: 'Start the auction as the host.',
  press: 'Hold the concealed bid button in the current entry window.',
  release: 'Release the bid button for the current round.',
  pair_tv: 'Get a temporary TV pairing code as the host.',
};
const outputs = {
  create_room: sessionSchema,
  join_room: sessionSchema,
  read_view: seatView,
  wait_for_change: seatView,
  setup: intentReply,
  add_bot: intentReply,
  start: intentReply,
  press: intentReply,
  release: intentReply,
  pair_tv: intentReply,
};
const failure = z.strictObject({ ok: z.literal(false), code: errors, message: z.string() });
const outputSchema = (name: keyof typeof tools) => z.union([
  z.strictObject({ ok: z.literal(true), code: z.literal('ok'), data: outputs[name], message: z.string() }), failure,
]);
const supportedVersions = ['2025-11-25', '2025-06-18', '2025-03-26'];
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function authenticate(request: Request, env: Env) {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!assertion || !env.CF_ACCESS_TEAM_URL || !env.CF_ACCESS_AUD) return null;
  try {
    const issuer = new URL(env.CF_ACCESS_TEAM_URL).origin;
    if (!issuer.startsWith('https://')) return null;
    const keys = keySets.get(issuer) ?? createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
    keySets.set(issuer, keys);
    const { payload } = await jwtVerify(assertion, keys, { issuer, audience: env.CF_ACCESS_AUD, algorithms: ['RS256'] });
    return payload.sub ? `agent:${await fingerprint(payload.sub)}` : null;
  } catch {
    return null;
  }
}

export function resourceMetadata(request: Request, env: Env) {
  if (!env.CF_ACCESS_TEAM_URL) return json({ code: 'not_found' }, 404);
  const resource = new URL('/mcp', env.PUBLIC_ORIGIN || request.url);
  return json({ resource: resource.href, authorization_servers: [resource.origin], bearer_methods_supported: ['header'] });
}

async function call(env: Env, principal: string, name: keyof typeof tools, args: z.infer<(typeof tools)[keyof typeof tools]>) {
  if (name === 'create_room' && 'agentsAllowed' in args && 'name' in args) return createRoom(env, principal, args, principal);
  if (name === 'join_room' && 'role' in args) return joinRoom(env, principal, args.code, args, principal);
  if (!('token' in args)) return { ok: false as const, code: 'bad_input' as const };
  const room = env.ROOMS.getByName(args.code);
  if (!('seq' in args)) return room.agentView(args.token, principal, 'after' in args ? args.after : undefined);
  const { code: _code, token: _token, ...input } = args;
  const schema = name in intentSchemas ? intentSchemas[name as keyof typeof intentSchemas] : null;
  const action = schema?.safeParse({ ...input, type: name });
  return action?.success ? room.agentAction(args.token, principal, action.data) : { ok: false as const, code: 'bad_input' as const };
}

export async function handleMcp(request: Request, env: Env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ code: 'forbidden' }, 403);
  const principal = await authenticate(request, env);
  if (!principal) return json({ code: 'unauthorized' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${new URL('/.well-known/oauth-protected-resource/mcp', url).href}"`,
  });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const version = request.headers.get('MCP-Protocol-Version');
  if (version && !supportedVersions.includes(version)) return json({ code: 'bad_input' }, 400);
  if (!await env.DIRECTORY.getByName(principal).consume('agent')) return json({ code: 'rate_limit' }, 429);
  const requestData = rpc.safeParse(await readJson(request));
  const id = requestData.data?.id ?? null;
  const result = (value: unknown) => json({ jsonrpc: '2.0', id, result: value });
  const error = (code: number, message: string) => json({ jsonrpc: '2.0', id, error: { code, message } });
  if (!requestData.success) return error(-32600, 'Invalid Request');
  const { method, params } = requestData.data;
  if (id === null) return new Response(null, { status: 202 });
  if (method === 'initialize') return result({
    protocolVersion: typeof params?.protocolVersion === 'string' && supportedVersions.includes(params.protocolVersion) ? params.protocolVersion : supportedVersions[0],
    capabilities: { tools: {} },
    serverInfo: { name: 'timebudget', version: '0.1.0' },
  });
  if (method === 'ping') return result({});
  if (method === 'tools/list') return result({ tools: Object.entries(tools).map(([name, schema]) => ({
    name, description: descriptions[name as keyof typeof tools], inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    outputSchema: { type: 'object', ...z.toJSONSchema(outputSchema(name as keyof typeof tools)) },
  })) });
  if (method !== 'tools/call') return error(-32601, 'Method not found');
  const name = toolName.safeParse(params?.name);
  if (!name.success) return error(-32602, 'Unknown tool');
  const args = tools[name.data].safeParse(params?.arguments);
  const lang = language.safeParse((params?._meta as { locale?: unknown } | undefined)?.locale).data ?? 'en';
  const reply = args.success ? await call(env, principal, name.data, args.data) : { ok: false as const, code: 'bad_input' as ErrorCode };
  const t = translator(lang);
  const payload = outputSchema(name.data).safeParse(reply.ok
    ? { ...reply, code: 'ok', message: t('ok') }
    : { ...reply, message: t(`errors.${reply.code}`) });
  if (!payload.success) return error(-32603, 'Internal error');
  return result({ content: [{ type: 'text', text: JSON.stringify(payload.data) }], structuredContent: payload.data, isError: !reply.ok });
}
