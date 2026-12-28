import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';

/**
 * Where the link in the confirmation email lands. It takes a press: mail scanners
 * open links by themselves, and that would confirm an address nobody looked at.
 */
export default function ConfirmEmailPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [state, setState] = useState<'ready' | 'busy' | 'done' | 'bad' | 'offline'>(token ? 'ready' : 'bad');

  const confirm = async () => {
    setState('busy');
    try {
      const response = await fetch('/api/auth/confirm-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      setState(response.ok ? 'done' : response.status === 400 ? 'bad' : 'offline');
    } catch {
      setState('offline');
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-black p-6 text-center text-white">
      <h1 className="text-2xl font-bold">{state === 'done' ? 'Your email is confirmed' : 'Confirm your email'}</h1>
      {state === 'bad' && <p role="alert">This link is too old or incomplete. Sign in and send a new one from Settings.</p>}
      {state === 'offline' && <p role="alert">That did not go through. Try again.</p>}
      {state === 'done' || state === 'bad'
        ? <Link href={state === 'done' ? '/studio/make' : '/settings'} className="underline">{state === 'done' ? 'Go to the studio' : 'Open Settings'}</Link>
        : <Button disabled={state === 'busy'} onClick={() => void confirm()}>Confirm my email</Button>}
    </main>
  );
}
