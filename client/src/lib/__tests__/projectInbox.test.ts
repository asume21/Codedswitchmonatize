import { describe, it, expect, beforeEach } from 'vitest';
import { migrateInbox, useProjectInbox, sendToProject } from '../projectInbox';

// The inbox is how MAKE / ASTUTELY / LIBRARY hand work to MIX while MIX is
// unmounted. Items must queue in order and stay until MIX imports them.
describe('projectInbox', () => {
  beforeEach(() => {
    useProjectInbox.setState({ items: [] });
  });

  it('queues sends in order with their payload intact', () => {
    sendToProject({ kind: 'audio', trackId: 't1', name: 'Take 1', audioUrl: '/a.webm', source: 'test' });
    sendToProject({ kind: 'notes', notes: [{ pitch: 60 }], bpm: 90, source: 'test' });

    const items = useProjectInbox.getState().items;
    expect(items.map((i) => i.kind)).toEqual(['audio', 'notes']);
    expect(items[0]).toMatchObject({ trackId: 't1', audioUrl: '/a.webm' });
    expect(new Set(items.map((i) => i.inboxId)).size).toBe(2);
  });

  it('removes only the imported items', () => {
    sendToProject({ kind: 'audio', trackId: 'a', name: 'A', audioUrl: '/a', source: 'test' });
    sendToProject({ kind: 'audio', trackId: 'b', name: 'B', audioUrl: '/b', source: 'test' });
    const [first] = useProjectInbox.getState().items;

    useProjectInbox.getState().remove([first.inboxId]);

    expect(useProjectInbox.getState().items.map((i) => (i as any).trackId)).toEqual(['b']);
  });

  it('keeps the newest five beats, one per run, and every other item', () => {
    const beat = (runId: string, bpm: number) => sendToProject({ kind: 'snapshot', snapshot: { runId, bpm, tracks: {} } as any });
    sendToProject({ kind: 'audio', trackId: 'voice', name: 'V', audioUrl: '/v', source: 'test' });
    for (let i = 0; i < 7; i++) beat(`run${i}`, 90);
    beat('run6', 91);
    const items = useProjectInbox.getState().items as any[];
    expect(items.map((i) => i.trackId ?? i.snapshot.runId)).toEqual(['voice', 'run2', 'run3', 'run4', 'run5', 'run6']);
    expect(items.at(-1).snapshot.bpm).toBe(91);
  });

  it('drops beats an older version queued on Sleep, and keeps takes and audio', () => {
    const migrated = migrateInbox({
      items: [
        { kind: 'snapshot', snapshot: { runId: '123-1' } },
        { kind: 'snapshot', snapshot: { runId: 'organism-take-s1' } },
        { kind: 'audio', trackId: 'voice' },
      ],
    });
    expect(migrated.items.map((i: any) => i.trackId ?? i.snapshot.runId)).toEqual(['organism-take-s1', 'voice']);
  });
});
