// Browser test of the shared-interests highlight on a profile: cards, the glass notice with haptics and the
// optional scroll invitation. Real template (rendered by tests/taste-affinity.php), CSS, JS and i18n, local
// static server. No production server or database.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome MARGOT_PHP=/path/to/php node tests/profile-tastes-browser.mjs
// MARGOT_BROWSER=webkit runs the same scenarios in WebKit; MARGOT_SCREENSHOTS=/dir saves screenshots.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engine = process.env.MARGOT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const shots = process.env.MARGOT_SCREENSHOTS || '';

const work = await mkdtemp(join(tmpdir(), 'margot-tastes-'));
const sectionFile = join(work, 'profile.json');
execFileSync(process.env.MARGOT_PHP || 'php', [resolve(root, 'tests/taste-affinity.php')], {
  env: { ...process.env, MARGOT_PROFILE_TASTES_HTML: sectionFile }, stdio: 'inherit'
});
const { section, notice, invite } = JSON.parse(await readFile(sectionFile, 'utf8'));
await rm(work, { recursive: true, force: true });

// gap: space above the interests so they start below the fold; 0 puts them on screen at once.
const page = ({ lang = 'pt-PT', withInvite = false, gap = 900 }) => `<!doctype html><html><head>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/profile.css"><link rel="stylesheet" href="/estilos/profile-content.css">
  <link rel="stylesheet" href="/estilos/profile-responsive.css"><link rel="stylesheet" href="/estilos/theme.css">
  <link rel="stylesheet" href="/estilos/profile-tastes.css">
  <script>Object.defineProperty(navigator, 'language', { get: () => '${lang}' });
    window.haptics = []; window.MargotHaptics = { feedback: (type) => window.haptics.push(type) };</script>
  <script src="/js/i18n-en.js"></script><script src="/js/i18n.js"></script>
  </head><body><main id="perfil" class="perfil-visitante"><div class="perfil-page"><div class="perfil-conteudo">
  <div style="height:${gap}px"></div>${section}<div style="height:500px"></div></div></div></main>
  ${withInvite ? invite : notice}
  <script>window.MargotI18n && MargotI18n.translate(document.body);</script>
  <script src="/js/profile-tastes.js"></script></body></html>`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/profile') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(page({
        lang: url.searchParams.get('lang') || 'pt-PT',
        withInvite: url.searchParams.get('invite') === '1',
        gap: Number(url.searchParams.get('gap') ?? 900)
      }));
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

const read = (tab) => tab.evaluate(() => {
  const cards = [...document.querySelectorAll('.perfil-gosto')];
  return {
    summary: document.querySelector('.perfil-interesses-afinidade').innerText.replace(/\s+/g, ' ').trim(),
    cards: cards.map(card => {
      const box = card.getBoundingClientRect();
      const tag = card.querySelector('.perfil-gosto-afinidade');
      const tagBox = tag && tag.getBoundingClientRect();
      const style = getComputedStyle(card);
      return {
        name: card.querySelector('.perfil-gosto-nome').innerText,
        number: card.querySelector('.perfil-gosto-numero').innerText,
        tag: tag ? tag.innerText.trim() : '',
        tagInside: !tag || (tagBox.left >= box.left && tagBox.right <= box.right + 0.5 && tagBox.width > 0),
        tagColor: tag ? getComputedStyle(tag).color : '',
        borderStyle: style.borderTopStyle,
        borderColor: style.borderTopColor,
        background: style.backgroundColor,
        gradient: style.backgroundImage,
        shadow: style.boxShadow,
        tagGradient: tag ? getComputedStyle(tag).backgroundImage : ''
      };
    }),
    summaryColors: [...document.querySelectorAll('.perfil-afinidade-resumo')].map(span => getComputedStyle(span).color)
  };
});

