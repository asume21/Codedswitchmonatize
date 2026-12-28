import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import { EmailCode } from '@/components/auth/EmailCode';
import { EmailNews } from '@/components/auth/EmailNews';
import { useCompleteSignIn } from '@/hooks/useCompleteSignIn';
import { closeAccountGate, useAccountGate } from '@/lib/accountGate';
import { askForCode, SignUpError } from '@/lib/signUp';

/** The free-account box. It sits over the studio: what they made stays open behind it. */
export function AccountGate() {
  const { wanted, hasAccount } = useAccountGate();
  const completeSignIn = useCompleteSignIn();
  const [returning, setReturning] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailNews, setEmailNews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [signupId, setSignupId] = useState<string | null>(null);
  if (!wanted) return null;
  const fields = { email: email.trim(), password, emailNews };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      if (!returning) {
        setSignupId(await askForCode(fields));
        return;
      }
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
        credentials: 'include',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'That did not work. Try again.');
      setPassword('');
      completeSignIn(data, 'login');
    } catch (error) {
      if (error instanceof SignUpError && error.status === 409) {
        setReturning(true);
        setProblem('That email already has an account. Sign in with its password.');
      } else setProblem(error instanceof TypeError ? 'No connection. Your work is still here, try again.' : (error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) closeAccountGate(); }}>
      <DialogContent className="max-w-md" data-testid="account-gate">
        {hasAccount ? (
          <>
            <DialogHeader>
              <DialogTitle>You're in</DialogTitle>
              <DialogDescription>Everything you made is still here.</DialogDescription>
            </DialogHeader>
            {/* A fresh press, because phones only allow a download from one. */}
            <Button autoFocus onClick={() => { closeAccountGate(); wanted.run.forEach((run) => run()); }}>
              {wanted.what.charAt(0).toUpperCase() + wanted.what.slice(1)}
            </Button>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="px-8">{returning ? 'Sign in' : 'Create a free account'} to {wanted.what}</DialogTitle>
              <DialogDescription>
                Making music here is free. The account is free too, and what you made stays right where it is.
              </DialogDescription>
            </DialogHeader>
            {signupId ? (
              <EmailCode
                fields={fields} signupId={signupId} onBack={() => setSignupId(null)}
                onDone={(data) => { setSignupId(null); setPassword(''); completeSignIn(data, 'signup'); }}
              />
            ) : (<>
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="gate-email">Email</Label>
                <Input id="gate-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gate-password">Password{returning ? '' : ' (8 characters or more)'}</Label>
                <Input
                  id="gate-password" type="password" required minLength={returning ? undefined : 8}
                  autoComplete={returning ? 'current-password' : 'new-password'}
                  value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy}
                />
              </div>
              {!returning && <EmailNews checked={emailNews} onChange={setEmailNews} disabled={busy} />}
              {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
              <Button type="submit" className="w-full !bg-cyan-400 !text-black hover:!bg-cyan-300" disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {returning ? 'Sign in' : 'Create free account'}
              </Button>
            </form>
            <GoogleSignInButton emailNews={!returning && emailNews} onSuccess={(data) => completeSignIn(data, 'google-login')} onError={setProblem} />
            <button
              type="button"
              className="!border-0 !bg-transparent !shadow-none text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
              onClick={() => { setReturning(!returning); setProblem(null); }}
            >
              {returning ? 'New here? Create a free account' : 'I already have an account'}
            </button>
            </>)}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
