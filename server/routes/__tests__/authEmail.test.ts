import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const mail = vi.hoisted(() => ({ sent: [] as { to: string; link: string }[], codes: [] as { to: string; code: string }[], ok: true, on: true }));
vi.mock('../../services/email', () => ({
  canSendEmail: () => mail.on,
  sendSignupCode: async (to: string, code: string) => { mail.codes.push({ to, code }); return mail.ok; },
  sendConfirmEmail: async (to: string, link: string) => { mail.sent.push({ to, link }); return mail.ok; },
}));
vi.mock('../../middleware/trialCredits', () => ({ grantTrialCredits: async () => {} }));

import { MemStorage } from '../../storage';
import { currentUser } from '../../middleware/auth';
import { signUserToken, verifyUserToken } from '../../lib/jwt';
import { findOrCreateGoogleUser } from '../../lib/googleAuth';
import { createAuthRoutes } from '../auth';

describe('the email somebody signs up with', () => {
  let server: Server;
  let storage: MemStorage;
  let hours = 0;

  beforeEach(async () => {
    mail.sent = [];
    mail.codes = [];
    mail.ok = mail.on = true;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + (hours += 2) * 3_600_000 }); // nobody was emailed lately
    storage = new MemStorage();
    const app = express();
    app.use(express.json(), currentUser(storage), createAuthRoutes(storage));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
  });
  afterEach(() => { server.close(); vi.useRealTimers(); });

  const call = async (path: string, body?: unknown, token?: string) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const register = (extra: object = {}) => call('/register', { email: 'mc@test.dev', password: 'Whatever-123', ...extra });
  const confirm = (signupId: unknown, code: unknown) => call('/register/confirm', { signupId, code });
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  const signUp = async (extra: object = {}) => {
    const { signupId } = (await register(extra)).body;
    return (await confirm(signupId, mail.codes.at(-1)!.code)).body;
  };
  /** An account from before codes: its address was never checked. */
  const oldAccount = async () => {
    const user = await storage.createUser({ email: 'old@test.dev', password: 'x', username: 'old-mc' });
    const token = signUserToken(user.id);
    await call('/resend-confirmation', {}, token);
    return { userId: user.id, token };
  };
  const linkToken = () => mail.sent[0].link.split('#')[1];

  it('gets news only when the box was ticked, and we know when', async () => {
    expect((await storage.getUser((await signUp()).userId))?.marketingOptInAt).toBeNull();
    const yes = await signUp({ email: 'yes@test.dev', username: 'yes-mc', emailNews: true });
    expect((await storage.getUser(yes.userId))?.marketingOptInAt).toBeInstanceOf(Date);
    expect((await call('/register', { email: 'odd@test.dev', password: 'Whatever-123', emailNews: 'false' })).status).toBe(400);
  });

  it('makes no account until the emailed code comes back', async () => {
    const asked = await register();
    expect(asked.status).toBe(202);
    expect(mail.codes[0]).toMatchObject({ to: 'mc@test.dev', code: expect.stringMatching(/^\d{6}$/) });
    expect(JSON.stringify(asked.body)).not.toContain(mail.codes[0].code);
    expect(asked.body.token).toBeUndefined();
    expect(await storage.getUserByEmail('mc@test.dev')).toBeUndefined();
    expect((await call('/login', { email: 'mc@test.dev', password: 'Whatever-123' })).status).toBe(401);

    const done = await confirm(asked.body.signupId, mail.codes[0].code);
    expect(done.status).toBe(201);
    expect(verifyUserToken(done.body.token)).toBe(done.body.userId);
    expect(done.body.user.password).toBeUndefined();
    expect((await storage.getUser(done.body.userId))?.emailVerifiedAt).toBeInstanceOf(Date);
    expect((await confirm(asked.body.signupId, mail.codes[0].code)).status).toBe(410); // once only
  });

  it('gives five guesses, then the right code is dead too', async () => {
    const { signupId } = (await register()).body;
    const { code } = mail.codes[0];
    for (let i = 0; i < 4; i++) expect((await confirm(signupId, wrong(code))).status).toBe(400);
    expect((await confirm(signupId, wrong(code))).status).toBe(410);
    expect((await confirm(signupId, code)).status).toBe(410);
    expect(await storage.getUserByEmail('mc@test.dev')).toBeUndefined();
  });

  it('refuses an old code, somebody else\'s code and junk', async () => {
    const mine = (await register()).body.signupId;
    const late = mail.codes[0].code;
    const theirs = (await register({ email: 'other@test.dev' })).body.signupId;
    if (late !== mail.codes[1].code) expect((await confirm(theirs, late)).status).toBe(400);
    for (const [id, code] of [[{}, late], ['', ''], [mine, { $gt: '' }], [mine, null], ['__proto__', late]]) {
      expect((await confirm(id, code)).status).toBeGreaterThanOrEqual(400);
    }
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await confirm(mine, late)).status).toBe(410);
    expect(await storage.getUserByEmail('mc@test.dev')).toBeUndefined();
  });

  it('says a typed username is taken before sending anything', async () => {
    await signUp({ username: 'mc-one' });
    expect((await register({ email: 'two@test.dev', username: 'mc-one' })).status).toBe(400);
    expect(mail.codes).toHaveLength(1);
  });

  it('does not flood an inbox', async () => {
    expect((await register()).status).toBe(202);
    expect((await register({ email: 'MC@test.dev' })).status).toBe(429);
    for (let i = 0; i < 4; i++) {
      vi.setSystemTime(Date.now() + 61_000);
      expect((await register()).status).toBe(202);
    }
    vi.setSystemTime(Date.now() + 61_000);
    expect((await register()).status).toBe(429);
  });

  it('makes no account when the email cannot be sent', async () => {
    mail.ok = false;
    expect((await register()).status).toBe(503);
    mail.on = false;
    expect((await register({ email: 'b@test.dev' })).status).toBe(503);
    expect(await storage.getUserByEmail('mc@test.dev')).toBeUndefined();
  });

  it('one address makes one account, even with two codes out', async () => {
    const first = (await register()).body.signupId;
    vi.setSystemTime(Date.now() + 61_000);
    const second = (await register()).body.signupId;
    expect((await confirm(first, mail.codes[0].code)).status).toBe(201);
    expect((await confirm(second, mail.codes[1].code)).status).toBe(409);
  });

  it('is one person however they type their capitals', async () => {
    const { userId } = await signUp({ email: ' MC@Test.dev ' });
    expect((await storage.getUser(userId))!.email).toBe('mc@test.dev');
    expect((await register({ email: 'Mc@test.DEV' })).status).toBe(409);
    expect((await call('/login', { email: 'MC@test.dev', password: 'Whatever-123' })).body.userId).toBe(userId);
    await expect(findOrCreateGoogleUser(storage, { email: 'MC@Test.dev', emailVerified: true, sub: '1' } as any)).rejects.toThrow('already exists');
  });

  it('keeps two old accounts that differ only by capitals apart', async () => {
    const big = await storage.createUser({ email: 'Old@test.dev', password: 'x', username: 'big' });
    const small = await storage.createUser({ email: 'old@test.dev', password: 'x', username: 'small' });
    expect((await storage.getUserByEmail('old@test.dev'))!.id).toBe(small.id);
    expect((await storage.getUserByEmail('Old@test.dev'))!.id).toBe(big.id);
  });

  it('never writes an address or a password to the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { signupId } = (await register()).body;
    vi.spyOn(storage, 'createUser').mockRejectedValue(Object.assign(new Error('Failed query: insert params: mc@test.dev,$2b$hash'), { cause: { code: '08006', detail: 'mc@test.dev' } }));
    expect((await confirm(signupId, mail.codes.at(-1)!.code)).status).toBe(500);
    const written = JSON.stringify(log.mock.calls);
    expect(written).toContain('08006');
    expect(written).not.toMatch(/test\.dev|\$2b/);
    log.mockRestore();
  });

  it('confirms an older account by its own link', async () => {
    const { userId, token } = await oldAccount();
    expect(mail.sent[0].to).toBe('old@test.dev');
    expect(new URL(mail.sent[0].link).search).toBe('');
    expect((await call('/email', undefined, token)).body).toMatchObject({ confirmed: false, news: false });
    expect((await call('/confirm-email', { token: linkToken() })).status).toBe(200);
    expect((await storage.getUser(userId))?.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('never lets a confirmation link sign in, or a login confirm an address', async () => {
    const { userId } = await oldAccount();
    expect(verifyUserToken(linkToken())).toBeNull();
    for (const token of [signUserToken(userId), 'junk', '', { $gt: '' }]) {
      expect((await call('/confirm-email', { token })).status).toBe(400);
    }
    expect((await storage.getUser(userId))?.emailVerifiedAt).toBeNull();
  });

  it('refuses a link sent to an address the account no longer has', async () => {
    const { userId } = await oldAccount();
    await storage.updateUser(userId, { email: 'new@test.dev' });
    expect((await call('/confirm-email', { token: linkToken() })).status).toBe(400);
  });

  it('turns news on and off, for the signed-in account only', async () => {
    const { userId, token } = await signUp({ emailNews: true });
    expect((await call('/email-news', { on: false })).status).toBe(401);
    expect((await call('/email')).status).toBe(401);
    expect((await call('/email-news', { on: false }, token)).status).toBe(200);
    expect((await storage.getUser(userId))?.marketingOptInAt).toBeNull();
  });

  it('sends again once a minute at most, and says so when it could not', async () => {
    const user = await storage.createUser({ email: 'old@test.dev', password: 'x', username: 'old-mc' });
    const token = signUserToken(user.id);
    mail.ok = false;
    expect((await call('/resend-confirmation', {}, token)).status).toBe(503);
    mail.ok = true;
    expect((await call('/resend-confirmation', {}, token)).status).toBe(200);
    expect((await call('/resend-confirmation', {}, token)).status).toBe(429);
  });

  it('counts a Google address as confirmed, and news still needs the box', async () => {
    const profile = { email: 'g@test.dev', emailVerified: true, name: 'G Rapper' };
    const { user } = await findOrCreateGoogleUser(storage, profile);
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.marketingOptInAt).toBeNull();
    expect((await findOrCreateGoogleUser(storage, profile, true)).user.marketingOptInAt).toBeInstanceOf(Date);
  });
});
