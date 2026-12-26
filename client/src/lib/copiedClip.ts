import type { Piece } from './trackClips';

/**
 * The clip last copied in MIX. Kept outside the page so it survives leaving
 * MIX, and cleared by clientStateOwner.ts when the account changes.
 */
let copied: Piece | null = null;

export const getCopiedClip = (): Piece | null => copied;
export const setCopiedClip = (piece: Piece | null): void => { copied = piece; };
