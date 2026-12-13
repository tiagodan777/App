// Browser test of "Casa": the pop-up opened by the silent notification, the invisible menu while at home and
// the Settings section. Real JS, CSS, i18n and the settings markup from templates/settings.html, with a local
// fake server. No production server or database.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/home-location-browser.mjs
// MARGOT_BROWSER=webkit runs the same scenarios in WebKit; MARGOT_SCREENSHOTS=/dir saves screenshots.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engine = process.env.MARGOT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const shots = process.env.MARGOT_SCREENSHOTS || '';
const MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const settingsTemplate = await readFile(resolve(root, 'templates/settings.html'), 'utf8');
const homeSection = settingsTemplate.match(/<section class="reminder-settings home-settings"[\s\S]*?<\/section>/)[0];

let home;
let requests = [];
const reset = (overrides = {}) => {
  home = { enabled: true, set: false, radius_m: 100, invisible_at_home: true, at_home: false, hidden: false,
    visible_until_leaving: false, ask: true, ...overrides };
  requests = [];
};

const head = (lang) => `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="csrf-token" content="test-csrf"><meta name="margot-member-id" content="${MEMBER}">
  <script>Object.defineProperty(navigator, 'language', { get: () => '${lang}' });
    window.membroId = '${MEMBER}'; window.haptics = []; window.messages = [];
    window.MargotHaptics = { feedback: (type) => window.haptics.push(type) };
    window.mostrarMensagemTemporaria = (text, type) => window.messages.push([text, type || 'sucesso']);</script>
  <script src="/js/i18n-en.js"></script><script src="/js/i18n-en-2.js"></script><script src="/js/i18n-en-3.js"></script>
  <script src="/js/i18n-en-4.js"></script><script src="/js/i18n-en-5.js"></script><script src="/js/i18n-en-6.js"></script>
  <script src="/js/i18n.js"></script><script src="/js/preferencias.js"></script>`;
const menu = `<footer><button type="button" id="alternar-invisivel" data-invisivel="false" aria-pressed="false"
  aria-label="Ficar invisível"><span id="alternar-invisivel-estado">Modo invisível desativado</span></button></footer>`;
const pages = {
  '/': (lang) => `<!doctype html><html><head>${head(lang)}</head><body>
    <canvas id="gridCanvas" width="300" height="300"></canvas>${menu}
    <script src="/js/home-location.js"></script><script src="/js/menu-invisivel.js"></script></body></html>`,
  '/settings': (lang) => `<!doctype html><html><head>${head(lang)}
    <link rel="stylesheet" href="/estilos/daylies.css"><link rel="stylesheet" href="/estilos/settings.css"></head>
    <body><main class="definicoes-pagina">${homeSection}</main>${menu}
    <script src="/js/home-location.js"></script><script src="/js/menu-invisivel.js"></script></body></html>`
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/home-location/' && req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      assert.equal(req.headers['x-csrf-token'], 'test-csrf');
      requests.push(body);
      let success = home.enabled;
      if (body.action === 'save_suggestion' || body.action === 'save_current') {
        Object.assign(home, { set: true, at_home: true, hidden: home.invisible_at_home, ask: false });
      } else if (body.action === 'ask_later' || body.action === 'ask_never') home.ask = false;
      else if (body.action === 'visible_until_leaving') {
        Object.assign(home, { visible_until_leaving: body.value, hidden: !body.value && home.at_home });
      } else if (body.action === 'radius') home.radius_m = body.radius_m;
      else if (body.action === 'invisible_at_home') home.invisible_at_home = body.value;
      else if (body.action === 'delete') Object.assign(home, { set: false, at_home: false, hidden: false });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success, home }));
      return;
    }
    if (pages[url.pathname]) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(pages[url.pathname](url.searchParams.get('lang') || 'pt-PT'));
      return;
    }
    const body = await readFile(resolve(root, 'public', '.' + url.pathname));
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css' }[extname(url.pathname)] || 'application/octet-stream');
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await (engine === 'webkit' ? webkit : chromium).launch(
  engine === 'chromium' && process.env.MARGOT_BROWSER_EXECUTABLE ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}
);
let passed = 0;
const pass = (name) => { passed++; console.log('PASS ' + name); };
const popup = (tab) => tab.locator('[data-margot-casa-popup]');
const inPopup = (tab, selector) => popup(tab).locator(selector);

