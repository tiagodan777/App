// Browser test do editor de fotos e do resto do editar perfil, das Definições e do próprio perfil.
// Templates reais (tests/profile-photos-render.php), JS e CSS reais, servidor local falso que guarda o
// que o formulário envia. Também simula a app nativa (plugin Camera falso). Sem produção nem base de dados.
// MARGOT_PLAYWRIGHT_MODULE=/caminho/playwright/index.mjs MARGOT_PHP=/caminho/php \
// MARGOT_BROWSER_EXECUTABLE=/caminho/chrome node tests/profile-photos-browser.mjs
// MARGOT_BROWSER=webkit corre os mesmos cenários no WebKit; MARGOT_SCREENSHOTS=/pasta guarda capturas.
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

const work = await mkdtemp(join(tmpdir(), 'margot-fotos-browser-'));
const renderFile = join(work, 'render.json');
execFileSync(process.env.MARGOT_PHP || 'php', [resolve(root, 'tests/profile-photos-render.php'), renderFile], { stdio: 'inherit' });
const { campos, settings, profile } = JSON.parse(await readFile(renderFile, 'utf8'));
await rm(work, { recursive: true, force: true });

const png = await readFile(resolve(root, 'public/imagens/icones/user.png'));
const MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const existing = [
  { id: 'f1', url: '/imagens/fotos-perfil-originais/f1.webp', fallback: '/imagens/fotos-perfil/f1.webp', pendente: false },
  { id: 'f2', url: '/imagens/fotos-perfil-originais/f2.webp', fallback: '/imagens/fotos-perfil/f2.webp', pendente: false },
  { id: 'f3', url: '/imagens/fotos-perfil-originais/f3.webp', fallback: '/imagens/fotos-perfil/f3.webp', pendente: true }
];

const editor = ({ native = false, photos = existing }) => `<!doctype html><html><head>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/create-account.css"><link rel="stylesheet" href="/estilos/create-account-editor.css">
  <script>
    window.nativeCalls = [];
    window.fotoNativa = async () => { const c = document.createElement('canvas'); c.width = 60; c.height = 80;
      c.getContext('2d').fillRect(0, 0, 60, 80); return c.toDataURL('image/jpeg').split(',')[1]; };
    ${native ? `window.Capacitor = {
      isNativePlatform: () => true,
      convertFileSrc: (uri) => uri,
      // Como na app verdadeira (site remoto): não há registerPlugin, só Plugins; a foto vem em base64.
      Plugins: { Camera: { getPhoto: async (options) => { window.nativeCalls.push(options);
        return { format: 'jpeg', base64String: await window.fotoNativa() }; } } }
    };` : ''}
  </script>
  <script src="/js/jquery-4.0.0.js"></script></head><body>
  <form action="/create-account" method="post" enctype="multipart/form-data" id="create-account-form" novalidate></form>
  <template id="create-account-campos-cache">${campos}</template>
  <script>window.createAccountConfig = ${JSON.stringify({
    modoEdicao: true, membroId: MEMBER, perfilUrl: '/profile/' + MEMBER, camposUrl: '/campos', csrfToken: 'x',
    fotosExistentes: photos,
    dadosIniciais: { primeiro_nome: 'Rita', ultimo_nome: 'Fotos', dia: '12', mes: '03', ano: '1995', genero: 'F',
      gostos: ['Café', 'Música'], situacao: '', curso: '', instituicao: '', profissao: '', local_trabalho: '',
      telefone: '', email: 'rita@example.test', sobre_ti: 'Olá' }
  })};</script>
  <script src="/js/camara-nativa.js"></script>
  <script src="/js/create-account-fotos.js"></script>
  <script src="/js/create-account-navegacao.js"></script>
  <script src="/js/create-account-autocompletar.js"></script>
  </body></html>`;

const page = (main, css, js = '') => `<!doctype html><html><head>
  <meta name="viewport" content="width=device-width,initial-scale=1">${css.map((href) => `<link rel="stylesheet" href="${href}">`).join('')}
  </head><body>${main}${js}</body></html>`;

// A mesma página dentro da navegação real da app, que troca o conteúdo sem recarregar.
const inApp = (content) => `<!doctype html><html><head><title>Margot</title>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/estilos/create-account.css"><script src="/js/jquery-4.0.0.js"></script></head><body>
  <div data-margot-pagina>${content}</div><script src="/js/javascript-geral.js"></script></body></html>`;

