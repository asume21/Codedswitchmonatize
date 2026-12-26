# Freeplay Generators — Design Spec

**Date:** 2026-07-02
**Status:** Approved direction (user approved Approach A this session)
**Continues:** the 2026-06-12 freeplay decision (recorded in auto-memory
`project_organism_timing_groove_issue`) — designed then, never built. This spec is
the buildable version. Related: `2026-06-18-conductor-directs-the-band.md` (the
Conductor contract this design rides on). This spec does NOT replace it.

---

## 1. Problem (the user's words)

> "It sounds like no one knows what the hell they are supposed to be playing …
> the styles in the app are some of the issue … it feels like these are just
> looped over and over."

The user pointed at the PLAYING STYLE dropdowns (Chords: Block Chord / Rolled /
Alberti / Strum…, Melody articulations, Bass articulations). Diagnosis, confirmed
in code:

- **Drums** read fixed 4-bar authored patterns from `DrumPatternLibrary.ts` and
  loop them until a pattern swap.
- **Bass** reads authored pattern builders from `BassPatternLibrary.ts`
  (per-`BassBehavior`), looped, rebuilt on chord change.
- **Chords** apply ONE named technique (`currentTechniqueId`) to every chord hit.
- **Melody is the only improviser** (`MelodyGenerator.generatePhrase`) — and it is
  consistently the layer the user says feels alive.

So three of four players are literally "reading the same sheet of paper on
repeat." Variation historically came from *swapping* patterns/techniques — the
style churn that was (correctly) gated off in June. Result: stable but looped.

## 2. The already-made decision this implements (2026-06-12)

- **Improvisation lives in the GENERATORS, not the Conductor.** The Conductor
  INFORMS (key, live chord + real quality/intervals, groove/swing, harmonic
  rhythm) but never writes notes.
- Each player improvises **within its instrument idiom**. The MelodyGenerator
  engine is the working template.
- Per-generator **switch**: freeplay vs authored style. Authored styles stay
  available; freeplay is the alternative.
- Proof case: the bass minor-pentatonic bug — improvising was never the problem;
  improvising against MISSING information was. `setBassChordQuality` fixed it by
  feeding the real 3rd/7th. Freeplay builds on that same information channel.

## 3. Goals / non-goals

**Goals**
1. Bass, drums, and chords each get a freeplay engine that generates its own part
   live from Conductor-supplied harmony + shared groove.
2. The band coheres: one swing source, bass anchored to the kick, chords comping
   around the backbeat, all parts aligned to the 4-bar chord cycle.
3. Repetition that DEVELOPS: each section commits to a rhythmic motif and varies
   it — never re-roll every bar. (Hard-won lesson: repetition IS the rhyme;
   killing it made things worse.)
4. Styles/articulation dropdowns remain as the authored alternative; existing
   articulations get REUSED as decorations on improvised notes.

**Non-goals**
- No LLM/composer writing notes (rejected 2026-06-12; also credits-constrained).
- No changes to MelodyGenerator's improviser (it's the template, not a patient).
- No new arrangement brain, no new mix paths, no changes to Loop Packs / Loops
  Mode / ACE stems. **Do not create parallel systems — extend the generators.**
- No new swing source. Use `swingForSubGenre` / `swingTime` only.

## 4. Architecture

New folder: `client/src/organism/generators/freeplay/` containing **pure,
unit-testable functions** (no Tone.js imports, no side effects):

```
freeplay/
  BassImproviser.ts    — buildFreeplayBassNotes(ctx): ScheduledBassNote[]
  DrumImproviser.ts    — buildFreeplayDrumHits(ctx): DrumHit[]
  ChordImproviser.ts   — buildFreeplayCompPlan(ctx): CompEvent[]
  motif.ts             — shared rhythmic-motif commit/develop helpers
  types.ts             — FreeplayContext types
```

Each generator gets a `freeplayEnabled: boolean` flag (default **ON** — this is
the professional-sound bet; authored styles are the opt-out) and branches inside
its EXISTING rebuild path:

- `BassGenerator.rebuildPart()` (BassGenerator.ts:606): when freeplay, call
  `buildFreeplayBassNotes` instead of the `BassPatternLibrary` builder. The
  returned notes flow through the SAME quantize/Part/emit pipeline.
- `DrumGenerator`: orchestrator already feeds patterns via
  `loadGeneratedPattern(hits, force)` (DrumGenerator.ts:368). Freeplay generates
  `DrumHit[]` and feeds the SAME entry point — section-density thinning,
  swing, and event emission all keep working untouched.
