// Browser test of asking about an interest: pressing and holding it in the profile, the box that opens, and the
// context the other person sees in the chat. Real templates (rendered by PHP), CSS and JS, with a local fake server.
// No production server, account, database or message is used.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/gosto-pergunta-browser.mjs
// MARGOT_BROWSER=webkit runs the same scenarios in WebKit; MARGOT_SCREENSHOTS=/dir saves screenshots.
// MARGOT_PART=layouts|hold|send|keyboard|chat runs one part, so they can run at the same time.
// node tests/gosto-pergunta-browser.mjs serve 8124 only serves the pages (/profile, /plain, /chat).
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
const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BRUNO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const rendered = JSON.parse(execFileSync('php',
  ['-d', 'display_errors=0', resolve(root, 'tests/message-taste.php'), 'html'], { encoding: 'utf8', maxBuffer: 1 << 26 }));
const questions = {
  pt: [
    { question: 'Quantos por dia?', text: 'Vi que gostas de café. Quantos por dia?' },
    { question: 'Qual é o melhor café da zona?', text: 'Reparei no café no teu perfil. Qual é o melhor café da zona?' },
    { question: 'Com ou sem açúcar?', text: 'Vi no teu perfil que gostas de café. Com ou sem açúcar?' }
  ],
  en: [{ question: 'How many a day?', text: 'I saw that you like coffee. How many a day?' }]
};

// Fakes for the app around the page: haptics, socket, notices and, when asked, the native keyboard.
const shell = `<script>
  (() => {
    const query = new URLSearchParams(location.search);
    if (query.get('lang')) Object.defineProperty(navigator, 'language', { get: () => query.get('lang') });
    window.haptics = []; window.sent = []; window.errors = []; window.notices = [];
    window.addEventListener('error', (e) => window.errors.push(String(e.message)));
    const define = (name, value) => Object.defineProperty(window, name, { get: () => value, set() {}, configurable: true });
    define('MargotHaptics', { feedback: (type) => window.haptics.push(type), play() {}, cancel() {} });
    define('mostrarMensagemTemporaria', (text, type) => window.notices.push([text, type]));
    define('AppWebSocket', { isConnected: () => true, connect() {}, profileAccessToken: () => 'f'.repeat(64),
      send: (data) => { window.sent.push(data); return true; } });
    if (query.get('native')) {
      const listeners = {};
      window.keyboard = (name, keyboardHeight) => (listeners[name] || []).forEach((listener) => listener({ keyboardHeight }));
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => query.get('native'), Plugins: { Keyboard: {
        async addListener(name, listener) { (listeners[name] ||= []).push(listener); return { remove() {} }; },
        async hide() {}, async setAccessoryBarVisible() {}
      } } };
    }
  })();
</script>`;
// Scripts of the layout that need the network or the native app; the page's own scripts are all real.
const unneeded = /<script[^>]+js\/(?:websocket[^"]*|deep-links|push-notifications|permission-experience|preferencias|index-notificacoes|hey-vibracao|app-update|app-version|javascript-geral|menu-invisivel|location-[^"]*|background-location|home-location|welcome-onboarding|experience-feedback|notice-pacing|invite[^"]*|privacy-[^"]*|daylies|today[^"]*|halloween[^"]*|activity-reminders|discovery-tutorial|native-version-gate|navegacao-documento|install-app|login|camara-nativa|margot-gesture-feedback|chat-entry-motion|account-confirmation)\.js[^>]*><\/script>/g;
const document = (html) => html.replace(/<head>/i, '<head>' + shell).replace(unneeded, '');

