/** Three seconds of what is playing, measured by our server. Only ever on a press: it uploads that sound. */
import { serverFetch } from '@/lib/serverFetch'
export interface MixMeasurements {
  peakLevel: number;
  rmsLevel: number;
  frequencyData?: { bass: number; mids: number; highs: number };
}

const SILENCE_DB = -55;

export async function measureMix(): Promise<MixMeasurements> {
  const audioDebug = (window as any).__audioDebug;
  if (!audioDebug?.startCapture) throw new Error('Could not listen to your mix. Reload the page and try again.');
  const captureId: string = await audioDebug.startCapture(3000);
  const res = await serverFetch(`/api/webear/analyze-app/${captureId}`);
  if (!res.ok) throw new Error('Could not listen to your mix. Try again.');
  const report = await res.json();
  if (typeof report.peakDb !== 'number' || typeof report.rmsDb !== 'number' || report.rmsDb < SILENCE_DB) {
    throw new Error('Nothing was playing. Start your mix, then press the button.');
  }
  // Band energies are fractions from 0 to 1.
  const toDb = (fraction: number) => (fraction > 0 ? Math.max(-60, 20 * Math.log10(fraction)) : -60);
  const bands = report.bandEnergy;
  return {
    peakLevel: report.peakDb,
    rmsLevel: report.rmsDb,
    frequencyData: bands && {
      bass: toDb((bands.bass ?? 0) + (bands.sub ?? 0)),
      mids: toDb(((bands.lowMid ?? 0) + (bands.highMid ?? 0)) / 2),
      highs: toDb(bands.high ?? 0),
    },
  };
}