try {
  for (const scheme of ['light', 'dark']) {
    reset();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
    const tab = await context.newPage();
    await tab.goto(base + '/?casa=sugestao');
    await popup(tab).waitFor();
    assert.equal(await inPopup(tab, 'h2').innerText(), 'Ficar invisível em casa');
    const text = await inPopup(tab, '.texto').innerText();
    assert.match(text, /^Guarda este sítio como a tua casa e, sempre que estiveres aqui, ficas invisível na Margot\./);
    assert.match(text, /Só tu sabes onde é\./);
    assert.doesNotMatch(text, /noite|dormes|passas aqui/i, 'Sem texto que soe a vigilância');
    assert.deepEqual(await inPopup(tab, 'button').allInnerTexts(), ['Guardar como casa', 'Agora não', 'Não perguntar mais']);
    const card = await inPopup(tab, '.cartao').boundingBox();
    assert.ok(card.width > 280 && card.x >= 0 && card.x + card.width <= 390, 'Cartão cabe no ecrã');
    const background = await inPopup(tab, '.cartao').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(background, scheme === 'dark' ? 'rgb(33, 28, 31)' : 'rgb(255, 253, 250)');
    if (shots) { await tab.waitForTimeout(500); await tab.screenshot({ path: `${shots}/casa-popup-${engine}-${scheme}.png` }); }
    await inPopup(tab, '[data-acao="guardar"]').click();
    await popup(tab).waitFor({ state: 'detached' });
    assert.deepEqual(requests.map(r => r.action), ['status', 'save_suggestion']);
    assert.equal(new URL(tab.url()).search, '', 'O endereço deixa de pedir o pop-up');
    assert.deepEqual(await tab.evaluate(() => window.messages.at(-1)), ['Casa guardada. Aqui ficas invisível.', 'sucesso']);
    assert.ok((await tab.evaluate(() => window.haptics.length)) > 0, 'Toque com háptica');
    const button = tab.locator('#alternar-invisivel');
    assert.equal(await button.getAttribute('data-em-casa'), 'true');
    assert.equal(await button.getAttribute('data-invisivel'), 'true');
    assert.equal(await tab.locator('#alternar-invisivel-estado').innerText(), 'Invisível em casa');
    await button.click();
    await tab.waitForFunction(() => document.getElementById('alternar-invisivel').dataset.emCasa === 'false');
    assert.deepEqual(requests.at(-1), { action: 'visible_until_leaving', value: true });
    assert.equal(await button.getAttribute('data-invisivel'), 'false');
    assert.deepEqual(await tab.evaluate(() => window.messages.at(-1)), ['Estás visível até saíres de casa.', 'sucesso']);
    assert.equal(await tab.evaluate(() => window.MargotPreferencias.obter('invisivel')), false,
      'A escolha manual de invisibilidade não muda');
    await button.click();
    await tab.waitForFunction(() => document.getElementById('alternar-invisivel').dataset.emCasa === 'true');
    assert.deepEqual(requests.at(-1), { action: 'visible_until_leaving', value: false });
    assert.equal(await tab.evaluate(() => window.MargotPreferencias.obter('invisivel')), false);
    await context.close();
    pass(scheme + ': pop-up da notificação, guardar casa e menu invisível em casa');
  }

  for (const [label, action] of [['Agora não', 'ask_later'], ['Não perguntar mais', 'ask_never']]) {
    reset();
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const tab = await context.newPage();
    await tab.goto(base + '/');
    await popup(tab).waitFor();
    await inPopup(tab, `button:has-text("${label}")`).click();
    await popup(tab).waitFor({ state: 'detached' });
    assert.equal(requests.at(-1).action, action);
    await tab.reload();
    await tab.waitForTimeout(800);
    assert.equal(await popup(tab).count(), 0, 'Depois de responder, não volta a aparecer');
    await context.close();
  }
  pass('agora não / não perguntar mais');

  {
    reset({ ask: false });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const tab = await context.newPage();
    await tab.goto(base + '/');
    await tab.waitForTimeout(800);
    assert.equal(await popup(tab).count(), 0, 'Sem pergunta pendente: sem pop-up ao abrir a app');
    reset({ enabled: false });
    await tab.goto(base + '/?casa=sugestao');
    await tab.waitForTimeout(800);
    assert.equal(await popup(tab).count(), 0, 'Fora do rollout: nunca aparece');
    await tab.goto(base + '/settings');
    await tab.waitForTimeout(500);
    assert.equal(await tab.locator('[data-home-settings]').isVisible(), false, 'Fora do rollout: sem secção Casa');
    await context.close();
    pass('sem pergunta ou fora do rollout: nada aparece');
  }

  {
    reset({ lang: 'en' });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const tab = await context.newPage();
    await tab.goto(base + '/?casa=sugestao&lang=en-GB');
    await popup(tab).waitFor();
    assert.equal(await inPopup(tab, 'h2').innerText(), 'Stay invisible at home');
    assert.deepEqual(await inPopup(tab, 'button').allInnerTexts(), ['Save as home', 'Not now', 'Don\'t ask again']);
    await context.close();
    pass('pop-up em inglês');
  }

  for (const scheme of ['light', 'dark']) {
    reset({ ask: false });
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, colorScheme: scheme });
    const tab = await context.newPage();
    tab.on('dialog', dialog => dialog.accept());
    await tab.goto(base + '/settings');
    const section = tab.locator('[data-home-settings]');
    await section.waitFor();
    assert.equal(await section.locator('h2').innerText(), 'Casa');
    assert.equal(await section.locator('[data-home-state]').innerText(), 'Ainda não definiste a tua casa.');
    assert.equal(await section.locator('[data-home-delete]').isVisible(), false);
    await section.locator('[data-home-save]').click();
    await tab.waitForFunction(() => document.querySelector('[data-home-message]').textContent.includes('Casa guardada'));
    assert.equal(requests.at(-1).action, 'save_current');
    assert.equal(await section.locator('[data-home-state]').innerText(), 'Definida · estás em casa e invisível');
    assert.equal(await section.locator('[data-home-save]').innerText(), 'Mudar para o sítio onde estou');
    assert.equal(await section.locator('[data-home-radius]').inputValue(), '100', 'Raio por omissão: 100 m');
    await section.locator('[data-home-radius]').selectOption('200');
    await tab.waitForFunction(() => document.querySelector('[data-home-message]').textContent === 'Raio guardado.');
    assert.deepEqual(requests.at(-1), { action: 'radius', radius_m: 200 });
    await section.locator('[data-home-invisible]').uncheck();
    await tab.waitForFunction(() => /fora de casa|como escolheste/.test(document.querySelector('[data-home-message]').textContent));
    assert.deepEqual(requests.at(-1), { action: 'invisible_at_home', value: false });
    await section.locator('[data-home-test]').click();
    await tab.waitForFunction(() => document.querySelector('[data-home-message]').textContent.startsWith('Fecha a app'));
    assert.equal(requests.at(-1).action, 'test_push');
    const box = await section.boundingBox();
    assert.ok(box.width <= 390 && box.width > 300, 'Secção cabe no ecrã');
    if (shots) await tab.screenshot({ path: `${shots}/casa-definicoes-${engine}-${scheme}.png`, fullPage: true });
    await section.locator('[data-home-delete]').click();
    await tab.waitForFunction(() => document.querySelector('[data-home-message]').textContent === 'Casa apagada.');
    assert.equal(requests.at(-1).action, 'delete');
    assert.equal(await section.locator('[data-home-delete]').isVisible(), false);
    await context.close();
    pass(scheme + ': secção Casa nas Definições');
  }

  {
    // Como na app: abre no início e chega às Definições pela navegação interna, sem recarregar scripts.
    reset({ ask: false });
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const tab = await context.newPage();
    await tab.goto(base + '/');
    await tab.waitForTimeout(500);
    await tab.evaluate((html) => {
      const main = document.createElement('main');
      main.innerHTML = html;
      document.getElementById('gridCanvas').replaceWith(main);
      document.dispatchEvent(new CustomEvent('margot:page-ready'));
    }, homeSection);
    const section = tab.locator('[data-home-settings]');
    await section.waitFor();
    assert.equal(await section.locator('[data-home-state]').innerText(), 'Ainda não definiste a tua casa.');
    await section.locator('[data-home-test]').click();
    await tab.waitForFunction(() => document.querySelector('[data-home-message]').textContent.startsWith('Fecha a app'));
    assert.equal(requests.filter(r => r.action === 'test_push').length, 1, 'Um só pedido, sem ligações duplicadas');
    await context.close();
    pass('Definições abertas pela navegação interna da app');
  }

  {
    reset({ ask: false });
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const tab = await context.newPage();
    await tab.goto(base + '/settings?lang=en-GB');
    const section = tab.locator('[data-home-settings]');
    await section.waitFor();
    assert.equal(await section.locator('h2').innerText(), 'Home');
    assert.equal(await section.locator('[data-home-test]').innerText(), 'Preview the notifications');
    await context.close();
    pass('Definições em inglês');
  }
  console.log(`OK: ${passed} cenários da Casa no browser (${engine}).`);
} finally {
  await browser.close();
  server.close();
}
