import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/contexts/AuthContext';
import { apiRequest } from '@/lib/queryClient';

interface EmailStatus { email: string; confirmed: boolean; news: boolean; canSend: boolean }

/** The account's address: is it confirmed, and may we send news to it? */
export function EmailSettings() {
  const { isAuthenticated, subscription } = useAuth();
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const key = ['/api/auth/email', subscription?.userId];
  const { data } = useQuery<EmailStatus>({
    queryKey: key,
    queryFn: async () => (await apiRequest('GET', '/api/auth/email')).json(),
    enabled: isAuthenticated,
  });
  if (!isAuthenticated || !data) return null;

  const send = async (url: string, body: unknown, done: string) => {
    setNote(null);
    try {
      await apiRequest('POST', url, body);
      setNote(done);
    } catch (error) {
      setNote((error as Error).message);
    }
    await queryClient.invalidateQueries({ queryKey: key });
  };

  return (
    <div className="space-y-3 rounded-lg border border-gray-700 bg-gray-800 p-6 text-sm text-gray-300" data-testid="email-settings">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{data.email}: {data.confirmed ? 'confirmed' : 'not confirmed yet'}</span>
        {!data.confirmed && data.canSend && (
          <Button size="sm" variant="outline" onClick={() => void send('/api/auth/resend-confirmation', {}, 'Sent. Open the link in that email.')}>
            Send the confirmation email
          </Button>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="email-news">Email me CodedSwitch news and offers</Label>
        <Switch id="email-news" checked={data.news} onCheckedChange={(on) => void send('/api/auth/email-news', { on }, on ? 'News is on.' : 'News is off.')} />
      </div>
      {note && <p role="status">{note}</p>}
    </div>
  );
}
