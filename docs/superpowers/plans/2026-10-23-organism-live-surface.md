# Organism Live Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Organism Command Center with the "Organism Live" surface from the user's Claude Design, wired to the real Organism engine, with no duplicate UI left behind.

**Architecture:** A new React surface in `client/src/features/organism/live/` renders the design exactly (Modernist tokens, inline styles from the reference). A pure `liveModel.ts` maps engine state to view values (tested). A small `performanceStream` store — the "one new pipe" the Band Rack spec already planned — carries scheduled notes to the visualizer and MIDI out. The few missing engine controls are thin setters over nodes that already exist. The old Command Center is deleted, not hidden.

**Tech Stack:** React 18, TypeScript, Tone.js 15, Vitest, existing Organism providers.

**Spec:** `new design for organism/design_handoff_organism_live/README.md` (layout, tokens, behaviour — authoritative) + `Organism Live.dc.html` (reference implementation of every interaction). Context: `docs/superpowers/specs/2026-07-11-organism-as-playable-instrument-design.md` § "Organism Live".

## Global Constraints

- Visual system exactly as README §Design tokens: ground `#f3f2f2`, ink `#201e1d`, accent `#ec3013`, accent deep `#a8200c`, muted `#5e5a58`, track `#e0dddc`, hover `#fbe1dc`, beat line `#e3e0df`, bar line `#c9c5c3`; Archivo 400–800; 2px ink rules; radius 0; no shadows; labels flush left.
- Copy is verbatim from the reference HTML (e.g. "Dormant. Press Wake to start the organism.", "Live system · CodedSwitch", "MIXER · INSTRUMENT LAYERS").
- The demo's Web Audio engine (`ensureCtx`, `kick()`, `pad()`…) is NOT ported. Every control calls the real Organism.
- **No new always-running audio nodes** (no ConstantSource/Oscillator/Convolver). Effects reuse: master `hiCut` + `saturator` (`mix/channels/MasterBus.ts`), chord/melody `reverbSend`, melody `delaySend`.
- **Quiet never means off:** a strip level of 0 or Mute uses a mix-level mute; never call `setXVolume(0)` (it disables the generator).
- One swing source: any swing control writes through the existing `swingForSubGenre` path, never a second swing value.
- UI throttled ~12 Hz from `useOrganismPhysics()`; visualizer on `requestAnimationFrame`; nothing on the audio thread.
- Scenes persist in localStorage **keyed by the signed-in user id**, read/write in try/catch, payload shape-validated on read.
- Keep the existing `O` shortcut (`UnifiedStudioWorkspace.tsx:2533`).

## Review Focus

