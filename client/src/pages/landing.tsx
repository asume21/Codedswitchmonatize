import { DISCORD_INVITE } from "@/lib/socialLinks";
import { Link } from "wouter";
import { ArrowRight, Drum, Ear, KeyRound, ListMusic, Play } from "lucide-react";
import { MEMBERSHIP_TIER_INFO } from "@shared/membershipTiers";
import { useAuth } from "@/contexts/AuthContext";
import { LogoMark } from "@/components/brand/Logo";

/** The studio's MAKE surface: the band and the mic, open to anyone. */
const START = "/studio/make";

// A bar of trap, drawn the way the beat maker shows it: 1 is a hit, 2 a loud one.
const BAR = [
  { name: "808", color: "bg-violet-400", hits: "2000001000200000" },
  { name: "Snare", color: "bg-orange-400", hits: "0000000020000000" },
  { name: "Hats", color: "bg-cyan-300", hits: "2010201120102111" },
];

const STEPS = [
  { title: "Start the beat", text: "Drums, 808, chords and a lead, playing together in one key. Let it play, or ask for a new take." },
  { title: "Rap over it", text: "Keep the beat steady, or turn on Band listens and it reacts to you. Record your take when you're ready." },
  { title: "Mix it", text: "Your voice gets its own track. Set levels, cut, move and fix the notes." },
  { title: "Master it", text: "One button brings the song up to streaming loudness. Play it back next to your mix." },
];

const MODES = [
  { name: "Heat", text: "Aggressive", color: "border-orange-500 text-orange-300" },
  { name: "Ice", text: "Sparse and clean", color: "border-cyan-400 text-cyan-300" },
  { name: "Smoke", text: "Laid back", color: "border-violet-400 text-violet-300" },
  { name: "Gravel", text: "Mid-tempo grit", color: "border-yellow-500 text-yellow-300" },
  { name: "Glow", text: "Melodic, uplifting", color: "border-emerald-400 text-emerald-300" },
];

const HERO_PHOTO = "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&q=70&w=1600";

const BAND = [
  { icon: Drum, title: "Plays the beat", text: "Drums, 808, chords and melody, worked out live by rhythm and harmony rules." },
  { icon: Ear, title: "Hears you", text: "With Band listens on, the kick hits harder when you do, and the melody steps back while you rap." },
  { icon: KeyRound, title: "Finds your key", text: "Sing a melody and the lead can move to the key it hears." },
  { icon: ListMusic, title: "Moves like a song", text: "It goes from intro to verse to hook, so you know where the beat is going." },
];

const PEOPLE = [
  { title: "Rappers and freestylers", text: "A beat to rap over in one press, and a band that can answer you." },
  { title: "Bedroom producers", text: "Start from a full beat, then open it up and change any part." },
  { title: "Anyone with an idea", text: "You don't need gear or music theory. Press start and see what comes out." },
];

const CODE = ["function drop(bars) {", "  for (const bar of bars) {", "    if (bar.loud) kick();", "    else hats();", "  }", "}"];

const COSTS = [
  { title: "Free, no account", items: ["Making and playing beats", "Recording your vocals", "Mixing and mastering", "Listening to the finished song"] },
  { title: "Free account", items: ["Save your projects", "Download your WAV files", "Share songs with other artists"] },
  { title: "Prepaid credits", items: ["AI song and beat generation", "Splitting a song into stems", "Voice conversion"] },
];

