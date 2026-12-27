/**
 * PCM Audio Analyzer
 *
 * WebEar's measurements, over the whole recording.
 */

import type { ChannelFacts } from './audioDecode'
import { deviations, findKicks, fitGrid, spread } from './rhythm'
import { hann, measureKey, measureOnsets, measureTempo, pacer, pickHits, spectrum } from './songMeasure'

export interface BandEnergy {
  sub:     number  // 20–80 Hz
  bass:    number  // 80–250 Hz
  lowMid:  number  // 250–2000 Hz
  highMid: number  // 2000–6000 Hz
  high:    number  // 6000–20000 Hz
}

export interface AudioAnalysisReport {
  durationSeconds:       number
  sampleRate:            number
  sampleCount:           number

  // Loudness
  rmsLinear:             number
  rmsDb:                 number
  peakLinear:            number
  peakDb:                number
  clippedSampleCount:    number
  clippingPercent:       number
  /** From the original channels; null when only mono samples were given. */
  loudnessLufs:          number | null
  loudnessRangeLu:       number | null
  truePeakDb:            number | null
  stereoWidth:           number | null
  phaseCorrelation:      number | null

  // Tonality
  spectralCentroidHz:    number   // < 1.5kHz = muddy, 3–5kHz = balanced, > 6kHz = harsh
  dcOffset:              number   // should be ~0; > 0.01 = likely a bug

  // Dynamics
  dynamicRangeDb:        number
  crestFactor:           number   // peakLinear / rmsLinear

  // Frequency bands (energy fractions, sum ≈ 1.0)
  bandEnergy:            BandEnergy

  // Rhythm
  estimatedBpm:          number | null
  estimatedKey:          string | null
  onsetCount:            number
  /** How far hits stray from the beat's sixteenths (from an even spacing when there is no beat). */
  onsetTimingStdDevMs:   number
  /** Where the kicks are, in ms, for the groove score. */
  kickTimesMs:           number[]

  // Quick diagnostics
  isSilent:              boolean
  hasClipping:           boolean
  hasDcOffset:           boolean

  // Human-readable summary
  summary:               string
}

// ── BPM estimation via onset autocorrelation ──────────────────────────────────

function estimateBpm(onsetTimesMs: number[]): number | null {
  if (onsetTimesMs.length < 4) return null

  const iois: number[] = []
  for (let i = 1; i < onsetTimesMs.length; i++) {
    const gap = onsetTimesMs[i] - onsetTimesMs[i - 1]
    if (gap >= 200 && gap <= 2000) iois.push(gap)  // 30–300 BPM range
  }

  if (iois.length < 3) return null

  // Convert IOIs to BPM candidates and bin-count with 8% tolerance
  const bpmCandidates: number[] = []
  for (const ioi of iois) {
    bpmCandidates.push(60000 / ioi)
    bpmCandidates.push(60000 / (ioi * 2))
    bpmCandidates.push(60000 / (ioi / 2))
  }

  const bins = new Map<number, number>()
  for (const bpm of bpmCandidates) {
    if (bpm < 40 || bpm > 240) continue
    const rounded = Math.round(bpm)
    let found = false
    for (const [key] of bins) {
      if (Math.abs(key - rounded) <= key * 0.08) {
        bins.set(key, (bins.get(key) ?? 0) + 1)
        found = true
        break
      }
    }
    if (!found) bins.set(rounded, 1)
  }

  let bestBpm = 0
  let bestCount = 0
  for (const [bpm, count] of bins) {
    if (count > bestCount) { bestCount = count; bestBpm = bpm }
  }

  return bestBpm > 0 ? bestBpm : null
}

// Digital silence is minus infinity, which JSON cannot carry.
const SILENCE_DB = -120

// ── Main analysis entry point ─────────────────────────────────────────────────

