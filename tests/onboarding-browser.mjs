// Browser test of the onboarding: tutorial screens (iPhone and Android), the Android "Allow all the time"
// step (new and old native builds), the "no location" screen, the spacing between notices and the invite card.
// Real JS and CSS with a local fake server and fake native plugins. No production server, database or device.
// MARGOT_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
// MARGOT_BROWSER_EXECUTABLE=/path/to/chrome node tests/onboarding-browser.mjs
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
const INVITE = 'https://go.margot-app.com/invite/0123456789abcdef';

let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };
const equal = (value, expected, message) => { assert.deepEqual(value, expected, message); checks++; };

const types = { '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.html': 'text/html' };

// config: { platform, state, prefs, push, people, invite }
const discovery = (config) => `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <link rel="stylesheet" href="/estilos/style.css"><link rel="stylesheet" href="/estilos/permission-experience.css">
  <link rel="stylesheet" href="/estilos/location-pocket.css"><link rel="stylesheet" href="/estilos/location-required.css">
  <link rel="stylesheet" href="/estilos/invite-card.css">
  <script>
    const config = ${JSON.stringify(config)};
    window.membroId = '${MEMBER}';
    window.calls = []; window.opened = []; window.haptics = [];
    window.state = Object.assign({ available: true }, config.state || {});
    window.prefs = Object.assign({}, config.prefs || {});
    window.MargotHaptics = { feedback: (type) => window.haptics.push(type) };
    window.MargotPreferencias = { obter: (key) => window.prefs[key], definir: (key, value) => { window.prefs[key] = value; } };
    window.MargotDiscoveryTutorial = { busy: false, async run() { window.calls.push('tutorial'); } };
    window.AppWebSocket = { isConnected: () => true };
    window.open = (url) => { window.opened.push(url); return null; };
    if (config.platform) {
      window.Capacitor = { isNativePlatform: () => true, getPlatform: () => config.platform,
        isPluginAvailable: () => true, PluginHeaders: [],
        Plugins: { App: { addListener: async (name, fn) => {
          (window.appListeners ||= []).push(fn);
          return { remove: async () => { window.appListeners = window.appListeners.filter((f) => f !== fn); } };
        } } } };
      if (config.launchUrl) window.Capacitor.registerPlugin = (name) => name === 'App' ? {
        addListener: window.Capacitor.Plugins.App.addListener,
        getLaunchUrl: async () => ({ url: config.launchUrl }),
        getState: async () => ({ isActive: true }),
        getInfo: async () => ({ build: config.build || '3', version: '1.4' }) } : {};
      window.Capacitor.Plugins.App.getInfo = async () => ({ build: config.build || '3', version: '1.4' });
      window.appState = (isActive) => (window.appListeners || []).forEach((fn) => fn({ isActive }));
      window.MargotBackgroundLocation = {
        status: async () => ({ ...window.state }),
        start: async () => ({ ...window.state }),
        stop: async () => ({}),
        requestAlways: async () => ({ ...window.state }),
        async requestPermission(always) {
          window.calls.push('requestPermission:' + Boolean(always));
          Object.assign(window.state, (config.onRequest || {})[always ? 'always' : 'location'] || {});
          return { ...window.state };
        },
        async requestBackgroundPermission() {
          window.calls.push('requestBackgroundPermission');
          Object.assign(window.state, config.onBackground || {});
          return { ...window.state };
        },
        async openSettings() {
          window.calls.push('openSettings');
          Object.assign(window.state, config.onSettings || {});
          return true;
        }
      };
      window.MargotPushNotifications = { permissionState: async () => config.push || 'granted',
        requestPermission: async () => { window.calls.push('push'); config.push = config.onPush || 'granted'; return config.push; },
        register: async () => { window.calls.push('register'); } };
    }
  </script></head><body>
  <div data-margot-pagina><canvas id="gridCanvas" width="390" height="700"></canvas>
  ${Array.from({ length: config.people || 0 }, (_, i) => `<div class="foto" data-membro-id="p${i}"></div>`).join('')}
  </div>
  <footer id="menuPrincipal"><nav><ul><li><a href="/index"><img src="/imagens/icones-menu/home.png" alt=""></a></li>
  <li><a href="/messages"><img src="/imagens/icones-menu/messages.png" alt=""></a></li></ul></nav></footer>
  <script src="/js/permission-experience.js"></script>
  <script src="/js/notice-pacing.js"></script>
  <script src="/js/invite-card.js"></script>
  <script src="/js/invite-prompt.js"></script>
  <script src="/js/welcome-onboarding.js" data-photo="/media/onboarding/lara.jpg" data-name="Tiago"></script>
  <script src="/js/location-required.js"></script>
  ${config.platform ? '<script src="/js/location-onboarding.js"></script>' : ''}
  ${config.launchUrl ? '<script src="/js/deep-links.js"></script>' : ''}
  </body></html>`;

