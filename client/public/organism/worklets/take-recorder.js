/** Sends the mic to lib/takeFix.ts in pieces, each marked with its exact place on the audio clock. */
const PIECE = 2048;

class TakeRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true;
    this.blocks = [];
    this.start = 0;
    this.port.onmessage = () => { this.on = false; };
  }

  process([input]) {
    if (input.length) {
      if (!this.blocks.length) this.start = currentFrame;
      this.blocks.push(input.map((c) => c.slice()));
      const size = input[0].length;
      if (this.blocks.length * size >= PIECE) {
        const channels = input.map((_, c) => {
          const all = new Float32Array(this.blocks.length * size);
          this.blocks.forEach((b, i) => all.set(b[c] ?? b[0], i * size));
          return all;
        });
        this.port.postMessage({ frame: this.start, channels }, channels.map((c) => c.buffer));
        this.blocks = [];
      }
    }
    return this.on;
  }
}

registerProcessor('take-recorder', TakeRecorder);
