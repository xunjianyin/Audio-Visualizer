import { useEffect, useRef } from 'react';
import type { AudioEngine } from '../audio/engine';
import { Band, bandLevels, freqToX, makeBands } from '../audio/analysis';

export type VisualizerMode = 'spectrum' | 'waveform' | 'radial' | 'spectrogram';

export const MODES: { id: VisualizerMode; label: string }[] = [
  { id: 'spectrum', label: 'Spectrum' },
  { id: 'waveform', label: 'Waveform' },
  { id: 'radial', label: 'Radial' },
  { id: 'spectrogram', label: 'Spectrogram' },
];

const C = {
  signal: '#f0b04a',
  signalDeep: '#c4692d',
  peak: '#fbe6bd',
  grid: 'rgba(160, 176, 204, 0.10)',
  label: 'rgba(160, 176, 204, 0.55)',
};

const FREQ_TICKS: [number, string][] = [
  [50, '50'], [100, '100'], [200, '200'], [500, '500'],
  [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'],
];

// Spectrogram colour map: background -> indigo -> rust -> amber -> pale.
const STOPS: [number, [number, number, number]][] = [
  [0, [21, 27, 39]], [0.3, [43, 58, 104]], [0.55, [150, 62, 72]],
  [0.78, [234, 150, 62]], [1, [255, 244, 214]],
];
const LUT = (() => {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s = 0;
    while (s < STOPS.length - 2 && t > STOPS[s + 1][0]) s++;
    const [t0, c0] = STOPS[s];
    const [t1, c1] = STOPS[s + 1];
    const u = (t - t0) / (t1 - t0);
    for (let k = 0; k < 3; k++) lut[i * 3 + k] = c0[k] + (c1[k] - c0[k]) * u;
  }
  return lut;
})();

interface Props {
  engine: AudioEngine;
  mode: VisualizerMode;
}

