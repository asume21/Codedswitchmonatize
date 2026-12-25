import { CREDIT_COSTS } from '@shared/creditCosts';
import { CreditBadge } from '@/components/ui/CreditBadge';
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { transcribeAudioUrl } from '@/lib/audioTranscriber';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { useMutation } from '@tanstack/react-query';
import { useToast } from '@/hooks/use-toast';
import {
  Music, Loader2, Sparkles, Zap, Download, AlertTriangle,
  Copy, Check, ChefHat, Lightbulb, Clock, Save, Edit3,
} from 'lucide-react';
import { PROVIDER_CAPABILITIES, resolveGenerationConstraints } from '../../../../shared/aiProviderCapabilities';
import { useAbortableRequest, isAbortError } from '@/hooks/use-abortable-request';
import { useOrganismSafe } from '@/features/organism/GlobalOrganismWrapper';
import { sendToProject } from '@/lib/projectInbox';

interface GenerationVariation {
  audio_url: string;
  seed: number;
  variation: number;
}

interface GeneratedSong {
  success: boolean;
  audioUrl: string;
  title: string;
  description: string;
  genre: string;
  prompt: string;
  provider: string;
  seed?: number;
  duration?: number;
  bpm?: number;
  key?: string;
  variations?: GenerationVariation[];
  sections?: Array<{ audio_url: string; section: string; sectionIndex: number }>;
  stems?: {
    vocals?: string;
    instrumental?: string;
    drums?: string;
    bass?: string;
    other?: string;
  };
  stemChannelMapping?: Record<string, string>;
  stemWarning?: string;
  requestId?: string;
  requestedProvider?: string | null;
  effectiveProvider?: string;
  rerouteReason?: string | null;
  providerWarnings?: string[];
  generationOutcome?: 'success' | 'fallback' | 'error';
}

interface GenerationMeta {
  requestedProvider?: string | null;
  effectiveProvider?: string | null;
  requestId?: string | null;
  outcome?: 'success' | 'fallback' | 'error';
  stemWarning?: string | null;
}

interface AIGenerationRouteMetrics {
  total: number;
  success: number;
  error: number;
  fallback: number;
  averageLatencyMs: number;
  fallbackRate: number;
}

interface AIGenerationMetricsSnapshot {
  startedAt: string;
  totals: AIGenerationRouteMetrics;
  routes: Record<string, AIGenerationRouteMetrics>;
}

interface StarterRecipe {
  label: string;
  description: string;
  genre: string;
  mood: string;
  bpm: number;
  key: string;
  style: string;
  instruments: Record<string, boolean>;
  prompt: string;
  duration: number;
}

const STARTER_RECIPES: StarterRecipe[] = [
  {
    label: 'Boom-Bap Classic',
    description: 'Dusty 90s hip-hop with vinyl crackle',
    genre: 'Hip-Hop', mood: 'Dark', bpm: 90, key: 'C Major', style: '90s boom-bap, dusty vinyl, golden era',
    instruments: { piano: false, guitar: false, bass: true, drums: true, synth: false, strings: false, pads: true, brass: false },
    prompt: 'Classic 90s boom-bap hip-hop beat with dusty vinyl drums, deep sub bass, and warm Rhodes pads',
    duration: 60,
  },
  {
    label: 'Trap Hard',
    description: 'Modern trap with 808s and hi-hats',
    genre: 'Hip-Hop', mood: 'Aggressive', bpm: 140, key: 'F Major', style: 'modern trap, hard-hitting, dark',
    instruments: { piano: false, guitar: false, bass: true, drums: true, synth: true, strings: false, pads: false, brass: false },
    prompt: 'Hard-hitting modern trap beat with rolling 808 bass, crisp hi-hat patterns, and dark synth melodies',
    duration: 60,
  },
  {
    label: 'Lo-fi Chill',
    description: 'Relaxed lo-fi beats to study to',
    genre: 'Electronic', mood: 'Chill', bpm: 75, key: 'Eb Major', style: 'lo-fi, jazzy, warm analog',
    instruments: { piano: true, guitar: true, bass: true, drums: true, synth: false, strings: false, pads: true, brass: false },
    prompt: 'Relaxing lo-fi hip-hop beat with jazzy piano chords, warm guitar, vinyl crackle, and mellow drums',
    duration: 60,
  },
  {
    label: 'Pop Anthem',
    description: 'Uplifting pop with big chorus energy',
    genre: 'Pop', mood: 'Uplifting', bpm: 120, key: 'G Major', style: 'modern pop, radio-ready, polished',
    instruments: { piano: true, guitar: true, bass: true, drums: true, synth: true, strings: true, pads: false, brass: false },
    prompt: 'Uplifting pop anthem with driving drums, bright synths, acoustic guitar, and a powerful singalong chorus',
    duration: 120,
  },
  {
    label: 'Dark Synthwave',
    description: 'Retro 80s synths with modern punch',
    genre: 'Electronic', mood: 'Mysterious', bpm: 110, key: 'A Major', style: 'synthwave, retro 80s, neon',
    instruments: { piano: false, guitar: false, bass: true, drums: true, synth: true, strings: false, pads: true, brass: false },
    prompt: 'Dark synthwave track with pulsing analog synths, gated reverb drums, deep bass, and retro 80s atmosphere',
    duration: 90,
  },
  {
    label: 'R&B Smooth',
    description: 'Silky R&B with lush harmonies',
    genre: 'R&B', mood: 'Romantic', bpm: 85, key: 'Db Major', style: 'modern R&B, smooth, lush',
    instruments: { piano: true, guitar: true, bass: true, drums: true, synth: false, strings: true, pads: true, brass: false },
    prompt: 'Smooth modern R&B track with silky Rhodes piano, warm bass guitar, lush string pads, and crisp snare',
    duration: 90,
  },
  {
    label: 'Rock Energy',
    description: 'Driving rock with electric guitars',
    genre: 'Rock', mood: 'Energetic', bpm: 130, key: 'E Major', style: 'rock, driving, powerful',
    instruments: { piano: false, guitar: true, bass: true, drums: true, synth: false, strings: false, pads: false, brass: false },
    prompt: 'Energetic rock song with distorted electric guitars, driving power drums, punchy bass, and a catchy riff',
    duration: 90,
  },
  {
    label: 'Jazz Lounge',
    description: 'Sophisticated jazz with live feel',
    genre: 'Jazz', mood: 'Dreamy', bpm: 100, key: 'Bb Major', style: 'jazz, sophisticated, live feel',
    instruments: { piano: true, guitar: true, bass: true, drums: true, synth: false, strings: false, pads: false, brass: true },
    prompt: 'Sophisticated jazz lounge track with walking upright bass, brushed drums, warm piano comping, and muted trumpet',
    duration: 60,
  },
];

const BEST_TAKE_CACHE_KEY = 'pro-audio-best-take-v1';
const PRO_AUDIO_SETTINGS_KEY = 'pro-audio-settings-v1';

