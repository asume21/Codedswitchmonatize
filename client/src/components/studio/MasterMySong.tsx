import { useState } from 'react';
import { Loader2, Sparkles, Plus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useTracks } from '@/hooks/useTracks';
import { useStudioStore } from '@/stores/useStudioStore';
import { bounceProjectAudio } from '@/lib/bounceProject';
import { giveFile } from '@/lib/giveFile';
import { TARGET_LUFS, masterBuffer } from '@/lib/master';
import { audioBufferToWav } from '@/lib/stemExport';
import { uploadAudioBlob } from '@/lib/uploadAudio';
import { sendToProject } from '@/lib/projectInbox';

/**
 * "Master my song": mix the arrangement, bring it to streaming loudness, compare
 * the two, take it home. All in this browser (lib/master.ts), so it is free and
 * needs no account. Only the download asks for one.
 */
export default function MasterMySong() {
  const { toast } = useToast();
  const { tracks } = useTracks();
  const bpm = useStudioStore((s) => s.bpm) || 120;
  const [stage, setStage] = useState<'idle' | 'bouncing' | 'mastering'>('idle');
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [mastered, setMastered] = useState<{ blob: Blob; url: string; before: number; after: number } | null>(null);
  const [missing, setMissing] = useState<string[]>([]);

  const master = async () => {
    setMastered(null);
    setStage('bouncing');
    try {
      const bounce = await bounceProjectAudio(tracks, bpm);
      if (!bounce) {
        toast({ title: 'Nothing to master yet', description: 'Add notes or audio in MIX first, or unmute a track.' });
        return;
      }
      setMissing(bounce.missing);
      setOriginalUrl(bounce.url);
      setStage('mastering');
      await new Promise((resolve) => setTimeout(resolve, 50)); // let the button say so first
      const result = masterBuffer(bounce.buffer);
      if (!result) {
        toast({ title: 'Nothing to master yet', description: 'The mix is silent. Turn a track up in MIX first.' });
        return;
      }
      const blob = audioBufferToWav(result.buffer);
      setMastered({ blob, url: URL.createObjectURL(blob), before: result.before, after: result.after });
    } catch (err) {
      toast({ title: 'Mastering failed', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    } finally {
      setStage('idle');
    }
  };

  const addToProject = async () => {
    if (!mastered) return;
    try {
      sendToProject({
        kind: 'audio',
        trackId: `master-${Date.now()}`,
        name: 'Mastered mix',
        audioUrl: await uploadAudioBlob(mastered.blob, 'mastered-mix'),
        bpm,
        color: '#facc15',
        source: 'auto-master',
      });
      toast({ title: 'Sent to MIX', description: 'The mastered mix will be in your arrangement when you open MIX.' });
    } catch (err) {
      toast({ title: 'Could not add it', description: String((err as Error)?.message ?? err), variant: 'destructive' });
    }
  };

  const busy = stage !== 'idle';

  return (
    <Card data-testid="card-master-my-song">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-yellow-400" /> Master my song
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Mixes everything in your MIX project and masters it to streaming loudness. Free, and it never leaves your browser.
        </p>
        <Button onClick={master} disabled={busy} className="w-full gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {stage === 'bouncing' ? 'Mixing your tracks…' : stage === 'mastering' ? 'Mastering…' : 'Master my song'}
        </Button>
        {missing.length > 0 && (
          <p className="text-xs text-amber-400">
            Not in this mix, because it would not load: {missing.join(', ')}
          </p>
        )}
        {originalUrl && (
          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Your mix</div>
            <audio controls controlsList="nodownload" src={originalUrl} className="w-full h-8" />
          </div>
        )}
        {mastered && (
          <div className="space-y-2">
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Mastered: {mastered.after.toFixed(1)} LUFS (your mix was {mastered.before.toFixed(1)}, streaming aims for {TARGET_LUFS})
            </div>
            <audio controls controlsList="nodownload" src={mastered.url} className="w-full h-8" />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={addToProject} className="gap-1">
                <Plus className="h-3 w-3" /> Add to project
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { giveFile(mastered.blob, 'mastered-mix.wav'); }}>
                Download WAV
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
