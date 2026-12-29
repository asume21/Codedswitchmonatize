import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';

/**
 * Where the unsubscribe link in a news email lands. No sign-in, one press. It does
 * not act on opening: mail scanners open links by themselves.
 */
export default function UnsubscribePage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [state, setState] = useState<'ready' | 'busy' | 'done' | 'bad' | 'offline'>(token ? 'ready' : 'bad');

  const stop = async () => {
    setState('busy');
    try {
      const response = await fetch('/api/auth/unsubscribe', {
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
      <h1 className="text-2xl font-bold">{state === 'done' ? 'You are unsubscribed' : 'Stop news and offers?'}</h1>
      {state === 'done' && <p role="status">No more news from CodedSwitch. Emails your account needs, such as sign-up codes, still arrive.</p>}
      {state === 'bad' && (
        <p role="alert">
          This link is incomplete. Turn news off in <Link href="/settings" className="underline">Settings</Link>, or write to{' '}
          <a href="mailto:servicehelp@codedswitch.com" className="underline">servicehelp@codedswitch.com</a>.
        </p>
      )}
      {state === 'offline' && <p role="alert">That did not go through. Try again.</p>}
      {state !== 'done' && state !== 'bad' && (
        <Button disabled={state === 'busy'} onClick={() => void stop()}>Unsubscribe</Button>
      )}
    </main>
  );
}
