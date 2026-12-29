import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const mail = vi.hoisted(() => {
  process.env.RESEND_API_KEY = 'test-key';
  return { sent: [] as any[], ok: true };
});
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: async (message: any) => { mail.sent.push(message); return { data: null, error: mail.ok ? null : { name: 'nope' } }; } };
  },
}));
vi.mock('../../middleware/trialCredits', () => ({ grantTrialCredits: async () => {} }));

import { MemStorage } from '../../storage';
import { currentUser } from '../../middleware/auth';
import { authLimiter } from '../../middleware/rateLimiting';
import { AUTH_SECRET, signUserToken, verifyUserToken } from '../../lib/jwt';
import { signEmailToken } from '../../lib/emailConfirm';
import { sendNews, signStopNewsToken } from '../../lib/newsEmail';
import { createAuthRoutes } from '../auth';

describe('news emails and the way out of them', () => {
  let server: Server;
  let storage: MemStorage;
  let base = '';
  const news = { subject: 'New beats', text: 'Three new styles.' };

  beforeEach(async () => {
    mail.sent = [];
    mail.ok = true;
    vi.stubEnv('NEWS_POSTAL_ADDRESS', 'PO Box 1, Testville');
    vi.stubEnv('APP_URL', 'https://site.test/');
    storage = new MemStorage();
    const app = express();
    app.use(express.json(), express.urlencoded({ extended: false }), currentUser(storage));
    app.use('/api/auth', authLimiter, createAuthRoutes(storage));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.close(); vi.unstubAllEnvs(); });

  let n = 0;
  const person = (extra: object = {}) => storage.createUser({
    email: `mc${++n}@test.dev`, password: 'x', username: `mc-${n}`, emailVerifiedAt: new Date(), marketingOptInAt: new Date(), ...extra,
  });
  const wantsNews = async (id: string) => !!(await storage.getUser(id))?.marketingOptInAt;
  const post = (body: unknown) => fetch(`${base}/api/auth/unsubscribe`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  it('sends only to people who said yes and own the address', async () => {
    expect(await sendNews(storage, (await person({ marketingOptInAt: null })).id, news)).toBe('no-permission');
    expect(await sendNews(storage, (await person({ emailVerifiedAt: null })).id, news)).toBe('no-permission');
    expect(await sendNews(storage, 'nobody', news)).toBe('no-permission');
    expect(mail.sent).toHaveLength(0);
    expect(await sendNews(storage, (await person()).id, news)).toBe('sent');
    mail.ok = false;
    expect(await sendNews(storage, (await person()).id, news)).toBe('failed');
  });

  it('sends nothing without a postal address', async () => {
    vi.stubEnv('NEWS_POSTAL_ADDRESS', '  ');
    expect(await sendNews(storage, (await person()).id, news)).toBe('not-set-up');
    expect(mail.sent).toHaveLength(0);
  });

  it('carries the link, the address and the button mail apps look for', async () => {
    const user = await person();
    await sendNews(storage, user.id, news);
    const [message] = mail.sent;
    const page = `https://site.test/unsubscribe#${signStopNewsToken(user.id).split('.')[0]}`;
    for (const part of [message.text, message.html]) {
      expect(part).toContain(page);
      expect(part).toContain('PO Box 1, Testville');
    }
    expect(message.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(message.headers['List-Unsubscribe']).toMatch(/^<https:\/\/site\.test\/api\/auth\/unsubscribe\?token=[\w.%-]+>$/);
  });

  it('stops at one press in the mail app, with no login', async () => {
    const user = await person();
    const other = await person();
    await sendNews(storage, user.id, news);
    const { pathname, search } = new URL(mail.sent[0].headers['List-Unsubscribe'].slice(1, -1));
    const res = await fetch(base + pathname + search, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click',
    });
    expect(res.status).toBe(200);
    expect(await wantsNews(user.id)).toBe(false);
    expect(await wantsNews(other.id)).toBe(true);
    expect(await sendNews(storage, user.id, news)).toBe('no-permission');
  });

  it('stops from the page too, and pressing twice is fine', async () => {
    const user = await person();
    const token = signStopNewsToken(user.id);
    expect((await post({ token })).status).toBe(200);
    expect((await post({ token })).status).toBe(200);
    expect(await wantsNews(user.id)).toBe(false);
    expect((await post({ token: signStopNewsToken('deleted-account') })).status).toBe(200);
  });

  it('still works years later', async () => {
    const user = await person();
    const token = signStopNewsToken(user.id);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * 365 * 86_400_000 });
    try {
      expect((await post({ token })).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    expect(await wantsNews(user.id)).toBe(false);
  });

  it('only opening the link changes nothing: it leads to the page', async () => {
    const user = await person();
    const token = signStopNewsToken(user.id);
    const res = await fetch(`${base}/api/auth/unsubscribe?token=${token}`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`https://site.test/unsubscribe#${token}`);
    expect(await wantsNews(user.id)).toBe(true);
  });

  it('never sends a visitor anywhere else', async () => {
    for (const bad of ['token=//evil.test', 'token=a.b.c%0d%0aSet-Cookie:x=1', 'token=<script>', 'token=a.b.c&token=d.e.f', '']) {
      const res = await fetch(`${base}/api/auth/unsubscribe?${bad}`, { redirect: 'manual' });
      expect(res.headers.get('location')).toBe('https://site.test/unsubscribe#');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('refuses every other token, and is itself no login', async () => {
    const user = await person();
    expect(verifyUserToken(signStopNewsToken(user.id))).toBeNull();
    const forged = jwt.sign({}, 'another-secret', { subject: user.id, audience: 'stop-news' });
    const unsigned = jwt.sign({}, '', { subject: user.id, audience: 'stop-news', algorithm: 'none' });
    for (const token of [signUserToken(user.id), signEmailToken(user), forged, unsigned, 'junk', '', null, { $gt: '' }, 'x'.repeat(50_000)]) {
      expect((await post({ token })).status).toBe(400);
    }
    expect(await wantsNews(user.id)).toBe(true);
  });

  it('puts nothing but plain text in the email', async () => {
    vi.stubEnv('NEWS_POSTAL_ADDRESS', '<b>Box</b>');
    await sendNews(storage, (await person()).id, { subject: 'Hi\r\nBcc: all@test.dev', text: '<img src=x onerror=alert(1)> $& "quoted"' });
    const [message] = mail.sent;
    expect(message.subject).toBe('Hi Bcc: all@test.dev');
    expect(message.html).not.toMatch(/<img|<b>/);
    expect(message.html).toContain('&lt;img src=x onerror=alert(1)&gt; $&amp; &quot;quoted&quot;');
  });

  it('says so when it could not be saved, so the mail app tries again', async () => {
    const user = await person();
    vi.spyOn(storage, 'updateUser').mockRejectedValue(new Error('database away'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await post({ token: signStopNewsToken(user.id) })).status).toBe(500);
    log.mockRestore();
  });

  it('is not turned away when a mail company sends many at once', async () => {
    const token = signStopNewsToken((await person()).id);
    const answers = await Promise.all(Array.from({ length: 130 }, () => post({ token }).then((res) => res.status)));
    expect(answers.every((status) => status === 200)).toBe(true);
  });

  it('knows the signing secret is the shared one', () => {
    expect(jwt.verify(signStopNewsToken('a'), AUTH_SECRET, { audience: 'stop-news' })).toMatchObject({ sub: 'a' });
    expect((jwt.decode(signStopNewsToken('a')) as any).exp).toBeUndefined();
  });
});