let messages = [];
let asked = [];
let answer = null;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (data, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  try {
    if (['/profile', '/plain', '/chat'].includes(url.pathname)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(document(rendered[url.pathname.slice(1)]));
    } else if (url.pathname.startsWith('/message-suggestions/')) {
      asked.push(url.pathname + url.search);
      const taste = url.searchParams.get('gosto');
      if (taste === 'Benfica') return json({ success: false }, 500);
      json({ success: true, questions: taste === 'Cães' ? [] : questions[url.searchParams.get('lang')] });
    } else if (url.pathname.startsWith('/messages/')) {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      if (!body.includes('name="mensagem"')) return json({ success: true, messages: [], unread_count: 0 });
      messages.push(body);
      if (answer) return answer(json);
      json({ success: true, message: { id: 77 } }, 201);
    } else if (url.pathname.startsWith('/imagens/')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#7657ff"/><circle cx="50" cy="40" r="18" fill="#fff"/><circle cx="50" cy="98" r="36" fill="#fff"/></svg>');
    } else {
      const body = await readFile(resolve(root, 'public', '.' + url.pathname));
      res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css' }[extname(url.pathname)] || 'application/octet-stream');
      res.end(body);
    }
  } catch { res.writeHead(404).end('{}'); }
});
await new Promise((done) => server.listen(serveOnly ? Number(process.argv[3] || 8124) : 0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
if (serveOnly) console.log(`${origin}/profile?gostos=1`);
else await run();

async function run() {
  const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({ headless: true,
    ...(process.env.MARGOT_BROWSER_EXECUTABLE && engine === 'chromium' ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}) });
  let checks = 0;
  const check = (value, message) => { assert.ok(value, message); checks++; };
  const equal = (value, expected, message) => { assert.deepEqual(value, expected, message); checks++; };
  const shot = (view, name) => shots ? view.screenshot({ path: `${shots}/${engine}-gosto-${name}.png` }) : null;

  async function open(path, options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, ...options });
    const view = await context.newPage();
    view.setDefaultTimeout(8000);
    await view.goto(origin + path);
    await view.waitForTimeout(250);
    return view;
  }
  const card = (view, name) => view.locator(`.perfil-gosto[data-gosto="${name}"]`);
  const press = async (view, name, ms, move = null) => {
    await card(view, name).scrollIntoViewIfNeeded();
    const box = await card(view, name).boundingBox();
    await view.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await view.mouse.down();
    if (move) await view.mouse.move(box.x + box.width / 2 + move[0], box.y + box.height / 2 + move[1], { steps: 3 });
    await view.waitForTimeout(ms);
  };
  const hold = async (view, name) => {
    await press(view, name, 480);
    await view.mouse.up();
    await view.waitForTimeout(620);
  };
  const state = (view) => view.evaluate(() => {
    const box = (e) => { const r = e?.getBoundingClientRect(); return r && { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width }; };
    const dialog = document.getElementById('gosto-pergunta');
    return { open: !dialog.hidden && dialog.classList.contains('aberta'), hidden: dialog.hidden,
      title: dialog.querySelector('label').innerText, card: dialog.querySelector('.perfil-gosto-nome')?.innerText,
      cardBox: box(dialog.querySelector('[data-gosto-cartao] > *')), field: box(dialog.querySelector('.gosto-pergunta-campo')),
      box: box(dialog.querySelector('form')), value: dialog.querySelector('textarea').value,
      ready: !dialog.querySelector('[type="submit"]').disabled, error: dialog.querySelector('[role="alert"]').innerText,
      ideas: [...dialog.querySelectorAll('.gosto-pergunta-ideias button')].map((b) => b.innerText),
      locked: document.body.classList.contains('perfil-modal-aberta'), width: innerWidth, height: innerHeight, errors: window.errors };
  });
  const part = (name, body = messages.at(-1)) => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^]*?)\\r\\n--`))?.[1];

  const parts = {
    async layouts() {
      await Promise.all([['iphone', {}], ['dark', { colorScheme: 'dark' }], ['se', { viewport: { width: 375, height: 667 } }],
        ['android', { viewport: { width: 360, height: 640 } }], ['smallest', { viewport: { width: 320, height: 568 } }],
        ['tablet', { viewport: { width: 820, height: 1180 } }]].map(async ([name, options]) => {
        const view = await open('/profile?gostos=1', options);
        // On a tall screen the page ends before the section reaches the top: then it is scrolled as far as it goes.
        const [top, height, end] = await view.evaluate(() => { const p = document.getElementById('perfil');
          return [document.getElementById('adicional').getBoundingClientRect().top, innerHeight, p.scrollTop + p.clientHeight >= p.scrollHeight - 2]; });
        check(top >= 40 && (top < height * 0.35 || end), `${name}: opens on the interests (${top} of ${height})`);
        equal(await view.locator('.perfil-gostos-dica').innerText(), 'Segura num gosto para perguntares sobre ele.', `${name}: says how`);
        await shot(view, `${name}-1-perfil`);
        const before = await card(view, 'Café').boundingBox();
        await hold(view, 'Café');
        const s = await state(view);
        equal([s.open, s.card, s.title, s.locked], [true, 'Café', 'Perguntar com base neste gosto', true], `${name}: the box opens`);
        check(s.cardBox.width > before.width || name === 'tablet', `${name}: the interest grew (${before.width} → ${s.cardBox.width})`);
        check(s.cardBox.top >= 0 && s.cardBox.bottom <= s.box.top && s.box.left >= 0 && s.box.right <= s.width && s.box.bottom <= s.height,
          `${name}: card above the box, all on screen`);
        equal(s.ideas, questions.pt.map((q) => q.question), `${name}: ideas for this interest`);
        equal(s.errors, [], `${name}: no errors`);
        check(await view.evaluate(() => {
          const bar = document.querySelector('#menuPrincipal ul').getBoundingClientRect();
          return bar.width > 0 && Boolean(document.elementFromPoint(bar.left + bar.width / 2, bar.top + bar.height / 2)?.closest('#gosto-pergunta'));
        }), `${name}: the tab bar cannot be tapped behind the box`);
        await shot(view, `${name}-2-caixa`);
        await view.context().close();
      }));
      const plain = await open('/plain');
      equal(await plain.evaluate(() => [document.querySelector('[data-gosto]'), document.getElementById('gosto-pergunta'),
        document.querySelector('.perfil-gostos-dica'), window.errors.length]), [null, null, null, 0], 'nothing for the other accounts');
      await plain.context().close();
    },

    async hold() {
      const view = await open('/profile');
      // The existing notice about shared interests has haptics of its own.
      await view.waitForFunction(() => window.haptics.includes('heySent'));
      await view.evaluate(() => { window.haptics = []; });
      await press(view, 'Café', 150);
      check(await card(view, 'Café').evaluate((e) => e.classList.contains('a-segurar')), 'grows under the finger');
      await view.mouse.up();
      await view.waitForTimeout(450);
      equal([(await state(view)).hidden, await view.evaluate(() => window.haptics)], [true, []], 'a tap does nothing');
      await press(view, 'Café', 450, [0, 24]);
      await view.mouse.up();
      equal((await state(view)).hidden, true, 'a finger that moves is scrolling');
      await press(view, 'Café', 480);
      equal(await view.evaluate(() => window.haptics), ['heySent'], 'one haptic when it opens');
      await view.waitForTimeout(500);
      const holding = await state(view);
      equal([holding.open, holding.value, holding.ready], [true, '', false], 'open before the finger leaves');
      await view.mouse.up();
      await view.waitForTimeout(100);
      equal((await state(view)).open, true, 'letting go does not close it');
      check(await view.evaluate(() => getComputedStyle(document.querySelector('.perfil-gosto[data-gosto="Café"]')).visibility === 'hidden'),
        'the interest left its place');

      // Ideas fill the box and can be undone; what was written survives closing.
      await view.locator('.gosto-pergunta-ideias button').first().click();
      let s = await state(view);
      equal([s.value, s.ready, messages.length], [questions.pt[0].text, true, 0], 'an idea fills the box, sends nothing');
      await shot(view, 'ideia');
      await view.locator('.gosto-pergunta-ideias button').first().click();
      equal((await state(view)).value, '', 'tapping again clears it');
      await view.locator('#gosto-pergunta-texto').fill('Moka ou expresso?');
      await view.mouse.click(195, 830);
      await view.waitForTimeout(350);
      s = await state(view);
      equal([s.hidden, s.locked], [true, false], 'a tap outside closes');
      check(await card(view, 'Café').isVisible(), 'the interest is back');
      await hold(view, 'Padel');
      equal([(await state(view)).card, (await state(view)).value], ['Padel', ''], 'another interest starts clean');
      await view.locator('.gosto-pergunta-fechar').click();
      await view.waitForTimeout(350);
      await hold(view, 'Café');
      equal((await state(view)).value, 'Moka ou expresso?', 'the draft was kept');
      await view.keyboard.press('Escape');
      await view.waitForTimeout(350);
      equal((await state(view)).hidden, true, 'Escape closes');

      // No ideas, a server error, and an odd name.
      for (const name of ['Cães', 'Benfica', 'Fotografia <analógica>']) {
        await hold(view, name);
        const odd = await state(view);
        equal([odd.open, odd.card, odd.ideas.length], [true, name, name.startsWith('Foto') ? 3 : 0], name);
        await view.keyboard.press('Escape');
        await view.waitForTimeout(350);
      }
      check(asked.at(-1).endsWith('gosto=' + encodeURIComponent('Fotografia <analógica>')), 'asks for that interest');

      // Without a finger.
      await card(view, 'Padel').locator('.perfil-gosto-perguntar').focus();
      await view.keyboard.press('Enter');
      await view.waitForTimeout(600);
      equal((await state(view)).card, 'Padel', 'keyboard and screen readers can open it');
      equal(await view.evaluate(() => document.activeElement.id), 'gosto-pergunta', 'focus goes in');
      for (let i = 0; i < 9; i++) await view.keyboard.press('Tab');
      check(await view.evaluate(() => document.getElementById('gosto-pergunta').contains(document.activeElement)), 'and stays in');
      await view.keyboard.press('Escape');
      await view.waitForTimeout(350);
      check(await view.evaluate(() => document.activeElement.classList.contains('perfil-gosto-perguntar')), 'and goes back');

      // Leaving the page with the box open.
      await hold(view, 'Café');
      await view.evaluate(() => document.dispatchEvent(new CustomEvent('margot:page-leave')));
      equal(await view.evaluate(() => [document.body.classList.contains('perfil-modal-aberta'), window.errors]), [false, []], 'leaves nothing behind');
      await view.context().close();

      if (engine === 'chromium') {
        // Real touches: the browser decides what is a scroll.
        const phone = await open('/profile?gostos=1', { isMobile: true, viewport: { width: 412, height: 915 } });
        const cdp = await phone.context().newCDPSession(phone);
        const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1 }] : [] });
        const box = await card(phone, 'Café').boundingBox();
        const at = { x: box.x + 40, y: box.y + 30 };
        const top = () => phone.evaluate(() => document.getElementById('perfil').scrollTop);
        await touch('touchStart', at);
        for (let i = 1; i <= 6; i++) { await touch('touchMove', { x: at.x, y: at.y + i * 18 }); await phone.waitForTimeout(20); }
        await phone.waitForTimeout(450);
        await touch('touchEnd');
        equal((await state(phone)).hidden, true, 'a finger can still scroll from an interest');
        await phone.waitForTimeout(500);
        const again = await card(phone, 'Café').boundingBox();
        const still = { x: again.x + 40, y: again.y + 30 };
        await touch('touchStart', still);
        await phone.waitForTimeout(480);
        const held = await top();
        for (let i = 1; i <= 6; i++) { await touch('touchMove', { x: still.x, y: still.y - i * 18 }); await phone.waitForTimeout(20); }
        await touch('touchEnd');
        await phone.waitForTimeout(500);
        equal([(await state(phone)).open, await top()], [true, held], 'a held finger opens it and no longer scrolls');
        await phone.context().close();
      }
    },

    async send() {
      const view = await open('/profile');
      messages = [];
      await view.waitForFunction(() => window.haptics.includes('heySent'));
      await hold(view, 'Café');
      await view.evaluate(() => { window.haptics = []; });
      await view.locator('#gosto-pergunta-texto').fill('  Moka ou expresso?  ');
      let release;
      answer = (json) => { release = () => json({ success: true, message: { id: 77 } }, 201); };
      await view.locator('.gosto-pergunta-enviar').click();
      await view.waitForTimeout(150);
      equal([(await state(view)).open, (await state(view)).ready], [true, false], 'waits for the server');
      await view.keyboard.press('Escape');
      await view.locator('.gosto-pergunta-caixa').evaluate((form) => form.requestSubmit());
      await view.waitForTimeout(150);
      equal([(await state(view)).open, messages.length], [true, 1], 'cannot be closed or sent twice meanwhile');
      release();
      await view.waitForTimeout(450);
      const s = await state(view);
      equal([s.hidden, s.locked], [true, false], 'closes once sent');
      equal(['action', 'mensagem', 'gosto', 'gosto_origem', 'profile_access_token'].map((name) => part(name)),
        ['send', 'Moka ou expresso?', 'Café', 'gosto', 'f'.repeat(64)], 'the request');
      equal(await view.evaluate(() => [window.sent, window.notices, window.haptics]),
        [[{ type: 'chat_publish', message_id: 77 }], [['Mensagem enviada.', 'sucesso']], ['heySent']], 'live for the other person, and says so');
      await hold(view, 'Café');
      equal((await state(view)).value, '', 'the draft is gone');

      // Refused by the server, and a broken answer: the text stays.
      answer = (json) => json({ success: false, message: 'Já enviaste duas mensagens. Quando a outra pessoa responder, podes continuar.' }, 403);
      await view.locator('#gosto-pergunta-texto').fill('Outra');
      await view.locator('.gosto-pergunta-enviar').click();
      await view.waitForTimeout(250);
      let failed = await state(view);
      equal([failed.open, failed.value, failed.ready], [true, 'Outra', true], 'a refusal keeps the text');
      check(failed.error.startsWith('Já enviaste duas mensagens.'), 'and says why');
      await shot(view, 'recusada');
      answer = () => server.closeAllConnections();
      await view.locator('.gosto-pergunta-enviar').click();
      await view.waitForTimeout(400);
      failed = await state(view);
      equal([failed.value, failed.error], ['Outra', 'Envio não confirmado. Verifica a conversa antes de voltares a enviar.'], 'no answer');
      answer = null;
      await view.locator('#gosto-pergunta-texto').fill('Outra vez');
      equal((await state(view)).error, '', 'writing clears the error');
      equal((await state(view)).errors, [], 'no errors');
      await view.context().close();

      const english = await open('/profile?lang=en-GB&gostos=1', { reducedMotion: 'reduce' });
      equal(await english.locator('.perfil-gostos-dica').innerText(), 'Press and hold an interest to ask about it.', 'English hint');
      equal(await card(english, 'Café').locator('.perfil-gosto-perguntar').getAttribute('aria-label'), 'Ask about Café', 'English button');
      await hold(english, 'Café');
      const en = await state(english);
      equal([en.title, en.card, en.ideas], ['Ask based on this interest', 'Café', ['How many a day?']], 'English box, interest untouched');
      equal(await english.locator('#gosto-pergunta-texto').getAttribute('placeholder'), 'Write your question…', 'English placeholder');
      await shot(english, 'ingles');
      await english.context().close();
    },

    // iPhone keeps the page size, Android shrinks it; on both the box stays above the keyboard.
    async keyboard() {
      for (const [platform, width, height, size] of [['ios', 390, 844, 336], ['ios', 375, 667, 260], ['ios', 320, 568, 253],
        ['android', 412, 915, 340], ['android', 360, 640, 280]]) {
        const view = await open(`/profile?native=${platform}`, { viewport: { width, height } });
        await hold(view, 'Café');
        await view.locator('#gosto-pergunta-texto').click();
        if (platform === 'android') await view.setViewportSize({ width, height: height - size });
        await view.evaluate((size) => { keyboard('keyboardWillShow', size); keyboard('keyboardDidShow', size); }, size);
        await view.waitForTimeout(400);
        const typing = await state(view);
        check(typing.open && typing.field.bottom <= height - size && typing.field.top >= 0,
          `${platform} ${width}: the field is above the keyboard (${typing.field.bottom} ≤ ${height - size})`);
        check(typing.cardBox.bottom > 20, `${platform} ${width}: the interest is still in sight`);
        await view.locator('#gosto-pergunta-texto').fill('Uma pergunta bem comprida, daquelas que ocupam várias linhas porque a pessoa tem mesmo muito para dizer sobre café e sobre máquinas de café.');
        await view.waitForTimeout(150);
        const long = await view.locator('.gosto-pergunta-enviar').boundingBox();
        check(long.y + long.height <= height - size, `${platform} ${width}: with several lines the button is still there (${long.y + long.height})`);
        await shot(view, `teclado-${platform}-${width}`);
        if (platform === 'android') await view.setViewportSize({ width, height });
        await view.evaluate(() => { document.activeElement.blur(); keyboard('keyboardWillHide', 0); keyboard('keyboardDidHide', 0); });
        await view.waitForTimeout(400);
        equal([(await state(view)).open, await view.evaluate(() => document.getElementById('gosto-pergunta').classList.contains('com-teclado'))],
          [true, false], `${platform} ${width}: still open after the keyboard`);
        equal((await state(view)).errors, [], `${platform} ${width}: no errors`);
        await view.context().close();
      }
    },

    // What each side sees, rendered by the server and by the page: the two must match.
    async chat() {
      for (const [lang, colorScheme, captions] of [
        ['pt-PT', 'light', ['Bruno perguntou-te com base no teu gosto', 'Perguntaste com base neste gosto', 'Bruno escreveu-te com base na tua descrição']],
        ['en-GB', 'dark', ['Bruno asked you based on your interest', 'You asked based on this interest', 'Bruno wrote to you based on your bio']]]) {
        const view = await open(`/chat?lang=${lang}`, { colorScheme });
        const read = () => view.evaluate(() => [...document.querySelectorAll('.chat-mensagem')].map((e) => {
          const context = e.querySelector('.chat-gosto');
          if (!context) return null;
          const pill = e.querySelector('.chat-gosto-pilula');
          const bubble = e.querySelector('.chat-balao').getBoundingClientRect();
          const box = pill.getBoundingClientRect();
          return { caption: e.querySelector('.chat-gosto-legenda').innerText.trim(), pill: pill.innerText.trim(), above: box.bottom <= bubble.top,
            side: Math.abs(e.classList.contains('minha') ? box.right - bubble.right : box.left - bubble.left) < 2 };
        }));
        const expected = [[captions[0], 'Padel'], null, [captions[1], 'Café'], [captions[2], 'viajar']]
          .map((c) => c && { caption: c[0], pill: c[1], above: true, side: true });
        equal(await read(), expected, `${lang}: caption and pill over the bubble, on its side`);
        await shot(view, `chat-${colorScheme}`);

        // The same messages arriving live, through the page's own rendering.
        await view.evaluate(([ana, bruno]) => {
          const add = (id, from, texto, taste) => window.dispatchEvent(new CustomEvent('app:chat-message', { detail: { message: {
            id, emissor_id: from, destinatario_id: from === ana ? bruno : ana, minha: from === ana, emissor_nome: from === ana ? 'Ana Teste' : 'Bruno Teste',
            texto, tipo: 'texto', lida: false, criada_em: '2026-12-29 13:00:00', reply: null, reactions: [], ...(taste ? { taste } : {}) } } }));
          document.querySelectorAll('.chat-mensagem').forEach((e) => e.remove());
          add(11, bruno, 'Alinhas num jogo?', { name: 'Padel', source: 'gosto' });
          add(12, ana, 'Bora!');
          add(13, ana, 'Quantos por dia?', { name: 'Café', source: 'gosto' });
          add(14, bruno, 'Também adoro.', { name: 'viajar', source: 'descricao' });
        }, [ANA, BRUNO]);
        await view.waitForTimeout(400);
        equal(await read(), expected, `${lang}: live messages look the same`);
        equal(await view.evaluate(() => window.errors), [], `${lang}: no errors`);
        await view.context().close();
      }
    }
  };
  const only = process.env.MARGOT_PART;
  try {
    for (const [name, body] of Object.entries(parts)) if (!only || only === name) await body();
    console.log(`Asking about an interest (${engine}${only ? ', ' + only : ''}): ${checks} checks passed`);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}
