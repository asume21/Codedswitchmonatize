# CodedSwitch — Product Review (part by part)

Started 2026-10-07. For each part: what it does, how it works, how the popular
tools do it, what we're missing, and bugs. Visual/chrome issues live in
[`ui-ux-audit.md`](ui-ux-audit.md) — not repeated here.

Order: 1 MIX · 2 MAKE · 3 ASTUTELY · 4 LIBRARY · 5 SHARE · 6 Front door & money
· 7 Side tools · 8 Server/infra.

Severity: 🔴 loses user work / broken promise · 🟠 feature doesn't do what it says
· 🟡 rough edge · 💡 missed opportunity.

---

## 1. MIX — Beat Lab, Piano Roll, Arrangement, Mixer

**Views** (`UnifiedStudioWorkspace.tsx`): arrangement, beat-lab, piano-roll,
mixer, multitrack, lyrics, audio-tools, song-uploader (+ code-to-music, ai-studio).
Plus 12 pop-out windows (`WindowManagerContext.tsx` → `StudioWindowRenderer.tsx`).

### What's strong
- **Mixer** (`ProfessionalMixer`) is genuinely wired to the engine: per-channel
  EQ, send/return buses, sidechain, solo/mute, meters, master spectrum.
- **Piano roll** got a 13-fix cold audit 2026-08-29 (fractional steps, per-track
  undo, MIDI import/export, voice stealing) — not re-audited here.
- Browser autosave + 10 rolling checkpoints exist; MIDI controller support exists.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| M1 | 🔴 | **Projects never save to the account.** File→Save = `localStorage` + a downloaded `.json`; File→Open = pick a `.json` from disk. No server call. Different computer / cleared browser = work gone. | `UnifiedStudioWorkspace.tsx:2491` `handleSaveProject` |
| M2 | 🔴 | **`/api/projects` does not exist on the server** — never has (checked git history; not a routes-split regression). The Project Manager window's save/list/load all call it → 404. `projects` table exists in `shared/schema.ts`. | `lib/projectManager.ts:233-305` |
| M3 | 🔴 | **Saving is Pro-only.** `requirePro("save")` — free users can't save at all; only the 24h browser autosave protects them. | `UnifiedStudioWorkspace.tsx:2492` |
| M4 | 🔴 | **Recorded takes die on reload.** Takes are stored as `blob:` URLs (live only for the tab). Saved/autosaved projects come back with silent audio tracks. Same for any other `createObjectURL` audio put on a track. | `lib/timelineRecorder.ts:254` → `handleWindowTakeReady` |
| M5 | 🟠 | **6 of 12 pop-out windows get no data.** The single render site passes none of their props: Automation, Effects Chain, Clip Editor, MIDI Editor, Sample Slicer, Project Manager (`onProjectLoaded`). They open empty and edits go to `() => {}`. | `UnifiedStudioWorkspace.tsx:3368` |
| M6 | 🟠 | **13 of 15 automation params do nothing.** Lane dropdown offers reverb/delay/filter/EQ/comp/distortion; playback applies only volume + pan. | `AutomationLane.tsx:29`, `DawArrangementView.tsx:587` |
| M7 | 🟠 | **"Export stems" exports one MIDI file**, not per-track audio. Built a `midiTracks` list then ignored it; audio tracks excluded. | `DawArrangementView.tsx:263` |
| M8 | 🟡 | Automation applied from a React effect per playhead tick → stepped values (zipper noise on fast fades). Should schedule `AudioParam` ramps ahead. | `DawArrangementView.tsx:588` |
| M9 | 🟡 | **Two timelines (a "double").** Arrangement (`DawArrangementView`) and Multitrack (`MasterMultiTrackPlayer`, 191 KB) each have their own clips/export/bounce. The "AI song production" workflow preset opens Multitrack. | `UnifiedStudioWorkspace.tsx:222, 4393, 4583` |
| M10 | 🟡 | **Two automation systems** — window `AutomationLaneEditor` + `automationEngine` (read/write/touch/latch) vs the arrangement's `AutomationLane`. Only the second reaches audio. | M5/M6 |
| M11 | 🟡 | Mobile layout has no branch for `multitrack` / `audio-tools` → blank screen. | `UnifiedStudioWorkspace.tsx:3301-3330` |
| M12 | 🟡 | Autosave writes a full project copy ×11 to `localStorage` every 30s; quota errors are swallowed silently (`catch {}`), so autosave can stop with no warning. | `UnifiedStudioWorkspace.tsx:2403-2430` |

### How the popular tools do it (BandLab, Soundtrap, FL Studio, Ableton, GarageBand)
- **Cloud save is the baseline** for browser DAWs (BandLab, Soundtrap): free,
  automatic, cross-device, with **version history**. We have none of that (M1-M3).
- **Audio stems + mixdown export** (WAV per track, WAV/MP3 master) — standard.
- **Automation of any knob** with smooth curves — standard in every DAW.
- **Real-time collaboration / invite a collaborator** — BandLab's & Soundtrap's
  headline feature. We have presence (`PresenceProvider`) and `jamSessions` routes
  but no shared project to collaborate *on* — blocked by M1/M2.
- **Loop/sample browser drag-to-timeline**, **templates**, **comping takes**.

### 💡 Missed opportunities
- **Cloud projects unlock half the roadmap**: collaboration, "continue on phone",
  sharing a work-in-progress to SHARE, Astutely working on a saved song.
- **Save as a free hook, not a paywall** — every competitor saves for free;
  gating save is the likeliest reason a free user never returns. Gate storage
  size / project count instead.
- **Organism capture → arrangement** is a unique feature none of the competitors
  have; it's worth making it the front door of MIX.

---

## 2. MAKE — Organism, vocal booth, takes, lyrics

**Layout** (`surfaces/MakeSurface.tsx`): `OrganismCommandCenter` (left) +
`StudioVocalRecorder` "Vocal Booth" + Booth Status (right). How the Organism
*sounds* is out of scope here (ear-tested elsewhere — see memory); this is
about the product loop: perform → keep it → take it somewhere.

### What's strong
- Mic capture is set up right for voice: echo cancel / noise suppression / AGC
  all **off**, no pinned sample rate, shared `AudioContext`, count-in, latency
  offset, input monitoring.
- The Organism take recorder captures **beat + vocal as separate blobs** —
  exactly the raw material for a mixed song.
- MIDI capture writes to a **persisted global store** (`useStudioStore`) — the
  right pattern; it survives surface switches.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| K1 | 🔴 | **Takes and captures never reach MIX.** Both "Send to arrangement" (`organism:take-ready`) and session capture (`organism:snapshot-ready`) are delivered by window **events**; the only listeners live in `UnifiedStudioWorkspace` (MIX), which `StudioShell` **unmounts** while you're on MAKE — and the Organism only mounts on MAKE. Events fire into nothing, no error, no toast. Capture data does sit in the store, but nothing reads `getActiveSnapshot()` on MIX mount. | `OrganismCommandCenter.tsx:427`, `OrganismProvider.tsx:2534`, `organismToStudioBridge.ts:193`, listeners `UnifiedStudioWorkspace.tsx:1585,1640`, `StudioShell.tsx:154` |
| K2 | 🔴 | **Switching surface wipes every booth take.** Takes live in component `useState`; `StudioShell` renders surfaces with a `switch`, so leaving MAKE unmounts it. No warning. | `MakeSurface.tsx:37`, `StudioVocalRecorder.tsx` |
| K3 | 🟠 | **Send to arrangement drops your vocal.** The Organism take has `vocalUrl`, but the handler only forwards the beat `audioUrl`. | `OrganismCommandCenter.tsx:427-431` |
| K4 | 🟠 | **Two recorders on one screen (a "double").** Vocal Booth (`StudioVocalRecorder`: count-in, latency, monitor — but can only *download*) vs the Organism take recorder (beat+vocal, can send). Neither does the whole job. | `MakeSurface.tsx:145`, `OrganismCommandCenter.tsx:406` |
| K5 | 🟠 | **`/lyric-lab` redirects to MAKE, which has no lyrics.** Lyric Lab is only mounted inside MIX. CLAUDE.md says MAKE is its primary home. | `App.tsx:406`, `UnifiedStudioWorkspace.tsx:4528` |
| K6 | 🟡 | Booth "Download" gives the dry vocal alone — no way to get beat + vocal as one file from MAKE. | `StudioVocalRecorder.tsx:576` |
| K7 | 🟡 | All takes are `blob:` URLs (same as M4) — even if K1 is fixed they die on reload unless uploaded. | `OrganismCommandCenter.tsx:418-419` |

### How the popular tools do it (Rapchat, Voloco, BandLab, Smule)
- **Record over a beat → instantly a finished, mixed song** (vocal preset applied,
  beat + vocal bounced) → **one-tap share**. That loop is the whole product for
  rap/vocal apps.
- **Vocal presets / auto-pitch** on the take (Voloco, BandLab AutoPitch) —
  reverb, EQ, compression, tuning in one tap.
- **Lyrics on screen while you record** (teleprompter) + rhyme help.
- **Punch-in / pick the best take / comp** — standard in BandLab.

### 💡 Missed opportunities
- **Nobody else has a band that follows your voice.** The Organism is the moat —
  but the loop *after* the performance (keep it, mix it, share it) is broken by
  K1-K3, so the moat never turns into a song.
- **One "Keep this" button**: take = beat stem + vocal stem + MIDI capture,
  uploaded, landed in MIX as 3 tracks, playable from SHARE. Every piece exists
  except the plumbing.
