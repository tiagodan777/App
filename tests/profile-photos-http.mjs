// Ponta a ponta, pelo controlador real (src/pages/create-account.php e profile.php): criar conta com fotos,
// editar nome, idade, género, gostos e descrição, e trocar fotos, com uploads HTTP verdadeiros, Imagick,
// uma base SQLite que dura todo o teste e uma pasta da app temporária. Sem servidor de produção nem emails.
// Precisa de um PHP com Imagick:
//   MARGOT_PHP=/opt/homebrew/opt/php@8.3/bin/php node tests/profile-photos-http.mjs
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const php = process.env.MARGOT_PHP || 'php';
const state = await mkdtemp(join(tmpdir(), 'margot-fotos-'));
await mkdir(join(state, 'app'));
const csrf = 'c'.repeat(64);

// Imagens verdadeiras, geradas pelo mesmo Imagick que o servidor usa.
const images = join(state, 'imagens');
await mkdir(images);
execFileSync(php, ['-r', `
    foreach (['vermelha.jpg' => 'red', 'azul.png' => 'blue', 'verde.jpg' => 'green', 'amarela.jpg' => 'yellow', 'roxa.jpg' => 'purple'] as $name => $color) {
        $image = new Imagick();
        $image->newImage(320, 240, $color, pathinfo($name, PATHINFO_EXTENSION) === 'png' ? 'png' : 'jpeg');
        $image->writeImage($argv[1] . '/' . $name);
    }
`, images]);
const file = async (name, type) => new File([await readFile(join(images, name))], name, { type });

const port = await new Promise((resolvePort) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolvePort(port));
    });
});
const server = spawn(php, ['-S', `127.0.0.1:${port}`, '-t', join(root, 'tests')], {
    env: { ...process.env, MARGOT_ISOLATED_TESTS: '1', MARGOT_PHOTO_STATE: state },
    stdio: ['ignore', 'ignore', 'pipe']
});
let serverLog = '';
server.stderr.on('data', (chunk) => { serverLog += chunk; });
for (let attempt = 0; attempt < 50; attempt++) {
    try {
        await fetch(`http://127.0.0.1:${port}/`);
        break;
    } catch {
        await new Promise((r) => setTimeout(r, 100));
    }
}

let checks = 0;
// MARGOT_BASELINE=1 regista as falhas e continua (para comparar com uma versão anterior do código).
const failures = [];
const guard = (fn, message) => {
    try { fn(); checks++; } catch (error) {
        if (process.env.MARGOT_BASELINE !== '1') throw error;
        failures.push(message);
    }
};
const ok = (condition, message) => guard(() => assert.ok(condition, message), message);
const equal = (actual, expected, message) => guard(() => assert.deepEqual(actual, expected, message), message);

async function call(route, { as = '', query = {}, form = null, files = [], method = form || files.length ? 'POST' : 'GET' } = {}) {
    const params = new URLSearchParams({ route, ...query });
    if (as) params.set('as', as);
    const init = { method, headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json', 'X-CSRF-Token': csrf } };
    if (method === 'POST') {
        const body = new FormData();
        for (const [key, value] of Object.entries(form || {})) {
            // Listas como o cliente real: gostos[], ordem_fotos[], fotos_remover[].
            if (Array.isArray(value)) value.forEach((item) => body.append(key + '[]', item));
            else body.append(key, value);
        }
        for (const [key, value] of files) body.append(key, value, value.name);
        init.body = body;
    }
    const response = await fetch(`http://127.0.0.1:${port}/profile-photos-fixture.php?${params}`, init);
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* HTML ou vazio */ }
    return { status: response.status, json, text };
}
const stateOf = async (query) => (await call('__state', { query })).json;
const page = async (route, as, query = {}) => {
    const response = await call(route, { as, query });
    assert.equal(response.status, 200, route + ': ' + response.text);
    return response.json.data;
};

