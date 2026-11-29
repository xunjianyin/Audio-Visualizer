// A short demo loop synthesized offline with the Web Audio API, so the
// visualizer can be tried without an audio file or microphone permission.
// 8 bars at 112 BPM in A minor (Am - F - C - G): kick, snare, hi-hat, bass,
// pad and an arpeggio. Rendered once into an AudioBuffer (about 17 s).

const BPM = 112;
const BARS = 8;
const BEAT = 60 / BPM;

// Chord roots (MIDI) and chord tones for each bar.
const PROGRESSION: { root: number; tones: number[] }[] = [
  { root: 45, tones: [57, 60, 64] }, // Am
  { root: 41, tones: [57, 60, 65] }, // F
  { root: 48, tones: [55, 60, 64] }, // C
  { root: 43, tones: [55, 59, 62] }, // G
];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// Deterministic white noise so the demo sounds the same on every load.
function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buf.getChannelData(0);
  let seed = 0x2f6b1d;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed / 0x80000000 - 1;
  }
  return buf;
}

export const DEMO_DURATION = BARS * 4 * BEAT;

export async function renderDemo(sampleRate: number): Promise<AudioBuffer> {
  const length = Math.ceil(DEMO_DURATION * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 3;
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(comp).connect(ctx.destination);

  const noise = noiseBuffer(ctx, 1);

  const kick = (t: number) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + 0.4);
  };

  const noiseHit = (t: number, type: BiquadFilterType, freq: number, peak: number, decay: number, pan: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(master);
    src.start(t, (t * 0.37) % 0.5);
    src.stop(t + decay + 0.02);
  };

  const tone = (
    t: number, dur: number, freq: number, type: OscillatorType,
    peak: number, cutoff: number, attack: number, pan = 0, detune = 0,
  ) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(attack, dur - 0.08));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    osc.connect(f).connect(g).connect(p).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  };

  for (let bar = 0; bar < BARS; bar++) {
    const chord = PROGRESSION[bar % PROGRESSION.length];
    const t0 = bar * 4 * BEAT;
    const full = bar >= 2; // first two bars build up without drums

    // Pad: three detuned saw voices per chord tone, filtered soft.
    for (const n of chord.tones) {
      tone(t0, 4 * BEAT - 0.02, hz(n), 'sawtooth', 0.035, 1600, 0.6, -0.3, -7);
      tone(t0, 4 * BEAT - 0.02, hz(n), 'sawtooth', 0.035, 1600, 0.6, 0.3, 7);
    }

    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * BEAT;
      if (full) {
        kick(t);
        if (beat === 1 || beat === 3) noiseHit(t, 'bandpass', 1900, 0.35, 0.18, 0);
        noiseHit(t + BEAT / 2, 'highpass', 7500, 0.16, 0.05, 0.25);
      }
      // Bass: root on each beat, octave jump on the off-beat.
      tone(t, BEAT * 0.45, hz(chord.root - 12), 'sawtooth', 0.22, 380, 0.01);
      tone(t + BEAT / 2, BEAT * 0.4, hz(chord.root), 'sawtooth', 0.14, 520, 0.01);
    }

    // Arpeggio in sixteenths over the chord, two octaves up.
    const arp = [...chord.tones, chord.tones[1] + 12];
    for (let s = 0; s < 16; s++) {
      const n = arp[s % arp.length] + 12;
      tone(t0 + s * BEAT / 4, BEAT / 4 - 0.01, hz(n), 'square', bar >= 4 ? 0.05 : 0.03, 3800, 0.004, s % 2 ? 0.4 : -0.4);
    }
  }

  // Normalize to a -1 dBFS peak so the demo is as loud as typical music.
  const out = await ctx.startRendering();
  let peak = 0;
  for (let c = 0; c < out.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  }
  if (peak > 0) {
    const g = 0.89 / peak;
    for (let c = 0; c < out.numberOfChannels; c++) {
      const d = out.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] *= g;
    }
  }
  return out;
}
