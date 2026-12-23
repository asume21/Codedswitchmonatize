import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createAuthRoutes } from '../auth';

// A database outage put the raw SQL, column names and email in the login toast.
describe('POST /login when the database fails', () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
    vi.restoreAllMocks();
  });

  it('never returns the query or its params', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = {
      getUserByEmail: vi.fn().mockRejectedValue(
        new Error('Failed query: select "password" from "users"\nparams: a@example.com'),
      ),
    };
    const app = express();
    app.use(express.json());
    app.use(createAuthRoutes(storage as any));
    server = app.listen(0);
    await new Promise((resolve) => server!.once('listening', resolve));

    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@example.com', password: 'Whatever-123' }),
    });

    const body = await res.text();
    expect(storage.getUserByEmail).toHaveBeenCalled();
    expect(res.status).toBe(500);
    expect(body).not.toMatch(/select|params|users|a@example\.com/i);
  });
});