try {
    // 1. Criar conta com duas fotos.
    const account = {
        primeiro_nome: 'Rita', ultimo_nome: 'Fotos', dia: '12', mes: '3', ano: '1995', genero: 'F',
        email: 'rita@example.test', password: 'Senha1234', confirma_password: 'Senha1234',
        aceitou_termos: '1', aceitou_privacidade: '1', gostos: ['Café', 'Música'], sobre_ti: 'Olá',
        ordem_fotos: ['nova:0', 'nova:1'], fotos_alteradas: '1'
    };
    const created = await call('create-account', {
        form: account,
        files: [['imagens[]', await file('vermelha.jpg', 'image/jpeg')], ['imagens[]', await file('azul.png', 'image/png')]]
    });
    equal(created.status, 200, 'Criar conta com fotos: ' + created.text);
    equal(created.json.success, true, 'Conta criada');
    let snapshot = await stateOf({ email: 'rita@example.test' });
    const id = snapshot.membro.id;
    ok(/^[0-9a-f-]{36}$/.test(id), 'Conta com UUID');
    equal(snapshot.fotos.length, 2, 'Duas fotos guardadas no registo');
    equal(snapshot.fotos.map((row) => row.status), ['completo', 'completo'], 'Fotos do registo já preparadas');
    equal(snapshot.ficheiros['fotos-perfil-temp'], [], 'Sem temporários depois de preparar');
    const [red, blue] = snapshot.fotos;

    // 2. Editar perfil: dados e fotos existentes.
    let edit = await page('create-account', id, { editar: '1' });
    equal(edit.dados_iniciais.primeiro_nome, 'Rita', 'Editar mostra o nome');
    equal(edit.dados_iniciais.ano, '1995', 'Editar mostra a data de nascimento');
    equal(edit.dados_iniciais.gostos, ['Café', 'Música'], 'Editar mostra os gostos');
    equal(edit.fotos_existentes.map((photo) => photo.id), [red.id, blue.id], 'Editar mostra as duas fotos por ordem');
    equal(edit.fotos_existentes.map((photo) => photo?.pendente), [false, false], 'Fotos prontas não estão pendentes');

    // 3. Editar nome, idade, género, gostos e descrição, uma área de cada vez.
    const editSection = (secao, fields) => call('create-account', { as: id, form: { modo: 'editar', secao, ...fields } });
    equal((await editSection('nome', { primeiro_nome: 'Rita Maria', ultimo_nome: 'Silva' })).json.success, true, 'Guardar nome');
    equal((await editSection('nascimento', { dia: '1', mes: '12', ano: '1996' })).json.success, true, 'Guardar data de nascimento');
    equal((await editSection('sexo', { genero: 'M' })).json.success, true, 'Guardar género');
    equal((await editSection('gostos', { gostos: ['Cinema', 'Café', 'Padel'] })).json.success, true, 'Guardar gostos');
    equal((await editSection('descricao', { sobre_ti: 'Nova descrição' })).json.success, true, 'Guardar descrição');
    const emptyName = await editSection('nome', { primeiro_nome: '', ultimo_nome: 'Silva' });
    equal(emptyName.status, 422, 'Nome vazio recusado');
    snapshot = await stateOf({ member: id });
    equal(
        [snapshot.membro.primeiro_nome, snapshot.membro.ultimo_nome, snapshot.membro.nascimento, snapshot.membro.genero, snapshot.membro.bio],
        ['Rita Maria', 'Silva', '1996-12-01', 'M', 'Nova descrição'],
        'Cada área muda só os seus campos'
    );
    equal(snapshot.gostos, ['Café', 'Cinema', 'Padel'], 'Gostos substituídos');
    equal(snapshot.membro.email, 'rita@example.test', 'Email intacto');
    equal(snapshot.fotos.map((row) => row.id), [red.id, blue.id], 'Editar dados não mexe nas fotos');
    const profile = await page('profile', id, { target: id });
    equal(profile.membro.nome, 'Rita Maria Silva', 'Perfil com o nome novo');
    ok(profile.idade >= 29 && profile.idade <= 31, 'Perfil com a idade nova');

    // 4. Trocar a foto principal: nova foto à frente, a vermelha sai.
    const redFiles = [red.nome_arquivo];
    let saved = await call('create-account', {
        as: id,
        form: { modo: 'editar', secao: 'fotos', fotos_alteradas: '1', ordem_fotos: ['nova:0', 'existente:' + blue.id], fotos_remover: [red.id] },
        files: [['imagens[]', await file('verde.jpg', 'image/jpeg')]]
    });
    equal(saved.json.success, true, 'Guardar fotos: ' + saved.text);
    snapshot = await stateOf({ member: id });
    equal(snapshot.fotos.length, 2, 'Continua com duas fotos');
    equal(snapshot.fotos[1].id, blue.id, 'A azul passa a segunda');
    equal(snapshot.fotos[0]?.status, 'completo', 'A foto nova fica pronta logo no pedido');
    ok(!snapshot.ficheiros['fotos-perfil'].includes(redFiles[0]), 'Ficheiro da foto removida apagado');
    let green = snapshot.fotos[0];
    let shown = await page('profile', id, { target: id });
    equal(shown.membro.fotos[0]?.nome_arquivo, green.nome_arquivo, 'Perfil abre logo com a foto nova');
    equal(snapshot.sessao.foto_perfil, green.nome_arquivo, 'A sessão (menu e convite) usa a foto nova');
    edit = await page('create-account', id, { editar: '1' });
    equal(edit.fotos_existentes.map((photo) => photo.id), [green.id, blue.id], 'Editar mostra a foto nova à frente');

    // 5. Preparação lenta: sem tempo no pedido, a foto fica para o worker.
    saved = await call('create-account', {
        as: id,
        query: { inline: '0' },
        form: { modo: 'editar', secao: 'fotos', fotos_alteradas: '1', ordem_fotos: ['nova:0', 'existente:' + green.id, 'existente:' + blue.id] },
        files: [['imagens[]', await file('amarela.jpg', 'image/jpeg')]]
    });
    equal(saved.json.success, true, 'Guardar foto lenta');
    snapshot = await stateOf({ member: id });
    equal(snapshot.fotos[0]?.status, 'pendente', 'Foto lenta fica pendente');
    equal(snapshot.sessao.foto_perfil, 'default.webp', 'Sessão com o placeholder, nunca a foto antiga');
    shown = await page('profile', id, { target: id });
    equal(shown.membro.fotos.length, 3, 'Perfil conta com a foto pendente');
    equal(shown.membro.fotos[0]?.pendente, true, 'Primeira foto marcada como a preparar');
    equal(shown.membro.fotos[0]?.nome_arquivo, 'default.webp', 'Perfil mostra o placeholder no lugar da foto nova');
    ok(String(shown.membro.fotos[0]?.pronta || '').endsWith('.webp'), 'Perfil sabe onde a foto vai aparecer');
    ok(shown.membro.fotos.slice(1).every((photo) => !photo.pendente), 'Restantes fotos prontas');
    edit = await page('create-account', id, { editar: '1' });
    equal(edit.fotos_existentes.length, 3, 'Editar mostra também a foto pendente');
    equal(edit.fotos_existentes[0]?.pendente, true, 'Editar marca a foto pendente');
    const worker = (await call('__worker', { query: { member: id } })).json || {};
    equal(worker.pendentes, 0, 'Worker prepara a foto');
    snapshot = await stateOf({ member: id });
    equal(snapshot.fotos[0]?.status, 'completo', 'Foto pronta depois do worker');
    shown = await page('profile', id, { target: id });
    equal(shown.membro.fotos[0]?.nome_arquivo, snapshot.fotos[0].nome_arquivo, 'Perfil com a foto preparada');
    equal(shown.membro.fotos[0]?.nome_arquivo, shown.membro.fotos[0]?.pronta, 'Foto pronta no mesmo nome que se esperava');

    // 6. Trocar todas as fotos com preparação lenta: nunca aparece a antiga.
    const oldIds = snapshot.fotos.map((row) => row.id);
    saved = await call('create-account', {
        as: id,
        query: { inline: '0' },
        form: { modo: 'editar', secao: 'fotos', fotos_alteradas: '1', ordem_fotos: ['nova:0'], fotos_remover: oldIds },
        files: [['imagens[]', await file('roxa.jpg', 'image/jpeg')]]
    });
    equal(saved.json.success, true, 'Trocar todas as fotos');
    shown = await page('profile', id, { target: id });
    equal(shown.membro.fotos.length, 1, 'Só a foto nova');
    equal(shown.membro.fotos[0]?.nome_arquivo, 'default.webp', 'Placeholder enquanto a nova se prepara');
    snapshot = await stateOf({ member: id });
    equal(snapshot.ficheiros['fotos-perfil'].length, 0, 'Fotos antigas apagadas do disco');
    await call('__worker', { query: { member: id } });

    // 7. Ficheiro inválido: nada muda.
    snapshot = await stateOf({ member: id });
    const before = snapshot.fotos;
    const invalid = await call('create-account', {
        as: id,
        form: { modo: 'editar', secao: 'fotos', fotos_alteradas: '1', ordem_fotos: ['nova:0'] },
        files: [['imagens[]', new File(['não é uma imagem'], 'texto.jpg', { type: 'image/jpeg' })]]
    });
    equal(invalid.status, 422, 'Ficheiro que não é imagem recusado');
    snapshot = await stateOf({ member: id });
    equal(snapshot.fotos, before, 'Fotos intactas depois do erro');
    equal(snapshot.ficheiros['fotos-perfil-temp'], [], 'Sem temporários depois do erro');

    // 7b. Foto com cabeçalho certo mas que não abre: recusada com aviso, sem apagar a que ia substituir.
    const broken = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.from([0, 0, 0, 0]), Buffer.from('mif1heic'), Buffer.alloc(200)]);
    const heic = await call('create-account', {
        as: id,
        form: { modo: 'editar', secao: 'fotos', fotos_alteradas: '1', ordem_fotos: ['nova:0'], fotos_remover: [before[0].id] },
        files: [['imagens[]', new File([broken], 'IMG_1.HEIC', { type: 'image/heic' })]]
    });
    equal(heic.status, 422, 'Foto que não abre recusada');
    ok(/Não conseguimos abrir/.test(JSON.stringify(heic.json)), 'Aviso claro');
    snapshot = await stateOf({ member: id });
    equal(snapshot.fotos, before, 'A foto antiga continua lá');
    equal(snapshot.ficheiros['fotos-perfil-temp'], [], 'Sem temporários depois da recusa');

    // 8. Guardar outra área com campos de fotos perdidos não mexe nas fotos.
    const stray = await call('create-account', {
        as: id,
        form: { modo: 'editar', secao: 'descricao', sobre_ti: 'Outra', fotos_alteradas: '1', fotos_remover: [before[0].id] }
    });
    equal(stray.json.success, true, 'Guardar descrição');
    equal((await stateOf({ member: id })).fotos, before, 'Fotos intactas ao guardar a descrição');

    if (failures.length) {
        console.log('FALHAS (' + failures.length + '):\n- ' + failures.join('\n- '));
        process.exitCode = 1;
    }
    console.log(`OK: ${checks} verificações das fotos e da edição do perfil (HTTP, Imagick, SQLite).`);
} catch (error) {
    console.error(serverLog.split('\n').filter((line) => /error|warning|fatal/i.test(line)).slice(-20).join('\n'));
    throw error;
} finally {
    server.kill();
    await rm(state, { recursive: true, force: true });
}
