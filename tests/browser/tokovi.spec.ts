import { test, expect, type Page } from '@playwright/test';
import { rm } from 'node:fs/promises';
import { fixture } from '../fixture';

let f: Awaited<ReturnType<typeof fixture>>;
test.beforeAll(async () => {
  f = await fixture();
});
test.afterAll(async () => {
  if (f) {
    await f.stop();
    await rm(f.directory, { recursive: true, force: true });
  }
});

async function login(page: Page, admin = false) {
  await page.goto(f.url + (admin ? '/admin' : '/'));
  await page.getByLabel('Korisničko ime').fill(admin ? 'admin' : 'ana');
  await page.getByLabel('Lozinka', { exact: true }).fill(admin ? 'Admin1234!' : 'Demo1234!');
  await page.getByRole('button', { name: 'Prijavi se' }).click();
  await expect(page.getByRole('button', { name: 'Moj profil' })).toBeVisible();
}

test('Mobilni PWA, preuzimanje, prava putanja kamere, povratak i administratorska evidencija', async ({
  page,
  browser,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await expect(page.getByRole('button', { name: 'Pogledaj Canon EOS 80D' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('katalog.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  const registration = await page.evaluate(
    async () => (await navigator.serviceWorker.ready).active?.state,
  );
  expect(registration).toBe('activated');
  await page.getByRole('button', { name: 'Pogledaj Canon EOS 80D' }).click();
  await page.getByRole('button', { name: /Potvrdi rezervaciju/ }).click();
  await expect(page.getByText(/Rezervacija je potvrđena/)).toBeVisible();
  await page.getByRole('button', { name: 'Rezervacije', exact: true }).click();
  await page.getByRole('button', { name: /Potvrdi preuzimanje/ }).click();
  await expect(page.getByText(/Preuzimanje je evidentirano/)).toBeVisible();
  await page.getByRole('button', { name: 'Aktivno', exact: true }).click();
  const timer = page.locator('.u-live-stats strong').first(),
    initial = await timer.textContent();
  await expect(timer).not.toHaveText(initial!);
  await page.getByRole('button', { name: /Vrati opremu/ }).click();
  await expect(page.getByRole('button', { name: /Potvrdi vraćanje/ })).toBeDisabled();
  await page.getByRole('button', { name: /Otvori kameru/ }).click();
  await expect
    .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth))
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: /Snimi fotografiju/ }).click();
  await expect(page.getByAltText(/Nova fotografija opreme/)).toBeVisible();
  await page.getByRole('button', { name: /Potvrdi vraćanje/ }).click();
  await expect(page.getByText(/Vraćanje je sačuvano/)).toBeVisible();
  await page.getByRole('button', { name: 'Istorija', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Canon EOS 80D' })).toBeVisible();
  await page.locator('nav').getByRole('button', { name: 'Obaveštenja', exact: true }).click();
  await expect(page.getByText(/Canon EOS 80D/).first()).toBeVisible();
  const adminCtx = await browser.newContext({ viewport: { width: 1380, height: 900 } });
  try {
    const admin = await adminCtx.newPage();
    admin.on('pageerror', (e) => errors.push(e.message));
    await login(admin, true);
    await admin.screenshot({ path: info.outputPath('administracija.png'), fullPage: true });
    await admin
      .locator('nav')
      .getByRole('button', { name: /Iznajmljivanja/i })
      .click();
    await expect(admin.getByText('Canon EOS 80D').first()).toBeVisible();
    await admin
      .locator('nav')
      .getByRole('button', { name: /Kalendar/i })
      .click();
    await expect(admin.getByRole('heading', { name: 'Kalendar rezervacija' })).toBeVisible();
  } finally {
    await adminCtx.close();
  }
  expect(errors).toEqual([]);
});

test('Greška mreže zadržava poslednji potvrđeni prikaz do uspešnog osvežavanja', async ({
  page,
  context,
}) => {
  await login(page);
  await expect(page.getByRole('button', { name: 'Pogledaj Canon EOS 80D' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('.sys-stale')).toContainText('Poslednja potvrda podataka');
  await expect(page.getByRole('button', { name: 'Pogledaj Canon EOS 80D' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('.sys-stale')).toHaveCount(0);
  await page.getByRole('button', { name: 'Moj profil' }).click();
  await page.getByRole('button', { name: 'Odjava', exact: true }).click();
  await page.getByRole('button', { name: 'Potvrdi odjavu' }).click();
  await expect(page.getByRole('heading', { name: 'Prijava', exact: true })).toBeVisible();
});
