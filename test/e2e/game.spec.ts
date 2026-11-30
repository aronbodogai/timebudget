import { expect, test, type Page } from '@playwright/test';
import type { RoundSpending, ServerMessage } from '../../src/shared/protocol';

function track(page: Page) {
  const frames: ServerMessage[] = [];
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/api/rooms/')) return;
    socket.on('framereceived', ({ payload }) => frames.push(JSON.parse(payload.toString()) as ServerMessage));
  });
  return frames;
}

async function hold(page: Page) {
  const bid = page.locator('.bid-button');
  await expect(bid).toBeEnabled();
  const point = await bid.evaluate((button) => {
    button.scrollIntoView({ block: 'nearest' });
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await expect(page.locator('.bid-button')).toHaveAttribute('data-state', 'held');
}

test('keeps the Time Bank controls visible and jumps to the selected narration section', async ({ page }) => {
  await page.goto('/');
  const bank = page.locator('.hero-instrument');
  await expect(bank).toBeVisible();
  for (const width of [360, 641, 806, 821, 1024]) {
    await page.setViewportSize({ width, height: 621 });
    expect(await bank.evaluate((panel) => {
      const bounds = panel.getBoundingClientRect();
      const dial = panel.querySelector('.instrument-center')!.getBoundingClientRect();
      const footer = panel.querySelector('.instrument-foot')!.getBoundingClientRect();
      const controls = panel.querySelector('.playback-controls')!.getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth && controls.bottom <= dial.top && footer.bottom <= bounds.bottom;
    }), `Time Bank fits at ${width}px`).toBe(true);
  }
  const footer = page.getByRole('contentinfo');
  await expect(footer.getByText('Rules narration · elevenlabs.io')).toBeVisible();
  await expect(footer.getByText('This site was coded by Sol 6.2')).toBeVisible();
  const play = bank.getByRole('button', { name: 'Play rules walkthrough' });
  const pause = bank.getByRole('button', { name: 'Pause rules walkthrough' });
  const audio = bank.locator('audio');
  await expect(play).toContainText('Play rules walkthrough');
  await play.click();
  await expect(pause).toContainText('Pause rules walkthrough');
  await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(0);
  await pause.click();
  await expect(audio).toHaveJSProperty('paused', true);
  const volume = bank.getByRole('slider', { name: 'Rules narration volume' });
  await volume.fill('37');
  await expect(audio).toHaveJSProperty('volume', 0.37);
  await bank.getByRole('button', { name: 'Mute rules narration' }).click();
  await expect(audio).toHaveJSProperty('muted', true);
  await bank.getByRole('button', { name: 'Unmute rules narration' }).click();
  await expect(volume).toHaveValue('37');
  const sections = bank.getByRole('group', { name: 'Rules walkthrough sections' });
  await expect(sections.getByRole('button')).toHaveCount(10);
  await expect(sections).toHaveText('');
  const sectionSix = sections.getByRole('button', { name: /^Section 6\./ });
  await sectionSix.click();
  await expect(sectionSix).toHaveAttribute('aria-current', 'step');
  await expect(bank.locator('.rules-caption')).toHaveText('Keep holding to begin spending time from your bank.');
  await expect(audio).toHaveAttribute('src', /\/s6\.mp3/);
  await expect(audio).toHaveJSProperty('paused', false);
  const sectionThree = sections.getByRole('button', { name: /^Section 3\./ });
  await sectionThree.press('Enter');
  await expect(sectionThree).toHaveAttribute('aria-current', 'step');
  await expect(bank.locator('.rules-caption')).toHaveText('The default auction has nineteen rounds.');
  await expect(audio).toHaveAttribute('src', /\/s3\.mp3/);
  await page.getByRole('button', { name: 'How to play' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('video')).toHaveCount(0);
  await expect(audio).toHaveJSProperty('paused', true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const finalStandings = 'The player with the most victory tokens wins the game. The player with the fewest is eliminated.';
  const sectionNine = dialog.getByRole('button', { name: /^Section 9\./ });
  await sectionNine.click();
  await expect(sectionNine).toHaveAttribute('aria-current', 'step');
  await expect(dialog.locator('.rules-caption')).toHaveText(finalStandings);
  await expect(dialog.locator('audio')).toHaveAttribute('src', /\/s9\.mp3/);
  await expect(dialog.locator('.dial-sweep')).toHaveCSS('animation-name', 'none');
  await dialog.getByText('Read all rules', { exact: true }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(10);
  await expect(dialog.getByRole('listitem').nth(8)).toHaveText(finalStandings);
  await page.keyboard.press('Escape');
  await expect(bank.getByRole('button', { name: 'Play rules walkthrough' })).toBeVisible();
});

test('plays all nineteen rounds on phone with guests, an observer, and a TV', async ({ browser, page: host }) => {
  test.setTimeout(120_000);
  const firstContext = await browser.newContext({ viewport: { width: 360, height: 820 }, hasTouch: true, locale: 'en' });
  const secondContext = await browser.newContext({ viewport: { width: 375, height: 820 }, hasTouch: true, locale: 'ko' });
  const tvContext = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'hu' });
  const [first, second, tv, observer] = await Promise.all([firstContext.newPage(), secondContext.newPage(), tvContext.newPage(), firstContext.newPage()]);
  const firstStream = track(first);
  const observerStream = track(observer);
  const streams = [track(host), firstStream, track(second), track(tv), observerStream];
  const consoleErrors: string[] = [];
  for (const page of [host, first, second, tv, observer]) page.on('pageerror', (error) => consoleErrors.push(error.message));
  try {
    await host.goto('/');
    if (process.env.UI_REVIEW) await host.screenshot({ path: 'test-results/timebudget-desktop.png' });
    await host.getByLabel('Display name').fill('Alex');
    await host.getByRole('button', { name: 'Create room' }).click();
    await host.getByRole('button', { name: 'I’m ready' }).click();
    await expect(host.locator('.host-controls').getByRole('combobox')).toHaveCount(0);
    const url = host.url();
    const code = new URL(url).searchParams.get('room')!;
    const invite = host.getByRole('button', { name: 'Invite players' });
    await invite.press('Enter');
    await expect(host.getByRole('img', { name: /QR code/ })).toBeVisible();
    await host.keyboard.press('Escape');
    await expect(host.getByRole('dialog')).toHaveCount(0);
    await expect(invite).toBeFocused();
    await host.getByRole('button', { name: 'Pair a TV' }).click();
    const pairing = host.getByRole('dialog').getByText(/^[0-9]{6}$/);
    await expect(pairing).toBeVisible();
    const pairCode = (await pairing.textContent())!;
    await host.getByRole('button', { name: 'Close' }).click();
    await Promise.all([
      (async () => {
        await first.goto(url);
        await first.getByLabel('Display name').fill('Mina');
        await first.getByRole('button', { name: 'Join room' }).click();
        await first.getByRole('button', { name: 'I’m ready' }).click();
      })(),
      (async () => {
        await second.goto(url);
        await second.getByLabel('표시 이름').fill('Sam');
        await second.getByRole('button', { name: '방 참가하기' }).click();
        await second.getByRole('button', { name: '준비됐어요' }).click();
      })(),
      (async () => {
        await tv.goto('/tv');
        await expect(tv.getByRole('heading', { name: 'TV-kijelző' })).toBeVisible();
        await expect(tv.getByLabel('Szobakód')).toHaveValue('');
        await tv.goto(`/tv?room=${code}`);
        await expect(tv.getByLabel('Szobakód')).toHaveValue(code);
        await tv.getByLabel('TV párosítási kódja').fill(pairCode);
        await tv.getByRole('button', { name: 'Csatlakozás a szobához' }).click();
        await expect(tv.locator('.tv-room')).toBeVisible();
        await expect(tv).toHaveURL(`/tv?room=${code}`);
        await tv.reload();
        await expect(tv.locator('.tv-room')).toBeVisible();
      })(),
    ]);
    await expect(tv.getByRole('heading', { name: 'Váró' })).toBeVisible();
    await expect(second.getByRole('heading', { name: '대기실' })).toBeVisible();
    const guestLanguage = second.locator('header').getByRole('combobox');
    await expect(guestLanguage).toHaveValue('ko');
    await guestLanguage.selectOption('hu');
    await expect(second.getByRole('heading', { name: 'Váró' })).toBeVisible();
    await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
    await second.reload();
    await expect(second.getByRole('heading', { name: 'Váró' })).toBeVisible();
    await guestLanguage.selectOption('ko');
    await expect(first.getByText('Mina', { exact: false })).toBeVisible();
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await host.getByRole('button', { name: 'Start game' }).click();
    const bid = first.getByRole('button', { name: 'Hold to bid' });
    await expect(bid).toBeEnabled();
    await expect(bid).toHaveText('Hold to bid');
    const spendingPath = `/api/rooms/${code}/spending`;
    const guestToken = await first.evaluate((room) => localStorage.getItem(`timebudget.seat.${room}`), code);
    expect(guestToken).toBeTruthy();
    const authorization = { Authorization: `Bearer ${guestToken}` };
    const [anonymousSpending, activeSpending] = await Promise.all([
      first.request.get(spendingPath), first.request.get(spendingPath, { headers: authorization }),
    ]);
    expect(anonymousSpending.status()).toBe(401);
    expect(activeSpending.status()).toBe(403);
    await expect(first.locator('.scoreboard').getByRole('columnheader', { name: 'Time left' })).toHaveCount(0);
    if (process.env.UI_REVIEW) await first.screenshot({ path: 'test-results/timebudget-phone.png' });
    await hold(first);
    await expect(host.locator('.entry-count')).toHaveCount(0);
    await Promise.all([hold(host), hold(second)]);
    await expect(host.locator('.entry-count')).toBeVisible();
    await Promise.all([host.mouse.up(), second.mouse.up()]);
    await expect(first.getByRole('button', { name: 'Release to stop' })).toBeVisible();
    // Hold beyond the entry boundary so the bid spends a measurable amount.
    await first.waitForTimeout(150);
    await first.mouse.up();
    await expect.poll(() => firstStream.some((frame) => frame.type === 'view'
      && frame.view.mine !== null && frame.view.history[0]?.winner === frame.view.mine.id)).toBe(true);
    await observer.goto(`/watch?room=${code}`);
    await expect(observer.getByLabel('Room code')).toHaveValue(code);
    await observer.getByRole('button', { name: 'Join room' }).click();
    await expect(observer.getByRole('columnheader', { name: 'Time left' })).toBeVisible();
    await expect(observer.getByRole('button', { name: 'Hold to bid' })).toHaveCount(0);
    await expect.poll(() => observerStream.some((frame) => frame.type === 'view'
      && frame.view.role === 'spectator'
      && frame.view.players.some((player) => player.name === 'Mina' && player.bank !== undefined && player.bank < 5000))).toBe(true);
    await observer.reload();
    await expect(observer.getByRole('columnheader', { name: 'Time left' })).toBeVisible();
    await expect(first.locator('.scoreboard').getByRole('columnheader', { name: 'Time left' })).toHaveCount(0);
    await expect(tv.locator('.scoreboard').getByRole('columnheader', { name: 'Hátralévő idő' })).toHaveCount(0);
    await second.reload();
    await expect(second.getByText('Sam', { exact: false })).toBeVisible();
    for (let round = 2; round <= 19; round++) {
      await expect(host.getByText(`Round ${round} of 19`)).toBeVisible();
      await Promise.all([hold(host), hold(first), hold(second)]);
      await expect(host.locator('.entry-count')).toBeVisible();
      await Promise.all([host.mouse.up(), first.mouse.up(), second.mouse.up()]);
    }
    await expect(tv.getByRole('heading', { name: 'Az aukció véget ért' })).toBeVisible({ timeout: 45_000 });
    await expect(first.locator('.scoreboard').getByRole('columnheader', { name: 'Time left' })).toBeVisible();
    const finished = firstStream.findLast((frame) => frame.type === 'view' && frame.view.status === 'finished');
    if (finished?.type !== 'view') throw new Error('Missing the finished room view');
    const finalView = finished.view;
    const winner = finalView.players.find(({ id }) => id === finalView.outcome?.piece);
    const eliminated = finalView.players.find(({ id }) => id === finalView.outcome?.eliminated);
    const outcomes = host.locator('.outcomes');
    await expect(outcomes.locator('dt')).toHaveText(['Winner', eliminated ? 'Eliminated' : 'No elimination']);
    await expect(outcomes.locator('dd')).toHaveText([winner?.name ?? 'Tie', eliminated?.name ?? 'Tie']);
    if (process.env.UI_REVIEW) await host.screenshot({ path: '.wrangler/ui-review/final-tie.png' });
    const history = host.getByRole('region', { name: 'Round by round' });
    await expect(history.getByRole('row')).toHaveCount(20);
    await expect(history.getByRole('row').nth(1)).toHaveText(/1\s*Mina\s*\+1/);
    for (const { round, winner: roundWinner, tied } of finalView.history) {
      const player = finalView.players.find(({ id }) => id === roundWinner);
      const row = history.getByRole('row').nth(round);
      await expect(row.getByRole('rowheader')).toHaveText(String(round));
      await expect(row.getByRole('cell')).toHaveText(player ? [player.name, '+1'] : [tied ? 'Tie' : 'No bid this round.', '0']);
    }
    const ranks = finalView.players.map(({ tokens, bank }) => String(
      finalView.players.findIndex((player) => player.tokens === tokens && player.bank === bank) + 1,
    ));
    await expect(host.locator('.final-standings tbody .position')).toHaveText(ranks);
    await expect(first.getByRole('region', { name: 'Round by round' }).getByRole('row')).toHaveCount(20);
    await expect(tv.getByRole('region', { name: 'Fordulóról fordulóra' }).getByRole('row')).toHaveCount(20);
    const spending = first.getByRole('region', { name: 'Time spent by round' });
    const mina = spending.getByRole('row').filter({ has: first.getByRole('rowheader', { name: /Mina/ }) });
    const minaSeat = finalView.players.find((player) => player.name === 'Mina');
    if (minaSeat?.bank === undefined) throw new Error('Missing final time bank for Mina');
    const finishedSpending = await first.request.get(spendingPath, { headers: authorization });
    expect(finishedSpending.ok()).toBe(true);
    const { data: rounds } = await finishedSpending.json() as { data: RoundSpending[] };
    const amounts = rounds.map(({ spent }) => spent[minaSeat.id] ?? 0);
    expect(amounts).toHaveLength(19);
    expect(amounts[0]).toBeGreaterThan(0);
    expect(amounts).toContain(0);
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(5000 - minaSeat.bank);
    const seconds = new Intl.NumberFormat('en', { style: 'unit', unit: 'second', unitDisplay: 'narrow', maximumFractionDigits: 3 });
    await expect(mina.getByRole('cell')).toHaveText([...amounts, 5000 - minaSeat.bank].map((ms) => seconds.format(ms / 1000)));
    await expect(spending.getByRole('columnheader', { name: 'Round 19' })).toHaveCount(1);
    await expect(observer.getByRole('table', { name: 'Time spent by round' })).toBeVisible();
    await expect(tv.getByRole('table', { name: 'Elköltött idő fordulónként' })).toBeVisible();
    expect(await first.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    const downloaded = host.waitForEvent('download');
    await host.getByRole('button', { name: 'Download replay' }).click();
    expect((await downloaded).suggestedFilename()).toMatch(/^timebudget-[A-Z2-9]{5}\.json$/);
    for (const frames of streams) {
      expect(frames.length).toBeGreaterThan(19);
      for (const frame of frames) {
        expect(JSON.stringify(frame)).not.toMatch(/"(?:bids|spent|seed|revealAt|botReleaseAt|hash|principal|credentials)":/);
        if (frame.type !== 'view') continue;
        if (frame.view.status !== 'finished') {
          expect(frame.view.players.every(({ bank }) => bank !== undefined)).toBe(frame.view.role === 'spectator');
          expect(frame.view.version).toMatch(/^\d+:(?:idle|held|out|done)?:(?:true|false)?$/);
        }
        if (frame.view.role !== 'player') expect(frame.view.mine).toBeNull();
      }
    }
    expect(consoleErrors).toEqual([]);
  } finally { await Promise.all([firstContext.close(), secondContext.close(), tvContext.close()]); }
});
