import { expect, test } from '@playwright/test';

test('the host sets the format and a touch hold shows the funded, held, and empty colors', async ({ browser, page: host }) => {
  const mobile = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'en', viewport: { width: 360, height: 800 } });
  const phone = await mobile.newPage();
  const touch = await mobile.newCDPSession(phone);
  try {
    await host.goto('/');
    await host.getByLabel('Display name').fill('Host');
    await host.getByRole('button', { name: 'Create room' }).click();
    await host.getByRole('button', { name: 'I’m ready' }).click();
    await phone.goto(host.url());
    await phone.getByLabel('Display name').fill('Phone');
    await phone.getByRole('button', { name: 'Join room' }).click();
    await phone.getByRole('button', { name: 'I’m ready' }).click();
    await expect(phone.getByRole('spinbutton')).toHaveCount(0);
    await host.getByRole('spinbutton', { name: 'Rounds' }).fill('2');
    await host.getByRole('spinbutton', { name: 'Minutes' }).fill('0');
    const seconds = host.getByRole('spinbutton', { name: 'Seconds' });
    await seconds.fill('0');
    await host.getByRole('button', { name: 'Save settings' }).click();
    await expect(host.getByRole('alert')).toHaveText('Enter a starting bank from one second to 60 minutes.');
    await seconds.fill('1');
    await host.getByRole('button', { name: 'Save settings' }).click();
    await expect(phone.getByText('Rounds 2 · Starting bank 00:01')).toBeVisible();
    if (process.env.UI_REVIEW) await host.screenshot({ path: '.wrangler/ui-review/host-settings.png', fullPage: true });
    await host.getByRole('button', { name: 'Start game' }).click();

    const bid = phone.locator('.bid-button');
    await expect(bid).toHaveText('Hold to bid');
    await expect(bid).toHaveCSS('background-color', 'rgb(22, 86, 56)');
    await expect(bid.locator('.bid-action')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(bid).toHaveCSS('-webkit-tap-highlight-color', 'rgba(0, 0, 0, 0)');
    await bid.scrollIntoViewIfNeeded();
    const box = (await bid.boundingBox())!;
    if (process.env.UI_REVIEW) await phone.screenshot({ path: '.wrangler/ui-review/mobile-bid-ready.png' });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await expect(bid).toHaveCSS('background-color', 'rgb(138, 38, 59)');
    await expect(phone.locator('.entry-count')).toHaveCount(0);
    if (process.env.UI_REVIEW) await phone.screenshot({ path: '.wrangler/ui-review/mobile-bid-held.png' });

    const hostBid = host.locator('.bid-button');
    await hostBid.scrollIntoViewIfNeeded();
    const hostBox = (await hostBid.boundingBox())!;
    await host.mouse.move(hostBox.x + hostBox.width / 2, hostBox.y + hostBox.height / 2);
    await host.mouse.down();
    await expect(phone.locator('.entry-count')).toBeVisible();
    await host.mouse.up();
    await expect(phone.getByText('Round 2 of 2')).toBeVisible();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(bid).toHaveText('Your time bank is empty.');
    await expect(bid).toHaveCSS('background-color', 'rgb(58, 63, 77)');
    if (process.env.UI_REVIEW) await phone.screenshot({ path: '.wrangler/ui-review/mobile-bid-empty.png' });
    await host.mouse.down();
    await expect(phone.locator('.entry-count')).toBeVisible();
    await host.mouse.up();
    await expect(phone.getByRole('heading', { name: 'Auction complete' })).toBeVisible();
    const roundHistory = phone.getByRole('region', { name: 'Round by round' });
    await expect(roundHistory.getByRole('rowheader')).toHaveText(['1', '2']);
  } finally { await mobile.close(); }
});
