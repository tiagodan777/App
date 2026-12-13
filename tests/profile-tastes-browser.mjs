// Browser test of the shared-interests highlight on a profile: real template (rendered by
// tests/taste-affinity.php), CSS and i18n, local static server. No production server or database.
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
const sectionFile = join(work, 'section.html');
execFileSync(process.env.MARGOT_PHP || 'php', [resolve(root, 'tests/taste-affinity.php')], {
  env: { ...process.env, MARGOT_PROFILE_TASTES_HTML: sectionFile }, stdio: 'inherit'
});
const section = await readFile(sectionFile, 'utf8');
await rm(work, { recursive: true, force: true });

const page = (lang) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/profile.css"><link rel="stylesheet" href="/estilos/profile-content.css">
  <link rel="stylesheet" href="/estilos/profile-responsive.css"><link rel="stylesheet" href="/estilos/theme.css">
  <script>Object.defineProperty(navigator, 'language', { get: () => '${lang}' });</script>
  <script src="/js/i18n-en.js"></script><script src="/js/i18n.js"></script>
  </head><body><main id="perfil" class="perfil-visitante"><div class="perfil-page"><div class="perfil-conteudo">${section}</div></div></main>
  <script>window.MargotI18n && MargotI18n.translate(document.body);</script></body></html>`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/profile') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(page(url.searchParams.get('lang') || 'pt-PT'));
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
        background: style.backgroundColor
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
      await tab.goto(base + '/profile');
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
      assert.notEqual(common.background, plain.background, 'Shared card has a tinted background');
      const tagRgb = common.tagColor.match(/\d+/g).map(Number);
      if (scheme === 'dark') {
        assert.ok(tagRgb[0] > 150 && tagRgb[2] > 200, 'Light purple tag in dark mode: ' + common.tagColor);
        assert.ok(common.background.match(/\d+/g).slice(0, 3).every(n => Number(n) < 80), 'Dark card stays dark: ' + common.background);
      } else {
        assert.ok(tagRgb[2] > 180 && tagRgb[1] < 120, 'Purple tag in light mode: ' + common.tagColor);
      }
      if (shots) await tab.screenshot({ path: `${shots}/gostos-${engine}-${scheme}-${width}.png`, fullPage: true });
      await context.close();
    }
    pass(scheme + ' mode: shared first, tags, borders and colours at 360/390/760 px');
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const tab = await context.newPage();
  await tab.goto(base + '/profile?lang=en-GB');
  const english = await read(tab);
  assert.equal(english.summary, '1 in common · 2 similar');
  assert.deepEqual(english.cards.map(c => c.tag), ['✦ In common', 'Similar', 'Similar', '']);
  assert.deepEqual(english.cards.map(c => c.name), ['Música', 'Cinema', 'Futebol', 'Marketing'], 'Member content is not translated');
  assert.ok(english.cards.every(c => c.tagInside));
  if (shots) await tab.screenshot({ path: `${shots}/gostos-${engine}-en.png`, fullPage: true });
  pass('English texts');
  await context.close();
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} browser scenarios passed (${engine}).`);
