/**
 * Design tokens for Organism Live. The layout comes from
 * `new design for organism/design_handoff_organism_live/README.md`; the COLOURS
 * are the studio's own dark navy + cyan (styles/astutely-theme.css), so MAKE
 * matches the rest of the site. Literal values because the canvas in
 * LiveVisualizer cannot read CSS variables.
 */

export const LIVE_TOKENS = {
  ground: '#020617',
  ink: '#d7f9ff',
  accent: '#06b6d4',
  /** Accent for small text on `ground`. */
  accentDeep: '#22d3ee',
  /** Armed / recording: red, as in the vocal booth. */
  record: '#ef4444',
  muted: '#94a3b8',
  track: '#0e2a3a',
  hover: '#0b2230',
  beatLine: '#0d2433',
  barLine: '#1b4557',
  /** Text on an `accent`, `ink` or `record` fill. */
  onFill: '#020617',
  fontFamily: 'Archivo, sans-serif',
  border: '1px solid #1b4557',
} as const
