import { describe, expect, it } from 'vitest'
import { RIFF_FORM_BARS, developRiff } from '../riffForm'
import type { ScheduledNote } from '../../types'

const note = (time: string, pitch: string): ScheduledNote => ({ time, pitch, duration: '8n', velocity: 0.7 })
const riff = [note('0:0:2', 'F5'), note('0:2:3', 'F6'), note('1:0:2', 'F5'), note('1:3:2', 'C6'), note('1:3:2', 'C7')]
const up = (p: string) => `${p}+`
const pass = (notes: ScheduledNote[], i: number) => notes
  .filter((n) => Math.floor(Number(n.time.split(':')[0]) / 2) === i)
  .map((n) => { const [b, ...r] = n.time.split(':'); return `${[Number(b) % 2, ...r].join(':')} ${n.pitch}` })
const plain = riff.map((n) => `${n.time} ${n.pitch}`)

describe('a held riff changes where the loop brief says', () => {
  const played = developRiff(riff, up)

  it('is still the same tune on every other pass', () => {
    for (const i of [0, 2, 4, 6]) expect(pass(played, i)).toEqual(plain)
  })

  it('never plays the bare riff twice in a row, across the loop point too', () => {
    for (let i = 0; i < RIFF_FORM_BARS / 2; i++) {
      expect(pass(played, i)).not.toEqual(pass(played, (i + 1) % (RIFF_FORM_BARS / 2)))
    }
  })

  it('ends differently at bar 4, octave layer included', () => {
    expect(pass(played, 1)).toEqual([...plain.slice(0, 3), '1:3:2 C6+', '1:3:2 C7+'])
  })

  it('drops the answer at bar 8 and climbs at bar 16', () => {
    expect(pass(played, 3)).toEqual(plain.slice(0, 2))
    expect(pass(played, 7)).toEqual([...plain.slice(0, 2), '1:0:2 F5+', '1:3:2 C6+', '1:3:2 C7+'])
  })

  it('changes as often as the Mutation slider asks', () => {
    const changed = (loops: number) => {
      const notes = developRiff(riff, up, loops)
      return [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => pass(notes, i).join() !== plain.join()).map((i) => (i + 1) * 2)
    }
    expect(changed(0)).toEqual([])
    expect(changed(16)).toEqual([16])
    expect(changed(6)).toEqual([8, 16])
    expect(changed(4)).toEqual([4, 8, 12, 16])
    expect(changed(1)).toEqual([4, 6, 8, 12, 14, 16])
  })

  it('never drops a riff that is all answer', () => {
    expect(pass(developRiff([note('1:0:0', 'A4')], up), 3)).toHaveLength(1)
  })
})