- `ChordGenerator`: in the part-build path where `getTechnique(currentTechniqueId)`
  is applied (ChordGenerator.ts:641), freeplay instead expands the comp plan's
  rhythm/inversion events. Voicing STILL comes from `getConductor().currentVoicing()`.

**Scheduling rule (non-negotiable, from `project_organism_silence_audio_routing`):**
all Part event times in TICKS-based grid via the existing `quantizeGridTime` /
`swingTime` helpers. Never schedule in seconds.

### 4.1 FreeplayContext (what the Conductor/orchestrator supplies)

```ts
interface FreeplayContext {
  rootMidi: number            // bass register root, from conductor voicing
  chordIntervals: number[]    // real quality — the setBassChordQuality channel
  bars: number                // phrase length in bars (align to 4-bar chord cycle)
  swing: number               // swingForSubGenre(subGenre) — the ONE source
  subGenre: HipHopSubGenre    // idiom skeleton selection
  energy: number              // 0..1 from section arc
  density: number             // 0..1 from section arc
  sectionName: string         // 'intro' | 'verse' | 'build' | 'drop' | ...
  motifSeed: number           // per-section seed — same seed = same motif family
  kickTimes16ths: number[]    // drum kick anchor positions (for bass glue)
  rng: () => number           // seeded RNG so improvisers are TESTABLE
}
```

`rng` is a seeded generator (tiny mulberry32 inline — no dependency). Purity +
seeded RNG means a budget model can verify every improviser with plain vitest
assertions, no audio needed.

### 4.2 Motif discipline (`motif.ts`)

- On section change, commit ONE rhythmic motif per instrument (derived from
  `motifSeed`): a 1-bar rhythm mask (which 16th slots fire).
- A phrase = 4 bars: bar 1 = motif, bar 2 = motif, bar 3 = variation (ONE
  operation: add a note / drop a note / shift one onset by a 16th), bar 4 =
  motif + fill/turnaround. (A-A-A'-A+fill — the boom-bap/trap norm.)
- Variation ops are drawn from `rng`, bounded: never change more than 25% of the
  motif's onsets in one phrase.
- Mirrors `MelodyGenerator`'s committed-motif rule (MelodyGenerator.ts:110-116).

### 4.3 Bass freeplay (`BassImproviser.ts`) — Phase 1

- **Pitch pool:** root, and chord tones from `chordIntervals` (3rd/5th/7th when
  present), octave-below root; passing tones only as approach notes into a chord
  tone on a weak 16th.
- **Rhythm:** anchored to `kickTimes16ths` — ≥60% of bass onsets land ON or one
  16th after a kick (the bass-locks-to-kick glue). Remaining onsets from the
  committed motif mask.
- **Idiom by sub-genre:** boom-bap = short quarter/8th notes, root-heavy, ghost
  8ths; trap/drill = long 808 sustains with occasional slides (reuse existing
  slide targets logic); west-coast = walking approach into bar 1 of each chord.
- **Register:** clamp MIDI 33–48 (same as `bassRootFromMidi`).
- **Integration:** `BassGenerator` gains `setKickAnchors(times: number[])`; the
  orchestrator pushes `drum.rawHits` kick positions after every drum pattern
  load. Rebuild stays deferred to `processFrame` (the `conductorChordDirty`
  pattern — NEVER rebuild inside the chord-change callback; audible drift,
  BassGenerator.ts:265-268).

### 4.4 Drum freeplay (`DrumImproviser.ts`) — Phase 2

- **Skeleton stays authored:** a `SKELETONS` table per sub-genre defines the
  IMMUTABLE kick/snare anchors (e.g. boom-bap: snare on 2 and 4; trap: snare on
  3). Boom-bap must still sound boom-bap — freeplay drums improvise AROUND the
  backbone, never move it.
- **Improvised layers:** extra kicks (syncopated, from motif mask), hat pattern
  (density from `density` × energy; occasional triplet/32nd rolls reusing
  `hit32ndRoll`/`hitTripletRoll` from DrumPatternLibrary), ghost snares
  (velocity < 0.3), fill in bar 4 (intensity from `energy`).
- **Velocity:** humanized per hit (existing `hv()` helper).
- **Integration:** orchestrator calls `buildFreeplayDrumHits` wherever it
  currently selects a library pattern, then feeds `loadGeneratedPattern`.
  Regenerate per 4-bar phrase (a NEW variation each phrase, same skeleton+motif).

### 4.5 Chord freeplay (`ChordImproviser.ts`) — Phase 3

- **Notes:** always the Conductor's `currentVoicing()` — freeplay chooses WHEN
  and HOW, never WHAT pitches.
- **Rhythm:** comp mask from motif — e.g. anticipations (hit on the "and" before
  the downbeat), sustained pads on low energy, stabs on high energy; leave space
  where the snare backbeat lands.
- **How:** each comp event tagged with a technique-style rendering (block /
  rolled / stab) chosen by energy — REUSING the existing technique note-expansion
  helpers rather than duplicating strum code (the humanized micro-strum from
  fc2ed540 stays the block renderer).

## 5. UI (minimal, in the existing PLAYING STYLE panel)

- Chords / Melody / Bass dropdowns each get a first entry: **“Freeplay
  (improvise)”**. Selecting any named style switches that player to authored
  mode (exact current behavior). Melody's dropdown: "Freeplay" simply maps to
  its existing improviser default — no engine change.
- Drums (no dropdown today): add one **Freeplay** toggle pill in the DRUMS
  section of `OrganismCommandCenter.tsx`.
- **AUTO buttons / AUTO SHIFTS apply only in authored mode** — in freeplay they
  are disabled (grayed) for that row. No other UI additions.
- Provider: `freeplay` state per generator in `OrganismProvider` →
  orchestrator setters `setFreeplay(generator, enabled)` with
  `markAsOverride`-style semantics matching `setTechnique`.

## 6. Timing baseline & verification (do FIRST, and per phase)

The user also reports "timing feels off." Before any freeplay code:

1. Run the app, start the Organism (boom-bap preset), capture ~20s with
   `mcp__webear__capture_audio` → `mcp__webear__analyze_audio` (FREE DSP — no
   credits). Record peak/RMS, clipping %, band energy, onset stats.
   **Known trap:** BPM/onset-jitter metrics are unreliable on swung sparse
   material (it once locked 148 onto a 90bpm boom-bap; "jitter" measures swing).
   Use them directionally; the user's ears are the gate.
2. If clipping > ~1%: the known suspects are the `toDestination()` paths that
   bypass MasterBus's limiter (`MelodicLoopPlayer.ts`, `AceStemLayer.ts`,
   `ExpressiveEngine.ts`) — fix is routing them into the master bus, NOT
   turning volumes down.
