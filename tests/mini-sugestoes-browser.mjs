// Browser test of the suggested messages in the mini menu: the real index template (rendered by PHP), CSS and JS,
// with a local fake server. No production server, account, database or message is used.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/mini-sugestoes-browser.mjs
// MARGOT_BROWSER=webkit runs the same scenarios in WebKit; MARGOT_SCREENSHOTS=/dir saves screenshots.
// MARGOT_PART=accounts|layouts|gestures|keyboard|touch|taste|edges runs one part, so they can run at the same time.
// node tests/mini-sugestoes-browser.mjs serve 8123 only serves the page (for a phone or simulator).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serveOnly = process.argv[2] === 'serve';
const engine = process.env.MARGOT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const shots = process.env.MARGOT_SCREENSHOTS || '';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MARTIM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOBODY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SLOW = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const rendered = Object.fromEntries(['on', 'off'].map((mode) => [mode, JSON.parse(execFileSync('php',
  ['-d', 'display_errors=0', resolve(root, 'tests/message-suggestions.php'), 'html', mode], { encoding: 'utf8' }))]));

const cards = {
  pt: [
    { text: 'Olá, Martim! Também gosto de padel! Alinhavas num jogo um dia destes?', kind: 'comum', about: 'Padel' },
    { text: 'Vi no teu perfil que gostas de cães. Tens algum? Como se chama?', kind: 'gosto', about: 'Cães' },
    { text: 'Vi que falas de viajar na tua descrição. A que sítio voltavas já amanhã?', kind: 'descricao', about: 'viajar' }
  ],
  en: [
    { text: 'Hi, Martim! I’m into padel too! Would you be up for a game sometime?', kind: 'comum', about: 'Padel' },
    { text: 'I saw on your profile that you like dogs. Do you have one? What’s their name?', kind: 'gosto', about: 'Cães' },
    { text: 'What was the best part of your week?', kind: 'geral', about: null }
  ]
};
const photo = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${color}"/>
  <circle cx="50" cy="40" r="18" fill="#fff"/><circle cx="50" cy="98" r="36" fill="#fff"/></svg>`;
const person = (id, name, x, y) => `<img class="foto" id="${id}" data-membro-id="${id}" data-nome="${name}" alt="${name}"
  src="/imagens/fotos-perfil/${id.slice(0, 1)}.webp" style="position:absolute;left:${x}%;top:${y}%;width:64px;height:64px">`;

const page = (mode, lang) => `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
  <meta name="csrf-token" content="test-csrf"><title>Margot</title>
  <script>${lang ? `Object.defineProperty(navigator, 'language', { get: () => '${lang}' });` : ''}
    window.membroId = '${ME}'; window.haptics = []; window.sent = []; window.errors = []; window.notices = [];
    window.addEventListener('error', (e) => window.errors.push(String(e.message)));
    window.MargotHaptics = { feedback: (type) => window.haptics.push(type) };
    window.mostrarMensagemTemporaria = (text, type) => window.notices.push([text, type]);
    window.AppWebSocket = { isConnected: () => true, connect() {}, send: (data) => { window.sent.push(data); return true; } };
  </script>
  ${['style', 'index-notificacoes', 'messaging-integration', 'daylies', 'daylies-entry', 'chat']
    .map((name) => `<link rel="stylesheet" href="/estilos/${name}.css">`).join('')}
  ${rendered[mode].styles}
  ${['theme', 'app-interactions'].map((name) => `<link rel="stylesheet" href="/estilos/${name}.css">`).join('')}
  ${['i18n-en', 'i18n-en-2', 'i18n-en-3', 'i18n-en-4', 'i18n-en-5', 'i18n-en-6', 'i18n', 'app-interactions', 'jquery-4.0.0']
    .map((name) => `<script src="/js/${name}.js"></script>`).join('')}
  </head><body><div data-margot-pagina>${rendered[mode].content.replace('<canvas id="gridCanvas"></canvas>',
    '<canvas id="gridCanvas"></canvas>' + person(MARTIM, 'Martim Daniel', 30, 22) + person(NOBODY, 'Rita Sousa', 62, 30) +
    person(SLOW, 'Inês Melo', 24, 40) + person(ONE, 'Rui Maximiliano', 44, 46) + person(ME, 'Eu', 60, 12))}</div></body></html>`;

let requests = [];
let messages = [];
let release = [];
let failNext = false;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (data, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  try {
    if (url.pathname === '/on' || url.pathname === '/off') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(page(url.pathname.slice(1), url.searchParams.get('lang') || ''));
    } else if (url.pathname.startsWith('/message-suggestions/')) {
      const id = url.pathname.split('/')[2];
      requests.push(url.pathname + url.search);
      if (id === NOBODY) return json({ success: false }, 500);
      if (id === SLOW) await new Promise((done) => release.push(done));
      json({ success: true, suggestions: cards[url.searchParams.get('lang')], tastes: id === ONE ? 0 : 6 });
    } else if (url.pathname.startsWith('/messages/')) {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      messages.push(body);
      if (failNext) { failNext = false; return json({ success: false, message: 'Erro' }, 500); }
      json({ success: true, message: { id: 1 } });
    } else if (url.pathname.startsWith('/today/')) {
      json({ success: true, today: null });
    } else if (url.pathname.startsWith('/imagens/')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end(photo({ b: '#7657ff', c: '#e12346', d: '#1a8f5c', e: '#c98a1b' }[url.pathname.split('/').pop()[0]] || '#111'));
    } else {
      const body = await readFile(resolve(root, 'public', '.' + url.pathname));
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css' }[extname(url.pathname)] || 'application/octet-stream');
      res.end(body);
    }
  } catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(serveOnly ? Number(process.argv[3] || 8123) : 0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
if (serveOnly) console.log(`${origin}/on`);
else await run();

async function run() {
  const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({ headless: true,
    ...(process.env.MARGOT_BROWSER_EXECUTABLE && engine === 'chromium' ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}) });
  let checks = 0;
  const check = (value, message) => { assert.ok(value, message); checks++; };
  const equal = (value, expected, message) => { assert.deepEqual(value, expected, message); checks++; };
  const near = (value, expected, tolerance, message) => check(Math.abs(value - expected) <= tolerance, `${message}: ${value} ≈ ${expected}`);

  async function open(mode = 'on', options = {}, lang = 'pt-PT', platform = '') {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, ...options });
    const view = await context.newPage();
    view.setDefaultTimeout(8000);
    if (platform) await view.addInitScript((platform) => {
      const listeners = {};
      window.keyboard = (name, keyboardHeight) => (listeners[name] || []).forEach((listener) => listener({ keyboardHeight }));
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, Plugins: { Keyboard: {
        async addListener(name, listener) { (listeners[name] ||= []).push(listener); return { remove() {} }; },
        async hide() {}, async setAccessoryBarVisible() {}
      } } };
    }, platform);
    await view.goto(`${origin}/${mode}?lang=${lang}`);
    await view.waitForFunction(() => typeof window.fecharMiniMenu === 'function');
    return view;
  }
  // The photo handlers listen to pointer events; the map may move or hide the element, so dispatch them on it.
  const tapPhoto = async (view, id) => {
    await view.evaluate((id) => {
      const target = document.getElementById(id);
      for (const type of ['pointerdown', 'pointerup']) {
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: 50, clientY: 50, pointerId: 1 }));
      }
    }, id);
  };
  // Until the sheet and the cards stop moving, however busy the machine is.
  const settle = async (view) => {
    await view.waitForTimeout(80);
    await view.waitForFunction(() => document.querySelector('.mini-menu').getAnimations({ subtree: true })
      .every((animation) => animation.playState !== 'running' || animation.effect.getTiming().iterations === Infinity));
    await view.waitForTimeout(40);
  };
  const openMenu = async (view, id = MARTIM) => {
    await tapPhoto(view, id);
    if (id === MARTIM) await view.waitForSelector('#mini-sugestoes:not([hidden])', { state: 'attached' });
    await settle(view);
  };
  const state = (view) => view.evaluate(() => {
    const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const section = document.getElementById('mini-sugestoes');
    return { open: document.querySelector('.mini-menu').getAttribute('aria-hidden') === 'false',
      menu: box(document.querySelector('.mini-menu')), form: box(document.querySelector('.mini-menu-mensagem')),
      hey: box(document.getElementById('enviar-hey')), height: innerHeight, width: innerWidth,
      expanded: Boolean(section?.classList.contains('aberta')), inert: section?.inert, hidden: section?.hidden,
      cards: [...document.querySelectorAll('.mini-sugestao')].map(box), value: document.getElementById('mensagem').value,
      pressed: [...document.querySelectorAll('.mini-sugestao')].map((e) => e.getAttribute('aria-pressed')).indexOf('true') };
  });
  // Slow drag with the mouse: the same pointer events a finger sends. Velocity stays under the "flick" limit.
  async function drag(view, from, distance, { ms = 30, steps = 12, hold = false } = {}) {
    await view.mouse.move(from.x, from.y);
    await view.mouse.down();
    for (let i = 1; i <= steps; i++) {
      await view.mouse.move(from.x, from.y + distance * i / steps);
      await view.waitForTimeout(ms);
    }
    if (hold) return;
    await view.mouse.up();
    await settle(view);
  }
  const grip = (s) => ({ x: s.menu.left + 60, y: s.menu.top + 70 });
  const shot = (view, name) => shots ? view.screenshot({ path: `${shots}/${engine}-${name}.png` }) : null;

  const parts = {
    // Accounts that are not testers: no request, no markup, the same sheet as before.
    async accounts() {
      const plain = await open('off');
      requests = [];
      await openMenu(plain, NOBODY);
      const before = await state(plain);
      equal([requests.length, before.cards.length, before.hidden], [0, 0, undefined], 'nothing for other accounts');
      near(before.menu.top, before.height - before.height * 0.72 * 0.85, 1, 'the sheet keeps its place');
      await drag(plain, grip(before), -200);
      near((await state(plain)).menu.top, before.menu.top, 1, 'dragging up still bounces back');
      await drag(plain, grip(before), 120);
      equal((await state(plain)).open, false, 'dragging down still closes');
      equal(await plain.evaluate(() => window.errors), [], 'no errors for other accounts');
      await plain.context().close();
    },

    // Screen sizes and themes, side by side: each one is a page of its own.
    async layouts() {
      await Promise.all([['iphone', {}], ['iphone-dark', { colorScheme: 'dark' }],
        ['se', { viewport: { width: 375, height: 667 } }], ['small-android', { viewport: { width: 360, height: 640 } }],
        ['smallest', { viewport: { width: 320, height: 568 } }], ['tablet', { viewport: { width: 820, height: 1180 } }]].map(async ([name, options]) => {
        const view = await open('on', options);
        await openMenu(view);
        const closed = await state(view);
        near(closed.menu.top, options.viewport?.width === 820 ? closed.height - 612 : closed.height * (1 - 0.72 * 0.85), 1,
          `${name}: the sheet opens where it always did`);
        check(closed.cards.length === 3 && closed.inert && !closed.expanded, `${name}: three cards, still locked`);
        const visible = closed.height - closed.cards[0].top;
        check(visible >= 8 && (visible <= 60 || name === 'tablet'), `${name}: only the tip shows (${visible}px)`);
        check(closed.cards[0].top >= closed.form.bottom, `${name}: the tip does not cover the message field`);
        await shot(view, `${name}-1-normal`);

        await drag(view, grip(closed), -110);
        const up = await state(view);
        check(up.expanded && !up.inert, `${name}: opens`);
        check(up.menu.top >= 0 && up.cards[0].bottom <= up.height - 6, `${name}: whole card visible, sheet inside the screen`);
        near(up.cards[0].top - up.form.bottom, 24, 8, `${name}: cards sit right under the field`);
        check(up.cards[1].left < up.menu.right - 20 && up.cards[1].right > up.menu.right, `${name}: the next card is cut at the side`);
        const link = await view.locator('.mini-sugestoes-gostos').evaluate((e) => {
          const box = e.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, text: e.innerText.trim(), pill: document.querySelector('.mini-sugestao-gosto').innerText };
        });
        check(link.top >= up.cards[0].bottom && link.bottom <= up.height, `${name}: the link sits under the cards, on screen (${link.top}-${link.bottom})`);
        equal([link.text, link.pill], ['Ver todos os gostos de Martim', 'Padel'], `${name}: link and pill`);
        await shot(view, `${name}-2-aberto`);
        equal(await view.evaluate(() => window.errors), [], `${name}: no errors`);
        await view.context().close();
      }));
    },

    async gestures() {
      const view = await open();
      await openMenu(view);
      const normal = await state(view);

      // Weight: a small or hesitant pull does nothing, and the sheet lags behind the finger.
      await drag(view, grip(normal), -40);
      equal((await state(view)).expanded, false, 'a 40px pull falls back');
      near((await state(view)).menu.top, normal.menu.top, 1, 'back to the normal position');
      await drag(view, grip(normal), -50, { hold: true });
      const pulling = normal.menu.top - (await state(view)).menu.top;
      check(pulling > 14 && pulling < 28, `heavy at first: 50px of finger moves ${pulling}px`);
      await view.evaluate(() => { window.haptics = []; });
      await view.mouse.move(60, grip(normal).y - 75);
      equal(await view.evaluate(() => window.haptics), ['interaction'], 'one tick when the pull is enough');
      await view.mouse.move(60, grip(normal).y - 50);
      await view.waitForTimeout(400);
      await view.mouse.up();
      await settle(view);
      equal((await state(view)).expanded, false, 'and it can still be undone');
      // iPhone sends a tap after a short drag: next to the field it opened the keyboard.
      const swallowed = await view.evaluate(async () => {
        const menu = document.querySelector('.mini-menu');
        const send = (type, clientY) => menu.dispatchEvent(new PointerEvent(type,
          { bubbles: true, cancelable: true, clientX: 60, clientY, pointerId: 7 }));
        send('pointerdown', 700); send('pointermove', 680); send('pointermove', 665); send('pointerup', 665);
        return !document.getElementById('mensagem').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      });
      equal(swallowed, true, 'the tap after a short drag does not reach the field');
      await view.waitForTimeout(400);
      await settle(view);
      await view.evaluate(() => window.fecharMiniMenu());
      await openMenu(view);
      // In the page, so that a busy machine does not slow the finger down.
      await view.evaluate(async () => {
        const target = document.querySelector('.mini-menu header h1');
        const send = (type, clientY) => target.dispatchEvent(new PointerEvent(type,
          { bubbles: true, cancelable: true, clientX: 60, clientY, pointerId: 7 }));
        send('pointerdown', 500);
        for (const y of [485, 470, 455]) { await new Promise(requestAnimationFrame); send('pointermove', y); }
        send('pointerup', 455);
      });
      await settle(view);
      equal((await state(view)).expanded, true, 'a quick flick opens');

      // Back down one step, then closed.
      let up = await state(view);
      await drag(view, grip(up), 40);
      equal((await state(view)).expanded, true, 'a small pull down keeps the cards');
      await drag(view, grip(up), 90);
      const back = await state(view);
      equal([back.open, back.expanded], [true, false], 'a pull down hides the cards, not the menu');
      near(back.menu.top, normal.menu.top, 1, 'normal position again');
      await drag(view, grip(back), 120);
      equal((await state(view)).open, false, 'from there a pull down closes');
      requests = [];
      await openMenu(view);
      equal([(await state(view)).expanded, requests.length], [false, 0], 'reopens on the normal position, without asking again');
      await drag(view, grip(normal), -110);
      up = await state(view);
      await drag(view, grip(up), 330);
      equal((await state(view)).open, false, 'a long pull closes from the open position');

      // A drag that starts on the tip of a card moves the sheet; one that starts on a card does not choose it.
      await openMenu(view);
      await drag(view, { x: 120, y: normal.height - 14 }, -110);
      up = await state(view);
      equal([up.expanded, up.value], [true, ''], 'the tip can be dragged');
      await drag(view, { x: 120, y: up.cards[0].top + 60 }, 90);
      equal([(await state(view)).expanded, (await state(view)).value], [false, ''], 'dragging a card does not choose it');
      await view.mouse.click(120, normal.height - 14);
      await settle(view);
      equal([(await state(view)).expanded, (await state(view)).value], [false, ''], 'a tap on the tip does nothing');

      // Lock-in, one card at a time.
      await drag(view, grip(normal), -110);
      const snap = await view.evaluate(() => {
        const track = document.querySelector('[data-sugestoes-trilho]');
        return [getComputedStyle(track).scrollSnapType, getComputedStyle(track).touchAction,
          ...[...track.children].map((e) => getComputedStyle(e).scrollSnapStop)];
      });
      equal(snap, ['x mandatory', 'pan-x', 'always', 'always', 'always'], 'snap rules');
      await view.evaluate(() => { window.haptics = []; document.querySelector('[data-sugestoes-trilho]').scrollBy({ left: 190, behavior: 'smooth' }); });
      await view.waitForTimeout(900);
      const second = await state(view);
      near((second.cards[1].left + second.cards[1].right) / 2, second.width / 2, 4, 'the second card locks in the centre');
      check(second.cards[0].right > 0 && second.cards[2].left < second.width, 'neighbours peek on both sides');
      equal(await view.evaluate(() => window.haptics), ['interaction'], 'one tick per card');
      await shot(view, 'segundo-cartao');

      // Choosing fills the field and sends nothing; choosing again gives the draft back.
      messages = [];
      await view.locator('.mini-sugestao').nth(1).click();
      await settle(view);
      let chosen = await state(view);
      equal([chosen.value, chosen.pressed, chosen.expanded, messages.length], [cards.pt[1].text, 1, true, 0], 'fills the field only');
      check(await view.locator('.mini-compose-send').isVisible(), 'the send button is ready');
      equal(await view.evaluate(() => document.activeElement?.id === 'mensagem'), false, 'the keyboard does not jump up');
      await shot(view, 'escolhido');
      await view.locator('.mini-sugestao').nth(1).click();
      equal([(await state(view)).value, (await state(view)).pressed], ['', -1], 'tapping again undoes it');
      await view.evaluate(() => { const i = document.getElementById('mensagem'); i.value = 'O meu texto'; i.dispatchEvent(new Event('input', { bubbles: true })); });
      await view.locator('.mini-sugestao').nth(1).click();
      await view.locator('.mini-sugestao').nth(1).click();
      equal((await state(view)).value, 'O meu texto', 'a draft is never lost');
      await view.locator('.mini-sugestao').nth(1).click();
      await view.evaluate(() => { const i = document.getElementById('mensagem'); i.value += ' :)'; i.dispatchEvent(new Event('input', { bubbles: true })); });
      equal((await state(view)).pressed, -1, 'editing releases the card');
      await view.locator('.mini-compose-send').click();
      await settle(view);
      const sent = await state(view);
      check(messages.length === 1 && messages[0].includes(cards.pt[1].text + ' :)'), 'sends the edited text once');
      equal([sent.value, sent.expanded, sent.open], ['', false, true], 'back to normal after sending');

      // Hey, options and keyboard still work, from both positions.
      await drag(view, grip(normal), -110);
      await view.locator('#enviar-hey').click();
      equal((await view.evaluate(() => window.sent)).filter((m) => m.type === 'notify'), [{ type: 'notify', destinatario_id: MARTIM }], 'Hey');
      await view.locator('#abrir-acoes-perfil').click();
      await settle(view);
      let actions = await state(view);
      near(actions.menu.top, actions.height * 0.28, 1, 'the options open at the usual height');
      await view.locator('.acoes-perfil-cabecalho [data-fechar-acoes]').first().click();
      await settle(view);
      near((await state(view)).menu.top, normal.menu.top, 1, 'and give the place back');

      // In a browser the page shrinks with the keyboard and a tap outside the field closes it.
      for (const from of ['normal', 'expanded']) {
        if (from === 'expanded') await drag(view, grip(normal), -110);
        const start = await state(view);
        await view.locator('#mensagem').click();
        await view.setViewportSize({ width: 390, height: 844 - 336 });
        await settle(view);
        const typing = await state(view);
        near(typing.form.bottom, typing.height - 12, 2, `${from}: the field sits on the keyboard`);
        // A finger, not the mouse: a touch stays with the element where it started, even when the sheet moves.
        await view.evaluate(() => {
          for (const type of ['pointerdown', 'pointerup']) document.querySelector('.mini-menu header h1')
            .dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7 }));
        });
        await view.setViewportSize({ width: 390, height: 844 });
        await view.waitForTimeout(400);
        await settle(view);
        const after = await state(view);
        near(after.menu.top, start.menu.top, 2, `${from}: same place after the keyboard`);
        equal(after.expanded, start.expanded, `${from}: same state after the keyboard`);
      }

      // An attachment needs the room: the cards leave and come back.
      await view.setInputFiles('#mini-menu-media', { name: 'nota.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('x') });
      await settle(view);
      equal(await view.evaluate(() => [getComputedStyle(document.getElementById('mini-sugestoes')).visibility,
        document.getElementById('mini-sugestoes').classList.contains('aberta')]), ['hidden', false], 'no cards with an attachment');
      await view.locator('.chat-media-remover').click();
      await settle(view);
      equal(await view.evaluate(() => getComputedStyle(document.getElementById('mini-sugestoes')).visibility), 'visible', 'cards back');
      equal(await view.evaluate(() => window.errors), [], 'no errors');

      // Without a pointer: the hidden button opens, the cards are real buttons.
      await view.locator('[data-sugestoes-abrir]').focus();
      await view.keyboard.press('Enter');
      await settle(view);
      equal((await state(view)).expanded, true, 'keyboard and screen readers can open');
      await view.context().close();
    },

    // The app: Capacitor announces the keyboard. iPhone keeps the page size, Android shrinks it.
    async keyboard() {
      for (const platform of ['ios', 'android']) {
        const view = await open('on', {}, 'pt-PT', platform);
        await openMenu(view);
        const normal = await state(view);
        for (const from of ['normal', 'expanded']) {
          if (from === 'expanded') await drag(view, grip(normal), -110);
          const start = await state(view);
          await view.locator('#mensagem').click();
          if (platform === 'android') await view.setViewportSize({ width: 390, height: 844 - 336 });
          await view.evaluate(() => { keyboard('keyboardWillShow', 336); keyboard('keyboardDidShow', 336); });
          await settle(view);
          near((await state(view)).form.bottom, 844 - 336 - 12, 2, `${platform}, ${from}: the field sits on the keyboard`);
          await view.evaluate(() => { document.activeElement.blur(); keyboard('keyboardWillHide', 0); });
          if (platform === 'android') await view.setViewportSize({ width: 390, height: 844 });
          await view.waitForTimeout(350);
          await view.evaluate(() => keyboard('keyboardDidHide', 0));
          await view.waitForTimeout(350);
          await settle(view);
          const after = await state(view);
          near(after.menu.top, start.menu.top, 2, `${platform}, ${from}: same place after the keyboard`);
          equal(after.expanded, start.expanded, `${platform}, ${from}: same state after the keyboard`);
        }
        await view.context().close();
      }
    },

    // Real touches (Chromium only): the browser scrolls the cards, the page drags the sheet.
    async touch() {
      if (engine !== 'chromium') return;
      const view = await open('on', { isMobile: true, viewport: { width: 412, height: 915 } });
      await openMenu(view);
      const cdp = await view.context().newCDPSession(view);
      const finger = async (from, to, steps = 10) => {
        const send = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1 }] : [] });
        await send('touchStart', from);
        for (let i = 1; i <= steps; i++) {
          await send('touchMove', { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
          await view.waitForTimeout(25);
        }
        await send('touchEnd');
        await view.waitForTimeout(700);
        await settle(view);
      };
      await finger({ x: 200, y: 895 }, { x: 206, y: 775 });
      const up = await state(view);
      equal(up.expanded, true, 'a finger on the tip opens');
      const y = up.cards[0].top + 60;
      await finger({ x: 330, y }, { x: 130, y: y + 8 });
      const second = await state(view);
      near((second.cards[1].left + second.cards[1].right) / 2, 206, 4, 'a sideways finger locks the next card');
      near(second.menu.top, up.menu.top, 1, 'without moving the sheet');
      await finger({ x: 390, y }, { x: 20, y }, 4);
      const third = await state(view);
      check(third.cards[2].right <= third.width && third.cards[1].right > 0, 'one card at a time, up to the last');
      await finger({ x: 200, y }, { x: 205, y: y + 100 });
      equal([(await state(view)).expanded, (await state(view)).value], [false, ''], 'a finger down on a card hides them');
      await view.context().close();
    },

    // The interest travels with the message: pill on the card, chip over the field, two fields in the request.
    async taste() {
      const view = await open();
      await openMenu(view);
      const normal = await state(view);
      const chip = () => view.evaluate(() => {
        const e = document.querySelector('.mini-gosto-ficha');
        if (e.hidden) return null;
        const box = e.getBoundingClientRect();
        const form = document.querySelector('.mini-compose-input').getBoundingClientRect();
        const hey = document.getElementById('enviar-hey').getBoundingClientRect();
        return { text: e.innerText.replace(/\s+/g, ' ').trim(), clear: box.bottom <= form.top && box.top >= hey.bottom };
      });
      const field = (name, body = messages.at(-1)) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n(.*)\\r`))?.[1];
      const type = (text) => view.evaluate((text) => {
        const i = document.getElementById('mensagem'); i.value = text; i.dispatchEvent(new Event('input', { bubbles: true }));
      }, text);
      const send = async () => { await view.locator('.mini-compose-send').click(); await settle(view); };
      messages = [];

      await type('Olá');
      equal(await chip(), null, 'a message of my own has no interest');
      await view.evaluate(() => { window.haptics = []; });
      await send();
      equal(await view.evaluate(() => window.haptics), ['shutter'], 'one small tick when a message is sent');
      equal([field('gosto'), field('gosto_origem')], ['', ''], 'and sends none');

      await drag(view, grip(normal), -110);
      await view.locator('.mini-sugestao').nth(1).click();
      equal(await chip(), { text: 'Com base em Cães ×', clear: true }, 'the chip shows, without covering anything');
      await shot(view, 'ficha');
      await type(cards.pt[1].text + ' Conta!');
      equal((await chip())?.text, 'Com base em Cães ×', 'editing keeps the interest');
      await send();
      equal([field('gosto'), field('gosto_origem'), await chip()], ['Cães', 'gosto', null], 'sent with the interest, once');
      await type('Outra coisa');
      await send();
      equal(field('gosto'), '', 'the next message does not inherit it');

      await drag(view, grip(normal), -110);
      await view.locator('.mini-sugestao').nth(2).click();
      equal((await chip())?.text, 'Com base em viajar ×', 'from the description');
      await send();
      equal([field('gosto'), field('gosto_origem')], ['viajar', 'descricao'], 'says where it came from');

      await drag(view, grip(normal), -110);
      await view.locator('.mini-sugestao').nth(0).click();
      await view.locator('.mini-gosto-ficha button').click();
      equal([await chip(), (await state(view)).value], [null, cards.pt[0].text], 'it can be removed and the text stays');
      await type('');
      await view.locator('.mini-sugestao').nth(0).click();
      await type('');
      equal(await chip(), null, 'an empty field has no interest');

      // The draft belongs to one person.
      await view.locator('.mini-sugestao').nth(1).click();
      await view.evaluate(() => window.fecharMiniMenu());
      await openMenu(view, ONE);
      equal([await chip(), (await state(view)).value], [null, ''], 'someone else starts clean');
      equal(await view.locator('.mini-sugestoes-gostos').isVisible(), false, 'no link when there are no interests');
      await view.evaluate(() => window.fecharMiniMenu());
      await openMenu(view);
      equal([(await chip())?.text, (await state(view)).value], ['Com base em Cães ×', cards.pt[1].text], 'the draft comes back with its interest');

      // An unconfirmed send gives back the text and the interest.
      failNext = true;
      await send();
      await view.locator('.mini-compose-recovery').click();
      equal([(await chip())?.text, (await state(view)).value], ['Com base em Cães ×', cards.pt[1].text], 'recovering brings the interest back');
      await view.evaluate(() => document.activeElement.blur());
      await view.waitForTimeout(500);
      await settle(view);

      // With the keyboard open the chip is still there, above the field.
      await view.locator('#mensagem').click();
      await view.setViewportSize({ width: 390, height: 508 });
      await settle(view);
      equal(await chip(), { text: 'Com base em Cães ×', clear: true }, 'visible with the keyboard');
      await shot(view, 'ficha-teclado');
      await view.evaluate(() => {
        for (const type of ['pointerdown', 'pointerup']) document.querySelector('.mini-menu header h1')
          .dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7 }));
      });
      await view.setViewportSize({ width: 390, height: 844 });
      await view.waitForTimeout(400);
      await settle(view);

      // The link opens the profile on the interests.
      await view.evaluate(() => { window.visits = []; window.MargotNavigation = { navigate: (url) => window.visits.push(url) }; });
      if (!(await state(view)).expanded) await drag(view, grip(await state(view)), -110);
      await view.locator('.mini-sugestoes-gostos').click();
      equal(await view.evaluate(() => window.visits), [`${origin}/profile/${MARTIM}?gostos=1`], 'the link goes to the interests');
      equal(await view.evaluate(() => window.errors), [], 'no errors');
      await view.context().close();

      const small = await open('on', { viewport: { width: 320, height: 568 }, colorScheme: 'dark' }, 'en-GB');
      await openMenu(small);
      await drag(small, grip(await state(small)), -200);
      await small.waitForTimeout(400); // Right after a drag, taps are ignored.
      await small.locator('.mini-sugestao').nth(0).click();
      await settle(small);
      equal(await small.evaluate(() => [document.querySelector('.mini-gosto-ficha').innerText.replace(/\s+/g, ' ').trim(),
        document.querySelector('.mini-sugestoes-gostos').innerText.trim()]), ['Based on Padel ×', 'See all of Martim’s interests'], 'English');
      check(await small.evaluate(() => document.querySelector('.mini-gosto-ficha').getBoundingClientRect().top
        >= document.getElementById('enviar-hey').getBoundingClientRect().bottom), 'the chip fits on the smallest screen');
      await shot(small, 'ficha-320-dark');
      await small.context().close();
    },

    async edges() {
      // No answer, a late answer and the member's own photo.
      const other = await open();
      await openMenu(other, NOBODY);
      let quiet = await state(other);
      equal([quiet.open, quiet.hidden, quiet.cards.length], [true, true, 0], 'a server error leaves the plain menu');
      await drag(other, grip(quiet), -200);
      near((await state(other)).menu.top, quiet.menu.top, 1, 'with nothing to show it does not open');
      await drag(other, grip(quiet), 120);
      await openMenu(other, SLOW);
      equal((await state(other)).hidden, true, 'nothing while waiting');
      await drag(other, grip(quiet), 120);
      await openMenu(other);
      release.forEach((done) => done());
      await other.waitForTimeout(200);
      equal((await other.locator('.mini-sugestao-texto').first().textContent()), cards.pt[0].text, 'a late answer for someone else is ignored');
      await drag(other, grip(quiet), 120);
      await openMenu(other, ME);
      equal((await state(other)).hidden, true, 'no suggestions for myself');
      await other.context().close();

      // The longest phrase we can build, on the small screens: nothing cut, all of it on screen.
      const longest = 'Hi, Maximiliano! I saw on your profile that you like going out with friends. '
        + 'Which song gets you straight on the dance floor?';
      const usual = cards.pt;
      cards.pt = [{ text: longest, kind: 'gosto', about: 'Sair com amigos' }, ...usual];
      for (const [width, height] of [[320, 568], [360, 640], [375, 667]]) {
        const small = await open('on', { viewport: { width, height } });
        await openMenu(small);
        await drag(small, grip(await state(small)), -200);
        const fit = await small.locator('.mini-sugestao').first().evaluate((card) => {
          const text = card.querySelector('.mini-sugestao-texto');
          return { cut: text.scrollHeight - text.clientHeight, bottom: document.querySelector('.mini-sugestoes-gostos').getBoundingClientRect().bottom };
        });
        check(fit.cut <= 1, `the longest phrase is not cut at ${width} (${fit.cut}px)`);
        check(fit.bottom <= height, `and the card and the link fit on the screen at ${width} (${fit.bottom})`);
        await shot(small, `mais-comprida-${width}`);
        await small.context().close();
      }
      cards.pt = usual;

      // English, and reduced motion.
      const english = await open('on', { reducedMotion: 'reduce' }, 'en-GB');
      requests = [];
      await openMenu(english);
      await drag(english, grip(await state(english)), -110);
      check(requests[0].endsWith('?lang=en'), 'asks in English');
      equal(await english.locator('.mini-sugestao-etiqueta').allInnerTexts().then((t) => t.map((s) => s.replace(/\s+/g, ' ').trim())),
        ['Padel In common', 'Cães', 'To get started'], 'labels in English, interests untouched');
      equal((await state(english)).expanded, true, 'works with reduced motion');
      await shot(english, 'ingles');
      await english.context().close();
    }
  };
  const only = process.env.MARGOT_PART;
  try {
    for (const [name, part] of Object.entries(parts)) if (!only || only === name) await part();
    console.log(`Mini menu suggestions (${engine}${only ? ', ' + only : ''}): ${checks} checks passed`);
  } finally {
    await browser.close();
    server.close();
  }
}
