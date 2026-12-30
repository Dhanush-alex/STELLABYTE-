const TARGET_SAMPLE_RATE = 16000;
const MAX_UTTERANCE_SECONDS = 16;
const SILENCE_SEND_MS = 1050;
const MIN_SPEECH_MS = 280;
const PRE_ROLL_CHUNKS = 3;

export interface VoiceCaptureCallbacks {
  onLevel: (level: number, hasSpeech: boolean) => void;
  onUtteranceReady: (audioBase64: string, durationMs: number) => void;
  onError: (message: string) => void;
}

function downsampleToInt16Pcm(
  chunks: Float32Array[],
  inputSampleRate: number
): Int16Array {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  if (totalLen === 0) return new Int16Array(0);

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(merged.length);
    for (let i = 0; i < merged.length; i++) {
      const s = Math.max(-1, Math.min(1, merged[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(merged.length / ratio));
  const out = new Int16Array(outLength);

  // Average samples in each bucket for clean anti-aliased downsampling
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      count++;
    }
    const sample = count > 0 ? sum / count : merged[start] ?? 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return window.btoa(binary);
}

/**
 * Universal microphone recorder with ambient-noise-calibrated Voice Activity Detection (VAD),
 * 350ms pre-roll (never clips the first word), and direct 16kHz mono 16-bit PCM output.
 * Works across Android Chrome, iOS Safari, Desktop Chrome, Edge, Firefox, and Brave.
 */
export class OrbitVoiceCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;

  private preRoll: Float32Array[] = [];
  private recorded: Float32Array[] = [];
  private speaking = false;
  private speechMs = 0;
  private silenceMs = 0;
  private recordedMs = 0;
  private noiseFloor = 0.008;
  private paused = true;
  private stopped = false;

  private callbacks: VoiceCaptureCallbacks;

  constructor(callbacks: VoiceCaptureCallbacks) {
    this.callbacks = callbacks;
  }

  async start(): Promise<boolean> {
    if (this.stream && this.ctx) {
      this.resumeListening();
      return true;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError(
        'Microphone access is not available here. Allow permissions or use the text chat button below.'
      );
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await Promise.race([
          ctx.resume().catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
        ]);
      }

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (this.paused || this.stopped) return;
        const input = event.inputBuffer.getChannelData(0);
        const frame = new Float32Array(input.length);
        frame.set(input);

        let sum = 0;
        for (let i = 0; i < frame.length; i++) {
          sum += frame[i] * frame[i];
        }
        const rms = Math.sqrt(sum / frame.length);
        const frameMs = (frame.length / ctx.sampleRate) * 1000;

        // Smooth ambient noise floor estimate while not actively speaking
        if (!this.speaking) {
          this.noiseFloor = this.noiseFloor * 0.92 + Math.min(rms, 0.04) * 0.08;
        }

        const speechThreshold = Math.max(0.017, this.noiseFloor * 2.5);
        const isLoud = rms > speechThreshold;

        const visualLevel = Math.min(1, Math.max(0, (rms - 0.008) * 6.5));
        this.callbacks.onLevel(visualLevel, this.speaking || isLoud);

        if (!this.speaking) {
          this.preRoll.push(frame);
          if (this.preRoll.length > PRE_ROLL_CHUNKS) {
            this.preRoll.shift();
          }
          if (isLoud) {
            this.speaking = true;
            this.recorded = [...this.preRoll];
            this.preRoll = [];
            this.speechMs = frameMs;
            this.silenceMs = 0;
            this.recordedMs = this.recorded.reduce(
              (acc, f) => acc + (f.length / ctx.sampleRate) * 1000,
              0
            );
          }
          return;
        }

        // Actively recording speech
        this.recorded.push(frame);
        this.recordedMs += frameMs;
        if (isLoud) {
          this.speechMs += frameMs;
          this.silenceMs = 0;
        } else {
          this.silenceMs += frameMs;
        }

        const hitMax = this.recordedMs >= MAX_UTTERANCE_SECONDS * 1000;
        const finishedSpeaking =
          this.silenceMs >= SILENCE_SEND_MS && this.speechMs >= MIN_SPEECH_MS;
        const falseStart = this.silenceMs >= 900 && this.speechMs < MIN_SPEECH_MS;

        if (falseStart) {
          this.resetBuffers();
          return;
        }
        if (finishedSpeaking || hitMax) {
          this.commitUtterance();
        }
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.stream = stream;
      this.ctx = ctx;
      this.source = source;
      this.processor = processor;
      this.silentGain = silentGain;
      this.paused = false;
      this.resetBuffers();
      return true;
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.callbacks.onError(
          'Microphone permission was blocked. Allow mic access in your browser settings or type below.'
        );
      } else if (name === 'NotFoundError') {
        this.callbacks.onError('No microphone found on this device. You can still type below!');
      } else {
        this.callbacks.onError(
          'Could not access your microphone. Please check mic permissions and try again.'
        );
      }
      return false;
    }
  }

  private resetBuffers(): void {
    this.preRoll = [];
    this.recorded = [];
    this.speaking = false;
    this.speechMs = 0;
    this.silenceMs = 0;
    this.recordedMs = 0;
  }

  resumeListening(): void {
    this.resetBuffers();
    this.paused = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  pauseListening(): void {
    this.paused = true;
    this.resetBuffers();
    this.callbacks.onLevel(0, false);
  }

  hasCapturedSpeech(): boolean {
    return this.speaking && this.speechMs >= 160 && this.recorded.length > 0;
  }

  commitUtterance(): boolean {
    if (!this.ctx || this.recorded.length === 0 || this.speechMs < 160) {
      this.resetBuffers();
      return false;
    }
    const chunks = this.recorded;
    const sampleRate = this.ctx.sampleRate;
    const durationMs = Math.round(this.recordedMs);
    this.paused = true;
    this.resetBuffers();
    this.callbacks.onLevel(0, false);

    const pcm16 = downsampleToInt16Pcm(chunks, sampleRate);
    if (pcm16.length < 1600) {
      // Less than 100ms of audio — ignore noise spike
      this.paused = false;
      return false;
    }
    const base64 = int16ToBase64(pcm16);
    this.callbacks.onUtteranceReady(base64, durationMs);
    return true;
  }

  destroy(): void {
    this.stopped = true;
    this.paused = true;
    this.resetBuffers();
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    this.processor = null;
    this.source = null;
    this.silentGain = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