3. After EACH phase: re-capture, compare, and get the user's by-ear verdict
   before starting the next phase. Never push to main unverified (pushes deploy
   to production).

**Unit verification (free, per phase):** vitest tests on the pure improvisers —
seeded ctx in ⇒ exact notes out. Assert: pitch pool ⊆ chord tones, kick-anchor
ratio, motif stability across bars 1-2, bounded variation in bar 3, skeleton
immutability for drums, comp-avoids-backbeat for chords. `npm run check` +
`npm run test:unit` green before each commit.

## 7. Build order

| Phase | What | Why this order |
|---|---|---|
| 0 | WebEar baseline capture + timing check | Measurement before change (house rule) |
| 1 | Bass freeplay + kick anchors | Smallest lift (chord quality already piped), biggest glue win |
| 2 | Drum freeplay | The beat itself; skeleton table keeps genre identity |
| 3 | Chord freeplay | Depends on comp-vs-backbeat info from 1–2 |
| 4 | UI switches | Each engine defaults ON in code as its phase lands (that's how it gets ear-verified); the UI phase adds the per-player opt-out |

Each phase = separate commit(s), by-ear gate before the next. Baseline commit
for all of this: `fc2ed540`.

## 8. Risks

- **Freeplay sounds random** → the motif discipline (§4.2) is the mitigation;
  if a phase still feels aimless, tighten variation bounds — do not add more
  randomness sources.
- **CPU** — improvisers are pure array math regenerated once per 4-bar phrase;
  negligible vs. the existing per-frame physics.
- **Doubles trap** — improvisers must be called FROM the existing rebuild paths.
  If an implementation finds itself creating a new Part-scheduling pipeline or a
  second swing table, STOP: that's the anti-pattern this repo fights.

---

## 9. Producer-quality caps (2026-07-03) — continues this spec

Full-pipeline audit after freeplay landed ("why isn't it producer level?").
The note-writing layer was sound; the caps were downstream. All fixed on
`claude/organism-producer-beats-r7o9a7`:

**Delivery-chain bugs (the big ones):**
1. **Open hats never fired in freeplay** — `resolveVoice` splits open/closed at
   velocity 0.55; freeplay hats maxed at 0.48. Fixed two ways: the improviser
   now writes deliberate open-hat accents (vel 0.68 on chosen off-beat 8ths),
   and the kit resolves the voice from the PRE-duck pattern velocity so a
   kick-duck can't flip an open hat closed (`trigger(..., voiceVelocity)`).
2. **Double hat attenuation** — `rebuildPart` multiplied pattern velocities by
   `hatCyclicPattern` [1.0, 0.4, …] on top of the improviser's own shaping
   (0.22 × 0.4 → inaudible). Removed; pattern sources own velocity.
3. **Linear velocity→gain** buried the feel layer. `velocityToGain()` in
   SampledDrumKit: floor 0.12 + power curve 1.35 — ghosts audible, accents keep
   contrast.
4. **"Parallel compression" was serial** — drums+bass ran THROUGH the 4:1 bus
   comp (no dry path): four compressors in series, no thwack, pumping 808.
   MixEngine now wires true NY parallel: dry `drumBus → bandMaster` plus a
   crushed copy (-24/6:1/3ms) blended at 0.45 underneath.
5. **Blanket 18ms Haas** on melody+chords+texture comb-filtered everything in
   mono. Haas now applies to texture only; melody/chords place via panners.
6. **Sample truncation** — VOICE_DURATION cut kick tails at 0.65s / open hat at
   0.5s. Lengthened (kick 1.1s, open hat 0.85s); closed hat stays 0.08s.
7. **Level ceiling** — Flow capped drums at 0.78 with no makeup gain anywhere;
   raised to 0.88 (master -9 dB + -0.3 dBFS WaveShaper ceiling absorb it).

**Musical upgrades:**
8. **2-bar kick cycle** — SKELETONS gained `kicksB`; bar B answers bar A
   (identity genres — jersey club, reggaeton dembow, chill — keep A = B). The
   1-bar kick loop ×4 was the strongest remaining "it's looped" signal.
9. **Fill rotation** — snare-run / kick-stutter / cut (silence) / perc-run,
   drawn per phrase, instead of the same ascending snare run forever.
10. **Motif-driven 16th hat infill** — committed off-16th slots per section
    (was a per-slot coin flip = noise, contradicting §4.2).
11. **Groove template** — DrumGenerator's lazy-snare/hat-shuffle jitter was
    `Math.random()` per event; now seeded per-slot offsets stable across bars
    and rebuilds (MPC-style pocket), seeded per physics mode.
12. **Snare+clap layering** — backbeat snares (vel ≥ 0.75) stack the clap at
    0.55× under the snare; claps are layer-only, no more random round-robin
    snare/clap alternation.
13. **Key tuning** — new pure `pitchDetect.ts` (autocorrelation, 25–200 Hz,
    tail-weighted, octave-error guard). Kicks retune onto the Conductor's key
    root via playbackRate (≤ ±3 st, cached off-thread); Real808BassSampler
    measures its sample's true fundamental and keys the sampler on the DETECTED
    root instead of trusting `rootNote || 'C1'` metadata.

**Deferred:** arrangement "moments" (pre-drop silence, risers, filter moves) —
that's arrangement writing, a separate design; kick layering (sub+punch+top
stacks) — needs curated layer-compatible sample sets.

