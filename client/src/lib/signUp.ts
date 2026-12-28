/** Signing up by email: ask for a code, then trade the code for the account. */
export class SignUpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function post(url: string, body: unknown): Promise<any> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'include',
  }).catch(() => { throw new SignUpError('No connection. Try again.', 0); });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new SignUpError(data.message || 'That did not work. Try again.', response.status);
  return data;
}

export interface SignUpFields { email: string; password: string; username?: string; emailNews: boolean }

/** Emails a code and returns the id it goes with. */
export const askForCode = async (fields: SignUpFields): Promise<string> => (await post('/api/auth/register', fields)).signupId;

/** The new account, signed in: hand it to useCompleteSignIn. */
export const sendCode = (signupId: string, code: string): Promise<any> => post('/api/auth/register/confirm', { signupId, code });
