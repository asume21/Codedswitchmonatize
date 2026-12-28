/**
 * Making music needs no account. Taking it home does.
 *
 * Anyone can play the band, record, mix, master and listen. Saving a project and
 * getting a file ask for a free account, in a box over the studio
 * (components/auth/AccountGate.tsx), so nothing they made is lost on the way.
 */
import { create } from 'zustand';

interface Wanted {
  /** Finishes "Create a free account to …", and names the button that does it afterwards. */
  what: string;
  run: Array<() => void>;
}

export const useAccountGate = create<{ hasAccount: boolean; wanted: Wanted | null }>(() => ({
  hasAccount: false,
  wanted: null,
}));

export function setHasAccount(hasAccount: boolean): void {
  useAccountGate.setState({ hasAccount });
}

/** True: go ahead. False: the box is open, and `run` waits behind its button. */
export function needAccountTo(what: string, run: () => void): boolean {
  const { hasAccount, wanted } = useAccountGate.getState();
  if (hasAccount) return true;
  // One press can hand over several files: they wait together.
  useAccountGate.setState({ wanted: { what, run: wanted?.what === what ? [...wanted.run, run] : [run] } });
  return false;
}

export function closeAccountGate(): void {
  useAccountGate.setState({ wanted: null });
}