try {
  for (const scheme of ['light', 'dark']) {
    for (const width of [360, 390, 760]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme });
      const tab = await context.newPage();
      await tab.goto(base + '/profile?gap=0');
      await tab.waitForTimeout(1500);
      const state = await read(tab);
      assert.equal(state.summary, '1 em comum · 2 parecidos');
      assert.deepEqual(state.cards.map(c => [c.number, c.name, c.tag]), [
        ['01', 'Música', '✦ Em comum'], ['02', 'Cinema', 'Parecido'], ['03', 'Futebol', 'Parecido'], ['04', 'Marketing', '']
      ]);
      assert.notEqual(state.summaryColors[0], state.summaryColors[1], 'Shared count is accented, similar count is muted');
      assert.ok(state.cards.every(c => c.tagInside), 'Tags stay inside their card at ' + width + 'px');
      const [common, similar, , plain] = state.cards;
      assert.equal(similar.borderStyle, 'dashed');
      assert.equal(common.borderStyle, 'solid');
      assert.notEqual(common.borderColor, plain.borderColor, 'Shared card has an accent border');
      assert.match(common.gradient, /linear-gradient/, 'Shared card has a tinted gradient');
      assert.equal(plain.gradient, 'none');
      assert.notEqual(common.shadow, 'none', 'Shared card is lifted');
      assert.match(common.tagGradient, /linear-gradient/, 'Shared tag is filled');
      assert.equal(common.tagColor, 'rgb(59, 42, 0)', 'Dark text on the gold tag');
      assert.match(common.tagGradient, /rgb\(255, 216, 77\)/, 'Shared tag is gold, not purple');
      assert.match(common.borderColor, /^rgba?\((232|255), (168|207)/, 'Shared card has a gold border: ' + common.borderColor);
      const similarRgb = similar.tagColor.match(/\d+/g).map(Number);
      if (scheme === 'dark') {
        assert.ok(similarRgb[0] > 150 && similarRgb[2] > 200, 'Light purple tag in dark mode: ' + similar.tagColor);
        assert.ok(common.gradient.match(/\d+/g).slice(1, 4).every(n => Number(n) < 100), 'Dark card stays dark: ' + common.gradient);
      } else {
        assert.ok(similarRgb[2] > 180 && similarRgb[1] < 120, 'Purple tag in light mode: ' + similar.tagColor);
      }
      if (shots) await tab.screenshot({ path: `${shots}/gostos-${engine}-${scheme}-${width}.png`, fullPage: true });
      await context.close();
    }
    pass(scheme + ' mode: shared first, tags, borders and colours at 360/390/760 px');
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const tab = await context.newPage();
  await tab.goto(base + '/profile?lang=en-GB&gap=0');
  await tab.waitForTimeout(1500);
  const english = await read(tab);
  assert.equal(english.summary, '1 in common · 2 similar');
  assert.deepEqual(english.cards.map(c => c.tag), ['✦ In common', 'Similar', 'Similar', '']);
  assert.deepEqual(english.cards.map(c => c.name), ['Música', 'Cinema', 'Futebol', 'Marketing'], 'Member content is not translated');
  assert.ok(english.cards.every(c => c.tagInside));
  if (shots) await tab.screenshot({ path: `${shots}/gostos-${engine}-en.png`, fullPage: true });
  pass('English texts');
  await context.close();

  const glass = (tab) => tab.evaluate(() => {
    const notice = document.getElementById('perfil-gostos-aviso');
    const body = notice.querySelector('.perfil-gostos-aviso-corpo');
    const style = getComputedStyle(body);
    const box = body.getBoundingClientRect();
    return {
      hidden: notice.hidden, text: body.innerText.replace(/\s+/g, ' ').trim(), tag: body.tagName,
      blur: style.backdropFilter || style.webkitBackdropFilter || '', background: style.backgroundColor,
      color: style.color, pointer: style.pointerEvents, inside: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      arrow: (() => { const svg = notice.querySelector('.perfil-gostos-aviso-seta svg');
        return svg ? getComputedStyle(svg).animationName : ''; })(),
      revealed: document.getElementById('adicional').classList.contains('perfil-interesses--revelar'),
      scroll: document.getElementById('perfil').scrollTop, haptics: window.haptics.slice()
    };
  });

  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, colorScheme: scheme });
    const tab = await ctx.newPage();

    // Information only: shows soon with a double haptic tap, is not a button and leaves by itself.
    await tab.goto(base + '/profile');
    assert.ok((await glass(tab)).hidden, 'Notice waits for the profile to settle');
    await tab.waitForTimeout(1100);
    let state = await glass(tab);
    assert.equal(state.hidden, false);
    assert.equal(state.text, '✦ Têm 1 gosto em comum');
    assert.equal(state.tag, 'DIV');
    assert.equal(state.pointer, 'none', 'Does not block taps on the profile');
    assert.match(state.blur, /blur\(14px\)/);
    assert.ok(state.inside, 'Notice fits on screen');
    assert.equal(state.arrow, '', 'No arrow without a Hey or message');
    assert.deepEqual(state.haptics, ['interaction', 'heySent']);
    const alpha = Number((state.background.match(/[\d.]+\)$/) || ['1'])[0].replace(')', ''));
    assert.ok(alpha > 0.3 && alpha < 0.7, 'Translucent glass, not opaque: ' + state.background);
    if (scheme === 'dark') assert.equal(state.color, 'rgb(245, 245, 247)');
    if (shots) await tab.screenshot({ path: `${shots}/aviso-${engine}-${scheme}.png` });
    await tab.waitForTimeout(3600);
    assert.ok((await glass(tab)).hidden, 'Leaves by itself');
    assert.equal((await glass(tab)).scroll, 0, 'Never scrolls on its own');
    await tab.reload();
    await tab.waitForTimeout(1200);
    assert.ok((await glass(tab)).hidden, 'Only once per profile in a session');
    pass(scheme + ' mode: notice with haptics, glass, no arrow, leaves by itself, once per session');

    // Invitation (after a Hey or message): arrow bounces; tapping scrolls to the interests and reveals them.
    await tab.evaluate(() => sessionStorage.clear());
    await tab.goto(base + '/profile?invite=1');
    await tab.waitForTimeout(1300);
    state = await glass(tab);
    assert.equal(state.tag, 'BUTTON');
    assert.equal(state.pointer, 'auto');
    assert.equal(state.arrow, 'perfil-gostos-seta', 'Arrow bounces');
    assert.ok(!state.revealed);
    if (shots) await tab.screenshot({ path: `${shots}/convite-${engine}-${scheme}.png` });
    await tab.click('.perfil-gostos-aviso-corpo');
    await tab.waitForTimeout(1400);
    state = await glass(tab);
    assert.ok(state.hidden, 'Notice leaves after the tap');
    assert.ok(state.scroll > 500, 'Scrolled to the interests');
    assert.ok(state.revealed, 'Shared cards are revealed');
    assert.deepEqual(state.haptics, ['interaction', 'heySent', 'interaction']);
    const visible = await tab.evaluate(() => { const r = document.getElementById('adicional').getBoundingClientRect();
      return r.top >= 0 && r.top < innerHeight * 0.5; });
    assert.ok(visible, 'Interests are near the top after scrolling');
    if (shots) await tab.screenshot({ path: `${shots}/revelado-${engine}-${scheme}.png` });
    pass(scheme + ' mode: invitation arrow, tap scrolls and reveals');

    // Scrolling by hand is respected: the invitation goes away at once.
    await tab.evaluate(() => sessionStorage.clear());
    await tab.goto(base + '/profile?invite=1');
    await tab.waitForTimeout(1100);
    await tab.evaluate(() => document.getElementById('perfil').scrollBy(0, 120));
    await tab.waitForTimeout(500);
    assert.ok((await glass(tab)).hidden, 'Own scroll dismisses');
    assert.equal((await glass(tab)).scroll, 120, 'No extra scroll');
    pass(scheme + ' mode: own scroll dismisses the invitation');
    await ctx.close();
  }

  // Interests already on screen: no notice, cards are revealed directly.
  const near = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const nearTab = await near.newPage();
  await nearTab.goto(base + '/profile?invite=1&gap=0');
  await nearTab.waitForTimeout(1200);
  const nearState = await glass(nearTab);
  assert.ok(nearState.hidden);
  assert.ok(nearState.revealed);
  assert.deepEqual(nearState.haptics, [], 'No haptic without a notice');
  pass('no notice when the interests are already visible');

  // English and reduced motion.
  await near.close();
  const calm = await browser.newContext({ viewport: { width: 390, height: 760 }, reducedMotion: 'reduce' });
  const calmTab = await calm.newPage();
  await calmTab.goto(base + '/profile?invite=1&lang=en-GB');
  await calmTab.waitForTimeout(1100);
  const calmState = await glass(calmTab);
  assert.equal(calmState.text, '✦ You have 1 interest in common');
  assert.equal(calmState.arrow, 'none', 'No bouncing with reduced motion');
  await calmTab.click('.perfil-gostos-aviso-corpo');
  await calmTab.waitForTimeout(300);
  assert.ok((await glass(calmTab)).scroll > 500);
  pass('English text and reduced motion');
  await calm.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} browser scenarios passed (${engine}).`);