**Verification:** vitest green (freeplay + pitchDetect suites, 598 total),
`npm run check` clean. WebEar capture + by-ear gate still required before this
merges — same §6 rule as every phase.

---

## 10. Melodic-side pass + session variety (2026-07-03, same day)

By-ear verdict on §9 in production: "almost but not there" — mix/loudness feel
+ still repetitive, **melodic side worst**. Second pass:

1. **Chord comping was a 1-bar loop** hitting the same 3 slots every bar of a
   section. `buildFreeplayCompPlan` now plans multi-bar: bar 1 states the
   section motif, last bar develops it (bounded variation + mid-bar push on the
   and-of-2, slot 6 — same-voicing, chord-boundary-safe unlike the removed
   next-voicing anticipation). ChordGenerator freeplay loops 2 bars.
2. **Width restored properly** — §9 removed the melody-bus Haas outright,
   leaving keys/lead a dry mono blob in the centre. A slow mostly-dry stereo
   chorus (0.5 Hz / 3.5 ms / depth 0.35 / wet 0.25, spread 180) now sits on the
   melody+chord bus: modulated width, no static mono comb.
3. **Freeplay seed contract** (`freeplay/utils.ts`) — user's rule, verbatim:
   *"each time I use that preset it should be different — unless I have a seed."*
   Every freeplay seed was a deterministic string hash + a counter starting at
   0, so each fresh app load improvised the IDENTICAL beat per preset.
   Now: `rerollSessionSalt()` draws a fresh random salt on EVERY organism
   start (new beat per start, not just per page load), all freeplay counters
   zero on start, and `setFreeplaySeed(n)` (exported + attached to `window`,
   seed logged to console on each start) pins the salt so the same preset
   replays the same beat exactly; `setFreeplaySeed(null)` unpins. Purity
   preserved: the salt never enters the improvisers, tests pass explicit rngs.