const STRUCTURE_MAP: Record<string, Array<{name: string; duration: number; energy: string}>> = {
  'verse-hook': [
    { name: 'verse', duration: 20, energy: 'medium' },
    { name: 'hook', duration: 15, energy: 'high' },
  ],
  'full-song': [
    { name: 'intro', duration: 10, energy: 'low' },
    { name: 'verse', duration: 20, energy: 'medium' },
    { name: 'hook', duration: 15, energy: 'high' },
    { name: 'verse2', duration: 20, energy: 'medium' },
    { name: 'hook2', duration: 15, energy: 'high' },
    { name: 'outro', duration: 10, energy: 'low' },
  ],
  'intro-verse-chorus-outro': [
    { name: 'intro', duration: 8, energy: 'low' },
    { name: 'verse', duration: 16, energy: 'medium' },
    { name: 'pre-chorus', duration: 8, energy: 'medium' },
    { name: 'chorus', duration: 16, energy: 'high' },
    { name: 'verse2', duration: 16, energy: 'medium' },
    { name: 'chorus2', duration: 16, energy: 'high' },
    { name: 'bridge', duration: 8, energy: 'low' },
    { name: 'final-chorus', duration: 16, energy: 'high' },
    { name: 'outro', duration: 8, energy: 'low' },
  ],
};

const GENRES = ['Hip-Hop', 'Pop', 'Rock', 'Electronic', 'Jazz', 'Classical', 'R&B', 'Country', 'Blues', 'Reggae', 'Folk', 'Indie'];
const MOODS = ['Dark', 'Uplifting', 'Energetic', 'Chill', 'Melancholic', 'Aggressive', 'Dreamy', 'Mysterious', 'Romantic', 'Epic'];
const KEYS = ['C Major', 'G Major', 'D Major', 'A Major', 'E Major', 'B Major', 'F# Major', 'C# Major', 'F Major', 'Bb Major', 'Eb Major', 'Ab Major', 'Db Major', 'Gb Major', 'Cb Major'];

