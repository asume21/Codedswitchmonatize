/** The vocal booth beside the band: the one place to record, play and keep takes. */
import { useCallback, useState } from 'react';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { LiveMicSign } from '@/features/organism/live/LiveMicSign';
import { RecordClock } from '@/features/organism/live/RecordClock';
import { MODE_CELLS } from '@/features/organism/live/liveModel';
import { getLiveSettings, useLiveWake } from '@/features/organism/live/liveSession';
import { sendTakeToMix } from '@/features/organism/live/sendTakeToMix';
import { useToast } from '@/hooks/use-toast';
import { BAND_BOOTH } from './boothTake';
import StudioVocalRecorder from './StudioVocalRecorder';

const small = 'h-6 px-2 text-[10px] font-bold rounded border border-white/20 text-white/70 hover:border-white/50 disabled:opacity-50';

export function BandBooth({ bpm }: { bpm: number }) {
  const organism = useOrganismSafe();
  const wake = useLiveWake();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const session = organism?.lastSavedSession ?? null;

  const record = useCallback(async () => {
    if (!organism || busy) return;
    setBusy(true);
    try {
      if (organism.isRecording) {
        await organism.stopRecording();
      } else {
        // Wake first, or the recorder would start the band on random settings.
        await wake();
        await organism.startRecording();
      }
    } finally {
      setBusy(false);
    }
  }, [organism, busy, wake]);

  const sendToMix = async () => {
    if (!session) return;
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

  const share = () => {
    const { mode, style, bpm: tempo } = getLiveSettings();
    void organism?.shareSession(`${MODE_CELLS[mode].label} · ${style} · ${tempo} BPM`);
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
          recording: Boolean(organism?.isRecording),
          busy: busy || !organism,
          onRecord: () => void record(),
          clock: <RecordClock />,
          sign: <LiveMicSign mic={organism?.recordingMic ?? null} />,
          lastSessionId: session?.sessionId ?? null,
          onSendToMix: sendToMix,
          onDownload: () => { if (session) organism?.downloadSession(session); },
          extra: session && (
            <div className="flex w-full flex-wrap items-center gap-2">
              {session.midiBlob && (
                <button type="button" className={small} onClick={() => organism?.downloadSession({ ...session, beatBlob: null, vocalBlob: null, lyrics: null })}>
                  Export MIDI
                </button>
              )}
              <button type="button" className={small} disabled={organism?.isSharingSession} onClick={share}>
                {organism?.isSharingSession ? 'Sharing…' : 'Share'}
              </button>
              {organism?.lastSharedPostUrl && (
                <a href={organism.lastSharedPostUrl} className="text-[10px] font-bold text-cyan-300 underline">Shared link</a>
              )}
            </div>
          ),
        }}
      />
    </section>
  );
}
