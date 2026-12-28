# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## ⚠️ Continuity — assume the user is CONTINUING prior work

A new chat almost always continues work from a previous one, and the user will NOT
always say "this is the thing from before." Treating a continuation as a brand-new
idea — and designing/building from scratch — is how this repo accumulates duplicate
specs and competing systems (the "doubles"). Before acting on the first request:

1. **Search before you build.** Check `docs/superpowers/specs/` and
   `docs/superpowers/plans/`, recent `git log`, the auto-memory `MEMORY.md`
   pointers, and the relevant code for the topic. A SessionStart hook surfaces
   recent commits + the specs/plans list at the start of every session — read it.
2. **Extend, never duplicate.** If a spec/plan already covers the topic, continue
   THAT file. Do not write a second spec for the same concern — consolidate into
   the existing one.
3. **When in doubt, ask if this continues earlier work** before starting a design.

## ⚠️ Fixes: state the target, record the gap, verify the right way

1. **Before building a fix, state the best-practice design** (the target).
2. **If you ship less than the target, say so** — in the commit message AND as a
   row in the "Target vs. Shipped" table at the bottom of
   `docs/product-review.md`, with *why* it was deferred. Every gap is also a
   ranked item in that doc's fix list. Never present a pragmatic fix as the
   final design.
3. **Verify the right way before calling it shipped**: unit tests for logic,
   clicking through the running app for UI/wiring, and the user's ear for
   anything about how the music sounds (tests can't hear).

## ⚠️ User text going somewhere new is hostile until proven otherwise

When user-controlled text (song names, usernames, captions, chat messages,
filenames, URL params) starts flowing into a NEW place — HTML/meta tags,
SQL, shell/ffmpeg args, file paths, redirects, AI prompts, another user's
view or browser storage — treat it as hostile and check that path before
shipping: escape/encode for the destination, bound its size, whitelist its
shape, and scope it to its owner. Add a test with a hostile value. (Three
such holes slipped into fixes on 2026-10-09: `$'` in a song name injecting
HTML via `String.replace`, a chat cap bypassed through a second field, and a
shared browser handing one account's takes to the next.)

## Project Overview

**CodedSwitch Studio** — a live, rule-based band for rappers, in the browser. The beat is made by rules, not AI; AI tools (song generation, stems, voices) are optional extras paid with prepaid credits via Stripe. Code to music and the code scanner are part of the product too.

**Who can do what (2026-12-28):** making beats, recording, mixing and mastering need no account. Saving a project or getting a file needs a free account: every download goes through `client/src/lib/giveFile.ts`, every save through `needAccountTo()` in `accountGate.ts`. A guest's work stays on their device (`localAudio.ts`) and moves into the account when they sign up. An email account exists only after the emailed 6-digit code is typed in (`server/lib/pendingSignup.ts`). Never write "unlimited", "no limit" or "forever" in anything users read.

## Commands

```bash
# Development — client (Vite) on http://localhost:5001, server (Express) on :4001.
# Ports are authoritative in vite.config.ts (port: 5001, strictPort) and the
# package.json dev:server script (set PORT=4001, which OVERRIDES .env PORT=4000).
# Ignore the stale :5000/:4000 in .env and the server/index.ts dev-default comment.
npm run dev

# Build for production
npm run build

# Type checking
npm run check

# Linting
npm run lint
npm run lint:fix

# Tests
npm test              # Playwright E2E
npm run test:unit     # Vitest unit tests
npm run test:ui       # Playwright with UI

# Database schema push
npm run db:push
```

## Architecture

### Stack
- **Client:** React 18, Vite, TypeScript, TailwindCSS, shadcn/ui (Radix), Wouter router, TanStack Query, Zustand
- **Audio:** Tone.js, Web Audio API, Web MIDI API, soundfont-player (General MIDI)
- **Server:** Express 4, TypeScript, PostgreSQL, Drizzle ORM
- **AI:** xAI Grok (primary), OpenAI, Gemini, HuggingFace, Replicate, Anthropic
- **Payments:** Stripe subscriptions + credit ledger
- **Storage:** Google Cloud Storage / AWS S3

### Monorepo Layout
```
client/src/   — React frontend
server/       — Express backend
shared/       — Drizzle schema + shared TypeScript types
```
All three share one root `package.json` and `tsconfig.json`.

### Frontend Routing (`client/src/App.tsx`)
Uses Wouter. Routes split into three tiers:
1. **No providers** — `/`, `/login`, `/signup`
2. **Lightweight providers** — `/dashboard`, `/social-hub`, `/settings`, `/ai-assistant`, `/vulnerability-scanner`, etc.
3. **Full audio provider stack** — `/studio` only, open to guests (and `/lyric-lab` which opens studio to the lyrics tab)

All legacy studio routes (`/beat-studio`, `/melody-composer`, `/piano-roll`, etc.) redirect to `/studio`.

### Audio Provider Stack (studio only)
Providers nest in this order inside `App.tsx` (outermost → innermost):
```
PresenceProvider → TrackStoreProvider → TransportProvider → GlobalAudioProvider →
InstrumentProvider → StemGenerationProvider → AstutelyCoreProvider →
StudioSessionProvider → SongWorkSessionProvider → SessionDestinationProvider
```
TrackStoreProvider must wrap TransportProvider because TransportProvider calls `useTrackStore()`.
`GlobalOrganismWrapper` wraps the entire app (outside routing).

### Single Source of Truth — Audio Clock
- **TransportContext** is the sole owner of `Tone.Transport.start/stop` and `pianoRollScheduler` lifecycle.
- **`getAudioContext()`** (`client/src/lib/audioContext.ts`) is the single shared `AudioContext` — all components must use it (no `new AudioContext()`).
- The Organism's `GeneratorOrchestrator` does NOT stop Tone.Transport — it only silences its generators. It will defensively start Transport if not already running.

### Studio UI (`client/src/components/studio/StudioShell.tsx` owns surface routing; `UnifiedStudioWorkspace.tsx` is the MIX surface)
Workspace is **5 surfaces** (`StudioShell.tsx` `SURFACES` array), reached at `/studio/<surface>`:

1. **MAKE** — live performance and voice: the Organism Command Center, real-time capture/looping, vocal input. `surfaces/MakeSurface.tsx`.
2. **MIX** — production canvas: Beat Maker, Piano Roll, Mixer. `UnifiedStudioWorkspace.tsx`.
3. **ASTUTELY** (`ai`) — the AI cockpit: mastering, stems, arrangement builder, and the assistant. `surfaces/AstutelySurface.tsx`.
4. **LIBRARY** — Sample Library and saved beats/projects. Mounts `pages/sample-library`.
5. **SHARE** — Social Hub and user/artist profiles. `surfaces/ShareSurface.tsx`.

### Naming — two public nouns, hold them everywhere
- **Organism** = the real-time generative band (`features/organism/*`, `organism/*`, `OrganismCommandCenter`). Lives on the MAKE surface for authed users; `/organism` is the public guest demo.
- **Astutely** = the AI assistant/chat + the ASTUTELY surface cockpit (`AstutelyChatbot`, `AstutelyCoreContext`, `AstutelySurface`).
- Retired from UI copy: "WOW Mode", "AI Brain", "AI Chat", "Neural Engine", "holographic/neural" melody language. (Decorative "Holographic" styling copy in the mixer/loop-matrix is a separate visual-polish item.)

Legacy tab placements:
- **Lyrics** — primary home is **MAKE**; also a side-panel inside **MIX** for track-attached editing.
- **Song Uploader** — moved into **LIBRARY**.
- **Code Translator** and the **Assistant** — global overlays triggered from ⌘K, available from any surface (`?modal=translator` / `?modal=assistant`).

### Organism / AI Agent System (`client/src/features/organism/` + `client/src/organism/`)
The "Organism" is the AI music generation agent. It orchestrates generators via `GeneratorOrchestrator.ts`. `OrganismProvider` / `OrganismContext` expose controls; `GlobalOrganismWrapper` keeps it alive across all routes.

### Server Routes (`server/routes/`)
All mounted at `/api/*`. Key modules: `ai.ts`, `audio.ts`, `songs.ts`, `social.ts`, `astutely.ts`, `lyrics.ts`, `credits.ts`, `auth.ts`, `vulnerability.ts`, `voiceConvert.ts`, `stemGeneration.ts`.

### Shared Schema (`shared/schema.ts`)
Drizzle ORM table definitions used by both server (queries) and client (inferred types). Core tables: `users`, `userSubscriptions`, `creditTransactions`, `projects`, `beatPatterns`, `melodies`, `lyrics`, `vulnerabilityScans`.

### Key Patterns
- `client/src/main.tsx` imports `./lib/globalAudioKillSwitch` **first** — this patches `window.Audio` globally before React mounts.
- `server/storage.ts` exports a `storage` singleton (MemStorage in dev, DatabaseStorage in prod).
- Vite dev server (`:5001`) proxies `/api/*` to Express on port `4001`.
- `AI_HANDOFF.md` in the root tracks cross-session context — update it after major changes.
