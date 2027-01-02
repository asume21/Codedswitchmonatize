// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SectionPlanner } from '../SectionPlanner'

const announce = (section: string) =>
  window.dispatchEvent(new CustomEvent('organism:section-change', { detail: { section, subGenre: 'drill', physics: null, bpm: 140 } }))

afterEach(() => vi.restoreAllMocks())

describe('SectionPlanner', () => {
  it('has each section ready when it begins, without asking a server or writing in the console', () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const said = (['log', 'info', 'debug', 'warn'] as const).map((m) => vi.spyOn(console, m))
    const band = { setNextSectionDirective: vi.fn() }
    const planner = new SectionPlanner(band as never)
    for (const section of ['intro', 'verse', 'build', 'drop']) { announce(section); announce(section) }
    expect(band.setNextSectionDirective.mock.calls.map(([d]) => [d.section, d.subGenre, d.drums.arrangement]))
      .toEqual([['verse', 'drill', 0.75], ['build', 'drill', 0.88], ['drop', 'drill', 1]])
    planner.dispose()
    announce('breakdown')
    expect(band.setNextSectionDirective).toHaveBeenCalledTimes(3)
    expect(fetch).not.toHaveBeenCalled()
    said.forEach((s) => expect(s).not.toHaveBeenCalled())
  })
})

/** The band plays by rules, and we say so: calling it AI anywhere makes that look like a lie. */
it('nothing a user can read calls the band AI', () => {
  const src = join(process.cwd(), 'client/src')
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/__tests__|multitrack-player/.test(f))
  const claim = /Organism AI|AI[- ](Organism|band|beat engine|collaborator)|Live AI\b|the AI generates drums|\[AI ?Director\]|AI mastering —/i
  const found = files.flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n')
    .flatMap((line, i) => (claim.test(line) && !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) ? [`${f}:${i + 1} ${line.trim()}`] : [])))
  expect(found).toEqual([])
}, 20_000)