Still open if the melodic side needs more: chord instrument choice per
sub-genre (GM soundfont defaults read dated), melody/chord call-and-response,
arrangement moments (§9 deferred list).

---

## 11. Band awareness — "make sure they all are aware of each other" (2026-07-03)

User's direction after §10. Awareness map at that point:

| Channel | Existed? |
|---|---|
| One swing source for all players | ✅ (June) |
| One voicing source (Conductor) for bass/chords/melody | ✅ (June) |
| Bass hears the kick (`setKickAnchors`, ≥60% onsets locked) | ✅ (§4.3) |
| Chords avoid the SNARE backbeat | ✅ (§4.5) |
| Chords hear the KICK | ❌ — `kickTimes16ths: []`, chords were deaf |
| Chord cycle phase-locked to the band's bars | ❌ — part started unaligned |

Fixed:
1. Orchestrator pushes the same kick anchors to `chord.setKickAnchors()` it
   already pushes to bass (both `buildDrumHits` and the mutate path).
2. `buildFreeplayCompPlan` drops any comp slot that lands ON a kick (downbeat
   exempt — chord+kick on beat 1 is the head-nod). The dev-bar push dodges
   kicks via neighbours. Empty-plan guard: at minimum the downbeat anchor
   survives, so harmony never vanishes on kick-heavy patterns.
3. Chord part starts with `livePartStartOffset(startAt, loopBars)` — the
   statement/development cycle stays phase-locked to the band's bar count like
   drums (4) and bass (4) already were.

Plus the §10 seed contract got its UI: 🎲 Beat Seed panel in the Command
Center (current seed display, PINNED/RANDOM toggle, seed input).

Deeper awareness still on the table (own design pass): melody↔chords
call-and-response, fill-aware comping (all followers thin out under the bar-4
drum fill), shared micro-timing pocket (bass/chords riding the drums' groove
template offsets).

## 12. Intentional bass expression (2026-07-29) — continues §11

User's direction: *"these are the types of thing its missing to really achieve fire
beats and they have to be **intentional**"* and *"i dont want random every note i
want construction and substance with every note."*

The distinction this section exists to enforce. Same gesture, two architectures:

| | Cause | Reads as |
|---|---|---|
| **Mood-driven** (what we had) | `physics.mode` / `physics.pocket` drifted | weather — nothing decided it |
| **Intentional** (target) | the phrase is turning over; the section is building | a decision |

So: no per-note randomness, and no lick library picked by dice. Both were explicitly
rejected, and `BassImproviser.ts:48` records that an earlier "motif bass" was pulled
for sounding busy. Randomness stays drawn ONCE per phrase (§9), repetition WITHIN a
section stays the point, variety lives BETWEEN sections.

### 12.1 The device the user described

*"a bass line hits and holds and then its as if someone took a slider and turned it
up or down and the bass changes"* — that is the 808 slide: a held note whose PITCH
glides to a new pitch with no re-attack. Already built (`shouldEnableSlide`,
`getPortamentoTime`, `glideRate` 150ms), but it only ever fired on trap/drill chord
changes.

### 12.2 Shipped

1. **Stopped discarding two tuned slide times.** `shouldEnableSlide()` returned true
   only for `Slide808`, but `getPortamentoTime()` carries hand-tuned values for
   `WestCoast` (0.04) and `Phonk` (0.08) and returns 0 by default for everyone else.
   `BassGenerator.generateNotes` gated on the former (`slideActive ? portTime : 0`),
   so a g-funk bass could never do the slide that defines g-funk bass.
   `getPortamentoTime` is the authority — the gate is gone. (`f164febd`)
   Note `state.bass.slideEnabled` (`MusicalState.ts:79`) is WRITE-ONLY — written by
   `MusicalDirector.ts:247`, read nowhere. Dead state; nothing else gates the slide.

