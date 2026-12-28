import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { askForCode, sendCode, type SignUpFields } from '@/lib/signUp';

interface EmailCodeProps {
  fields: SignUpFields;
  signupId: string;
  onDone: (data: any) => void;
  onBack: () => void;
}

/** The account is made when the emailed code is typed in, so every address is a real one. */
export function EmailCode({ fields, signupId, onDone, onBack }: EmailCodeProps) {
  const [id, setId] = useState(signupId);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (error) {
      setNote({ text: (error as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => onDone(await sendCode(id, code)));
  };
  const again = () => attempt(async () => {
    setId(await askForCode(fields));
    setCode('');
    setNote({ text: 'Sent. Use the newest code.', bad: false });
  });
  const plain = '!border-0 !bg-transparent !shadow-none text-sm text-gray-300 underline underline-offset-4 hover:text-white';

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="email-code">
      <p className="text-sm text-gray-200">
        We emailed a 6-digit code to <strong className="break-all">{fields.email}</strong>. Type it here to finish. No email? Check your spam folder.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="email-code" className="text-gray-200">Code</Label>
        <Input
          id="email-code" autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,}" title="The 6 numbers in the email"
          maxLength={9} value={code} onChange={(e) => setCode(e.target.value)} disabled={busy}
          className="text-center text-xl tracking-[0.3em]"
        />
      </div>
      {note && <p role={note.bad ? 'alert' : 'status'} className={`text-sm ${note.bad ? 'text-red-400' : 'text-gray-200'}`}>{note.text}</p>}
      <Button type="submit" className="w-full !bg-cyan-400 !text-black hover:!bg-cyan-300" disabled={busy}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Finish
      </Button>
      <div className="flex justify-between gap-4">
        <button type="button" className={plain} disabled={busy} onClick={() => void again()}>Send a new code</button>
        <button type="button" className={plain} disabled={busy} onClick={onBack}>Change my email</button>
      </div>
    </form>
  );
}