let current = {};
let inviteRequests = 0;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  try {
    if (url.pathname === '/' || url.pathname === '/index') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(discovery(current));
    }

    if (url.pathname === '/invite' && url.searchParams.get('formato') === 'json') {
      inviteRequests++;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ url: INVITE, code: '0123-4567-89AB-CDEF', count: 2, name: 'Tiago',
        photo: '/media/onboarding/lara.jpg' }));
    }

    const body = await readFile(resolve(root, 'public', '.' + url.pathname));
    res.writeHead(200, { 'content-type': types[extname(url.pathname)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await (engine === 'webkit' ? webkit : chromium).launch(
  engine === 'chromium' && process.env.MARGOT_BROWSER_EXECUTABLE
    ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}
);

let shotNumber = 0;
async function shot(page, name) {
  if (!shots) return;
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${shots}/${engine}-${String(++shotNumber).padStart(2, '0')}-${name}.png` });
}

async function open(config, { clock = false, size = { width: 390, height: 844 } } = {}) {
  current = config;
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2,
    reducedMotion: shots ? 'no-preference' : 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (clock) await page.clock.install();
  await page.goto(base + '/');
  return { page, context, errors };
}

const heading = (page) => page.locator('dialog h1').innerText();
const choose = (page, value) => page.locator(`[data-choice="${value}"]`).click();
const waitTitle = async (page, text) => {
  await page.waitForFunction((expected) => {
    const node = document.querySelector('dialog div')?.shadowRoot?.querySelector('h1');
    return node && node.textContent.includes(expected);
  }, text, { timeout: 8000 });
  checks++;
};

// 1. Pré-visualização iPhone: as mesmas etapas e a mesma ordem, com cenas novas.
{
  const { page, context, errors } = await open({});
  await page.evaluate(() => { window.MargotWelcome.preview('ios'); });
  await waitTitle(page, 'Olá, Tiago.');
  await shot(page, 'ios-welcome');
  await choose(page, 'demo');
  await waitTitle(page, 'Quem está a menos de 100 m?');
  check(await page.locator('.mock.ios .pick').innerText() === 'Permitir durante a utilização da app', 'alerta iOS destaca a opção certa');
  equal(await page.locator('.progress i.now').count(), 1, 'barra de progresso no passo 1');
  await shot(page, 'ios-location');
  await choose(page, 'allow');
  await waitTitle(page, 'Localização ativa.');
  await shot(page, 'ios-location-ok');
  await choose(page, 'next');
  await waitTitle(page, 'Mesmo com o telemóvel no bolso.');
  check(await page.locator('.mock.ios .pick').innerText() === 'Mudar para Permitir sempre', 'alerta "Sempre" destaca a opção certa');
  await shot(page, 'ios-always');
  await choose(page, 'always');
  await waitTitle(page, '«Sempre» está ativo.');
  await choose(page, 'next');
  await waitTitle(page, 'Não percas um olá.');
  await shot(page, 'ios-notifications');
  await choose(page, 'notifications');
  await waitTitle(page, 'Notificações ativas.');
  await choose(page, 'next');
  await waitTitle(page, 'Vês alguém?');
  await shot(page, 'ios-finish');
  await choose(page, 'finish');
  await page.waitForFunction(() => !window.MargotWelcome.busy);
  equal(await page.evaluate(() => window.calls), ['tutorial'], 'pré-visualização não faz pedidos reais');
  equal(errors, [], 'sem erros na pré-visualização iPhone');
  await context.close();
}

// 2. Pré-visualização Android: localização e logo a seguir «Permitir sempre».
{
  const { page, context, errors } = await open({});
  await page.evaluate(() => { window.MargotWelcome.preview('android'); });
  await choose(page, 'demo');
  await waitTitle(page, 'Quem está a menos de 100 m?');
  check(await page.locator('.mock.android .precision .chosen').innerText() === 'Exata', 'alerta Android destaca «Exata»');
  await shot(page, 'android-location');
  await choose(page, 'allow');
  await waitTitle(page, 'Localização ativa.');
  await choose(page, 'next');
  await waitTitle(page, 'Mesmo com o telemóvel no bolso.');
  check(await page.locator('.pocketscene .mock.android .pick').innerText() === 'Permitir sempre', 'alerta Android destaca «Permitir sempre»');
  await shot(page, 'android-always');
  await choose(page, 'always');
  await waitTitle(page, '«Permitir sempre» está ativo.');
  await choose(page, 'next');
  await waitTitle(page, 'Não percas um olá.');
  await choose(page, 'later');
  await waitTitle(page, 'Vês alguém?');
  await choose(page, 'finish');
  await page.waitForFunction(() => !window.MargotWelcome.busy);
  equal(errors, [], 'sem erros na pré-visualização Android');
  await context.close();
}

// 3. Android nativo: pop-up da localização e logo a seguir «Permitir sempre» (pedido nativo, sem definições).
for (const accept of [true, false]) {
  const { page, context, errors } = await open({
    platform: 'android', push: 'granted',
    state: { authorization: 'not_determined', permission: 'not_determined', background_permission_required: true,
      background_permission_granted: false, background_permission_flow: 2, background_permission_label: 'Permitir o tempo todo' },
    onRequest: { location: { authorization: 'granted', permission: 'precise' } },
    onBackground: accept ? { background_permission_granted: true, background_permission_required: false } : {}
  });
  await waitTitle(page, 'Olá, Tiago.');
  await choose(page, 'demo');
  await waitTitle(page, 'Quem está a menos de 100 m?');
  await choose(page, 'allow');
  await waitTitle(page, 'Localização ativa.');
  equal(await page.evaluate(() => window.prefs.localizacao), true, 'localização ligada nas preferências');
  await choose(page, 'next');
  await waitTitle(page, 'Mesmo com o telemóvel no bolso.');
  equal(await page.locator('.pocketscene .mock.android .pick').innerText(), 'Permitir o tempo todo', 'usa o rótulo do Android');
  await choose(page, 'always');
  if (accept) {
    await waitTitle(page, '«Permitir sempre» está ativo.');
    await choose(page, 'next');
  }
  await waitTitle(page, 'Vês alguém?');
  await choose(page, 'finish');
  await page.waitForFunction(() => !window.MargotWelcome.busy);
  equal(await page.evaluate(() => window.calls),
    ['tutorial', 'requestPermission:false', 'requestBackgroundPermission'], `pedidos nativos, sem definições (${accept ? 'aceita' : 'recusa'})`);
  check(await page.evaluate(() => window.haptics.includes('heySent')), 'vibra com o «Hey» do último ecrã');
  check(await page.evaluate(() => !window.MargotNoticePacing.ready('privacy')), 'avisos esperam depois das permissões');
  check(await page.evaluate(() => !document.querySelector('.margot-location-pill:not([hidden])')), 'lembrete de «Permitir sempre» espera a sua vez');
  equal(errors, [], `sem erros no Android (${accept ? 'aceita' : 'recusa'})`);
  await context.close();
}

// 4. Sem pop-up possível (já recusado, «Sempre» já pedido): o onboarding salta o passo, nunca abre as definições.
for (const platform of ['android', 'ios']) {
  const { page, context, errors } = await open({
    platform, push: 'granted',
    state: platform === 'ios'
      ? { authorization: 'when_in_use', permission: 'when_in_use', services_enabled: true,
        permission_flow_version: 2, always_requested: true }
      : { authorization: 'denied', permission: 'denied', services_enabled: true }
  });
  await page.evaluate(() => { window.MargotWelcome.run({ force: true }); });
  await waitTitle(page, 'Olá, Tiago.');
  await choose(page, 'demo');
  await waitTitle(page, 'Vês alguém?');
  await choose(page, 'finish');
  await page.waitForFunction(() => !window.MargotWelcome.busy);
  equal(await page.evaluate(() => window.calls), ['tutorial'], `sem definições nem pedidos (${platform})`);
  equal(errors, [], `sem erros sem pop-up (${platform})`);
  await context.close();
}

// 5. Sem localização: ecrã claro que bloqueia a descoberta e abre as definições.
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted',
    state: { authorization: 'denied', permission: 'denied', services_enabled: true }
  });
  await page.evaluate(() => {
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':demo', '1');
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':complete', '1');
  });
  await page.reload();
  const screen = page.locator('#margot-location-required');
  await screen.waitFor({ state: 'visible' });
  check((await screen.innerText()).includes('Sem localização, a Margot não funciona.'), 'mensagem clara');
  equal(await screen.locator('.mlr-steps li').count(), 3, 'passos para ativar no iPhone');
  check(await page.evaluate(() => document.documentElement.classList.contains('margot-location-required')), 'outros avisos ficam em pausa');
  check(await page.evaluate(() => !window.MargotNoticePacing.ready('invite')), 'convite não aparece por cima');
  await shot(page, 'ios-location-required');
  await screen.locator('.mlr-action').click();
  await page.waitForFunction(() => window.calls.includes('openSettings'));
  checks++;
  await page.evaluate(() => {
    window.state.authorization = 'when_in_use';
    window.MargotLocationOnboarding.authorizationChanged({ ...window.state });
  });
  await screen.waitFor({ state: 'hidden' });
  checks++;
  equal(errors, [], 'sem erros no ecrã sem localização');
  await context.close();
}

// 6. Ainda sem pedido: o botão leva diretamente ao pedido, sem repetir o tutorial.
{
  const { page, context } = await open({
    platform: 'android', push: 'granted',
    state: { authorization: 'not_determined', permission: 'not_determined', background_permission_required: true,
      background_permission_granted: false, background_permission_flow: 2 },
    onRequest: { location: { authorization: 'granted', permission: 'precise' } }
  });
  await waitTitle(page, 'Olá, Tiago.');
  await choose(page, 'demo');
  await waitTitle(page, 'Quem está a menos de 100 m?');
  await choose(page, 'later');
  await waitTitle(page, 'Vês alguém?');
  await choose(page, 'finish');
  const screen = page.locator('#margot-location-required');
  await screen.waitFor({ state: 'visible' });
  equal(await screen.locator('.mlr-action').innerText(), 'Ativar localização', 'pede a localização');
  await shot(page, 'android-location-pending');
  await screen.locator('.mlr-action').click();
  await waitTitle(page, 'Quem está a menos de 100 m?');
  equal(await page.evaluate(() => window.calls.filter((call) => call === 'tutorial').length), 1, 'tutorial não se repete');
  await choose(page, 'allow');
  await waitTitle(page, 'Localização ativa.');
  await context.close();
}

// 7. Ritmo: o aviso de privacidade e o convite não aparecem logo a seguir às permissões.
{
  const { page, context } = await open({}, { clock: true });
  const ready = (name) => page.evaluate((value) => window.MargotNoticePacing.ready(value), name);
  await page.evaluate(() => window.MargotNoticePacing.quiet());
  check(!await ready('privacy'), 'silêncio depois das permissões');
  await page.clock.fastForward(46000);
  check(await ready('privacy'), 'depois de 45 s, um aviso pode aparecer');
  await page.evaluate(() => window.MargotNoticePacing.shown('privacy'));
  check(!await ready('invite'), 'só um aviso de cada vez');
  await page.evaluate(() => window.MargotNoticePacing.closed('privacy'));
  check(!await ready('invite'), '60 s entre avisos');
  await page.clock.fastForward(61000);
  check(await ready('invite'), 'o seguinte pode aparecer');
  await context.close();
}

// 8. Convite: aparece no primeiro minuto depois de abrir a app, no máximo 2 vezes por dia.
{
  const { page, context, errors } = await open({ people: 3 }, { clock: true });
  inviteRequests = 0;
  await page.clock.runFor(4000);
  check(!await page.evaluate(() => window.MargotInvitePrompt.visible), 'não aparece logo ao abrir');
  await page.clock.runFor(42000);
  await page.locator('.mip .mic-card').waitFor();
  check(await page.evaluate(() => window.MargotInvitePrompt.visible), 'aparece no primeiro minuto');
  equal(inviteRequests, 1, 'pede os dados do convite uma vez');
  check((await page.locator('.mip-lead').innerText()).includes('Só 3 pessoas por perto.'), 'diz quantas pessoas há');
  equal(await page.locator('.mip .mic-target').count(), 4, 'Instagram, Mensagens, WhatsApp e TikTok');
  equal(await page.locator('.mip .mic-code b').innerText(), '0123-4567-89AB-CDEF', 'código no cartão');
  await page.clock.resume();
  if (shots) { await page.locator('.mip .mic-qr svg').waitFor(); await shot(page, 'invite-card'); }
  await page.locator('.mip [data-share-target="whatsapp"]').click();
  await page.waitForFunction(() => window.opened.length > 0);
  const whatsapp = await page.evaluate(() => window.opened[0]);
  check(whatsapp.startsWith('https://wa.me/?text=') && decodeURIComponent(whatsapp).includes(INVITE), 'WhatsApp com a ligação');
  check(!await page.evaluate(() => window.MargotInvitePrompt.visible), 'fecha depois de partilhar');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('margot-invite-prompt-v2:' + window.membroId)));
  check(saved.sharedAt > 0 && saved.count === 1 && typeof saved.day === 'string', 'conta a vez e guarda a partilha para descansar 7 dias');
  equal(errors, [], 'sem erros no convite');
  await context.close();
}

// 9. Convite: 1 vez por dia e no máximo 3 em 7 dias, em qualquer página; a contagem antiga (v1) recomeça.
{
  const { page, context } = await open({ people: 6 }, { clock: true });
  const visible = () => page.evaluate(() => window.MargotInvitePrompt.visible);
  const reopen = () => page.evaluate(() => { sessionStorage.removeItem('margot-invite-open-v2:' + window.membroId); });
  // O cartão espera pelos dados do convite: dá-lhe uns segundos depois do momento escolhido.
  const settle = async () => { for (let i = 0; i < 8 && !await visible(); i++) await page.clock.runFor(1000); };
  const history = (daysAgo) => page.evaluate((days) => {
    const now = Date.now();
    localStorage.setItem('margot-invite-prompt-v2:' + window.membroId,
      JSON.stringify({ shows: days.map((d) => now - d * 86400000 - 3600000) }));
  }, daysAgo);
  await page.evaluate(() => {
    const today = new Date();
    const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    localStorage.setItem('margot-invite-prompt-v1:' + window.membroId, JSON.stringify({ day, shownAt: Date.now() }));
    document.getElementById('gridCanvas').remove();
  });
  await page.clock.runFor(46000);
  await settle();
  check(await visible(), 'a contagem antiga recomeçou e aparece fora da descoberta');
  check((await page.locator('.mip-lead').innerText()).includes('Quanto mais amigos na Margot'), 'fora da descoberta não fala de quem está perto');
  await page.evaluate(() => window.MargotInvitePrompt.close());
  await reopen();
  await page.clock.runFor(70000);
  check(!await visible(), 'no máximo 1 vez por dia');

  await history([1, 3, 5]);
  await reopen();
  await page.clock.runFor(70000);
  check(!await visible(), 'no máximo 3 vezes em 7 dias');

  await history([1, 3, 8]);
  await reopen();
  await page.clock.runFor(46000);
  await settle();
  check(await visible(), 'o que tem mais de 7 dias já não conta');
  await context.close();
}

// 9b. Convite: se não houve um momento calmo no primeiro minuto, fica para a próxima abertura.
{
  const { page, context } = await open({}, { clock: true });
  await page.evaluate(() => document.body.setAttribute('aria-busy', 'true'));
  await page.clock.runFor(65000);
  await page.evaluate(() => document.body.removeAttribute('aria-busy'));
  await page.clock.runFor(30000);
  check(!await page.evaluate(() => window.MargotInvitePrompt.visible), 'depois do primeiro minuto já não aparece');
  await context.close();
}

// 10. Imagem do cartão (Instagram, TikTok) e mensagem para SMS.
{
  const { page, context, errors } = await open({});
  const size = await page.evaluate(async () => {
    const blob = await window.MargotInviteCard.image({ url: 'https://go.margot-app.com/invite/0123456789abcdef',
      code: '0123-4567-89AB-CDEF', name: 'Tiago', photo: '/media/onboarding/lara.jpg' });
    const bitmap = await createImageBitmap(blob);
    return [blob.type, bitmap.width, bitmap.height];
  });
  equal(size, ['image/png', 1080, 1920], 'imagem em formato story');
  await page.evaluate(async () => {
    await window.MargotInviteCard.share('sms', { url: 'https://go.margot-app.com/invite/0123456789abcdef' });
  });
  const sms = await page.evaluate(() => window.opened[0]);
  check(sms.startsWith('sms:?body=') && decodeURIComponent(sms).includes(INVITE), 'SMS com a ligação');
  await assert.rejects(page.evaluate(() => window.MargotInviteCard.share('whatsapp', { url: 'https://example.com/x' })));
  checks++;
  if (shots) {
    const png = await page.evaluate(async () => {
      const blob = await window.MargotInviteCard.image({ url: 'https://go.margot-app.com/invite/0123456789abcdef',
        code: '0123-4567-89AB-CDEF', name: 'Tiago', photo: '/media/onboarding/lara.jpg' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = '';
      bytes.forEach((byte) => { text += String.fromCharCode(byte); });
      return btoa(text);
    });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(`${shots}/${engine}-invite-story.png`, Buffer.from(png, 'base64'));
  }
  equal(errors, [], 'sem erros na imagem do convite');
  await context.close();
}

// 11. iPhone (iOS 27): o plugin responde ao pedido de «Sempre» antes de a pessoa
// escolher. O onboarding espera pela resposta ao pop-up nativo e segue sem definições.
const iosAlways = async (answer) => {
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted',
    state: { authorization: 'not_determined', permission: 'not_determined', services_enabled: true,
      permission_flow_version: 2, always_requested: false },
    onRequest: { location: { authorization: 'when_in_use', permission: 'when_in_use' },
      always: { always_requested: true } }
  });
  await waitTitle(page, 'Olá, Tiago.');
  await choose(page, 'demo');
  await waitTitle(page, 'Quem está a menos de 100 m?');
  await choose(page, 'allow');
  await waitTitle(page, 'Localização ativa.');
  await choose(page, 'next');
  await waitTitle(page, 'Mesmo com o telemóvel no bolso.');
  await choose(page, 'always');
  await page.waitForFunction(() => window.calls.includes('requestPermission:true'));
  await page.waitForTimeout(1600);
  const early = await page.evaluate(() =>
    document.querySelector('dialog div')?.shadowRoot?.querySelector('h1')?.textContent || '');
  check(early.includes('Mesmo com o telemóvel no bolso.'), `espera pela resposta ao alerta (${answer})`);
  const started = Date.now();
  await (answer === 'always'
    ? page.evaluate(() => { window.state.authorization = 'always'; window.state.permission = 'always'; })
    : answer === 'keep'
      ? page.evaluate(() => { window.appState(false); window.appState(true); })
      : page.mouse.click(195, 400));
  await waitTitle(page, answer === 'always' ? '«Sempre» está ativo.' : 'Vês alguém?');
  check(Date.now() - started < 5000, `segue logo depois da escolha (${answer})`);
  check(await page.evaluate(() => !window.calls.includes('openSettings')), `nunca abre as definições (${answer})`);
  equal(errors, [], `sem erros no «Sempre» do iPhone (${answer})`);
  await context.close();
};

await iosAlways('always');
await iosAlways('keep');
await iosAlways('no-alert');

// 10. Ligação do email (/login/definicoes): lista do que está ativo e do que falta, resolvida na app.
const items = (page) => page.evaluate(() => [...document.querySelector('dialog div').shadowRoot
  .querySelectorAll('.checklist li')].map((li) => li.dataset.item + ':' + li.className));
const hint = (page) => page.evaluate(() => document.querySelector('dialog div').shadowRoot.querySelector('.instruction .hint')?.textContent || '');
const startCheck = async (page) => {
  await page.evaluate(async () => {
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':demo', '1');
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':complete', '1');
    for (let i = 0; i < 40 && window.MargotWelcome.busy; i++) {
      window.MargotWelcome.cancel(); await new Promise((r) => setTimeout(r, 100));
    }
    window.MargotWelcome.run({ check: true });
  });
};

// 10a. iPhone que já respondeu a tudo: só as Definições resolvem, e a lista diz exatamente o quê.
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'denied',
    state: { authorization: 'when_in_use', permission: 'when_in_use', services_enabled: true, precise: false,
      permission_flow_version: 2, always_requested: true },
    onSettings: { authorization: 'always', permission: 'always', precise: true }
  });
  await startCheck(page);
  await waitTitle(page, 'Falta só isto.');
  equal(await items(page), ['location:ok', 'always:missing', 'precise:missing', 'notifications:missing'],
    'lista: localização ativa; «Sempre», exata e notificações em falta');
  check(await page.locator('[data-choice="fix"]').innerText() === 'Abrir as definições', 'botão abre as definições');
  const text1 = await hint(page);
  check(text1.includes('Toca em Localização, escolhe «Sempre» e liga «Localização exata».'), 'diz onde mudar a localização');
  check(text1.includes('Toca em Notificações e liga «Permitir notificações».'), 'diz onde ligar as notificações');
  check(await page.evaluate(() => !window.calls.includes('openSettings')), 'não abre as definições sozinha');
  await shot(page, 'check-ios-settings');
  await choose(page, 'fix');
  await waitTitle(page, 'Ainda falta isto.');
  check(await page.evaluate(() => window.calls.filter((c) => c === 'openSettings').length === 1), 'abriu as definições uma vez');
  equal(await items(page), ['location:ok', 'always:ok', 'precise:ok', 'notifications:missing'],
    'ao voltar, a lista confirma logo o «Sempre» e a exata');
  check((await hint(page)).includes('Notificações'), 'só falta dizer onde ligar as notificações');
  await page.evaluate(() => { config.push = 'granted'; });
  await choose(page, 'fix');
  await waitTitle(page, 'Está tudo pronto.');
  equal(await items(page), ['location:ok', 'always:ok', 'precise:ok', 'notifications:ok'], 'tudo ativo');
  await shot(page, 'check-ios-done');
  await choose(page, 'finish');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  equal(errors, [], 'sem erros na verificação do iPhone');
  await context.close();
}

// 10b. iPhone com «Perguntar da próxima vez»: pedidos do próprio iPhone, um a seguir ao outro, sem Definições.
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'prompt',
    state: { authorization: 'not_determined', permission: 'not_determined', services_enabled: true, precise: false,
      permission_flow_version: 2, always_requested: false },
    onRequest: { location: { authorization: 'when_in_use', permission: 'when_in_use', precise: true },
      always: { authorization: 'always', permission: 'always', always_requested: true } }
  });
  await startCheck(page);
  await waitTitle(page, 'Falta só isto.');
  check(await page.locator('[data-choice="fix"]').innerText() === 'Ativar localização', 'primeiro o pedido da localização');
  await choose(page, 'fix');
  await page.waitForFunction(() => window.calls.includes('requestPermission:false'));
  await waitTitle(page, 'Ainda falta isto.');
  check(await page.locator('[data-choice="fix"]').innerText() === 'Ativar «Sempre»', 'logo a seguir, o «Sempre»');
  await choose(page, 'fix');
  await page.waitForFunction(() => window.calls.includes('requestPermission:true'));
  await page.waitForFunction(() => document.querySelector('dialog div')?.shadowRoot
    ?.querySelector('[data-choice="fix"]')?.textContent === 'Ativar notificações', null, { timeout: 8000 });
  checks++;
  await choose(page, 'fix');
  await waitTitle(page, 'Está tudo pronto.');
  check(await page.evaluate(() => window.calls.includes('push') && !window.calls.includes('openSettings')),
    'pediu as notificações e nunca abriu as definições');
  check(await page.evaluate(() => window.prefs.localizacao === true && window.prefs.notificacoes === true), 'guardou as preferências');
  equal(errors, [], 'sem erros nos pedidos do iPhone');
  await context.close();
}

// 10c. Android sem «Permitir sempre»: abre logo a página de localização da Margot e confirma ao voltar.
{
  const { page, context, errors } = await open({
    platform: 'android', push: 'granted',
    state: { authorization: 'granted', permission: 'precise', services_enabled: true,
      background_permission_required: true, background_permission_granted: false, background_permission_flow: 2,
      background_permission_label: 'Permitir sempre' },
    onBackground: { background_permission_required: false, background_permission_granted: true }
  });
  await startCheck(page);
  await waitTitle(page, 'Falta só isto.');
  equal(await items(page), ['location:ok', 'always:missing', 'precise:ok', 'notifications:ok'], 'Android: só falta «Permitir sempre»');
  check(await page.locator('[data-choice="fix"]').innerText() === 'Ativar «Permitir sempre»', 'botão do Android');
  await shot(page, 'check-android');
  await choose(page, 'fix');
  await waitTitle(page, 'Está tudo pronto.');
  check(await page.evaluate(() => window.calls.includes('requestBackgroundPermission') && !window.calls.includes('openSettings')),
    'Android usou a página direta, não as definições gerais');
  equal(errors, [], 'sem erros no Android');
  await context.close();
}

// 10d. «Agora não» fecha sem pedir nada.
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'denied',
    state: { authorization: 'always', permission: 'always', services_enabled: true, precise: true,
      permission_flow_version: 2, always_requested: true }
  });
  await startCheck(page);
  await waitTitle(page, 'Falta só isto.');
  await choose(page, 'later');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  check(await page.evaluate(() => !window.calls.includes('openSettings') && !window.calls.includes('push')), '«Agora não» não pede nada');
  equal(errors, [], 'sem erros no «Agora não»');
  await context.close();
}

// 10e. A própria ligação, ao abrir a app, mostra a lista na página inicial (sem abrir as definições).
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted', launchUrl: 'https://go.margot-app.com/login/definicoes',
    state: { authorization: 'when_in_use', permission: 'when_in_use', services_enabled: true, precise: true,
      permission_flow_version: 2, always_requested: true }
  });
  await page.evaluate(() => {
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':demo', '1');
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':complete', '1');
  });
  // Quem já fez o onboarding: recarrega com ele concluído. O pedido da ligação sobrevive à mudança de página.
  check(await page.evaluate(() => Boolean(localStorage.getItem('margot-verificar-permissoes'))), 'a ligação guarda o pedido');
  await page.reload();
  await waitTitle(page, 'Falta só isto.');
  equal(await items(page), ['location:ok', 'always:missing', 'precise:ok', 'notifications:ok'], 'a ligação abre a lista');
  check(await page.evaluate(() => !window.calls.includes('openSettings')), 'a ligação já não abre as definições às cegas');
  check(await page.evaluate(() => !localStorage.getItem('margot-verificar-permissoes')), 'o pedido da ligação é usado uma só vez');
  equal(errors, [], 'sem erros na ligação');
  await context.close();
}

// 10f. Versão antiga da app: pede para atualizar, com a loja certa, e verifica tudo quando abrir já atualizada.
{
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted', build: '2',
    state: { authorization: 'when_in_use', permission: 'when_in_use', services_enabled: true }
  });
  await startCheck(page);
  await waitTitle(page, 'Atualiza a Margot.');
  check(await page.locator('[data-choice="update"]').innerText() === 'Atualizar na App Store', 'botão da App Store');
  await shot(page, 'check-update');
  await choose(page, 'update');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  equal(await page.evaluate(() => window.opened), ['https://apps.apple.com/app/id6803648498'], 'abre a Margot na App Store');
  equal(await page.evaluate(() => JSON.parse(localStorage.getItem('margot-verificar-apos-atualizar')).build), '2/1.4',
    'guarda a versão antiga');
  equal(errors, [], 'sem erros no aviso de atualizar');
  await context.close();
}
{
  const { page, context, errors } = await open({
    platform: 'android', push: 'granted', state: { authorization: 'granted', permission: 'approximate' }
  });
  await startCheck(page);
  await waitTitle(page, 'Atualiza a Margot.');
  check(await page.locator('[data-choice="update"]').innerText() === 'Atualizar no Google Play', 'botão do Google Play');
  equal(errors, [], 'sem erros no aviso de atualizar (Android)');
  await context.close();
}
{
  // Ao abrir a app já atualizada (outra versão), a verificação aparece sozinha.
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted', build: '4', launchUrl: 'https://margot-app.com/index',
    state: { authorization: 'always', permission: 'always', services_enabled: true, precise: false,
      permission_flow_version: 2, always_requested: true }
  });
  await page.evaluate(() => {
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':demo', '1');
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':complete', '1');
    localStorage.setItem('margot-verificar-apos-atualizar', JSON.stringify({ at: Date.now(), build: '3/1.4' }));
  });
  await page.reload();
  await waitTitle(page, 'Falta só isto.');
  equal(await items(page), ['location:ok', 'always:ok', 'precise:missing', 'notifications:ok'], 'depois de atualizar, verifica logo');
  check(await page.evaluate(() => !localStorage.getItem('margot-verificar-apos-atualizar')), 'só uma vez depois de atualizar');
  equal(errors, [], 'sem erros depois de atualizar');
  await context.close();
}
{
  // Ainda com a mesma versão antiga: não volta a insistir.
  const { page, context, errors } = await open({
    platform: 'ios', push: 'granted', build: '3', launchUrl: 'https://margot-app.com/index',
    state: { authorization: 'always', permission: 'always', services_enabled: true, precise: true,
      permission_flow_version: 2, always_requested: true }
  });
  await page.evaluate(() => {
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':complete', '1');
    localStorage.setItem('margot-welcome-v2:' + window.membroId + ':demo', '1');
    localStorage.setItem('margot-verificar-apos-atualizar', JSON.stringify({ at: Date.now(), build: '3/1.4' }));
  });
  await page.reload();
  await page.waitForTimeout(2500);
  check(await page.evaluate(() => !document.querySelector('dialog[open]')), 'sem atualizar, não volta a mostrar nada');
  equal(errors, [], 'sem erros sem atualizar');
  await context.close();
}

await browser.close();
server.close();
console.log(`onboarding-browser (${engine}): ${checks} verificações`);