2. **Turnaround pickup — the loop turns OVER instead of restarting.** §4.3 already
   cleared slots 12-15 of the final holding bar so the turnaround breathes. That gap
   now takes one 16th of the fifth BELOW the root, which portamento glides up into
   the returning downbeat. The gesture is caused by the phrase ending — intentional,
   not mood.
   Three constraints it must respect, two of them found by tests that failed when
   this was first added:
   - the fifth (`root - 5`), never a chromatic approach tone — a leading tone
     resolves into a NEW root, but a turnaround returns to the SAME one, so it would
     clash and would break the chord-tone invariant;
   - `barSlots.length < 3` — the bass onset cap exists so it LEAVES ROOM, and that
     room is where the vocal sits. A flourish must never be the note that crowds it;
   - not on a `drop` — there the 808 SUSTAINS. A drop lands by holding, not fidgeting.

### 12.3 Still on the table

- **Slide down on phrase release** — so a phrase breathes out instead of stopping.
- **Tone follows the section, not the mood.** `getBassFilterCutoff(physics.mode,
  physics.pocket)` is mood-driven; filter should open across a build and close at the
  turnaround. `getBassFilterCutoffFromSubGenre()` already exists and has never been
  called.
- **Bass dodges the lead.** `ctx.leadBusy16ths` is delivered and unused by
  `BassImproviser`; `ChordImproviser` already dodges. Same channel, never wired.
- **Section energy.** `ctx.energy` is delivered and unused — no build across a
  section.

Corrected while writing this, so it is not "fixed" again later: the bass is NOT deaf
to the kick. All four improvisers build onsets from the shared `getSongCell`, so
bass/drums lock through the cell (`9a76dd1b`). `ctx.kickTimes16ths` is populated but
unread — redundant plumbing, not a missed signal. §11's ✅ is correct.

### 12.4 Slides on the recorded 808 (2026-12-23)

12.1's "already built" was only true of the synth. The recorded 808 ignored
`setPortamento`, and the synth bass's default ornament skipped the slide code too.

- Slides are written by `BassImproviser`, not triggered by overlap: trap and drill hold
  the last hit of bars 2 and 4 and bend it at 16th 14 (`homeSlide`) to the next root, or
  to the fifth/octave when the harmony holds. If the last hit is too late to hold, it
  slides INTO that hit instead. Drill adds one glide to the fifth mid-bar.
- The target is drawn once per section, so it returns in the same spot every loop.
- `Real808BassSampler` is monophonic: a new hit cuts the ringing one.

### 12.5 The loop brief (user, 2026-12-23)

Beats hold together but are not boring; the loop repeats, so it has to be good enough
to repeat: it bounces, pulls back to the 1, has a short hummable lead with rests, asks
and answers, feels played with the SAME feel each time, leaves room for the voice, and
has one standout sound. Change mostly by dropping parts out and back; small touches at
4/8 bars, bigger ones at 8/16 with a hint first; nothing new gets busy while someone
raps. Build: make several loops, score them, play the best, hold it. The score must
rate the reference beats high first, otherwise fix the score.

**Shipped (2026-12-24):** `loopPicker.ts` writes 24 loops for the rap styles, scores them
with `loopScore.ts` and starts on one of the best. The score passes the reference check.
Not yet heard by the user. Gaps: the "Loop score" row in `docs/product-review.md`.

**Shipped (2026-12-25):** the small touches. `freeplay/riffForm.ts` plays the held two-bar
riff through a 16-bar form: new ending at 4 and 12, answer drops out at 8, climbs at 16.
Gaps: the "The lead changes" row in `docs/product-review.md`.

## 13. Hold the Part, mutate it in place — stop the build/teardown/rebuild crackle (2026-08-03)

User's words: *"why does it always have to build tear down and rebuild all the time
cant it just build hold that state while i use and then drop when down or save."*
Reported symptom: the beat plays ~1 second, then **crackles and cuts out** — but
**plays fine when the tab is backgrounded**.

The instinct is correct, and the code already admits the problem:
- `GeneratorOrchestrator.ts:400` — the 5 generators *"dispose + create Tone.Parts …
  floods the audio scheduler and **causes crackling**"* (band-aided by a 50/120/180ms
  stagger, not fixed).
- `OrganismProvider.tsx:880` — per-frame work is *"per-frame CPU that contributes to
  the **crackle/cutout on busy machines**."*

### 13.1 Root cause

