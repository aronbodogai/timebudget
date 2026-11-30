import { expect, test } from '@playwright/test';

test('the host approves the QR code and the TV joins and reconnects', async ({ browser, page: host }) => {
  const tv = await browser.newPage({ viewport: { width: 1280, height: 880 }, locale: 'en' });
  const phone = await host.context().newPage();
  try {
    await phone.setViewportSize({ width: 390, height: 780 });
    await host.goto('/');
    await host.getByLabel('Display name').fill('Host');
    await host.getByRole('button', { name: 'Create room' }).click();
    await host.getByRole('button', { name: 'I’m ready' }).click();
    const room = new URL(host.url()).searchParams.get('room')!;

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
    await expect(tv.locator('.tv-room')).toBeVisible({ timeout: 10_000 });
    await expect(tv).toHaveURL(`/tv?room=${room}`);
    await tv.reload();
    await expect(tv.locator('.tv-room')).toBeVisible();
  } finally { await Promise.all([phone.close(), tv.close()]); }
});
