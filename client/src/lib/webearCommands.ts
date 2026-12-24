/**
 * WebEar "hands" — the browser end of the MCP command channel.
 * Spec: docs/superpowers/specs/2026-08-10-csbl-beat-language.md §14.
 *
 * An MCP client can ask this tab to DO a small, closed set of things. There is
 * deliberately no eval: a tool that ran arbitrary JS here would be code
 * execution for anyone holding a key. CSBL is the control language instead — a
 * grammar that already fails loudly — plus one read-only state probe.
 *
 * Pure: takes the window as an argument so it tests without a browser.
 */

export const MAX_CSBL_SOURCE = 2000
export const MAX_RESULT_BYTES = 64 * 1024

export const COMMAND_KINDS = ['csbl.play', 'csbl.clear', 'state.read'] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

export type CommandResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string }

const fail = (error: string): CommandResult => ({ ok: false, error })

/** Call a debug hook that may be missing or throw; never let it break the command. */
function probe(fn: unknown): unknown {
  if (typeof fn !== 'function') return null
  try { return (fn as () => unknown)() } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** UTF-8 byte length (works in both browser and Node/jsdom). */
function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).byteLength
  return unescape(encodeURIComponent(str)).length
}

/** JSON-safe and bounded — debug objects can be circular or enormous. */
function bounded(data: unknown): CommandResult {
  let text: string
  try { text = JSON.stringify(data) ?? 'null' } catch {
    return fail('Result is not serializable')
  }
  const bytes = utf8ByteLength(text)
  if (bytes > MAX_RESULT_BYTES) {
    return fail(`Result is ${bytes} bytes; the limit is ${MAX_RESULT_BYTES}`)
  }
  return { ok: true, data: JSON.parse(text) }
}

export function runWebearCommand(kind: unknown, payload: unknown, win: any): CommandResult {
  // `includes` on a fixed array — not an object lookup — so '__proto__' and
  // 'constructor' can never resolve to something that exists.
  if (typeof kind !== 'string' || !(COMMAND_KINDS as readonly string[]).includes(kind)) {
    return fail(`Unknown command kind. Allowed: ${COMMAND_KINDS.join(', ')}`)
  }

  switch (kind as CommandKind) {
    case 'csbl.play': {
      const source = (payload as { source?: unknown } | null | undefined)?.source
      if (typeof source !== 'string' || source.trim() === '') return fail('source must be a non-empty string')
      if (source.length > MAX_CSBL_SOURCE) return fail(`source is ${source.length} chars; the limit is ${MAX_CSBL_SOURCE}`)
      if (typeof win?.__csbl !== 'function') return fail('Organism is not running (window.__csbl missing). Start it first.')
      try { return bounded(win.__csbl(source)) } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
    case 'csbl.clear': {
      if (typeof win?.__csbl?.clear !== 'function') return fail('Organism is not running (window.__csbl missing). Start it first.')
      try { return bounded(win.__csbl.clear()) } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
    }
    case 'state.read':
      return bounded({
        audioHealth: probe(win?.__audioHealth),
        orgDebug: probe(win?.__orgDebug),
        webear: win?.__webearStatus ?? null,
        href: typeof win?.location?.pathname === 'string' ? win.location.pathname : null,
      })
  }
}
