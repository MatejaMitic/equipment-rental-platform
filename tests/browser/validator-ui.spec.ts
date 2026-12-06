import { test as base, expect, type Page, type Locator } from '@playwright/test';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture } from '../fixture';

type System = Awaited<ReturnType<typeof fixture>>;
const test = base.extend<{ system: System }>({
  system: async ({}, use) => {
    const isolated = await fixture();
    try { await use(isolated); }
    finally {
      await isolated.stop();
      await rm(isolated.directory, { recursive: true, force: true });
    }
  },
});
test.use({actionTimeout:8000, navigationTimeout:15000});
const microphone = 'Shure SM58';
const camera = 'Canon EOS 80D';
const image = resolve('seed/microphone.jpg');
function button(page: Page | Locator, name: string | RegExp) {
  return page.getByRole('button', { name, exact: typeof name === 'string' });
}
const dialog = (page: Page) => page.getByRole('dialog');
const row = (page: Page, name: string) => page.getByRole('row').filter({hasText:name});
const nav = (page: Page, name: string | RegExp) => button(page.locator('nav'),name).click();

async function enter(page: Page, username: string, password: string) {
  await page.getByLabel('Korisničko ime').fill(username);
  await page.getByLabel('Lozinka', {exact:true}).fill(password);
  await button(page, 'Prijavi se').click();
}
async function login(page: Page, system: System, username = 'ana') {
  await page.goto(system.url + (username === 'admin' ? '/admin' : '/'));
  await enter(page, username, username === 'admin' ? 'Admin1234!' : 'Demo1234!');
  await expect(button(page,'Moj profil')).toBeVisible();
}
async function openItem(page: Page, name: string) {
  await nav(page,'Katalog');
  await button(page,'Pogledaj '+name).click();
}
function localMinute(ms: number) {
  return new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Belgrade',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
    .format(new Date(ms)).replace(' ','T');
}
async function reserve(page: Page, name: string, extraHours = 0) {
  await openItem(page,name);
  const start = Math.ceil(Date.now()/60_000)*60_000 + (5 + extraHours*60)*60_000;
  await page.getByLabel('Početak',{exact:true}).fill(localMinute(start));
  await page.getByLabel('Završetak',{exact:true}).fill(localMinute(start+3_600_000));
  await button(page,/Potvrdi rezervaciju/).click();
  await expect(page.getByText(/Rezervacija je potvrđena/)).toBeVisible();
}
async function updateView(page: Page) {
  const loaded = page.waitForResponse(response => response.url().endsWith('/api/view') && response.ok());
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await loaded;
}
async function shoot(page: Page) {
  await button(page,/Otvori kameru/).click();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await button(page,/Snimi fotografiju/).click();
}
async function fingerprint(loc: Locator) {
  await expect(loc).toBeVisible();
  return loc.evaluate(async (img:HTMLImageElement) => {
    const data = await (await fetch(img.src)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join(',');
  });
}
async function inspectFullPhoto(page:Page, thumbnail:Locator) {
  const bytes=await fingerprint(thumbnail);
  const width=(await thumbnail.boundingBox())!.width;
  const control=button(page,/Otvori fotografiju/);
  await control.focus();
  await page.keyboard.press('Enter');
  const viewer=page.locator('dialog.evidence-lightbox');
  const full=viewer.locator('img.full-photo');
  await expect(full).toBeVisible();
  await expect(full).toHaveCSS('object-fit','contain');
  expect((await full.boundingBox())!.width).toBeGreaterThan(width);
  expect(await fingerprint(full)).toBe(bytes);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(control).toBeFocused();
}
async function assertModalKeys(page: Page) {
  const modal = dialog(page);
  await expect.poll(() => modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
  for (let i=0;i<20;i++) {
    await page.keyboard.press(i<10 ? 'Tab' : 'Shift+Tab');
    expect(await modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
}

test('Oba pristupa, profili, lozinke i lokalna odjava bez mreže', async ({page,system}) => {
  for (const username of ['ana','admin']) {
    const password = username === 'admin' ? 'Admin1234!' : 'Demo1234!';
    const other = username === 'admin' ? 'ana' : 'admin';
    await page.goto(system.url + (username === 'admin' ? '/admin' : '/'));
    await enter(page,other,other === 'admin' ? 'Admin1234!' : 'Demo1234!');
    await expect(page.getByRole('alert')).toContainText('Prijava nije uspela');
    await enter(page,username,password);
    await button(page,'Moj profil').click();
    await assertModalKeys(page);
    await button(page,'Moj profil').click();
    await page.getByLabel('Prezime',{exact:true}).fill('Testović');
    await page.getByLabel('Kontakt telefon').fill('+12');
    await button(page,'Sačuvaj podatke').click();
    await expect(dialog(page)).toContainText(/Telefon mora/);
    await page.getByLabel('Kontakt telefon').fill('+381 60 7654321');
    await button(page,'Sačuvaj podatke').click();
    await expect(dialog(page)).toContainText(/podaci su sačuvani/);
    await button(page,'Lozinka').click();
    for (const confirmation of ['Različita456!', 'Validator456!']) {
      await page.getByLabel('Postojeća lozinka').fill(password);
      await page.getByLabel('Nova lozinka',{exact:true}).fill('Validator456!');
      await page.getByLabel('Ponovite novu lozinku').fill(confirmation);
      await button(page,'Promeni lozinku').click();
      if (confirmation !== 'Validator456!') {
        await expect(dialog(page)).toContainText(/poklapati/);
        await expect(page.getByLabel('Postojeća lozinka')).toHaveValue('');
      }
    }
    await expect(page.getByRole('heading',{name:'Prijava'})).toBeVisible();
    await enter(page,username,password);
    await expect(page.getByRole('alert')).toContainText('Prijava nije uspela');
    await enter(page,username,'Validator456!');
    await button(page,'Moj profil').click();
    await expect(page.getByLabel('Prezime',{exact:true})).toHaveValue('Testović');
    await expect(page.getByLabel('Kontakt telefon')).toHaveValue('+381 60 7654321');
    await button(page,'Odjava').click();
    await page.context().setOffline(true);
    await button(page,'Potvrdi odjavu').click();
    await expect(page.getByRole('status')).toContainText(/Server nije potvrdio odjavu/);
    await page.context().setOffline(false);
    await page.reload();
    await expect(page.getByRole('heading',{name:'Prijava'})).toBeVisible();
  }
});

test('Katalog, tačnost kalendara i administracija inventara sa konfliktom izmena', async ({page:user,browser,system}) => {
  await user.setViewportSize({width:360,height:800});
  await login(user,system);
  const filter=user.getByLabel('Filtriraj po vrsti');
  await filter.selectOption({label:'Mikrofon'});
  await expect(user.locator('.u-card')).toHaveCount(1);
  await filter.selectOption({label:'Sve vrste'});
  await expect(user.locator('.u-card')).toHaveCount(4);
  await user.getByLabel('Pretraži inventar').fill('nepostojeći naziv');
  await expect(user.getByRole('heading',{name:/Nema pronađenih/})).toBeVisible();
  await user.getByLabel('Pretraži inventar').fill('');
  await openItem(user,'Lenovo ThinkPad L390');
  await expect(button(user,/Potvrdi rezervaciju/)).toHaveCount(0);
  await expect(user.locator('.u-calendar')).not.toContainText('Slobodno');
  expect(await user.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const admin=await browser.newPage();
  const second=await browser.newPage();
  try {
    await login(admin,system,'admin'); await nav(admin,'Oprema');
    await button(admin,/Dodaj primerak/).click();
    await assertModalKeys(admin);
    await button(admin,/Dodaj primerak/).click();
    const form=dialog(admin);
    await form.getByLabel('Jedinstvena oznaka').fill('PROBA-UI');
    await form.getByLabel('Naziv').fill('Rezervni fotoaparat');
    await form.getByLabel('Tip',{exact:true}).fill('Kamera');
    await form.getByLabel('Opis').fill('Test za proveru inventara.');
    await form.getByLabel(/Satnica/).fill('1,234');
    await form.locator('input[type=file]').setInputFiles(image);
    await button(form,'Dodaj primerak').click();
    await expect(form.getByRole('alert')).toContainText(/decimale/);
    await form.getByLabel(/Satnica/).fill('35,50');
    await form.locator('input[type=file]').setInputFiles({name:'oštećen.jpg',mimeType:'image/jpeg',buffer:Buffer.from('nečitljiv')});
    await button(form,'Dodaj primerak').click();
    await expect(form.getByRole('alert')).toContainText(/fotograf|JPEG|PNG/i);
    await form.locator('input[type=file]').setInputFiles(image);
    await button(form,'Dodaj primerak').click();
    await expect(row(admin,'Rezervni fotoaparat')).toBeVisible();
    await user.reload(); await reserve(user,'Rezervni fotoaparat',3);
    await openItem(user,'Rezervni fotoaparat');
    await login(second,system,'admin'); await nav(second,'Oprema');
    await button(row(second,'Rezervni fotoaparat'),'Izmeni').click();
    await button(row(admin,'Rezervni fotoaparat'),'Izmeni').click();
    await dialog(admin).getByLabel(/Satnica/).fill('77,50');
    await dialog(admin).getByLabel('Naziv').fill('Novi naziv');
    await button(dialog(admin),'Sačuvaj izmene').click();
    await expect(row(admin,'Novi naziv')).toContainText('77,50');
    await dialog(second).getByLabel('Naziv').fill('Zastareo unos');
    await button(dialog(second),'Sačuvaj izmene').click();
    await expect(dialog(second).getByRole('alert')).toContainText(/izmenjen|ponovo/i);
    await updateView(user);
    await button(user,/Potvrdi rezervaciju/).click();
    await expect(user.getByRole('alert')).toContainText(/satnica.*promenjena/i);
    await expect.poll(()=>system.db.collection('reservations').countDocuments({equipmentId:'PROBA-UI'})).toBe(1);
    await button(user,/Potvrdi rezervaciju/).click();
    await expect(user.getByText(/Rezervacija je potvrđena/)).toBeVisible();
    await nav(user,'Rezervacije');
    await expect(user.locator('.u-reservation-card').filter({hasText:'35,50'})).toHaveCount(1);
    await expect(user.locator('.u-reservation-card').filter({hasText:'77,50'})).toHaveCount(1);
    await expect(button(user,/Preuzimanje od/)).toBeDisabled();
    await openItem(user,'Novi naziv');
    await expect(user.locator('.u-detail')).toContainText('77,50');
  } finally {await admin.close();await second.close();}
});

test('Status sa promenjenim posledicama, razlog otkazivanja i provera kalendara', async ({page:user,browser,system}) => {
  const admin=await browser.newPage();
  try {
    await login(user,system); await login(admin,system,'admin');
    await nav(admin,'Oprema'); await button(row(admin,microphone),/Status/).click();
    const form=dialog(admin);
    await form.getByLabel('Novi status').selectOption('disabled');
    await form.getByLabel('Obrazloženje').fill('Zamena oštećenog kabla.');
    await expect(form).toContainText('0 potvrđenih rezervacija');
    await reserve(user,microphone,2);
    await button(form,'Potvrdi promenu').click();
    await expect(form).toContainText(/ponovo potvrdite|pregledajte ih ponovo/i);
    await expect(form).toContainText('Ana Petrović');
    await nav(user,'Rezervacije');
    await expect(user.locator('.u-reservation-card')).toContainText('Potvrđena');
    await button(form,'Potvrdi promenu').click();
    await expect(row(admin,microphone)).toContainText('Privremeno isključena');
    await updateView(user);
    await expect(user.locator('.u-reservation-card')).toContainText('Otkazana');
    await expect(user.locator('.u-reservation-card')).toContainText('Zamena oštećenog kabla');
    await nav(admin,'Kalendar');
    await admin.getByRole('combobox',{name:/Primerak/}).selectOption('M-02');
    await expect(admin.locator('.calendar-item')).toContainText('Otkazana');
    await expect(admin.locator('main')).toContainText('Privremeno isključena');
    const today=localMinute(Date.now()).slice(0,10);
    await admin.getByLabel('Od datuma').fill(localMinute(Date.now()+9*86400000).slice(0,10));
    await admin.getByLabel('Do datuma').fill(today);
    await expect(admin.locator('main')).toContainText(/neispravan|ispravite|mora|nakon|posle|pre počet/i);
    await expect(admin.getByText('Nema rezervacija u periodu')).toHaveCount(0);
    await nav(admin,'Oprema');
    await button(row(admin,microphone),/Status/).click();
    await form.getByLabel('Novi status').selectOption('ready');
    await form.getByLabel('Obrazloženje').fill('Kabl je zamenjen.');
    await button(form,'Potvrdi promenu').click();
    await expect(row(admin,microphone)).toContainText('Ispravna');
    await updateView(user);
    await expect(user.locator('.u-reservation-card')).toContainText('Otkazana');
    await openItem(user,microphone);
    await expect(button(user,/Potvrdi rezervaciju/)).toBeVisible();
  } finally {await admin.close();}
});

test('Snimanje, problem pre i tokom korišćenja, odluka, povratak i istorija nakon restarta', async ({page:user,browser,system},info) => {
  await user.setViewportSize({width:390,height:844});
  const errors:string[]=[];
  user.on('pageerror',error=>errors.push(error.message));
  const admin=await browser.newPage({viewport:{width:1366,height:900}});
  const observer=await browser.newPage();
  admin.on('pageerror',error=>errors.push(error.message));
  try {
    await login(user,system);
    await openItem(user,camera);
    await button(user,/Prijavi problem sa ovim/).click();
    await user.getByLabel(/Opis problema/).fill('Pre preuzimanja, nedostaje poklopac.');
    await button(user,/Pošalji prijavu/).click();
    await expect(user.getByRole('alert')).toContainText(/fotografiju/);
    await user.locator('input[type=file]').setInputFiles(image);
    const created=user.waitForResponse(r=>r.url().endsWith('/problems') && r.request().method()==='POST' && r.ok());
    await button(user,/Pošalji prijavu/).click();
    const firstId=(await (await created).json()).id as string;
    await expect(user.getByRole('status').filter({hasText:/Prijava/})).toContainText(firstId);
    await reserve(user,camera);
    await nav(user,'Rezervacije');
    await button(user,/Potvrdi preuzimanje/).click();
    await nav(user,'Aktivno');
    await expect(user.getByRole('heading',{name:camera})).toBeVisible();
    const clock=user.locator('.u-live-stats strong').first(), price=user.locator('.u-live-stats strong').last();
    const before=await clock.innerText(), beforePrice=await price.innerText();
    await expect(clock).not.toHaveText(before);
    await expect(price).not.toHaveText(beforePrice);
    await user.context().setOffline(true);
    await expect(user.locator('.sys-stale')).toContainText(/Poslednja potvrda podataka/);
    await expect.poll(() => clock.innerText()).toMatch(/^\d+:\d{2}:\d{2}$/);
    const stopped=await clock.innerText();
    await user.evaluate(()=>new Promise(resolve=>setTimeout(resolve,1250)));
    await expect(clock).toHaveText(stopped);
    await user.context().setOffline(false); await expect(user.locator('.sys-stale')).toHaveCount(0);

    await button(user,/Vrati opremu/).click();
    await expect(button(user,/Potvrdi vraćanje/)).toBeDisabled();
    await expect(user.locator('.u-return-panel input[type=file]')).toHaveCount(0);
    // Namenski proizveden odgovor pregledača za jednu dozvolu. Sledeći poziv koristi
    // stvarni Chromium getUserMedia tok sa testnim video-uređajem iz Playwright konfiguracije.
    await user.evaluate(()=>{
      const devices=navigator.mediaDevices, original=devices.getUserMedia.bind(devices);
      devices.getUserMedia=async () => {
        devices.getUserMedia=original;
        throw new DOMException('Permission denied','NotAllowedError');
      };
    });
    await button(user,/Otvori kameru/).click();
    await expect(dialog(user).getByRole('alert')).toBeVisible();
    await assertModalKeys(user);
    await expect(button(user,/Potvrdi vraćanje/)).toBeDisabled();
    await button(user.locator('.u-live-card'), 'Prijavi problem').click();
    await user.getByLabel(/Opis problema/).fill('Tokom korišćenja primećen je kvar.');
    await shoot(user);
    await expect(user.getByAltText('Fotografija prijavljenog problema')).toBeVisible();
    await button(user,/Pošalji prijavu/).click();
    await expect(user.getByRole('status').filter({hasText:/Prijava/})).toBeVisible();

    await login(admin,system,'admin'); await nav(admin,/Prijave/);
    const card=admin.locator('.issue-card').filter({hasText:'Tokom korišćenja primećen je kvar.'});
    const beforeCard=admin.locator('.issue-card').filter({hasText:'nedostaje poklopac'});
    await expect(beforeCard).toContainText('Bez povezanog iznajmljivanja');
    await expect(card).toContainText(/Iznajmljivanje /);
    const state=await system.db.collection('problems').findOne({description:'Tokom korišćenja primećen je kvar.'});
    const evidence='**/api/photos/'+state!.photoIds[0];
    await admin.route(evidence,route=>route.abort());
    await button(card,/Pregledaj i odluči/).click();
    await expect(dialog(admin)).toContainText(/Fotografija nije dostupna/);
    await expect(button(dialog(admin),'Sačuvaj odluku')).toBeDisabled();
    await admin.unroute(evidence); await button(dialog(admin),'Učitaj ponovo').click();
    await expect(dialog(admin).getByAltText(/FOTOGRAFIJE PRIJAVE/)).toBeVisible();
    await expect(button(dialog(admin),'Sačuvaj odluku')).toBeEnabled();
    await button(dialog(admin),/POVEZANO IZNAJMLJIVANJE/).click();
    await expect(dialog(admin)).toContainText('ana@example.test');
    await expect(dialog(admin)).toContainText('TEKUĆI OBRAČUN');
    await button(dialog(admin),'Zatvori detalje').click();
    await button(card,/Pregledaj i odluči/).click();
    await login(observer,system,'admin');await nav(observer,/Prijave/);
    await button(observer.locator('.issue-card').filter({hasText:'Tokom korišćenja primećen je kvar.'}),/Pregledaj i odluči/).click();
    await dialog(admin).getByLabel(/Odluka o statusu/).selectOption('maintenance');
    await dialog(admin).getByLabel(/Obrazloženje i naredne/).fill('Provera pre ponovne upotrebe.');
    await inspectFullPhoto(admin,dialog(admin).getByAltText(/FOTOGRAFIJE PRIJAVE/));
    await expect(dialog(admin).getByLabel(/Obrazloženje i naredne/)).toHaveValue('Provera pre ponovne upotrebe.');
    await button(dialog(admin),'Sačuvaj odluku').click();
    await expect(card).toContainText('Obrađena');
    await updateView(observer);
    await expect(dialog(observer)).toContainText('Provera pre ponovne upotrebe.');
    await expect(button(dialog(observer),'Sačuvaj odluku')).toHaveCount(0);
    await button(card,/Otvori odluku/).click();
    await expect(dialog(admin)).toContainText('Provera pre ponovne upotrebe.');
    await expect(dialog(admin)).toContainText('Mila Nikolić');
    await button(dialog(admin),'Zatvori detalje').click();
    await nav(admin,/Iznajmljivanja/);
    await button(row(admin,camera),'Otvori detalje').click();
    await expect(dialog(admin)).toContainText('TEKUĆI OBRAČUN');

    await nav(user,'Aktivno');await button(user,/Vrati opremu/).click();
    await shoot(user);
    await expect(user.getByAltText(/Nova fotografija opreme/)).toBeVisible();
    await button(user,/Ukloni i snimi ponovo/).click();
    await expect(button(user,/Potvrdi vraćanje/)).toBeDisabled();
    await shoot(user);
    await user.route('**/api/reservations/*/return',route=>route.abort());
    await button(user,/Potvrdi vraćanje/).click();
    await expect(user.getByRole('alert')).toContainText(/pokušajte ponovo/i);
    await expect(user.getByAltText(/Nova fotografija opreme/)).toBeVisible();
    await user.unroute('**/api/reservations/*/return');
    await button(user,/Potvrdi vraćanje/).click();
    await expect(user.getByText(/Vraćanje je sačuvano/)).toBeVisible();
    await nav(user,'Istorija');
    const history=user.locator('.u-history-card');
    const detail=history.getByText(/Detalji|Otvori detalje/i).first();
    if(await detail.count()) await detail.click();
    await expect(user.locator('main')).toContainText(/Stvarni početak/i);
    await expect(user.locator('main')).toContainText(/Stvarni završetak/i);
    await expect(user.locator('main')).toContainText('120,00');
    const ownPhoto=await fingerprint(user.getByAltText(/Fotografija opreme pri vraćanju/i));
    await inspectFullPhoto(user,user.getByAltText(/Fotografija opreme pri vraćanju/i));
    await user.screenshot({path:info.outputPath('istorija-mobilna.png')});
    await nav(user,'Obaveštenja'); await expect(user.locator('.u-notices article')).toHaveCount(2);
    await expect(user.locator('.u-notices')).toContainText(/konačan iznos/i);
    await updateView(admin);
    await expect(dialog(admin)).toContainText('KONAČAN OBRAČUN');
    await expect(dialog(admin)).toContainText('ana@example.test');
    await expect(dialog(admin)).toContainText('+381 60 1234567');
    expect(await fingerprint(dialog(admin).getByAltText(/FOTOGRAFIJE VRAĆANJA/i))).toBe(ownPhoto);
    await inspectFullPhoto(admin,dialog(admin).getByAltText(/FOTOGRAFIJE VRAĆANJA/i));
    await admin.screenshot({path:info.outputPath('administrator-zavrseno.png')});
    await system.restart();
    await login(user,system); await nav(user,'Istorija');
    const detailsAfterReload=user.locator('.u-history-card').getByText(/Detalji|Otvori detalje/i).first();
    if(await detailsAfterReload.count()) await detailsAfterReload.click();
    expect(await fingerprint(user.getByAltText(/Fotografija opreme pri vraćanju/i))).toBe(ownPhoto);
    await nav(user,'Obaveštenja');await expect(user.locator('.u-notices article')).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {await observer.close();await admin.close();}
});

test('Rezervisan i aktivan termin, prethodno kašnjenje, istek i evidencija druge osobe', async ({page:ana,browser,system}) => {
  const marko=await browser.newPage(), admin=await browser.newPage();
  try {
    await login(ana,system); await login(marko,system,'marko');
    await reserve(ana,camera);
    await updateView(marko);
    await openItem(marko,camera);
    await marko.getByLabel('Dan',{exact:true}).fill(localMinute(Date.now()+6*60000).slice(0,10));
    await expect(marko.locator('.u-calendar')).toContainText(/rezervisano/i);
    await expect(marko.locator('.u-calendar')).not.toContainText(/Petrović|Ana/);
    await button(marko,/Potvrdi rezervaciju/).click();
    await expect(marko.getByRole('alert')).toContainText(/preklapa/);
    await reserve(marko,camera,3);
    await nav(ana,'Rezervacije'); await button(ana,/Potvrdi preuzimanje/).click();
    await expect(ana.getByText(/Preuzimanje je evidentirano/)).toBeVisible();
    await updateView(marko); await openItem(marko,camera);
    await expect(marko.locator('.u-calendar')).toContainText(/aktivno korišćenje/i);
    await reserve(ana,microphone,4);
    const db=system.db, now=Math.floor(Date.now()/60_000)*60_000;
    const twoDays=now-2*86400000;
    // Pomere se samo testne evidencije kako provera ne bi čekala dva dana.
    const booking=db.collection('reservations');
    const active=(await booking.findOne({userId:'ana',equipmentId:'K-01',status:'active'}))!;
    await booking.updateOne({_id:active._id},{$set:{start:twoDays,end:twoDays+3600000,actualStart:twoDays}});
    await db.collection('rentals').updateOne({reservationId:active._id},{$set:{start:twoDays,end:twoDays+3600000,startedAt:twoDays}});
    await booking.updateOne({userId:'ana',equipmentId:'M-02'},{$set:{start:now-3600000,end:now-60000}});
    await updateView(ana); await nav(ana,'Aktivno');
    await expect(ana.locator('.u-live-card')).toContainText(/Kašnjenje/i);
    await expect(ana.locator('.u-live-card')).toContainText(/Planirani završetak/i);
    await nav(ana,'Rezervacije');
    await expect(ana.locator('.u-reservation-card').filter({hasText:microphone})).toContainText(/istekao bez preuzimanja/i);
    await updateView(marko); await openItem(marko,camera);
    await marko.getByLabel('Dan',{exact:true}).fill(localMinute(now+86400000).slice(0,10));
    await expect(marko.locator('.u-calendar')).toContainText(/čeka vraćanje/);
    await expect(marko.locator('.u-calendar')).not.toContainText(/Slobodno/);
    await expect(button(marko,/Potvrdi rezervaciju/)).toHaveCount(0);
    await nav(marko,'Rezervacije');
    await expect(marko.locator('.u-reservation-card')).toContainText(/čeka vraćanje/);
    await expect(marko.locator('.u-reservation-card button').first()).toBeDisabled();
    await login(admin,system,'admin'); await nav(admin,'Kalendar');
    await admin.getByRole('combobox',{name:/Primerak/}).selectOption('K-01');
    await expect(admin.locator('.calendar-item').filter({hasText:'Ana Petrović'})).toContainText(/Fizički zauzeto.*kašnjenje/i);
    await booking.updateOne({userId:'marko',equipmentId:'K-01'},{$set:{start:now-1800000,end:now-60000}});
    await updateView(marko);
    await expect(marko.locator('.u-reservation-card')).toContainText(/Neostvarena zbog nedostupnosti/);
    await nav(marko,'Istorija');
    await expect(marko.getByRole('heading',{name:/Nema završenih/})).toBeVisible();
  } finally {await marko.close();await admin.close();}
});

test('Instalabilni manifest i ponovno otvaranje korisničke PWA bez mreže', async({page,system}) => {
  await login(page,system);
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true);
  const cdp=await page.context().newCDPSession(page);
  const manifest=await cdp.send('Page.getAppManifest');
  expect(manifest.errors).toEqual([]);
  const data=JSON.parse(manifest.data!);
  expect(data.display).toBe('standalone');
  expect(data.start_url).toBe('/');
  expect(data.icons.map((i:{sizes:string})=>i.sizes)).toEqual(expect.arrayContaining(['192x192','512x512']));
  const cached=await page.evaluate(async()=>{
    const keys=await caches.keys(); const urls=[];
    for(const key of keys){for(const req of await (await caches.open(key)).keys()) urls.push(new URL(req.url).pathname);}
    return urls;
  });
  expect(cached).toEqual(expect.arrayContaining(['/','/icon-192.png','/icon-512.png']));
  expect(cached.some(path=>path.startsWith('/api/'))).toBe(false);
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole('status')).toContainText(/nije dostupna/);
  await expect(button(page,'Pokušaj ponovo')).toBeVisible();
  await expect(button(page,'Pogledaj '+camera)).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(button(page,'Pogledaj '+camera)).toBeVisible({timeout:15000});
});
