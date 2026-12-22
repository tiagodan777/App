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
    ${native ? `window.Capacitor = {
      isNativePlatform: () => true,
      convertFileSrc: (uri) => uri,
      registerPlugin: (name) => name === 'Camera' ? {
        chooseFromGallery: async (options) => { window.nativeCalls.push(options); return { results: [{ webPath: '/imagens/teste/nativa.png' }] }; },
        takePhoto: async () => null
      } : {}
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

  // 7. App nativa: "Trocar" abre a galeria nativa só para uma foto e substitui no lugar certo.
  {
    const tab = await newPage();
    await tab.goto(base + '/editar?etapa=fotos&native=1');
    await tab.waitForSelector('#perfil-lista-fotos .perfil-foto-cartao');
    await tab.click('#perfil-lista-fotos .perfil-foto-cartao >> nth=1');
    await tab.click('[data-perfil-trocar]');
    await tab.waitForFunction(() => document.querySelectorAll('.perfil-foto-cartao img[src^="blob:"]').length === 1);
    const calls = await tab.evaluate(() => window.nativeCalls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].allowMultipleSelection, false);
    assert.equal(calls[0].limit, 1);
    const cards = await tiles(tab);
    assert.equal(cards.length, 3);
    assert.ok(cards[1].src.startsWith('blob:') && cards[0].id === 'existente-f1', 'segunda foto trocada na app');
    await tab.click('#perfil-escolher-fotos');
    await tab.waitForFunction(() => document.querySelectorAll('.perfil-foto-cartao').length === 4);
    const more = await tab.evaluate(() => window.nativeCalls.at(-1));
    assert.equal(more.allowMultipleSelection, true, 'Escolher fotos continua a permitir várias');
    pass('app nativa: trocar uma foto pela galeria');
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

  assert.deepEqual(pageErrors, [], 'sem erros de JavaScript');
  console.log(`${passed} browser scenarios passed (${engine}).`);
} finally {
  await browser.close();
  server.close();
}
