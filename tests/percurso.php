<?php
declare(strict_types=1);

// Estudas ou trabalhas?: situação, curso e escola, profissão e local de trabalho. Catálogos que crescem com o uso,
// registo, edição,
// perfil, endpoint de sugestões e template. Base temporária em memória; não usa a base real.
// Com MARGOT_PROFILE_PERCURSO_HTML=/caminho grava o cartão renderizado para o teste de browser.

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require APP_ROOT . '/src/http.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\Member;
use App\CMS\Percurso;

$checks = 0;

function check(bool $condition, string $message): void {
    global $checks;
    if (!$condition) {
        throw new RuntimeException($message);
    }
    $checks++;
}

function same($expected, $actual, string $message): void {
    check($expected === $actual, $message . ': ' . json_encode($actual, JSON_UNESCAPED_UNICODE));
}

function seed(TestDatabase $db): void {
    $lists = [
        'cursos' => ['Medicina', 'Enfermagem', 'Medicina Veterinária', 'Medicina Dentária'],
        'instituicoes' => ['Universidade do Porto', 'Universidade de Lisboa', 'UTAD', 'Politécnico do Porto'],
        'profissoes' => ['Professor(a)', 'Enfermeiro(a)', 'Barista', 'Designer'],
        'locais_trabalho' => ['Hospital de São João', 'Starbucks', 'Continente']
    ];
    foreach ($lists as $table => $names) {
        foreach ($names as $name) {
            $db->runSQL("INSERT INTO {$table} (nome) VALUES (:nome)", ['nome' => $name]);
        }
    }
}

// Endpoint real num processo separado (json_response termina o processo).
if (($argv[1] ?? '') === 'endpoint') {
    $db = new TestDatabase();
    seed($db);
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    $_SERVER['REQUEST_METHOD'] = $argv[2];
    parse_str($argv[3], $_GET);
    require APP_ROOT . '/src/pages/create-account-percurso.php';
    exit;
}

function endpoint(string $method, string $query): array {
    $command = escapeshellarg(PHP_BINARY) . ' -d display_errors=stderr ' . escapeshellarg(__FILE__) . ' endpoint '
        . escapeshellarg($method) . ' ' . escapeshellarg($query);
    $data = json_decode((string) shell_exec($command), true);
    if (!is_array($data)) {
        throw new RuntimeException('O endpoint não respondeu: ' . $query);
    }
    return $data;
}

$db = new TestDatabase();
seed($db);
$member = new Member($db);
$percurso = new Percurso($db);
check(Percurso::available($db), 'Tabelas disponíveis na base de teste');

$sections = ['nome', 'nascimento', 'sexo', 'gostos', 'situacao', 'percurso', 'contactos', 'descricao', 'palavra-passe'];
$input = static fn (string $email, array $extra = []) => $extra + [
    'primeiro_nome' => 'Ana', 'ultimo_nome' => 'Teste', 'dia' => '15', 'mes' => '5', 'ano' => '1990',
    'genero' => 'F', 'email' => $email, 'telefone' => '', 'password' => 'Senha1234',
    'confirma_password' => 'Senha1234', 'sobre_ti' => '', 'gostos' => [], 'aceitou_termos' => '1',
    'aceitou_privacidade' => '1'
];
$register = static function (string $email, array $path) use ($member, $sections, $input): string {
    $form = $member->prepareAccountForm($input($email, $path), $sections, true);
    same([], $form['errors'], 'Registo válido de ' . $email);
    $id = $member->create($form['changes']);
    check(is_string($id), 'Conta criada: ' . $email);
    return $id;
};
$lines = static fn (string $id) => $member->get($id)['percurso'];

// Quem estuda: curso e onde estuda, com espaços a mais e outra capitalização.
$ana = $register('ana@example.test', ['situacao' => 'estuda', 'curso' => '  Medicina   Veterinária ', 'instituicao' => 'utad',
    'profissao' => 'Barista', 'local_trabalho' => 'Starbucks']);
$saved = $member->get($ana);
same(['estuda', 'Medicina Veterinária', 'UTAD', '', ''],
    [$saved['situacao'], $saved['curso'], $saved['instituicao'], $saved['profissao'], $saved['local_trabalho']],
    'Estudante: guarda só o estudo, com o nome do catálogo');
same([['principal' => 'Medicina Veterinária', 'local' => 'UTAD']], $saved['percurso'], 'Estudante: uma linha no perfil');
same(4, (int) $db->query('SELECT COUNT(*) FROM instituicoes')->fetchColumn(), 'Sem duplicar a instituição');

