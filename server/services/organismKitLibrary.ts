import fs from "fs";
import path from "path";
import { approvedSounds, versionOf, type ApprovedSounds, type HitRole } from "./approvedSounds";

export type OrganismKitRole = "kick" | "snare" | "hat" | "perc" | "tom" | "bass808" | "loop";

export interface OrganismKitSample {
  role: OrganismKitRole;
  filePath: string;
  relativePath: string;
  fileName: string;
  sourceKit: string;
  rootNote?: string;
  /** Judged by how long it rings, not by its title. */
  hat?: "open" | "closed";
  /** Changes when the sound is re-fixed. */
  version: string;
}

export interface OrganismKit {
  id: string;
  name: string;
  licenseNote: string;
  root: string;
  samples: OrganismKitSample[];
  priority: number;
}

/** One kit folder everywhere. This used to pick a private folder on a
 *  developer's machine and another in production: same kit name, and not one
 *  drum in common (2026-12-23). */
const KIT_ROOT = "server/Assets/organism-kits/";

const ROLES: Record<HitRole, OrganismKitRole> = {
  kick: "kick",
  snare: "snare",
  clap: "perc",
  "closed-hat": "hat",
  "open-hat": "hat",
  perc: "perc",
  "808": "bass808",
};

function readLicenseNote(root: string): string {
  for (const name of ["LICENSE.txt", "LICENSE.md", "license.txt", "README.txt", "README.md"]) {
    const candidate = path.join(root, name);
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8").slice(0, 800);
    }
  }
  return "No license file found in kit folder. Treat as private/internal only until license is verified.";
}

function readPriority(root: string): number {
  const candidate = path.join(root, "priority.txt");
  if (!fs.existsSync(candidate)) return 0;
  const raw = fs.readFileSync(candidate, "utf8").trim();
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function readKitRootNote(root: string): string | undefined {
  const candidate = path.join(root, "bass808-root.txt");
  if (!fs.existsSync(candidate)) return undefined;
  return fs.readFileSync(candidate, "utf8").trim() || undefined;
}

export function listOrganismKits(sounds: ApprovedSounds = approvedSounds()): OrganismKit[] {
  const kits = new Map<string, OrganismKitSample[]>();
  for (const [source, entry] of sounds.under(KIT_ROOT)) {
    if (entry.kind !== "hit" || !entry.role) continue;
    const [id, ...rest] = source.slice(KIT_ROOT.length).split("/");
    const role = ROLES[entry.role];
    const sample: OrganismKitSample = {
      role,
      hat: entry.role === "open-hat" ? "open" : entry.role === "closed-hat" ? "closed" : undefined,
      filePath: sounds.absolute(entry.file!),
      relativePath: rest.join("/"),
      fileName: rest[rest.length - 1],
      sourceKit: id,
      rootNote: role === "bass808" ? readKitRootNote(sounds.absolute(KIT_ROOT + id)) : undefined,
      version: versionOf(entry),
    };
    kits.set(id, [...(kits.get(id) ?? []), sample]);
  }
  return [...kits].map(([id, samples]) => {
    const root = sounds.absolute(KIT_ROOT + id);
    return { id, name: id.replace(/[-_]+/g, " "), licenseNote: readLicenseNote(root), root, samples, priority: readPriority(root) };
  });
}

export function pickBestOrganismKit(preferredRoles: OrganismKitRole[] = ["kick", "snare", "hat", "bass808"]): OrganismKit | null {
  const kits = listOrganismKits();
  if (!kits.length) return null;

  return kits
    .map((kit) => {
      const roles = new Set(kit.samples.map((sample) => sample.role));
      const roleScore = preferredRoles.reduce((score, role) => score + (roles.has(role) ? 10 : 0), 0);
      const sizeScore = Math.min(kit.samples.length, 100) / 10;
      return { kit, score: roleScore + sizeScore + kit.priority };
    })
    .sort((a, b) => b.score - a.score || b.kit.samples.length - a.kit.samples.length)[0]?.kit ?? null;
}
