import { createServer } from 'vite';
import puppeteer from 'puppeteer';
import assert from 'node:assert/strict';
const server = await createServer({ server: { host: '127.0.0.1', port: 18719, strictPort: true } });
let browser;
try {
  await server.listen();
  browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:18719/tests/sidebar-workflows.html');
  const clickText = text => page.evaluate(text => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text);
    if (!button) throw new Error(`Missing button: ${text}`);
    button.click();
  }, text);
  for (const mode of ['tag', 'category']) {
    await clickText(mode);
    await page.waitForSelector('main input[type=text]');
    await page.type('main input[type=text]', 'Retained draft');
    await clickText(mode === 'tag' ? 'Create Tag' : 'Create Category');
    await page.waitForSelector('[role=alert]');
    assert.equal(await page.$eval('main input[type=text]', input => input.value), 'Retained draft');
    assert.match(await page.$eval('[role=alert]', el => el.textContent), /permission denied/);
  }
  await clickText('config');
  await clickText('Edit Category');
  assert.equal(await page.$eval('main input[type=text]', input => input.value), 'Weather');
  await page.$eval('main input[type=text]', input => input.select());
  await page.type('main input[type=text]', 'Renamed weather');
  await clickText('Save Changes');
  await page.waitForSelector('[role=alert]');
  assert.equal(await page.$eval('main input[type=text]', input => input.value), 'Renamed weather');
  await clickText('Allow save');
  await clickText('Save Changes');
  await page.waitForFunction(() => !document.querySelector('main input[type=text]'));
  console.log('PASS create and rename failures retain drafts; successful retry closes editing');
  await clickText('batch');
  await page.waitForSelector('main input[type=text]');
  const inputs = await page.$$('main input[type=text]');
  await inputs[0].type('created');
  await inputs[1].type('failed');
  await page.evaluate(() => [...document.querySelectorAll('main button')].find(button => /Create.*Tags/.test(button.textContent)).click());
  await page.waitForSelector('[role=alert]');
  assert.deepEqual(await page.$$eval('main input[type=text]', inputs => inputs.map(input => input.value)), ['failed']);
  console.log('PASS partial batch success leaves only failed rows for retry');
  for (const width of [240, 288, 480]) {
    await page.$eval('main', (el, width) => { el.style.width = `${width}px`; }, width);
    await page.click('#open-dialog');
    await page.waitForSelector('dialog[open]');
    const state = await page.$eval('dialog', dialog => ({ modal: dialog.matches(':modal'), parent: dialog.parentElement.tagName, width: dialog.getBoundingClientRect().width, focused: dialog.contains(document.activeElement) }));
    assert.equal(state.modal, true);
    assert.equal(state.parent, 'BODY');
    assert.ok(state.width > 288 && state.focused);
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    assert.ok(await page.$eval('dialog', el => el.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'open-dialog');
  }
  console.log('PASS confirmation uses modal top layer, traps focus and restores it at all sidebar widths');
} finally { await browser?.close(); await server.close(); }