- **Lyrics beside the booth** (Lyric Lab already exists; it's on the wrong surface).

---

## 3. ASTUTELY — the AI cockpit

**Layout** (`surfaces/AstutelySurface.tsx`): Copilot sidebar (`AIAssistant`) +
tabs Brain · Generate (loop, bass, vocal melody) · Arrange · Mix/Master
(`AIMasteringCard` + `AIStemSeparation`) · Tools (`AudioToolsPage`) · Codebeat.

### What's strong
- **Stem separation** lands stems as real tracks via `useTracks().addTrack` —
  the one Astutely tool whose output survives leaving the surface.
- **Real auto-master exists** (`POST /api/songs/auto-master`, credit-metered,
  returns an MP3) — mounted correctly after the routes split.
- **Loop generator** uses a mailbox: `localStorage['astutely-generated']`, read by
  the piano roll on mount (≤5 min) — so it *does* reach MIX.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| A1 | 🔴 | **Bass line "Sent to Piano Roll" goes nowhere.** Event-only (`astutely:generated` + `navigateToTab`); every listener is inside MIX, unmounted on this surface. The toast still says it worked and the page doesn't move. Same root cause as K1. | `AIBassGenerator.tsx:347-356` |
| A2 | 🟠 | **"Apply full arrangement" does nothing but reports success** ("N sections applied to M tracks"). Surface doesn't pass `onApplyArrangement`; `arrangement:applyFull` / `applySection` events have **zero** listeners anywhere. | `AIArrangementBuilder.tsx:163-178`, `AstutelySurface.tsx:310` |
| A3 | 🟠 | **Arranger doesn't arrange.** "Apply section" mutes/sets volume on whole tracks project-wide — nothing is placed on the timeline over bars, so a song shape can't be built from it. | `AstutelySurface.tsx:314-318` |
| A4 | 🟠 | **Generated vocal melody is a dead end.** "Add to Piano Roll" only renders when `onApplyMelody` is passed; the surface doesn't pass it, so the button never appears. | `AIVocalMelody.tsx:283`, `AstutelySurface.tsx:303` |
| A5 | 🟠 | **"Master" doesn't master.** The Master button / Mix-Master tab open `AIMasteringCard`: sends live meter numbers (not audio) to an LLM for text advice; with nothing playing the server substitutes invented defaults (`peakLevel \|\| -3`, `rmsLevel \|\| -12`). Real mastering is hidden in **Tools**. | `AIMasteringCard.tsx:69`, `mixing.ts:245-262`, `AstutelySurface.tsx:179` |
| A6 | 🟡 | **Three assistants, two chat backends (a "double").** Cockpit sidebar mounts `AIAssistant` (`/api/assistant/chat`, 4 action hooks); `AstutelyChatbot` — the one CLAUDE.md names as Astutely — uses `/api/ai/chat` and can generate lyrics/melody/songs (24 action hooks); `FloatingAIAssistant` is a third. The cockpit shows the weakest. | `AstutelySurface.tsx:204` |
| A7 | 🟡 | Loop mailbox holds only the **latest** loop and expires after 5 min — generate three, go to MIX, get one. | `AILoopGenerator.tsx:231`, `VerticalPianoRoll.tsx:914` |
| A8 | 🟡 | Commit `3e905111` ("real auto-master endpoint") contains no server change — the endpoint arrived with the routes split. History is misleading, code is fine. | git |

### How the popular tools do it (Suno, Udio, LANDR, BandLab, iZotope)
- **Suno/Udio**: prompt → full song with vocals in one step; extend / remix /
  replace section; **stems download**.
- **LANDR / BandLab Mastering**: upload or bounce → **mastered file back** with
  style presets (warm/balanced/open) + loudness target + **A/B preview**. Never advice-only.
- **BandLab SongStarter**: AI idea → it's **in your project as tracks**, immediately editable.
- **iZotope Neutron/Ozone "assistant"**: listens to the *actual audio* and sets
  real plugin moves you can tweak — advice is attached to knobs, not paragraphs.

### 💡 Missed opportunities
- **"Master my song" one button**: bounce the arrangement (`bounceMaster` exists)
  → `/api/songs/auto-master` → A/B player → "use this". All parts exist; they're
  on different tabs.
- **AI output → tracks, always.** One shared "send to project" path (TrackStore,
  like stem separation already does) instead of events — fixes A1/A4/A7 and K1.
- **Arranger that writes the timeline**: the AI already returns sections with
  `startBar`/`endBar` + per-track states — that's enough to lay out clips.
- **The Organism + Astutely pairing** (a live band + an AI producer that edits what
  it played) is unique; nobody else has both halves.

---

## 4. LIBRARY — samples, packs, "my stuff"

**Layout**: the LIBRARY surface mounts only `pages/sample-library.tsx` — a
search + category grid over the stock catalog (`GET /api/sample-library` →
`audio/samples/index.json`), with ▶ preview and ＋ add. CLAUDE.md says Song
Uploader and saved beats/projects live here too — **they don't**.

### What's strong
- Real catalog shipped in git (1,519 WAVs), served by our own route; preview
  works (the `window.Audio` kill-switch patch only *tracks* elements).
- `/api/melodies` is a correct per-user backend (auth + list + create).
- Generated packs persist audio properly since the Aug 19-20 Replicate fixes.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| L1 | 🟡 | ~~No auth on `POST /api/packs/save`~~ **Retracted** — the route has no route-level `requireAuth()`, but the global `requireAuthExcept` gate (`server/index.ts:426`) covers it (`/api/packs` isn't allowlisted). Real issue is L3: the handler never records `req.userId`. | `server/routes/library.ts:44` |
| L2 | 🟠 | **＋ "Add sample" does nothing.** Fires `sample-library:add-sample` + writes `sessionStorage.pendingSamples`; **nothing** listens to or reads either. Toast says "ready to use in studio". | `pages/sample-library.tsx:133-163` |
| L3 | 🟠 | **Saved packs are write-only.** `sample_packs` has **no user column** and there is **no list endpoint** — "Saved to library" packs can never be found again, by anyone. | `shared/schema.ts:277`, `library.ts:44` |
| L4 | 🟠 | **No "my stuff" anywhere in LIBRARY.** Uploaded songs (`/api/songs`) are listed in 6 other places (Song Uploader in MIX, 2 assistants, Multitrack, Playlist Manager, dashboard) but not here. Saved melodies have a working API that **no client calls**. | `StudioShell.tsx:178`, `library.ts:10-28` |
| L5 | 🟡 | **20% of the catalog is dead.** `index.json` lists 1,896 samples; 378 files don't exist — macOS AppleDouble junk (`kick_._e808_bd[long]-01.wav`) that was deleted without regenerating the index. Previews of those fail. | `audio/samples/index.json` |
| L6 | 🟡 | **46% of samples are "other"** (880/1,896) — category browse is mostly one bucket. No BPM/key metadata on anything. | `index.json` |
| L7 | 🟡 | Renders all ~1,900 cards at once, no paging/virtualization; one preview at a time via `new Audio()` (not routed through the shared `AudioContext`, so not in project tempo/key). | `sample-library.tsx:263` |
| L8 | 🟡 | **Four library-ish backends** (`/api/samples`, `/api/sample-library`, `/api/loops`, `/api/packs`) plus a `LoopLibrary` buried in Beat Lab — a "double" to consolidate. | `server/routes.ts:76-127` |

### How the popular tools do it (Splice, BandLab Sounds, Loopcloud, FL browser)
- **Filter by BPM, key, instrument, genre, one-shot vs loop**; **waveform** on every row.
- **Preview in your project's tempo and key** (Splice, Loopcloud) — hear it *in* the song.
- **Drag straight onto the timeline** / one-click "add as track".
- **"Similar sounds"** search from any sample.
- **One "My Library"**: likes, uploads, recordings, generated stuff — all in one place.

### 💡 Missed opportunities
- **We own audio analysis** (WebEar / `audioAnalysis` routes): run it over the
  catalog once → real BPM/key/instrument tags, kill the "other" bucket, and power
  "similar sounds". Splice charges for exactly that.
- **"My Library" = takes + captures + uploads + packs + melodies**, all already
  stored or storable — it's the natural home for the MAKE "Keep this" output (K1).
- **Add-to-project via TrackStore** — the same single "send to project" path
  proposed in part 3 fixes L2 for free.

---

## 5. SHARE — Social Hub, public songs, lyric video

**Layout** (`surfaces/ShareSurface.tsx`): two tabs — Social Hub
(`pages/social-hub.tsx`, 1.4k lines) and Lyric Video Maker. Public song page
`/s/:id` (`pages/public-song.tsx`). Backend: 28 routes in `server/routes/social.ts`
(feed, posts, follow, DMs, discover, collab invites, platform connects).

### What's strong
- **Auth is sound**: global `requireAuthExcept` gate (`server/index.ts:426`) +
  per-handler `req.userId` checks; only `/api/social/feed/public` is open.
- **Organism session share persists** the audio to `/objects/organism-sessions/`
  (the Railway volume) with BPM/key/DNA, and the feed has a dedicated card.
- **Public song page** uses `navigator.share`; the blog uses real Twitter/Facebook
  intents; internal posting to the CodedSwitch feed works.
- A broad social backend exists (follows, DMs, collab invites) — more than most
  music tools ship.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| S1 | 🟠 | **"Connect Twitter/Instagram/YouTube" is fake.** Client sends only `{platform}`; server stores a "connection" with no token; UI says "Connected! twitter linked to your account". No OAuth, and nothing ever posts to those platforms. | `social-hub.tsx:390-395`, `social.ts:384-412` |
| S2 | 🟠 | **Quick Share buttons connect instead of share.** "Share Beat / Melody / Project" call `connectMutation.mutate(platform)` — nothing is shared; toast says "Connected!". | `social-hub.tsx:488-491` |
| S3 | 🟠 | **Shared Organism sessions have no link of their own.** `postUrl` is always `/social-hub`; you can't send someone *your freestyle*. | `social.ts:325-328` |
| S4 | 🟠 | **Shared song links look generic.** Only `/codebeat` gets per-page Open Graph tags; `/s/:id` shows the site title + `logo.svg` — and SVG `og:image` doesn't render on X/Facebook/iMessage, so links show **no image**. | `server/index.prod.ts:470-560`, `client/index.html:32` |
| S5 | 🟡 | `share-project` / `collab-invite` reference projects that don't exist server-side (M2); they disagree on ID type (`z.string()` vs `z.number()`) and `share-project` never checks you own the project. | `social.ts:116, 614` |
| S6 | 🟡 | Organism session cards render as a black `<video>` box — `.webm` is matched as video, but sessions are audio-only `.webm`. | `social-hub.tsx:68-69` |
| S7 | 🟡 | Site-wide meta description promises "Free online DAW with **real-time collaboration**" — save is Pro-only (M3) and there's no collaboration. | `client/index.html:28` |

### How the popular tools do it (SoundCloud, BandLab, TikTok/IG, Audiomack)
- **Every track gets a public page + short link** with a rich preview card
  (cover art, title, artist, inline player on X/Discord).
- **Export to vertical video** for TikTok/Reels/Shorts (waveform/lyrics + cover) —
  how music actually spreads now. Direct posting uses each platform's official API.
- **BandLab Fork / remix** — open someone's track as a project and make your own.
- **Plays, likes, comments (timestamped on the waveform)** as the feedback loop.

### 💡 Missed opportunities
- **Lyric Video Maker → TikTok/Reels** is already built and transcodes WebM→MP4
  (`server/routes.ts:120`). Pair it with an Organism session = "freestyle clip"
  in one tap — nobody else can make that clip.
- **Per-session public page** (`/s/organism/:id`) with real OG tags and a
  generated waveform PNG — every share becomes an ad for the Organism.
- **Replace fake connects with honest share intents** (X intent, Facebook sharer,
  `navigator.share`, download-for-TikTok) — no OAuth needed, and nothing lies.
- **"Remix this freestyle"**: a session already stores its DNA (`dna` JSON), which could
  seed the Organism toward the same groove for someone else (unverified how close).

---

## 6. Front door & money — landing, signup, pricing, credits, Stripe

**Funnel**: `/` landing → mostly `/organism` (60s guest demo) → `/signup` →
`/dashboard`. Pricing `/pricing` → `POST /api/credits/membership-checkout`
(subscriptions) or `/purchase-checkout` (credit packs) → Stripe → webhook
(`server/services/stripe.ts`). Credits: `server/services/credits.ts`.
**Prod snapshot (read-only, 2026-10-07): 17 users, 0 with a Stripe subscription;
the one "pro/active" account has no Stripe sub (owner/test).**

### What's strong
- **The webhook is production-grade**: signature verified, **event-ID dedup with
  claim/release**, async payments, invoice paid/failed, full subscription
  lifecycle, and **credit clawback on refunds and disputes**.
- **Checkout validates the Stripe price** (recurring vs one-time, currency) before
  creating a session; tier prices match the page ($9.99 / $29.99 / $79.99).
- **Credit packs match exactly** (100/$4.99, 500/$19.99, 1000/$34.99, 5000/$149.99);
  signup grant = 10, as advertised.
- **Owner/admin auth is careful**: constant-time owner-key compare with a length
  floor; dev auto-login is structurally impossible in production.
- The landing page leads with the **Organism demo** (5 CTAs) — the right hook.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| F1 | 🔴 | **Subscribers never get monthly credits.** Pricing promises 200 / 750 / 2,500 credits/mo + rollover; `grantMonthlyCredits` is only called by the owner-only admin endpoint — not by the webhook (`checkout.session.completed`, `invoice.paid`) or any scheduler. 0 affected today; **launch blocker** for the first subscriber. | `server/services/stripe.ts:240-289`, `services/credits.ts:244`, `routes/credits.ts:155` |
| F2 | 🟠 | **Page and server disagree on credit amounts.** Creator 200 (page) vs 300 (server); Pro 750 vs 1,000; Free "10 to start" vs a `FREE.monthlyCredits: 50` that's never granted. Whichever wins once F1 is fixed, one of them is lying. | `pricing.tsx:40-80`, `services/credits.ts:15-65` |
| F3 | 🟠 | **Free tier can make but not keep.** Client gates: `save` (M3), `export`, `ai` (the ASTUTELY sidebar copilot), `ai-chords`. A free user can't save, export, or talk to the cockpit assistant; credit-pack buyers who don't subscribe hit the same walls despite having credits. | `LicenseGuard.tsx`, `UnifiedStudioWorkspace.tsx:2492,2532`, `AIAssistant.tsx:273` |
| F4 | 🟠 | **Demo → signup drops momentum.** The guest just played the Organism; signup sends them to `/dashboard`, not back to `/studio/make`. | `signup.tsx:110,242` |
| F5 | 🟡 | **Onboarding is orphaned** — `/onboarding` (243 lines, ends in `/studio`) has a route but no link from anywhere. | `App.tsx:321` |
| F6 | 🟡 | **Five checkout endpoints (a "double")**: `/api/create-checkout`, `/api/create-checkout-session`, `/api/billing/create-checkout-session`, `/api/credits/purchase-checkout`, `/api/credits/membership-checkout`. Pricing uses the last two. | `routes/billing.ts:26-28` |
| F7 | 🟡 | Grant/refund admin checks also accept `req.userId === 'owner-user'` — fine today (only the owner key sets it), but a DB user with that literal id would be admin. | `routes/credits.ts:161,193` |

### How the popular tools do it (BandLab, Splice, Suno, LANDR)
- **BandLab: everything free** (save, export, collab, mastering preview) —
  monetizes via add-ons. **Suno**: free daily credits, paid = more credits +
  commercial rights. **Splice**: subscription = monthly credits that **arrive
  automatically** and roll over.
- The paywall sits on **volume and rights** (credits, storage, commercial use,
  stems/WAV quality), never on *keeping your own work*.
- After signup, users land **back in the thing they were trying** with their
  demo state preserved.

### 💡 Missed opportunities
- **Free daily/monthly credits** (Suno model) — the server already defines a
  FREE tier with `monthlyCredits: 50`; granting it gives free users a reason to
  come back daily.
- **Save free, gate volume** (projects count / storage) and **gate export
  quality** (MP3 free, WAV + stems paid) instead of gating save/export outright.
- **Carry the guest demo into the account**: the demo already captures session
  DNA — hand it to signup so the user's first studio screen *is* their demo groove.

---

## 7. Side tools — vulnerability scanner, Codebeat, voice convert

**Pages**: `/vulnerability-scanner`, `/codebeat` (+ ASTUTELY Codebeat tab),
`/voice-convert`. Prod snapshot (read-only): voice convert **13 done / 13 failed**
(all cloud mode, all by the owner account).

### What's strong
- **Codebeat is clean**: deterministic `analyzeCodeStructure → composeArrangementFromCode`,
  plan validated before returning, rate-limited (`aiLimiter`), no AI cost, safe
  to leave public. It also has the only custom OG preview (`/codebeat-og.png`).
- **Scanners take pasted code only** — no URL fetching, so no SSRF surface.
  `/api/vulnerability/scan` validates input (zod, 50k chars, language enum) and
  stores only the first 1,000 chars.
- **Voice convert is a real async job pipeline** (job table, queue, per-stage
  status, orphan recovery on restart, BYO-keys mode for zero credit cost).

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| T1 | 🟠 | **Failed voice conversions keep the user's credits.** Cloud mode deducts up front; the job queue marks failures (and restart orphans) `failed` with no refund — `refundCredits` is only reachable from the owner admin endpoint. Prod: 50% failure rate so far, all on the owner account, so 0 users harmed *yet*. | `voiceConvert.ts:79-91`, `services/jobQueue.ts:38-41,197` |
| T2 | 🟡 | Job rows record `credits_cost = 0` even when credits were deducted — the refund in T1 has nothing to read the amount from. | `voice_convert_jobs.credits_cost` |
| T3 | 🟠 | **Scanners are free, unlimited AI calls.** Neither scan route has `requireCredits` or `aiLimiter`; only the global 400 req / 15 min cap applies. `/api/security/scan` also has no input size check (10 MB body limit). | `vulnerability.ts:18`, `securityScan.ts:8` |
| T4 | 🟡 | **Two scanners (a "double").** Page → `/api/vulnerability/scan` (validated, saved to history); studio `VulnerabilityScanner` → `/api/security/scan` (unvalidated, client picks `aiProvider`, hard-codes `gpt-4`). | `pages/vulnerability-scanner.tsx:54`, `components/studio/VulnerabilityScanner.tsx:51` |
| T5 | 🟡 | **`POST /api/ai-provider/set` lets any logged-in user write global state** (`aiProviderManager` singleton, no userId). Inert today — nothing reads `getProvider` — but becomes a site-wide switch the moment anyone wires it up. No UI calls it. | `routes/aiOps.ts:89`, `services/aiProviderManager.ts:109-168` |

### How the popular tools do it
- **Scanners (Snyk, Semgrep, GitHub CodeQL)**: rule-based static analysis +
  repo/PR integration; AI is used to *explain/fix* findings, not to find them.
  Pasted-snippet LLM scanning is a demo, not a product.
- **Voice (Kits.ai, Voice-Swap, ElevenLabs)**: **credits are only consumed on
  success** (or auto-refunded on failure), with a free short preview first.
- **Code → music** has no real competitor — Codebeat is novel.

### 💡 Missed opportunities
- **Codebeat is the most shareable thing in the app** ("what does your code
  sound like?") and already has a public page + OG card. A "paste a GitHub file
  → shareable clip" loop is a developer-audience growth channel nobody else has.
- **Voice convert + MAKE booth**: convert a freestyle take into another voice
  right where it was recorded (the pipeline already takes a `sourceUrl`).
- **Scanner focus**: it's far from the music core. Either fold it into Codebeat's
  developer story or drop it — two half-maintained scanners cost more than one.

---

## 8. Server & infrastructure

**Build**: `esbuild.config.js` bundles **`server/index.prod.ts`** → `dist/index.cjs`
(Railway runs that). `server/index.ts` is dev-only (`npm run dev`).
**Baseline 2026-10-07**: `npm run check` clean; `npm run test:unit` **136 files /
1,075 tests pass**. Live `/api/health` → 200.

### What's strong
- **Routes split (`4fe75157`) is clean**: resolved all 46 mounts / 275 routes —
  **no METHOD+path defined in two files** (only the deliberate `/api/songs` +
  `/api` back-compat alias).
- **Entrypoints are now well aligned**: app-level `use/get` differ only where
  they should (prod serves the SPA + `/codebeat` OG; dev has Vite + a static
  `/api/samples`). Auth allowlists differ only by `/api/audio-debug` (dev, by
  design) and `/api/reference-beats` (prod whitelist entry; both entrypoints
  statically mount it ahead of auth when the folder exists). `/api/sample-profiles`
  is whitelisted in both entrypoints because it is a route, not a static mount.
- Reference beats (third-party "type beats") are gitignored → absent from the
  Railway build → the static mount is skipped in prod. ✔
- Global auth gate, 400/15 min limiter, 10 MB body cap, helmet, PG sessions.

### Findings

| # | Sev | Finding | Where |
|---|-----|---------|-------|
| D1 | 🔴 | **The public blog is broken in production.** `blog_posts` table doesn't exist; live `GET /api/blog/posts` → **500 "Failed to fetch blog posts"**. The blog page has no fallback → empty blog (SEO/landing links). `runMigrations` never creates it. | `server/routes/blog.ts:14`, `pages/blog.tsx:30` |
| D2 | 🟠 | **Jam tables have the old shape in prod.** 13 columns in `schema.ts` (`host_id`, `name`, `is_public`, `audio_url`…) don't exist; prod has an older design (`title`, `visibility`, `content_type`). `runMigrations` has the *new* DDL but uses `CREATE TABLE IF NOT EXISTS`, which skipped the existing table. 0 rows, so safe to recreate. | `server/migrations/runMigrations.ts:225-270` |
| D3 | 🟠 | **Root cause of every drift incident (Jul Social Hub, D1, D2): two schema sources.** Drizzle `shared/schema.ts` vs hand-written `runMigrations` SQL, and `IF NOT EXISTS` can never evolve a table. Nothing detects the gap. | `shared/schema.ts`, `runMigrations.ts` |
| D4 | 🟡 | Unknown paths under a *public* prefix (e.g. `GET /api/blog`) fall through to the SPA → **HTML with 200** instead of a JSON 404; clients parse HTML as success. | `server/index.prod.ts` `app.use("*")` |
| D5 | 🟡 | Stale line refs in the allowlist comment (`index.prod.ts:108` → mount is now at 205). | `index.prod.ts:395-399` |

### 💡 Missed opportunities
- **A schema drift check** (compare `schema.ts` tables/columns to
  `information_schema`, read-only) at boot or in CI — the script used for this
  review found D1/D2 in one query. It would have caught all three incidents.
- **One migration source**: generate SQL from `schema.ts` (`drizzle-kit generate`)
  and apply it non-interactively, instead of hand-mirrored DDL.

---

# Ranked fix list (all 8 parts)

Ranked by: loses user work / money or breaks a promise > makes a feature lie >
duplicates & cleanup. "≈" = same root cause, fix together.

## Tier 1 — work loss, money, launch blockers
1. **F1** Subscriptions never grant monthly credits → grant on `invoice.paid`
   (`billing_reason` create/cycle) + decide F2's numbers. *Launch blocker.*
2. **M1 · M2 · M3** Cloud projects: build `/api/projects` (table exists), wire
   File→Save/Open + autosave to it, make save free (gate volume instead).
3. **K1 ≈ A1 ≈ A2 ≈ A4 ≈ L2 ≈ M5** One "send to project" path through TrackStore
   (or a mailbox read on MIX mount) — replaces 7 event-only handoffs that drop
   data when MIX is unmounted; toasts fire on *arrival*.
4. **M4 ≈ K7** Upload takes/recordings instead of storing `blob:` URLs.
5. **K2 ≈ K3 ≈ K4** MAKE: takes survive surface switches; Send keeps the vocal;
   merge the two recorders into one "Keep this".
6. **D1** Create `blog_posts` in prod (additive SQL) — public blog is 500ing.
7. **T1 ≈ T2** Refund credits on failed voice jobs; record `credits_cost`.

## Tier 2 — features that say they work but don't
8. **S1 · S2** Replace fake platform "Connect"/Quick Share with real share intents.
9. **A5** "Master" → real `/api/songs/auto-master` (bounce → master → A/B).
10. **M6 · M7 · M8** Automation: apply all offered params via AudioParam ramps;
    "Export stems" → per-track WAV.
11. **K5** `/lyric-lab` → somewhere Lyric Lab actually is (or put it on MAKE).
12. **F3 · F4 · F5** Free tier & funnel: un-gate save, signup → back to the
    Organism, link onboarding.
13. **T3** Scanners: `aiLimiter` + credits + input cap.
14. **L3 · L4** Packs get an owner + list endpoint; "My Library" view.
15. **S3 · S4** Per-session/per-song public pages with real OG (PNG) cards.
16. **A3** Arranger writes clips to the timeline.
17. **D2 · D3** Recreate jam tables; add the drift check.

## Tier 3 — doubles & cleanup
18. Two timelines (M9), two automation systems (M10), three assistants (A6),
    two scanners (T4), five checkout endpoints (F6), four library backends (L8).
19. **L5 · L6** Regenerate the sample index (drop 378 dead entries); tag with WebEar.
20. **T5** Delete `/api/ai-provider/set`; **F7** drop the `'owner-user'` literal check.
21. M11, M12, A7, A8, S5, S6, S7, D4, D5, L7 — small edges.

## Added after the review
22. **K8** Organism Render ignored the band (genre default `trap`, MIX tempo 120,
    server presets adding "jazz samples") → reads the live score. Open gaps:
    ACE can't be held to the band's chords (needs audio-conditioned render or
    stems); three ACE tag builders still exist (server `tagPresets`, composer
    `acePrompt`, unused Conductor `buildAceStepFrame`) — collapse to one.

23. **K9** Audio cut-outs everywhere (Organism + piano roll): four generators'
    `stopPart()` ran `part.stop(); part.dispose()` and Tone's negative-time RangeError
    (-1.93e-12) skipped the dispose — orphan Parts kept playing under the rebuilt
    ones, and the same throw aborted engine start (silence). → one `retirePart()`.
    Open gaps: render thread (`AudioOutputDevice`) measured ~1 core on prod even
    with the band STOPPED — not explained by this, likely a second cause; three
    older sites keep their own try/catch; not yet heard.
24. **K10** The studio audio engine initialized 3x at once: `audioEngine.initialize()`
    set its guard only AFTER an await, so concurrent callers (`use-audio` from several
    components) each rebuilt the drum voices without disposing — 9 MetalSynths, ~342
    always-running ConstantSourceNodes, about half the render thread (measured on prod
    by stopping sources: thread 61% → 24% → 0%). → single-flight init + drum voices
    built on first fallback hit. Open gap: the Organism's own ~310 ConstantSources and
    13 oscillators run permanently too (a Tone.Signal per param) — next candidate.

---

# Target vs. Shipped

Every fix states the **best-practice target** first. If what shipped is less,
the gap goes here **and becomes a ranked item** in the fix list above — a gap is
deferred work, not an archive. Nothing counts as shipped until it is
**verified the right way**: unit test (logic), clicked through in the running
app (UI / wiring), or the user's ear (anything about how music sounds).

| Item | Target (best way) | Shipped | Gap → why deferred | Verified how |
|---|---|---|---|---|
| **F1** Monthly credits | Grant on `invoice.paid` (create + cycle), once per invoice; tested against a real Stripe test-mode subscription | Same, deduped per invoice id in the ledger (`aa2137a5`) | End-to-end Stripe test-mode run not done → needs Stripe test keys + a webhook tunnel | 5 webhook unit tests |
| **F2** Tier numbers | One source for page + server | `shared/membershipTiers.ts`; honest feature lists | — | tsc; page not yet viewed in browser |
| Credits rollover | Business decision: cap or uncapped | Uncapped, stated honestly ("unused credits roll over") | A cap is a pricing call for the owner, not a best-practice fix | — |
| **M1–M3** Cloud save | Conflict check (`updatedAt` / If-Match) so two tabs can't silently overwrite; version history with restore; save shortly after edits (debounced); per-account quota | Whole-snapshot JSON, last write wins, manual save + 30s autosave when changed, free for all (`01e5ec7d`) | Conflicts, history, quota → each its own change; cloud save had to exist first | 7 route tests + **browser**: Ctrl+S saves, repeat save updates in place, Ctrl+O lists it (Playwright, in-memory server) |
| Export Audio | Offline render of *all* tracks (audio + instruments) to one WAV, plus per-track stems | One WAV of the whole project, instruments included, on the same samples, levels, timing and looping as Play in MIX (`lib/renderProject.ts`; `voiceForNote()` is shared with playback). Save Beat, File → Export Audio, Export Stems and Master my song all use it. A sound that will not load is named instead of silently missing. A mix that is too loud is turned down, not clipped | MIX mixer effects are not in the file. The file matches MIX, which is drier than the live band (no band reverb or ducking): a take's beat recording is still the exact live sound. In playback and in the file alike, moving an instrument clip in the arrangement does not move its notes, and Solo on an instrument track does nothing | 7 unit tests + **browser** 2026-12-26: saved file against recorded MIX playback, tone balance within 0.3 dB for a full beat, lined up start to finish; **needs his ear** |
| **K1/A1/A4/L2** Cross-surface sends | One delivery path that works when MIX is unmounted, survives reload, confirms on arrival | Persisted project inbox, drained by MIX; MIX's importer toasts on arrival | ≈ target. Producers could write TrackStore directly, but OrganismProvider sits outside the studio and the inbox also survives reload. Keeping all surfaces mounted is **not** better (two engines on one clock) | inbox unit tests + **browser**: LIBRARY ＋ queues while MIX is closed, MIX imports on open, inbox drains |
| **M4/K7** Recordings & takes | Audio stored as asset records (owner, size, quota, cleanup when a project is deleted) | Uploaded through the existing `/api/objects/upload` flow; raw URL kept on the track | No asset table → orphaned files on delete, no quota → own change | **browser**: booth take (fake mic) survives MAKE→MIX→MAKE; + MIX uploads and sends it |
| **K2/K4** MAKE takes | One recorder: vocal over the band, count-in/latency, takes kept across navigation, a single **Keep** that sends beat + vocal + MIDI capture | Booth takes in a session store (survive surface switches); **+ MIX** per booth take; Organism **+ DAW** uploads + sends beat AND vocal | Two recorders still side by side (merge is a UX redesign); session store isn't reload-proof until a take is kept | **browser** (booth); Organism send: tsc only |
| **D1–D3** Schema drift | One migration source generated from `schema.ts`, applied on every boot, plus a drift check that fails loudly | **Production now runs `runMigrations()` at boot** (only the dev entrypoint ever did — the real root cause); `blog_posts` added | Two sources still (schema.ts + hand DDL); a failing statement still skips the rest silently; jam_* old shape needs a one-off recreate | prod bundle builds; tables verified by the read-only drift query after deploy |
| Blog publishing | Owner-only writes to the official blog | Owner-only `POST /api/blog/posts` (was: any signed-in user, `isPublished: true` honoured) | Blog is empty until the owner writes posts | 2 route tests |
| Toasts | Confirmations never lost; system notices don't compete with them | `TOAST_LIMIT` 1 → 3; dropped the "Audio System Ready" success toast that replaced the user's first confirmation | — | **browser**: LIBRARY "Sent to MIX" now visible |
| Transport-bar recording | Recording lands where it was recorded, survives reload | Uploaded, then into the project at its start bar (was dropped: wrote to a `currentProject` nothing set) | — | tsc |
| Shared-browser isolation | All browser-persisted studio state scoped to the signed-in account | One list of everything personal kept in the browser (`lib/accountStorage.ts`: Organism snapshots, chat history, packs, loops, stems, settings, voice ID, queued takes, lyrics...). Sign out, or another account signing in, erases it; an expired login puts it aside under the account's name and brings it back when they return; a guest's work comes along at sign-in. No page shows until the hand-over is done, and cached server answers are dropped. Backups are stored under the account's name. In-memory tracks and a recording in progress never cross accounts. Changing accounts in one tab clears the other open tabs, including one still loading | Old-version leftovers with no known owner are erased, because nobody can tell whose they were; Live scenes stay in the browser under the account's id after Sign out (no other account reads them) | Unit tests for switch, expiry, return, sign-out and guest, plus one that fails when code uses a browser key nobody has sorted; **browser** 2026-12-26: old lyrics and autosave moved to their owner, a second account saw neither |
| Browser autosave recovery | MIX opens the right copy of the project, and nothing is written until that is settled | MIX reloads the open account project by itself. If this browser holds different, newer work it shows a list (time and tracks of each version) instead of a yes/no box. Fixed: after a reload the blank studio was autosaved over the open account project within 30 s. Arrivals and Ctrl+S wait for the choice. Whatever is replaced is kept as a checkpoint; File → Earlier Versions lists them; unchanged or blank checkpoints are no longer stored; changing tabs no longer asks | Checkpoints are still full copies (10 at most), so a very large project can fill the browser's storage | 5 unit tests + **browser** 2026-12-26: next-day return, account unreachable, unsaved local work, restore then tab switch, blank studio, open from profile |
| Song MP3 conversion containment | Only sanctioned object URLs or absolute paths inside the objects root may reach FFmpeg; output names are server-generated; traversal, external URLs and outside absolute paths are rejected before spawn | `server/services/mp3Conversion.ts` uses the shared containment/realpath resolver; upload registration and migration share it; converted outputs use timestamp+random IDs under `objects/converted`; caller-influenced output IDs are removed | — | 23 focused conversion/path tests, full unit suite (201 files / 1,452 tests), tsc, production build, plus real FFmpeg smoke: temp WAV → 7,566-byte MP3 inside `converted` |
| Public sample-profile parity | Guests get the same read-only DSP profile catalog in dev and production | Dev auth whitelist now includes `/api/sample-profiles`, matching production | — | Isolated updated dev server on `:4101`: unauthenticated `GET /api/sample-profiles` → 200 |
| Library icon-button names | Every icon-only preview/add control has a distinct accessible name including the sample | Preview labels include play/stop state and sample name; Add labels include sample name; icons are hidden from assistive tech | — | **browser** accessibility tree: e.g. “Preview other_clap_-_crackle_1.wav” and “Add other_clap_-_crackle_1.wav to project” |
| **T1/T2** Failed voice jobs | Credits reserved and only committed on success — or refunded automatically, exactly once, on any failure | Cost recorded on the job (`creditsCost` was missing from the insert schema, so it was always 0); both failure paths (run error, restart orphan) refund it once, deduped per job in the ledger | Reserve-then-commit would also cover a crash *between* deduct and job insert → own change | 3 unit tests |
| **S1/S2** Platform sharing | Real posting to X / Instagram / YouTube / TikTok via each platform's OAuth app | Honest **Share** tab: pick a song → made public → X intent, Facebook sharer, device share sheet, copy link (`/s/:id`); fake Connect cards, Quick Share, the "connected platforms" panel and the token-less `/api/social/connect*` endpoints removed | Direct posting needs OAuth apps registered with each platform (owner action) | **browser**: no Connect buttons; copy link yields `/s/<id>`, public page API 200 |
| **A5** Mastering | "Master my song": bounce the arrangement → real master → A/B → add to project; advice only from measured audio | **Master my song** panel (ASTUTELY → Mix/Master): bounce (shared `lib/bounceProject`) → upload → `/api/songs/auto-master` → A/B players → Add to project / Download MP3. "AI Mix Advice" label; server refuses advice without real, non-silent levels; stem pipeline's guidance-from-hard-coded-levels removed; Tools master downloads as `.mp3` | Mastering presets (warm/open) and a loudness readout | **browser**: bounce + upload + A/B "Your mix" player; mastering function produced a valid MP3 from that exact upload (the Windows dev server couldn't spawn ffmpeg — env quirk; prod image has ffmpeg) |
| **M6/M8** Automation | Every offered parameter audible, scheduled ahead as AudioParam ramps from the lane points | Dropdown trimmed to what the engine can set (volume, pan, reverb/delay send, EQ low/mid/high — 7 unsupported params removed); all lanes applied via `resolveAutomationParam`; engine setters glide (`setTargetAtTime`, 15 ms) instead of jumping, EQ getter returns the target | Values still pushed per playhead tick (glided) rather than pre-scheduled from the curve; filter/drive/comp need per-channel insert effects in the engine | 3 unit tests; **ear pending** (does a fast fade still zipper?) |
| **M7** Export stems | One WAV per track (instruments rendered too), one zip | Zip of one WAV per audible track, instruments included, all the same length, plus each instrument's notes as MIDI; one shared gain, so the stems add up to the mix | Muted tracks are left out | 3 unit tests + **browser** 2026-12-26: stems summed equal the mix to 0.0001 |
| **K5** Lyrics on MAKE | Lyrics visible while you record (teleprompter beside the booth, following the take) | Collapsible **Lyrics** panel on MAKE (the existing Lyric Lab); `/lyric-lab` opens it expanded | Panel sits under the band rather than beside the booth; no follow-along/teleprompter mode | **browser**: `/lyric-lab` → MAKE with Lyric Lab open, no page errors |
| **F4/F5** Funnel | Every sign-in returns you where you were; new accounts land in the product's hook | Validated `?next=` (same-site paths only — no open redirect) through the login gate, login and signup; signup defaults to MAKE (the Organism). **Found + fixed:** signup never seeded the auth cache, so ProtectedRoute bounced every brand-new account to /login — one shared `useCompleteSignIn` for login + signup (email and Google) | Onboarding answers are discarded server-side — use them (seed the Organism's genre) or remove the page | 2 unit tests + **browser**: deep link → login → back; signup → /studio/make |
| CI | CI green on every push; production built from the exact lock CI verified | Lock regenerated with npm 10 (CI was red since Aug 29); dangling submodule removed; pre-push hook blocks a lock npm 10 rejects | Dockerfile still `npm install` → should be `npm ci` | `npx npm@10 ci --dry-run` passes; CI run on push |
| **T3/T4** Code scanner | One scanner: rule-based analysis + AI explanation, rate-limited, charged on success | Single scanner (`/api/vulnerability/scan`, patterns + one AI pass) behind `aiLimiter` + `requireCredits(CODE_SCAN = 2)`, charged after success; duplicate `/api/security/scan` + its unmounted component deleted | Price (2 credits) is a placeholder matching lyrics analysis — owner's call | 2 route tests |
| **D2/D3** Jam tables + drift guard | One migration source generated from schema.ts; drift fails the deploy | Guarded rebuild of jam_* (only if still old-shape AND empty — checked at run time); boot-time `checkSchemaDrift` logs every missing table/column after migrations (dev + prod) | Still two schema sources; drift is logged, not deploy-blocking | 2 unit tests; prod drift query after deploy |
| **L3** Saved packs | Every pack owned, listable, reopenable on any device; "My Library" for all user content | `sample_packs.user_id` + `meta` (bpm/key/generator/title), both writers record the owner, `GET /api/packs/mine`, Pack Generator's Archive shows account packs first (deduped with browser history) | The 16 packs saved before today have no owner (unknowable); a unified "My Library" (L4) is still to build | 1 route test; **browser pending** for the Archive list |
| **S3/S4/S7** Share pages & cards | Every shared song/session: own public page, rich card (per-item image, inline player) | Default card fixed (`/og-image.jpg` never existed — every link had no image; now `og-image.png` rendered from the existing `og.html` brand card, 1200×630); `/s/:id` gets "Song — Artist" title/description server-side; new public `/p/:id` page per Organism session (player, caption, "Jam with the Organism") with its own card; share confirmation links to it; "real-time collaboration" claim removed from site metadata | Per-item artwork (waveform/cover image) and an inline player card (`twitter:player`/`og:audio`) | 3 + 2 tests; live check after deploy |
| **A2/A3** Arranger | Applying an arrangement lays the song out on the timeline (clips per section) | "Apply full arrangement" writes the sections as stepped volume automation on every project track (TrackStore), audible on playback and editable in MIX → Arrangement — one implementation inside the builder, so all 3 mounts (ASTUTELY + 2 in MIX) work; dead `arrangement:apply*` events removed | Clip-level layout (moving/duplicating clips per section) instead of volume gating | 3 unit tests; **browser pending** (needs a live AI arrangement) |
| **M5/M10** Pop-out windows | Each tool exists once and works | Removed 4 windows that opened empty AND duplicated working tools (Automation → Arrangement lanes; Clip Editor → Arrangement; MIDI Editor → Piano Roll; Effects Chain → per-track effects dialog) + the orphaned automation engine; Sample Slicer kept (it works standalone) — Export is now one zip, new **Send to MIX** uploads slices as tracks; Project Manager fixed earlier (#2) | — | tsc + full suite; slicer send **browser pending** |
| **F6** Checkout | One way to buy | In-app Upgrade → /pricing (validated membership checkout); 3 legacy aliases + handler + helper removed | — | full suite |
| **A6** Assistants | One assistant everywhere, cost-controlled | Astutely (`AstutelyChatbot`, embedded) is now the cockpit sidebar, MIX's AI-studio view and /ai-assistant; the weaker `AIAssistant` + disabled `FloatingAIAssistant` + `/api/assistant/chat` removed; `/api/ai/chat` gets `aiLimiter` + a 20-message / 4,000-char cap (it had neither); "Astutely copilot chat" dropped from the paid list (it's open to all via ⌘K); embedded mode hides the resize handle; "Neural Link Active" → "Online" | Per-message credit charging is a pricing call (owner); sidebar layout polish (first message clipped, panel not full height) | **browser**: cockpit + /ai-assistant show Astutely, no page errors |
| **L8** Library backends | One sample source, one way to add a sample | Reviewed: `/api/samples` + `/api/sample-library` read the SAME service (two response shapes, no drift); loops + packs are different content — not data doubles. The real double was 3 sample BROWSERS, two of which didn't add samples (MIX sidebar only toasted "Selected"; the Sample Library window fired an event only the Multitrack view hears) — both now add via the project inbox | Merge the 3 browser UIs into one component | tsc + suite; **browser pending** |
| **M9** Two timelines (merged 2026-12-30) | One timeline in MIX, as in any DAW: the piano roll opens from a part, the mixer shows the same tracks | The Multitrack player is out of the app and kept whole in `components/studio/multitrack-player/` (nothing imports it). Its cutting made tracks silent and its crossfade was never connected, so nothing working was lost there. The timeline gained: Crossfade into the next clip (real overlap, in Play and Export), Add audio / drop files, tracks dragged or arrow-keyed into order with undo. Old `multitrack` links open the timeline. A song sent from the uploader keeps its real length (was cut to 8 bars). Tuner menu opens the tuning tone (it opened a page with none) | Phones still have no timeline. Clips are not stretched to the tempo. Band/Podcast empty templates and opening `.cws.json` files exist only in the kept folder. MIX has no punch-in of its own (the booth does). Crossfade **needs an ear** | 9 unit tests; **browser**: files, order, undo, cut, crossfade, old link |
| **L5/L6** Sample catalog | Index derived from the folder (can't drift); real BPM/key/instrument tags from audio analysis | Index rebuilt (1,896 → 1,518; 378 dead `._` entries gone); "other" 880 → 350 by conservative filename rules (`sampleClassify`); test fails CI if index ≠ folder; server skips missing files at load; `scripts/rebuildSampleIndex.ts` | BPM/key/instrument tagging via WebEar analysis (WebEar not connected this session) | 4 tests |
| **#21** Small edges | — | M11 mobile Audio Tools/Multitrack; M12 backup degrades + warns once; S5 share-project ownership + invite id type; S6 session cards play as audio; D4 unknown `/api` → JSON 404; D5 stale comment; L7 sample library pages 120 at a time; A7 resolved by the inbox; S7 claim removed; A8 n/a (git history) | — | 2 route tests + suite; D4 live check |
| **T5/F7** | — | `/api/ai-provider/set` deleted; owner-only credit actions require the verified owner key | — | suite |
| Collaboration (S7) | Real-time co-editing (CRDT, e.g. Yjs) on cloud projects | Not built — the site copy claiming it must change | Large; cloud projects (its precondition) now exist | — |
| `noteToMidi` flats | Correct enharmonic mapping | Db→C#, Eb→D#… (was 2 semitones sharp) | — | unit test |
| **K8** Organism Render | Render = the song the band is playing: same plan, tempo, key, chords and players (ace-everywhere spec Step 3 items 2+4) | `buildRenderRequest` reads the loaded plan (tags, mood, bar-length duration) else the Conductor score (subGenre, key+scale), the transport bpm, and the live players; sends an exact `prompt` so server genre presets ("jazz samples") no longer apply; server bounds caller prompts to 1,000 chars | Chords/progression can't be enforced — public ACE is tags-only text2music; three ACE tag builders remain (doubles); not clicked in the browser yet; **needs his ear** | 7 unit tests |
| Organism mic distorts on React to Voice | Analysis mic opens raw (no AEC/NS/AGC) so it never moves the interface gain or puts the device in Windows call processing; beat bleed handled by the adaptive VAD threshold; the "hear yourself" monitor gets its own echo-cancelled path for open speakers without a second competing device open | Analysis mic opened raw (`AudioAnalysisEngine.start`) | Floating monitor still borrows that (now raw) stream, so monitoring through **open speakers** can feed back — fine on headphones, the normal monitoring case. A separate AEC'd monitor stream would reintroduce the competing-open problem → needs a design (e.g. echo-cancel in a worklet) | 1 unit test (constraints) + organism suite; **needs his ear** on SM58 + interface |
| **K9** Cut-outs (Organism + piano roll) | Every Part retired through one path that cannot skip `dispose()`; idle render-thread cost near zero; heard clean | `retirePart()` (partLifecycle.ts) in Bass/Chord/Drum/Melody `stopPart()` | Idle render thread ~1 core on prod still unexplained (likely a 2nd cause); 3 older guarded `oldPart.stop()` sites not migrated; **needs his ear** | 5 unit tests + organism suite (791) |
| **K10** Render-thread load at idle | Every always-running source justified; audio thread near idle when nothing plays; heard clean | `initialize()` single-flight; synthetic drum voices lazy (built on first fallback hit) — removes ~342 of 728 running sources | Organism graph still holds ~310 ConstantSources + 13 oscillators running permanently; not yet re-measured on prod after deploy; **needs his ear** | 6 unit tests (concurrent init, lazy voices, retry, dispose) |
| WebEar MCP "Hands" (CSBL §14) | Bidirectional MCP control over the existing WebEar SSE stream (`play_csbl`, `clear_csbl`, `app_state`) with zero `eval`, UTF-8 byte-length bounds (<= 64 KB), <= 2,000-char source cap, and owner-scoped `/command-result/:id` | Client command runner (`webearCommands.ts`), SSE listener (`audioDebugBridge.ts`), relay tools + `/command-result/:commandId` (`webearRelay.ts`), `.mcp.json` (`webear-local` + `webear-prod`) | CSBL live wiring covers drums, bass, chord degrees, and sound-design params so far; melodic line authoring in CSBL still deferred | 26 client unit tests + 4 server route/security tests (cross-user 404, UTF-8 byte limit, oversize source) |
| Rap Beats Engine (`design_handoff_rap_beats` Steps 1–9) | Single per-style rap table (`boom-bap`, `aftermath`, `west-coast`, `trap`, `dirty-south`, `drill`, `detroit`, `lo-fi`); drums built first; kick-locked bass/808 + drill slides + G-funk pickups; unflattened hat dynamics + style hat engines/rolls; per-instrument `pocketMs` micro-shifts; snare-avoiding chord comps & riff melodies; identical returning hooks across passes + 8-bar scheduled moves | `generators/rap/rapStyles.ts`, `'aftermath' \| 'detroit'` added to `HipHopSubGenre`, `DrumImproviser`, `DrumGenerator`, `BassImproviser`, `BassGenerator`, `ChordImproviser`, `ChordGenerator`, `MelodyImproviser`, `MelodyGenerator`, `Conductor`, `GeneratorOrchestrator` | Step 10 (by-ear calibration of `rapStyles.ts` pocket/swing/tempos against reference tracks like "4 Da Gang" & "U-Digg") → **needs his ear** | 8 dedicated `RapBeats.test.ts` assertions + 466 generator/conductor unit tests |
| Organism Live Surface (`2026-10-23-organism-live-surface`) | High-fidelity Modernist performance surface replacing `OrganismCommandCenter` on `MAKE` and `/organism` with zero duplicate UI and zero new always-running audio nodes, while preserving Rap Styles, per-role voices, Send to MIX (North Star #2), and session sharing | `performanceStream.ts` (2048-note ring buffer), mix-level user mute + master drive/filter + send setters (`ChannelStrip`, `MasterBus`, `MixEngine`, `GeneratorOrchestrator`), `liveModel.ts` (user-scoped validated scenes, tap tempo, safe null-engine actions), `OrganismLive` + `LiveVisualizer` + `LiveMixer` + `LiveLowerBand` + `LiveArchitecture`; `OrganismCommandCenter` & orphaned child files deleted | Arranger currently lights "Hook" on `build`/`hook` sections; legacy Command Center sub-toggles (Vibe text box, Count-In/Sound-Trigger buttons, hybrid row matrix) intentionally retired from UI (engine features stay reachable via Astutely/CSBL); recoloured 2026-12-23 from the light handoff palette to the site's dark cyan at the owner's request, and excluded from the global `!important` button/input rules that hid Wake; **Wake produces sound in a real browser (measured), full click-through + ear pending** | `performanceStream` (4 tests) + `liveControls` (3 tests, asserts 0 new audio nodes) + `liveModel` (7 tests) + `OrganismLive` RTL (6 tests) + `tsc` |
| Organism Live does what the screen says (2026-12-23) | Wake, Listen, style and scale each change the whole band at once; settings survive leaving MAKE; a style is recognizable by ear | One settings store (`liveSession.ts`) applied on every Wake; Listen hot-swaps the input under the beat; a hand-picked style is pinned, outranks the AI Director, and switches drums, bass, harmony, song cell and cast together on the next downbeat | Settings do not survive a page reload; only the 8 rap styles have their own cast (Phonk, Bounce, Afrobeat, Jersey Club still cast by mode); lead and chords can land on the same instrument (Rhodes) in boom bap and lo-fi; a hand-picked 5- or 6-note scale steers the melody only; not yet ear-tested by the user | 1,224 unit tests, tsc, eslint; hidden-browser runs of Wake, Listen on/off, blocked mic, leaving and returning, and all 8 styles (notes, chords, cast, tempo, switch gap). Not by ear |
| Beats hold together (2026-12-23) | In every style the parts share the key, follow the same chords, stay out of each other's register, and each beat differs from the last | Lead follows the chord that is sounding (`chordFit.ts`), sits above the chords in whole octaves (`leadLift`), and flourishes once per phrase instead of on every harp note; each beat casts its own pad (`castPad`), never the chord instrument or the previous pad; `scripts/coherence-check.mjs` measures it per style | One ~20 s take per style, not many; lo-fi still shows some half-step rubs (lead 4/10, bass 3/7), not yet known if those are its 7th chords or a fault; lead and chords can still be cast on the same instrument; a held note can ring across a chord change; **needs his ear** | Unit tests; coherence check in all 8 rap styles |
| Trap rebuild from reference habits (2026-12-23) | Trap built from how real trap beats are made, on one committed kit | **Rolled back** after a blind A/B tied 1-1-1. The comparison was not valid: the new snare, clap and hat returned 404 (`infinity-real-beat` is not served where a local kit root is set), so the pools played instead. Kept as `marketing/output/ab/trap-20261223/new-trap.patch` (local only) | Kit files must be served from a path that exists everywhere before it is tried again; styles whose closed hats exceed 0.55 still play them as open hats | Blind A/B; server log |
| No notes lost when parts change (2026-12-23) | Every written note sounds, on its own chord, through every rebuild | `handOverPart()` in `GeneratorBase`: the outgoing Part plays out and ignores notes past the hand-over tick, instead of `part.stop(future)`, which discarded up to 0.4 s of unfired notes (Tone's batch = lookAhead/2); lead chord comps loop over the length they are written for (bars 3-4 were silent); bass changes chord on the bar line, not a bar early | A bass edit that keeps the same root still swaps in place and can drop notes in the unfired batch; affects every style, so all of them **need his ear** | 5 unit tests (chord and bass tests fail on the old code); note log: chords in every bar, previously about half |
| 808 slides on the recorded 808 (2026-12-23) | The real 808 slides note to note and bends mid-hold, in key, in the same spot every loop, leading back to the 1 | `Real808BassSampler` holds its own ringing source (one note at a time, slide = ramp of its playback rate); trap and drill bend on the "and" of beat 4 in every second bar to the next root, or to the fifth/octave when the chord holds; the choice is made once per section. A kit whose 808 cannot load falls back to the shipped one (the committed `infinity-real-beat/808-bass.wav` is 0 bytes) | Only trap and drill write slides; the user has heard one trap beat, not drill; the shipped fallback 808 is short and fades before a long bend finishes; slides do not carry into exported stems/MIDI unless checked | 5 unit tests; pitch measured on the rendered 808; **user: "sounded good"** |
| Chords and melody land with the drums (2026-12-23) | Every part is heard when it is written | The user heard hesitation "in the chords or melody": random piano rolls put the top note ~45 ms late in some bars (removed; chord feel is now fixed per loop position), and samples carried 10-26 ms of dead air, different per note (now cut once, in the approved copies: see the sound checkpoint row) | Slow instruments (violin, flute, trombone) are tightened by at most 60 ms; **fixed version not yet heard** | Worst chord spread 53 ms to 7 ms on the same beat; unit tests |
| The band plays the pitches it was written, around one riff (2026-12-23) | Every recorded instrument sounds the octave it is asked for; a rap lead is one hummable idea all beat | User: "the harp sounded broken... the melody was off". Eleven recorded packs (e-pianos, one organ, tenor sax, string section, flute) were labelled an octave low, so chords sounded on top of the lead: corrected by the sound checkpoint. Rap leads hold one two-bar riff (question, then answer in the same rhythm) through sections and chord changes; no rap loop uses a diminished chord; no grace flick on plucked leads; the recorded 808 is pulled fully into tune | Saved projects using those packs now play an octave lower than before (as written); the organ pad's level was set at the old octave and needs re-measuring; non-rap styles still re-roll their lead; variety of riffs between beats not measured; **needs his ear** | Pitch detection over all 29 packs; `RapRiff.test.ts`; note log of a re-recorded beat |
| Loop score (2026-12-23, wired in 2026-12-24) | Before a beat starts, make several loops, score them on the user's list, play the best and hold it | `loopPicker.ts` writes 24 loops at Wake, on a style change and on reimagine, and starts on one of the best. The score now separates real beats (median 0.64) from the same beats spoiled (medians 0.26-0.58). Also fixed on the way: the held riff changed the first time it was rebuilt | **Not heard yet.** The six generic type beats (Three 6 Mafia, Juvenile, Burna Boy, Lil Uzi Vert, Bad Bunny, Drake) are not picked, only played; the score still misjudges a new lead every bar on one reference; no check for played feel, standout sound or difference from the last beat | `loopPicker.test.ts`, `RapRiff.test.ts`, `scripts/score-references.ts` |
| A new beat is a new beat (2026-12-26) | Every Wake and New take sounds like one you have not had: kicks, chords, chord rhythm, key and lead all move, inside the style | User: "I have heard most of it more than once... the chords, notes and patterns". Counted over 200 beats per style: 1 kick pattern, 2-3 chord loops, and a chord rhythm picked by the style's name alone, never by the dice. Now 5-6, 6-11 and 8-23; the last few used are skipped, across a refresh too (`recentBeats.ts`, per account); each beat gets its own key (C to A) unless the player picks one. Seed 404, the approved trap beat, keeps its kicks, chords and chord rhythm | New patterns are first drafts by rule, **not approved by ear yet**. The 24 rap styles only: the six without rap rules get new keys and one chord loop each, but the old drums. Artists in one family share the added kicks. Pinned numbers other than 404 play different kicks and chords than before. | Tests (no repeat of the last beat, tampered memory, approved beat); 200-beat count; hidden browser |
| Drums play when they are written (2026-12-23) | Every hit sounds at its scheduled time | `DrumGenerator.clampTime` compared hits with `Tone.now()`, which runs `lookAhead` (0.8 s) ahead, so every hit was "late" and was pushed to the end of its 0.4 s batch and piled up there. It now uses `Tone.immediate()`. Same cause made `ExpressiveEngine` (MIDI keys) and audition hits sound 0.8 s after the press. Chords move onto an off-beat kick beside them (`pocketSlot`); plucked leads have no vibrato; one recording per drum per beat | Heard in trap only (seed 404); the other styles still **need his ear**; what keeps trap from perfect is not yet known; the MIDI key fix has not been played on a real keyboard; 49 of 210 hats and 33 of 67 kicks were too masked to measure | Unit test with the app's real 0.8 s lead (the shared mock had 0, which hid this); recorded beat: hats measurably on time 0/260 before, 161/210 after, worst miss 0.0 ms; **user on the trap beat, 2026-12-24: "yes that is it almost perfect"** |
| Sound checkpoint and one approved list (2026-12-23) | Every sound opens, is the right pitch and octave, in tune, on time, one hit, even in loudness and true to its name; the same files play everywhere; a missing sound has an approved backup and a visible warning | `scripts/sound-checkpoint/check.py` measures every file, fixes COPIES (`server/Assets/approved/`), re-tests them and writes `server/data/approved-sounds.json`. `services/approvedSounds.ts` is the only door sounds come through, in dev and production. 3,296 shipped files: 1,941 passed, 1,331 fixed, 24 rejected. Dev and live used different drum kits with the same name; the Neumann bass played a major third sharp (file 0 is E1, not C1) | Run by hand: nothing runs it when a sound is added, though a unit test fails if a listed file is missing; loops are checked for length, level and opening, not for key or tuning; loop starts are not trimmed; name checks cover drums and notes, not "sounds like a flute"; slow swells are trimmed by at most 60 ms; 226 MB of copies go into git; 1,800 local-only files (private kits, Soulful Keys and guitar loops) were checked but are not on the list, so they no longer play in dev | 8 Python tests on made-up sounds; server tests with hostile paths, missing, empty and rejected files; 694 sounds fetched from the running app and re-measured |
| Styles are type beats (2026-12-24) | Each menu entry plays like that artist's beats, checked against 3-5 real type beats and the user's ear | The genre names are gone from the Organism Live style menu; 30 type beats in `generators/rap/typeBeats.ts`, each a `RAP_STYLES` family plus that artist's changes, read by the whole band through `getRapStyle`. The first of each family changes no rule, so `metro-boomin` is the approved trap. Old saved styles load as their family's first type beat | 16 are first drafts from general knowledge, not references, and not heard; the last six got rules of their own on 2026-12-30 (see the row below); **using artist names on a paid site is a legal question to settle before release**; presets, the guest page and voice commands still use genre names; `ArtistReferenceBank` maps spoken artist names to genres, not to these; 2pac, warren-g, nujabes and madlib not yet run through the coherence check | Unit tests per type beat; coherence check on 12 of 16 drafts (one rub in 95 long lead notes); same seed as the approved beat plays the same notes |
| Six more styles with their own rules, and ringing hats (2026-12-30) | Every style's rules backed by published patterns, 3-5 real records and the user's ear; every artist has their own ringing hats | Three 6 Mafia, Juvenile, Burna Boy, Lil Uzi Vert, Bad Bunny and Drake have full `RAP_STYLES` rules and books (9 kicks, 8+ chord loops, 5 feels; own bass line and percussion for Burna Boy, own bass line for Bad Bunny, cowbell for Three 6 Mafia). Three ringing hats per artist from the approved list, none shared inside a family. All of it is set 3: beats made earlier play as they did. Beat to MIX now accepts drums from `/api/samples` | Not heard. Bad Bunny, Lil Uzi Vert and Burna Boy match published patterns for the genre, not one record (`confidence: 'medium'`); Three 6 Mafia, Juvenile and Drake are only partly backed (tempo, strings, half time, few drums) and stay `low`; no reference recordings of the six in `audio/reference-beats`; no real log drum for Burna Boy, his bass plays the figure | Old against new code: 1,500 of 1,500 beats from sets 1 and 2 the same, notes and drums; trap 404 the same; unit tests; browser check that every new sound loads |
| No cut-outs or clicks while playing (2026-12-24) | Clean sound on the user's own computer | **Partly shipped, waiting for the user's ear.** Reproduced from the user's own console: the audio clock fell 100-266 ms behind throughout a song. The audio thread was busy with silent machinery, so the backup synth drums, noise bed, riser, bass sub layer and bass backup synth are now unplugged until used (`VoiceGate`). Test browser on the user's machine: 60% to 37% of a core asleep, 86% to 66% playing, 11 stalls to 2 in ~50 checks. **Second round (2026-12-25)**, after the user read 95% in the browser's Render Capacity meter: the chord and melody backup synths unplug once their samples load, and the fixed mixer, master and effect-return filters use `Tone.BiquadFilter` (no always-on control signals; output is sample-identical to the old filters). Same meter, test browser, band playing: median about 65% to 38% and 42%, readings over 90% from 14 of 50 to 1 and 3 of 50. The lane strip draws at 30 fps, and only while playing; blur removed behind near-solid bars. Kill All no longer disconnects Tone's nodes, which crashed the page at the next teardown | The user's Edge was drawing in software (`d3d11-warp`), costing ~85% of a core: a browser setting only the user can change. The before/after runs were single runs, and the user's own band may have been playing during the "before". The studio's `professionalAudio` and `audioEngine` were measured beside the band: no difference above the noise, left alone. Spikes remain in the first seconds after Wake while samples load (2 stalls in one of two runs). The audio buffer is still 20 ms: 100 ms had no stalls in one run, but makes live keys and pads late, so not shipped. Melody effects untouched. Slowing filter updates and removing reverbs were tried and made little difference. Phone Bluetooth and the USB receiver caused the same symptom in August. **Third round (2026-12-25)**: the short jumps to 100% are the computer, not the app: a page with none of our code and a steady load of the same size went over 70% in 11 of 230 readings, the studio in 28 of 572. At a 20 ms buffer such an interruption can still be heard. The user's own 60-90% after a few minutes was not reproduced. In code, not yet live: a sleeping band is unplugged from the mixer (19% to 7% asleep), Kill All lets go of finished notes (they piled up at ~22 nodes a second), and string, wind and brass vibrato is set in cents (it bent held violin notes 48, soloed 87). **Fourth round (2026-12-25)**: the user heard a millisecond tick now and then. Each new string, wind or brass note set the vibrato depth in one step while the last note still rang; depth moves a delay line, so that skipped up to about 8 samples. It now glides over 40 ms. Replaying the band's own automation offline: 157 steps in about 80 s before, 0 after. Overlapping volume ramps were suspected first and made no steps. **The tick itself**: the user placed the first one at 15 s. The pad holds chords for two bars in the opening section, but the bundled soundfont notes last about 3 s and stop mid-wave. Every sampled instrument now fades the last 250 ms of its recordings on load, and the pad plays the chord again when its recording cannot last the hold. Same beat recorded with the fix off and on: 6 pad ticks to 0. Still short of the target: a chord or lead note held past ~3 s on a soundfont voice now fades early instead of sustaining (needs looped sustain), and an instrument swap still cuts a ringing note short | Audio-thread CPU and audio clock in a muted headless browser; 944 Organism tests plus new `VoiceGate` and Kill All tests; not yet heard by the user |
| Subscribers get their monthly credits (2026-12-25) | Every paid subscription invoice adds that plan's credits exactly once | **Fixed in code.** Stripe's 2025-03-31 version moved the subscription id on an invoice and the period end on a subscription; the webhook read the old places, so a new-layout invoice was answered "received" and granted nothing. Both layouts are read now, and either paid event is accepted, once per invoice | The live Stripe settings have not been seen: the webhook must point at `/api/webhooks/stripe` and send `invoice.paid`. The test account's webhooks use two old addresses the site does not serve. Past subscribers who missed credits have not been looked for or repaid | Signed test messages in both layouts, both events at once; no real payment made |
| Everything free except heavy AI (2026-12-24) | No demo limit and no Pro locks; credits are charged for every paid audio model and nothing else | The 60-second Organism demo, the 8-track limit and the Pro locks on export and AI chords are gone. Lyrics, rhymes, code tools, drum and beat patterns, mastering and pitch correction cost 0 credits (`shared/creditCosts.ts`) but need an account. Professional song generation moved from Pro-only to credits. Every heavy route now charges after the audio exists, or at submit with a refund when the render fails; the price is on the button. The nine free buttons that also rendered AI audio nobody asked for no longer do. Pricing copy comes from `membershipTiers.ts` | Live lyric transcription inside the Organism is a paid service and stays free on purpose. A background render the client stops polling is not refunded if it later fails. `/api/beats/generate` costs 1 and `/api/melody/generate` 2 while other AI beat audio costs 5. Two requests sent at once can both pass the balance check; the second is refused after its render. Dead page `pages/Subscribe.tsx` still has old claims | `heavyAiCredits.test.ts`, `freeModel.test.ts`, `vulnerabilityCredits.test.ts` |
| Guest Organism page (audit 2026-12-24) | A guest on a phone can reach Wake, sees the whole page, and triggers no failing requests | The popup that covered Wake and blacked out the page is gone; one line in the page flow links to sign-up. Guests no longer call the paid transcription, profile or session routes. The style menu no longer pushes the page past a 390 px screen; the message close button has a name | About 32 MB loads before Wake; small sliders and voice menus on phones | Production build in a real browser at 390 and 1280 px with the API stubbed: Wake starts the band |
| Five Fingers of Death (2026-12-25) | The freestyle challenge back on the live screen: five very different beats back to back, every switch announced and on the downbeat | **Built, waiting for the user's ear.** Lost when the live surface replaced the command center. Now five families in the old slow/fast order with a random artist each, rounds of whole phrases near 24 s, the next beat lined up a bar early and the tempo moved on the switch, bars left and the next name on screen | Funk has no type beat, so West Coast takes its place. The round marker can turn over up to 0.8 s before the switch is heard. Leaving MAKE ends the challenge (the beat plays on) | 6 unit tests; first switch run in the real app: tempo changed on bar 8, no silence, no page errors, no phone overflow |
| Organism beat into MIX (2026-12-25) | Any beat or take arrives in MIX complete, in time, in its own sounds, and fully editable, with the voice on its own track | **Built, waiting for the user's ear.** The note hand-off had been disconnected since June, so nothing arrived. Now the notes that were heard are kept by musical position and sent only by "Beat to MIX" or a take's "Send to MIX" (until 2026-12-26 every Sleep sent one, unasked) with no length limit, as a named set of tracks. An edited beat is never overwritten. A take's voice starts where it was recorded; its beat recording arrives muted so it does not double the notes. MIX's Play now plays audio tracks (it never did) and plays each note once (it played them twice). The piano roll's track list switches tracks, and it draws only what is on screen. Since 2026-12-26 the beat brings the recordings the band's drums played (kick tuning and the clap under the snare included) and its 808 slides, and each drum rings as long as the band lets it | Beats sent before 2026-12-26 keep the general kit and no slides. Slides play but are not drawn, and cannot be added by hand, in the piano roll. Organism instruments bypass the MIX mixer channel. A take whose tempo changed gets recordings but no editable parts. Beat Lab does not show the drums. The recorder keeps the last 10,000 notes. Mute, volume and instrument changed in the piano roll are not saved to the project | Unit tests; full trip in a real browser with a fake mic: record, send, play, switch tracks, delete a note; 2026-12-26 a real beat sent, reloaded, exported and compared with playback, bend measured C to G |
| Piano roll chords (2026-12-25) | Every chord of every progression sounds in every key and lands on the grid | Chord notes are worked out from the key instead of a hand-typed table with gaps, so none is silent. Clicking one (or keys 1-7) plays it and writes it into the selected track's next empty bar; one Ctrl+Z removes the whole chord. Chord mode keeps every note (it kept only the last) | With no empty bar left the chord is only played: the grid does not grow on its own. In a major key "Minor (i-III-VII)" borrows from the parallel minor. Rows are named with sharps only | Unit test over every key and numeral; clicked through in a real browser |
| Floating Organism button (2026-12-25) | Controls live where they are used; nothing floats over the page while idle | The "Start Organism" button is gone. The pill shows only while something is playing or recording outside MAKE, to stop it. "Hear myself" and "Hold groove" moved into MAKE's header | The Latch switch and the hold-groove sliders are only in the pill's panel | Real browser: hidden on MAKE and on idle MIX, shown on MIX while the band plays |
| Sound on iPhone (2026-12-25) | The app plays on an iPhone like any music app, Silent Mode included, and records from the phone's mic or a plugged-in interface | **Sound confirmed on an iPhone 17. Recording fix not tried on one yet.** The page declares itself as media playback and switches to play-and-record while a mic is open. That switch now sits on the MediaDevices prototype, because Safari can drop it from `navigator.mediaDevices` and then refuses every mic. Recorders use a format the browser can write, and mic errors give the real reason | The cause of the refused mic is inferred from the code and other projects' WebKit reports, not seen on the phone. There is no mic picker in the Organism, so iOS chooses between the phone and an interface | Unit tests, including one that rebuilds `mediaDevices`; the user's phone for sound |
| The lead changes, and no blips in the low end (2026-12-25) | The riff stays one tune but changes at 4/8/16 bars; every part has a switch the player can feel coming; no sound that was not written | Measured on the live site: no stalls, the lead repeated the same 2 bars ~38 times, and an 808 that had already faded jumped back up for ~20 ms when the next one hit (`stop()` in Tone erases a fade under way). Now each 808 is cut on its own gain (checked with real Tone: no jump), `riffForm.ts` changes the riff at 4, 8, 12 and 16, and the bass reaches a new section on its first beat. Two more holes found the same night: every section's drums and chords arrived a bar late (sections are now announced on the bar before, like chords), and a loop entered partway lost its first beat in 13% of tempo/position pairs from Tone rounding (now 0 of 1,815) | The old micro-fills and pre-drop hat roll landed off the beat because of a clock mix-up; they were **removed, not repaired**, so the only drum fills are the ones in the pattern. Kick and chord loops still change little within a section. The loop score judges the bare riff, not the form. Not heard by the user yet | Unit tests; real Tone for the 808 cut; the user's ear for the rest |
| Texture off by default (2026-12-25) | A beat starts without texture; the player brings it in | Every Wake and every booth start mutes texture; the mute button on MAKE and the Pads slider in the booth read the same setting | Codebeat starts the band without going through this, so texture is only off there if it was already muted | Unit test on MAKE; the booth slider by type check only |
| Generative rules do what they say | Each slider changes what its name promises, once, on the next bar; the lead can be read off the screen | Density adds and removes hi-hats (60% = the beat as written, rolls at the top); Mutation rate sets how often the held riff changes; a drag sends one change; Swing ends at 65%, the engine's limit; "Mutate now" is "New take"; lead shown as note names on the beat | Not heard by the user yet; Density reached the other parts on 2026-12-26 (own row below); New take has no undo | Unit tests; dev browser 2026-12-26 at 142 BPM: hats per bar 7 at 20%, 18 at 60%, 21 at 100%, 0 stalls |
| From the top, and modes keep the beat | The player restarts the beat that is playing, or a new take, from its first section on a downbeat; Heat/Ice/Smoke/Gravel/Glow re-tune the beat without replacing it | "From the top" moves the song's bar 1 to the next downbeat every part can make (the clock never jumps); modes no longer change the style or roll a new take | Pack loops (WAV rows) do not rewind; styles outside the rap set may pick other chords for later sections; not heard by the user yet | Unit tests; dev browser 2026-12-26: drums and lead identical note for note over 11 bars after a restart, 0 stalls; style and kick/snare pattern unchanged after tapping Ice |
| One Record button (**replaced 2026-12-30**, see "The booth is the one place for recordings") | Press Record, see it running, stop, and the take is there to play, keep or send, with no other button needed | Record counts up; the take appears under the buttons and says whether the voice was caught; Play runs voice and beat together; on MAKE the voice also joins the booth's list; Arm removed from MAKE (it started a second recorder on top) | Only the last full take is held, and only until the page closes; the booth list keeps voices, not the beat; not confirmed on the user's iPhone or Shure yet | Unit tests; phone-sized dev browser with a fake mic 2026-12-26: one mic opened, both recordings play, booth has the take |
| Bottom bar mixes the band | Every fader on the studio's bottom bar moves what is playing | Drums, Bass, Chords, Melody and Texture faders, mute and solo drive the band and share one setting with the Organism page; the Master Bus panel is deleted (it called functions that do not exist); master volume works and survives a restart; Beat / Melody / All removed (nothing ever filled the pattern they played) | No faders for project tracks here (MIX's mixer has them), so Vocals and FX are gone from the bar; a fader at 0 is very quiet, Mute is silent | Unit tests; levels measured in a dev browser 2026-12-26 |
| Whole-site bug hunt (2026-12-26) | Every control does what it says; no invented data; one person can't change another's files | Bottom-bar Record starts on one press, stops on the second, and always uploads to MIX at the exact beat; upload addresses are write-once; profile edits save on Save, with real projects instead of made-up plays; Astutely starts a beat only when asked and opens MIX tools from any tab; new lyrics are a new version; see-through panels fixed (opacity on theme colours); dead links removed; "Open in MIX" on the profile opens that project; MIX sliders and colour pickers have spoken names; the mixer's compressor and limiter sliders work (they were drawings) | Profile lost Shares/Views/Rating because nothing records them; ~65 unused files remain; mic delay is corrected by what the browser reports (Bluetooth and some phones report nothing), and only for the bottom-bar Record: **needs his ear** | Every page loaded at desktop and phone size, buttons pressed on 11 pages with a fake account; fixes used in a browser; unit tests. Pack preview clock by code only |
| Zooming in MIX never blanks a track, and goes deep enough to cut (2026-12-26) | Zoom to single vibrations; the point under the mouse stays put; the waveform shows exactly what a cut will hit | 64x zoom (about 3 px per millisecond at 120 BPM) by slider, buttons or Ctrl + wheel; notes are shapes and waveforms draw only what is on screen, in true time; the snap grid gets finer as you zoom, Alt goes free | Waveform shows the left channel only | Unit tests; hidden browser: 448 px clip to 28,672 px, no white |
| Cutting changes the sound (2026-12-26) | Split, move, trim, copy and delete change what plays and what exports, with one undo each | They do, for audio and notes (`lib/trackClips.ts`); before, every clip edit was dropped on its way to the store. Click the ruler to move the playhead, S or right-click "Cut here"; Play starts at the playhead; the loop region loops the sound; solo covers note tracks; drag the left edge to trim and the top corners to fade; cut audio keeps its place in the recording when the tempo changes | Pieces cut before 2026-12-26's second update carry no tempo, so they still shift if the tempo changes; automation is not in the undo history; cuts not heard by the user yet | Unit tests (cuts, clock, export); hidden browser: a deleted half is not scheduled, a cut survives a refresh |
| The piano roll does what it shows (2026-12-26) | Every edit works on every selected note, is one undo, and the beat plays whatever is open | Box select, group drag, copy-drag, fine resize; an edit bar (undo, copy, paste, duplicate, delete, transpose, snap, cut, bars, zoom); one undo history for all of MIX; recording catches every key and one undo removes the take; MIDI import and vocal tracks stay; notes play with a vocal selected; keys in true pitch order; the roll fits the screen; the arrangement's editor shows the real track | Arpeggiate, humanize, swing and saved patterns had no button and were removed; not tried with the user's MIDI keyboard; phone layout not re-checked | Unit tests; 37 hidden-browser checks |
| Browser backup never fills up (2026-12-26) | The project always saves locally; old versions make room by themselves | The autosave drops saved undo steps, then the oldest versions, when space is short; 3 snapshots kept instead of 20 | The limit is the browser's own, about 5 MB; the cloud copy has no such limit | Unit tests; hidden browser with storage filled on purpose |
| A beat is never lost to a refresh or New take (2026-12-26) | Any beat played can be brought back exactly | The last 20 beats are kept per account as a recipe (seed, instruments, rerolls, settings). "Last beat" next to Wake plays the last one; while playing, "Previous beat" steps back | Pack loops and the six styles without rap rules come back too (own row below); an instrument picked by hand still wins over a replayed beat's own; vocal takes are kept too since 2026-12-26 (own row below) | Unit tests; hidden browser: three beats, same notes and same instruments after a refresh and with Previous beat (drums over 90%: the first bar differs while sounds load) |
| A copied clip stays with its account (2026-12-26) | Nothing one account copied can be pasted by the next | The MIX clipboard is cleared on sign-out, expiry and account change (`lib/copiedClip.ts`) | None known | Unit test over all three ways out |
| Takes survive a refresh (2026-12-26) | No recording is ever lost | Booth takes and the last full take are kept in the browser per account (`lib/takeVault.ts`), 30 takes or 400 MB | One device only; the browser can clear it (Safari after 7 days unused); a cloud copy would cost storage | Unit tests; hidden browser: record, refresh, still there |
| A take belongs to whoever started it (2026-12-26) | Changing accounts mid-recording never shows or saves a take to the next person | A ticket taken when Record is pressed decides whose it is (`lib/takeVault.ts`); the MIX recording window's takes are forgotten on an account change (`lib/recordingEngine.ts`) | MIX recording window takes are not kept in the browser, so an expired login loses them | Unit tests that switch accounts mid-take; not tried with a real microphone |
| Beat Lab keeps its pattern and shows project drums (2026-12-26) | Pattern, swing and kit come back; any drum track in the project can be edited step by step | Both; the newest drums open if you have no pattern of your own | Step pitch and row pan reach MIX and the exported file; kits are sample variants, not real 808/909 recordings | Unit tests; hidden browser |
| Choose the microphone (2026-12-26) | Pick any connected mic once, used everywhere | Mic menu on MAKE and in the booth (`lib/micChoice.ts`) | Not confirmed on an iPhone or a Shure interface | Unit tests; hidden browser with two fake mics |
| One mixer for tracks, the live band and exports (2026-12-26) | Every channel changes what plays, is saved, can be undone, and is in the exported file | One channel strip (`lib/mixStrip.ts`) builds live playback and export; live band strips sit in the same mixer; real meters; invented readings and dead buttons removed; basic instruments no longer skip the mixer (the sound library ignored where a note was sent); a beat sent to MIX keeps its levels, pan and room | Master undo, the band's reverb and the finished song beside the stems were added later the same day (own row below) | Unit tests; hidden browser meters, solo, mute, export |
| Undo covers automation and nothing else (2026-12-26) | One undo takes back one change, whatever it was | Undo restores the whole project step, automation included; one slider drag is one step | Changes made outside MIX become one step when you return | Hidden browser: undo pan, hall stays |
| Density moves the whole band (2026-12-26) | Less leaves out the weakest notes, more fills the gaps, 60% is the beat as written | Hats, bass, chords and lead (`freeplay/partAmount.ts`); added notes repeat ones already in the part; kick and snare always hold the beat | Texture is held sound, so it does not change; not heard by the user yet | Unit tests; hidden browser note counts at 10, 60 and 100% |
| Astutely runs the band (2026-12-26) | Say what you want in your own words and the live beat changes | Plain orders work with no AI (mute, louder, faster, key, style, new beat); free talk goes to the AI, whose reply can only use a closed list of orders (`live/bandOrders.ts`); a paid render needs a clear order ("space" and "replace" used to start one) | Free talk needs a working AI key on the live site; the orders are read from the reply's text, not native tool calls; on MIX the band must have been opened once | Unit tests with hostile replies; hidden browser with a stand-in AI reply |
| Unused files (2026-12-27) | Nothing in the app that nothing uses | Old copies with a replacement are gone (voice conversion panel, song analysis panel, MIDI controller, effects chain, profile engine, global systems and others) | Features with no replacement and no way in are kept: pitch shift, music-to-code, project sharing, playlists, prompt-to-stems panel, Render request and others | Type check, all tests, production build |
| WebEar measures like an engineer (2026-12-27) | Loudness, tempo, key and timing a producer would agree with; one account never hears another's capture | One decoder and one analyzer for every tool (`audioDecode.ts`, `rhythm.ts`, `mcpAudioAnalysis.ts`): LUFS, true peak, stereo, key, timing against the beat's own grid; captures belong to an account and survive a restart; no charge when there is nothing to judge; a failed capture says why | Songs with a drifting tempo get one average number. Listening needs a working `GEMINI_API_KEY` on the live site; without it only measurements answer. Free Google keys may let Google train on what is sent | Six reference beats against librosa; unit and route tests |
| Song analysis hears the whole song (2026-12-27) | Measured facts plus an AI that listened, and a clear label when it could not | WebEar's measurements and listening AI over the full song (`songAnalysis.ts`); tempo and key are never guessed; uploads no longer start a paid transcription; words already written down are kept | Up to 10 minutes per song; not tried on the live site yet | Unit tests; hidden browser |
| Lyrics analysis gives what the screen shows (2026-12-27) | Real numbers and AI advice in one answer | The full analyzer is connected again (it was unplugged by accident in `a2370b7c`), reads every language, invents nothing when the AI is away | Rhymes are judged by spelling, not sound; themes and mood words are English | Unit and route tests with hostile text |
| Voice conversion checks first, charges after (2026-12-27) | Nothing is charged for a job that cannot work; a cloned voice is only its owner's | Song, voice and keys are checked before the charge; refunds when a job cannot start; clones carry an owner mark; every part can be played and saved | Clones made before this have no owner mark, so only the site owner sees them. Song files are reachable by anyone who has their exact link. Not run with the paid services | Route tests with hostile values; hidden browser |
| MIDI keyboard (2026-12-27) | Plug in and play: every key once, held while pressed, any knob on any fader | One listener for the whole app (`lib/midi/`), sustain pedal, pitch and mod wheels, Learn for the band and MIX, one screen on every studio page | Knobs jump to their position instead of catching up; pads cannot trigger New take or mutes yet; not tried with a real keyboard | Unit tests; hidden browser with a pretend keyboard |
| One chord loop per beat, in the right key (2026-12-26) | Every section comes home to the same chords, and a minor beat uses its own key's chords | Phonk, bounce, afrobeat, jersey club, reggaeton and chill keep one loop of 2 or 4 chords per beat, chosen by its seed, 2 bars a chord. A plain III, VI or VII in a minor loop is now the flat one: C minor's VI was played as A, not Ab, in the progression bank and in planned songs | **Not heard by the user yet.** Phonk has only 5 loops that fit its scale | Tests: same loop in every section and on replay, every loop in key |
| Gaps closed in MIX and replay (2026-12-26) | A beat sounds the same in MIX, in the file and when played again | Beat Lab step pitch and row pan carry over; Last beat brings back recorded loops and which parts played them; a "Band room" send copies the band's own reverb; the stems zip holds the finished song plus clean stems; master level, compressor and limiter can be undone | Stems stay without the master stage on purpose: a limiter reacts to the whole song. Bowed and wind sounds have a longer reverb live. Takes stay on one device: cloud copies would cost storage, so that is the owner's call | Unit tests with hostile loop ids; hidden browser: pitch, pan, reverb tail, stems, undo, loop replay |
| A song's address can only reach its own file (2026-12-27) | Playing a song never reads anything else on the server | The play route built a path from the saved address unchecked; it now uses the one resolver that stays inside the audio folder. Login cookies are no longer written to the upload log | Anyone with a song's exact link can still play it, public or not | Route tests with hostile addresses and another person's songs |
| Listen no longer breaks the beat (2026-12-27) | The mic is analysed at the rate it was designed for, room noise changes nothing, and a voice is always heard | The worklet sends 1,024-sample frames, not every 128 (375 to 47 analyses a second; 94.5% to about 5% of the main thread, measured); nothing counts as a voice while the room is being learned; no performer reaction until someone is heard (`performerPresence.ts`; noise alone raised the kick 36%) | The room is learned once, so noise that starts later can pass for a voice, and the voice threshold is capped at 0.08, so a loud beat on open speakers can too; analysis still runs on the main thread, not a worker; Hear myself (now a plain audio element: raw mic, short delay, capped at 0.6) can still feed back on open speakers, and iPhones ignore the cap; **needs his ear** on his USB headset | Worklet, voice and presence unit tests; Listen on/off in a real browser with a fake mic |
| A headset that leaks the beat into its mic (2026-12-27) | Listen and Hear myself sound the same on any headset | The live mic is compared with the beat; one that hears it is reopened with echo cancellation and remembered (`micLeak.ts`). Hear myself is silent until checked. The MIX vocal recorder and recording panel had their own unlimited monitors; all three are now one, capped, and checked again whenever a beat starts. Loudness sweep: every Organism slider at full is +5 dB at most, highest peak 0.38; no button peaked above 0.31. The band keeps its produced floors until someone is heard. On his USB mixer (it returns its whole mix as the mic) with no mic plugged in: headphones -7 dB with both on before, about -21 after, same as the beat alone | First use of a headset plays a soft one-second hiss to test it, and a leaky one has up to two 22 ms skips; a vocal recorded before the headset is known keeps the leak in that take (later ones are cleaned); the studio player and the band each have their own limiter, nothing limits the two together; his own voice through the cleaned mic is not tested; **needs his ear** | `micLeak.test.ts`, `micMonitor.test.ts`; real Edge on his real headset, measured at the Windows output |
| A new beat opens on its intro (2026-12-27) | Another type of beat, or New take, is a new song and starts at its first section | Both call `fromTheTop()` after the swap, the path Last beat already used | Scenes and Five Fingers rounds still swap in place; pack loops do not rewind; **needs his ear** | 1 unit test; browser run: verse to intro both times |
| The studio is free with no account (2026-12-28) | Make, record, mix and master as a guest; saving and downloading need a free account, and nothing is lost on the way | `ProtectedRoute guests`, one gate for every download and save (`giveFile.ts`, `accountGate.ts`), recordings kept on the device until sign-up, mastering in the browser (`master.ts`) | Audio a browser is playing can still be captured by someone determined; a private window keeps nothing after it closes; a guest's takes are on one device only; smaller AI tools (chat, lyrics, mix advice, code translation) need an account but cost 0 credits, owner to decide; **needs his ear** on the master | Unit tests incl. a scan for downloads that skip the gate; full visitor path on the production build, desktop and phone |
| Every email account has a real address (2026-12-28) | No account exists until its owner proves they can read that inbox | Sign-up emails a 6-digit code and creates the account only when it is typed in: 15 minutes, 5 guesses, one a minute and 5 an hour per address, 20 an hour per connection. Google addresses are already checked | Throwaway inboxes still count as real, and so do Gmail's dots and +tags, so one person can still collect starter credits more than once; codes wait in memory, so a restart means asking for a new one and the site must stay one server; older accounts were not asked to confirm | Route tests incl. guessing, replay, flooding and hostile input; clicked through in a browser |
| Mix advice listens only when asked (2026-12-28) | Sound leaves the browser only on a press, and advice is never based on invented numbers | Opening the mastering page no longer uploads 3 seconds; the button says it does, and silence or a failed upload is an error (`measureMix.ts`) | The measuring still happens on our server though the browser could do it | Unit tests |
| News emails can be stopped in one press (2026-12-29) | Whoever ticked the box can stop from the email itself, with no login, and nobody else is ever sent news | Every news email carries a link to `/unsubscribe` and the header behind the mail app's own Unsubscribe button; the link is signed, only stops news and never expires. `sendNews` (`server/lib/newsEmail.ts`) is the one way to send: it checks the permission and the confirmed address at that moment | **Nothing sends news yet**: there is no screen to write one or send it to everybody, because the owner has not decided what to send. It refuses until `NEWS_POSTAL_ADDRESS` is set, since the law wants a postal address in every such email. Changing `AUTH_TOKEN_SECRET` breaks the links in old emails. Not tried with a real Gmail inbox | Route tests incl. forged, hostile and years-old links and 130 at once |
| Volume sliders work all the way up (2026-12-29) | Every step of a slider is heard, the tuned mix does not move, and nothing clips | Above the tuned level each step adds the same dB, up to +6 (drums, bass) or +9 (the rest, and Master). Every part now uses its mixer channel, after its compressor (`setPartVolume`); Bass and Texture went in before it, and Texture stopped at 52%. Master sits after the glue compressor and before the limiter (`MasterBus.setFaderDb`) | The tuned level itself is still quiet (peaks near 30% of full scale), left alone because it is the approved sound; owner to decide. With every slider at 100% the limiter works hard: 9% of samples are rounded off, so it may sound rough. Beats saved with a slider above its default play louder than before. **His ear, 2026-12-29:** Master at 100% is right for him, with his mixer turned up | Unit tests; the real master chain measured offline, 80% to 100%: +8.9 dB (was about +1). Part sliders not re-measured in the running app |
| Note length slider (2026-12-29, on branch `feat-note-length`, not live) | Notes can be held as long as the music allows, without clashing or blurring, and the written beat does not change by itself | One slider for chords and lead (`freeplay/noteLength.ts`): the middle is as written; up, the lead rings to its next note and chords are struck less and held for up to their whole chord; down, everything is cut short. Nothing rings past its chord. Saved with scenes and beats; older ones open as written | Plucked and struck sounds (piano, bells, guitar) fade by themselves however long they are held. When the chords lead, a new beat still swaps held chords for a busier figure (`toHookGesture`): changing that would also change saved beats. The bass is left alone. **His ear, 2026-12-29:** at 100% it really holds the notes; keep it | Unit tests; slider wiring tested on the screen; played by him on dev |
| Scenes are yours (2026-12-29, on branch `feat-note-length`, not live) | Name them, have them on every device, never lose one to a refresh, a sign-up or a slip of the finger | Rename; Undo after Store; a store drops the starting name; kept in the browser for guests and in the account (`live_scenes`, one row per slot, `server/routes/liveScenes.ts`); a guest's move into the account they make, and never replace what an account already has | Undo holds the last store only, until the page closes. If two devices change the same slot, the last one wins. A scene keeps the settings, not the exact beat, mutes or instruments. The table is created when a server with this code starts | Unit tests with hostile values, two accounts and a failing connection |
| Record shows the mic (2026-12-29, same branch) | You can see that the mic is on, hears you, and is not too loud, before a take is spoiled | A bar while recording: Mic on, too loud, no sound, stopped, or beat only, with a level | It starts when Record does, so there is no level check beforehand. It sees sound cut off at the computer's limit, not a voice already distorted inside a mixer | Unit test of the judging; needs his mixer |
| Band listens no longer cuts a take (2026-12-29, same branch) | The voice is recorded to the end whatever the listening mic does | The take records from its own copy of the mic; before, closing and reopening a leaky mic ended the voice mid-take | If the beat is first noticed in the mic during a take, that take keeps the beat in the voice | Code reading; needs his mixer |
| Every mic stays raw; replaces the 12-27 leaky-headset fix (2026-12-29, same branch) | Record and Band listens never change how the voice or the music sounds, also on a mixer that sends the beat back | No echo cancellation anywhere: it is call mode, and he reported a ruined voice and music on Record and Band listens. A mic that carries the beat is remembered; Band listens learns how loud the beat comes back and only counts more than that as a voice (`beatInMic.ts`); Monitor refuses to play it back; such a take plays its own recording, which has both | The voice recording from such a mixer keeps the beat in it, so in MIX the voice cannot be cleaned or moved apart from the beat. A voice quieter than the returning beat is not heard by the band. Next: subtract our own beat from the take after recording | Unit tests; NOT yet confirmed on his mixer |
| Octave per part (2026-12-30, same branch) | You choose how low or high each part plays | A slider for Bass (Normal to 2 higher), Chords and Texture (1 lower to 1 higher) and Melody (2 lower to 1 higher), in whole octaves, on that part's own card in the mixer; Normal is where the band always put it. Kept in scenes and beats | The bass has no lower setting (it already sits at the bottom of what can be heard); drums have none (they play no notes). A melody already near the end of its instrument moves less than the slider says; a chord going lower drops the root the bass is already playing | Unit tests on the notes played; needs his ear |
| Organism sessions and profiles are private (2026-12-30, same branch) | Only their owner can read, save or rebuild them | The routes need a sign-in; a user id in the address must be your own; a saved session always goes to whoever is signed in, and an id that is somebody else's cannot be overwritten (`onlyOwn.ts`) | The overwrite rule itself is in the database query and was not run against a real database | Route tests with another user, a guest and hostile ids |
| Signed in means signed in (2026-12-30, same branch) | Every call to our server works for as long as the app shows you as signed in, and a dead connection says so | Voice clones, takes, stems, song renders and sharing now send the saved login key (`serverFetch`); when the server does not answer, the page says it can't reach CodedSwitch and keeps trying | Other plain `fetch` calls may remain. The "Can't reach CodedSwitch" page has no test | Unit tests for `serverFetch`; retry page by code only |
| Bug hunt, first two batches (2026-12-30, same branch) | No button that does nothing, no promise the band does not keep, every control has a spoken name, guests see no errors | Removed Master Full Song from the lyrics page and the AI label call nobody waited for; guests can browse the sample list; landing text says what Band listens really does; landing pages fit a phone | Open: guest Share and Render with ACE show an error instead of the account box; stopping a preview early says it failed; some messages expose setup details | Types and lint |
| The booth is the one place for recordings (2026-12-30, same branch) | One Record button and one player, with every take in one list whatever was recorded | The top Record button, the "Your last take" strip and Play take are gone. The booth's Record takes voice, beat and MIDI together; every recording lands in its list, also one with no voice or stopped on another page; playing a take stops the band, and recording stops the take. Every take sends, downloads and shares everything it holds. The waveform has a playhead: press or drag to jump, pause keeps the place. On a wide screen the booth stays in view while the band scrolls. `/organism` has the same booth and the same takes. The bottom bar's Record shows only in MIX | A take recorded with a plain mic plays the voice without the beat: the owner was wary of adding the beat, so it waits for his OK (+ MIX still sends both). The booth's count-in is gone, because the band is already playing. MIX keeps its own Record, which records at a place in the song | Unit tests; needs his mixer |
| Every take is whole, and can be fixed (2026-12-30, same branch) | Punch-in as in any DAW: hear the run-up, record over the bad part, the old take comes back after it, nothing is lost; each take carries its own beat and settings | Each booth take keeps its own voice, beat recording, notes, MIDI, mix, key and muted parts; the older copies of "the last take" are gone, and one saved before this moves into its take. **Fix from here** plays 4 seconds up to the playhead, records until Stop (or the end), and saves a NEW take. A mixer that records the beat with the voice is lined up by measuring the beat in the sound, and the old voice is not played into it. **+ MIX** from such a mixer sends the parts and beat recording muted, so the beat plays once. The dead punch boxes in the MIX recording window are removed | The run-up is 4 seconds, not a chosen number of bars, and there is no preset end point: you press Stop. Fix needs a voice and its beat recording, so older mic-only takes do not offer it. If the beat is never clear enough in a mixer recording to measure, a usual delay is assumed. A fixed take is a WAV, which is bigger. The lyrics text is not updated by a fix | 15 unit tests; **browser with a pretend mixer**: beat 100.0 ms late before, inside and after the new part, old voice gone from it, nothing before it changed; plain mic too. **Needs his mixer and his ear** |
| Every artist has their own beats and drums (2026-12-30, same branch) | No two styles sound like one another; a beat you kept never changes | Each of the 30 type beats has its own book (`rap/beatBooks.ts`): kick patterns, chord loops, hat and ghost-note feels, and a shelf of drum recordings, all from the approved list. No two artists of one family share a kick pattern, a hat feel or a kick, snare, closed hat or clap; a test holds that. Each drum is picked on its own (one shared number used to give a style three kits). New take and a style change bring new drums on the downbeat. Beats carry the set their number points into, so older ones replay as before, and Wake plays one beat from bar 1 (its first bar used to be another one) | The patterns are first drafts by rule, not checked by ear or against real beats. Three 6 Mafia, Juvenile, Burna Boy, Lil Uzi Vert, Bad Bunny and Drake still have no rap rules: new kicks and drums only. Only two ringing hats are approved, so all share them. A seed number typed in by hand from before today plays a new beat | Old and new code compared note for note on 360 old beats and the approved trap beat (seed 404); drums watched in a hidden browser; needs his ear |
| Guest refusals stay quiet (2026-12-31) | Every button that needs an account asks for it itself, by name, and carries on after sign-up | Share, ACE, mastering advice, saving and downloads do. Every other request opens the general box ("use this"), and failure toasts raised within 300 ms of it are dropped in `use-toast.ts` | About 20 screens each have their own error handling; the shared rule covers all of them now. An unrelated failure in that same 300 ms would be hidden too | Tests, and a click-through as a guest |
| Every MIX menu does what it says (2026-12-31) | No menu item, icon, tab or workflow that only shows a message; edits work on the track you clicked and can be undone | Insert, delete and duplicate time, fades, normalize, reverse, bounce, freeze, flatten, markers, loop length, metronome and the instrument list are real; track groups (mute, solo and volume together) and a triplet grid are new; windows open above the bars; each workflow opens what its card promises; items that did nothing are gone. Every item was clicked in a test browser | The timeline is 4/4 only. A group is not a bus: no effects on the whole group, and pan stays per track. You select one track at a time (the group box picks several). Adding or moving a section marker is not in Undo. Freezing the drums stops them ducking other tracks. Opening a view in a new window opens a second copy of the project, and the copy saved last wins. Desktop Output needs a program on the computer that is not offered to anyone yet. How any of it sounds has not been heard | Each needs its own design: a bus in the mixer, bar lengths in every scheduler, one history for tracks and markers, and one project shared by two windows |
| Gemini leads the AI (2026-12-31) | Every AI feature asks Gemini first, with one shared caller, paid backups only when it cannot answer, and real spend visible in the app | Chat, lyrics, translator, mixing advice, and sample pack ideas ask Flash, then Flash Lite, then Claude, ChatGPT and Grok; The Organism uses no AI to play: song plans, section changes and loop arranging are rules only, so a free beat costs nothing. Its mic no longer sends your voice to be written down. The words video still does, when asked, for 5 credits. Pickers that changed nothing are gone | The AI planner (Pro first) and conductor are written but nothing calls them: they wait for the user's ear, then become a paid button or go. The translator, mixing advice, mastering advice, arrangement, chat and AI bass charge no credits. Code to music is rules only: its AI version (`aiEnhancer.ts`, Pro first) has no button. Transcription is still OpenAI until Gemini is tested on real rap vocals. No spend figure or alert in the app: Google's $250 monthly cap is the stop | Whether code to music should use AI is a product choice; transcription needs real vocals to judge |
| Recording leaves the beat alone (2026-12-31) | What you hear before Record is what goes on the take | Record only keeps the beat from fading; it no longer steps the band down or switches its song sections off, which silenced most parts for many bars. The mic sign says to turn the mixer's USB channel down, not the mic, when the beat comes in with the voice | Not yet recorded on the owner's own mixer. A mixer the app has not met can take longer than 15 seconds to be recognised, and until then the sign says to turn the mic down | Unit tests; every part's level measured in a hidden browser before, during and after a take |
