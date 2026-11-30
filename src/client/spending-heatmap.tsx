import { useEffect, useState, type CSSProperties } from 'react';
import type { Language } from '../shared/game';
import type { Translate } from '../shared/i18n';
import type { RoomView } from '../shared/projection';
import type { RoundSpending, Session } from '../shared/protocol';

export function SpendingHeatmap({ session: { code, token }, view, t, language }: {
  session: Session; view: RoomView; t: Translate; language: Language;
}) {
  const [spending, setSpending] = useState<RoundSpending[] | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/rooms/${code}/spending`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: request.signal,
        });
        if (!response.ok) throw new Error('Spending request failed');
        const { data } = await response.json() as { data: RoundSpending[] };
        if (!request.signal.aborted) setSpending(data);
      } catch {
        if (!request.signal.aborted) setSpending('error');
      }
    }
    void load();
    return () => request.abort();
  }, [code, token, attempt]);

  const seconds = new Intl.NumberFormat(language, {
    style: 'unit', unit: 'second', unitDisplay: 'narrow', maximumFractionDigits: 3,
  });
  const format = (ms: number) => seconds.format(ms / 1000);
  const peak = Array.isArray(spending) ? Math.max(0, ...spending.flatMap(({ spent }) => Object.values(spent))) : 0;

  return <section className="spending-heatmap" aria-labelledby="spending-title">
    <div className="spending-header">
      <h2 id="spending-title">{t('spendingTitle')}</h2>
      {peak > 0 && <div className="spending-legend" aria-label={t('spendingScale')} role="group">
        <span>{format(0)}</span><i aria-hidden="true" /><span>{format(peak)}</span>
      </div>}
    </div>
    {spending === null ? <p className="small" role="status">{t('spendingLoading')}</p>
      : spending === 'error' ? <div className="spending-error">
        <p className="small" role="alert">{t('spendingError')}</p>
        <button className="secondary" onClick={() => { setSpending(null); setAttempt((value) => value + 1); }}>{t('tryAgain')}</button>
      </div> : <div className="spending-scroll" tabIndex={0} role="group" aria-labelledby="spending-title">
        <table aria-labelledby="spending-title">
          <thead><tr>
            <th scope="col">{t('tablePlayer')}</th>
            {spending.map(({ round }) => <th scope="col" key={round}>{t('spendingRound', { round })}</th>)}
            <th scope="col">{t('spendingTotal')}</th>
          </tr></thead>
          <tbody>{view.players.map((player) => {
            const amounts = spending.map(({ round, spent }) => ({ round, amount: spent[player.id] ?? 0 }));
            return <tr key={player.id}>
              <th scope="row" className="player-name">{player.name}{player.id === view.mine?.id && <small>{t('you')}</small>}</th>
              {amounts.map(({ round, amount }) => {
                const heat = amount > 0 ? 10 + 28 * Math.sqrt(amount / peak) : 0;
                return <td key={round} className="spending-cell" data-positive={amount > 0}
                  style={{ '--heat': `${heat}%` } as CSSProperties}>{format(amount)}</td>;
              })}
              <td className="spending-total">{format(amounts.reduce((sum, { amount }) => sum + amount, 0))}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
  </section>;
}
