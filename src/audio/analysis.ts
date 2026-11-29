// Spectrum helpers: log-spaced frequency bands over the analyser's FFT bins.

export const F_MIN = 30;
export const F_MAX = 16000;
// Level mapping. 0 at MIN_DB, 1 at MAX_DB, clamped (no visual clipping).
export const MIN_DB = -88;
export const MAX_DB = -22;
// Music falls off by roughly 3 dB per octave; a matching tilt around 1 kHz
// keeps the high bands visible without hiding the bass.
const TILT_DB_PER_OCTAVE = 3;

export interface Band {
  lo: number; // first bin (inclusive)
  hi: number; // last bin (exclusive)
  center: number; // fractional bin of the band's centre frequency
  tilt: number; // dB added for this band
}

export function makeBands(count: number, sampleRate: number, fftSize: number, fMin = F_MIN, fMax = F_MAX): Band[] {
  const binHz = sampleRate / fftSize;
  const top = Math.min(fMax, sampleRate / 2);
  const bands: Band[] = [];
  const ratio = Math.log(top / fMin);
  for (let i = 0; i < count; i++) {
    const f0 = fMin * Math.exp((ratio * i) / count);
    const f1 = fMin * Math.exp((ratio * (i + 1)) / count);
    const fc = Math.sqrt(f0 * f1);
    bands.push({
      lo: Math.ceil(f0 / binHz),
      hi: Math.ceil(f1 / binHz),
      center: fc / binHz,
      tilt: TILT_DB_PER_OCTAVE * Math.log2(fc / 1000),
    });
  }
  return bands;
}

export const dbToLevel = (db: number) =>
  Number.isFinite(db) ? Math.min(1, Math.max(0, (db - MIN_DB) / (MAX_DB - MIN_DB))) : 0;

/** Reads dB values for each band into `out` as levels in 0..1. */
export function bandLevels(db: Float32Array, bands: Band[], out: Float32Array) {
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    let v = -Infinity;
    if (b.hi > b.lo) {
      // Band spans one or more bins: take the strongest.
      for (let k = b.lo; k < b.hi && k < db.length; k++) if (db[k] > v) v = db[k];
    } else {
      // Narrower than one bin (low end): interpolate between neighbours.
      const k = Math.floor(b.center);
      const t = b.center - k;
      const a = db[k] ?? -Infinity;
      const c = db[k + 1] ?? a;
      v = Number.isFinite(a) && Number.isFinite(c) ? a + (c - a) * t : -Infinity;
    }
    out[i] = dbToLevel(v + b.tilt);
  }
}

/** Position (0..1) of a frequency on the log axis. */
export const freqToX = (f: number, fMin = F_MIN, fMax = F_MAX) => Math.log(f / fMin) / Math.log(fMax / fMin);
