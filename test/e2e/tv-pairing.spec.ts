import { expect, test } from '@playwright/test';

test('an observer hosts an auction and approves a TV from its QR code', async ({ browser, page: host }) => {
  const tv = await browser.newPage({ viewport: { width: 1280, height: 880 }, locale: 'en' });
  const guest = await browser.newPage({ viewport: { width: 360, height: 820 }, locale: 'en' });
  const phone = await host.context().newPage();
  try {
    await phone.setViewportSize({ width: 390, height: 780 });
    await host.goto('/');
    await host.getByLabel('Host mode').selectOption({ label: 'Host as observer' });
    await expect(host.getByLabel('Display name')).toHaveCount(0);
    await host.getByRole('button', { name: 'Create room' }).click();
    await expect(host.getByText('Hosting as observer')).toBeVisible();
    const room = new URL(host.url()).searchParams.get('room')!;
    await expect(host).toHaveURL(`/watch?room=${room}`);
    await expect(host.locator('.scoreboard tbody tr')).toHaveCount(0);
    await expect(host.getByRole('button', { name: 'Start game' })).toBeDisabled();
    await host.getByRole('button', { name: 'Leave this screen' }).click();
    await host.getByRole('button', { name: `Resume room ${room}` }).click();
    await host.reload();
    await expect(host.getByText('Hosting as observer')).toBeVisible();

    await tv.goto('/tv');
    const qr = tv.getByRole('link', { name: 'QR code for TV pairing' });
    await expect(qr.getByRole('img')).toBeVisible();
    await expect(tv.getByText('Waiting for the host to approve this TV.')).toBeVisible();
    if (process.env.UI_REVIEW) await tv.screenshot({ path: '.wrangler/ui-review/tv-qr.png' });
    await phone.goto((await qr.getAttribute('href'))!);
    await expect(phone.getByText(`Connect this TV to room ${room}?`)).toBeVisible();
    if (process.env.UI_REVIEW) await phone.screenshot({ path: '.wrangler/ui-review/phone-approval.png' });
    await phone.getByRole('button', { name: 'Approve TV' }).click();
    await expect(phone.getByText('TV approved. It will join automatically.')).toBeVisible();
    await expect(phone.getByRole('link', { name: 'Back to room' })).toHaveAttribute('href', `/watch?room=${room}`);
    await expect(tv.locator('.tv-room')).toBeVisible({ timeout: 10_000 });
    await expect(tv).toHaveURL(`/tv?room=${room}`);
    await tv.reload();
    await expect(tv.locator('.tv-room')).toBeVisible();

    await host.getByRole('button', { name: 'Invite players' }).click();
    const invite = await host.getByRole('dialog').getByRole('textbox').inputValue();
    await host.keyboard.press('Escape');
    await guest.goto(invite);
    await guest.getByLabel('Display name').fill('Guest');
    await guest.getByRole('button', { name: 'Join room' }).click();
    await guest.getByRole('button', { name: 'I’m ready' }).click();
    await host.getByRole('button', { name: 'Add bot' }).click();
    await expect(host.locator('.scoreboard').getByRole('rowheader')).toHaveText(['Guest', /Bot 1/]);
    await host.getByRole('spinbutton', { name: 'Rounds' }).fill('1');
    await host.getByRole('spinbutton', { name: 'Minutes' }).fill('0');
    await host.getByRole('spinbutton', { name: 'Seconds' }).fill('1');
    await host.getByRole('button', { name: 'Start game' }).click();
    await expect(host.locator('.watch-view')).toBeVisible();
    await expect(host.locator('.bid-button')).toHaveCount(0);
    const bid = guest.getByRole('button', { name: 'Hold to bid' });
    await bid.hover();
    await guest.mouse.down();
    await expect(host.getByRole('heading', { name: 'Auction complete' })).toBeVisible({ timeout: 12_000 });
    await guest.mouse.up();
    await expect(host.getByRole('table', { name: 'Time spent by round' }).getByRole('rowheader')).toHaveCount(2);
    const download = host.waitForEvent('download');
    await host.getByRole('button', { name: 'Download replay' }).click();
    expect((await download).suggestedFilename()).toBe(`timebudget-${room}.json`);
  } finally { await Promise.all([phone.close(), tv.close(), guest.close()]); }
});
