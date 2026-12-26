import { describe, expect, it } from 'vitest';
import { songToPlay, wantsBeat, wantsToOpen } from '../astutelyIntent';

describe('what a chat message asks Astutely to do', () => {
  it.each([
    'make me a trap beat', 'Can you make a beat with violin?', 'dark drill beat 140 bpm', 'give me some 808s',
    'I want you to create a lofi loop', 'yo cook up something with piano and drums', 'play a boom bap beat',
  ])('starts a beat: %s', (t) => expect(wantsBeat(t)).toBe(true));

  it.each([
    'how do I EQ my bass?', 'why is my 808 muddy', 'what key is this beat in', 'my bass is too loud',
    'what makes a good drum pattern', 'explain piano voicings', 'the beat sounds great', 'write me lyrics for this beat',
    'can you explain how to make a beat',
  ])('only talks: %s', (t) => expect(wantsBeat(t)).toBe(false));

  it('knows a song request from other uses of play', () => {
    expect(songToPlay('play Night Drive')).toBe('Night Drive');
    expect(songToPlay('can you play Night Drive?')).toBe('Night Drive');
    expect(songToPlay('how do I display the notes')).toBeNull();
    expect(songToPlay('play it')).toBeNull();
  });

  it('opens a tool only when asked to', () => {
    expect(wantsToOpen('open the mixer')).toBe(true);
    expect(wantsToOpen('please show me the piano roll')).toBe(true);
    expect(wantsToOpen('my open hats clash with the beat')).toBe(false);
    expect(wantsToOpen('open hats too loud in the mix')).toBe(false);
  });
});
