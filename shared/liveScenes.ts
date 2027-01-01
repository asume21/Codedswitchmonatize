/** What the server accepts as a saved Organism scene. It comes back to a browser, so only this shape is kept. */
import { z } from "zod";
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
  noteLengths: z.object({ chord: unit, melody: unit }).optional(),
  noteLength: unit.optional(), // from a page opened before the two parts had their own
  octaves: z.object({
    bass: octave("bass"), chord: octave("chord"), melody: octave("melody"), texture: octave("texture"),
  }).default({ ...NORMAL_OCTAVES }),
  mutation: unit,
  levels: z.object({ drum: unit, bass: unit, chord: unit, melody: unit, texture: unit }),
  master: unit,
  fx: z.object({ reverb: unit, delay: unit, drive: unit, cutoff: unit }),
});
export type SavedLiveScene = z.infer<typeof liveSceneSchema>;
