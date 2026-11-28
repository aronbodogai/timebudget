import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Language } from '../shared/game';
import { captions, type Translate } from '../shared/i18n';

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

const artwork = ['⌚', '10:00', '19', '●', '05', '09:58', '■', '◆', '♜', '≋'];
const rulesVideos = import.meta.glob<string>('./rules-video/*.mp4', { eager: true, import: 'default', query: '?url&no-inline' });

export function RulesDialog({ t, language, gate, close }: { t: Translate; language: Language; gate: boolean; close: () => void }) {
  const video = rulesVideos[`./rules-video/${language}.mp4`];
  const [scene, setScene] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const hasAudio = import.meta.env.DEV && language === 'en';
  const key = captions[scene] ?? captions[0];
  useEffect(() => {
    if (!playing) return;
    const next = () => {
      if (scene + 1 >= captions.length) { setPlaying(false); setEnded(true); }
      else setScene(scene + 1);
    };
    let timer: number | undefined;
    let active = true;
    const fallback = () => {
      if (active && timer === undefined) timer = window.setTimeout(next, Math.max(2800, t(key).length * 65));
    };
    const sound = audio.current;
    if (hasAudio && sound) {
      sound.addEventListener('ended', next);
      sound.addEventListener('error', fallback);
      void sound.play().catch(fallback);
    } else fallback();
    return () => {
      active = false;
      clearTimeout(timer);
      sound?.removeEventListener('ended', next);
      sound?.removeEventListener('error', fallback);
      sound?.pause();
    };
  }, [hasAudio, key, playing, scene, t]);
  return <Dialog title={t('help')} closeLabel={t('close')} close={gate ? undefined : close}>
    {video && <details className="rules-video" onToggle={(event) => {
      if (!event.currentTarget.open) event.currentTarget.querySelector('video')?.pause();
    }}>
      <summary>{t('rulesFilm')}</summary>
      <video src={video} aria-label={t('rulesFilm')} controls playsInline preload="none" />
    </details>}
    <div className="lesson" lang={language}>
      {hasAudio && <audio ref={audio} src={`/rules/en/s${scene + 1}.wav`} preload="none" />}
      <div className="lesson-art" aria-hidden="true">{artwork[scene]}</div>
      <p>{t(key)}</p>
      <button className="secondary" onClick={() => {
        if (ended) { setScene(0); setEnded(false); }
        setPlaying(!playing);
      }}>{t(playing ? 'pause' : ended ? 'restart' : 'video')}</button>
    </div>
    <ol className="written-rules">{captions.map((caption) => <li key={caption}>{t(caption)}</li>)}</ol>
    <p className="small">{t('source')}</p>
    {gate && <button className="primary full" onClick={close}>{t('rulesReady')}</button>}
  </Dialog>;
}