export default function Landing() {
  const { isAuthenticated } = useAuth();
  const monthly = `$${(MEMBERSHIP_TIER_INFO.CREATOR.price / 100).toFixed(2)}`;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0a0d12] text-slate-100">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <span className="flex items-center gap-2.5 text-lg font-black tracking-tight">
          <LogoMark className="h-7 w-7 text-cyan-300" /> CodedSwitch
        </span>
        <nav className="flex items-center gap-5 text-sm font-semibold">
          <a href="#cost" className="hidden text-slate-300 hover:text-white sm:inline">What it costs</a>
          <Link href={isAuthenticated ? "/dashboard" : "/login"} className="text-slate-300 hover:text-white">
            {isAuthenticated ? "Dashboard" : "Log in"}
          </Link>
        </nav>
      </header>

      <main id="main-content">
        <div className="relative isolate">
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-cover bg-center"
          style={{ backgroundImage: `linear-gradient(90deg, rgba(10,13,18,.93) 25%, rgba(10,13,18,.62)), linear-gradient(0deg, #0a0d12, transparent 35%), url("${HERO_PHOTO}")` }}
        />
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-10 lg:grid-cols-[1.1fr_1fr] lg:pt-20">
          <div>
            <h1 className="!text-5xl !font-black !leading-[0.95] !tracking-tight sm:!text-7xl">
              Just play a beat. Or make it follow your voice.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-slate-300">
              CodedSwitch is a live band for rappers. Press start and it plays you a full beat, no mic needed. Turn on
              Band listens and it reacts while you rap. Record, mix and master, all in your browser. No AI makes your
              beat: it is played live from real rhythm and harmony rules.
            </p>
            <Link
              href={START}
              className="mt-8 inline-flex items-center gap-3 rounded-xl bg-cyan-400 px-7 py-4 text-lg font-black text-black hover:bg-cyan-300"
              data-testid="landing-start"
            >
              <Play className="h-5 w-5" /> Start a beat <ArrowRight className="h-5 w-5" />
            </Link>
            <p className="mt-4 text-sm text-slate-400">Free. No account, nothing to install.</p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0a0d12]/85 p-5" aria-hidden="true">
            {BAR.map((row) => (
              <div key={row.name} className="flex items-center gap-3 py-2">
                <span className="w-12 text-xs font-bold text-slate-400">{row.name}</span>
                <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: "repeat(16, minmax(0, 1fr))" }}>
                  {[...row.hits].map((hit, step) => (
                    <span
                      key={step}
                      className={`h-9 rounded-sm ${hit === "0" ? (step % 8 < 4 ? "bg-white/10" : "bg-white/5") : row.color} ${hit === "1" ? "opacity-60" : ""}`}
                    />
                  ))}
                </div>
              </div>
            ))}
            <div className="mt-3 flex items-center gap-3 border-t border-white/10 pt-4">
              <span className="w-12 text-xs font-bold text-slate-400">You</span>
              <div className="flex h-12 flex-1 items-center gap-1">
                {[20, 55, 80, 40, 90, 65, 30, 10, 45, 85, 100, 60, 75, 35, 50, 15, 60, 95, 70, 40, 25, 55, 80, 30].map((height, i) => (
                  <span key={i} className="flex-1 rounded-full bg-pink-400" style={{ height: `${height}%` }} />
                ))}
              </div>
            </div>
          </div>
        </div>
        </div>

        <div className="border-y border-white/10 bg-black/40">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">From nothing to a finished song</h2>
            <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, i) => (
                <li key={step.title} className="border-t-2 border-cyan-400 pt-4">
                  <h3 className="text-lg font-bold">{i + 1}. {step.title}</h3>
                  <p className="mt-2 text-slate-300">{step.text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-10 max-w-3xl text-slate-300">
              Want more control? The studio has a beat maker, a piano roll and a mixer with a fader for every part.
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Meet the Organism, your live band</h2>
          <ul className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {BAND.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <Icon className="mt-1 h-6 w-6 shrink-0 text-cyan-300" aria-hidden="true" />
                <div>
                  <h3 className="text-lg font-bold">{title}</h3>
                  <p className="mt-1 text-slate-300">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto max-w-6xl border-t border-white/10 px-5 py-16">
          <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Pick a mood. The whole band changes.</h2>
          <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {MODES.map((mode) => (
              <li key={mode.name} className={`rounded-xl border-l-4 bg-white/[0.03] p-4 ${mode.color}`}>
                <span className="block text-xl font-black">{mode.name}</span>
                <span className="text-sm text-slate-300">{mode.text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="border-t border-white/10 bg-black/40">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Who it's for</h2>
            <ul className="mt-8 grid gap-8 md:grid-cols-3">
              {PEOPLE.map((person) => (
                <li key={person.title}>
                  <h3 className="text-lg font-bold">{person.title}</h3>
                  <p className="mt-2 text-slate-300">{person.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 lg:grid-cols-2">
          <div>
            <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Turn code into music</h2>
            <p className="mt-4 text-lg text-slate-300">
              Paste in some code and its loops, branches and names become a song: a key, a tempo and a drop with a hook.
              It's the switch in CodedSwitch.
            </p>
            <Link href="/codebeat" className="mt-6 inline-flex items-center gap-2 font-bold text-emerald-300 underline underline-offset-4 hover:text-emerald-200" data-testid="landing-codebeat">
              Try code to music <ArrowRight className="h-4 w-4" />
            </Link>
            <p className="mt-3 text-sm text-slate-400">
              Got code to check? There's also a{" "}
              <Link href="/vulnerability-scanner" className="underline underline-offset-4 hover:text-white">code scanner</Link>.
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5" aria-hidden="true">
            {CODE.map((line, i) => (
              <div key={i} className="flex items-center gap-4 py-1.5">
                <code className="w-52 shrink-0 whitespace-pre font-mono text-xs text-emerald-200 sm:w-60 sm:text-sm">{line}</code>
                <span className="h-3 rounded-full bg-emerald-400/70" style={{ width: `${[18, 30, 38, 26, 14, 8][i]}%` }} />
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-white/10 bg-black/40">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Share it with other artists</h2>
            <p className="mt-4 max-w-2xl text-lg text-slate-300">
              Post your songs in the Social Hub, follow artists you like, message them and invite them to work on a track.
            </p>
            <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3 font-bold">
              <Link href="/social-hub" className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200">Open the Social Hub</Link>
              <a href={DISCORD_INVITE} target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200">Join the Discord</a>
            </div>
          </div>
        </div>

        <div id="cost" className="border-t border-white/10">
          <div className="mx-auto max-w-6xl px-5 py-16">
            <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">What it costs</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {COSTS.map((cost) => (
                <div key={cost.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
                  <h3 className="text-xl font-bold">{cost.title}</h3>
                  <ul className="mt-4 space-y-2 text-slate-300">
                    {cost.items.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-6 max-w-3xl text-slate-300">
              The AI tools are extras, and you only pay for the ones you use. Buy credits when you need them, or get them
              monthly from {monthly}.{" "}
              <Link href="/pricing" className="font-semibold text-cyan-300 underline underline-offset-4">See credit prices</Link>
            </p>
          </div>
        </div>

        <div className="border-t border-white/10 bg-black/40">
          <div className="mx-auto max-w-6xl px-5 py-20 text-center">
            <h2 className="!text-4xl !font-black !tracking-tight sm:!text-5xl">Start making music right now</h2>
            <Link href={START} className="mt-8 inline-flex items-center gap-3 rounded-xl bg-cyan-400 px-7 py-4 text-lg font-black text-black hover:bg-cyan-300">
              <Play className="h-5 w-5" /> Start a beat <ArrowRight className="h-5 w-5" />
            </Link>
            <p className="mt-4 text-sm text-slate-400">Free. No account, nothing to install.</p>
          </div>
        </div>
      </main>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-3 px-5 py-8 text-sm text-slate-400">
          <span>© 2026 CodedSwitch</span>
          <Link href="/about" className="hover:text-white">About</Link>
          <Link href="/blog" className="hover:text-white">Blog</Link>
          <Link href="/developers" className="hover:text-white">Developers</Link>
          <a href={DISCORD_INVITE} target="_blank" rel="noopener noreferrer" className="hover:text-white">Discord</a>
          <Link href="/privacy" className="hover:text-white">Privacy</Link>
          <Link href="/terms" className="hover:text-white">Terms</Link>
          <a href="mailto:support@codedswitch.com" className="hover:text-white">Support</a>
        </div>
      </footer>
    </div>
  );
}
