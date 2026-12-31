// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindClientStateToUser, clearStateOnSignOut, onOwnerChangedElsewhere } from '../clientStateOwner';
import { ACCOUNT_LOCAL_KEYS, ACCOUNT_SESSION_KEYS, PROJECT_INBOX_KEY, STUDIO_STORE_KEY } from '../accountStorage';
import { useProjectInbox, sendToProject } from '../projectInbox';
import { useStudioStore } from '@/stores/useStudioStore';

const plain = ACCOUNT_LOCAL_KEYS.filter((k) => k !== PROJECT_INBOX_KEY && k !== STUDIO_STORE_KEY);
const beat = (id: string) => useStudioStore.getState().pushOrganismSnapshot({ id } as any);
const take = (trackId: string) => sendToProject({ kind: 'audio', trackId, name: trackId, audioUrl: '/x.wav', source: 'test' });
const everything = () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });

function workAs(user: string) {
  bindClientStateToUser(user);
  for (const key of plain) localStorage.setItem(key, `${user}-secret`);
  localStorage.setItem('audio_export_mixer', `${user}-secret`);
  for (const key of ACCOUNT_SESSION_KEYS) sessionStorage.setItem(key, `${user}-secret`);
  beat(`${user}-secret`);
  take(`${user}-secret`);
  useStudioStore.getState().setCurrentLyrics(`${user}-secret`);
  useStudioStore.getState().setCloudProject({ id: 'p', name: `${user}-secret` });
}

describe("one person's work in a shared browser", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useProjectInbox.setState({ items: [] });
    useStudioStore.getState().resetUserContent();
    localStorage.setItem('midi-custom-mappings', 'device');
  });
  let stopListening = () => {};
  beforeEach(() => { stopListening = onOwnerChangedElsewhere(() => {}); });
  afterEach(() => stopListening());

  it('is gone when someone else signs in, straight over or after an expired login', () => {
    for (const between of [false, true]) {
      workAs('ann');
      if (between) bindClientStateToUser(null);
      bindClientStateToUser('bob');
      expect(everything()).not.toContain('ann-secret');
      expect(JSON.stringify(useStudioStore.getState())).not.toContain('ann-secret');
      expect(useProjectInbox.getState().items).toHaveLength(0);
    }
    expect(localStorage.getItem('midi-custom-mappings')).toBe('device');
  });

  it('is gone after Sign out, even what was saved after the press', () => {
    workAs('ann');
    clearStateOnSignOut();
    localStorage.setItem('astutelyChatbot', 'ann-secret');
    bindClientStateToUser(null);
    expect(everything()).not.toContain('ann-secret');
  });

  it('is out of sight after an expired login, and all back when they return', () => {
    workAs('ann');
    bindClientStateToUser(null);
    for (const key of plain) expect(localStorage.getItem(key)).toBeNull();
    expect(useStudioStore.getState().organismSnapshots).toHaveLength(0);
    expect(useProjectInbox.getState().items).toHaveLength(0);

    beat('guest-beat');
    take('guest-take');
    bindClientStateToUser('ann');
    for (const key of plain) expect(localStorage.getItem(key)).toBe('ann-secret');
    for (const key of ACCOUNT_SESSION_KEYS) expect(sessionStorage.getItem(key)).toBe('ann-secret');
    expect(localStorage.getItem('audio_export_mixer')).toBe('ann-secret');
    expect(useStudioStore.getState().organismSnapshots.map((s) => s.id)).toEqual(['guest-beat', 'ann-secret']);
    expect(useProjectInbox.getState().items.map((i: any) => i.trackId)).toEqual(['ann-secret', 'guest-take']);
    expect(useStudioStore.getState().cloudProject?.name).toBe('ann-secret');
  });

  it('in a second tab goes when the first tab changes accounts, without touching the new one', () => {
    for (const viaEvent of [true, false]) {
      workAs('ann'); // this tab
      // The other tab: Ann signs out, Bob signs in and queues a take.
      const bobs = JSON.stringify({ state: { items: [{ inboxId: 'b', kind: 'audio', trackId: 'bob-take' }] }, version: 2 });
      localStorage.clear();
      localStorage.setItem('codedswitch-client-state-sorted', '1');
      localStorage.setItem(PROJECT_INBOX_KEY, bobs);
      localStorage.setItem('codedswitch-client-state-owner', 'bob');
      if (viaEvent) window.dispatchEvent(new StorageEvent('storage', { key: 'codedswitch-client-state-owner', newValue: 'bob' }));
      else bindClientStateToUser('bob');
      take('next');
      expect(everything()).not.toContain('ann-secret');
      expect(JSON.stringify(useStudioStore.getState())).not.toContain('ann-secret');
      expect(useProjectInbox.getState().items.map((i: any) => i.trackId)).toEqual(['bob-take', 'next']);
    }
  });

  it('goes from a tab that was still loading when the account changed', async () => {
    workAs('ann');
    vi.resetModules(); // a new tab: its stores fill from Ann's storage before sign-in is known
    const [owner, inbox] = await Promise.all([import('../clientStateOwner'), import('../projectInbox')]);
    expect(JSON.stringify(inbox.useProjectInbox.getState().items)).toContain('ann-secret');
    localStorage.clear();
    localStorage.setItem('codedswitch-client-state-sorted', '1');
    localStorage.setItem('codedswitch-client-state-owner', 'bob');
    owner.bindClientStateToUser('bob');
    expect(JSON.stringify(inbox.useProjectInbox.getState().items)).not.toContain('ann-secret');
    expect(everything()).not.toContain('ann-secret');
  });

  it("never hands leftovers from the old version to a guest's new account", () => {
    localStorage.setItem('codedswitch-client-state-owner', '__codedswitch_guest__');
    localStorage.setItem('astutelyChatbot', 'someone-secret');
    bindClientStateToUser('bob');
    expect(everything()).not.toContain('someone-secret');
  });
});

