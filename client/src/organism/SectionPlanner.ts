/**
 * Gets the next section of the song ready while this one plays: how full the
 * drums are, how loud each part is, how the chords are played. A table of rules
 * (shared/sectionRules.ts) worked out here in the browser; no AI, no request.
 *
 * The song plan, when there is one, already says all of this, so it wins.
 */
import { rulesForSection, type SectionDirective } from '@shared/sectionRules'
import type { GeneratorOrchestrator } from './generators/GeneratorOrchestrator'
import { getConductor } from './conductor/Conductor'

// The band's default song form (ProducerArrangement).
const SECTION_ORDER = ['intro', 'verse', 'build', 'drop', 'breakdown', 'drop2']

interface SectionChange { section: string; subGenre?: string; physics?: { energy?: number } | null }

export class SectionPlanner {
  private ready: SectionDirective | null = null
  private readonly onChange = (e: Event) => this.plan((e as CustomEvent<SectionChange>).detail)

  constructor(private readonly orchestrator: GeneratorOrchestrator) {
    window.addEventListener('organism:section-change', this.onChange)
  }

  dispose(): void {
    window.removeEventListener('organism:section-change', this.onChange)
  }

  /** A section can be announced twice: the second time only works the next one out again. */
  private plan({ section, subGenre = 'trap', physics }: SectionChange): void {
    if (getConductor().getActivePlan() !== null) return
    if (this.ready?.section === section) {
      this.orchestrator.setNextSectionDirective(this.ready)
      this.ready = null
    }
    const at = SECTION_ORDER.indexOf(section)
    if (at === -1) return
    const next = SECTION_ORDER[(at + 1) % SECTION_ORDER.length]
    this.ready = rulesForSection({ currentSection: next, subGenre, energy: physics?.energy ?? 0.7 })
  }
}
