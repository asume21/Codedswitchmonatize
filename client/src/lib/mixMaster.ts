/** The MIX project's output stage and effect levels. Saved with the project. */
import { create } from 'zustand';
import { DEFAULT_MASTER, readMixMaster, type MixMaster } from './mixStrip';

export const useMixMaster = create<MixMaster>(() => DEFAULT_MASTER);

let beforeEdit: ((what: string) => void) | null = null;
/** While MIX is open its undo history hears of every change before it happens. */
export function recordMasterEdits(recorder: ((what: string) => void) | null): void {
  beforeEdit = recorder;
}

export function changeMixMaster(change: Partial<MixMaster>): void {
  beforeEdit?.(Object.keys(change).sort().join());
  useMixMaster.setState(readMixMaster({ ...useMixMaster.getState(), ...change }), true);
}

/** Opening a project, or starting an empty one. */
export function loadMixMaster(saved: unknown): void {
  useMixMaster.setState(readMixMaster(saved), true);
}
