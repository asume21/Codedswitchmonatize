import { useEffect } from "react";
import { Link } from "wouter";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";

/** Who is behind CodedSwitch. `photo` and `linkedin` only show once they are filled in. */
const FOUNDER: { name: string; role: string; photo?: string; linkedin?: string } = {
  name: "Rusty Alsup",
  role: "Founder and Developer",
  linkedin: "https://www.linkedin.com/in/rusty-alsup-20a7a63a1",
};

export default function AboutPage() {
  // Reached from the landing footer, the page would otherwise open scrolled down.
  useEffect(() => { window.scrollTo(0, 0); }, []);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0a0d12] text-slate-100">
      <header className="mx-auto flex max-w-4xl items-center justify-between px-5 py-5">
        <Link href="/" className="flex items-center gap-2.5 text-lg font-black tracking-tight">
          <LogoMark className="h-7 w-7 text-cyan-300" /> CodedSwitch
        </Link>
        <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-300 hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Home
        </Link>
      </header>

      <main id="main-content" className="mx-auto max-w-4xl px-5 pb-20 pt-10">
        <h1 className="!text-5xl !font-black !leading-[0.95] !tracking-tight sm:!text-6xl">About CodedSwitch</h1>
        <p className="mt-6 max-w-2xl text-lg text-slate-300">
          CodedSwitch is a band that follows your voice. Turn on your mic, start rapping, and the beat, bass and melody
          move with you. The more you use it, the more it learns your sound.
        </p>

        {/* A div: the theme draws a card around every <section>. */}
        <div className="mt-16 border-t border-white/10 pt-12">
          <h2 className="!text-3xl !font-black !tracking-tight sm:!text-4xl">Founder</h2>
          <div className="mt-8 flex flex-col gap-8 sm:flex-row">
            {FOUNDER.photo && (
              <img
                src={FOUNDER.photo}
                alt={FOUNDER.name}
                className="h-40 w-40 shrink-0 rounded-2xl border border-white/10 object-cover"
              />
            )}
            <div>
              <h3 className="text-xl font-bold">{FOUNDER.name}</h3>
              <p className="mt-1 font-semibold text-cyan-300">{FOUNDER.role}</p>
              <p className="mt-4 max-w-2xl text-lg text-slate-300">
                I'm Rusty. I've been freestyling since I was 16, and I always wanted a beat that would listen to me and
                move when I moved. I couldn't get that out of a regular beat, so I built it myself.
              </p>
              <p className="mt-4 max-w-2xl text-lg text-slate-300">
                Before this I spent about ten years in live AV, touring the US and building the big LED screens you see at
                shows. Now I run CodedSwitch LLC out of Utah, and we're a member of the NVIDIA Inception program.
              </p>
              <div className="mt-6 flex flex-wrap gap-x-8 gap-y-3 font-bold">
                {FOUNDER.linkedin && (
                  <a href={FOUNDER.linkedin} target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200">
                    LinkedIn
                  </a>
                )}
                <a href="mailto:support@codedswitch.com" className="text-cyan-300 underline underline-offset-4 hover:text-cyan-200">
                  support@codedswitch.com
                </a>
              </div>
            </div>
          </div>
        </div>

        <Link href="/studio/make" className="mt-16 inline-flex items-center gap-3 rounded-xl bg-cyan-400 px-7 py-4 text-lg font-black text-black hover:bg-cyan-300">
          Start a beat <ArrowRight className="h-5 w-5" />
        </Link>
      </main>
    </div>
  );
}
