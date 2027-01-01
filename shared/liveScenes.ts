/** What the server accepts as a saved Organism scene. It comes back to a browser, so only this shape is kept. */
import { z } from "zod";
import { LEAD_DEEP, LEAD_FULL, LEAD_OFF } from "./leadLevel";
import { NORMAL_OCTAVES, PART_OCTAVES, type OctavePart } from "./partOctaves";

export const SCENE_COUNT = 4;
export const MAX_SCENE_NAME = 32;

const unit = z.number().min(0).max(1);
const octave = (part: OctavePart) => z.number().int().min(PART_OCTAVES[part].min).max(PART_OCTAVES[part].max);
const id = z.string().regex(/^[a-zA-Z0-9-]{1,40}$/);

export const liveSceneSchema = z.object({
  name: z.string().trim().min(1).max(MAX_SCENE_NAME),
  mode: id,
  style: id,
  bpm: z.number().min(60).max(180),
  root: z.number().int().min(0).max(11),
  scale: id,
  swing: unit,
  density: unit,
  noteLength: unit,
  octaves: z.object({
    bass: octave("bass"), chord: octave("chord"), melody: octave("melody"), texture: octave("texture"),
  }).default({ ...NORMAL_OCTAVES }),
  mutation: unit,
  leadLevel: z.number().int().min(LEAD_OFF).max(LEAD_DEEP).default(LEAD_FULL),
  leadMakesRoom: z.boolean().default(true),
  levels: z.object({ drum: unit, bass: unit, chord: unit, melody: unit, texture: unit }),
  master: unit,
  fx: z.object({ reverb: unit, delay: unit, drive: unit, cutoff: unit }),
});
export type SavedLiveScene = z.infer<typeof liveSceneSchema>;
