/**
 * The MIX mixer: every project track, and the live band while it plays.
 *
 * It only shows and changes settings. A track's live on the track, so they are
 * saved, undone and exported with it; the band's live in its session.
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Sliders, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { setLiveLevel, setLiveMute, setLivePartMix, setLiveSolo, useLiveSession } from '@/features/organism/live/liveSession';
import { useAbortableRequest, isAbortError } from '@/hooks/use-abortable-request';
import { useToast } from '@/hooks/use-toast';
import { useTracks, type StudioTrack } from '@/hooks/useTracks';
import { changeMixMaster, useMixMaster } from '@/lib/mixMaster';
import { DEFAULT_DUCK, sendDb, SENDS, stripSettings, type Duck } from '@/lib/mixStrip';
import { professionalAudio } from '@/lib/professionalAudio';
import { groupOf } from '@/lib/trackGroups';
import { apiRequest } from '@/lib/queryClient';
import { useRenderCounter } from '@/lib/perf/useRenderCounter';
import type { PerfRole } from '@/organism/performance/performanceStream';
import { useStudioStore } from '@/stores/useStudioStore';
import { LevelMeter, MixerStrip, type StripValues } from './MixerStrip';
import SidechainControl from './SidechainControl';

const BAND: Array<{ role: PerfRole; name: string }> = [
  { role: 'drum', name: 'Drums' }, { role: 'bass', name: 'Bass' }, { role: 'chord', name: 'Chords' },
  { role: 'melody', name: 'Melody' }, { role: 'texture', name: 'Texture' },
];

function trackValues(track: StudioTrack): StripValues {
  const { pan, eq, sends } = stripSettings(track);
  return { volume: track.volume, pan, low: eq.low, high: eq.high, hall: sends.hall, echo: sends.delay };
}

function trackChange(key: keyof StripValues, value: number): Partial<StudioTrack> {
  switch (key) {
    case 'low': return { lowEq: value };
    case 'high': return { highEq: value };
    case 'hall': return { sendA: sendDb(value) };
    case 'echo': return { sendB: sendDb(value) };
    default: return { [key]: value };
  }
}

function LiveBandStrips() {
  const organism = useOrganismSafe();
  const { levels, muted, solo, mix } = useLiveSession((s) => s.settings);
  if (!organism?.isRunning) {
    return <p className="text-sm text-gray-400">Wake the Organism to mix the band here.</p>;
  }
  return (
    <div className="flex gap-3 overflow-x-auto pb-3">
      {BAND.map(({ role, name }) => (
        <MixerStrip
          key={role}
          name={name}
          values={{ volume: levels[role], ...mix[role] }}
          muted={Boolean(muted[role])}
          solo={solo === role}
          onChange={(key, value) => (key === 'volume' ? setLiveLevel(organism, role, value) : setLivePartMix(organism, role, { [key]: value }))}
          onMute={() => setLiveMute(organism, role, !muted[role])}
          onSolo={() => setLiveSolo(organism, solo === role ? null : role)}
          readPeak={() => 10 ** ((organism.mixEngine?.getPartMeter?.(role).peakDb ?? -Infinity) / 20)}
        />
      ))}
    </div>
  );
}

function Spectrum() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const data = professionalAudio.getMasterSpectrum();
      if (!data) return;
      ctx.fillStyle = '#22d3ee';
      const BARS = 64;
      for (let i = 0; i < BARS; i++) {
        // Evenly spaced by ear: each bar covers the same musical distance.
        const from = Math.floor(data.length ** (i / BARS));
        const to = Math.max(from + 1, Math.floor(data.length ** ((i + 1) / BARS)));
        const height = (Math.max(...data.subarray(from, to)) / 255) * canvas.height;
        ctx.fillRect((i * canvas.width) / BARS, canvas.height - height, canvas.width / BARS - 1, height);
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, []);
  return <canvas ref={canvasRef} width={640} height={160} className="w-full h-40 rounded-lg border border-cyan-500/20 bg-black/60" aria-label="Frequencies in the mix" />;
}

function LabeledSlider({ label, text, ...slider }: { label: string; text: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const { value, onChange, ...range } = slider;
  return (
    <div className="space-y-2">
      <div className="flex justify-between text-xs text-gray-300"><span>{label}</span><span className="tabular-nums text-cyan-300">{text}</span></div>
      <Slider aria-label={label} value={[value]} onValueChange={([v]) => onChange(v)} {...range} />
    </div>
  );
}

const layerType = (track: StudioTrack): 'beat' | 'bass' | 'harmony' | 'fx' | 'melody' => {
  const instrument = track.instrument?.toLowerCase() ?? '';
  if (track.type === 'beat' || instrument.includes('drum')) return 'beat';
  if (instrument.includes('bass')) return 'bass';
  if (/pad|chord/.test(instrument)) return 'harmony';
  return instrument.includes('fx') ? 'fx' : 'melody';
};

function AiMix({ tracks, updateTrack }: { tracks: StudioTrack[]; updateTrack: (id: string, updates: Partial<StudioTrack>) => void }) {
  const { toast } = useToast();
  const getAbortSignal = useAbortableRequest();
  const [prompt, setPrompt] = useState('');
  const bpm = useStudioStore((s) => s.bpm);
  const mixing = useMutation({
    mutationFn: async () => {
      const layers = tracks.map((track) => {
        const v = trackValues(track);
        return {
          id: track.id, name: track.name, type: layerType(track), volume: Math.round(v.volume * 100), pan: Math.round(v.pan * 50),
          effects: { reverb: Math.round(v.hall * 100), delay: Math.round(v.echo * 100), distortion: 0 },
          data: { instrument: track.instrument, source: track.source }, muted: Boolean(track.muted), solo: Boolean(track.solo),
        };
      });
      const response = await apiRequest('POST', '/api/mix/generate', { prompt, layers, bpm, style: 'professional' }, { signal: getAbortSignal() });
      return response.json();
    },
    onSuccess: (data: { layers?: Array<{ id?: string; volume?: number; pan?: number; effects?: { reverb?: number; delay?: number } }>; recommendations?: string; message?: string }) => {
      if (!Array.isArray(data?.layers)) {
        toast({ title: 'AI mix failed', description: data?.message || 'No mix came back.', variant: 'destructive' });
        return;
      }
      for (const layer of data.layers) {
        if (!tracks.some((t) => t.id === layer.id)) continue;
        updateTrack(layer.id!, {
          ...(typeof layer.volume === 'number' ? { volume: Math.max(0, Math.min(1, layer.volume / 100)) } : {}),
          ...(typeof layer.pan === 'number' ? { pan: Math.max(-1, Math.min(1, layer.pan / 50)) } : {}),
          ...(typeof layer.effects?.reverb === 'number' ? { sendA: sendDb(layer.effects.reverb / 100) } : {}),
          ...(typeof layer.effects?.delay === 'number' ? { sendB: sendDb(layer.effects.delay / 100) } : {}),
        });
      }
      toast({ title: 'AI mix applied', description: data.recommendations?.slice(0, 300) || 'The faders have moved. Undo puts them back.' });
    },
    onError: (error) => {
      if (!isAbortError(error)) toast({ title: 'AI mix failed', description: 'Please try again.', variant: 'destructive' });
    },
  });
  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-gray-300">Say how the project should sound. Astutely sets each track&apos;s volume, pan, hall and echo.</p>
      <Textarea aria-label="How the mix should sound" value={prompt} maxLength={2000} onChange={(e) => setPrompt(e.target.value)} className="min-h-28 bg-black/60" placeholder="Voice up front, drums dry, the pads wide and far back" />
      <Button onClick={() => mixing.mutate()} disabled={mixing.isPending || !prompt.trim() || !tracks.length}>
        <Wand2 className="mr-2 h-4 w-4" /> {mixing.isPending ? 'Mixing…' : 'Mix my tracks'}
      </Button>
    </div>
  );
}

const limiterText = (db: number) => `${db.toFixed(1)} dB`;

export default function ProfessionalMixer() {
  useRenderCounter('ProfessionalMixer');
  const { tracks, updateTrack } = useTracks();
  const master = useMixMaster();
  const setDuck = (track: StudioTrack, change: Partial<Duck> | null) =>
    updateTrack(track.id, { duck: change && { ...DEFAULT_DUCK, ...track.duck, ...change } });

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4 astutely-mixer">
      <h2 className="flex items-center gap-2 text-xl font-semibold text-cyan-100"><Sliders className="h-5 w-5 text-cyan-400" /> Mixer</h2>
      <Tabs defaultValue="channels">
        <TabsList>
          <TabsTrigger value="channels">Channels</TabsTrigger>
          <TabsTrigger value="effects">Effects</TabsTrigger>
          <TabsTrigger value="master">Master</TabsTrigger>
          <TabsTrigger value="ai-mix">AI mix</TabsTrigger>
        </TabsList>

        <TabsContent value="channels" className="mt-4 space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-300">Project tracks</h3>
            {tracks.length === 0 && <p className="text-sm text-gray-400">Add a track in Arrange and its channel appears here.</p>}
            <div className="flex gap-3 overflow-x-auto pb-3">
              {tracks.map((track) => (
                <MixerStrip
                  key={track.id}
                  name={track.name}
                  group={groupOf(track)}
                  values={trackValues(track)}
                  muted={Boolean(track.muted)}
                  solo={Boolean(track.solo)}
                  onChange={(key, value) => updateTrack(track.id, trackChange(key, value))}
                  onMute={() => updateTrack(track.id, { muted: !track.muted })}
                  onSolo={() => updateTrack(track.id, { solo: !track.solo })}
                  readPeak={() => professionalAudio.getChannelMeters(track.id).peak}
                />
              ))}
            </div>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-300">Live band</h3>
            <LiveBandStrips />
          </section>
        </TabsContent>

        <TabsContent value="effects" className="mt-4 space-y-6">
          <section className="grid max-w-3xl gap-6 md:grid-cols-3">
            {SENDS.map(({ id, name }) => (
              <LabeledSlider key={id} label={`${name} level`} text={`${Math.round(master.returns[id] * 100)}%`} value={master.returns[id]} min={0} max={1} step={0.01}
                onChange={(v) => changeMixMaster({ returns: { ...master.returns, [id]: v } })} />
            ))}
          </section>
          {(['chorus', 'room'] as const).map((send) => (
            <section key={send} className="space-y-3">
              <h3 className="text-sm font-semibold text-gray-300">{SENDS.find((s) => s.id === send)!.name}</h3>
              <div className="grid max-w-3xl gap-4 md:grid-cols-3">
                {tracks.map((track) => {
                  const level = stripSettings(track).sends[send];
                  return (
                    <LabeledSlider key={track.id} label={track.name} text={`${Math.round(level * 100)}%`} value={level} min={0} max={1} step={0.01}
                      onChange={(v) => updateTrack(track.id, { sendLevels: { ...track.sendLevels, [send]: v } })} />
                  );
                })}
              </div>
            </section>
          ))}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-gray-300">Make room for the drums</h3>
            <p className="text-sm text-gray-400">Dips a track for a moment each time the kick or snare hits.</p>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {tracks.filter((t) => t.type !== 'beat').map((track) => (
                <SidechainControl
                  key={track.id}
                  channelName={track.name}
                  enabled={Boolean(track.duck)}
                  config={stripSettings(track).duck}
                  source={track.duck?.source ?? 'kick'}
                  onToggle={(on) => setDuck(track, on ? {} : null)}
                  onConfigChange={(change) => setDuck(track, change)}
                  onSourceChange={(source) => setDuck(track, { source: source === 'snare' ? 'snare' : 'kick' })}
                />
              ))}
            </div>
          </section>
        </TabsContent>

        <TabsContent value="master" className="mt-4 grid max-w-4xl gap-8 md:grid-cols-2">
          <div className="space-y-6">
            <LabeledSlider label="Master level" text={`${Math.round(master.level * 100)}%`} value={master.level} min={0} max={1} step={0.01} onChange={(level) => changeMixMaster({ level })} />
            <LabeledSlider label="Compressor ratio" text={master.ratio === 1 ? 'Off' : `${master.ratio}:1`} value={master.ratio} min={1} max={20} step={0.5} onChange={(ratio) => changeMixMaster({ ratio })} />
            <LabeledSlider label="Compressor threshold" text={limiterText(master.threshold)} value={master.threshold} min={-60} max={0} step={0.5} onChange={(threshold) => changeMixMaster({ threshold })} />
            <LabeledSlider label="Limiter ceiling" text={limiterText(master.ceiling)} value={master.ceiling} min={-12} max={0} step={0.1} onChange={(ceiling) => changeMixMaster({ ceiling })} />
            <Button variant="outline" size="sm" onClick={() => changeMixMaster({ level: 1, ratio: 1, threshold: -18, ceiling: -1 })}>Reset</Button>
          </div>
          <div className="flex gap-3">
            <LevelMeter className="h-40 w-3" read={() => professionalAudio.getMasterMeters().peak} />
            <Spectrum />
          </div>
        </TabsContent>

        <TabsContent value="ai-mix" className="mt-4"><AiMix tracks={tracks} updateTrack={updateTrack} /></TabsContent>
      </Tabs>
    </div>
  );
}