Foreground-only is the tell: Web Audio runs on its own thread, so the sound never
needed the tab visible. What needs the tab visible is the ~43fps input→physics→state
loop; when it runs full-speed it (a) burns main-thread CPU and (b) fires state
transitions, and **every transition/chord/sub-genre/section change disposes the
generator's `Tone.Part` and creates a new one** (`BassGenerator.rebuildPart`:
`this.part = new Tone.Part(...)`; `stopPart`: `stop() + dispose()`). Bursts of
Part dispose/create starve the audio render thread → crackle → the graph gives out.
Hide the tab → the loop throttles → the storm stops → clean playback.

### 13.2 The fix — build once, hold, mutate

The Part is **already a looping 4-bar Part** (`part.loop = true; part.loopEnd = '4m'`)
and its callback reads live state at FIRE time (`this.currentPocket`,
`getActiveVoice()`), so on a "rebuild" **only the events change** — never the callback,
never the Part. So:

- **Shared helper on `GeneratorBase`:** `updatePartEvents(part, events)` = `part.clear()`
  then `part.add(e)` for each event. No dispose, no re-`start`.
- **`rebuildPart` splits:**
  - *First build* (no Part, or Part was dropped on stop): `new Tone.Part(cb, events)`,
    set `loop`/`loopEnd`, `start(getLivePartStart(...))` — the **one** grid-aligned start.
  - *Every later rebuild:* `updatePartEvents(this.part, events)` — the Part keeps
    looping; the new pattern lands at the next loop iteration.
- **Drop when done:** `stopPart()` still `stop()+dispose()`s and nulls the Part on real
  stop / dispose / entering loop-mode, so the next real start rebuilds cleanly.