export function VisualizerCanvas({ engine, mode }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    let w = 0, h = 0, dpr = 1;
    let freq = new Float32Array(0);
    let time = new Float32Array(0);
    let rate = 0;

    // Per-size state, rebuilt on resize or when the sample rate becomes known.
    let barBands: Band[] = [], bars = new Float32Array(0), shown = new Float32Array(0);
    let peaks = new Float32Array(0), peakHold = new Float32Array(0), peakVel = new Float32Array(0);
    let ringBands: Band[] = [], ring = new Float32Array(0), ringShown = new Float32Array(0);
    let rowBands: Band[] = [], rows = new Float32Array(0);
    const hist = document.createElement('canvas');
    const hctx = hist.getContext('2d')!;
    let column: ImageData | null = null;
    let scrollAcc = 0;

    const PAD = { l: 14, r: 14, t: 18, b: 30 };

    const layout = () => {
      if (!rate) return;
      const n = Math.max(32, Math.min(144, Math.floor((w - PAD.l - PAD.r) / 9)));
      barBands = makeBands(n, rate, engine.analyser!.fftSize);
      bars = new Float32Array(n); shown = new Float32Array(n);
      peaks = new Float32Array(n); peakHold = new Float32Array(n); peakVel = new Float32Array(n);
      ringBands = makeBands(90, rate, engine.analyser!.fftSize, 35, 12000);
      ring = new Float32Array(90); ringShown = new Float32Array(90);
      // Spectrogram history at device resolution.
      const hw = Math.max(1, Math.round((w - 44 - PAD.r) * dpr));
      const hh = Math.max(1, Math.round((h - PAD.t - PAD.b) * dpr));
      const old = hist.width > 1 ? hctx.getImageData(0, 0, hist.width, hist.height) : null;
      hist.width = hw; hist.height = hh;
      hctx.fillStyle = `rgb(${LUT[0]},${LUT[1]},${LUT[2]})`;
      hctx.fillRect(0, 0, hw, hh);
      if (old && old.height === hh) hctx.putImageData(old, hw - old.width, 0);
      rowBands = makeBands(hh, rate, engine.analyser!.fftSize);
      rows = new Float32Array(hh);
      column = hctx.createImageData(1, hh);
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      layout();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const freqTicks = (x0: number, x1: number, y: number) => {
      ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = C.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      for (const [f, label] of FREQ_TICKS) {
        const x = Math.round(x0 + freqToX(f) * (x1 - x0)) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, y - 4); ctx.stroke();
        ctx.fillText(label, x, y + 2);
      }
      ctx.textAlign = 'right';
      ctx.fillText('Hz', x1, y + 2);
    };

    const smooth = (target: Float32Array, out: Float32Array, dt: number) => {
      const rise = Math.min(1, dt * 28);
      const fall = (reduceMotion.matches ? 0.8 : 1.6) * dt;
      for (let i = 0; i < out.length; i++) {
        const v = target[i];
        out[i] = v > out[i] ? out[i] + (v - out[i]) * rise : Math.max(v, out[i] - fall);
      }
    };

    const drawSpectrum = (dt: number) => {
      bandLevels(freq, barBands, bars);
      smooth(bars, shown, dt);
      const x0 = PAD.l, x1 = w - PAD.r, base = h - PAD.b, top = PAD.t;
      const span = base - top;
      freqTicks(x0, x1, base);
      const n = shown.length;
      const step = (x1 - x0) / n;
      const bw = Math.max(1, step * 0.72);
      const grad = ctx.createLinearGradient(0, base, 0, top);
      grad.addColorStop(0, C.signalDeep);
      grad.addColorStop(1, C.signal);
      ctx.fillStyle = grad;
      for (let i = 0; i < n; i++) {
        const v = shown[i];
        if (v <= 0.002) continue;
        const bh = v * span;
        ctx.fillRect(x0 + i * step + (step - bw) / 2, base - bh, bw, bh);
      }
      // Peak markers: hold, then fall with gravity.
      ctx.fillStyle = C.peak;
      for (let i = 0; i < n; i++) {
        if (shown[i] >= peaks[i]) { peaks[i] = shown[i]; peakHold[i] = 0.6; peakVel[i] = 0; }
        else if ((peakHold[i] -= dt) <= 0) { peakVel[i] += dt * 2.2; peaks[i] = Math.max(shown[i], peaks[i] - peakVel[i] * dt); }
        if (peaks[i] > 0.01) ctx.fillRect(x0 + i * step + (step - bw) / 2, base - peaks[i] * span - 2, bw, 2);
      }
    };

    let waveGain = 1;
    const drawWaveform = (dt: number) => {
      const n = time.length;
      const win = Math.min(n >> 1, Math.round(rate * 0.04)); // about 40 ms on screen
      // Trigger on a rising zero crossing so periodic signals stand still.
      let start = 0;
      for (let i = 1; i < n - win; i++) {
        if (time[i - 1] < 0 && time[i] >= 0) { start = i; break; }
      }
      // Auto gain, like an oscilloscope's auto range: quiet passages are
      // enlarged up to 8x; the factor is shown so the scale stays honest.
      let peak = 0;
      for (let i = 0; i <= win; i++) peak = Math.max(peak, Math.abs(time[start + i] || 0));
      const target = peak > 1e-4 ? Math.min(8, Math.max(1, 0.8 / peak)) : waveGain;
      waveGain += (target - waveGain) * Math.min(1, dt * (target < waveGain ? 12 : 1.5));
      const mid = h / 2, amp = h / 2 - PAD.t;
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      for (const g of [-0.5, 0, 0.5]) {
        const y = Math.round(mid - g * amp) + 0.5;
        ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
      }
      ctx.strokeStyle = C.signal;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const span = w - PAD.l - PAD.r;
      const stride = Math.max(1, Math.floor(win / (span * dpr)));
      for (let i = 0; i <= win; i += stride) {
        const s = Math.max(-1, Math.min(1, (time[start + i] || 0) * waveGain));
        const x = PAD.l + (i / win) * span;
        const y = mid - s * amp;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = C.label;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(`${(win / rate * 1000).toFixed(0)} ms window, gain ×${waveGain.toFixed(1)}`, w - PAD.r, h - PAD.b + 8);
    };

    const drawRadial = (dt: number) => {
      bandLevels(freq, ringBands, ring);
      smooth(ring, ringShown, dt);
      const cx = w / 2, cy = h / 2;
      const m = Math.min(w, h);
      let bass = 0;
      for (let i = 0; i < 12; i++) bass += ringShown[i];
      bass /= 12;
      const r0 = m * (0.2 + (reduceMotion.matches ? 0 : 0.025 * bass));
      const len = m * 0.25;
      const n = ringShown.length;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1.5, (Math.PI * r0) / n * 0.55);
      // Mirrored: low frequencies at the bottom, high at the top, both sides.
      for (const side of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          const v = ringShown[i];
          const a = Math.PI / 2 + side * (Math.PI * (i + 0.5)) / n;
          const c = Math.cos(a), s = Math.sin(a);
          ctx.strokeStyle = v > 0.75 ? C.peak : C.signal;
          ctx.globalAlpha = 0.35 + 0.65 * v;
          ctx.beginPath();
          ctx.moveTo(cx + c * r0, cy + s * r0);
          ctx.lineTo(cx + c * (r0 + 1 + v * len), cy + s * (r0 + 1 + v * len));
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      // Waveform ring inside.
      const ri = r0 * 0.78;
      ctx.strokeStyle = C.peak;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const pts = 256;
      const step = Math.max(1, Math.floor(time.length / 2 / pts));
      for (let i = 0; i <= pts; i++) {
        const s = Math.max(-1, Math.min(1, time[(i % pts) * step] || 0));
        const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
        const r = ri * (1 + 0.22 * s);
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    };

    const drawSpectrogram = (dt: number) => {
      const x0 = 44, top = PAD.t;
      const ph = h - PAD.t - PAD.b;
      if (engine.active && column) {
        scrollAcc += dt * 70 * dpr; // pixels per second
        const dx = Math.floor(scrollAcc);
        if (dx > 0) {
          scrollAcc -= dx;
          hctx.drawImage(hist, -dx, 0);
          bandLevels(freq, rowBands, rows);
          const d = column.data;
          const hh = rows.length;
          for (let y = 0; y < hh; y++) {
            const v = rows[hh - 1 - y]; // low frequencies at the bottom
            const k = Math.round(v * 255) * 3;
            const o = y * 4;
            d[o] = LUT[k]; d[o + 1] = LUT[k + 1]; d[o + 2] = LUT[k + 2]; d[o + 3] = 255;
          }
          for (let x = hist.width - dx; x < hist.width; x++) hctx.putImageData(column, x, 0);
        }
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(hist, x0, top, w - x0 - PAD.r, ph);
      // Frequency axis on the left.
      ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = C.label;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const [f, label] of FREQ_TICKS) {
        if (f === 50 || f === 200 || f === 2000) continue;
        const y = top + ph * (1 - freqToX(f));
        ctx.fillText(label, x0 - 8, y);
      }
      ctx.textBaseline = 'top';
      ctx.fillText('Hz', x0 - 8, h - PAD.b + 6);
    };

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const an = engine.analyser;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!an || !engine.ctx) return;
      if (rate !== engine.ctx.sampleRate || freq.length !== an.frequencyBinCount) {
        rate = engine.ctx.sampleRate;
        freq = new Float32Array(an.frequencyBinCount);
        time = new Float32Array(an.fftSize);
        layout();
      }
      an.getFloatFrequencyData(freq);
      an.getFloatTimeDomainData(time);
      if (!engine.active) {
        // Paused or stopped: let the display decay instead of freezing on the last frame.
        freq.fill(-Infinity);
        time.fill(0);
      }
      switch (modeRef.current) {
        case 'spectrum': drawSpectrum(dt); break;
        case 'waveform': drawWaveform(dt); break;
        case 'radial': drawRadial(dt); break;
        case 'spectrogram': drawSpectrogram(dt); break;
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [engine]);

  return <canvas ref={canvasRef} className="viz-canvas" aria-hidden="true" />;
}

