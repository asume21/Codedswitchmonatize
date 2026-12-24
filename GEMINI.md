# GEMINI — Project Context & Guardrails (CodedSwitch)

Read [`CLAUDE.md`](CLAUDE.md) and [`docs/NORTH_STAR.md`](docs/NORTH_STAR.md) first on every session. They are authoritative.

---

## 1. Product North Star

**CodedSwitch is a live AI beat-making instrument.** The **Organism** makes and plays professional, fire beats in real time so a performer can rap, sing, and perform over them live — surrounded by a workshop of supporting DAW tools (`MAKE`, `MIX`, `ASTUTELY`, `LIBRARY`, `SHARE`).

Priority order (do not reorder):
1. **Make the Organism flawless first** (composition, sound, and mix — real-time, live).
2. **Everything generated must be EDITABLE** (takes, captures, and generated parts land in `MIX` via `sendToProject` / `TrackStore` so the user can edit them).
3. **Level up supporting tools** to the same bar without creating duplicate systems ("the doubles").

---

## 2. Core Engineering Rules

1. **Continuity — search before building:** Check `docs/superpowers/specs/`, `docs/superpowers/plans/`, `docs/product-review.md`, and `git log` before designing or coding. Extend existing modules and specs — never create competing parallel engines, schedulers, or UIs ("the doubles").
2. **Single Audio Clock & Context:**
   - `TransportContext` is the sole owner of `Tone.Transport.start/stop`.
   - `getAudioContext()` (`client/src/lib/audioContext.ts`) is the single shared `AudioContext`.
   - Never add unnecessary always-running `ConstantSourceNode`s, `OscillatorNode`s, or `ConvolverNode`s (render-thread budget).
   - Quiet never means off: mixer level `0` or Mute must mute at the mix layer, never disable a generator via `set*Volume(0)`.
3. **Hostile-input discipline:** Any user-controlled text or storage value flowing into HTML/meta tags, SQL, shell/ffmpeg, redirects, AI prompts, or `localStorage` must be escaped/validated, size-bounded, whitelisted, and owner-scoped, with a hostile-input unit test.
4. **Target vs. Shipped:** State the best-practice target first. Record any deferred gap in [`docs/product-review.md`](docs/product-review.md) under *Target vs. Shipped* and verify with unit tests (`npm run test:unit`) + typecheck (`npm run check`).

---

## 3. CodedSwitch:Astute Desktop Bridge Status — PROVEN & PARKED

The Python local audio bridge (`D:\Codedswitch-Astute` + branch `astute/stage2-web-bridge`) proved sub-10ms WebSocket MIDI streaming in June 2026 and is **PARKED** per [`docs/NORTH_STAR.md`](docs/NORTH_STAR.md#L84-L90).
- **Do NOT merge or build hybrid Python bridge code on `main`** (`origin/main` auto-deploys to Railway).
- If the user explicitly asks to resume desktop bridge work later, switch to `astute/stage2-web-bridge` first and keep `VITE_ENABLE_DESKTOP_BRIDGE` default-off (`false`).