export function ProAudioGenerator() {
  const { toast } = useToast();
  const getAbortSignal = useAbortableRequest();
  // Organism trigger pipeline — generation prompts (description + genre + mood
  // + style) feed the live engine in parallel with the offline ACE-Step render.
  const organism = useOrganismSafe();

  // Form state
  const [songDescription, setSongDescription] = useState('');
  const [genre, setGenre] = useState('');
  const [mood, setMood] = useState('');
  const aiProvider = 'ace-step';
  const [duration, setDuration] = useState([60]);
  const [bpm, setBpm] = useState([120]);
  const [key, setKey] = useState('C Major');
  const [style, setStyle] = useState('');
  const [includeVocals, setIncludeVocals] = useState(false);

  // Advanced generation controls
  const [seed, setSeed] = useState<number | ''>('');
  const [variations, setVariations] = useState(1);
  const [melodyGuideUrl, setMelodyGuideUrl] = useState('');
  const [songStructure, setSongStructure] = useState('auto');
  const [generateMultiple, setGenerateMultiple] = useState(false);
  const [autoSeparateStems, setAutoSeparateStems] = useState(false);
  const [stemCount, setStemCount] = useState<2 | 4>(4);
  const [autoImportStems, setAutoImportStems] = useState(true);
  const [requireStems, setRequireStems] = useState(false);

  // Instruments state — drums + bass + keys default on
  const [instruments, setInstruments] = useState({
    piano: true,
    guitar: false,
    bass: true,
    drums: true,
    synth: false,
    strings: false,
    pads: false,
    brass: false,
  });

  // Generated reference beat state
  const [generatedSong, setGeneratedSong] = useState<GeneratedSong | null>(null);
  const [selectedVariation, setSelectedVariation] = useState(0);
  const [generationProgress, setGenerationProgress] = useState('');
  const [generationMeta, setGenerationMeta] = useState<GenerationMeta | null>(null);
  const [aiMetrics, setAiMetrics] = useState<AIGenerationMetricsSnapshot | null>(null);
  const [aiMetricsError, setAiMetricsError] = useState<string | null>(null);

  // Results UI state
  const [savedToLibrary, setSavedToLibrary] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [extractingPatterns, setExtractingPatterns] = useState(false);
  const [patternsLoaded, setPatternsLoaded] = useState(false);

  // Audio player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);

  // Derived provider info
  const providerCapability = PROVIDER_CAPABILITIES[(aiProvider as keyof typeof PROVIDER_CAPABILITIES)] || PROVIDER_CAPABILITIES['ace-step'];
  const providerMaxSingle = providerCapability.maxDuration;
  const providerBpmRange = providerCapability.bpmRange;
  const isTextOnlyProvider = !providerCapability.canGenerateAudio;
  const providerLabel = providerCapability.label || aiProvider;
  const providerEst = providerCapability.estimatedLatency || '15-60s';
  const maxVariationsForProvider = providerCapability.maxVariations || 1;
  const effectiveVariations = generateMultiple ? Math.min(3, maxVariationsForProvider) : Math.min(variations, maxVariationsForProvider);
  const getMaxDuration = useCallback(() => {
    return providerMaxSingle;
  }, [providerMaxSingle]);
  const effectiveDuration = Math.min(duration[0], providerMaxSingle || 30);
  const effectiveBpm = Math.max(providerBpmRange.min || bpm[0], Math.min(providerBpmRange.max || bpm[0], bpm[0]));
  const isDurationCapped = duration[0] > getMaxDuration() && providerMaxSingle > 0;
  const isBpmCapped = !isTextOnlyProvider && (bpm[0] < providerBpmRange.min || bpm[0] > providerBpmRange.max);

  const resolveEffectiveProvider = useCallback(() => {
    return resolveGenerationConstraints({
      provider: aiProvider,
      duration: duration[0],
      bpm: bpm[0],
      variations: effectiveVariations,
      sectionCount: 0,
      requireGuideMelody: false,
    });
  }, [aiProvider, duration, bpm, effectiveVariations]);

  const buildTakeCacheKey = useCallback((payload: {
    prompt: string;
    provider: string;
    seed?: number;
    bpm: number;
    duration: number;
    structureKey: string;
  }) => {
    return [
      payload.provider,
      payload.seed ?? 'auto-seed',
      payload.bpm,
      payload.duration,
      payload.structureKey,
      payload.prompt.trim().toLowerCase(),
    ].join('::');
  }, []);

  const loadAIMetrics = useCallback(async () => {
    try {
      const response = await apiRequest('GET', '/api/ai/generation-metrics');
      if (!response.ok) {
        setAiMetricsError(`Metrics unavailable (${response.status})`);
        return;
      }

      const body = await response.json();
      setAiMetrics(body?.metrics || null);
      setAiMetricsError(null);
    } catch {
      setAiMetricsError('Metrics unavailable');
    }
  }, []);

  useEffect(() => {
    void loadAIMetrics();
  }, [loadAIMetrics]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PRO_AUDIO_SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<{
        songStructure: string;
        variations: number;
        generateMultiple: boolean;
        seed: number | '';
        melodyGuideUrl: string;
        autoSeparateStems: boolean;
        stemCount: 2 | 4;
        autoImportStems: boolean;
        requireStems: boolean;
      }>;

      if (typeof parsed.songStructure === 'string' && (parsed.songStructure === 'auto' || Boolean(STRUCTURE_MAP[parsed.songStructure]))) {
        setSongStructure(parsed.songStructure);
      }
      if (typeof parsed.variations === 'number' && parsed.variations >= 1 && parsed.variations <= 4) {
        setVariations(parsed.variations);
      }
      if (typeof parsed.generateMultiple === 'boolean') {
        setGenerateMultiple(parsed.generateMultiple);
      }
      if (typeof parsed.seed === 'number' || parsed.seed === '') {
        setSeed(parsed.seed);
      }
      if (typeof parsed.melodyGuideUrl === 'string') {
        setMelodyGuideUrl(parsed.melodyGuideUrl);
      }
      if (typeof parsed.autoSeparateStems === 'boolean') {
        setAutoSeparateStems(parsed.autoSeparateStems);
      }
      if (parsed.stemCount === 2 || parsed.stemCount === 4) {
        setStemCount(parsed.stemCount);
      }
      if (typeof parsed.autoImportStems === 'boolean') {
        setAutoImportStems(parsed.autoImportStems);
      }
      if (typeof parsed.requireStems === 'boolean') {
        setRequireStems(parsed.requireStems);
      }
    } catch {
      // ignore corrupted persisted settings
    }
  }, []);

  useEffect(() => {
    try {
      const payload = {
        songStructure,
        variations,
        generateMultiple,
        seed,
        melodyGuideUrl,
        autoSeparateStems,
        stemCount,
        autoImportStems,
        requireStems,
      };
      localStorage.setItem(PRO_AUDIO_SETTINGS_KEY, JSON.stringify(payload));
    } catch {
      // non-blocking persistence
    }
  }, [songStructure, variations, generateMultiple, seed, melodyGuideUrl, autoSeparateStems, stemCount, autoImportStems, requireStems]);

  const persistBestTake = useCallback((cacheKey: string, song: GeneratedSong, selectedIndex: number) => {
    try {
      const raw = localStorage.getItem(BEST_TAKE_CACHE_KEY);
      const parsed: Record<string, unknown> = raw ? JSON.parse(raw) : {};
      parsed[cacheKey] = {
        updatedAt: Date.now(),
        selectedVariation: selectedIndex,
        provider: song.provider,
        audioUrl: song.audioUrl,
        seed: song.seed,
      };

      localStorage.setItem(BEST_TAKE_CACHE_KEY, JSON.stringify(parsed));
    } catch {
      // non-blocking cache write
    }
  }, []);

  // Instrument validation
  const selectedInstrumentsList = useMemo(
    () => Object.keys(instruments).filter(k => instruments[k as keyof typeof instruments]),
    [instruments],
  );
  const hasInstruments = selectedInstrumentsList.length > 0;

  // Apply a starter recipe
  const applyRecipe = useCallback((recipe: StarterRecipe) => {
    setSongDescription(recipe.prompt);
    setGenre(recipe.genre);
    setMood(recipe.mood);
    setBpm([recipe.bpm]);
    setKey(recipe.key);
    setStyle(recipe.style);
    setDuration([recipe.duration]);
    setInstruments(recipe.instruments as typeof instruments);
  }, []);

  const generateMutation = useMutation<GeneratedSong, Error>({
    mutationFn: async () => {
      if (isTextOnlyProvider) {
        throw new Error(`${providerLabel} cannot generate audio.`);
      }
      if (!hasInstruments) {
        throw new Error('Select at least one instrument before generating.');
      }

      const resolved = resolveEffectiveProvider();
      const {
        effectiveProvider,
        rerouteReason,
        duration: constrainedDuration,
        bpm: constrainedBpm,
        variations: constrainedVariations,
        warnings,
      } = resolved;
      if (rerouteReason) {
        toast({
          title: 'Provider Auto-Routed',
          description: rerouteReason,
        });
      }
      if (warnings.length > 0) {
        toast({
          title: 'Provider Constraints Applied',
          description: warnings.join(' '),
        });
      }

      const estTime = (PROVIDER_CAPABILITIES[effectiveProvider]?.estimatedLatency || providerEst);
      const effectiveLabel = PROVIDER_CAPABILITIES[effectiveProvider]?.label || effectiveProvider;
      setGenerationMeta({
        requestedProvider: aiProvider,
        effectiveProvider,
      });
      setGenerationProgress(`Routing request to ${effectiveLabel} (est. ${estTime})...`);
      setSelectedVariation(0);

      if (constrainedVariations > 1) {
        setGenerationProgress(`${effectiveLabel}: rendering ${constrainedVariations} reference beat options (est. ${estTime})...`);
      } else if (STRUCTURE_MAP[songStructure]) {
        setGenerationProgress(`${effectiveLabel}: rendering a reference beat (est. ${estTime})...`);
      } else {
        setGenerationProgress(`${effectiveLabel}: rendering a reference beat (est. ${estTime})...`);
      }

      const selectedDuration = Math.max(10, Math.min(120, constrainedDuration ?? effectiveDuration));
      const selectedBpm = constrainedBpm ?? effectiveBpm;
      const selectedSeed = typeof seed === 'number' ? seed : undefined;
      const instrumentalPrompt = [
        songDescription.trim(),
        genre ? `genre: ${genre}` : '',
        mood ? `mood: ${mood}` : '',
        style ? `style: ${style}` : '',
        `${selectedBpm} BPM`,
        key,
        selectedInstrumentsList.length ? `instruments: ${selectedInstrumentsList.join(', ')}` : '',
        'reference-level instrumental beat',
        'professional hip-hop production',
        'radio-ready mix',
        'punchy drums',
        'clean low end',
        'wide stereo',
        'no vocals, no singing, no rap vocal',
      ].filter(Boolean).join(', ');

      const signal = getAbortSignal();
      const renderVariation = async (variationIndex: number) => {
        const variationSeed = selectedSeed !== undefined ? selectedSeed + variationIndex : undefined;
        setGenerationProgress(`${effectiveLabel}: rendering option ${variationIndex + 1}/${constrainedVariations} (${formatDuration(selectedDuration)})...`);
        const submit = await apiRequest('POST', '/api/ai-music/generate', {
          prompt: instrumentalPrompt,
          genre: genre || 'Hip-Hop',
          mood: mood || 'Focused',
          bpm: selectedBpm,
          section: 'verse',
          extraHints: songDescription,
          lyrics: '',
          audioDuration: selectedDuration,
          inferStep: 35,
          seed: variationSeed,
        }, { signal });

        if (!submit.ok) {
          let detail = 'ACE render failed';
          try {
            const body = await submit.json();
            detail = body.message || body.error || detail;
          } catch { /* response was not JSON */ }
          throw new Error(`${providerLabel} (${submit.status}): ${detail}`);
        }

        const submitted = await submit.json() as { jobId?: string; job_id?: string; prompt?: string };
        const jobId = submitted.jobId ?? submitted.job_id;
        if (!jobId) throw new Error('ACE did not return a job id');

        // 18-min deadline so a server-side silent-failure retry (two cold
        // starts ≈ 8 min) still fits comfortably inside the wall clock.
        const startTime = Date.now();
        const deadline = startTime + 18 * 60 * 1000;
        while (Date.now() < deadline) {
          await new Promise(resolve => window.setTimeout(resolve, 2500));
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const elapsedMin = Math.floor((Date.now() - startTime) / 60000);
          if (elapsedMin >= 2) {
            setGenerationProgress(`${effectiveLabel}: still rendering option ${variationIndex + 1}/${constrainedVariations} (cold start, ${elapsedMin}m elapsed)...`);
          }
          const poll = await fetch(`/api/ai-music/job/${jobId}`, {
            signal,
            cache: 'no-store',
            headers: { 'Cache-Control': 'no-cache' },
          });
          if (!poll.ok) continue;
          const job = await poll.json() as {
            status?: string;
            outputUrl?: string;
            output_url?: string;
            durationS?: number;
            duration_s?: number;
            error?: string;
          };
          if (job.status === 'done') {
            const audioUrl = job.outputUrl ?? job.output_url;
            if (!audioUrl) throw new Error('ACE finished but returned no audio URL');
            return {
              audioUrl,
              duration: job.durationS ?? job.duration_s ?? selectedDuration,
              seed: variationSeed ?? Date.now() + variationIndex,
            };
          }
          if (job.status === 'error') {
            throw new Error(job.error || 'ACE render failed');
          }
        }
        throw new Error('ACE render timed out');
      };

      const results = [];
      for (let i = 0; i < constrainedVariations; i++) {
        results.push(await renderVariation(i));
      }

      const primary = results[0];
      return {
        success: true,
        audioUrl: primary.audioUrl,
        title: `${genre || 'Reference'} Beat`,
        description: `${mood || 'Reference'} instrumental beat rendered by ACE-Step`,
        genre: genre || 'Hip-Hop',
        prompt: instrumentalPrompt,
        provider: 'ACE-Step',
        seed: primary.seed,
        duration: primary.duration,
        bpm: selectedBpm,
        key,
        variations: results.length > 1
          ? results.map((result, index) => ({
              audio_url: result.audioUrl,
              seed: result.seed,
              variation: index + 1,
            }))
          : undefined,
        requestedProvider: aiProvider,
        effectiveProvider: 'ace-step',
        generationOutcome: 'success',
      } as GeneratedSong;
    },
    onSuccess: (data) => {
      setGeneratedSong(data);
      setGenerationProgress('');
      setGenerationMeta({
        requestedProvider: data.requestedProvider || aiProvider,
        effectiveProvider: data.effectiveProvider || data.provider || null,
        requestId: data.requestId || null,
        outcome: (data.generationOutcome as 'success' | 'fallback' | 'error' | undefined) || 'success',
        stemWarning: data.stemWarning || null,
      });

      if ((data.generationOutcome as string) === 'fallback') {
        toast({
          title: 'Fallback Generation Used',
          description: 'The primary provider path did not fully succeed, so a fallback provider path was used.',
        });
      }
      setSavedToLibrary(false);
      setLinkCopied(false);
      const varCount = data.variations?.length || 0;
      const secCount = data.sections?.length || 0;
      const extra = varCount > 1 ? ` with ${varCount} variations` : secCount > 1 ? ` with ${secCount} sections` : '';
      toast({
        title: 'Reference Beat Rendered',
        description: `Ready to play via ${data.provider || providerLabel}${extra}`,
      });

      if (Array.isArray(data?.providerWarnings) && data.providerWarnings.length > 0) {
        toast({
          title: 'Generation Constraints Applied',
          description: data.providerWarnings.join(' '),
        });
      }

      if (data?.stemWarning) {
        toast({
          title: 'Stem Separation Notice',
          description: String(data.stemWarning),
          variant: 'destructive',
        });
      }

      if (autoSeparateStems && autoImportStems && data?.stems) {
        const stemOrder: Array<keyof NonNullable<GeneratedSong['stems']>> = ['vocals', 'drums', 'bass', 'other', 'instrumental'];
        const importableStems = stemOrder
          .map((stemName) => ({ stemName, url: data.stems?.[stemName] }))
          .filter((entry) => typeof entry.url === 'string' && entry.url.length > 0);

        importableStems.forEach((entry) => {
          const mappedTrackId = data?.stemChannelMapping?.[String(entry.stemName)] || `track-stem-${String(entry.stemName)}`;
          sendToProject({
            kind: 'audio',
            trackId: mappedTrackId,
            name: `${data.title || 'Generated Song'} - ${String(entry.stemName).toUpperCase()}`,
            audioUrl: String(entry.url),
            source: 'pro-audio-stem',
          });
        });

        if (importableStems.length > 0) {
          toast({
            title: 'Stems sent to MIX',
            description: `${importableStems.length} stem track${importableStems.length > 1 ? 's' : ''} will be in your arrangement when you open MIX.`,
          });
        }
      }

      const cacheKey = buildTakeCacheKey({
        prompt: songDescription,
        provider: data.provider || aiProvider,
        seed: typeof data.seed === 'number' ? data.seed : (typeof seed === 'number' ? seed : undefined),
        bpm: effectiveBpm,
        duration: effectiveDuration,
        structureKey: songStructure,
      });
      persistBestTake(cacheKey, data as GeneratedSong, 0);
      void loadAIMetrics();
    },
    onError: (error) => {
      setGenerationProgress('');
      // Silently swallow user-initiated cancellations (unmount, new generation request)
      if (isAbortError(error)) return;
      const message = String(error?.message || 'Generation failed');
      const requestIdMatch = message.match(/requestId=([^\]\s|]+)/i);
      const providerMatch = message.match(/provider=([^\]\s|]+)/i);
      setGenerationMeta((prev) => ({
        requestedProvider: prev?.requestedProvider || aiProvider,
        effectiveProvider: providerMatch?.[1] || prev?.effectiveProvider || null,
        requestId: requestIdMatch?.[1] || prev?.requestId || null,
        outcome: 'error',
        stemWarning: prev?.stemWarning || null,
      }));
      toast({
        title: `Generation Failed (${providerLabel})`,
        description: message,
        variant: 'destructive',
      });
      void loadAIMetrics();
    },
  });

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatTime = (seconds: number) => {
    if (!isFinite(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleInstrumentChange = (instrument: string, checked: boolean) => {
    setInstruments(prev => ({ ...prev, [instrument]: checked }));
  };

  const togglePlayback = () => {
    if (!audioRef.current) return;
    if (isPlaying) { audioRef.current.pause(); } else { audioRef.current.play(); }
    setIsPlaying(!isPlaying);
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    setCurrentTime(audioRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (!audioRef.current) return;
    setAudioDuration(audioRef.current.duration);
  };

  const handleSeek = (value: number[]) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = value[0];
    setCurrentTime(value[0]);
  };

  const handleAudioEnded = () => { setIsPlaying(false); setCurrentTime(0); };

  const handleDownload = async () => {
    if (!generatedSong?.audioUrl) return;
    try {
      const response = await fetch(generatedSong.audioUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText || 'File not found'}`);
      const blob = await response.blob();
      if (blob.size === 0) throw new Error('Downloaded file is empty — the audio may have expired.');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${generatedSong.title || 'reference-beat'}.wav`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast({ title: 'Download Started', description: 'Your reference beat is downloading...' });
    } catch (err: any) {
      toast({ title: 'Download Failed', description: err?.message || 'Could not download the audio file.', variant: 'destructive' });
    }
  };

  const handleCopyLink = async () => {
    if (!generatedSong?.audioUrl) return;
    try {
      await navigator.clipboard.writeText(generatedSong.audioUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 3000);
    } catch {
      toast({ title: 'Copy Failed', description: 'Could not copy link to clipboard.', variant: 'destructive' });
    }
  };

  const handleSaveToLibrary = async () => {
    if (!generatedSong) return;
    try {
      const audioUrl = generatedSong.variations?.[selectedVariation]?.audio_url || generatedSong.audioUrl;
      const response = await apiRequest('POST', '/api/songs/upload', {
        name: generatedSong.title,
        songURL: audioUrl,
        format: audioUrl?.endsWith('.mp3') ? 'mp3' : 'wav',
        duration: generatedSong.duration,
      });
      if (!response.ok) {
        let detail = 'Could not save to library';
        try {
          const errBody = await response.json();
          detail = errBody.message || errBody.error || detail;
        } catch { /* not JSON */ }
        throw new Error(detail);
      }
      setSavedToLibrary(true);
      toast({ title: 'Saved to Library', description: 'Reference beat added to your library.' });
    } catch (err: any) {
      toast({ title: 'Save Failed', description: err?.message || 'Could not save to library.', variant: 'destructive' });
    }
  };

  const handleEditInPianoRoll = async () => {
    if (!generatedSong?.audioUrl) return;
    setExtractingPatterns(true);
    setPatternsLoaded(false);
    try {
      const resolvedBpm = generatedSong.bpm || bpm[0] || 120;

      // Primary path: client-side transcription — free, no server needed.
      // Falls back to the server's extract-patterns endpoint (which uses the
      // local Python analysis API at port 7871, or an estimated pattern).
      let data: { success: boolean; notes: any[]; bpm: number; source?: string; totalDuration?: number; noteCount?: number } | null = null;

      try {
        const result = await transcribeAudioUrl(
          generatedSong.audioUrl,
          resolvedBpm,
          (pct) => { /* could wire to a progress bar here */ void pct },
        );
        if (result.notes.length > 0) {
          data = { success: true, notes: result.notes, bpm: result.bpm, source: 'client' };
        }
      } catch (clientErr) {
        console.warn('[audioTranscriber] Client-side transcription failed, falling back to server:', clientErr);
      }

      if (!data) {
        const response = await apiRequest('POST', '/api/songs/extract-patterns', {
          audioUrl: generatedSong.audioUrl,
          bpm: resolvedBpm,
        });
        data = await response.json();
      }

      if (!data?.success || !data.notes || data.notes.length === 0) {
        toast({ title: 'No Patterns Found', description: 'Could not extract editable patterns from this audio.', variant: 'destructive' });
        return;
      }
      // Dispatch to piano roll via the astutely:generated event bridge
      const astPayload = {
        notes: data.notes,
        bpm: resolvedBpm,
        key: generatedSong.key || key,
        timestamp: Date.now(),
      };

      // Persist to localStorage so Piano Roll and Beat Maker pick it up when
      // their tabs mount — the event alone is lost if the component isn't rendered yet.
      try {
        localStorage.setItem('astutely-generated', JSON.stringify(astPayload));

        // Extract drum notes → separate key for Beat Maker's localStorage read
        const drumNotes = (data.notes as any[]).filter((n: any) => n.trackType === 'drums');
        if (drumNotes.length > 0) {
          const PITCH_TO_ID: Record<number, string> = { 36: 'kick', 35: 'kick', 38: 'snare', 40: 'snare', 42: 'hihat', 44: 'hihat', 46: 'hihat', 37: 'perc', 39: 'perc' };
          const trackMap: Record<string, { active: boolean; velocity: number }[]> = {
            kick: Array.from({ length: 64 }, () => ({ active: false, velocity: 100 })),
            snare: Array.from({ length: 64 }, () => ({ active: false, velocity: 100 })),
            hihat: Array.from({ length: 64 }, () => ({ active: false, velocity: 100 })),
            perc: Array.from({ length: 64 }, () => ({ active: false, velocity: 100 })),
          };
          for (const dn of drumNotes) {
            const id = PITCH_TO_ID[dn.pitch] ?? 'perc';
            const step = (dn.startStep ?? 0) % 64;
            if (trackMap[id]) trackMap[id][step] = { active: true, velocity: dn.velocity ?? 100 };
          }
          localStorage.setItem('ast-beat-pattern-pending', JSON.stringify({
            tracks: Object.entries(trackMap).map(([id, pattern]) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), pattern })),
            bpm: resolvedBpm,
            timestamp: Date.now(),
          }));
        }
      } catch { /* storage full — live event still fires */ }

      sendToProject({ kind: 'notes', notes: astPayload.notes, bpm: astPayload.bpm, key: astPayload.key, source: 'pro-audio' });

      // Also inject the original generated audio as a playable reference track
      const durationSeconds = Number(data.totalDuration) || Number(generatedSong.duration) || 0;
      const lengthBars = durationSeconds > 0
        ? Math.max(1, Math.ceil((durationSeconds / (60 / resolvedBpm)) / 4))
        : 8;

      if (generatedSong.audioUrl) {
        sendToProject({
          kind: 'audio',
          trackId: `track-source-${Date.now()}`,
          name: `${generatedSong.title || 'Generated Song'} (Reference)`,
          audioUrl: generatedSong.audioUrl,
          bpm: resolvedBpm,
          bars: lengthBars,
          source: 'pro-audio',
        });
      }

      setPatternsLoaded(true);

      // Navigate to Piano Roll so the user lands there with notes already loaded.
      // Beat Maker (beat-lab) will pick up drums from localStorage when that tab is opened.
      window.dispatchEvent(new CustomEvent('navigateToTab', { detail: 'piano-roll' }));

      toast({
        title: 'Patterns Loaded!',
        description: `${data.noteCount || data.notes.length} notes loaded. Opening Piano Roll — drum pattern saved for Beat Maker. ${data.source === 'estimated' ? '(Estimated — audio analysis API offline)' : ''}`,
      });
    } catch (err: any) {
      toast({ title: 'Extraction Failed', description: err?.message || 'Could not extract patterns.', variant: 'destructive' });
    } finally {
      setExtractingPatterns(false);
    }
  };

  const handleNewGeneration = () => {
    setGeneratedSong(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioDuration(0);
    setSavedToLibrary(false);
    setLinkCopied(false);
    setPatternsLoaded(false);
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ''; }
  };
  
  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="border-b border-border">
        <div className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">Reference Beat Generator</h1>
              <p className="text-muted-foreground mt-1">Describe the beat — ACE-Step renders a polished instrumental reference. No vocals.</p>
            </div>
            <div className="flex gap-2 items-center">
              <Badge variant="secondary">{providerLabel}</Badge>
              <Badge variant="outline">
                {providerMaxSingle > 0 ? `Up to ${formatDuration(providerMaxSingle)}` : 'Text only'}
              </Badge>
            </div>
          </div>
        </div>
      </div>

      <div className="p-6 max-w-5xl mx-auto">
        {!generatedSong ? (
          <div className="space-y-6">
            {/* Starter Recipes */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <ChefHat className="h-4 w-4" />
                  Quick Start — pick a recipe or describe your own below
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {STARTER_RECIPES.map((recipe) => (
                    <button
                      key={recipe.label}
                      onClick={() => applyRecipe(recipe)}
                      className="text-left p-3 rounded-lg border border-border hover:border-primary/50 hover:bg-primary/5 transition-all group"
                    >
                      <span className="text-sm font-medium group-hover:text-primary transition-colors">{recipe.label}</span>
                      <span className="block text-[11px] text-muted-foreground mt-0.5">{recipe.description}</span>
                      <span className="block text-[10px] text-muted-foreground/70 mt-1">{recipe.bpm} BPM &middot; {recipe.key}</span>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Main Form — Accordion layout */}
            <Card>
              <CardContent className="pt-6">
                <Accordion type="multiple" defaultValue={['basics']} className="w-full">
                  {/* BASICS — always visible by default */}
                  <AccordionItem value="basics">
                    <AccordionTrigger className="text-base font-semibold hover:no-underline">
                      Basics
                    </AccordionTrigger>
                    <AccordionContent className="space-y-5 pt-2">
                      {/* Song Description */}
                      <div>
                        <Label className="mb-2 block font-medium">Describe your reference beat</Label>
                        <Textarea
                          value={songDescription}
                          onChange={(e) => setSongDescription(e.target.value)}
                          placeholder="e.g. Dark trap beat with rolling 808s and eerie synth melodies..."
                          className="min-h-[80px] resize-none"
                        />
                        <div className="flex items-start gap-1.5 mt-2 text-[11px] text-muted-foreground">
                          <Lightbulb className="h-3 w-3 mt-0.5 shrink-0" />
                          <span>Great prompts include: <strong>genre + era + instruments + mix style</strong> (e.g., "90s boom-bap with dusty vinyl drums, Rhodes keys, fat sub bass, warm analog mix")</span>
                        </div>
                      </div>

                      {/* Genre, Mood, Engine */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <Label className="mb-1.5 block text-sm">Genre</Label>
                          <Select value={genre} onValueChange={setGenre}>
                            <SelectTrigger><SelectValue placeholder="Select genre" /></SelectTrigger>
                            <SelectContent>
                              {GENRES.map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Mood</Label>
                          <Select value={mood} onValueChange={setMood}>
                            <SelectTrigger><SelectValue placeholder="Select mood" /></SelectTrigger>
                            <SelectContent>
                              {MOODS.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Render Engine</Label>
                          <div className="flex h-10 items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 text-sm font-semibold text-emerald-200">
                            ACE-Step instrumental
                          </div>
                          <p className="text-[10px] text-emerald-400 mt-1">Reference beats only. No AI vocals, no MusicGen fallback.</p>
                        </div>
                      </div>

                      {/* Duration, BPM, Key */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <Label className="mb-1.5 block text-sm">Duration ({formatDuration(duration[0])})</Label>
                          <Slider value={duration} onValueChange={setDuration} max={Math.max(providerMaxSingle, 30)} min={10} step={10} className="mt-2" />
                          {isDurationCapped && (
                            <p className="text-[10px] text-yellow-400 mt-1">{providerLabel} max: {formatDuration(providerMaxSingle)} for one reference render.</p>
                          )}
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">BPM ({bpm[0]})</Label>
                          <Slider value={bpm} onValueChange={setBpm} max={200} min={60} step={5} className="mt-2" />
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Key</Label>
                          <Select value={key} onValueChange={setKey}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {KEYS.map(k => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {/* Generate 3 options toggle */}
                      <div className="flex items-center gap-3 bg-muted/30 rounded-lg p-3">
                        <Switch checked={generateMultiple} onCheckedChange={setGenerateMultiple} />
                        <div>
                          <span className="text-sm font-medium">Generate 3 options</span>
                          <span className="block text-[11px] text-muted-foreground">Creates 3 variations so you can pick the best one (takes longer)</span>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  {/* SOUND — instruments, style, vocals */}
                  <AccordionItem value="sound">
                    <AccordionTrigger className="text-base font-semibold hover:no-underline">
                      Sound &amp; Instruments
                      <span className="text-xs font-normal text-muted-foreground ml-2">({selectedInstrumentsList.join(', ') || 'none'})</span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4 pt-2">
                      <div>
                        <Label className="mb-2 block text-sm">Instruments</Label>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          {Object.entries(instruments).map(([instrument, checked]) => (
                            <label key={instrument} className="flex items-center gap-2 p-2 rounded-md hover:bg-muted/50 cursor-pointer transition-colors">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(c) => handleInstrumentChange(instrument, c as boolean)}
                              />
                              <span className="text-sm capitalize">{instrument}</span>
                            </label>
                          ))}
                        </div>
                        {!hasInstruments && (
                          <p className="text-[11px] text-orange-400 mt-2 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" /> Select at least one instrument
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Label className="mb-1.5 block text-sm">Style (optional)</Label>
                          <Input value={style} onChange={(e) => setStyle(e.target.value)} placeholder="e.g. modern, vintage, lo-fi, analog" />
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Vocals</Label>
                          <div className="flex items-center gap-2 mt-2">
                            <Switch checked={false} onCheckedChange={() => setIncludeVocals(false)} disabled />
                            <span className="text-sm text-muted-foreground">Instrumental reference beats only</span>
                          </div>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  {/* ADVANCED — seed, variations, structure, melody */}
                  <AccordionItem value="advanced">
                    <AccordionTrigger className="text-base font-semibold hover:no-underline">
                      Advanced
                      <span className="text-xs font-normal text-muted-foreground ml-2">(structure, seed, melody guide)</span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4 pt-2">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Label className="mb-1.5 block text-sm">Arrangement Structure</Label>
                          <Select value={songStructure} onValueChange={setSongStructure} disabled>
                            <SelectTrigger><SelectValue placeholder="Auto" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">Auto (single block)</SelectItem>
                              <SelectItem value="verse-hook">Verse + Hook (2 sections)</SelectItem>
                              <SelectItem value="full-song">Full Song (6 sections)</SelectItem>
                              <SelectItem value="intro-verse-chorus-outro">Complete (9 sections)</SelectItem>
                            </SelectContent>
                          </Select>
                          <p className="text-[10px] text-muted-foreground mt-1">ACE renders one instrumental block up to 2:00. Structure comes later in arrangement.</p>
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Variations</Label>
                          <Select value={String(variations)} onValueChange={(v) => setVariations(Number(v))} disabled={generateMultiple}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="1">1 (fastest)</SelectItem>
                              <SelectItem value="2">2 variations</SelectItem>
                              <SelectItem value="3">3 variations</SelectItem>
                              <SelectItem value="4" disabled>4 variations (disabled for ACE)</SelectItem>
                            </SelectContent>
                          </Select>
                          {generateMultiple && (
                            <p className="text-[10px] text-muted-foreground mt-1">"Generate 3 options" renders three ACE takes so you can pick the best.</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Label className="mb-1.5 block text-sm">Seed</Label>
                          <Input type="number" placeholder="Random" value={seed} onChange={(e) => setSeed(e.target.value ? Number(e.target.value) : '')} />
                          <div className="flex items-center gap-2 mt-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setSeed(Date.now())}>Randomize</Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setSeed('')}>Clear</Button>
                          </div>
                          <p className="text-[10px] text-muted-foreground mt-1">Same seed = same output. Leave empty for random.</p>
                        </div>
                        <div>
                          <Label className="mb-1.5 block text-sm">Melody Guide URL</Label>
                          <Input type="url" placeholder="Disabled for ACE-Step" value={melodyGuideUrl} onChange={(e) => setMelodyGuideUrl(e.target.value)} disabled />
                          <p className="text-[10px] text-muted-foreground mt-1">ACE prompt rendering does not use guide melody URLs yet.</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="mb-1.5 block text-sm">Stem Separation</Label>
                          <div className="flex items-center gap-2">
                            <Switch checked={false} onCheckedChange={() => setAutoSeparateStems(false)} disabled />
                            <span className="text-sm text-muted-foreground">Stem split disabled for ACE references</span>
                          </div>
                          {autoSeparateStems && (
                            <Select value={String(stemCount)} onValueChange={(v) => setStemCount(Number(v) as 2 | 4)}>
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="2">2-stem (vocals + instrumental)</SelectItem>
                                <SelectItem value="4">4-stem (vocals/drums/bass/other)</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                        <div className="space-y-2">
                          <Label className="mb-1.5 block text-sm">Stem Import</Label>
                          <div className="flex items-center gap-2">
                            <Switch checked={false} onCheckedChange={() => setAutoImportStems(false)} disabled />
                            <span className="text-sm text-muted-foreground">Auto-import stems into Multi-Track</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Switch checked={false} onCheckedChange={() => setRequireStems(false)} disabled />
                            <span className="text-sm text-muted-foreground">Require stems (fail generation if unavailable)</span>
                          </div>
                          <p className="text-[10px] text-muted-foreground">Use the mixer/mastering flow after the reference beat is rendered.</p>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>

            {/* Warnings */}
            {isTextOnlyProvider && (
              <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-sm text-red-400 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span><strong>{providerLabel}</strong> does not generate audio.</span>
              </div>
            )}

            {requireStems && autoSeparateStems && (
              <div className="bg-sky-500/10 border border-sky-500/30 rounded-lg p-3 text-sm text-sky-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  Strict stems mode is enabled. Generation will fail if stems cannot be produced for this request.
                </span>
              </div>
            )}

            {generationMeta?.requestId && (
              <div className="bg-muted/40 border rounded-lg p-3 text-xs text-muted-foreground space-y-1">
                <div><span className="font-medium">Request ID:</span> {generationMeta.requestId}</div>
                {generationMeta.requestedProvider && (
                  <div><span className="font-medium">Requested Provider:</span> {generationMeta.requestedProvider}</div>
                )}
                {generationMeta.effectiveProvider && (
                  <div><span className="font-medium">Effective Provider:</span> {generationMeta.effectiveProvider}</div>
                )}
                {generationMeta.outcome && (
                  <div><span className="font-medium">Outcome:</span> {generationMeta.outcome}</div>
                )}
                {generationMeta.stemWarning && (
                  <div className="text-amber-400"><span className="font-medium">Stem Warning:</span> {generationMeta.stemWarning}</div>
                )}
              </div>
            )}

            <div className="bg-muted/20 border rounded-lg p-3 text-xs text-muted-foreground space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">AI Generation Metrics</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => void loadAIMetrics()}>
                  Refresh
                </Button>
              </div>
              {aiMetricsError && <div className="text-amber-400">{aiMetricsError}</div>}
              {!aiMetrics && !aiMetricsError && <div>Loading metrics...</div>}
              {aiMetrics && (
                <div className="space-y-1">
                  <div>Total requests: {aiMetrics.totals.total} • Fallback rate: {(aiMetrics.totals.fallbackRate * 100).toFixed(1)}% • Avg latency: {Math.round(aiMetrics.totals.averageLatencyMs)}ms</div>
                  {aiMetrics.routes['/api/music/generate-complete'] && (
                    <div>
                      /api/music/generate-complete → total {aiMetrics.routes['/api/music/generate-complete'].total}, fallback {aiMetrics.routes['/api/music/generate-complete'].fallback}, error {aiMetrics.routes['/api/music/generate-complete'].error}
                    </div>
                  )}
                  {aiMetrics.routes['/api/astutely'] && (
                    <div>
                      /api/astutely → total {aiMetrics.routes['/api/astutely'].total}, fallback {aiMetrics.routes['/api/astutely'].fallback}, error {aiMetrics.routes['/api/astutely'].error}
                    </div>
                  )}
                  {aiMetrics.routes['/api/astutely/generate-audio'] && (
                    <div>
                      /api/astutely/generate-audio → total {aiMetrics.routes['/api/astutely/generate-audio'].total}, fallback {aiMetrics.routes['/api/astutely/generate-audio'].fallback}, error {aiMetrics.routes['/api/astutely/generate-audio'].error}
                    </div>
                  )}
                </div>
              )}
            </div>

            {isBpmCapped && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 text-sm text-amber-300 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  {providerLabel} supports roughly {providerBpmRange.min}-{providerBpmRange.max} BPM. Requested {bpm[0]} BPM will be sent as {effectiveBpm} BPM.
                </span>
              </div>
            )}

            {/* Generate Button */}
            <div className="text-center space-y-3">
              <Button
                onClick={() => {
                  // Direct Patch: feed full prompt context (description + genre +
                  // mood + style) to the trigger detector before kicking off the
                  // offline render.
                  if (organism?.triggerDetectorRef.current) {
                    const promptCtx = [songDescription, genre, mood, style].filter(Boolean).join(' ');
                    organism.triggerDetectorRef.current.processText(promptCtx);
                  }
                  generateMutation.mutate();
                }}
                disabled={generateMutation.isPending || !songDescription.trim() || isTextOnlyProvider || !hasInstruments}
                size="lg"
                className="min-w-72 h-12 text-base"
              >
                {generateMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Music className="mr-2 h-5 w-5" />
                    {generateMultiple ? 'Render 3 ACE Options' : 'Render Reference Beat'}
                    <CreditBadge cost={CREDIT_COSTS.INSTRUMENTAL_GENERATION * (generateMultiple ? 3 : 1)} label="AI beat render" className="ml-2" />
                  </>
                )}
              </Button>

              {/* Progress indicator with provider + time estimate */}
              {generateMutation.isPending && generationProgress && (
                <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground animate-pulse">
                  <Clock className="h-4 w-4" />
                  <span>{generationProgress}</span>
                </div>
              )}

              {/* Friendly hint when form is empty */}
              {!songDescription.trim() && !generateMutation.isPending && (
                <p className="text-xs text-muted-foreground">Pick a recipe above or type a description to get started</p>
              )}
            </div>
          </div>
        ) : (
          /* ===== RESULTS VIEW ===== */
          <div className="space-y-6">
            <audio
              ref={audioRef}
              src={generatedSong.audioUrl}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onEnded={handleAudioEnded}
              preload="metadata"
            />

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-xl">{generatedSong.title}</CardTitle>
                    <p className="text-muted-foreground mt-1 text-sm">{generatedSong.description}</p>
                  </div>
                  <div className="flex gap-2">
                    <Badge variant="secondary">{generatedSong.genre}</Badge>
                    <Badge variant="outline">{generatedSong.provider}</Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Audio Player */}
                <div className="bg-muted/50 rounded-lg p-4">
                  <div className="flex items-center gap-4">
                    <Button onClick={togglePlayback} size="lg" className="h-12 w-12 rounded-full p-0 shrink-0">
                      {isPlaying ? (
                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
                      ) : (
                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                      )}
                    </Button>
                    <div className="flex-1 space-y-1">
                      <Slider value={[currentTime]} onValueChange={handleSeek} max={audioDuration || 100} min={0} step={0.1} className="cursor-pointer" />
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{formatTime(currentTime)}</span>
                        <span>{formatTime(audioDuration)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Buttons — with inline confirmations */}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={handleDownload} variant="outline" size="sm">
                    <Download className="mr-1.5 h-4 w-4" />
                    Download
                  </Button>
                  <Button onClick={handleSaveToLibrary} variant="outline" size="sm" disabled={savedToLibrary}>
                    {savedToLibrary ? <Check className="mr-1.5 h-4 w-4 text-green-400" /> : <Save className="mr-1.5 h-4 w-4" />}
                    {savedToLibrary ? 'Saved!' : 'Save to Library'}
                  </Button>
                  <Button onClick={handleCopyLink} variant="outline" size="sm">
                    {linkCopied ? <Check className="mr-1.5 h-4 w-4 text-green-400" /> : <Copy className="mr-1.5 h-4 w-4" />}
                    {linkCopied ? 'Copied!' : 'Copy Link'}
                  </Button>
                  <Button
                    onClick={handleEditInPianoRoll}
                    variant="outline"
                    size="sm"
                    disabled={extractingPatterns || patternsLoaded}
                    className={patternsLoaded ? 'border-green-500/40 text-green-400' : ''}
                  >
                    {extractingPatterns ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : patternsLoaded ? (
                      <Check className="mr-1.5 h-4 w-4" />
                    ) : (
                      <Edit3 className="mr-1.5 h-4 w-4" />
                    )}
                    {extractingPatterns ? 'Extracting...' : patternsLoaded ? 'In Piano Roll' : 'Edit in Piano Roll'}
                  </Button>
                  <Button onClick={handleNewGeneration} variant="outline" size="sm">
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    Generate Another
                  </Button>
                </div>

                {/* Variation Picker */}
                {generatedSong.variations && generatedSong.variations.length > 1 && (
                  <div className="border-t pt-3 mt-2 space-y-2">
                    <span className="text-sm font-medium">Pick the best variation:</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {generatedSong.variations.map((v, i) => (
                        <button
                          key={i}
                          className={`flex items-center gap-3 p-3 rounded-lg transition-all text-left ${
                            selectedVariation === i
                              ? 'bg-primary/10 border border-primary/40 ring-1 ring-primary/20'
                              : 'bg-muted/30 border border-transparent hover:bg-muted/50'
                          }`}
                          onClick={() => {
                            setSelectedVariation(i);
                            if (audioRef.current) {
                              audioRef.current.src = v.audio_url;
                              audioRef.current.load();
                              setIsPlaying(false);
                              setCurrentTime(0);
                            }
                            setGeneratedSong(prev => prev ? { ...prev, audioUrl: v.audio_url } : prev);

                            const cacheKey = buildTakeCacheKey({
                              prompt: songDescription,
                              provider: generatedSong.provider || aiProvider,
                              seed: typeof generatedSong.seed === 'number' ? generatedSong.seed : (typeof seed === 'number' ? seed : undefined),
                              bpm: effectiveBpm,
                              duration: effectiveDuration,
                              structureKey: songStructure,
                            });
                            persistBestTake(cacheKey, generatedSong, i);
                          }}
                        >
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                            selectedVariation === i ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                          }`}>
                            {i + 1}
                          </div>
                          <div className="min-w-0">
                            <span className="text-sm font-medium">Option {i + 1}</span>
                            <span className="block text-[10px] text-muted-foreground">seed: {v.seed}</span>
                          </div>
                          {selectedVariation === i && <Badge variant="default" className="text-[10px] ml-auto shrink-0">Playing</Badge>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Section Blocks */}
                {generatedSong.sections && generatedSong.sections.length > 1 && (
                  <div className="border-t pt-3 mt-2 space-y-2">
                    <span className="text-sm font-medium">Sections ({generatedSong.sections.length} blocks):</span>
                    <div className="flex flex-wrap gap-2">
                      {generatedSong.sections.map((sec, i) => (
                        <Button
                          key={i}
                          variant="outline"
                          size="sm"
                          className="text-xs"
                          onClick={() => {
                            if (audioRef.current && sec.audio_url) {
                              audioRef.current.src = sec.audio_url;
                              audioRef.current.load();
                              audioRef.current.play();
                              setIsPlaying(true);
                            }
                          }}
                        >
                          ▶ {sec.section}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Generation Details */}
                <div className="text-xs text-muted-foreground border-t pt-3 mt-2 space-y-1">
                  <div><span className="font-medium">Prompt:</span> {generatedSong.prompt}</div>
                  {generatedSong.seed != null && <div><span className="font-medium">Seed:</span> {generatedSong.seed} (reuse for same output)</div>}
                  {generatedSong.provider && <div><span className="font-medium">Provider:</span> {generatedSong.provider}</div>}
                  {generatedSong.requestId && <div><span className="font-medium">Request ID:</span> {generatedSong.requestId}</div>}
                  {generatedSong.requestedProvider && <div><span className="font-medium">Requested Provider:</span> {generatedSong.requestedProvider}</div>}
                  {generatedSong.effectiveProvider && <div><span className="font-medium">Effective Provider:</span> {generatedSong.effectiveProvider}</div>}
                  {generatedSong.generationOutcome && <div><span className="font-medium">Outcome:</span> {generatedSong.generationOutcome}</div>}
                  {generatedSong.stemWarning && (
                    <div className="text-amber-400"><span className="font-medium">Stem Warning:</span> {generatedSong.stemWarning}</div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