let readyF3 = false;
let readyProfile = false;
const posts = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'POST' && url.pathname === '/create-account') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const form = await new Request('http://localhost/', {
        method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: Buffer.concat(chunks)
      }).formData();
      const fields = {};
      for (const key of new Set(form.keys())) {
        fields[key] = form.getAll(key).map((value) => typeof value === 'string' ? value : { file: value.name, size: value.size });
      }
      posts.push(fields);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: true, redirect: '/profile/' + MEMBER }));
      return;
    }
    const html = (body) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(body); };
    if (url.pathname === '/editar') return html(editor({ native: url.searchParams.get('native') === '1',
      photos: url.searchParams.get('seis') === '1'
        ? [1, 2, 3, 4, 5, 6].map((n) => ({ ...existing[0], id: 'f' + n })) : existing }));
    if (url.pathname === '/app/editar') {
      return html(inApp('<a id="sair" href="/app/outra">Sair</a>' + editor({}).split('<body>')[1].split('</body>')[0]
        .replace('<script src="/js/camara-nativa.js"></script>', '')));
    }
    if (url.pathname === '/app/outra') return html(inApp('<a id="voltar" href="/app/editar?etapa=fotos">Fotos</a>'
      + '<a id="gostos-link" href="/app/editar?etapa=gostos">Gostos</a>'));
    if (url.pathname === '/definicoes') return html(page(settings, ['/estilos/settings.css', '/estilos/daylies.css']));
    if (url.pathname === '/perfil') return html(page(profile, ['/estilos/profile.css', '/estilos/profile-photos.css'],
      '<script src="/js/profile-photos.js"></script>'));
    if (url.pathname.startsWith('/profile/')) return html('<p id="perfil-depois">Perfil</p>');
    if (url.pathname === '/create-account-autocompletar') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ success: true, sugestoes: [], resultados: [] }));
      return;
    }
    // Fotos: f3 e a foto do perfil só existem depois de "preparadas".
    if (/\/imagens\/fotos-perfil(-originais)?\/(f\d|principal|pronta)\.webp$/.test(url.pathname)
      || url.pathname === '/imagens/teste/nativa.png'
      || (url.pathname.endsWith('/f3.webp') && readyF3)
      || (url.pathname.endsWith('/a-preparar.webp') && readyProfile)) {
      if (url.pathname.endsWith('/f3.webp') && !readyF3) throw new Error('ainda não');
      res.setHeader('Content-Type', 'image/png');
      res.end(png);
      return;
    }
    if (url.pathname.endsWith('/f3.webp') || url.pathname.endsWith('/a-preparar.webp')) throw new Error('ainda não');
    const body = await readFile(resolve(root, 'public', '.' + url.pathname));
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png' }[extname(url.pathname)] || 'application/octet-stream');
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await (engine === 'webkit' ? webkit : chromium).launch(
  engine === 'chromium' && process.env.MARGOT_BROWSER_EXECUTABLE ? { executablePath: process.env.MARGOT_BROWSER_EXECUTABLE } : {}
);
let passed = 0;
const pageErrors = [];
const pass = (name) => { passed++; console.log('PASS ' + name); };
const newPage = async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tab = await context.newPage();
  // A transição entre documentos de create-account.css é abortada ao sair para a página falsa do perfil.
  tab.on('pageerror', (error) => { if (!/ViewTransition/.test(String(error))) pageErrors.push(String(error)); });
  return tab;
};
const tiles = (tab) => tab.$$eval('#perfil-lista-fotos .perfil-foto-cartao', (cards) => cards.map((card) => ({
  id: card.dataset.id,
  principal: card.classList.contains('principal'),
  preparar: card.classList.contains('a-preparar'),
  semPrevia: card.classList.contains('sem-previa'),
  src: card.querySelector('img')?.getAttribute('src') || ''
})));
const chooseFiles = async (tab, click, files) => {
  const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), click()]);
  await chooser.setFiles(files);
};
const pngFile = (name) => ({ name, mimeType: 'image/png', buffer: png });

