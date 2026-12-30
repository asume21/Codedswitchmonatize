import { RmsAnalyzer } from './algorithms/RmsAnalyzer'
import { PitchDetector } from './algorithms/PitchDetector'
import { OnsetDetector } from './algorithms/OnsetDetector'
import { SpectralAnalyzer } from './algorithms/SpectralAnalyzer'
import {
  AnalysisConfig,
  AnalysisFrame,
  AnalysisFrameCallback,
  DEFAULT_ANALYSIS_CONFIG,
} from './types'
import { getAudioContext, resumeAudioContext } from '../../lib/audioContext'
import { onMicChosen } from '../../lib/micChoice'
import { hearsTheBeat, openLiveMic, tapBeat } from '../../lib/micLeak'
import { BeatInMic } from './beatInMic'

type MessagePayload = {
  type: 'frame'
  frameIndex: number
  buffer: Float32Array
}

/** Someone already rapping when Listen goes on is not the room: they must still be heard. */
const MAX_VOICE_THRESHOLD = 0.08

export class AudioAnalysisEngine {
  private config: AnalysisConfig
  private audioContext: AudioContext | null = null
  private workletNode: AudioWorkletNode | null = null
  private analyserNode: AnalyserNode | null = null
  private sourceNode: MediaStreamAudioSourceNode | null = null
  private silentSink: GainNode | null = null
  private stream: MediaStream | null = null

  // Not readonly: these are rebuilt by syncSampleRate() once the real device
  // rate is known. Every one of them turns samples into Hz, so a wrong rate is
  // a wrong note, not a rounding error.
  // The `!` is because buildAnalyzers() assigns all four and TypeScript cannot
  // see through the helper call. The constructor does invoke it.
  private rmsAnalyzer!: RmsAnalyzer
  private pitchDetector!: PitchDetector
  private onsetDetector!: OnsetDetector
  private spectralAnalyzer!: SpectralAnalyzer

  private readonly callbacks: Set<AnalysisFrameCallback> = new Set()
  private readonly reopened = new Set<() => void>()

  private running = false
  /** The start() in progress. stop() clears it, which tells it to close the mic it was opening. */
  private opening: Promise<void> | null = null
  private turn = 0
  private stopFollowingChoice: () => void = () => {}
  private frameIndex = 0
  private lastFrame: AnalysisFrame | null = null
  private beatTap: ReturnType<typeof tapBeat> | null = null
  private readonly beatInMic = new BeatInMic()

  // Adaptive voice-activity threshold. On start() we measure the ambient noise
  // floor (which includes beat bleed through speakers) for ~1.4 seconds, then
  // set the threshold to 3.5× that floor. Rapping is always much louder than
  // beat bleed, so this keeps voiceActive false when the beat plays but you're
  // not rapping, and true when you are.
  private readonly CALIBRATION_FRAMES = 60   // ~1.3s at 1024 samples a frame
  private calibrationFrames = 0
  private calibrationPeakRms = 0
  private adaptiveVoiceThreshold: number

  /**
   * Returns the live MediaStream if the mic is open, else null. Callers
   * (e.g. the Organism's MediaRecorder) can reuse this instead of calling
   * getUserMedia a second time, which would open a competing mic stream.
   */
  getStream(): MediaStream | null {
    return this.stream
  }
  private readonly frequencyData: Float32Array<ArrayBuffer>

  private readonly linearSpectrumData: Float32Array<ArrayBuffer>

  constructor(config: Partial<AnalysisConfig> = {}) {
    this.config = {
      ...DEFAULT_ANALYSIS_CONFIG,
      ...config,
    }
    this.adaptiveVoiceThreshold = this.config.voiceActivityThreshold

    this.buildAnalyzers()

    this.frequencyData = new Float32Array(new ArrayBuffer(this.config.frameSize / 2 * Float32Array.BYTES_PER_ELEMENT))
    this.linearSpectrumData = new Float32Array(new ArrayBuffer(this.config.frameSize / 2 * Float32Array.BYTES_PER_ELEMENT))
  }

  /** Every analyzer converts samples to Hz, so all four share one rate. */
  private buildAnalyzers(): void {
    const sr = this.config.sampleRate
    this.rmsAnalyzer = new RmsAnalyzer(
      sr, this.config.frameSize, this.config.smoothingAttackMs, this.config.smoothingReleaseMs,
    )
    this.pitchDetector = new PitchDetector(
      sr, this.config.frameSize, this.config.pitchMinHz, this.config.pitchMaxHz,
    )
    this.onsetDetector = new OnsetDetector(sr, this.config.frameSize, this.config.onsetThreshold)
    this.spectralAnalyzer = new SpectralAnalyzer(sr, this.config.frameSize)
  }

  getSampleRate(): number {
    return this.config.sampleRate
  }

