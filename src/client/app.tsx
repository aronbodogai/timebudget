import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { languages, rules, type Language } from '../shared/game';
import { languageNames, translator, type Translate } from '../shared/i18n';
import { roomCode, type ErrorCode, type Session } from '../shared/protocol';
import { RoomScreen } from './room-screen';
import { RulesDialog } from './rules';
import pkg from '../../package.json';

const repo = 'https://github.com/aronbodogai/timebudget';
const currentCode = () => roomCode.safeParse(new URLSearchParams(location.search).get('room')?.toUpperCase()).data ?? '';

function read(key: string) {
  try { return localStorage.getItem(`timebudget.${key}`); } catch { return null; }
}

function save(key: string, value: string) {
  try { localStorage.setItem(`timebudget.${key}`, value); } catch { /* The game still works in this tab. */ }
}

function initialSession(): Session | null {
  const code = currentCode();
  const token = code && read(`seat.${code}`);
  return token ? { code, token } : null;
}

const startingLanguage = () => languages.find((language) => language === (read('language') ?? navigator.language.split('-')[0])) ?? 'en';

export function App() {
  const [language, setLanguage] = useState<Language>(startingLanguage);
  const [roomLanguage, setRoomLanguage] = useState<Language | null>(null);
  const [session, setSession] = useState(initialSession);
  const [invited, setInvited] = useState(currentCode);
  const [last, setLast] = useState(() => read('last') ?? '');
  const [theme, setTheme] = useState(() => read('theme') ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [help, setHelp] = useState(false);
  const [issue, setIssue] = useState<ErrorCode | null>(null);
  const locale = roomLanguage ?? language;
  const t = useMemo(() => translator(locale), [locale]);

  useEffect(() => { document.documentElement.lang = locale; document.title = t('app'); }, [locale, t]);
  useEffect(() => { document.documentElement.dataset.theme = theme; save('theme', theme); }, [theme]);
  useEffect(() => {
    const pop = () => {
      setRoomLanguage(null);
      setInvited(currentCode());
      setSession(initialSession());
    };
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, []);
  useEffect(() => {
    const error = () => {
      console.error(JSON.stringify({ event: 'client_error', code: 'internal', room: session?.code }));
      setIssue('internal');
    };
    addEventListener('error', error);
    addEventListener('unhandledrejection', error);
    return () => { removeEventListener('error', error); removeEventListener('unhandledrejection', error); };
  }, [session]);
  useEffect(() => {
    if (!issue) return;
    const timer = setTimeout(() => setIssue(null), 6500);
    return () => clearTimeout(timer);
  }, [issue]);

  const goHome = () => {
    history.pushState(null, '', '/');
    setSession(null);
    setRoomLanguage(null);
    setInvited('');
    setIssue(null);
  };
  const enter = (next: Session) => {
    save(`seat.${next.code}`, next.token);
    save('last', next.code);
    setLast(next.code);
    const url = new URL('/', location.href);
    url.searchParams.set('room', next.code);
    if (url.href !== location.href) history.pushState(null, '', url);
    setSession(next);
    setIssue(null);
  };

  return <div className="shell">
    <a className="skip-link" href="#main">{t('skipLink')}</a>
    <header className="site-header">
      <a className="wordmark" href="/" onClick={(event) => { event.preventDefault(); goHome(); }}><i aria-hidden="true" />{t('app')}</a>
      <div className="preferences">
        <button className="text-button help" onClick={() => setHelp(true)}>{t('help')}</button>
        <label className="language-control">
          <span className="sr-only">{t('language')}</span>
          <select value={locale} disabled={roomLanguage !== null} onChange={(event) => {
            const next = event.target.value as Language;
            setLanguage(next); save('language', next);
          }}>{languages.map((item) => <option key={item} value={item} lang={item}>{languageNames[item]}</option>)}</select>
        </label>
        <button className="icon-button" aria-label={t(theme === 'dark' ? 'light' : 'dark')} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          <span aria-hidden="true">{theme === 'dark' ? '☼' : '☾'}</span>
        </button>
      </div>
    </header>
    {session ? <RoomScreen key={session.code} session={session} t={t} language={locale} onLanguage={setRoomLanguage} onLeave={goHome} onError={setIssue} />
      : <Home key={invited} t={t} language={language} invited={invited} last={last} onEnter={enter} onError={setIssue} />}
    <footer className="site-footer"><a href={repo} aria-label={t('repo')}><span className="repo-icon" aria-hidden="true">⌘</span>{t('repo')}</a><span>{t('version', { version: pkg.version })}</span></footer>
    {help && <RulesDialog t={t} language={locale} gate={false} close={() => setHelp(false)} />}
    {issue && <div className="toast" role="alert"><span>{t(`errors.${issue}`)}</span><button className="icon-button" aria-label={t('close')} onClick={() => setIssue(null)}>×</button></div>}
  </div>;
}

function Home({ t, language, invited, last, onEnter, onError }: {
  t: Translate; language: Language; invited: string; last: string; onEnter: (session: Session) => void; onError: (code: ErrorCode) => void;
}) {
  const [mode, setMode] = useState<'create' | 'join'>(invited ? 'join' : 'create');
  const [name, setName] = useState(() => read('name') ?? '');
  const [code, setCode] = useState(invited);
  const [role, setRole] = useState<'player' | 'spectator' | 'tv'>('player');
  const [pairing, setPairing] = useState('');
  const [loading, setLoading] = useState(false);
  const oldToken = last && read(`seat.${last}`);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const joining = mode === 'join';
    const known = joining && role === 'player' && read(`seat.${code}`);
    if (known) { onEnter({ code, token: known }); return; }
    setLoading(true);
    const url = joining ? `/api/rooms/${encodeURIComponent(code)}/join` : '/api/rooms';
    const data = joining ? { name: role === 'player' ? name : t(role === 'tv' ? 'tv' : 'watch'), role, ...(role === 'tv' ? { pairing } : {}) }
      : { name, language, agentsAllowed: false };
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const output = await res.json() as { ok: true; data: Session } | { ok: false; code: ErrorCode };
      if (output.ok) { if (role === 'player' || !joining) save('name', name.trim()); onEnter(output.data); }
      else onError(output.code);
    } catch { onError('offline'); }
    finally { setLoading(false); }
  }

  return <main className="landing" id="main">
    <section className="home-copy">
      <p className="eyebrow"><span aria-hidden="true" />{t('eyebrow')}</p>
      <h1>{t('headline')}</h1>
      <p className="lede">{t('intro')}</p>
      <dl className="facts">
        <div><dd>19</dd><dt>{t('roundsLabel')}</dt></div>
        <div><dd>10:00</dd><dt>{t('bankLabel')}</dt></div>
        <div><dd>2–16</dd><dt>{t('playersLabel')}</dt></div>
      </dl>
      <div className="entry-form">
        <div className="segmented" aria-label={t('enterRoom')}>
          <button type="button" aria-pressed={mode === 'create'} onClick={() => setMode('create')}>{t('create')}</button>
          <button type="button" aria-pressed={mode === 'join'} onClick={() => setMode('join')}>{t('join')}</button>
        </div>
        <form onSubmit={submit}>
          {mode === 'join' && <div className="join-fields">
            <label>{t('code')}<input value={code} autoCapitalize="characters" spellCheck={false} required maxLength={5} minLength={5}
              onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, ''))} /></label>
            <label>{t('joinAs')}<select value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
              <option value="player">{t('play')}</option><option value="spectator">{t('watch')}</option><option value="tv">{t('tv')}</option>
            </select></label>
          </div>}
          {(mode === 'create' || role === 'player') && <label>{t('name')}<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="nickname" placeholder={t('nameHint')} maxLength={24} required /></label>}
          {mode === 'join' && role === 'tv' && <label>{t('tvCode')}<input value={pairing} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required onChange={(event) => setPairing(event.target.value.replace(/\D/g, ''))} /></label>}
          <button className="primary full" type="submit" disabled={loading}>{t(mode === 'create' ? 'createAction' : 'joinAction')}<span aria-hidden="true">＋</span></button>
        </form>
      </div>
      {oldToken && <button className="text-button resume" onClick={() => onEnter({ code: last, token: oldToken })}>{t('resume', { code: last })}</button>}
    </section>
    <div className="hero-instrument" aria-hidden="true">
      <div className="instrument-grid" />
      <div className="instrument-top"><span>{t('demo')}</span></div>
      <div className="instrument-center">
        <div className="dial-orbit dial-orbit-outer" /><div className="dial-orbit dial-orbit-inner" />
        <div className="dial-marks" /><div className="dial-arc" /><div className="dial-axis" />
        <div className="dial-core"><span>{t('bankLabel')}</span><b>10:00</b><i /></div>
      </div>
      <div className="instrument-foot"><div className="round-track" style={{ '--count': rules.rounds } as React.CSSProperties}>
        {Array.from({ length: rules.rounds }, (_, index) => <i key={index} className={index === 0 ? 'current' : ''} />)}
      </div><div><span>01</span><span>19</span></div></div>
    </div>
  </main>;
}
