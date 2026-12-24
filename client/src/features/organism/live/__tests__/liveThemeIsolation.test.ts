import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

// The dark theme forces button/input colors with !important, which beats inline
// styles. On Organism Live that washed out Wake and every on/off state.
describe('Organism Live theme isolation', () => {
  it('keeps every global !important button and input rule off the live surface', () => {
    const css = read('client/src/styles/astutely-theme.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const leaks: string[] = []
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!body.includes('!important')) continue
      for (const selector of selectors.split(',').map((s) => s.trim())) {
        if (/^(button|input|select|textarea)\b/.test(selector) && !selector.includes(':not(:where(.organism-live *))')) {
          leaks.push(selector)
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('marks the surface root with the excluded class', () => {
    expect(read('client/src/features/organism/live/OrganismLive.tsx')).toContain('className="organism-live"')
  })
})
