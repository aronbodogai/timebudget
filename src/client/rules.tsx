import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Language } from '../shared/game';
import { captions, type TextKey, type Translate } from '../shared/i18n';

export function Dialog({ title, closeLabel, close, children }: { title: string; closeLabel: string; close?: (() => void) | undefined; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  function dismiss() {
    if (!close) return;
    dialog.current?.close();
    close();
  }
  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={(event) => { event.preventDefault(); dismiss(); }}
    onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="dialog-body">
      <h2 id="dialog-title">{title}</h2>
      {children}
      {close && <button className="secondary full" onClick={dismiss}>{closeLabel}</button>}
    </div>
  </dialog>;
}

const scenes: Record<(typeof captions)[number], { mark: string; label: TextKey; angle: number }> = {
  'ex.s1': { mark: '◷', label: 'app', angle: -42 },
  'ex.s2': { mark: '10:00', label: 'bankLabel', angle: 0 },
  'ex.s3': { mark: '19', label: 'roundsLabel', angle: 55 },
  'ex.s4': { mark: '●', label: 'bidNow', angle: -75 },
  'ex.s5': { mark: '0:05', label: 'entry', angle: -35 },
  'ex.s6': { mark: '09:58', label: 'bidding', angle: 45 },
  'ex.s7': { mark: '■', label: 'release', angle: 100 },
  'ex.s8': { mark: '◆', label: 'token', angle: 135 },
  'ex.s9': { mark: '↓', label: 'eliminated', angle: 165 },
  'ex.s10': { mark: '=', label: 'tie', angle: 0 },
};
const audioFiles = import.meta.glob<string>('./narration/*/*.mp3', { eager: true, import: 'default', query: '?url&no-inline' });
const rulesVideos = import.meta.glob<string>('./rules-video/*.mp4', { eager: true, import: 'default', query: '?url&no-inline' });

export function RulesDialog({ t, language, gate, close, summary }: { t: Translate; language: Language; gate: boolean; close: () => void; summary?: string | undefined }) {
  const video = rulesVideos[`./rules-video/${language}.mp4`];
  const videoPlayer = useRef<HTMLVideoElement>(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const stopVideo = () => videoPlayer.current?.pause();
  return <Dialog title={t('help')} closeLabel={t('close')} close={gate ? undefined : close}>
    {summary && <p className="small">{summary}</p>}
    <RulesWalkthrough key={language} t={t} language={language} suspended={videoPlaying} onStart={stopVideo} />
    {video && <details className="rules-option rules-video" onToggle={(event) => {
      if (!event.currentTarget.open) stopVideo();
    }}>
      <summary>{t('rulesFilm')}</summary>
      <video ref={videoPlayer} src={video} aria-label={t('rulesFilm')} controls playsInline preload="none"
        onPlay={() => setVideoPlaying(true)} onPause={() => setVideoPlaying(false)} onEnded={() => setVideoPlaying(false)} />
    </details>}
    <details className="rules-option">
      <summary>{t('rulesText')}</summary>
      <ol className="written-rules">{captions.map((caption) => <li key={caption}>{t(caption)}</li>)}</ol>
    </details>
    <p className="small">{t('source')}</p>
    {gate && <button className="primary full" onClick={close}>{t('rulesReady')}</button>}
  </Dialog>;
}

const volumeKey = 'timebudget.rules.volume';

function readVolume() {
  try {
    const value = Number(localStorage.getItem(volumeKey) ?? 100);
    if (Number.isFinite(value) && value >= 0 && value <= 100) return value;
  } catch { /* Playback still works when storage is disabled. */ }
  return 100;
}

export function RulesWalkthrough({ t, language, instrument = false, suspended = false, onStart }: {
  t: Translate; language: Language; instrument?: boolean; suspended?: boolean; onStart?: () => void;
}) {
  const [scene, setScene] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [volume, setVolume] = useState(readVolume);
  const [muted, setMuted] = useState(false);
  const [hasPreviewAudio, setHasPreviewAudio] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const playback = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const deadline = useRef(0);
  const remaining = useRef<number | undefined>(undefined);
  const bundledAudio = audioFiles[`./narration/${language}/s1.mp3`];
  const audioUrl = (index: number) => audioFiles[`./narration/${language}/s${index + 1}.mp3`]
    ?? (hasPreviewAudio ? `/rules/en/s${index + 1}.wav` : undefined);
  const firstClip = audioUrl(0);
  const silenced = muted || volume === 0;

  useEffect(() => {
    if (!import.meta.env.DEV || language !== 'en' || bundledAudio) return;
    const request = new AbortController();
    void fetch('/rules/en/s1.wav', { method: 'HEAD', signal: request.signal }).then((response) => {
      if (response.ok && response.headers.get('content-type')?.startsWith('audio/')) setHasPreviewAudio(true);
    }).catch(() => undefined);
    return () => request.abort();
  }, [bundledAudio, language]);

  const pause = useCallback(() => {
    playback.current++;
    if (timer.current !== undefined) remaining.current = Math.max(0, deadline.current - performance.now());
    clearTimeout(timer.current);
    timer.current = undefined;
    audio.current?.pause();
    setPlaying(false);
  }, []);

  useEffect(() => { if (suspended) pause(); }, [pause, suspended]);

  useEffect(() => {
    if (audio.current) {
      audio.current.volume = volume / 100;
      audio.current.muted = muted;
    }
  }, [firstClip, volume, muted]);

  useEffect(() => {
    const sound = audio.current;
    return () => {
      playback.current++;
      clearTimeout(timer.current);
      if (sound) {
        sound.onended = null;
        sound.onerror = null;
        sound.pause();
      }
    };
  }, []);

  function start(index: number, { delay, restart = false }: { delay?: number | undefined; restart?: boolean } = {}) {
    clearTimeout(timer.current);
    timer.current = undefined;
    const run = ++playback.current;
    const caption = captions[index];
    if (!caption) {
      setPlaying(false);
      setEnded(true);
      return;
    }
    setScene(index);
    setPlaying(true);
    setEnded(false);
    const next = () => { if (playback.current === run) start(index + 1); };
    const fallback = () => {
      if (playback.current !== run || timer.current !== undefined) return;
      const duration = delay ?? Math.max(2800, t(caption).length * 65);
      deadline.current = performance.now() + duration;
      timer.current = window.setTimeout(next, duration);
    };
    const sound = audio.current;
    const url = audioUrl(index);
    if (sound && url) {
      sound.onended = next;
      sound.onerror = fallback;
      if (sound.getAttribute('src') !== url) sound.src = url;
      else if (restart || sound.ended || ended) sound.currentTime = 0;
      void sound.play().catch(fallback);
    } else fallback();
  }

  function toggle() {
    if (playing) { pause(); return; }
    onStart?.();
    const delay = remaining.current;
    remaining.current = undefined;
    start(ended ? 0 : scene, { delay });
  }

  function goToSection(index: number) {
    onStart?.();
    remaining.current = undefined;
    start(index, { restart: true });
  }

  function changeVolume(value: number) {
    setVolume(value);
    setMuted(false);
    try { localStorage.setItem(volumeKey, String(value)); } catch { /* The current control still works. */ }
  }

  const playLabel = t(playing ? 'pause' : ended ? 'restart' : 'video');
  const soundLabel = t(silenced ? 'unmuteRules' : 'muteRules');
  const volumeLabel = t('rulesVolume');
  const caption = captions[scene] ?? captions[0];
  const visual = scenes[caption];
  return <div className={`walkthrough ${instrument ? 'hero-instrument' : 'lesson'}`} lang={language} data-playing={playing}>
    {firstClip && <audio ref={audio} src={firstClip} preload="auto" />}
    <div className="instrument-top"><span>{t('demo')}</span><span aria-hidden="true">{scene + 1} / {captions.length}</span></div>
    <div className="playback-controls">
      <button type="button" className="primary playback-button" onClick={toggle}>
        <span aria-hidden="true">{playing ? 'Ⅱ' : ended ? '↻' : '▶'}</span><span>{playLabel}</span>
      </button>
      {firstClip && <div className="playback-audio">
        <button type="button" className="icon-button" aria-label={soundLabel} title={soundLabel}
          onClick={() => { if (volume === 0) changeVolume(100); else setMuted(!muted); }}>
          <span aria-hidden="true">{silenced ? '🔇' : '🔊'}</span>
        </button>
        <input type="range" min="0" max="100" step="1" value={silenced ? 0 : volume} aria-label={volumeLabel} title={volumeLabel}
          onChange={(event) => changeVolume(event.currentTarget.valueAsNumber)} />
      </div>}
    </div>
    <div className="instrument-stage" aria-hidden="true">
      <div className="instrument-center">
        <div className="dial-marks" />
        <div className="dial-arc" />
        <div className="dial-sweep" key={caption} style={{ '--angle': `${visual.angle}deg` } as CSSProperties} />
        <div className="dial-core">
          <div className="dial-readout" key={caption}><b>{visual.mark}</b><span>{t(visual.label)}</span></div>
        </div>
      </div>
    </div>
    <div className="rules-caption" aria-live="polite" aria-atomic="true"><p key={caption}>{t(caption)}</p></div>
    <div className="instrument-foot">
      <div className="scene-track" role="group" aria-label={t('rulesSections')} style={{ '--count': captions.length } as CSSProperties}>
        {captions.map((key, index) => {
          const label = t('rulesSection', { section: index + 1, caption: t(key) });
          return <button key={key} type="button" aria-current={index === scene ? 'step' : undefined}
            aria-label={label} title={label} onClick={() => goToSection(index)}>{index + 1}</button>;
        })}
      </div>
    </div>
  </div>;
}
