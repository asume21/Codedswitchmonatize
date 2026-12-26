import { describe, expect, it } from 'vitest';
import {
  describeProject, isBlankProject, projectFingerprint, readAutosave, readCheckpoints, requestProjectInMix, takeRequestedProject, uniqueVersions,
} from '../projectRecovery';

const now = 1_800_000_000_000;
const project = (name: string) => ({ timestamp: Math.random(), tracks: [{ id: '1', name, notes: [{ note: 'C' }] }] });
const blank = { tracks: [{ id: 'track-1', name: 'Piano 1', source: 'unknown', notes: [], data: [], payload: { type: 'midi', notes: [] } }], clips: [] };

describe('which project MIX opens', () => {
  it('sees the same project through a new timestamp and another key order', () => {
    expect(projectFingerprint({ timestamp: 1, a: 1, b: { c: 1, d: 2 } })).toBe(projectFingerprint({ b: { d: 2, c: 1 }, a: 1, timestamp: 2 }));
    expect(projectFingerprint(project('A'))).not.toBe(projectFingerprint(project('B')));
  });
  it('never offers the empty studio as something to recover', () => {
    expect(isBlankProject(blank)).toBe(true);
    expect(isBlankProject(undefined)).toBe(true);
    expect(isBlankProject(project('A'))).toBe(false);
    expect(isBlankProject({ tracks: [{ name: 'Take', payload: { audioUrl: '/x.wav' } }] })).toBe(false);
    expect(isBlankProject({ tracks: [{ name: 'Lead' }, { name: 'Bass' }] })).toBe(false);
    expect(readAutosave(JSON.stringify({ savedAt: now, projectData: blank }), now)).toBeNull();
  });
  it('survives broken and very old backups', () => {
    for (const raw of [null, '', '{', '[]', '{"savedAt":"x"}', 'null']) {
      expect(readAutosave(raw, now)).toBeNull();
      expect(readCheckpoints(raw, now)).toEqual([]);
    }
    expect(readCheckpoints('[null, 5, {}]', now)).toEqual([]);
    expect(readAutosave(JSON.stringify({ savedAt: now - 40 * 86_400_000, projectData: project('A') }), now)).toBeNull();
  });
  it('lists each different version once', () => {
    const v = (name: string) => ({ savedAt: now, projectData: project(name) });
    expect(uniqueVersions([v('A'), v('A'), v('B')])).toHaveLength(2);
    expect(describeProject({ tracks: ['A', 'B', 'C', 'D'].map((name) => ({ name })) })).toBe('4 tracks: A, B, C and 1 more');
  });
  it('hands a project picked elsewhere to MIX once', () => {
    requestProjectInMix({ id: 'p', name: 'Song' });
    expect(takeRequestedProject()?.id).toBe('p');
    expect(takeRequestedProject()).toBeNull();
  });
});