// Quem trabalha: profissão e onde trabalha, valores novos entram no catálogo.
$rui = $register('rui@example.test', ['situacao' => 'trabalha', 'curso' => 'Medicina', 'profissao' => 'Ourives',
    'local_trabalho' => 'Ourivesaria Cunha']);
same([['principal' => 'Ourives', 'local' => 'Ourivesaria Cunha']], $lines($rui), 'Trabalhador: uma linha com o trabalho');
same('', $member->get($rui)['curso'], 'Trabalhador: ignora o curso');
same(['Ourivesaria Cunha'], array_column($percurso->search('local_trabalho', 'cunha'), 'nome'), 'Local novo pesquisável');
same(['Ourives'], array_column($percurso->search('profissao', 'ouri'), 'nome'), 'Profissão nova pesquisável');
same([], $percurso->search('curso', 'ouri'), 'Catálogos separados');

// Trabalhador-estudante: duas linhas, estudo primeiro; um lado pode ficar a meio.
$bea = $register('bea@example.test', ['situacao' => 'ambos', 'curso' => 'Enfermagem', 'instituicao' => 'Escola Secundária de Camões',
    'profissao' => 'Barista', 'local_trabalho' => '']);
same([['principal' => 'Enfermagem', 'local' => 'Escola Secundária de Camões'], ['principal' => 'Barista', 'local' => '']],
    $lines($bea), 'Trabalhador-estudante: duas linhas');

// Nenhum: guarda a escolha mas o perfil fica vazio, mesmo que cheguem textos.
$dora = $register('dora@example.test', ['situacao' => 'nenhum', 'curso' => 'Medicina', 'profissao' => 'Barista']);
same(['nenhum', []], [$member->get($dora)['situacao'], $lines($dora)], 'Nenhum: perfil vazio');
same(1, (int) $db->runSQL('SELECT COUNT(*) FROM membros_percurso WHERE membro_id = :id', ['id' => $dora])->fetchColumn(),
    'Nenhum: a escolha fica guardada');

// Sem resposta ou com resposta inválida: nada guardado.
$eva = $register('eva@example.test', ['situacao' => 'reformado', 'curso' => 'Medicina']);
same(['', []], [$member->get($eva)['situacao'], $lines($eva)], 'Situação inválida ignorada');
$gil = $register('gil@example.test', ['situacao' => 'estuda']);
same(['estuda', []], [$member->get($gil)['situacao'], $lines($gil)], 'Pode deixar os campos em branco');

// Sugestões crescem com o uso; sem uso, a ordem da lista inicial.
same(['Enfermagem', 'Medicina Veterinária', 'Medicina'],
    array_slice(array_column($percurso->suggestions('curso'), 'nome'), 0, 3), 'Cursos: mais usados primeiro');
same(['Barista', 'Ourives', 'Professor(a)'],
    array_slice(array_column($percurso->suggestions('profissao'), 'nome'), 0, 3), 'Profissões: mais usadas primeiro');
same('Ourivesaria Cunha', $percurso->suggestions('local_trabalho')[0]['nome'], 'Locais: sobem com o uso');
same(2, count($percurso->suggestions('instituicao', 2)), 'Limite das sugestões');

// Pesquisa: exato e prefixo antes do resto.
same(['Medicina', 'Medicina Veterinária', 'Medicina Dentária'],
    array_column($percurso->search('curso', 'medicina'), 'nome'), 'Exato e prefixo primeiro, depois por uso e tamanho');
same(['Politécnico do Porto', 'Universidade do Porto'], array_column($percurso->search('instituicao', 'porto'), 'nome'),
    'Pesquisa a meio do nome');
same([], $percurso->search('curso', '   '), 'Pesquisa vazia');
same([], $percurso->search('membros', 'a'), 'Tipo desconhecido recusado');

// Limites.
$long = $member->prepareAccountForm($input('x@example.test', ['situacao' => 'ambos', 'curso' => str_repeat('a', 81),
    'local_trabalho' => str_repeat('é', 81)]), $sections, true);
check(isset($long['errors']['curso'], $long['errors']['local_trabalho']), 'Recusa mais de 80 caracteres');
$ignored = $member->prepareAccountForm($input('x@example.test', ['situacao' => 'trabalha', 'curso' => str_repeat('a', 81)]),
    $sections, true);
check(!isset($ignored['errors']['curso']), 'Campo não perguntado não dá erro');
$weird = $member->prepareAccountForm($input('x@example.test', ['situacao' => 'estuda', 'curso' => ['a'], 'instituicao' => "Linha\nnova"]),
    $sections, true);
