# Audio Visualizer

A real-time audio visualizer that runs entirely in the browser. It shows a
file, your microphone, or a built-in demo loop as a spectrum, a waveform, a
radial spectrum, or a scrolling spectrogram.

Live: https://xunjianyin.github.io/Audio-Visualizer/

## Sources

- **Demo**: an 8-bar loop (drums, bass, pad, arpeggio) synthesized in the
  browser with the Web Audio API. No file or permission needed.
- **File**: open or drag and drop any file the browser can decode (MP3, WAV,
  OGG, FLAC, M4A, ...). The file is decoded locally and never uploaded.
- **Microphone**: live input. It is analysed only, never played back to the
  speakers, so there is no feedback.

## Views

| Key | View | What it shows |
| --- | --- | --- |
| 1 | Spectrum | Log-frequency bars (30 Hz to 16 kHz) with peak markers |
| 2 | Waveform | Triggered oscilloscope trace, about 40 ms, with auto gain |
| 3 | Radial | Mirrored log spectrum around a ring, waveform inside |
| 4 | Spectrogram | Frequency over time, log frequency axis |

Other keys: Space play or pause, Left and Right seek 5 s, M mute.

## Signal processing

- `AnalyserNode` with an FFT size of 8192 (about 5.9 Hz per bin at 48 kHz),
  read as float dB values.
- Bands are spaced logarithmically. A band wider than one bin takes its
  strongest bin; a band narrower than one bin (the low end) interpolates
  between neighbouring bins.
- Levels map -88 dB to -22 dB onto 0 to 1 and are clamped, after a tilt of
  3 dB per octave around 1 kHz so that high frequencies stay visible.
- Bars rise quickly and fall at a fixed rate; the volume slider changes only
  what you hear, not what is analysed.

## Development

```bash
npm ci
npm run dev       # local dev server
npm run build     # type-check and build into build/
npm run deploy    # build and publish build/ to the gh-pages branch
```

Built with React 18, TypeScript and Vite. Source files:

- `src/audio/engine.ts`: AudioContext, sources, playback, microphone
- `src/audio/demo.ts`: the synthesized demo loop
- `src/audio/analysis.ts`: log bands and dB mapping
- `src/components/VisualizerCanvas.tsx`: the four views (Canvas 2D, high-DPI aware)
- `src/App.tsx`: layout, controls, keyboard and drag and drop
