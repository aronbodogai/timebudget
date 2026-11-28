import { env } from 'cloudflare:workers';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { sessionSchema, seatView } from '../../src/shared/protocol';
import type { Env } from '../../src/worker/env';
import { handleMcp, resourceMetadata } from '../../src/worker/mcp';

it('validates an Access assertion and sends only seat projections through tools', async () => {
  const team = 'https://access.example.test';
  const audience = 'test-application-audience';
  const settings = { ...env, CF_ACCESS_TEAM_URL: team, CF_ACCESS_AUD: audience } as Env;
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'test-public-key', use: 'sig', alg: 'RS256' };
  const sign = (subject: string, aud = audience) => new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
    .setIssuer(team).setAudience(aud).setSubject(subject).setExpirationTime('5m').sign(privateKey);
  const keyFetch = vi.fn(async (url: string) => {
    expect(url).toBe(`${team}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  });
  vi.stubGlobal('fetch', keyFetch);
  function send(assertion: string, method: string, params?: unknown) {
    return handleMcp(new Request('https://game.example.test/mcp', {
      method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': assertion, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), settings);
  }
  try {
    const assertion = await sign('host-subject');
    expect((await send(await sign('hosts-subject', 'wrong-audience'), 'tools/list')).status).toBe(401);
    const metadata = resourceMetadata(new Request('https://game.example.test/.well-known/oauth-protected-resource/mcp'), settings);
    expect(await metadata.json()).toMatchObject({ resource: 'https://game.example.test/mcp', authorization_servers: ['https://game.example.test'] });
    const list = await (await send(assertion, 'tools/list')).json<{ result: { tools: unknown[] } }>();
    expect(list.result.tools).toHaveLength(10);
    expect(list.result.tools).toContainEqual(expect.objectContaining({ name: 'wait_for_change', inputSchema: { type: 'object', required: ['code', 'token', 'after'], $schema: expect.any(String), properties: expect.any(Object), additionalProperties: false }, outputSchema: expect.objectContaining({ type: 'object' }) }));
    const tool = async (name: string, args: unknown, auth = assertion) => {
      const response = await send(auth, 'tools/call', { name, arguments: args, _meta: { locale: 'ko' } });
      return (await response.json<{ result: { structuredContent: { data: unknown; code: string; message: string } } }>()).result.structuredContent;
    };
    const created = await tool('create_room', { name: 'Host', language: 'ko', agentsAllowed: false });
    expect(created).toMatchObject({ code: 'ok', message: '처리되었습니다.' });
    const credential = sessionSchema.parse(created.data);
    expect(await tool('read_view', credential, await sign('other-subject'))).toMatchObject({ code: 'forbidden' });
    expect(await tool('join_room', { code: credential.code, name: 'Agent', role: 'player' }, await sign('other-subject'))).toMatchObject({ code: 'agents_disabled' });
    expect(await tool('add_bot', { ...credential, name: 'Bot', seq: 1 })).toMatchObject({ code: 'ok' });
    expect(await tool('start', { ...credential, seq: 2 })).toMatchObject({ code: 'ok' });
    const before = seatView.parse((await tool('read_view', credential)).data);
    const wait = tool('wait_for_change', { ...credential, after: before.view.version });
    expect(await tool('press', { ...credential, round: 1, seq: 3 })).toMatchObject({ code: 'ok' });
    const after = seatView.parse((await wait).data);
    expect(after.view.mine).toEqual({ id: 's1', bid: 'held', hasTime: true });
    expect(after.view.players.every((player) => !('bank' in player))).toBe(true);
    expect(after.view.round).not.toHaveProperty('bids');
    expect(keyFetch).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllGlobals(); }
});
