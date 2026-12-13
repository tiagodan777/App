// Browser test of the "continue the conversation" card: real template, CSS and JS, mocked server.
// No production server, account, database or message is used.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/chat-continuation-browser.mjs
// MARGOT_BROWSER=webkit runs the same scenarios in WebKit.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium, webkit } = await import(process.env.MARGOT_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engine = process.env.MARGOT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const shots = process.env.MARGOT_SCREENSHOTS || '';

const card = (await readFile(resolve(root, 'templates/partials/chat-continuation.html'), 'utf8'))
  .replace(/{%[^%]*%}/g, '')
  .replaceAll('{{ doc_root }}', '/').replaceAll('{{ outro.id }}', '1')
  .replaceAll('{{ outro.foto_url }}', '/avatar.svg').replaceAll('{{ outro.nome }}', 'Pessoa 1');
assert.ok(!card.includes('{{'), 'All template variables replaced');

let answer = { status: 200, body: { success: true } };
let pending = true;
const posts = [];
const polls = [];

const page = (lang, withCard = true) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/theme.css"><link rel="stylesheet" href="/estilos/chat.css">
  <link rel="stylesheet" href="/estilos/chat-continuation.css">
  <script>Object.defineProperty(navigator, 'language', { get: () => '${lang}' });
    window.haptics = []; window.MargotHaptics = { play: (type) => window.haptics.push(type) };</script>
  <script src="/js/i18n-en.js"></script><script src="/js/i18n-en-6.js"></script><script src="/js/i18n.js"></script>
  </head><body><main id="chat-pagina" class="chat-pagina" data-outro-id="1">
  <section id="chat-mensagens" class="chat-mensagens"><div>${Array.from({ length: 12 }, (_, i) => `<p>Mensagem ${i}</p>`).join('')}</div></section>
  ${withCard ? card : ''}<form id="chat-form" class="chat-form" action="/messages/1"><div class="chat-compositor"><textarea></textarea></div></form>
  </main><script src="/js/chat-continuation.js"></script>
  <script>window.MargotI18n && MargotI18n.translate(document.body);</script></body></html>`;

const types = { '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/messages/1' && url.searchParams.get('api') === 'continuation') {
      polls.push(url.search);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, pending, html: pending ? card : '' }));
    } else if (url.pathname === '/messages/1' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      posts.push({ body: Buffer.concat(chunks).toString(), csrf: req.headers['x-csrf-token'] || '' });
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    } else if (url.pathname === '/chat') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(page(url.searchParams.get('lang') || 'pt-PT', url.searchParams.get('card') !== '0'));
    } else if (url.pathname === '/avatar.svg') {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><circle cx="30" cy="30" r="30" fill="#f59"/></svg>');
    } else {
      const body = await readFile(resolve(root, 'public', '.' + url.pathname));
      res.setHeader('Content-Type', types[extname(url.pathname)] || 'application/octet-stream');
      res.end(body);
    }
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

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 2 });
  const tab = await context.newPage();
  const visible = (selector) => tab.locator(selector).isVisible();

  // Card layout: rounded iOS-style card between the messages and the composer, not an overlay.
  await tab.goto(base + '/chat');
  await tab.waitForTimeout(600);
  const box = await tab.evaluate(() => {
    const card = document.getElementById('chat-continuacao');
    const style = getComputedStyle(card);
    const rect = card.getBoundingClientRect();
    const form = document.querySelector('.chat-form').getBoundingClientRect();
    return { radius: parseFloat(style.borderTopLeftRadius), position: style.position, bottom: rect.bottom, formTop: form.top,
      width: rect.width, opacity: style.opacity };
  });
  assert.ok(box.radius >= 24, 'Very rounded corners');
  assert.ok(box.bottom <= box.formTop + 1, 'Card sits above the composer');
  assert.ok(box.width > 300 && box.width < 390, 'Card has side margins');
  assert.equal(box.opacity, '1');
  assert.equal((await tab.locator('#chat-continuacao-titulo').innerText()).replace(/\s+/g, ' '), 'Pessoa 1 quer continuar a conversa');
  assert.ok(await visible('[data-continuacao="aceitar"]') && await visible('[data-continuacao="recusar"]'));
  assert.ok(!(await visible('.chat-continuacao-confirmar')));
  if (shots) await tab.screenshot({ path: `${shots}/continuacao-${engine}-pergunta.png` });
  pass('card shows photo, name, question and two buttons');

  // Decline asks for confirmation first; "Voltar" returns without a request.
  await tab.click('[data-continuacao="recusar"]');
  assert.ok(await visible('.chat-continuacao-confirmar'));
  assert.ok(!(await visible('.chat-continuacao-pergunta')));
  assert.match(await tab.locator('.chat-continuacao-confirmar').innerText(), /Tens a certeza\?[\s\S]*Só poderão voltar a conversar quando voltarem a estar próximos\./);
  if (shots) await tab.screenshot({ path: `${shots}/continuacao-${engine}-confirmar.png` });
  await tab.click('[data-continuacao="voltar"]');
  assert.ok(await visible('.chat-continuacao-pergunta'));
  assert.equal(posts.length, 0, 'No request before confirming');
  pass('decline needs confirmation and can be cancelled');

  // Confirmed decline: one request, card leaves.
  await tab.click('[data-continuacao="recusar"]');
  await tab.click('[data-continuacao="confirmar-recusa"]');
  await tab.waitForSelector('#chat-continuacao', { state: 'detached', timeout: 2000 });
  assert.equal(posts.length, 1);
  assert.match(posts[0].body, /name="action"\r\n\r\ncontinue_decline/);
  pass('confirmed decline sends continue_decline and removes the card');

  // Server error keeps the card and shows the reason.
  answer = { status: 409, body: { success: false, message: 'Este pedido já não está disponível.' } };
  await tab.goto(base + '/chat');
  await tab.click('[data-continuacao="aceitar"]');
  await tab.waitForSelector('.chat-continuacao-erro:not([hidden])');
  assert.equal(await tab.locator('.chat-continuacao-erro').innerText(), 'Este pedido já não está disponível.');
  assert.deepEqual(await tab.evaluate(() => window.haptics), [], 'No haptic when it fails');
  assert.ok(await tab.locator('[data-continuacao="aceitar"]').isEnabled(), 'Buttons enabled again');
  pass('errors are shown inside the card');

  // Accept: confirmation state, then the card leaves.
  answer = { status: 200, body: { success: true, accepted: true } };
  await tab.goto(base + '/chat');
  await tab.click('[data-continuacao="aceitar"]');
  await tab.waitForSelector('.chat-continuacao-feito:not([hidden])');
  assert.match(await tab.locator('.chat-continuacao-feito').innerText(), /Podem continuar a conversar/);
  assert.deepEqual(await tab.evaluate(() => window.haptics), ['connection'], 'Same haptic as connecting');
  if (shots) await tab.screenshot({ path: `${shots}/continuacao-${engine}-aceite.png` });
  await tab.waitForSelector('#chat-continuacao', { state: 'detached', timeout: 4000 });
  assert.match(posts.at(-1).body, /continue_accept/);
  pass('accept shows a short confirmation and removes the card');

  // English.
  await tab.goto(base + '/chat?lang=en-GB');
  assert.equal((await tab.locator('#chat-continuacao-titulo').innerText()).replace(/\s+/g, ' '), 'Pessoa 1 wants to keep talking');
  assert.equal(await tab.locator('[data-continuacao="aceitar"]').innerText(), 'Keep talking');
  assert.equal(await tab.locator('[data-continuacao="recusar"]').innerText(), 'Decline');
  await tab.click('[data-continuacao="recusar"]');
  assert.match(await tab.locator('.chat-continuacao-confirmar').innerText(), /Are you sure\?[\s\S]*near each other/);
  if (shots) await tab.screenshot({ path: `${shots}/continuacao-${engine}-en.png` });
  pass('English texts');

  // Real time: a message or Hey from the other person makes the card appear without reopening.
  await tab.goto(base + '/chat?card=0');
  assert.equal(await tab.locator('#chat-continuacao').count(), 0);
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:chat-message',
    { detail: { message: { emissor_id: '2', destinatario_id: '9' } } })));
  await tab.waitForTimeout(700);
  assert.equal(polls.length, 0, 'Messages from someone else are ignored');
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:chat-message',
    { detail: { message: { emissor_id: '1', destinatario_id: '9' } } })));
  await tab.waitForSelector('#chat-continuacao', { timeout: 2000 });
  assert.equal(polls.length, 1);
  assert.equal(await tab.locator('#chat-continuacao').count(), 1);
  await tab.waitForTimeout(600);
  assert.equal(await tab.evaluate(() => getComputedStyle(document.getElementById('chat-continuacao')).opacity), '1');
  assert.ok(await tab.evaluate(() => document.getElementById('chat-continuacao').nextElementSibling.id === 'chat-form'));
  answer = { status: 200, body: { success: true, accepted: true } };
  await tab.click('[data-continuacao="aceitar"]');
  await tab.waitForSelector('#chat-continuacao', { state: 'detached', timeout: 4000 });
  pass('card appears in real time after a message from the other person');

  pending = false;
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:hey-recebido', { detail: { from_member_id: '1' } })));
  await tab.waitForTimeout(700);
  assert.equal(polls.length, 2, 'A Hey from the other person also checks');
  assert.equal(await tab.locator('#chat-continuacao').count(), 0, 'No card without a pending request');
  pending = true;
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:hey-recebido', { detail: { from_member_id: '1' } })));
  await tab.waitForSelector('#chat-continuacao', { timeout: 2000 });
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:connection-created', { detail: { other_member_id: '1' } })));
  await tab.waitForSelector('#chat-continuacao', { state: 'detached', timeout: 2000 });
  pass('Hey checks too; connecting another way removes the card');

  // Leaving the page stops pending work.
  await tab.goto(base + '/chat');
  await tab.evaluate(() => document.dispatchEvent(new Event('margot:page-leave')));
  assert.equal(await tab.evaluate(() => typeof window.desativarContinuacaoMargot), 'undefined');
  pass('page leave cleans up');
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} browser scenarios passed (${engine}).`);