  /**
   * Adopt the rate the audio actually arrives at.
   *
   * The analyzers are built in the constructor, before any AudioContext exists,
   * from DEFAULT_ANALYSIS_CONFIG's assumed 44100. But createMediaStreamSource
   * resamples the mic INTO the shared context's rate, which is the device rate —
   * 48000 on this hardware (measured 2026-07-16). So the analyzers were reading
   * 48 kHz audio while doing 44.1 kHz arithmetic: every detected pitch came out
   * flat by the rate ratio, about 1.5 semitones. Enough to name the wrong note.
   */
  syncSampleRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return
    if (rate === this.config.sampleRate) return
    this.config = { ...this.config, sampleRate: rate }
    this.buildAnalyzers()
  }

  /** Resolves once the mic is live, or once stop() called it off: check isRunning(). */
  start(): Promise<void> {
    if (this.running) return Promise.resolve()
    if (this.opening) return this.opening
    const turn = ++this.turn
    const opening = this.open(() => turn !== this.turn).finally(() => {
      if (this.opening === opening) this.opening = null
    })
    this.opening = opening
    return opening
  }

  private async open(calledOff: () => boolean): Promise<void> {
    // NO forced sampleRate. This is the same rule audioContext.ts already applies
    // to the OUTPUT, measured 2026-07-16: pinning 44100 when the hardware runs at
    // 48000 makes Chrome resample every quantum forever, on exactly the audio
    // thread whose missed deadlines ARE the crackle. Asking for it on the INPUT is
    // worse, because on Windows input and output share one WASAPI device session —
    // a mismatched input forces the whole device to renegotiate, which is what
    // OrganismProvider's own comment calls "Windows suspends it due to audio
    // session contention". That is why the ENTIRE mix distorted when the mic came
    // on, not just the vocal. Let the browser hand us the device's own rate.
    //
    // And open it RAW, for the same device-session reason (2026-10-10, SM58 into
    // an interface): voice-call processing here made the live mic and the whole
    // mix distort when React to Voice turned on. Chrome's auto-gain on Windows
    // moves the SYSTEM mic level — the interface's input gain — so the direct
    // monitor clipped, and it drifts the level the adaptive VAD threshold
    // calibrated against. Echo cancellation puts the device in call processing.
    // Beat bleed, the only reason to want this on an analysis path, is handled
    // by that adaptive threshold. See AudioAnalysisEngine.micProcessing.test.ts.
    // An input that carries the beat itself (a USB mixer) is told apart by BeatInMic.
    const stream = await openLiveMic({ channelCount: 1 })
    const close = () => stream.getTracks().forEach((track) => track.stop())
    if (calledOff()) return close()

    let context: AudioContext
    try {
      await resumeAudioContext()
      context = getAudioContext()
      await context.audioWorklet.addModule('/organism/worklets/analysis-worklet-processor.js?v=2')
    } catch (err) {
      close()
      throw err
    }
    if (calledOff()) return close()
    this.stream = stream
    this.audioContext = context

    // The stream is resampled INTO this context, so the context's rate is the one
    // the analyzers will actually see — never the constant they were built with.
    this.syncSampleRate(this.audioContext.sampleRate)

    this.sourceNode = this.audioContext.createMediaStreamSource(this.stream)
    this.analyserNode = this.audioContext.createAnalyser()
    this.analyserNode.fftSize = this.config.frameSize * 2
    this.analyserNode.smoothingTimeConstant = 0

    this.workletNode = new AudioWorkletNode(
      this.audioContext,
      'analysis-worklet-processor',
      { processorOptions: { frameSize: this.config.frameSize } },
    )

    this.sourceNode.connect(this.analyserNode)
    this.analyserNode.connect(this.workletNode)
    this.silentSink = this.audioContext.createGain()
    this.silentSink.gain.value = 0
    this.workletNode.connect(this.silentSink)
    this.silentSink.connect(this.audioContext.destination)

    this.workletNode.port.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data
      if (!data || typeof data !== 'object' || !('type' in data)) {
        return
      }

      const payload = data as MessagePayload
      if (payload.type !== 'frame') {
        return
      }

      if (!payload.buffer) {
        return
      }

      this.onWorkletFrame(payload.buffer, payload.frameIndex)
    }

    this.beatTap = tapBeat(this.audioContext)
    this.running = true
    const reopen = () => {
      this.stop()
      void this.start().then(() => {
        if (!this.running) return // turned off while it reopened
        this.recalibrate()
        this.reopened.forEach((l) => l())
      }).catch((err) => console.warn('[AudioAnalysisEngine] the mic did not reopen:', err))
    }
    this.stopFollowingChoice = onMicChosen(reopen)
  }

  stop(): void {
    this.turn++
    this.opening = null
    if (!this.running) {
      return
    }
    this.stopFollowingChoice()
    this.beatTap?.stop()
    this.beatTap = null
    this.beatInMic.reset()

    if (this.workletNode) {
      this.workletNode.port.onmessage = null
    }
    this.workletNode?.disconnect()
    this.silentSink?.disconnect()
    this.analyserNode?.disconnect()
    this.sourceNode?.disconnect()
    this.stream?.getTracks().forEach((track) => track.stop())

    this.workletNode = null
    this.analyserNode = null
    this.sourceNode = null
    this.silentSink = null
    this.stream = null
    this.audioContext = null
    this.running = false
    this.frameIndex = 0

    this.rmsAnalyzer.reset()
    this.onsetDetector.reset()
    this.spectralAnalyzer.reset()
  }

  subscribe(callback: AnalysisFrameCallback): () => void {
    this.callbacks.add(callback)
    return () => {
      this.callbacks.delete(callback)
    }
  }

  /** getStream() is a new stream: the mic was reopened while listening. */
  onReopened(callback: () => void): () => void {
    this.reopened.add(callback)
    return () => { this.reopened.delete(callback) }
  }

  isRunning(): boolean {
    return this.running
  }

  /**
   * Reset the adaptive noise-floor calibration. Call this whenever the beat
   * starts or the preset changes so the threshold re-calibrates against the
   * new ambient level (beat bleed + room noise).
   */
  recalibrate(): void {
    this.calibrationFrames = 0
    this.calibrationPeakRms = 0
    this.adaptiveVoiceThreshold = this.config.voiceActivityThreshold
  }

  getLastFrame(): AnalysisFrame | null {
    return this.lastFrame
  }

  private onWorkletFrame(buffer: Float32Array, _workletFrameIndex: number): void {
    if (!this.analyserNode) {
      return
    }

    const now = performance.now()
    const linearSpectrum = this.linearSpectrumData

    this.analyserNode.getFloatFrequencyData(this.frequencyData)
    for (let index = 0; index < this.frequencyData.length; index += 1) {
      linearSpectrum[index] = Math.pow(10, this.frequencyData[index] / 20)
    }

    let { rms, rmsRaw } = this.rmsAnalyzer.process(buffer)

    // Noise gate: zero out signal below threshold so ambient room noise
    // doesn't trigger the physics engine or wake the organism
    if (rms < this.config.noiseGateThreshold) {
      rms = 0
      rmsRaw = 0
    }

    const {
      pitch,
      confidence: pitchConfidence,
      midi: pitchMidi,
      cents: pitchCents,
    } = this.pitchDetector.process(buffer)

    const {
      detected: onsetDetected,
      strength: onsetStrength,
      timestamp: onsetTimestamp,
    } = this.onsetDetector.process(linearSpectrum, now)

    const {
      centroid: spectralCentroid,
      hnr,
      flux: spectralFlux,
    } = this.spectralAnalyzer.process(linearSpectrum)

    // The beat on its own is nobody: it must not wake the band or drive it.
    const someone = !this.stream || !this.beatTap || !hearsTheBeat(this.stream)
      || this.beatInMic.hearsVoice(rmsRaw, this.beatTap.level())
    if (!someone) {
      rms = 0
      rmsRaw = 0
    }

    // Calibration window: measure peak ambient RMS (beat bleed + room noise)
    // for the first ~1.4s, then lock the adaptive threshold to 3.5× that floor.
    // Rapping voice will always be significantly louder than passive beat bleed.
    if (this.calibrationFrames < this.CALIBRATION_FRAMES) {
      this.calibrationFrames++
      if (rms > this.calibrationPeakRms) this.calibrationPeakRms = rms
      if (this.calibrationFrames === this.CALIBRATION_FRAMES) {
        this.adaptiveVoiceThreshold = Math.max(
          this.config.voiceActivityThreshold,
          Math.min(MAX_VOICE_THRESHOLD, this.calibrationPeakRms * 3.5),
        )
      }
    }

    // Still learning the room: nothing counts as a voice yet.
    const voiceActive = this.calibrationFrames >= this.CALIBRATION_FRAMES && rms > this.adaptiveVoiceThreshold
    const voiceConfidence = Math.min(1, rms / (this.adaptiveVoiceThreshold * 5))

    const frame: AnalysisFrame = {
      timestamp: now,
      frameIndex: this.frameIndex,
      sampleRate: this.config.sampleRate,
      rms,
      rmsRaw,
      pitch,
      pitchConfidence,
      pitchMidi,
      pitchCents,
      spectralCentroid,
      hnr,
      spectralFlux,
      onsetDetected: onsetDetected && someone,
      onsetStrength,
      onsetTimestamp,
      voiceActive,
      voiceConfidence,
      ...(this.config.debugMode && { rawBuffer: buffer }),
    }

    this.frameIndex += 1
    this.lastFrame = frame

    this.callbacks.forEach((callback) => {
      callback(frame)
    })
  }
}
