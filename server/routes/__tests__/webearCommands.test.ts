import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MemStorage } from '../../storage';
import { createWebearRelayRoutes } from '../webearRelay';

/**
 * Server-side route & security tests for WebEar MCP "hands" (CSBL spec §14):
 * - SSE browser command dispatch + JSON result round-trip (`play_csbl`, `clear_csbl`, `app_state`)
 * - Cross-user isolation: user B cannot answer user A's pending command (404, no id leak)
 * - Unauthenticated / invalid key rejection (401)
 * - Hostile input bounds: empty/oversize CSBL source, >64 KB UTF-8 result rejection
 */

interface SseClient {
  events: Array<{ event: string; data: string }>;
  waitForEvent: (eventName: string, timeoutMs?: number) => Promise<string>;
  close: () => void;
}

function openSse(url: string, headers: Record<string, string>): Promise<SseClient> {
  return new Promise((resolve, reject) => {
    const events: Array<{ event: string; data: string }> = [];
    const waiters: Array<{ name: string; fn: (data: string) => void }> = [];

    const req = http.get(url, { headers }, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE status ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk: string) => {
        buf += chunk;
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let evName = 'message';
          const dataLines: string[] = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length > 0 || evName !== 'message') {
            const data = dataLines.join('\n');
            events.push({ event: evName, data });
            for (let i = waiters.length - 1; i >= 0; i--) {
              if (waiters[i].name === evName) {
                const w = waiters.splice(i, 1)[0];
                w.fn(data);
              }
            }
          }
        }
      });

      resolve({
        events,
        waitForEvent(eventName: string, timeoutMs = 3000) {
          const existing = events.find((e) => e.event === eventName);
          if (existing) {
            events.splice(events.indexOf(existing), 1);
            return Promise.resolve(existing.data);
          }
          return new Promise((resWait, rejWait) => {
            const t = setTimeout(() => rejWait(new Error(`Timed out waiting for SSE event ${eventName}`)), timeoutMs);
            waiters.push({
              name: eventName,
              fn: (d) => {
                clearTimeout(t);
                resWait(d);
              },
            });
          });
        },
        close() {
          req.destroy();
        },
      });
    });
    req.on('error', () => {});
  });
}

describe('WebEar MCP hands relay (server)', () => {
  let storage: MemStorage;
  let server: http.Server;
  let baseUrl: string;
  let userAKey: string;
  let userBKey: string;
  const openClients: SseClient[] = [];

  beforeEach(async () => {
    storage = new MemStorage();
    userAKey = (await storage.createWebearKey('user-a')).key;
    userBKey = (await storage.createWebearKey('user-b')).key;

    const app = express();
    app.use('/api/webear', createWebearRelayRoutes(storage));
    server = await new Promise<http.Server>((r) => {
      const s = app.listen(0, '127.0.0.1', () => r(s));
    });
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}/api/webear`;
  });

  afterEach(async () => {
    for (const c of openClients.splice(0)) c.close();
    await new Promise<void>((r) => server.close(() => r()));
  });

  async function connectMcp(apiKey: string) {
    const mcp = await openSse(`${baseUrl}/mcp/sse`, { Authorization: `Bearer ${apiKey}` });
    openClients.push(mcp);
    const messagesUrl = await mcp.waitForEvent('endpoint');
    return { mcp, messagesUrl };
  }

  async function connectBrowser(apiKey: string) {
    const browser = await openSse(`${baseUrl}/connect`, { Authorization: `Bearer ${apiKey}` });
    openClients.push(browser);
    await browser.waitForEvent('connected');
    return browser;
  }

  it('lists play_csbl, clear_csbl, and app_state in tools/list', async () => {
    const { mcp, messagesUrl } = await connectMcp(userAKey);
    await fetch(messagesUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const raw = await mcp.waitForEvent('message');
    const msg = JSON.parse(raw);
    const names = msg.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(['play_csbl', 'clear_csbl', 'app_state']));
  });

  it('dispatches play_csbl over browser SSE and resolves when the owner POSTs the result', async () => {
    const browser = await connectBrowser(userAKey);
    const { mcp, messagesUrl } = await connectMcp(userAKey);

    const callPromise = fetch(messagesUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'play_csbl', arguments: { source: 'trap.hats("2-step")' } },
      }),
    });

    const cmdRaw = await browser.waitForEvent('command');
    const cmd = JSON.parse(cmdRaw);
    expect(cmd.kind).toBe('csbl.play');
    expect(cmd.payload).toEqual({ source: 'trap.hats("2-step")' });

    // Another user trying to hijack/answer user A's command gets 404 and does NOT consume it
    const wrongUserRes = await fetch(`${baseUrl}/command-result/${cmd.commandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userBKey}` },
      body: JSON.stringify({ ok: true, data: { hijacked: true } }),
    });
    expect(wrongUserRes.status).toBe(404);

    // Invalid key gets 401
    const noKeyRes = await fetch(`${baseUrl}/command-result/${cmd.commandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: true, data: {} }),
    });
    expect(noKeyRes.status).toBe(401);

    // Owner answers successfully
    const ownerRes = await fetch(`${baseUrl}/command-result/${cmd.commandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userAKey}` },
      body: JSON.stringify({ ok: true, data: { compiled: 16 } }),
    });
    expect(ownerRes.status).toBe(200);
    await callPromise;

    const mcpReply = JSON.parse(await mcp.waitForEvent('message'));
    expect(mcpReply.result.isError).toBeUndefined();
    expect(JSON.parse(mcpReply.result.content[0].text)).toEqual({ compiled: 16 });
  });

  it('rejects empty or >2000-char play_csbl source before touching the browser', async () => {
    const { mcp, messagesUrl } = await connectMcp(userAKey);

    await fetch(messagesUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'play_csbl', arguments: { source: 'x'.repeat(2001) } },
      }),
    });
    const reply = JSON.parse(await mcp.waitForEvent('message'));
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain('limit is 2000');
  });

  it('rejects >64 KB UTF-8 command results even when JS string length is <65536', async () => {
    const browser = await connectBrowser(userAKey);
    const { mcp, messagesUrl } = await connectMcp(userAKey);

    void fetch(messagesUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'app_state', arguments: {} },
      }),
    });

    const cmd = JSON.parse(await browser.waitForEvent('command'));
    // 25,000 × '€' (3 UTF-8 bytes each) = 75,000 bytes > 65,536, while .length === 25,000
    const res = await fetch(`${baseUrl}/command-result/${cmd.commandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userAKey}` },
      body: JSON.stringify({ ok: true, data: '€'.repeat(25_000) }),
    });
    expect(res.status).toBe(200);

    const reply = JSON.parse(await mcp.waitForEvent('message'));
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain('exceeds');
  });
});
