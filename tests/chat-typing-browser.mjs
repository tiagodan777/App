// Browser test of the chat activity indicator ("…" typing, 🎙️ recording, 📷 camera).
// Real composer template, CSS and JS; the WebSocket is a stub. No server, account or message is used.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/chat-typing-browser.mjs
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

const composer = (await readFile(resolve(root, 'templates/partials/chat-composer.html'), 'utf8'))
  .replaceAll('{{ doc_root }}', '/').replaceAll('{{ outro.id }}', '1');
assert.ok(!composer.includes('{{'), 'All template variables replaced');

const page = (lang) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/theme.css"><link rel="stylesheet" href="/estilos/chat.css">
  <link rel="stylesheet" href="/estilos/chat-typing.css">
  <script>Object.defineProperty(navigator, 'language', { get: () => '${lang}' });
    window.sent = [];
    window.AppWebSocket = { isConnected: () => true, send: (data) => { window.sent.push(data); return true; } };</script>
  <script src="/js/i18n-en-6.js"></script><script src="/js/i18n.js"></script>
  </head><body><main id="chat-pagina" class="chat-pagina" data-outro-id="1">
  <section id="chat-mensagens" class="chat-mensagens"><div id="chat-mensagens-conteudo" class="chat-mensagens-conteudo">
  ${Array.from({ length: 14 }, (_, i) => `<article class="chat-mensagem recebida"><div class="chat-balao"><p>Mensagem ${i}</p></div></article>`).join('')}
  </div></section>${composer}</main>
  <dialog id="chat-camera" class="chat-camera"></dialog>
  <script src="/js/chat-typing.js"></script></body></html>`;

const types = { '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/chat') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(page(url.searchParams.get('lang') || 'pt-PT'));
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
  const sent = () => tab.evaluate(() => window.sent.map((item) => item.activity));
  const receive = (detail) => tab.evaluate((value) =>
    window.dispatchEvent(new CustomEvent('app:chat-typing', { detail: value })), detail);

  // Sending: typing, then clearing the text.
  await tab.goto(base + '/chat');
  await tab.fill('#chat-texto', 'Olá');
  await tab.waitForTimeout(100);
  assert.deepEqual(await sent(), ['text']);
  assert.deepEqual(await tab.evaluate(() => window.sent[0]), { type: 'chat_typing', with_member_id: '1', activity: 'text' });
  await tab.type('#chat-texto', ' tudo');
  assert.deepEqual(await sent(), ['text'], 'No resend for every key');
  await tab.waitForTimeout(3300);
  assert.deepEqual(await sent(), ['text', 'text'], 'Refreshed while typing');
  await tab.fill('#chat-texto', '');
  await tab.waitForTimeout(100);
  assert.deepEqual((await sent()).at(-1), 'stop');
  pass('typing sends text, refreshes every 3 s and stops when cleared');

  // Recording audio and opening the camera.
  await tab.evaluate(() => { window.sent = []; document.getElementById('chat-recording').hidden = false; });
  await tab.waitForTimeout(100);
  assert.deepEqual(await sent(), ['audio']);
  await tab.evaluate(() => { document.getElementById('chat-recording').hidden = true; });
  await tab.waitForTimeout(100);
  assert.deepEqual(await sent(), ['audio', 'stop']);
  await tab.click('#chat-camera-open');
  await tab.waitForTimeout(100);
  assert.deepEqual((await sent()).at(-1), 'camera');
  await tab.evaluate(() => { document.getElementById('chat-media-preview').hidden = false; });
  await tab.evaluate(() => { document.getElementById('chat-media-preview').hidden = true; });
  await tab.waitForTimeout(100);
  assert.deepEqual((await sent()).at(-1), 'stop', 'Camera ends when the preview is sent or removed');
  pass('recording sends audio; camera/gallery sends camera');

  // Leaving the chat while typing tells the other person.
  await tab.evaluate(() => { window.sent = []; });
  await tab.fill('#chat-texto', 'Até já');
  await tab.evaluate(() => document.dispatchEvent(new Event('margot:page-leave')));
  assert.deepEqual(await sent(), ['text', 'stop']);
  pass('leaving the chat sends stop');

  // Showing the other person's activity.
  await tab.goto(base + '/chat');
  await tab.evaluate(() => { const list = document.getElementById('chat-mensagens'); list.scrollTop = list.scrollHeight; });
  await receive({ from_member_id: '2', activity: 'text', expires_in_ms: 6000 });
  assert.equal(await tab.locator('.chat-digitando').count(), 0, 'Other conversations are ignored');
  await receive({ from_member_id: '1', activity: 'text', expires_in_ms: 6000 });
  await tab.waitForSelector('.chat-digitando');
  const layout = await tab.evaluate(() => {
    const indicator = document.querySelector('.chat-digitando');
    const list = document.getElementById('chat-mensagens');
    const dots = getComputedStyle(indicator.querySelector('.chat-digitando-pontos')).display;
    const icon = getComputedStyle(indicator.querySelector('.chat-digitando-icone')).display;
    return { previous: indicator.previousElementSibling.id, dots, icon,
      label: indicator.querySelector('.chat-digitando-texto').textContent,
      bottom: Math.round(list.scrollHeight - list.scrollTop - list.clientHeight) };
  });
  assert.equal(layout.previous, 'chat-mensagens-conteudo', 'Below the last message');
  assert.notEqual(layout.dots, 'none');
  assert.equal(layout.icon, 'none');
  assert.equal(layout.label, 'A escrever…');
  await tab.waitForTimeout(500);
  assert.ok(await tab.evaluate(() => { const l = document.getElementById('chat-mensagens'); return l.scrollHeight - l.scrollTop - l.clientHeight < 4; }),
    'Scrolled to show the indicator');
  if (shots) await tab.screenshot({ path: `${shots}/digitando-${engine}-texto.png` });
  pass('three dots appear below the messages');

  await receive({ from_member_id: '1', activity: 'audio', expires_in_ms: 6000 });
  assert.equal(await tab.locator('.chat-digitando-icone').innerText(), '🎙️');
  assert.equal(await tab.locator('.chat-digitando-pontos').isVisible(), false);
  if (shots) await tab.screenshot({ path: `${shots}/digitando-${engine}-audio.png` });
  await receive({ from_member_id: '1', activity: 'camera', expires_in_ms: 6000 });
  assert.equal(await tab.locator('.chat-digitando-icone').innerText(), '📷');
  assert.equal(await tab.locator('.chat-digitando').count(), 1, 'One indicator at a time');
  if (shots) await tab.screenshot({ path: `${shots}/digitando-${engine}-camara.png` });
  pass('microphone for audio, camera for photo or video');

  await receive({ from_member_id: '1', activity: 'stop' });
  await tab.waitForSelector('.chat-digitando', { state: 'detached', timeout: 1000 });
  await receive({ from_member_id: '1', activity: 'text', expires_in_ms: 1000 });
  await tab.waitForSelector('.chat-digitando');
  await tab.waitForSelector('.chat-digitando', { state: 'detached', timeout: 2000 });
  await receive({ from_member_id: '1', activity: 'text', expires_in_ms: 6000 });
  await tab.evaluate(() => window.dispatchEvent(new CustomEvent('app:chat-message',
    { detail: { message: { emissor_id: '1', destinatario_id: '9' } } })));
  await tab.waitForSelector('.chat-digitando', { state: 'detached', timeout: 1000 });
  pass('hides on stop, on expiry and when the message arrives');

  await tab.goto(base + '/chat?lang=en-GB');
  await receive({ from_member_id: '1', activity: 'audio', expires_in_ms: 6000 });
  assert.equal(await tab.locator('.chat-digitando-texto').textContent(), 'Recording a voice message…');
  pass('English label for screen readers');
} finally {
  await browser.close();
  server.close();
}
console.log(`${passed} browser scenarios passed (${engine}).`);
