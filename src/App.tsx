import { CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AudioEngine } from './audio/engine';
import { MODES, VisualizerCanvas, VisualizerMode } from './components/VisualizerCanvas';

const engine = new AudioEngine();
const subscribe = (fn: () => void) => engine.subscribe(fn);
const snapshot = () => engine.state;

const fmt = (s: number) => {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
    <path d={d} fill="currentColor" />
  </svg>
);
const PLAY = 'M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z';
const PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
const STOP = 'M7 7h10v10H7z';
const SPEAKER = 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15 8.6a4.5 4.5 0 0 1 0 6.8l-1-1.1a3 3 0 0 0 0-4.6zM17.3 6.2a8 8 0 0 1 0 11.6l-1-1.1a6.5 6.5 0 0 0 0-9.4z';
const MUTED = 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9.5l1-1 2 2 2-2 1 1-2 2 2 2-1 1-2-2-2 2-1-1 2-2z';

export default function App() {
  const state = useSyncExternalStore(subscribe, snapshot);
  const [mode, setMode] = useState<VisualizerMode>('spectrum');
  const [time, setTime] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const hasBuffer = state.kind === 'demo' || state.kind === 'file';
  const live = state.kind === 'mic' && state.playing;

  // Playback position for the seek bar, sampled a few times per second.
  useEffect(() => {
    setTime(engine.currentTime());
    if (!state.playing || !hasBuffer) return;
    const id = window.setInterval(() => setTime(engine.currentTime()), 200);
    return () => window.clearInterval(id);
  }, [state.playing, hasBuffer, state]);

  // Keyboard: Space play/pause, arrows seek, 1-4 views, M mute.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.closest('input:not([type=range]), textarea, select, [contenteditable]')) return;
      const n = Number(e.key);
      if (e.code === 'Space') {
        e.preventDefault();
        engine.toggle();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(t instanceof HTMLInputElement)) {
        e.preventDefault();
        engine.seek(engine.currentTime() + (e.key === 'ArrowLeft' ? -5 : 5));
      } else if (e.key === 'm' || e.key === 'M') {
        engine.toggleMute();
      } else if (n >= 1 && n <= MODES.length) {
        setMode(MODES[n - 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Drag and drop anywhere on the page.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; setDragging(true); };
    const over = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const file = e.dataTransfer?.files[0];
      if (file) void engine.loadFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  useEffect(() => () => engine.dispose(), []);

  const openFile = () => fileInput.current?.click();
  const shownTime = scrub ?? time;
  const status = state.loading
    ? state.kind === 'demo' ? 'Generating demo…' : state.kind === 'mic' ? 'Waiting for microphone…' : `Decoding ${state.label}…`
    : state.kind === 'mic' ? (live ? 'Listening to microphone' : 'Microphone')
    : state.kind ? state.label : 'Nothing playing';

  return (
    <div className="app">
      <header className="top">
        <div className="title">
          <h1>Audio Visualizer</h1>
          <p>Spectrum, waveform and spectrogram of a file, your microphone, or a built-in demo.</p>
        </div>
        <div className="modes" role="radiogroup" aria-label="View">
          {MODES.map((m, i) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className="mode"
              onClick={() => setMode(m.id)}
              title={`${m.label} (key ${i + 1})`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </header>

      <main className="stage" data-mode={mode}>
        <VisualizerCanvas engine={engine} mode={mode} />

        {!state.kind && !state.loading && (
          <div className="empty">
            <h2>Drop an audio file here</h2>
            <p>or choose a source. Files are decoded in your browser and never uploaded.</p>
            <div className="empty-actions">
              <button type="button" className="btn primary" onClick={() => void engine.playDemo()}>Play demo</button>
              <button type="button" className="btn" onClick={openFile}>Open file</button>
              <button type="button" className="btn" onClick={() => void engine.startMic()}>Use microphone</button>
            </div>
          </div>
        )}

        {dragging && <div className="drop" aria-hidden="true">Release to visualize</div>}
      </main>

      {state.error && (
        <div className="error" role="alert">
          <span>{state.error}</span>
          <button type="button" className="link" onClick={() => void engine.playDemo()}>Play demo instead</button>
        </div>
      )}

      <section className="transport" aria-label="Playback">
        <button
          type="button"
          className="play"
          onClick={() => engine.toggle()}
          disabled={state.loading}
          aria-label={live ? 'Stop microphone' : state.playing ? 'Pause' : 'Play'}
          title="Space"
        >
          <Icon d={live ? STOP : state.playing ? PAUSE : PLAY} />
        </button>

        <div className="track">
          <div className="track-head">
            <span className="now" aria-live="polite">{status}</span>
            {hasBuffer && <span className="clock">{fmt(shownTime)} / {fmt(state.duration)}</span>}
          </div>
          <input
            type="range"
            className="seek"
            aria-label="Position"
            min={0}
            max={state.duration || 1}
            step={0.01}
            value={hasBuffer ? Math.min(shownTime, state.duration) : 0}
            disabled={!hasBuffer || state.loading}
            aria-valuetext={`${fmt(shownTime)} of ${fmt(state.duration)}`}
            onChange={(e) => setScrub(Number(e.target.value))}
            onPointerUp={() => { if (scrub !== null) { engine.seek(scrub); setTime(scrub); setScrub(null); } }}
            onKeyUp={() => { if (scrub !== null) { engine.seek(scrub); setTime(scrub); setScrub(null); } }}
            style={{ '--fill': `${hasBuffer && state.duration ? (shownTime / state.duration) * 100 : 0}%` } as CSSProperties}
          />
        </div>

        <div className="volume">
          <button
            type="button"
            className="icon"
            onClick={() => engine.toggleMute()}
            aria-label={state.muted ? 'Unmute' : 'Mute'}
            aria-pressed={state.muted}
            title="M"
          >
            <Icon d={state.muted || state.volume === 0 ? MUTED : SPEAKER} />
          </button>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.01}
            value={state.muted ? 0 : state.volume}
            onChange={(e) => engine.setVolume(Number(e.target.value))}
            style={{ '--fill': `${(state.muted ? 0 : state.volume) * 100}%` } as CSSProperties}
          />
        </div>

        <div className="sources" role="group" aria-label="Source">
          <button type="button" className="btn" aria-pressed={state.kind === 'demo'} onClick={() => void engine.playDemo()}>Demo</button>
          <button type="button" className="btn" aria-pressed={state.kind === 'file'} onClick={openFile}>Open file</button>
          <button type="button" className="btn" aria-pressed={state.kind === 'mic'} onClick={() => void engine.startMic()}>Microphone</button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.oga,.flac,.m4a,.aac,.opus,.webm"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void engine.loadFile(f);
            e.target.value = '';
          }}
        />
      </section>

      <footer className="keys">
        <span><kbd>Space</kbd> play or pause</span>
        <span><kbd>←</kbd> <kbd>→</kbd> seek 5 s</span>
        <span><kbd>1</kbd>–<kbd>4</kbd> change view</span>
        <span><kbd>M</kbd> mute</span>
        <a href="https://github.com/xunjianyin/Audio-Visualizer">Source on GitHub</a>
      </footer>
    </div>
  );
}