1. **Controls before the engine exists** (`orchestrator`/`mixEngine` null before first Wake): every handler must no-op, not throw. → Task 3 test.
2. **Guest locked** (`isGuestLocked`): Wake and all controls disabled, guest overlays still shown on `/organism`. → Task 6 test.
3. **Mute + Solo together**: muted strip stays silent when another is soloed and after un-solo; un-mute restores. → Task 2 test.
4. **Hostile scene storage** (another user's key, malformed JSON, out-of-range numbers): ignored, defaults used. → Task 3 test.
5. **Tap with 1–2 taps / taps >2.5 s apart**: no BPM change; result always clamped 60–180. → Task 3 test.

---

### Task 1: Performance stream (the one note pipe)

**Files:**
- Create: `client/src/organism/performance/performanceStream.ts`
- Modify: the note-scheduling callbacks in `generators/DrumGenerator.ts`, `BassGenerator.ts`, `ChordGenerator.ts`, `MelodyGenerator.ts` (one `emitNote` call beside each `trigger*` call); texture emits a level event once per beat from `TextureGenerator.ts`.
- Test: `client/src/organism/performance/__tests__/performanceStream.test.ts`

**Interfaces:**
- Produces:
  - `type PerfRole = 'drum' | 'bass' | 'chord' | 'melody' | 'texture'`
  - `interface PerfNote { role: PerfRole; time: number /* AudioContext seconds */; dur: number; midi: number | null; vel: number; drum?: 'kick' | 'snare' | 'hat' | 'perc' }`
  - `emitNote(n: PerfNote): void`, `subscribe(fn: (n: PerfNote) => void): () => void`, `recentNotes(sinceTime: number): readonly PerfNote[]`, `clearStream(): void`
- Ring buffer capped at **2048** notes, pruned older than 6 s on emit. A store, NOT window events (Band Rack spec).

- [ ] **Step 1: Write failing tests**: `recentNotes` returns only notes with `time >= since`; buffer never exceeds 2048 after 10 000 emits; `subscribe` receives each note and its unsubscribe stops delivery; a subscriber that throws does not stop other subscribers.
- [ ] **Step 2: Run** `npx vitest run client/src/organism/performance` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the store; then add the emit calls in the four generators (time = the scheduled `time` arg Tone passes, already in context seconds; drum `drum` field from the instrument).
- [ ] **Step 4: Run** the test plus `npx vitest run client/src/organism/generators` — Expected: PASS, no generator test regressions.
- [ ] **Step 5: Commit** `feat(organism): performance stream — one pipe for scheduled notes`

### Task 2: The missing engine controls (thin setters on existing nodes)

**Files:**
- Modify: `client/src/organism/mix/channels/ChannelStrip.ts` (user-mute flag combined with solo-mute), `mix/MixEngine.ts`, `mix/channels/MasterBus.ts`, `generators/ChordGenerator.ts`, `generators/MelodyGenerator.ts`, `generators/GeneratorOrchestrator.ts`
- Test: `client/src/organism/mix/__tests__/liveControls.test.ts`

**Interfaces (Produces):**
- `MixEngine.setChannelMuted(role: MixRole, muted: boolean): void`; `MixEngine.getMutedRoles(): MixRole[]` — strip audible iff `!userMuted && !soloMuted`.
- `MixEngine.setMasterDrive(amount01: number): void` → existing `saturator.distortion = amount01 * 0.6`, `wet = amount01 > 0 ? 1 : 0`.
- `MixEngine.setMasterFilter(cutoff01: number): void` → existing `hiCut.frequency = 250 * 2 ** (cutoff01 * 6.3)` Hz (the reference's mapping; 1.0 ≈ 19.7 kHz).
- `GeneratorOrchestrator.setReverbAmount(amount01: number): void` → chord + melody `reverbSend.gain` = tuned default × (amount01 / 0.3) (0.3 = the design default → unity).
- `GeneratorOrchestrator.setDelayAmount(amount01: number): void` → melody `delaySend.gain` = tuned default × (amount01 / 0.2).
- `GeneratorOrchestrator.setKeyScale(root: number, intervals: number[]): void` → routes to the existing `setDetectedScale(root, intervals)`.

- [ ] **Step 1: Write failing tests**: mute A, solo B → A silent; un-solo → A still silent; un-mute → A audible. `setMasterFilter(1)` ≈ 19 700 Hz, `(0)` = 250 Hz. `setReverbAmount(0.3)` leaves sends at their tuned defaults; `(0)` sets them to 0. Inputs outside 0–1 are clamped. Count of `ConstantSourceNode`/`OscillatorNode`/`ConvolverNode` constructions is unchanged by any setter (mock Tone, assert constructors not called).
- [ ] **Step 2: Run** `npx vitest run client/src/organism/mix` — Expected: FAIL.
- [ ] **Step 3: Implement** the setters above.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(organism): live controls — mute, master drive/filter, reverb/delay amount, key/scale`

### Task 3: `liveModel.ts` — pure view logic

**Files:**
- Create: `client/src/features/organism/live/liveModel.ts`
- Test: `client/src/features/organism/live/__tests__/liveModel.test.ts`

**Interfaces (Produces):**
- `stateCells(o: OState, running: boolean)` → 4 `{ n, label, tone: 'current' | 'passed' | 'idle' }` (README §3).
- `SECTION_CELLS = ['Intro','Verse','Hook','Breakdown','Drop']`; `sectionIndex(engineSection: string): number` with map `intro→0, verse→1, build→2, hook→2, breakdown→3, drop→4, outro→-1, none→-1`.
- `voiceLabel(micOn: boolean, voiceActive: boolean): 'Active' | 'Waiting' | 'Mic off'`.
- `chordLabel(ev: ChordEvent | null): string` (`'—'` when null).
- `tapTempo(taps: number[], now: number): { taps: number[]; bpm: number | null }` — keep taps within 2 500 ms, bpm from ≥3 taps, clamped 60–180.
- `levelToMultiplier(level01: number): number` = `Math.max(0.01, level01 * 2)` (0.5 = unity; never 0).
- `type LiveScene = { name; mode; bpm; root; scale; swing; density; mutation; levels: Record<PerfRole, number>; master; fx: { reverb; delay; drive; cutoff } }`; `DEFAULT_SCENES` = A Cypher (heat), B Night drive (ice), C Back room (smoke), D Sunrise (glow); `loadScenes(userId: string | null, storage: Pick<Storage,'getItem'>): LiveScene[]`, `saveScenes(userId, scenes, storage)` — key `organism-live-scenes:${userId}`; guests use defaults only, never write.
- `MODE_CELLS`: Heat 142 F Minor, Ice 88 D Dorian, Smoke 84 A Minor pent., Gravel 96 E Phrygian, Glow 104 C Lydian (from the reference `MODES`).
- `STYLE_OPTIONS`: All 8 rap styles from `client/src/organism/generators/rap/rapStyles.ts` (`boom-bap`, `aftermath`, `west-coast`, `trap`, `dirty-south`, `drill`, `detroit`, `lo-fi`) plus existing non-rap sub-genres, exposed right alongside Key/Scale (and synced on Mode selection) so the performer can dial every rap style directly as required by `design_handoff_organism_live/README.md` §6.

- [ ] **Step 1: Write failing tests** for each function, including Review Focus 1 (handlers built with a null engine do not throw), 4 (`loadScenes` with another user's key, `"{bad json"`, `bpm: 9999` → defaults) and 5 (`tapTempo` with 2 taps → `bpm: null`; 3 taps 100 ms apart → 180; 3 taps 2 s apart → 60 after clamp).
- [ ] **Step 2: Run** `npx vitest run client/src/features/organism/live` — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(organism): Organism Live view model`

### Task 4: The surface UI

**Files:**
- Create: `client/src/features/organism/live/OrganismLive.tsx` (layout + header + strips), `LiveVisualizer.tsx` (canvas), `LiveMixer.tsx`, `LiveLowerBand.tsx` (rules, effects, scenes, MIDI·recording), `LiveArchitecture.tsx` (static), `liveTokens.ts` (the colours/type above as constants).
- Test: `client/src/features/organism/live/__tests__/OrganismLive.test.tsx`

**Interfaces:**
- Consumes: `useOrganismSafe()`, `useOrganismPhysics()`, Task 1 `recentNotes`/`subscribe`, Task 2 setters, Task 3 model.
- Control → engine mapping (exact):
  - Wake/Sleep → `start()` / `stop()`; Listen → `setInputSource(micOn ? 'auto' : 'mic')`; Record → `startRecording()` / `stopRecording()`, actions in MIDI · Recording = `downloadSession(lastSavedSession)`, **Send to MIX** (`persistAudioUrl` + `sendToProject` for beat + vocal + captured MIDI notes so takes remain editable per North Star #2 & K1/K3), **Export MIDI** (`downloadMidi()`), and **Share session** (`shareSession`).
  - Tempo slider/Tap → `orchestrator.setBpm(bpm)`; Key/Scale → `orchestrator.setKeyScale(root, SCALES[scale])` (SCALES table from the reference); Style select → `orchestrator.setSubGenre(style)` + style default BPM/key/scale/swing from `RAP_STYLES` when a rap style is picked.
  - Mode → `physicsEngine.lockMode(OrganismMode.X)` (same call the old UI used) + that mode's BPM/key/scale/drive/rap-style defaults (`heat→trap`, `ice→lo-fi`, `smoke→boom-bap`, `gravel→aftermath`, `glow→west-coast`).
  - Strip level → `setDrumsVolume|setBassVolume|setChordVolume|setMelodyVolume|setTextureVolume(levelToMultiplier(v))`; Master → `mixEngine.setMasterGainDb(20*log10(max(0.001,v/0.8)))`; Mute → `setChannelMuted`; Solo (exclusive, click again clears) → `mixEngine.soloChannel`; optional per-strip voice selector (`setOrganismInstrument`) on Bass, Chords, Melody, Texture.
  - Swing → existing swing path (see Global Constraints); Density → `setHatDensity(v*2)`; Mutation rate → `orchestrator.setMelodyEvolveLoops` (the existing melody-evolve system, 0 = locked); Mutate now → `reimagine()`; motif readout = last 16 melody steps from `recentNotes`, scale-degree numbers, `·` for rests.
  - Effects → Task 2 setters; Scenes → Task 3 load/save + apply every field above; any manual change clears the active scene.
  - Connect MIDI → `setInputSource('midi')`; MIDI out → `navigator.requestMIDIAccess()` + `subscribe` melody→ch 1, bass→ch 2.
  - Audience view → local UI state only.
  - Header STATE / state strip → `organismState.current` (`OState`); CHORD → `chordLabel(orchestrator.getCurrentChord())`; VOICE → `voiceLabel(inputSource === 'mic', physicsState.voiceActive)`; Physics rows → `physicsState.{bounce, swing, pocket, presence, density}`; strip meters → `meterReading.channels[role]`, Master meter → `meterReading.masterPeakDb` (both already ~15 fps from `useOrganismPhysics()`; no extra polling).
- Visualizer: README §5 exactly (5 lanes, 92 px gutter, 4 s window, beat/bar lines from `currentBpm`, red for events < 120 ms old, texture band at 18 % opacity).

- [ ] **Step 1: Write failing tests** (RTL, mocked contexts): Wake calls `start`; Sleep label + ink fill when running; clicking Solo twice clears it; Mute never calls a `set*Volume` with 0; Audience view hides the mixer and shows the three giant cells; guest-locked disables Wake (Review Focus 2).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** to the reference HTML, cell by cell.
- [ ] **Step 4: Run** — Expected: PASS; `npx tsc --noEmit -p .` clean.
- [ ] **Step 5: Commit** `feat(organism): Organism Live surface`

### Task 5: Swap it in, delete the old one

**Files:**
- Modify: `client/src/components/studio/surfaces/MakeSurface.tsx`, `client/src/features/organism/OrganismGuestPage.tsx` (render `OrganismLive`; keep `GuestTrialBanner`, `TalkToOrganismCoach`, `GuestLockOverlay`; `WowLiveConsole` duplicates the new header/meters → delete it).
- Delete: `client/src/features/organism/OrganismCommandCenter.tsx` and every component/test imported **only** by it (verify each with `grep -rn` before deleting).
- Test: existing suites + `npx tsc`.

- [ ] **Step 1:** List CC-only imports; record in the commit message what UI is intentionally dropped (see "Dropped controls" below).
- [ ] **Step 2:** Swap mounts, delete files.
- [ ] **Step 3: Run** `npx tsc --noEmit -p .`, `npm run lint`, `npm run test:unit` — Expected: all clean/pass.
- [ ] **Step 4: Commit** `refactor(organism): Organism Live replaces the Command Center`

### Task 6: Verify the right way

- [ ] **Step 1:** Click through on localhost (dev server **only with the user's OK — it runs migrations against prod**) or on prod after deploy: every control, both views, guest `/organism` locked and unlocked.
- [ ] **Step 2:** Measure the audio thread (method from 2026-10-23: `AudioOutputDevice` thread CPU, started-source census) before/after — no increase.
- [ ] **Step 3:** User plays it. Record result and any gaps in `docs/product-review.md` Target vs. Shipped.

## Reconciled controls (kept vs. dropped when replacing Command Center)

- **Kept inside the Modernist surface (no North Star or product-review regressions):**
  - Rap Style selector (`RAP_STYLES` from `design_handoff_rap_beats/rapStyles.ts`) alongside Key/Scale + synced with Mode cells (README §6).
  - Per-strip instrument voice pickers (`Auto` + `INSTRUMENT_PERFORMERS` per role) inside each pitched mixer strip.
  - Post-take actions in `MIDI · RECORDING`: Download `.webm`, **Send to MIX** (uploads beat + vocal + sends captured MIDI notes to `projectInbox` — preserves North Star #2 and review fixes K1/K3/K7), **Export MIDI**, and **Share** (`/p/:id` public session link — preserves review fix S3).
  - `Song Mode` enabled automatically when Organism Live mounts so the 5-cell Section strip advances through Intro / Verse / Hook / Breakdown / Drop.
- **Dropped legacy clutter:** Vibe Command box, old preset grid, Count-In / Sound Trigger start buttons, beat seed pin, Playing Style sub-pickers, duplicate input-source pills (Listen + Connect MIDI cover them), legacy feature toggle matrix, Build a Track, and WOW Live Console overlay. Engine capabilities remain intact via Astutely / CSBL / MCP hands.

## Known gaps vs. the design

- The arranger has no `hook` section yet; "Hook" lights on `build` until rap-beats step 8 adds a real hook.
- The demo's sound is its rule set, which lands through `design_handoff_rap_beats` (separate plan), not this one.
