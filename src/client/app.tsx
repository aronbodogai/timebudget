import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { languages, type Language } from '../shared/game';
import { languageNames, translator, type Translate } from '../shared/i18n';
import type { Viewer } from '../shared/projection';
import { roomCode, token, type ErrorCode, type Session } from '../shared/protocol';
import { RoomScreen } from './room-screen';
import { RulesDialog, RulesWalkthrough } from './rules';
import { TvApproval, TvPairing } from './tv-pairing';
import pkg from '../../package.json';

const repo = 'https://github.com/aronbodogai/timebudget';
type HostMode = 'player' | 'spectator';
type RoomBookmark = { code: string; role: HostMode };
type EnterRoom = (session: Session, role?: Viewer['role'], created?: boolean) => void;
const roomEntry = {
  player: { path: '/', storage: 'seat' },
  spectator: { path: '/watch', storage: 'watch-seat' },
  tv: { path: '/tv', storage: 'tv-seat' },
};

function currentRoute(): { code: string; role: Viewer['role']; approval: string | null } {
  const query = new URLSearchParams(location.search);
  const code = roomCode.safeParse(query.get('room')?.toUpperCase()).data ?? '';
  const path = location.pathname.replace(/\/$/, '');
  const role = path === roomEntry.tv.path ? 'tv' : path === roomEntry.spectator.path ? 'spectator' : 'player';
  const approval = role === 'tv' ? token.safeParse(query.get('approve')).data ?? null : null;
  return { code, role, approval };
}

const seatKey = (code: string, role: Viewer['role']) => `${roomEntry[role].storage}.${code}`;

function read(key: string) {
  try { return localStorage.getItem(`timebudget.${key}`); } catch { return null; }
}

function save(key: string, value: string) {
  try { localStorage.setItem(`timebudget.${key}`, value); } catch { /* The game still works in this tab. */ }
}

function readBookmark(): RoomBookmark | null {
  const [modeOrCode, taggedCode] = (read('last') ?? '').split(':');
  const code = roomCode.safeParse(taggedCode ?? modeOrCode).data;
  return code ? { code, role: modeOrCode === 'spectator' ? 'spectator' : 'player' } : null;
}

function sessionFor({ code, role, approval }: ReturnType<typeof currentRoute>): Session | null {
  const saved = !approval && code && read(seatKey(code, role));
  return saved ? { code, token: saved } : null;
}

const startingLanguage = () => languages.find((language) => language === (read('language') ?? navigator.language.split('-')[0])) ?? 'en';

