/** Choose the microphone, by name. The choice holds everywhere in the studio. */
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { chooseMic, chosenMic, listMics, onMicChosen, onMicOpened, openMic, RAW_VOICE, type MicChoice } from '@/lib/micChoice';
import { micErrorMessage } from '@/lib/micRecording';

const FIND = 'find-my-mics';

interface Props {
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  onError?: (message: string) => void;
}

export function MicPicker({ disabled, className, style, onError }: Props) {
  const chosen = useSyncExternalStore(onMicChosen, chosenMic, () => null);
  const [mics, setMics] = useState<MicChoice[]>([]);

  const refresh = useCallback(() => { void listMics().then(setMics); }, []);
  useEffect(() => {
    refresh();
    const stop = onMicOpened(refresh);
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    return () => {
      stop();
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
    };
  }, [refresh]);

  const pick = async (value: string) => {
    if (value !== FIND) {
      chooseMic(mics.find((m) => m.id === value) ?? null);
      return;
    }
    try {
      // The browser names the mics only after one has been allowed.
      (await openMic(RAW_VOICE)).getTracks().forEach((t) => t.stop());
    } catch (err) {
      onError?.(micErrorMessage(err));
    }
  };

  const connected = !chosen || mics.some((m) => m.id === chosen.id);
  return (
    <select
      aria-label="Microphone"
      title="Which microphone to use for listening, hearing yourself and recording"
      disabled={disabled}
      className={className}
      style={style}
      value={chosen?.id ?? ''}
      onChange={(e) => void pick(e.target.value)}
    >
      <option value="">Mic: default</option>
      {mics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      {!connected && <option value={chosen!.id}>{chosen!.label || 'Your mic'}{mics.length ? ' (not connected)' : ''}</option>}
      {mics.length === 0 && <option value={FIND}>Show my microphones…</option>}
    </select>
  );
}
