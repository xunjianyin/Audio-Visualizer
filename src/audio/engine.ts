// Owns the AudioContext and the single active source.
//
// Graph:  buffer source --> analyser            (visuals)
//                      \--> gain --> speakers   (playback, volume only affects this)
//         microphone   --> analyser             (never routed to speakers: no feedback)
//
// Files and the demo are decoded into AudioBuffers and played with
// AudioBufferSourceNodes, so pause/seek/loop behave the same for both.

import { renderDemo } from './demo';

export type SourceKind = 'demo' | 'file' | 'mic';

export interface EngineState {
  kind: SourceKind | null;
  label: string;
  playing: boolean;
  loading: boolean;
  duration: number;
  error: string | null;
  volume: number;
  muted: boolean;
}

export const FFT_SIZE = 8192;

type Listener = (s: EngineState) => void;

export class AudioEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private out: GainNode | null = null;

  private buffer: AudioBuffer | null = null;
  private loop = false;
  private node: AudioBufferSourceNode | null = null;
  private startedAt = 0; // ctx time that corresponds to offset 0 of the buffer
  private offset = 0; // paused position in seconds

  private stream: MediaStream | null = null;
  private micNode: MediaStreamAudioSourceNode | null = null;
  private demoBuffer: Promise<AudioBuffer> | null = null;
  private request = 0; // guards against an older load finishing after a newer one

  private listeners = new Set<Listener>();
  state: EngineState = {
    kind: null, label: '', playing: false, loading: false,
    duration: 0, error: null, volume: 0.8, muted: false,
  };

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn(this.state));
  }

  /** Must be called synchronously inside a user gesture (click, key, drop). */
  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.55;
      const out = ctx.createGain();
      out.connect(ctx.destination);
      this.ctx = ctx;
      this.analyser = analyser;
      this.out = out;
      this.applyVolume();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** Stop and release whatever is playing or listening now. */
  private teardown() {
    this.stopNode();
    if (this.micNode) { this.micNode.disconnect(); this.micNode = null; }
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    this.buffer = null;
    this.offset = 0;
  }

  private stopNode() {
    if (!this.node) return;
    this.node.onended = null;
    try { this.node.stop(); } catch { /* already stopped */ }
    this.node.disconnect();
    this.node = null;
  }

  async playDemo() {
    const ctx = this.ensureContext();
    const id = ++this.request;
    this.teardown();
    this.set({ loading: true, error: null, kind: 'demo', label: 'Demo loop', playing: false, duration: 0 });
    try {
      this.demoBuffer ??= renderDemo(ctx.sampleRate);
      const buf = await this.demoBuffer;
      if (id !== this.request) return;
      this.useBuffer(buf, true, 'demo', 'Demo loop');
    } catch (e) {
      this.demoBuffer = null;
      if (id === this.request) this.fail('The demo could not be generated in this browser.');
    }
  }

  async loadFile(file: File) {
    const ctx = this.ensureContext();
    const id = ++this.request;
    this.teardown();
    this.set({ loading: true, error: null, kind: 'file', label: file.name, playing: false, duration: 0 });
    try {
      const data = await file.arrayBuffer();
      const buf = await ctx.decodeAudioData(data);
      if (id !== this.request) return;
      this.useBuffer(buf, false, 'file', file.name);
    } catch {
      if (id === this.request) {
        this.fail(`“${file.name}” could not be decoded. Try an MP3, WAV, OGG, FLAC or M4A file.`);
      }
    }
  }

  async startMic() {
    const ctx = this.ensureContext();
    const id = ++this.request;
    this.teardown();
    this.set({ loading: true, error: null, kind: 'mic', label: 'Microphone', playing: false, duration: 0 });
    if (!navigator.mediaDevices?.getUserMedia) {
      this.fail('Microphone input needs a secure (https) page and a browser that supports it.');
      return;
    }
    try {
      // Raw signal: echo cancellation and noise suppression distort the spectrum.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (id !== this.request) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.micNode = ctx.createMediaStreamSource(stream);
      this.micNode.connect(this.analyser!);
      this.set({ loading: false, playing: true });
    } catch (e) {
      if (id !== this.request) return;
      const name = (e as DOMException)?.name;
      this.fail(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone access was blocked. Allow it in the site settings of your browser, or play the demo.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No microphone was found.'
            : 'The microphone could not be started.',
      );
    }
  }

  private fail(message: string) {
    this.teardown();
    this.set({ loading: false, playing: false, kind: null, label: '', duration: 0, error: message });
  }

  private useBuffer(buf: AudioBuffer, loop: boolean, kind: SourceKind, label: string) {
    this.buffer = buf;
    this.loop = loop;
    this.offset = 0;
    this.set({ loading: false, kind, label, duration: buf.duration });
    this.play();
  }

  play() {
    if (!this.buffer || this.node) return;
    const ctx = this.ensureContext();
    if (this.offset >= this.buffer.duration) this.offset = 0;
    const node = ctx.createBufferSource();
    node.buffer = this.buffer;
    node.loop = this.loop;
    node.connect(this.analyser!);
    node.connect(this.out!);
    node.onended = () => {
      // Fires only when a non-looping buffer reaches its end (stopNode clears it).
      this.node = null;
      this.offset = 0;
      this.set({ playing: false });
    };
    node.start(0, this.offset);
    this.startedAt = ctx.currentTime - this.offset;
    this.node = node;
    this.set({ playing: true });
  }

  pause() {
    if (!this.node) return;
    this.offset = this.currentTime();
    this.stopNode();
    this.set({ playing: false });
  }

  /** Space bar / play button. For the microphone this stops listening. */
  toggle() {
    if (this.state.kind === 'mic') { this.stop(); return; }
    if (!this.buffer) { if (!this.state.loading) void this.playDemo(); return; }
    if (this.node) this.pause(); else this.play();
  }

  stop() {
    ++this.request;
    this.teardown();
    this.set({ kind: null, label: '', playing: false, loading: false, duration: 0 });
  }

  currentTime(): number {
    if (!this.buffer) return 0;
    if (!this.node || !this.ctx) return this.offset;
    const t = this.ctx.currentTime - this.startedAt;
    const d = this.buffer.duration;
    return this.loop ? t % d : Math.min(t, d);
  }

  seek(seconds: number) {
    if (!this.buffer) return;
    const t = Math.max(0, Math.min(this.buffer.duration - 0.01, seconds));
    if (this.node) { this.stopNode(); this.offset = t; this.play(); } else { this.offset = t; this.set({}); }
  }

  setVolume(v: number) {
    this.set({ volume: Math.max(0, Math.min(1, v)), muted: false });
    this.applyVolume();
  }

  toggleMute() {
    this.set({ muted: !this.state.muted });
    this.applyVolume();
  }

  private applyVolume() {
    if (!this.out || !this.ctx) return;
    const v = this.state.muted ? 0 : this.state.volume;
    // Perceptual curve; short ramp avoids clicks.
    this.out.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.015);
  }

  /** True while the analyser receives a live signal. */
  get active(): boolean {
    return this.state.playing;
  }

  dispose() {
    this.teardown();
    void this.ctx?.close();
    this.ctx = null;
  }
}
