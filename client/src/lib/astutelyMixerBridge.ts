/**
 * Astutely's hands on the MIX mixer: it reads the meters and changes the same
 * saved track settings the faders do.
 */

import type { StudioTrack } from '@/hooks/useTracks';
import { changeMixMaster, useMixMaster } from './mixMaster';
import { EQ_FIELD, sendDb, type EqBand } from './mixStrip';
import { professionalAudio } from './professionalAudio';

// ── Types ────────────────────────────────────────────────────────────────────

export interface MixerChannelSnapshot {
  id: string;
  name: string;
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
  peak: number;
  rms: number;
}

export interface MixerSnapshot {
  channels: MixerChannelSnapshot[];
  masterLevel: number;
}

export type EQBand = EqBand;

export interface GenreMixPreset {
  name: string;
  channels: Record<string, {
    volume?: number;
    pan?: number;
    eq?: Partial<Record<EQBand, number>>;
    sendLevels?: Record<string, number>;
  }>;
  masterLevel: number;
}

// ── Bridge Singleton ─────────────────────────────────────────────────────────

class AstutelyMixerBridge {
  private baselineEQs: Record<string, Record<EQBand, number>> = {};
  private tracks: StudioTrack[] = [];
  private change: (id: string, updates: Partial<StudioTrack>) => void = () => {};

  connect(tracks: StudioTrack[], change: (id: string, updates: Partial<StudioTrack>) => void): void {
    this.tracks = tracks;
    this.change = change;
  }

  // ── Read ────────────────────────────────────────────────────────────────

  getChannelEQ(channelId: string, band: EQBand): number {
    return this.tracks.find((t) => t.id === channelId)?.[EQ_FIELD[band]] ?? 0;
  }

  getBaselineEQ(channelId: string, band: EQBand): number {
    return this.baselineEQs[channelId]?.[band] ?? 0;
  }

  getSnapshot(): MixerSnapshot {
    return {
      channels: this.tracks.map((t) => ({
        id: t.id, name: t.name, volume: t.volume, pan: t.pan, muted: Boolean(t.muted), solo: Boolean(t.solo),
        ...professionalAudio.getChannelMeters(t.id),
      })),
      masterLevel: useMixMaster.getState().level,
    };
  }

  getChannelMeters(channelId: string): { peak: number; rms: number } {
    return professionalAudio.getChannelMeters(channelId);
  }

  // ── Write ───────────────────────────────────────────────────────────────

  setChannelVolume(channelId: string, volume: number): void {
    this.change(channelId, { volume: Math.max(0, Math.min(1, volume)) });
  }

  setChannelPan(channelId: string, pan: number): void {
    this.change(channelId, { pan: Math.max(-1, Math.min(1, pan)) });
  }

  setChannelEQ(channelId: string, band: EQBand, gain: number): void {
    this.change(channelId, { [EQ_FIELD[band]]: gain });
  }

  muteChannel(channelId: string, muted: boolean): void {
    this.change(channelId, { muted });
  }

  soloChannel(channelId: string, solo: boolean): void {
    this.change(channelId, { solo });
  }

  setMasterLevel(level: number): void {
    changeMixMaster({ level });
  }

  setSendLevel(channelId: string, sendId: string, level: number): void {
    if (sendId === 'hall') this.change(channelId, { sendA: sendDb(level) });
    else if (sendId === 'delay') this.change(channelId, { sendB: sendDb(level) });
    else if (sendId === 'chorus') this.change(channelId, { sendLevels: { ...this.tracks.find((t) => t.id === channelId)?.sendLevels, chorus: level } });
  }

  // ── Genre presets ───────────────────────────────────────────────────────

  applyGenrePreset(preset: GenreMixPreset): void {
    const snapshot = this.getSnapshot();

    for (const ch of snapshot.channels) {
      const presetCh = preset.channels[ch.name.toLowerCase()] ?? preset.channels[ch.id];
      if (!presetCh) continue;

      if (presetCh.volume !== undefined) this.setChannelVolume(ch.id, presetCh.volume);
      if (presetCh.pan !== undefined) this.setChannelPan(ch.id, presetCh.pan);

      if (presetCh.eq) {
        this.baselineEQs[ch.id] = {
          low: presetCh.eq.low ?? 0,
          lowMid: presetCh.eq.lowMid ?? 0,
          highMid: presetCh.eq.highMid ?? 0,
          high: presetCh.eq.high ?? 0,
        };
        for (const [band, gain] of Object.entries(presetCh.eq)) {
          if (gain !== undefined) this.setChannelEQ(ch.id, band as EQBand, gain);
        }
      } else {
        this.baselineEQs[ch.id] = { low: 0, lowMid: 0, highMid: 0, high: 0 };
      }

      if (presetCh.sendLevels) {
        for (const [sendId, level] of Object.entries(presetCh.sendLevels)) {
          this.setSendLevel(ch.id, sendId, level);
        }
      }
    }

    this.setMasterLevel(preset.masterLevel);
  }
}

export const astutelyMixerBridge = new AstutelyMixerBridge();