- **Deleted for free:** the `livePartStartOffset` phase-alignment hack ("continue from
  the current bar, don't restart at 0") is unnecessary once the Part never restarts —
  it keeps its own running timeline. A whole class of "restarted in the middle" bugs
  goes away.
- **Kept:** the chord-change **dirty-flag deferral** to `processFrame` (never mutate
  from inside an audio-thread callback) and the rebuild throttle. Both correct.
- **Untouched this pass:** the loop-player machinery (already clean — double-buffered,
  gain-ramped) and the orchestrator's 50/120/180ms stagger. The stagger's *reason*
  disappears; remove it only after all five generators are converted.

### 13.3 Build order (proof-first, per the risk history)

This is the engine that caused "starts then silence" twice
([[project_organism_silence_audio_routing]]), so **one generator, verified by ear,
before the rest:**

1. **`BassGenerator` only.** Add `updatePartEvents` to `GeneratorBase`; split
   `rebuildPart` into first-build vs mutate. Extend the Tone test-mock if it lacks
   `Part.clear`/`Part.add`.
2. **Verify** (§13.4). Only then:
3. Roll the identical mechanical change to `Drum`, `Chord`, `Melody`, `Texture`
   generators — one at a time, each re-verified.
4. Remove the now-pointless orchestrator stagger.

### 13.4 Acceptance

- **By ear (the real test):** bass plays in auto, **tab focused**, 30s+ with **no
  crackle and no cutout**; a chord/behavior change still **audibly** updates the line
  (proves `clear()/add()` actually swapped the events).
- **Tests green:** existing `BassGenerator.*` suites pass; extend the Tone mock as needed.
- **Rollback:** one file per step — trivial to revert if a step regresses.

### 13.5 Risk

`clear()`+`add()` on a looping Part lands the new events at the next loop boundary;
an event added "in the past" of the current iteration is skipped (harmless — better
than today's dispose/restart glitch). If a live capture later shows a seam at the
mutation point, batch the swap to a bar boundary via the existing dirty-flag path.

---

## 14. The comp plays a FIGURE it commits to (2026-08-04) — continues §11

> "it doesn't sound like a chord, it sounds like a note with no place"
> "the spacing doesn't work … those notes almost seem to just randomly play whenever"

### 14.1 What was measured (not inferred)

A probe built the real comp plan (`buildFreeplayCompPlan`) for a boom-bap verse
and printed the onset slots per bar:

```
bar 0: [0, 3, 14]     bar 2: [0, 3, 5, 14]
bar 1: [0, 3]         bar 3: [0, 3, 5]
```

Identical across four consecutive phrases, and essentially unchanged when the
melody's busy slots move. So the placement is **stable but arbitrary** — the
"keeps changing" hypothesis was wrong.

Map the slots (16 per bar, 4 per beat): 0 = beat 1, **4 = beat 2**, 8 = beat 3,
**12 = beat 4**. `BACKBEAT = new Set([4, 12])` is hard-excluded at every
selection site, and beat 3 never gets picked. So the comp plays the downbeat and
then **never plays a beat again** — what remains are slots 3 and 5, the
sixteenths immediately before and after beat 2. It lands a 16th away from the
strongest beat in the bar, every bar, and never on it.

That is the mechanical consequence of **subtractive placement**: the rhythm is
generated by exclusion (`!BACKBEAT.has(s) && !collides(s) && leadRoom(bar, s)`,
filling `cell.gaps`), so the part is whatever the kick, the backbeat and the
melody didn't want. A rhythm that is a by-product of four avoid-rules cannot
sound intentional regardless of note quality or sample quality.

Separately, the chord has no **anatomy**. `conductor/voicing.ts` returns
`{ bass, inner, guideTones }`. `ChordGenerator` reads only `.inner` (lines 600,
659, 686, 876). **`voicing().bass` has zero call sites in the codebase** — the
engine computes the correct bass note for every chord and nothing has ever
played it. `guideTones` (the 3rd and 7th, the notes that define the chord) are
read only by `MelodyGenerator`. The keys play a middle cluster with no bottom and
no designated top: "a note with no place".

### 14.2 Design

**1. Comp figures, not leftovers.** A small per-style vocabulary of real comp
rhythms. The chord picks ONE per section — seeded like the drum lock
(`drumSectionSeedKey`), so it is stable for the section — and plays it every bar.
Boom-bap: backbeat stabs. Trap: downbeat + a push into the change. Soul/lo-fi:
offbeat 8ths. `BACKBEAT` stops being a prohibition and becomes a **target** for
the styles built on it.

Avoidance demotes to a **tiebreaker**: a figure hit colliding with a kick shifts
one sixteenth or drops for that bar. It never regenerates the rhythm. The figure
survives.

**2. Voicing anatomy.** Play the `bass` note the engine already computes, OR go
deliberately rootless and let the guide tones imply it — a per-style choice, not
an accident. Give the top voice slightly more velocity so it sings.

### 14.3 Acceptance

- Probe test: the figure is identical across bars and phrases; it lands on the
  style's target slots; a kick collision moves ONE hit, not the bar.
- By ear: a soloed chord capture reads as a part someone is playing.

### 14.4 Risk (state it plainly)

This makes the comp MORE repetitive — the opposite direction from the variety
work reverted in `a70e576e`. That is deliberate: the user's model is that a beat
is locked loops and repetition IS the point, and a figure you can predict is what
makes a comp sound intentional. It is also the assumption most likely to be
wrong, so it gets judged by ear before anything is built on top of it.

Scope: chords only. Not melody, not drums. Hook ownership (§15, later) waits
until an instrument can hold a figure at all.

### 14.5 Correction to §13.5

§13.5 said an event added "in the past" of the current loop iteration is "skipped
(harmless)". **That was wrong and it cost a day.** `updatePartEvents` runs on
every rebuild — every 900ms for the bass (`MIN_REBUILD_INTERVAL_MS`) against a
`'4m'` Part (~10s at 96 BPM) — so the schedule was wiped ~10x per loop and a note
only sounded if it happened to fall between two wipes. Measured live: bass
channel at `-inf` while the generator reported `on:true` / gain 0.95. Fixed in
`f678ca5f` by skipping the swap when the events are unchanged (they usually are —
these are locked loops).

### 14.6 Repetition tolerance is PER-ROLE (2026-08-04, from the user's Groove Pad use)

> "when I played one of the loops in the app and it's a leading loop, usually I
> can only stand to play it for 2 trips … then I have to change it"

Measured from real use, not theory. It resolves the tension that has caused two
reverts:

| role                | repetition tolerance                                  |
|---------------------|-------------------------------------------------------|
| drums, bass, comp   | effectively infinite — this is the BED, repetition IS the point |
| lead / hook         | **~2 passes**, then it must move                      |

`a70e576e` and the sameness complaints came from applying ONE repetition policy
to all four players. There is no single policy. The bed locks; the thing on top
has a ~2-cycle shelf life.

Consequence for §15 (hook ownership): whoever owns the hook inherits the 2-pass
rule. Chords as SUPPORT keep the locked figure built in §14; chords as the HOOK
must move every ~2 cycles. So the owner choice is not cosmetic — it changes that
instrument's repetition contract, and the contract must follow the role rather
than the instrument.
