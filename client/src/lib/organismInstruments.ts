import { ORGANISM_808_VOICE } from '@/organism/session/types';

/** The Organism's own sounds, as an editor names them, and the General MIDI
 *  sound that stands in when the real one can't load or can't be played live. */
const VOICES: Record<string, [label: string, generalMidi: string]> = {
  [ORGANISM_808_VOICE]: ['808 Bass', 'synth_bass_1'],
  SK_ElPiano01: ['Electric Piano', 'electric_piano_1'],
  SK_Organ01: ['Organ', 'church_organ'],
  SSO_Basses: ['Double Bass', 'contrabass'],
  SSO_Cello: ['Cello', 'cello'],
  SSO_Clarinet: ['Clarinet', 'clarinet'],
  SSO_Flute: ['Flute', 'flute'],
  SSO_Harp: ['Harp', 'orchestral_harp'],
  SSO_Horn: ['French Horn', 'french_horn'],
  SSO_Oboe: ['Oboe', 'oboe'],
  SSO_Trombone: ['Trombone', 'trombone'],
  SSO_Trumpet: ['Trumpet', 'trumpet'],
  SSO_Violins1: ['Violins', 'violin'],
  VCSL_Piano: ['Piano', 'acoustic_grand_piano'],
  VCSL_TenorSax: ['Tenor Sax', 'tenor_sax'],
  VSCO2_StringSection: ['String Section', 'string_ensemble_1'],
};

/** A drum kit id, not a melodic instrument. */
export function isKitId(id: string): boolean {
  return id === 'bundled' || id.startsWith('private:') || id.startsWith('bundled:');
}

/** The Organism's name for this sound, or undefined if it isn't one of its own. */
export function organismInstrumentLabel(id: string): string | undefined {
  return isKitId(id) ? 'Organism Drum Kit' : VOICES[id]?.[0];
}

export function generalMidiFor(id: string): string {
  return isKitId(id) ? 'drums' : VOICES[id]?.[1] ?? id;
}