try {
  // 1. Abrir diretamente nas fotos: as três aparecem, a pendente com aviso, e é trocada quando fica pronta.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos');
    await tab.waitForSelector('#perfil-lista-fotos .perfil-foto-cartao');
    let cards = await tiles(tab);
    assert.equal(cards.length, 3, 'três fotos');
    assert.equal(await tab.textContent('#fotos h1'), 'As tuas fotografias');
    assert.ok(cards[0].principal && !cards[0].preparar, 'f1 principal e pronta');
    assert.ok(cards[2].preparar, 'f3 a preparar');
    assert.ok(cards[2].src.endsWith('default.webp'), 'f3 com placeholder até estar pronta');
    assert.match(await tab.textContent('.perfil-foto-cartao.a-preparar .perfil-foto-legenda'), /A preparar/);
    readyF3 = true;
    await tab.waitForFunction(() => !document.querySelector('.perfil-foto-cartao.a-preparar'), null, { timeout: 8000 });
    cards = await tiles(tab);
    assert.ok(cards[2].src.endsWith('/f3.webp'), 'f3 trocada sem recarregar');
    if (shots) await tab.screenshot({ path: `${shots}/fotos-${engine}.png` });
    pass('abrir nas fotos e ver a foto pendente ficar pronta');

    // 2. Tocar na foto principal → Trocar: a nova fica no mesmo lugar e a antiga sai.
    await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=0');
    await tab.waitForSelector('.perfil-foto-menu');
    assert.equal(await tab.locator('[data-perfil-menu-principal]').count(), 0, 'principal sem "Tornar principal"');
    if (shots) await tab.screenshot({ path: `${shots}/menu-${engine}.png` });
    await chooseFiles(tab, () => tab.click('[data-perfil-trocar]'), [pngFile('nova.png')]);
    await tab.waitForFunction(() => !document.querySelector('.perfil-foto-menu'));
    cards = await tiles(tab);
    assert.equal(cards.length, 3, 'continua com três');
    assert.ok(cards[0].principal && cards[0].src.startsWith('blob:'), 'nova foto principal no lugar da f1');
    assert.deepEqual(cards.slice(1).map((card) => card.id), ['existente-f2', 'existente-f3']);
    pass('trocar a foto principal com dois toques');

    // 3. Foto que o navegador não consegue mostrar: cartão "Foto escolhida", nunca o avatar por omissão.
    await chooseFiles(tab, () => tab.click('#perfil-escolher-fotos'),
      [{ name: 'foto.heic', mimeType: 'image/heic', buffer: Buffer.from('ftypheic sem imagem') }]);
    await tab.waitForSelector('.perfil-foto-cartao.sem-previa', { timeout: 5000 });
    cards = await tiles(tab);
    assert.equal(cards.length, 4);
    assert.ok(!cards[3].src.endsWith('default.webp'), 'sem avatar por omissão');
    assert.equal(await tab.textContent('.perfil-foto-cartao.sem-previa .perfil-foto-legenda'), 'Foto escolhida');
    pass('foto sem pré-visualização continua visível');

    // 4. Tornar principal pelo menu e remover pelo menu.
    await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=2');
    await tab.click('[data-perfil-menu-principal]');
    cards = await tiles(tab);
    assert.equal(cards[0].id, 'existente-f3', 'f3 passou a principal');
    await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=2');
    await tab.click('[data-perfil-menu-remover]');
    cards = await tiles(tab);
    assert.equal(cards.length, 3);
    assert.ok(!cards.some((card) => card.id === 'existente-f2'), 'f2 removida');
    await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=1');
    await tab.click('[data-perfil-menu-fechar] >> nth=1');
    assert.equal((await tiles(tab)).length, 3, 'cancelar não muda nada');
    pass('tornar principal, remover e cancelar pelo menu');

    // 5. Guardar envia só as fotos, pela ordem certa, e volta ao perfil.
    await Promise.all([tab.waitForURL('**/profile/' + MEMBER), tab.click('#fotos .guardar-secao')]);
    const sent = posts.at(-1);
    assert.deepEqual(sent.modo, ['editar']);
    assert.deepEqual(sent.secao, ['fotos']);
    assert.deepEqual(sent.fotos_alteradas, ['1']);
    assert.deepEqual(sent['ordem_fotos[]'], ['existente:f3', 'nova:0', 'nova:1']);
    assert.deepEqual(sent['fotos_remover[]'].sort(), ['f1', 'f2']);
    assert.deepEqual(sent['imagens[]'].map((file) => file.file), ['nova.png', 'foto.heic']);
    assert.equal(sent.primeiro_nome, undefined, 'dados pessoais não são reenviados');
    assert.equal(sent['gostos[]'], undefined, 'gostos não são reenviados');
    pass('guardar fotos envia só as fotos e abre o perfil');
  }

  // 6. Com 6 fotos, escolher mais diz para tocar numa para trocar.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&seis=1');
    await tab.waitForSelector('#perfil-lista-fotos .perfil-foto-cartao');
    assert.equal(await tab.locator('.perfil-foto-placeholder').count(), 0);
    await chooseFiles(tab, () => tab.click('#perfil-escolher-fotos'), [pngFile('extra.png')]);
    assert.equal(await tab.textContent('#perfil-fotos-erro'), 'Já tens 6 fotografias. Toca numa para a trocar.');
    await chooseFiles(tab, async () => {
      await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=4');
      await tab.click('[data-perfil-trocar]');
    }, [pngFile('troca.png')]);
    const cards = await tiles(tab);
    assert.equal(cards.length, 6);
    assert.ok(cards[4].src.startsWith('blob:'), 'quinta foto trocada');
    pass('seis fotos: trocar em vez de adicionar');
  }

  // 7. App nativa: «Tirar foto» abre a câmara do telemóvel; a galeria continua a ser o seletor do sistema.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&native=1');
    await tab.waitForSelector('#perfil-lista-fotos .perfil-foto-cartao');
    await tab.click('#perfil-tirar-foto');
    await tab.waitForFunction(() => document.querySelectorAll('.perfil-foto-cartao').length === 4);
    const [call] = await tab.evaluate(() => window.nativeCalls);
    assert.deepEqual([call.source, call.resultType, call.direction], ['CAMERA', 'base64', 'FRONT']);
    assert.equal(await tab.evaluate(() => document.body.classList.contains('perfil-camera-aberta')), false, 'não abre a câmara da página');
    assert.equal(await tab.evaluate(() => window.fotosPerfil[3].file.type), 'image/jpeg');
    await chooseFiles(tab, async () => {
      await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=1');
      await tab.click('[data-perfil-trocar]');
    }, [pngFile('galeria.png')]);
    const cards = await tiles(tab);
    assert.ok(cards.length === 4 && cards[1].src.startsWith('blob:') && cards[0].id === 'existente-f1', 'segunda foto trocada na app');
    pass('app nativa: tirar foto e trocar pela galeria');
  }

  // 8. Sem regressões: nome, data de nascimento e gostos guardam como antes.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=nome');
    await tab.waitForSelector('#primeiro_nome');
    assert.equal(await tab.inputValue('#primeiro_nome'), 'Rita');
    await tab.fill('#primeiro_nome', 'Rita Maria');
    await Promise.all([tab.waitForURL('**/profile/' + MEMBER), tab.click('#nome .guardar-secao')]);
    let sent = posts.at(-1);
    assert.deepEqual([sent.secao, sent.primeiro_nome, sent.ultimo_nome], [['nome'], ['Rita Maria'], ['Fotos']]);
    assert.deepEqual(sent['gostos[]'], ['Café', 'Música'], 'gostos continuam a ir com os dados');

    await tab.goto(base + '/editar?etapa=nascimento');
    await tab.waitForSelector('#ano');
    assert.equal(await tab.inputValue('#ano'), '1995');
    await tab.fill('#ano', '1996');
    await Promise.all([tab.waitForURL('**/profile/' + MEMBER), tab.click('#nascimento .guardar-secao')]);
    sent = posts.at(-1);
    assert.deepEqual([sent.secao, sent.dia, sent.mes, sent.ano], [['nascimento'], ['12'], ['03'], ['1996']]);

    await tab.goto(base + '/editar?etapa=gostos');
    await tab.waitForSelector('#hobbie');
    await tab.fill('#hobbie', 'Surf');
    await tab.click('#adicionar-gosto');
    await tab.waitForFunction(() => document.querySelector('#meus-gostos')?.textContent.includes('Surf'));
    await Promise.all([tab.waitForURL('**/profile/' + MEMBER), tab.click('#gostos .guardar-secao')]);
    sent = posts.at(-1);
    assert.deepEqual(sent.secao, ['gostos']);
    assert.deepEqual(sent['gostos[]'], ['Café', 'Música', 'Surf']);

    await tab.goto(base + '/editar');
    await tab.waitForSelector('#editar-perfil');
    assert.equal(await tab.locator('.editar-area').first().getAttribute('data-etapa'), '#fotos', 'fotos primeiro na lista');
    pass('nome, data de nascimento e gostos sem alterações');
  }

  // 9. Definições: perfil e fotos primeiro, lembretes e casa no fundo.
  {
    const tab = await newPage();
    await tab.goto(base + '/definicoes');
    const order = await tab.$$eval('main.definicoes-pagina > *', (nodes) => nodes.map((node) => node.className || node.tagName));
    assert.deepEqual(order.slice(0, 2), ['H1', 'settings-perfil'], 'perfil logo a seguir ao título');
    const reminders = order.indexOf('reminder-settings');
    const home = order.indexOf('reminder-settings home-settings');
    assert.ok(reminders > order.indexOf('settings-invite') && home > reminders, 'lembretes e casa depois do resto');
    assert.equal(order.at(-1), 'definicoes-fim');
    assert.equal(await tab.getAttribute('.settings-perfil-fotos', 'href'), '/create-account?editar=1&etapa=fotos');
    assert.ok((await tab.getAttribute('.settings-perfil-fotos img', 'src')).endsWith('/principal.webp'));
    const top = await tab.$eval('.settings-perfil-fotos', (link) => link.getBoundingClientRect().top);
    assert.ok(top < 200, 'Mudar fotografias visível sem deslizar');
    if (shots) await tab.screenshot({ path: `${shots}/definicoes-${engine}.png`, fullPage: true });
    pass('definições com o perfil primeiro');
  }

  // 10. Próprio perfil: atalho Fotos e foto pendente trocada quando fica pronta.
  {
    const tab = await newPage();
    await tab.goto(base + '/perfil');
    assert.equal(await tab.getAttribute('.perfil-editar--fotos', 'href'), '/create-account?editar=1&etapa=fotos');
    assert.ok((await tab.getAttribute('#perfil-foto-0 img', 'src')).endsWith('/fotos-perfil/default.webp'), 'placeholder, não a antiga');
    assert.match(await tab.textContent('#perfil-foto-0 .perfil-foto-a-preparar'), /A preparar/);
    readyProfile = true;
    await tab.waitForFunction(() => document.querySelector('#perfil-foto-0 img').getAttribute('src').endsWith('/a-preparar.webp'), null, { timeout: 8000 });
    assert.equal(await tab.locator('#perfil-foto-0 .perfil-foto-a-preparar').count(), 0);
    pass('perfil troca o placeholder pela foto nova');
  }

  // 11. Arrastar com o rato: a ordem muda, a primeira passa a principal, o menu não abre e a ordem é enviada.
  const ids = async (tab) => (await tiles(tab)).map((card) => card.id.replace('existente-', ''));
  const center = (tab, index) => tab.$$eval('.perfil-foto-cartao', (cards, i) => {
    const box = cards[i].getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, index);
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&seis=1');
    await tab.waitForSelector('.perfil-foto-cartao');
    const drag = async (from, to, during) => {
      const a = await center(tab, from);
      const b = await center(tab, to);
      await tab.mouse.move(a.x, a.y);
      await tab.mouse.down();
      await tab.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
      await tab.mouse.move(b.x, b.y, { steps: 4 });
      if (during) await during();
      await tab.mouse.up();
    };
    await drag(4, 0, async () => {
      assert.equal(await tab.locator('.perfil-foto-cartao.a-arrastar').count(), 1);
      if (shots) await tab.screenshot({ path: `${shots}/arrastar-${engine}.png` });
    });
    assert.deepEqual(await ids(tab), ['f5', 'f1', 'f2', 'f3', 'f4', 'f6'], 'de trás para a principal');
    assert.ok((await tiles(tab))[0].principal);
    await tab.waitForTimeout(400);
    assert.equal(await tab.locator('.perfil-foto-menu').count(), 0, 'largar não abre o menu');
    await drag(1, 5);
    assert.deepEqual(await ids(tab), ['f5', 'f2', 'f3', 'f4', 'f6', 'f1'], 'da frente para o fim');
    await tab.waitForTimeout(400);
    await tab.click('.perfil-foto-cartao >> nth=1');
    assert.equal(await tab.locator('.perfil-foto-menu').count(), 1, 'tocar continua a abrir o menu');
    await tab.click('.perfil-foto-menu-cancelar');
    await Promise.all([tab.waitForURL('**/profile/' + MEMBER), tab.click('#fotos .guardar-secao')]);
    const sent = posts.at(-1);
    assert.deepEqual(sent['ordem_fotos[]'], ['f5', 'f2', 'f3', 'f4', 'f6', 'f1'].map((id) => 'existente:' + id));
    assert.deepEqual([sent.fotos_alteradas, sent['fotos_remover[]'], sent['imagens[]']], [['1'], undefined, undefined]);
    pass('arrastar com o rato e guardar a ordem');
  }

  // 12. Toque verdadeiro (só o Chrome o permite simular): manter premido arrasta, deslizar logo move a página.
  if (engine === 'chromium') {
    const context = await browser.newContext({ viewport: { width: 390, height: 560 }, hasTouch: true, isMobile: true });
    const tab = await context.newPage();
    await tab.goto(base + '/editar?etapa=fotos&seis=1');
    await tab.waitForSelector('.perfil-foto-cartao');
    const cdp = await context.newCDPSession(tab);
    const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    const gesture = async (a, b, hold) => {
      await touch('touchStart', a);
      if (hold) await tab.waitForTimeout(hold);
      for (let step = 1; step <= 8; step++) {
        await touch('touchMove', { x: a.x + (b.x - a.x) * step / 8, y: a.y + (b.y - a.y) * step / 8 });
      }
      await touch('touchEnd');
      await tab.waitForTimeout(400);
    };
    const scroll = () => tab.evaluate(() => window.scrollY);
    const top = await scroll();
    await gesture(await center(tab, 3), await center(tab, 0), 350);
    assert.deepEqual(await ids(tab), ['f4', 'f1', 'f2', 'f3', 'f5', 'f6'], 'manter premido e arrastar');
    assert.equal(await scroll(), top, 'a página não desliza com a foto na mão');
    assert.equal(await tab.locator('.perfil-foto-menu').count(), 0);
    const start = await center(tab, 4);
    await gesture(start, { x: start.x, y: start.y - 200 }, 0);
    assert.deepEqual(await ids(tab), ['f4', 'f1', 'f2', 'f3', 'f5', 'f6'], 'deslizar não muda a ordem');
    assert.ok(await scroll() > top, 'deslizar sobre uma foto continua a mover a página');
    // O iOS chega a enviar pointercancel a meio do gesto e continua com o toque: a ordem não se pode perder.
    const from = await center(tab, 2);
    const to = await center(tab, 0);
    await tab.waitForTimeout(300);
    const before = await ids(tab);
    const sends = posts.length;
    await tab.evaluate(async ({ from, to }) => {
      const card = document.querySelectorAll('.perfil-foto-cartao')[2];
      const pointer = (type) => card.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true,
        pointerId: 77, pointerType: 'touch', button: 0, clientX: from.x, clientY: from.y }));
      const touch = (type, point) => {
        const one = point && new Touch({ identifier: 1, target: card, clientX: point.x, clientY: point.y });
        card.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: one ? [one] : [], changedTouches: one ? [one] : [] }));
      };
      pointer('pointerdown');
      await new Promise((r) => setTimeout(r, 300));
      pointer('pointercancel');
      touch('touchmove', to);
      touch('touchend');
    }, { from, to });
    assert.deepEqual(await ids(tab), [before[2], before[0], before[1], ...before.slice(3)], 'pointercancel não desfaz o arrasto');
    await tab.waitForFunction(() => document.querySelector('#perfil-fotos-estado').textContent === 'Ordem guardada.');
    assert.ok(posts.length > sends, 'ordem enviada depois do pointercancel');
    pass('arrastar com o dedo sem prender o deslizar');
  }

  // 13. Uma foto que fica pronta a meio do gesto não estraga a ordem.
  {
    readyF3 = false;
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos');
    await tab.waitForSelector('.perfil-foto-cartao.a-preparar');
    const a = await center(tab, 2);
    const b = await center(tab, 0);
    await tab.mouse.move(a.x, a.y);
    await tab.mouse.down();
    await tab.mouse.move(b.x, b.y, { steps: 5 });
    readyF3 = true;
    await tab.waitForTimeout(4500);
    assert.equal(await tab.locator('.perfil-foto-cartao.a-arrastar').count(), 1, 'continua na mão');
    await tab.mouse.up();
    assert.deepEqual(await ids(tab), ['f3', 'f1', 'f2']);
    assert.equal(await tab.locator('.a-preparar').count(), 0, 'foto pronta depois de largar');
    pass('foto pronta a meio do gesto');
  }

  // 14. App: uma câmara que fechou sem responder não bloqueia a seguinte, e a recusa diz o que fazer.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&native=1');
    await tab.waitForSelector('.perfil-foto-cartao');
    await tab.evaluate(() => {
      const camera = window.Capacitor.Plugins.Camera;
      window.normal = camera.getPhoto;
      window.presas = 0;
      camera.getPhoto = () => { window.presas++; return new Promise(() => {}); };
    });
    await tab.click('#perfil-tirar-foto');
    await tab.click('#perfil-tirar-foto');
    assert.equal(await tab.evaluate(() => window.presas), 1, 'toque imediato não abre duas vezes');
    await tab.waitForTimeout(1100);
    await tab.evaluate(() => { window.Capacitor.Plugins.Camera.getPhoto = window.normal; });
    await tab.click('#perfil-tirar-foto');
    await tab.waitForFunction(() => document.querySelectorAll('.perfil-foto-cartao').length === 4);
    for (const [message, expected] of [['User cancelled photos app', ''], ['User denied access to camera', 'Ativa a permissão']]) {
      await tab.waitForTimeout(100);
      await tab.evaluate((text) => { window.Capacitor.Plugins.Camera.getPhoto = async () => { throw new Error(text); }; }, message);
      await tab.click('#perfil-tirar-foto');
      await tab.waitForTimeout(100);
      const shown = await tab.textContent('#perfil-fotos-erro');
      assert.ok(expected ? shown.includes(expected) : shown === '', message);
    }
    pass('app: câmara presa, cancelada e sem permissão');
  }

  // 15. Navegador: a mensagem diz o que fazer, e uma câmara que recusa a resolução abre na mesma.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos');
    await tab.waitForSelector('.perfil-foto-cartao');
    const fail = (name) => tab.evaluate((error) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async (options) => {
        if (error === 'OverconstrainedError' && options.video === true) return document.createElement('canvas').captureStream();
        throw new DOMException('', error);
      } } }), name);
    for (const [name, text] of [['NotAllowedError', /está bloqueada/], ['NotFoundError', /nenhuma câmara/], ['NotReadableError', /outra aplicação/]]) {
      await fail(name);
      await tab.click('#perfil-tirar-foto');
      await tab.waitForFunction((source) => new RegExp(source).test(document.querySelector('#perfil-fotos-erro').textContent), text.source);
    }
    if (engine === 'chromium') {
      await fail('OverconstrainedError');
      await tab.click('#perfil-tirar-foto');
      await tab.waitForFunction(() => document.body.classList.contains('perfil-camera-aberta'));
    }
    pass('navegador: mensagens da câmara e segunda tentativa');
  }

  // 16. Entrar e sair da página sem recarregar a app: um toque continua a valer por um.
  {
    const tab = await newPage();
    await tab.goto(base + '/app/editar?etapa=gostos');
    await tab.waitForSelector('#gostos');
    await tab.evaluate(() => {
      window.semRecarregar = true;
      window.pedidosCamera = 0;
      window.streams = [];
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
        window.pedidosCamera++;
        await new Promise((r) => setTimeout(r, 60));
        const canvas = document.createElement('canvas');
        canvas.getContext('2d').fillRect(0, 0, 10, 10);
        const stream = canvas.captureStream(10);
        window.streams.push(stream);
        return stream;
      } } });
    });
    for (let visit = 2; visit <= 3; visit++) {
      await tab.click('#sair');
      await tab.waitForSelector('#voltar');
      await tab.click('#voltar');
      await tab.waitForSelector('#perfil-tirar-foto');
      await tab.evaluate(() => { window.pedidosCamera = 0; window.streams = []; });
      await tab.click('#perfil-tirar-foto');
      await tab.waitForTimeout(700);
      assert.deepEqual(await tab.evaluate(() => [window.semRecarregar, window.pedidosCamera,
        document.body.classList.contains('perfil-camera-aberta'), document.querySelector('#perfil-fotos-erro').textContent,
        window.streams.filter((stream) => stream.active).length]), [true, 1, true, '', 1], `câmara na ${visit}.ª visita`);
      await tab.click('#perfil-fechar-camera');
      assert.equal(await tab.evaluate(() => window.streams.filter((stream) => stream.active).length), 0, 'câmara desligada ao fechar');
    }
    // Dois pedidos seguidos: fica só o último, sem erro nem câmara esquecida ligada.
    await tab.evaluate(() => { window.streams = []; const b = document.querySelector('#perfil-tirar-foto'); b.click(); b.click(); });
    await tab.waitForTimeout(700);
    assert.deepEqual(await tab.evaluate(() => [document.body.classList.contains('perfil-camera-aberta'),
      document.querySelector('#perfil-fotos-erro').textContent, window.streams.filter((stream) => stream.active).length]), [true, '', 1]);
    await tab.click('#perfil-fechar-camera');

    await tab.click('#sair');
    await tab.click('#gostos-link');
    await tab.waitForSelector('#gostos');
    await tab.evaluate(() => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'sugestao-teste';
      button.dataset.sugerirGosto = 'Cinema';
      document.querySelector('#gostos').prepend(button);
      button.click();
    });
    assert.deepEqual(await tab.evaluate(() => window.createAccountDados.gostos), ['Café', 'Música', 'Cinema'], 'um toque escolhe o gosto');
    pass('voltar à página sem recarregar: câmara e gostos');
  }

  // 17. A ordem fica gravada ao largar e ao tornar principal, sem tocar em «Guardar».
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&seis=1');
    await tab.waitForSelector('.perfil-foto-cartao');
    const before = posts.length;
    const a = await center(tab, 0);
    const b = await center(tab, 2);
    await tab.mouse.move(a.x, a.y);
    await tab.mouse.down();
    await tab.mouse.move(b.x, b.y, { steps: 5 });
    await tab.mouse.up();
    const saved = () => tab.waitForFunction(() => document.querySelector('#perfil-fotos-estado').textContent === 'Ordem guardada.');
    await saved();
    assert.equal(posts.length, before + 1);
    assert.deepEqual(posts.at(-1)['ordem_fotos[]'], ['f2', 'f3', 'f1', 'f4', 'f5', 'f6'].map((id) => 'existente:' + id));
    await tab.waitForTimeout(400);
    await tab.click('.perfil-definir-principal >> nth=4');
    await tab.waitForFunction(() => window.fotosPerfil[0].dbId === 'f6');
    await saved();
    assert.equal(posts.at(-1)['ordem_fotos[]'][0], 'existente:f6');
    // Com uma foto por enviar, a ordem segue com o botão Guardar.
    await tab.click('.perfil-foto-cartao >> nth=5');
    await chooseFiles(tab, () => tab.click('[data-perfil-trocar]'), [pngFile('nova.png')]);
    const count = posts.length;
    await tab.click('.perfil-definir-principal >> nth=0');
    await tab.waitForTimeout(300);
    assert.equal(posts.length, count, 'não envia fotos novas sem a pessoa guardar');
    pass('ordem gravada ao largar');
  }

  // 18. Foto grande: vai reduzida, com progresso à vista, e o perfil mostra-a já, mesmo por preparar.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos');
    await tab.waitForSelector('.perfil-foto-cartao');
    const big = Buffer.from(await tab.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 3000; c.height = 4000;
      const x = c.getContext('2d');
      for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${i * 7 % 360} 80% 50%)`; x.fillRect(i * 131 % 3000, i * 97 % 4000, 90, 90); }
      return c.toDataURL('image/png').split(',')[1];
    }), 'base64');
    await chooseFiles(tab, () => tab.click('#perfil-escolher-fotos'), [{ name: 'IMG_1.png', mimeType: 'image/png', buffer: big }]);
    await tab.evaluate(() => { window.textos = []; new MutationObserver(() => {
      const t = document.querySelector('.fotos-envio-texto')?.textContent; if (t && window.textos.at(-1) !== t) { window.textos.push(t); sessionStorage.textos = JSON.stringify(window.textos); }
    }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
    await Promise.all([tab.waitForSelector('.fotos-envio').then(async () => { if (shots) await tab.screenshot({ path: `${shots}/envio-${engine}.png` }); }).catch(() => {}),
      tab.waitForURL('**/profile/' + MEMBER), tab.click('#fotos .guardar-secao')]);
    const [sent] = posts.at(-1)['imagens[]'];
    assert.equal(sent.file, 'IMG_1.jpg');
    assert.ok(sent.size < 2_000_000, `enviada com ${sent.size} bytes`);
    const texts = await tab.evaluate(() => JSON.parse(sessionStorage.textos));
    assert.equal(texts[0], 'A preparar as tuas fotografias…');
    assert.equal(texts.at(-1), 'Fotografias guardadas');
    // O perfil real, com a foto dessa posição ainda por preparar.
    const slot = await tab.evaluate(() => {
      const envio = JSON.parse(sessionStorage.getItem('margot-fotos-novas'));
      return Object.keys(envio.fotos).join();
    });
    assert.equal(slot, '3');
    await tab.evaluate(() => {
      const envio = JSON.parse(sessionStorage.getItem('margot-fotos-novas'));
      envio.membro = 'perfil';
      envio.fotos = { 0: envio.fotos[3], 1: envio.fotos[3], 2: envio.fotos[3] };
      sessionStorage.setItem('margot-fotos-novas', JSON.stringify(envio));
    });
    readyProfile = false;
    await tab.goto(base + '/perfil');
    const pending = tab.locator('#perfil-fotos img[data-foto-a-preparar]').first();
    assert.ok((await pending.getAttribute('src')).startsWith('data:image/jpeg'), 'foto nova visível antes de o servidor acabar');
    readyProfile = true;
    await tab.waitForFunction(() => !document.querySelector('#perfil-fotos img[data-foto-a-preparar]'), null, { timeout: 9000 });
    pass('foto grande reduzida, com progresso e visível no perfil');
  }

  assert.deepEqual(pageErrors, [], 'sem erros de JavaScript');
  console.log(`${passed} browser scenarios passed (${engine}).`);
} finally {
  await browser.close();
  server.close();
}
