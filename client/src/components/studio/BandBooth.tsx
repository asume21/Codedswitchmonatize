/** The vocal booth beside the band: the one place to record, play and keep takes. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { LiveMicSign } from '@/features/organism/live/LiveMicSign';
import { RecordClock } from '@/features/organism/live/RecordClock';
import { useLiveWake } from '@/features/organism/live/liveSession';
import { sendTakeToMix } from '@/features/organism/live/sendTakeToMix';
import { useToast } from '@/hooks/use-toast';
import { needAccountTo } from '@/lib/accountGate';
import { micErrorMessage } from '@/lib/micRecording';
import type { SavedSession } from '@/features/organism/OrganismContext';
import { canFix, startTakeFix, type TakeFix } from '@/lib/takeFix';
import { onTakeOwner, takeTicket } from '@/lib/takeVault';
import { BAND_BOOTH, keepBandTake } from './boothTake';
import { FixClock, FixSign } from './FixSign';
import StudioVocalRecorder from './StudioVocalRecorder';

/**
 * Outside the booth, which is rebuilt as the page settles: a choice made before
 * that was lost, and the mic opened. Not saved: forgotten, it would cost a voice.
 */
export const useBoothTakes = create(() => ({ beatOnly: false }));

const small = 'h-6 px-2 text-[10px] font-bold rounded border border-white/20 text-white/70 hover:border-white/50 disabled:opacity-50';

export function BandBooth({ bpm }: { bpm: number }) {
  const organism = useOrganismSafe();
  const wake = useLiveWake();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const beatOnly = useBoothTakes((s) => s.beatOnly);
  const [fix, setFix] = useState<TakeFix | null>(null);
  const fixRef = useRef<TakeFix | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    // From another page: the browser looked for the booth before it was here.
    if (window.location.hash === '#vocal-booth') document.getElementById('vocal-booth')?.scrollIntoView?.();
    // Leaving the page keeps what was recorded; someone else signing in must not hear it.
    const off = onTakeOwner(() => fixRef.current?.cancel());
    return () => { here.current = false; off(); fixRef.current?.finish(); };
  }, []);

  const record = useCallback(async () => {
    if (fixRef.current) { fixRef.current.finish(); return; }
    if (!organism || busy) return;
    setBusy(true);
    try {
      if (organism.isRecording) {
        await organism.stopRecording();
      } else {
        // Wake first, or the recorder would start the band on random settings.
        await wake();
        await organism.startRecording(beatOnly ? null : undefined);
      }
    } finally {
      setBusy(false);
    }
  }, [organism, busy, wake, beatOnly]);

  const fixFrom = async (session: SavedSession, seconds: number) => {
    if (busy || fixRef.current || organism?.isRecording) return;
    const ticket = takeTicket();
    let ownerChanged = false;
    const off = onTakeOwner(() => { ownerChanged = true; });
    setBusy(true);
    try {
      if (organism?.isRunning) organism.stop();
      const started = await startTakeFix(session, seconds);
      if (!here.current || ownerChanged) { started.cancel(); return; } // left while the mic opened
      fixRef.current = started;
      setFix(started);
      setBusy(false);
      const fixed = await started.done;
      if (fixed) await keepBandTake(fixed, ticket);
      else if (here.current && !ownerChanged) toast({ title: 'Nothing was changed', description: 'It stopped before your new part began.' });
    } catch (err) {
      toast({ title: 'Could not record a new part', description: err instanceof DOMException ? micErrorMessage(err) : String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      off();
      fixRef.current = null;
      setFix(null);
      setBusy(false);
    }
  };

  const sendToMix = async (session: SavedSession) => {
    try {
      toast({ title: 'Sent to MIX', description: `On their own tracks in MIX: ${await sendTakeToMix(session)}.` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast({
        title: 'Could not send take to MIX',
        description: /401|auth/i.test(message) ? 'Sign in to save takes into your MIX project.' : message,
        variant: 'destructive',
      });
    }
  };

  const share = async (session: SavedSession) => {
    if (!organism || !needAccountTo('share this beat', () => void share(session))) return;
    const shared = await organism.shareSession(session.band?.title ?? '', session);
    if (!shared) toast({ title: 'Could not share this beat', description: 'Check your connection and try again.', variant: 'destructive' });
  };

  return (
    <section id="vocal-booth" aria-label="Vocal booth" className="min-h-[420px] overflow-hidden rounded-md border border-red-500/20 bg-black shadow-sm">
      <StudioVocalRecorder
        trackId={BAND_BOOTH}
        trackName="Vocal booth"
        trackColor="#ef4444"
        bpm={bpm}
        isTransportPlaying={false}
        isArmed={false}
        onBeforePlay={() => { if (organism?.isRunning) organism.stop(); }}
        band={{
          recording: Boolean(organism?.isRecording || fix),
          busy: busy || !organism,
          onRecord: () => void record(),
          takes: (
            <div role="radiogroup" aria-label="What to record" className="flex flex-shrink-0 flex-wrap items-center gap-4 border-b border-white/10 px-3 py-1.5 text-xs text-white/80">
              {([['Voice and beat', false], ['Beat only, mic off', true]] as const).map(([label, value]) => (
                <label key={label} className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="booth-takes"
                    className="h-4 w-4 accent-cyan-400"
                    checked={beatOnly === value}
                    disabled={busy || Boolean(organism?.isRecording || fix)}
                    onChange={() => useBoothTakes.setState({ beatOnly: value })}
                  />
                  {label}
                </label>
              ))}
            </div>
          ),
          clock: fix ? <FixClock fix={fix} /> : <RecordClock />,
          sign: fix ? <FixSign fix={fix} /> : <LiveMicSign mic={organism?.recordingMic ?? null} />,
          onSendToMix: sendToMix,
          onDownload: (session) => organism?.downloadSession(session),
          canFix,
          onFixFrom: (session, seconds) => void fixFrom(session, seconds),
          extra: (session) => (
            <div className="flex w-full flex-wrap items-center gap-2">
              {session.midiBlob && (
                <button type="button" className={small} onClick={() => organism?.downloadSession({ ...session, beatBlob: null, vocalBlob: null, lyrics: null })}>
                  Export MIDI
                </button>
              )}
              <button type="button" className={small} disabled={organism?.isSharingSession} onClick={() => void share(session)}>
                {organism?.isSharingSession ? 'Sharing…' : 'Share'}
              </button>
              {organism?.sharedPostUrls[session.sessionId] && (
                <a href={organism.sharedPostUrls[session.sessionId]} className="text-[10px] font-bold text-cyan-300 underline">Shared link</a>
              )}
            </div>
          ),
        }}
      />
    </section>
  );
}