export async function analyzePcm(samples: Float32Array, sampleRate: number, facts?: ChannelFacts): Promise<AudioAnalysisReport> {
  const N = samples.length
  if (!N) throw new Error('There is no sound to analyze')
  const durationSeconds = N / sampleRate

  // ── Loudness ───────────────────────────────────────────────────────────────
  let sumSq = 0
  let peak = 0
  let dcSum = 0
  let clipped = 0
  let flat = 0

  for (let i = 0; i < N; i++) {
    const s = samples[i]
    sumSq += s * s
    dcSum += s
    const abs = Math.abs(s)
    if (abs > peak) peak = abs
    // One full-scale sample is a peak; three in a row is a flattened wave.
    if (abs >= 0.99) { flat++; clipped += flat === 3 ? 3 : flat > 3 ? 1 : 0 } else flat = 0
  }
  if (facts) {
    peak = facts.peak
    clipped = facts.clippedSamples
  }

  const rmsLinear = Math.sqrt(sumSq / N)
  const rmsDb     = rmsLinear > 0 ? Math.max(SILENCE_DB, 20 * Math.log10(rmsLinear)) : SILENCE_DB
  const peakDb    = peak       > 0 ? Math.max(SILENCE_DB, 20 * Math.log10(peak)) : SILENCE_DB
  const dcOffset  = dcSum / N
  const clippingPercent = (clipped / (N * (facts?.channels ?? 1))) * 100
  const dynamicRangeDb = peakDb - rmsDb
  const crestFactor = rmsLinear > 0 ? peak / rmsLinear : 0

  // ── Hits ───────────────────────────────────────────────────────────────────
  const onsets = await measureOnsets(samples, sampleRate)
  const hits = pickHits(onsets)
  const onsetTimesMs = hits.map((h) => h.ms)

  const iois = onsetTimesMs.slice(1).map((t, i) => t - onsetTimesMs[i])
  // The gaps between hits are the fallback for a clip too short to measure.
  const kicksMs = findKicks(samples, sampleRate, onsetTimesMs)
  const estimatedBpmValue = measureTempo(onsets, kicksMs) ?? estimateBpm(onsetTimesMs)
  const estimatedKey = await measureKey(samples, sampleRate)
  // A busy rhythm has uneven gaps and can still be dead on the beat.
  const onsetTimingStdDevMs = estimatedBpmValue && onsetTimesMs.length > 3
    ? spread(deviations(onsetTimesMs, fitGrid(onsetTimesMs, estimatedBpmValue, 0.004)))
    : spread(iois)

  // ── Spectral centroid + band energy ────────────────────────────────────────
  const SPECTRUM_SIZE = 4096
  const window = hann(SPECTRUM_SIZE)
  const breathe = pacer()
  const lastStart = N - SPECTRUM_SIZE
  const looks = Math.max(1, Math.min(600, Math.floor(N / SPECTRUM_SIZE)))
  let centroidSum = 0
  const bandSums = { sub: 0, bass: 0, lowMid: 0, highMid: 0, high: 0 }
  let totalMag = 0

  for (let look = 0; look < looks && lastStart >= 0; look++) {
    await breathe()
    const at    = looks === 1 ? 0 : Math.floor((look / (looks - 1)) * lastStart)
    const mag   = spectrum(samples, at, SPECTRUM_SIZE, window)
    const binHz = sampleRate / SPECTRUM_SIZE

    for (let k = Math.ceil(20 / binHz); k < mag.length; k++) {
      const freq = k * binHz
      const m    = mag[k]
      centroidSum += freq * m
      totalMag    += m

      if      (freq <   80) bandSums.sub     += m
      else if (freq <  250) bandSums.bass    += m
      else if (freq < 2000) bandSums.lowMid  += m
      else if (freq < 6000) bandSums.highMid += m
      else                  bandSums.high    += m
    }
  }

  const spectralCentroidHz = totalMag > 0 ? centroidSum / totalMag : 0
  const bandTotal = Object.values(bandSums).reduce((a, b) => a + b, 0) || 1
  const bandEnergy: BandEnergy = {
    sub:     bandSums.sub     / bandTotal,
    bass:    bandSums.bass    / bandTotal,
    lowMid:  bandSums.lowMid  / bandTotal,
    highMid: bandSums.highMid / bandTotal,
    high:    bandSums.high    / bandTotal,
  }

  // ── Diagnostics ───────────────────────────────────────────────────────────
  const isSilent   = rmsLinear < 0.001
  const hasClipping = clippingPercent > 0.01
  const hasDcOffset = Math.abs(dcOffset) > 0.01

  // ── Human-readable summary ────────────────────────────────────────────────
  const parts: string[] = []

  if (isSilent) {
    parts.push('Audio is silent — nothing was captured or the app was not producing audio.')
  } else {
    parts.push(`Loudness: ${rmsDb.toFixed(1)} dBFS RMS, peak ${peakDb.toFixed(1)} dBFS.`)
    if (facts?.loudnessLufs != null) parts.push(`Streaming loudness: ${facts.loudnessLufs.toFixed(1)} LUFS (services play at about -14).`)
    if (facts?.channels === 1) parts.push('It is in mono.')
    else if (facts && facts.phaseCorrelation < 0) parts.push('⚠ Left and right cancel: parts vanish on a phone or a mono speaker.')
    else if (facts) parts.push(`Stereo width: ${facts.stereoWidth < 0.05 ? 'narrow' : facts.stereoWidth < 0.3 ? 'normal' : 'wide'}.`)

    if (hasClipping) parts.push(`⚠ Clipping detected on ${clippingPercent.toFixed(2)}% of samples — gain staging issue.`)
    if (hasDcOffset) parts.push(`⚠ DC offset ${dcOffset.toFixed(4)} — possible filter or gain bug.`)

    if      (spectralCentroidHz < 800)  parts.push('Tone: very dark / sub-heavy (centroid below 800 Hz).')
    else if (spectralCentroidHz < 2000) parts.push(`Tone: warm / bass-heavy (centroid ${spectralCentroidHz.toFixed(0)} Hz).`)
    else if (spectralCentroidHz < 4000) parts.push(`Tone: balanced (centroid ${spectralCentroidHz.toFixed(0)} Hz).`)
    else                                parts.push(`Tone: bright / harsh (centroid ${spectralCentroidHz.toFixed(0)} Hz).`)

    parts.push(`Band mix — sub: ${(bandEnergy.sub*100).toFixed(0)}% | bass: ${(bandEnergy.bass*100).toFixed(0)}% | mid: ${(bandEnergy.lowMid*100).toFixed(0)}% | hi-mid: ${(bandEnergy.highMid*100).toFixed(0)}% | high: ${(bandEnergy.high*100).toFixed(0)}%.`)

    if (estimatedKey) parts.push(`Key: probably ${estimatedKey}.`)

    if (estimatedBpmValue) {
      parts.push(`Rhythm: estimated ${Math.round(estimatedBpmValue)} BPM, ${onsetTimesMs.length} onsets detected.`)
      if      (onsetTimingStdDevMs < 10) parts.push('Timing: tight to the beat.')
      else if (onsetTimingStdDevMs < 20) parts.push(`Timing: relaxed (hits stray ${onsetTimingStdDevMs.toFixed(0)} ms).`)
      else                               parts.push(`Timing: swung, triplets or loose (hits stray ${onsetTimingStdDevMs.toFixed(0)} ms from straight sixteenths).`)
    } else {
      parts.push('Rhythm: no clear beat detected (ambient / textural audio).')
    }
  }

  return {
    durationSeconds,
    sampleRate,
    sampleCount: N,
    rmsLinear,
    rmsDb,
    peakLinear: peak,
    peakDb,
    clippedSampleCount: clipped,
    clippingPercent,
    loudnessLufs: facts?.loudnessLufs ?? null,
    loudnessRangeLu: facts?.loudnessRangeLu ?? null,
    truePeakDb: facts?.truePeakDb ?? null,
    stereoWidth: facts?.stereoWidth ?? null,
    phaseCorrelation: facts?.phaseCorrelation ?? null,
    spectralCentroidHz,
    dcOffset,
    dynamicRangeDb,
    crestFactor,
    bandEnergy,
    estimatedBpm: estimatedBpmValue === null ? null : Math.round(estimatedBpmValue * 10) / 10,
    estimatedKey,
    onsetCount: onsetTimesMs.length,
    onsetTimingStdDevMs,
    kickTimesMs: kicksMs.map((ms) => Math.round(ms * 10) / 10),
    isSilent,
    hasClipping,
    hasDcOffset,
    summary: parts.join(' '),
  }
}
