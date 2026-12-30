import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useTracks, type StudioTrack } from "@/hooks/useTracks";
import { useTransport } from "@/contexts/TransportContext";
import { useStudioSession } from "@/contexts/StudioSessionContext";
import { createTrackPayload } from "@/types/studioTracks";
import ProBeatMaker, { type PatternForMix } from "./ProBeatMaker";
import { TrackDrumGrid } from "./TrackDrumGrid";
import AIBassGenerator from "./AIBassGenerator";
import LoopLibrary from "./LoopLibrary";
import { Music, SlidersHorizontal, Waves, Rocket, Sparkles, Package, Library } from "lucide-react";
import PackGenerator from "@/components/producer/PackGenerator";

// Tabs: Pro Beat Maker, Bass Studio (AIBassGenerator), Loop Library, and Pack Generator
type BeatLabTab = "pro" | "bass-studio" | "loop-library" | "pack-generator";

interface BeatLabProps {
  initialTab?: BeatLabTab;
  isActive?: boolean;
  projectTracks?: StudioTrack[];
  /** The track selected in MIX: if it is drums, they are what you see. */
  openTrackId?: string | null;
  onEditDrums?: (trackId: string, notes: any[]) => void;
  onAddTrack?: (track: StudioTrack) => void;
}

const OWN_PATTERN = "own-pattern";
const NO_TRACKS: StudioTrack[] = [];

