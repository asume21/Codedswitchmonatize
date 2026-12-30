# Multitrack player (kept, not in the app)

Taken out of the app on 2026-12-30 at the owner's request. MIX's timeline
(`../DawArrangementView.tsx`) is now the one place to lay out a song. Nothing
imports this folder, so it is not in what users download. It is still type-checked.

**Why it came out:** it was a second timeline over the same tracks, with its own
Play and Record. Known problems, still here:

- Cutting a track made it silent: Play ignores the cut pieces.
- `applyCrossfades` is not connected to any button.
- Record does not remember where in the song it started.
- Export WAV leaves out note tracks whose sound it could not draw, and plays the rest as plain tones.

**What the timeline has instead:** cutting, trimming, fades, crossfades, loading
audio files, dragging tracks into order, loop, automation, stems export.

**Only here:** the Band and Podcast empty-track templates, and opening `.cws.json`
session files.

**To bring it back:** lazy-load `MasterMultiTrackPlayer` as a view in
`../UnifiedStudioWorkspace.tsx`. It needs `TrackStoreProvider` and `TransportProvider`.