export function App() {
  const [language, setLanguage] = useState<Language>(startingLanguage);
  const [route, setRoute] = useState(currentRoute);
  const [session, setSession] = useState(() => sessionFor(route));
  const [last, setLast] = useState(readBookmark);
  const [theme, setTheme] = useState(() => read('theme') ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [help, setHelp] = useState(false);
  const [issue, setIssue] = useState<ErrorCode | null>(null);
  const t = useMemo(() => translator(language), [language]);

  useEffect(() => { document.documentElement.lang = language; document.title = t('app'); }, [language, t]);
  useEffect(() => { document.documentElement.dataset.theme = theme; save('theme', theme); }, [theme]);
  useEffect(() => {
    const pop = () => {
      const next = currentRoute();
      setRoute(next);
      setSession(sessionFor(next));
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
    setRoute(currentRoute());
    setIssue(null);
  };
  const enter = useCallback<EnterRoom>((next, role = 'player', created = false) => {
    save(seatKey(next.code, role), next.token);
    if (role !== 'tv' && (role === 'player' || created)) {
      save('last', `${role}:${next.code}`);
      setLast({ code: next.code, role });
    }
    const url = new URL(roomEntry[role].path, location.href);
    url.searchParams.set('room', next.code);
    if (url.href !== location.href) history.pushState(null, '', url);
    setRoute({ code: next.code, role, approval: null });
    setSession(next);
    setIssue(null);
  }, []);
  const hostToken = route.approval && last && read(seatKey(last.code, last.role));
  const approvalHost = last && hostToken ? { code: last.code, token: hostToken, roomUrl: `${roomEntry[last.role].path}?room=${last.code}` } : null;

  return <div className="shell">
    <a className="skip-link" href="#main">{t('skipLink')}</a>
    <header className="site-header">
      <a className="wordmark" href="/" onClick={(event) => { event.preventDefault(); goHome(); }}><i aria-hidden="true" />{t('app')}</a>
      <div className="preferences">
        <button className="text-button help" onClick={() => setHelp(true)}>{t('help')}</button>
        <label className="language-control">
          <span className="sr-only">{t('language')}</span>
          <select value={language} onChange={(event) => {
            const next = event.target.value as Language;
            setLanguage(next); save('language', next);
          }}>{languages.map((item) => <option key={item} value={item} lang={item}>{languageNames[item]}</option>)}</select>
        </label>
        <button className="icon-button" aria-label={t(theme === 'dark' ? 'light' : 'dark')} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          <span aria-hidden="true">{theme === 'dark' ? '☼' : '☾'}</span>
        </button>
      </div>
    </header>
    {route.approval ? <TvApproval key={route.approval} t={t} id={route.approval} host={approvalHost} />
      : session ? <RoomScreen key={`${route.role}:${session.code}`} session={session} t={t} language={language} onLeave={goHome} onError={setIssue} />
      : <Home key={`${route.role}:${route.code}`} t={t} language={language} invited={route.code} entryRole={route.role} last={last} walkthroughPaused={help} onEnter={enter} onError={setIssue} />}
    <footer className="site-footer">
      <a href={repo} aria-label={t('repo')}><span className="repo-icon" aria-hidden="true">⌘</span>{t('repo')}</a>
      <div className="footer-credits"><span>{t('rulesNarrationTitle')}</span><span>{t('codedBy')}</span></div>
      <span>{t('version', { version: pkg.version })}</span>
    </footer>
    {help && <RulesDialog t={t} language={language} gate={false} close={() => setHelp(false)} />}
    {issue && <div className="toast" role="alert"><span>{t(`errors.${issue}`)}</span><button className="icon-button" aria-label={t('close')} onClick={() => setIssue(null)}>×</button></div>}
  </div>;
}

function Home({ t, language, invited, entryRole, last, walkthroughPaused, onEnter, onError }: {
  t: Translate; language: Language; invited: string; entryRole: Viewer['role']; last: RoomBookmark | null; walkthroughPaused: boolean; onEnter: EnterRoom; onError: (code: ErrorCode) => void;
}) {
  const viewerOnly = entryRole !== 'player';
  const [mode, setMode] = useState<'create' | 'join'>(invited || viewerOnly ? 'join' : 'create');
  const [name, setName] = useState(() => read('name') ?? '');
  const [code, setCode] = useState(invited);
  const [role, setRole] = useState(entryRole);
  const [hostMode, setHostMode] = useState<HostMode>('player');
  const [pairing, setPairing] = useState('');
  const [loading, setLoading] = useState(false);
  const oldToken = !viewerOnly && last && read(seatKey(last.code, last.role));
  const playing = (mode === 'create' ? hostMode : role) === 'player';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const joining = mode === 'join';
    const known = joining && role !== 'tv' && read(seatKey(code, role));
    if (known) { onEnter({ code, token: known }, role); return; }
    setLoading(true);
    const url = joining ? `/api/rooms/${encodeURIComponent(code)}/join` : '/api/rooms';
    const data = joining ? { name: role === 'player' ? name : t(role === 'tv' ? 'tv' : 'watch'), role, ...(role === 'tv' ? { pairing } : {}) }
      : { language, agentsAllowed: false, ...(hostMode === 'player' ? { name } : { role: hostMode }) };
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const output = await res.json() as { ok: true; data: Session } | { ok: false; code: ErrorCode };
      if (output.ok) {
        if (playing) save('name', name.trim());
        onEnter(output.data, joining ? role : hostMode, !joining);
      }
      else onError(output.code);
    } catch { onError('offline'); }
    finally { setLoading(false); }
  }

  return <main className={viewerOnly ? 'viewer-entry' : 'landing'} id="main">
    <section className="home-copy">
      {viewerOnly ? <>
        <h1>{t(entryRole === 'tv' ? 'tv' : 'watch')}</h1>
        {entryRole === 'tv' && <>
          <TvPairing t={t} onEnter={onEnter} />
          <p className="lede">{t('tvEntryHint')}</p>
        </>}
      </> : <>
        <p className="eyebrow"><span aria-hidden="true" />{t('eyebrow')}</p>
        <h1>{t('headline')}</h1>
        <p className="lede">{t('intro')}</p>
        <dl className="facts">
          <div><dd>19</dd><dt>{t('roundsLabel')}</dt></div>
          <div><dd>10:00</dd><dt>{t('bankLabel')}</dt></div>
          <div><dd>2–16</dd><dt>{t('playersLabel')}</dt></div>
        </dl>
      </>}
      <div className="entry-form">
        {!viewerOnly && <div className="segmented" aria-label={t('enterRoom')}>
          <button type="button" aria-pressed={mode === 'create'} onClick={() => setMode('create')}>{t('create')}</button>
          <button type="button" aria-pressed={mode === 'join'} onClick={() => setMode('join')}>{t('join')}</button>
        </div>}
        <form onSubmit={submit}>
          {mode === 'create' && <label>{t('hostMode')}<select value={hostMode} onChange={(event) => setHostMode(event.currentTarget.value === 'spectator' ? 'spectator' : 'player')}>
            <option value="player">{t('hostPlay')}</option><option value="spectator">{t('hostObserver')}</option>
          </select></label>}
          {mode === 'join' && <div className={viewerOnly ? undefined : 'join-fields'}>
            <label>{t('code')}<input value={code} autoCapitalize="characters" spellCheck={false} required maxLength={5} minLength={5}
              onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, ''))} /></label>
            {!viewerOnly && <label>{t('joinAs')}<select value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
              <option value="player">{t('play')}</option><option value="spectator">{t('watch')}</option><option value="tv">{t('tv')}</option>
            </select></label>}
          </div>}
          {playing && <label>{t('name')}<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="nickname" placeholder={t('nameHint')} maxLength={24} required /></label>}
          {mode === 'join' && role === 'tv' && <label>{t('tvCode')}<input value={pairing} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required onChange={(event) => setPairing(event.target.value.replace(/\D/g, ''))} /></label>}
          <button className="primary full" type="submit" disabled={loading}>{t(mode === 'create' ? 'createAction' : 'joinAction')}<span aria-hidden="true">＋</span></button>
        </form>
      </div>
      {last && oldToken && <button className="text-button resume" onClick={() => onEnter({ code: last.code, token: oldToken }, last.role)}>{t('resume', { code: last.code })}</button>}
    </section>
    {!viewerOnly && <RulesWalkthrough key={language} t={t} language={language} instrument suspended={walkthroughPaused} />}
  </main>;
}