same(['', 'Linha nova'], [$weird['changes']['percurso']['curso'], $weird['changes']['percurso']['instituicao']],
    'Normaliza valores estranhos');

// Edição: passar de estudante a trabalhador limpa o estudo; editar outra secção não mexe.
$edit = $member->prepareAccountForm(['situacao' => 'trabalha', 'curso' => 'Medicina Veterinária', 'profissao' => 'Veterinário(a)',
    'local_trabalho' => 'Clínica dos Bichos'], ['percurso'], false);
same([], $edit['errors'], 'Edição válida');
check($member->update($ana, $edit['changes']), 'Guardar edição');
same([['principal' => 'Veterinário(a)', 'local' => 'Clínica dos Bichos']], $lines($ana), 'Estudante passou a trabalhador');
same('Ana', $member->get($ana)['primeiro_nome'], 'Edição só mexe no percurso');
check($member->update($ana, $member->prepareAccountForm(['sobre_ti' => 'Olá'], ['descricao'], false)['changes']), 'Editar a bio');
same('trabalha', $member->get($ana)['situacao'], 'Editar outra secção mantém o percurso');
$none = $member->prepareAccountForm(['situacao' => 'nenhum'], ['situacao'], false);
check($member->update($ana, $none['changes']), 'Guardar «nenhum» no passo da situação');
same(['nenhum', []], [$member->get($ana)['situacao'], $lines($ana)], 'Perfil passa a vazio');

// Apagar conta remove a ligação mas mantém o catálogo.
check($member->delete($rui), 'Apagar conta com percurso');
same(0, (int) $db->runSQL('SELECT COUNT(*) FROM membros_percurso WHERE membro_id = :id', ['id' => $rui])->fetchColumn(),
    'Percurso apagado com a conta');
same(1, count($percurso->search('local_trabalho', 'Cunha')), 'Catálogo mantém o valor');

// Antes da migração: sem tabelas, nada falha e nada é mostrado.
$old = new PDO('sqlite::memory:');
Percurso::resetAvailability();
check(!Percurso::available($old), 'Sem tabelas fica indisponível');
$missing = new Percurso($old);
same([], $missing->forMember($bea)['percurso'], 'Sem tabelas: perfil sem percurso');
same([], $missing->suggestions('curso'), 'Sem tabelas: sem sugestões');
same([], $missing->search('curso', 'med'), 'Sem tabelas: sem pesquisa');
$missing->save($bea, ['situacao' => 'estuda', 'curso' => 'Medicina']);
// Versão anterior da migração (sem situação): também conta como indisponível.
$older = new PDO('sqlite::memory:');
$older->exec('CREATE TABLE membros_percurso (membro_id TEXT, curso_id INTEGER, instituicao_id INTEGER)');
Percurso::resetAvailability();
check(!Percurso::available($older), 'Tabela antiga sem situação fica indisponível');
Percurso::resetAvailability();

// Endpoint real.
same('Medicina', endpoint('GET', 'tipo=curso&sugestoes=1')[0]['nome'] ?? null, 'Endpoint de sugestões pela lista inicial');
same(['Hospital de São João'], array_column(endpoint('GET', 'tipo=local_trabalho&termo=hospital'), 'nome'), 'Endpoint de pesquisa');
same(false, endpoint('GET', 'tipo=hobbies&termo=a')['success'], 'Endpoint recusa tipo inválido');
same(false, endpoint('POST', 'tipo=curso')['success'], 'Endpoint só aceita GET');

// Template real do perfil.
$twig = new Twig\Environment(new Twig\Loader\FilesystemLoader(APP_ROOT . '/templates'));
$render = static fn (array $membro, string $viewer = 'x') => $twig->render('profile.html', [
    'doc_root' => '/', 'session' => (object) ['id' => $viewer], 'csrf_token' => 'test-only', 'idade' => 20,
    'id' => 'y', 'ligados' => false, 'halloween_enabled' => false, 'total_slides' => 1,
    'membro' => $membro + ['id' => 'y', 'nome' => 'Tiago Daniel', 'fotos' => [], 'gostos' => [], 'bio' => ''],
]);
$line = static fn (string $main, string $place) => ['principal' => $main, 'local' => $place];
$student = $render(['percurso' => [$line('Medicina Veterinária', 'UTAD')]]);
check(str_contains($student, 'perfil-identidade-rodape perfil-identidade-rodape--percurso'), 'Rodapé marcado com percurso');
check((bool) preg_match('/<span class="perfil-idade">20<\/span>\s*<div class="perfil-percurso" data-i18n-skip>\s*<p class="perfil-percurso-linha"><span class="perfil-percurso-curso">Medicina Veterinária<\/span> <span class="perfil-percurso-local">UTAD<\/span><\/p>\s*<\/div>/u', $student),
    'Linha «Medicina Veterinária UTAD» ao lado da idade');
