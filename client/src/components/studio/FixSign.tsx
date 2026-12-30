/** Shown while part of a take is being recorded again: when to come in, and that you are recording. */
import { useEffect, useState } from 'react';
import { LiveMicSign } from '@/features/organism/live/LiveMicSign';
import { RUN_UP_SECONDS, type TakeFix } from '@/lib/takeFix';

/** Counts down to the new part, then up. */
export function useFixClock(fix: TakeFix): number {
  const [startsIn, setStartsIn] = useState(fix.startsIn);
  useEffect(() => {
    const timer = setInterval(() => setStartsIn(fix.startsIn()), 100);
    return () => clearInterval(timer);
  }, [fix]);
  return startsIn;
}

export function FixClock({ fix }: { fix: TakeFix }) {
  const startsIn = useFixClock(fix);
  const seconds = Math.floor(Math.abs(startsIn));
  return <>{startsIn > 0 ? `IN ${Math.ceil(startsIn)}` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</>;
}

export function FixSign({ fix }: { fix: TakeFix }) {
  const startsIn = useFixClock(fix);
  return (
    <div className="space-y-1">
      <p className={`text-sm font-bold ${startsIn > 0 ? 'text-yellow-300' : 'text-red-400'}`}>
        {startsIn > 0 ? `Listen. You start in ${Math.min(RUN_UP_SECONDS, Math.ceil(startsIn))}` : 'Recording your new part'}
      </p>
      <p className="text-[11px] text-white/70">Stop when it is right. The old take comes back in after that, and is kept as it was.</p>
      <LiveMicSign mic={fix.mic} />
    </div>
  );
}
