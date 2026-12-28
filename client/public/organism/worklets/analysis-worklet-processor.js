class AnalysisWorkletProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this._frameIndex = 0
    // The browser hands over 128 samples at a time. Posting each one ran the whole
    // analysis ~375 times a second instead of ~47, and starved the music.
    this._size = options?.processorOptions?.frameSize || 1024
    this._frame = new Float32Array(this._size)
    this._filled = 0
  }

  process(inputs, _outputs, _parameters) {
    const input = inputs[0]
    if (!input || !input[0]) {
      return true
    }

    const samples = input[0]
    let read = 0
    while (read < samples.length) {
      const take = Math.min(samples.length - read, this._size - this._filled)
      this._frame.set(samples.subarray(read, read + take), this._filled)
      this._filled += take
      read += take
      if (this._filled === this._size) this._send()
    }
    return true
  }

  _send() {
    const buffer = this._frame
    this._frame = new Float32Array(this._size)
    this._filled = 0
    this.port.postMessage(
      {
        type: 'frame',
        frameIndex: this._frameIndex,
        buffer,
      },
      [buffer.buffer],
    )

    this._frameIndex += 1
  }
}

registerProcessor('analysis-worklet-processor', AnalysisWorkletProcessor)