$both = $render(['percurso' => [$line('Enfermagem', 'Universidade do Porto'), $line('Barista', '')]]);
same(2, substr_count($both, 'class="perfil-percurso-linha"'), 'Trabalhador-estudante: duas linhas');
check(str_contains($both, '<p class="perfil-percurso-linha"><span class="perfil-percurso-curso">Barista</span></p>'), 'Linha só com a profissão');
$onlyPlace = $render(['percurso' => [$line('', 'Nova SBE')]]);
check(str_contains($onlyPlace, '<p class="perfil-percurso-linha"><span class="perfil-percurso-local">Nova SBE</span></p>'), 'Só o local');
$empty = $render(['percurso' => []]);
check(!str_contains($empty, 'perfil-percurso') && str_contains($empty, '<div class="perfil-identidade-rodape">'), 'Sem percurso, rodapé igual');
check(!str_contains($render([]), 'perfil-percurso'), 'Perfil sem os campos (antes da migração)');
$xss = $render(['percurso' => [$line('<img src=x onerror=alert(1)>', '')]]);
check(!str_contains($xss, '<img src=x') && str_contains($xss, '&lt;img src=x'), 'Texto do membro escapado');
check(str_contains($student, 'estilos/profile-percurso.css') && str_contains($student, 'estilos/profile-acoes-pilula.css'), 'Estilos carregados');

// Pílula das ações: fora do cartão, logo a seguir; não existe no próprio perfil.
$identity = static function (string $html): string {
    preg_match('/<article class="perfil-identidade">.*?<\/article>/s', $html, $match);
    return $match[0] ?? '';
};
check(!str_contains($identity($student), 'perfil-acoes') && !str_contains($identity($student), 'enviar-hey-perfil'), 'Cartão sem botões');
check((bool) preg_match('/<\/article>\s*<div class="perfil-acoes-pilula">\s*<div class="perfil-acoes">.*?perfil-mensagem.*?enviar-hey-perfil.*?conectar-perfil/s', $student),
    'Pílula com mensagem, Hey e Conectar logo abaixo do cartão');
check(str_contains($student, 'id="perfil-hey-estado"') && str_contains($student, 'id="perfil-conectar-estado"'), 'Estados acessíveis mantidos');
$own = $render(['percurso' => [$line('Medicina Veterinária', 'UTAD')]], 'y');
check(!str_contains($own, 'perfil-acoes-pilula') && !str_contains($own, 'enviar-hey-perfil'), 'Próprio perfil sem pílula');

// Passos do registo.
$campos = static fn (bool $editing) => $twig->render('create-account-campos.html', ['doc_root' => '/', 'modo_edicao' => $editing,
    'ano_atual' => 2026, 'idade_minima' => 18, 'versao_termos' => '1.0', 'versao_privacidade' => '1.0']);
$steps = $campos(false);
check(preg_match('/id="gostos".*id="situacao".*id="percurso".*id="contactos"/s', $steps) === 1, 'Gostos → situação → perguntas → contactos');
foreach (['estuda', 'trabalha', 'ambos', 'nenhum'] as $option) {
    check(str_contains($steps, 'name="situacao" value="' . $option . '"'), 'Opção ' . $option);
}
check(str_contains($steps, 'Não aparece nada no teu perfil'), 'Nota do «nenhum»');
foreach (['curso', 'instituicao', 'profissao', 'local_trabalho'] as $field) {
    check(str_contains($steps, 'name="' . $field . '"'), 'Campo ' . $field);
}
check(str_contains($steps, '<a data-etapa="#situacao" class="proximo">'), 'Gostos seguem para a situação');
check(str_contains($steps, 'data-contactos-anterior'), 'Contactos sabe voltar atrás');
$editing = $campos(true);
check(str_contains($editing, 'data-etapa="#situacao"') && str_contains($editing, 'data-resumo-campo="percurso"'), 'Editar perfil tem a área');
check(str_contains($editing, 'data-situacao-guardar hidden'), 'Na edição, «nenhum» guarda logo');

echo "OK: {$checks} verificações de estudos e trabalho.\n";
