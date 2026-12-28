import { Checkbox } from '@/components/ui/checkbox';

/** Permission to send news. Starts unticked, and the account works the same without it. */
export function EmailNews({ checked, onChange, disabled }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-start gap-2 text-sm text-gray-200">
        <Checkbox className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={(on) => onChange(on === true)} data-testid="email-news" />
        <span>Email me CodedSwitch news and offers. Optional, and you can turn it off in Settings.</span>
      </label>
      <p className="text-xs text-gray-400">
        We use your email for your account. See the <a href="/privacy" target="_blank" rel="noreferrer" className="underline">privacy policy</a>.
      </p>
    </div>
  );
}
