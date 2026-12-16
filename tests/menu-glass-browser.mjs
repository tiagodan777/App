// Browser tests for the Liquid Glass main menu: glass, labels, the lens and the slide gesture.
// No production server, account, database or message is used.
// MARGOT_PLAYWRIGHT_MODULE=/tmp/margot-browser/node_modules/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/menu-glass-browser.mjs
// MARGOT_BROWSER=webkit node tests/menu-glass-browser.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The real menu markup from the layout.
const layout = await readFile(resolve(root, 'templates/layout.html'), 'utf8');
const menu = layout.slice(layout.indexOf('<footer id="menuPrincipal"'), layout.indexOf('</footer>') + 9)
  .replaceAll('{{ doc_root }}', '/').replaceAll('{{ session.id }}', '1');
assert.ok(menu.includes('data-margot-no-back-swipe'), 'menu blocks the back swipe');

const titles = { '/index': 'Início', '/messages': 'Mensagens', '/profile/1': 'Perfil' };
const script = name => `<script src="/js/${name}.js"></script>`;
function html(path) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teste Margot</title>
    <link rel="stylesheet" href="/estilos/style.css"><link rel="stylesheet" href="/estilos/theme.css"><link rel="stylesheet" href="/estilos/app-interactions.css">
    <style>body{margin:0;font:16px Arial;background:linear-gradient(#f59,#59f)}main{height:1600px}</style>
    ${script('jquery-4.0.0')}</head><body>
    ${script('app-interactions')}
    <div data-margot-pagina><main id="pagina">${titles[path] || 'Outra'}</main></div>${menu}
    <script>window.membroId=1;window.requestIdleCallback=()=>0;</script>
    ${script('experience-feedback')}${script('javascript-geral')}
    </body></html>`;
}
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (/^\/(js|estilos)\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {
      res.setHeader('Content-Type', extname(url.pathname) === '.js' ? 'text/javascript' : 'text/css');
      res.end(await readFile(resolve(root, 'public', '.' + url.pathname)));
    } else if (url.pathname.startsWith('/imagens/')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><rect width="26" height="26" fill="#333"/></svg>');
    } else if (url.pathname === '/favicon.ico') {
      res.writeHead(204).end();
    } else {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(html(url.pathname));
    }
  } catch (error) { res.writeHead(404).end(String(error)); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browserName = process.env.MARGOT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const engine = browserName === 'webkit' ? webkit : chromium;
const browser = await engine.launch({ headless: true, ...(process.env.MARGOT_BROWSER_EXECUTABLE && browserName === 'chromium' ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}) });
const errors = [];
let checks = 0;
async function check(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }

async function fresh(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.haptics = [];
    window.MargotHaptics = { feedback: type => haptics.push(type), play: type => haptics.push(type) };
    // Survives SPA navigation, but not a full reload.
    window.spaMarker = 'same-document';
  });
  await page.goto(origin + '/index');
  await page.waitForFunction(() => document.querySelector('#menuPrincipal > nav > ul')?.dataset.menuReady === 'true');
  await page.waitForTimeout(400); // theme colour transitions
  return page;
}
async function settled(page, path) {
  await page.waitForFunction(path => location.pathname === path && !document.body.hasAttribute('aria-busy') &&
    document.getElementById('pagina'), path);
}
const bar = page => page.locator('#menuPrincipal > nav > ul');
async function centers(page) {
  // Measure a resting bar: the lens has collapsed back into the pill.
  await page.waitForFunction(() => document.querySelector('#menuPrincipal > nav > ul').dataset.menuLens !== 'true');
  await page.waitForTimeout(450);
  return page.evaluate(() => {
    const ul = document.querySelector('#menuPrincipal > nav > ul');
    const items = [...ul.querySelectorAll(':scope > li > a, :scope > li > button')].map(e => e.getBoundingClientRect());
    const r = ul.getBoundingClientRect();
    return { y: r.top + r.height / 2, xs: items.map(b => b.left + b.width / 2) };
  });
}
const state = page => page.evaluate(() => {
  const ul = document.querySelector('#menuPrincipal > nav > ul');
  const lens = ul.querySelector(':scope > li.menu-lente');
  const r = ul.getBoundingClientRect();
  const px = name => parseFloat(ul.style.getPropertyValue(name));
  return {
    path: location.pathname,
    marker: window.spaMarker,
    haptics: haptics.length,
    lens: ul.dataset.menuLens === 'true',
    dragging: ul.dataset.menuDragging === 'true',
    current: ul.querySelector('a[aria-current="page"]')?.getAttribute('aria-label'),
    lensCenter: r.left + px('--menu-lente-x') + px('--menu-lente-w') / 2,
    lensTaller: px('--menu-lente-h') > ul.clientHeight,
    pillCenter: r.left + px('--menu-choice-x') + px('--menu-choice-width') / 2,
    copy: lens ? [...lens.querySelectorAll('.menu-rotulo')].map(e => e.textContent) : [],
    copyIds: lens ? lens.querySelectorAll('[id]').length : -1,
    copyScale: lens ? getComputedStyle(lens.querySelector('.menu-lente-itens')).transform : ''
  };
});
const frame = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

// Mouse drives pointer events in every engine; CDP touch checks the real touch path in Chromium.
function driver(page, kind) {
  let cdp = null;
  const touch = async (type, x, y) => {
    cdp ||= await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  };
  return {
    down: (x, y) => kind === 'touch' ? touch('touchStart', x, y) : page.mouse.move(x, y).then(() => page.mouse.down()),
    move: (x, y) => kind === 'touch' ? touch('touchMove', x, y) : page.mouse.move(x, y),
    up: (x, y) => kind === 'touch' ? touch('touchEnd', x, y) : page.mouse.up()
  };
}
async function slide(d, from, to, y, steps = 12) {
  for (let i = 1; i <= steps; i++) await d.move(from + (to - from) * i / steps, y);
}

const kinds = browserName === 'chromium' ? ['mouse', 'touch'] : ['mouse'];
try {
  for (const colorScheme of ['light', 'dark']) {
    const page = await fresh({ colorScheme });
    await check(`glass bar, labels and coloured selected tab (${colorScheme})`, async () => {
      const style = await bar(page).evaluate(e => {
        const s = getComputedStyle(e);
        return {
          filter: s.backdropFilter || s.webkitBackdropFilter, radius: parseFloat(s.borderTopLeftRadius), height: e.offsetHeight,
          tint: Number((s.backgroundColor.match(/[\d.]+(?=\))/) || ['1'])[0]), touch: s.touchAction,
          labels: [...e.querySelectorAll(':scope > li > * > .menu-rotulo')].map(l => l.textContent.trim()),
          selected: getComputedStyle(e.querySelector('a[aria-current="page"]')).color,
          other: getComputedStyle(e.querySelector('a:not([aria-current])')).color,
          icon: getComputedStyle(e.querySelector('a[aria-current="page"] img')).backgroundColor,
          pill: getComputedStyle(e, '::before').opacity
        };
      });
      assert.match(style.filter, /blur\(8px\)/);
      assert.ok(style.tint <= 0.45, 'barely tinted glass: ' + style.tint);
      assert.ok(style.radius >= style.height / 2, 'capsule corners');
      assert.deepEqual(style.labels, ['Início', 'Mensagens', 'Perfil', 'Invisível']);
      assert.notEqual(style.selected, style.other, 'selected tab is coloured');
      assert.equal(style.icon, style.selected, 'the icon takes the selected colour');
      assert.equal(style.pill, '1', 'pill under the selected tab');
      if (browserName === 'chromium') assert.equal(style.touch, 'none');
      const bottom = await page.locator('#menuPrincipal').evaluate(e => innerHeight - e.getBoundingClientRect().bottom);
      assert.ok(bottom >= 17, 'menu stays above the bottom safe area');
      const s = await state(page);
      assert.deepEqual(s.copy, ['Início', 'Mensagens', 'Perfil', 'Invisível'], 'the lens holds a copy of the bar');
      assert.equal(s.copyIds, 0, 'the copy has no duplicate ids');
      assert.equal(s.lens, false);
    });
    await page.context().close();
  }

  for (const kind of kinds) {
    let page = await fresh(kind === 'touch' ? { hasTouch: true, isMobile: true } : {});
    let d = driver(page, kind);
    await check(`pressing shows the lens and a tap navigates through the SPA (${kind})`, async () => {
      const { xs, y } = await centers(page);
      await d.down(xs[1], y);
      await frame(page);
      let s = await state(page);
      assert.equal(s.lens, true, 'the lens appears on press');
      assert.ok(s.lensTaller, 'the lens is taller than the bar');
      assert.ok(Math.abs(s.lensCenter - xs[1]) < 2);
      assert.equal(s.haptics, 1, 'pressing another tab ticks');
      assert.equal(s.path, '/index');
      await d.up(xs[1], y);
      await settled(page, '/messages');
      s = await state(page);
      assert.equal(s.marker, 'same-document');
      assert.equal(s.current, 'Mensagens');
      await page.waitForFunction(() => document.querySelector('#menuPrincipal > nav > ul').dataset.menuLens !== 'true');
    });

    await check(`slide moves the lens, ticks once per tab and navigates only on release (${kind})`, async () => {
      const { xs, y } = await centers(page);
      await page.evaluate(() => { haptics.length = 0; });
      await d.down(xs[1], y);
      await slide(d, xs[1], xs[0], y, 10);
      await frame(page);
      let s = await state(page);
      assert.equal(s.dragging, true);
      assert.equal(s.path, '/messages', 'no navigation while the finger is down');
      assert.equal(s.haptics, 1);
      await slide(d, xs[0], xs[2], y, 16);
      await frame(page);
      s = await state(page);
      assert.equal(s.path, '/messages');
      assert.equal(s.haptics, 3, 'Início, Mensagens, Perfil');
      assert.ok(Math.abs(s.lensCenter - xs[2]) < 3, `lens follows the finger: ${s.lensCenter} vs ${xs[2]}`);
      await d.up(xs[2], y);
      await settled(page, '/profile/1');
      s = await state(page);
      assert.equal(s.marker, 'same-document', 'SPA navigation, not a reload');
      assert.equal(s.current, 'Perfil');
      assert.equal(s.dragging, false);
      await page.waitForFunction(() => document.querySelector('#menuPrincipal > nav > ul').dataset.menuLens !== 'true');
      s = await state(page);
      assert.ok(Math.abs(s.pillCenter - xs[2]) < 2, 'the pill sits under the new tab');
      assert.ok(Math.abs(s.lensCenter - xs[2]) < 2, 'the lens snapped onto the tab');
    });

    await check(`the invisible button: a tap toggles it, a slide over it never does (${kind})`, async () => {
      const { xs, y } = await centers(page);
      await page.evaluate(() => {
        window.eyeClicks = 0;
        document.getElementById('alternar-invisivel').addEventListener('click', () => eyeClicks++);
      });
      await d.down(xs[3], y);
      await frame(page);
      assert.equal((await state(page)).lens, false, 'pressing the eye shows no lens');
      await d.up(xs[3], y);
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => eyeClicks), 1, 'a tap still reaches the button');
      await d.down(xs[3], y);
      await slide(d, xs[3], xs[1], y, 10);
      await d.up(xs[1], y);
      await settled(page, '/messages');
      await d.down(xs[1], y);
      await slide(d, xs[1], xs[3] + 20, y, 12);
      await d.up(xs[3] + 20, y);
      await settled(page, '/profile/1');
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => eyeClicks), 1, 'slides never toggle the eye');
      // The next tap after a slide is not swallowed.
      await d.down(xs[0], y);
      await d.up(xs[0], y);
      await settled(page, '/index');
    });

    await check(`returning to the current tab or moving vertically does not navigate (${kind})`, async () => {
      const { xs, y } = await centers(page);
      await d.down(xs[0], y);
      await slide(d, xs[0], xs[2], y, 8);
      await slide(d, xs[2], xs[0], y, 8);
      await d.up(xs[0], y);
      await page.waitForTimeout(400);
      assert.equal((await state(page)).path, '/index');
      await d.down(xs[1] + 2, y);
      await slide(d, xs[1] + 2, xs[1] + 6, y - 60, 6);
      let s = await state(page);
      assert.equal(s.dragging, false, 'a vertical move never starts a slide');
      await d.up(xs[1] + 6, y - 60);
      await page.waitForTimeout(500);
      s = await state(page);
      assert.equal(s.path, '/index');
      assert.equal(s.current, 'Início');
      assert.equal(s.lens, false);
    });
    await page.context().close();

    page = await fresh({ reducedMotion: 'reduce', ...(kind === 'touch' ? { hasTouch: true, isMobile: true } : {}) });
    d = driver(page, kind);
    await check(`reduced motion keeps the slide without springs or magnifying (${kind})`, async () => {
      const { xs, y } = await centers(page);
      await d.down(xs[0], y);
      await slide(d, xs[0], xs[1], y, 8);
      const s = await state(page);
      assert.equal(s.dragging, true);
      assert.equal(s.copyScale, 'none');
      const transition = await bar(page).evaluate(e => getComputedStyle(e.querySelector('li.menu-lente')).transitionProperty);
      assert.doesNotMatch(transition, /transform/);
      await d.up(xs[1], y);
      await settled(page, '/messages');
    });
    await page.context().close();
  }
  assert.deepEqual(errors, [], 'No browser runtime errors');
  console.log(`${checks} menu glass scenarios passed (${browserName}).`);
} finally {
  await browser.close();
  await new Promise(r => server.close(r));
}