export default function BeatLab({ initialTab = "pro", isActive = false, projectTracks = NO_TRACKS, openTrackId, onEditDrums, onAddTrack }: BeatLabProps) {
  const { addTrack } = useTracks();
  const { tempo } = useTransport();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<BeatLabTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const session = useStudioSession();
  /** Drums made elsewhere in this project, an Organism beat included. */
  const drumTracks = projectTracks.filter((t) => t.kind === "beat" && t.notes?.length);
  const opened = drumTracks.find((t) => t.id === openTrackId);
  const [pickedId, setShownId] = useState<string | null>(opened?.id ?? null);
  // Until you pick: your own pattern if you have one, or the newest drums in the project.
  const [hasOwnPattern] = useState(() => (localStorage.getItem("probeat-pattern-state") ?? "").includes('"steps":[['));
  const shownId = pickedId ?? ((!hasOwnPattern && drumTracks[drumTracks.length - 1]?.id) || OWN_PATTERN);
  const shown = drumTracks.find((t) => t.id === shownId);
  const openedId = opened?.id;
  useEffect(() => { if (openedId) setShownId(openedId); }, [openedId]);

  const sendToMix = ({ notes, kit, bpm, bars }: PatternForMix) => {
    if (!onAddTrack) return;
    if (!notes.length) {
      toast({ title: "Nothing to send yet", description: "Switch on a few steps first." });
      return;
    }
    let name = "Beat Lab drums";
    for (let n = 2; projectTracks.some((t) => t.name === name); n++) name = `Beat Lab drums (${n})`;
    onAddTrack({
      id: crypto.randomUUID(), name, kind: "beat", type: "beat", instrument: "bundled", notes, data: { kit },
      volume: 0.8, pan: 0, muted: false, solo: false, lengthBars: bars, startBar: 0, source: "beat-lab", bpm,
      payload: createTrackPayload({ type: "beat" }), sendA: -60, sendB: -60,
    });
    session.setPattern(notes);
    toast({ title: "Sent to MIX", description: `${name} is a track in your arrangement now.` });
  };

  const handleRoute = (destination: "mixer" | "audio-tools" | "uploader") => {
    window.dispatchEvent(
      new CustomEvent("navigateToTab", {
        detail: destination,
      }),
    );
    toast({
      title: "Routing",
      description:
        destination === "mixer"
          ? "Opening Mixer for this beat."
          : destination === "audio-tools"
            ? "Sending track to Audio Tools."
            : "Ready to export or upload your beat.",
    });
  };

  return (
    <div className="flex flex-col gap-6 p-6 bg-black/40 backdrop-blur-3xl overflow-y-auto rounded-3xl border border-white/10 shadow-[0_0_50px_rgba(0,0,0,0.5)]">
      <div className="bg-white/5 border border-white/10 rounded-3xl backdrop-blur-md relative overflow-hidden shadow-2xl">
        <div className="absolute inset-0 bg-gradient-to-br from-blue-500/10 via-purple-500/10 to-pink-500/10 pointer-events-none" />
        
        <div className="p-8 flex flex-col gap-6 md:flex-row md:items-center md:justify-between relative z-10">
          <div>
            <CardTitle className="text-3xl font-heading font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-cyan-400 to-purple-400 flex items-center gap-3 drop-shadow-[0_0_15px_rgba(59,130,246,0.5)] uppercase tracking-tight">
              <Music className="w-8 h-8 text-blue-400 drop-shadow-[0_0_10px_rgba(59,130,246,0.8)]" />
              Beat Lab
            </CardTitle>
            <p className="text-blue-200/60 font-medium tracking-wide mt-2 max-w-xl">
              Orchestrate advanced neural generators, pattern editors, and premium sample packs directly into your production timeline.
            </p>
            <div className="flex items-center gap-3 mt-4">
              <div className="px-3 py-1 bg-blue-500/20 rounded-full border border-blue-500/30 shadow-[0_0_10px_rgba(59,130,246,0.2)]">
                <span className="text-[10px] font-black text-blue-400 uppercase tracking-widest">Tempo: {Math.round(tempo)} BPM</span>
              </div>
              <div className="px-3 py-1 bg-green-500/20 rounded-full border border-green-500/30 shadow-[0_0_10px_rgba(34,197,94,0.2)]">
                <span className="text-[10px] font-black text-green-400 uppercase tracking-widest">Engine Sync Ready</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex gap-2">
              <Button 
                size="icon" 
                variant="ghost" 
                className="w-12 h-12 bg-white/5 border border-white/10 text-blue-400 hover:bg-blue-500/20 transition-all rounded-xl" 
                onClick={() => handleRoute("mixer")}
                title="Mixer"
              >
                <SlidersHorizontal className="w-5 h-5" />
              </Button>
              <Button 
                size="icon" 
                variant="ghost" 
                className="w-12 h-12 bg-white/5 border border-white/10 text-cyan-400 hover:bg-cyan-500/20 transition-all rounded-xl" 
                onClick={() => handleRoute("audio-tools")}
                title="Audio Tools"
              >
                <Music className="w-5 h-5" />
              </Button>
              <Button 
                size="icon" 
                variant="ghost" 
                className="w-12 h-12 bg-white/5 border border-white/10 text-amber-400 hover:bg-amber-500/20 transition-all rounded-xl" 
                onClick={() => handleRoute("uploader")}
                title="Save / Export"
              >
                <Rocket className="w-5 h-5" />
              </Button>
            </div>
          </div>
        </div>

        <div className="p-8 pt-0">
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as BeatLabTab)} className="w-full">
            <TabsList className="grid w-full grid-cols-4 p-1 bg-black/40 border border-white/10 rounded-2xl h-14 backdrop-blur-xl mb-8">
              <TabsTrigger 
                value="pro" 
                className="rounded-xl data-[state=active]:bg-purple-500/20 data-[state=active]:text-purple-400 data-[state=active]:border border-transparent data-[state=active]:border-purple-500/30 transition-all font-black tracking-tight flex items-center gap-2 uppercase text-xs"
              >
                <Sparkles className="w-4 h-4" />
                Pro Beat Maker
              </TabsTrigger>
              <TabsTrigger 
                value="bass-studio" 
                className="rounded-xl data-[state=active]:bg-blue-500/20 data-[state=active]:text-blue-400 data-[state=active]:border border-transparent data-[state=active]:border-blue-500/30 transition-all font-black tracking-tight flex items-center gap-2 uppercase text-xs"
              >
                <Waves className="w-4 h-4" />
                Bass Studio
              </TabsTrigger>
              <TabsTrigger 
                value="loop-library" 
                className="rounded-xl data-[state=active]:bg-cyan-500/20 data-[state=active]:text-cyan-400 data-[state=active]:border border-transparent data-[state=active]:border-cyan-500/30 transition-all font-black tracking-tight flex items-center gap-2 uppercase text-xs"
              >
                <Library className="w-4 h-4" />
                Loop Library
              </TabsTrigger>
              <TabsTrigger 
                value="pack-generator" 
                className="rounded-xl data-[state=active]:bg-pink-500/20 data-[state=active]:text-pink-400 data-[state=active]:border border-transparent data-[state=active]:border-pink-500/30 transition-all font-black tracking-tight flex items-center gap-2 uppercase text-xs"
              >
                <Package className="w-4 h-4" />
                Pack Generator
              </TabsTrigger>
            </TabsList>

            {/* Pro Beat Maker - Full-featured drum machine with all professional features */}
            <TabsContent value="pro" className="mt-4 outline-none">
              <div className="bg-black/20 rounded-2xl border border-white/5 p-1">
                {drumTracks.length > 0 && (
                  <label className="flex flex-wrap items-center gap-3 p-4 text-sm text-white/80">
                    Drums
                    <select
                      value={shown ? shown.id : OWN_PATTERN}
                      onChange={(e) => setShownId(e.target.value)}
                      className="h-10 min-w-0 max-w-full rounded-lg border border-white/15 bg-gray-900 px-3 text-white"
                    >
                      <option value={OWN_PATTERN}>My Beat Lab pattern</option>
                      {drumTracks.map((t) => <option key={t.id} value={t.id}>In MIX: {t.name}</option>)}
                    </select>
                  </label>
                )}
                {shown && onEditDrums
                  ? <TrackDrumGrid key={shown.id} name={shown.name} notes={shown.notes} onNotesChange={(notes) => onEditDrums(shown.id, notes)} />
                  : <ProBeatMaker isActive={isActive} onSendToMix={sendToMix} />}
              </div>
            </TabsContent>

            {/* Bass Studio - AI Bass Generator with 808/Sub/Synth/Electric/Upright styles */}
            <TabsContent value="bass-studio" className="mt-4 outline-none">
              <div className="bg-black/20 rounded-2xl border border-white/5 p-1">
                <AIBassGenerator 
                  chordProgression={undefined}
                  onBassGenerated={(bassNotes) => {
                    // Add bass to tracks
                    if (bassNotes && bassNotes.length > 0) {
                      addTrack({
                        name: "AI Bass Line",
                        type: "midi",
                        kind: "midi",
                        instrument: "Bass Synth",
                        notes: bassNotes.map((n: any, idx: number) => ({
                          id: `bass-${idx}-${Date.now()}`,
                          note: n.note || 'C',
                          octave: n.octave || 2,
                          step: Math.round((n.time || idx * 0.5) * 4),
                          length: Math.round((n.duration || 0.5) * 4),
                          velocity: Math.round((n.velocity || 0.8) * 127),
                        })),
                        payload: {
                          source: "ai-bass-generator",
                          type: "midi",
                        },
                        lengthBars: 4,
                        startBar: 0,
                      });
                      toast({
                        title: "🎸 Bass Added to Tracks",
                        description: `${bassNotes.length} bass notes sent to your timeline`,
                      });
                    }
                  }}
                />
              </div>
            </TabsContent>

            {/* Loop Library - Browse and add audio loops as tracks */}
            <TabsContent value="loop-library" className="mt-4 outline-none">
              <div className="bg-black/20 rounded-2xl border border-white/5 p-6">
                <LoopLibrary />
              </div>
            </TabsContent>

            {/* Pack Generator - AI-powered sample pack creation */}
            <TabsContent value="pack-generator" className="mt-4 outline-none">
              <div className="bg-black/20 rounded-2xl border border-white/5 p-6">
                <PackGenerator />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
