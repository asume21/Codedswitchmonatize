/**
 * The only way a file leaves the studio. Every download goes through here, so
 * every download asks for the free account (a test looks for ones that don't).
 *
 * False: nothing was handed over yet, so don't say it was.
 */
import { needAccountTo } from './accountGate';

/** An empty name keeps the one the server gives the file. */
export function giveFile(source: Blob | string, name: string): boolean {
  if (!needAccountTo('download it', () => { giveFile(source, name); })) return false;
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Not at once: some browsers read the file after the click returns.
  if (typeof source !== 'string') setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
