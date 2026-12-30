import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Wand2, Music2, Sliders, Download, ChevronRight, Sparkles, Radio, Layers } from "lucide-react";

export default function ProAudioLanding() {
  return (
    <div className="min-h-screen bg-black text-white">
      {/* Nav */}
      <nav className="fixed top-0 inset-x-0 z-50 flex items-center justify-between px-6 py-4 bg-black/80 backdrop-blur border-b border-white/10">
        <Link href="/" className="text-xl font-black tracking-tight text-cyan-400">CodedSwitch</Link>
        <div className="flex items-center gap-3">
          <Link href="/login"><Button variant="ghost" size="sm" className="text-white/70 hover:text-white">Log in</Button></Link>
          <Link href="/signup"><Button size="sm" className="bg-cyan-500 hover:bg-cyan-400 text-black font-bold">Try Free</Button></Link>
        </div>
      </nav>

      {/* Hero */}
      <section className="pt-32 pb-20 px-6 text-center max-w-4xl mx-auto">
        <Badge className="mb-6 bg-cyan-500/20 text-cyan-400 border-cyan-500/30">AI Audio Generator</Badge>
        <h1 className="text-5xl md:text-6xl font-black mb-6 leading-tight">
          Generate Pro-Quality Audio with AI
        </h1>
        <p className="text-xl text-white/60 mb-10 max-w-2xl mx-auto">
          Type a genre, mood, and BPM. CodedSwitch's AI generates studio-ready beats, stems, and full tracks in seconds — no plugins, no DAW required.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <Link href="/signup">
            <Button size="lg" className="bg-cyan-500 hover:bg-cyan-400 text-black font-black text-lg px-8">
              Generate Your First Track <ChevronRight className="ml-2 w-5 h-5" />
            </Button>
          </Link>
          <Link href="/organism">
            <Button size="lg" variant="outline" className="border-white/20 text-white hover:bg-white/10">
              See Live Demo
            </Button>
          </Link>
        </div>
      </section>

      {/* Features */}
      <section className="pb-24 px-6 max-w-5xl mx-auto">
        <div className="grid md:grid-cols-2 gap-6">
          {[
            {
              icon: Wand2,
              title: "Text-to-Music Generation",
              desc: "Describe your track — trap, dark, 140 BPM — and AI writes the style tags and generates audio via ACE-Step diffusion model.",
            },
            {
              icon: Layers,
              title: "Stem-Level Control",
              desc: "Download individual stems: drums, bass, melody, and chords separately. Mix them in any DAW or right inside CodedSwitch Studio.",
            },
            {
              icon: Sliders,
              title: "Genre & Mood Presets",
              desc: "Choose from Trap, Boom Bap, Drill, R&B, Afrobeats, and more. Each preset tunes BPM range, scale, and instrumentation automatically.",
            },
            {
              icon: Download,
              title: "Instant WAV Export",
              desc: "Every generated track downloads as a 44.1kHz WAV file, ready for mastering, sampling, or release.",
            },
          ].map(({ icon: Icon, title, desc }) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/5 p-6">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/20 flex items-center justify-center mb-4">
                <Icon className="w-5 h-5 text-cyan-400" />
              </div>
              <h3 className="text-lg font-bold mb-2">{title}</h3>
              <p className="text-white/60 text-sm leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="pb-24 px-6 text-center">
        <div className="max-w-2xl mx-auto rounded-3xl border border-cyan-500/20 bg-cyan-500/5 p-12">
          <Sparkles className="w-10 h-10 text-cyan-400 mx-auto mb-4" />
          <h2 className="text-3xl font-black mb-4">Start Generating for Free</h2>
          <p className="text-white/60 mb-8">No credit card required. Free plan includes 5 generations per month.</p>
          <Link href="/signup">
            <Button size="lg" className="bg-cyan-500 hover:bg-cyan-400 text-black font-black px-10">
              Create Free Account
            </Button>
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/10 px-6 py-8 text-center text-white/30 text-sm">
        © 2026 CodedSwitch · <Link href="/" className="hover:text-white/60">Home</Link> · <Link href="/studio" className="hover:text-white/60">Studio</Link> · <Link href="/pricing" className="hover:text-white/60">Pricing</Link>
      </footer>
    </div>
  );
}