/**
 * The gap this closes came from features inventing keys nobody had sorted. A new
 * one has to be put in accountStorage.ts, or here if it belongs to the device.
 */
const DEVICE_OR_HANDLED = new Set([
  'authToken', 'authUserId', // the login itself
  'codedswitch-client-state-owner', 'codedswitch-client-state-sorted',
  'codedswitch-performance', 'cs_desktop_bridge_active', 'midi-custom-mappings', 'midi-keyboard-settings', // this device
  'globalTransportPosition', // panels
  'studio:metronome:level', // how loud the click is on this device
  'studio:activeView', 'studio:bounce:settings:v1', 'studio:floatingTransport:collapsed', 'studio:floatingTransport:pos',
  'studio:onboarding:v1:completed', 'organism-debug', 'perf-debug', 'chunk-reload-ts',
  'studio:microphone', // an id only this browser knows
  'studio:leaky-mics', // names of headsets plugged into this device
]);
const PER_ACCOUNT_BY_NAME = /^(keys\.|backupKeys\.|backupsKey|autosaveKey|key$|k$|scopedKey|sceneStorageKey)/;

it('every browser key in the code belongs to an account or to the device', () => {
  const root = join(process.cwd(), 'client/src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'));
  const unsorted: string[] = [];
  for (const file of files) {
    const code = readFileSync(join(root, file), 'utf8');
    for (const [, arg] of code.matchAll(/(?:local|session)Storage\??\.(?:set|get)Item\(\s*([^,)]+)/g)) {
      const text = arg.trim();
      const literal = /^['"`]/.test(text) ? text.slice(1, -1) : code.match(new RegExp(`const ${text}\\b[^=]*=\\s*['"\`]([^'"\`]+)`))?.[1];
      const key = literal ?? text;
      if (PER_ACCOUNT_BY_NAME.test(text) || key.startsWith('audio_export_')) continue;
      if (![...ACCOUNT_LOCAL_KEYS, ...ACCOUNT_SESSION_KEYS].includes(key) && !DEVICE_OR_HANDLED.has(key)) unsorted.push(`${file}: ${key}`);
    }
  }
  expect(unsorted).toEqual([]);
}, 30_000); // reads every client file; slow on a busy disk
