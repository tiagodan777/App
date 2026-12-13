<?php
declare(strict_types=1);

// Gostos em comum no perfil: regras da comparação, a página real com base temporária e o template.
// Com MARGOT_PROFILE_TASTES_HTML=/caminho grava a secção renderizada para o teste de browser.

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require APP_ROOT . '/src/http.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\TasteAffinity;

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

function affinityOf(array $result): array {
    $map = [];
    foreach ($result['gostos'] as $taste) {
        $map[$taste['nome']] = $taste['afinidade'];
    }
    return $map;
}

// Normalização: maiúsculas, acentos, pontuação e plural.
same('musica', TasteAffinity::normalize('  Música! '), 'Acentos e pontuação');
same(TasteAffinity::normalize('Filme'), TasteAffinity::normalize('FILMES'), 'Plural simples');
same(TasteAffinity::normalize('Cão'), TasteAffinity::normalize('cães'), 'Plural em -ães');
same(TasteAffinity::normalize('Animal'), TasteAffinity::normalize('Animais'), 'Plural em -ais');
same(TasteAffinity::normalize('Flor'), TasteAffinity::normalize('Flores'), 'Plural em -es');
same(TasteAffinity::normalize('Hip-hop'), TasteAffinity::normalize('hip hop'), 'Hífen');
same('', TasteAffinity::normalize(' -- '), 'Só pontuação');

$affinity = new TasteAffinity();
check(in_array('cinema', $affinity->groups('Séries'), true), 'Séries é cinema');
check(in_array('musica', $affinity->groups('Música rock'), true), 'Palavra dentro de um gosto');
check(in_array('desporto', $affinity->groups('Artes marciais'), true), 'Artes marciais é desporto');
check(!in_array('arte', $affinity->groups('Artes marciais'), true), 'Artes marciais não é arte');
same([], $affinity->groups('Marketing'), 'Sem semelhança aproximada (mar)');
same([], $affinity->groups('Cartas'), 'Sem semelhança aproximada (arte)');
same([], $affinity->groups(''), 'Vazio sem grupos');

$profile = [['nome' => 'Bachata'], ['nome' => 'Cinema'], ['nome' => 'Futebol'], ['nome' => 'Marketing'],
    ['nome' => 'Música'], ['nome' => 'Séries'], ['nome' => 'Yoga']];
$result = $affinity->compare($profile, ['musica', 'Netflix', 'Padel', 'Contabilidade']);
same(1, $result['comuns'], 'Um em comum');
same(3, $result['parecidos'], 'Três parecidos');
same(['Música', 'Cinema', 'Futebol', 'Séries', 'Bachata', 'Marketing', 'Yoga'],
    array_column($result['gostos'], 'nome'), 'Comuns, parecidos e restantes, cada grupo pela ordem original');
same([
    'Música' => 'comum', 'Cinema' => 'parecido', 'Futebol' => 'parecido', 'Séries' => 'parecido',
    'Bachata' => null, 'Marketing' => null, 'Yoga' => null,
], affinityOf($result), 'Marcadores');
same(['nome', 'afinidade'], array_keys($result['gostos'][0]), 'Só o nome do perfil e o marcador');
check(!str_contains(json_encode($result, JSON_UNESCAPED_UNICODE), 'Netflix'), 'Os gostos do visitante não saem');
check(!str_contains(json_encode($result, JSON_UNESCAPED_UNICODE), 'Contabilidade'), 'Nem os que não combinam');

$empty = $affinity->compare($profile, []);
same(0, $empty['comuns'] + $empty['parecidos'], 'Visitante sem gostos');
same(array_column($profile, 'nome'), array_column($empty['gostos'], 'nome'), 'Sem gostos mantém a ordem');
same(['comum'], array_values(array_filter(array_column(
    $affinity->compare([['nome' => 'Cães']], ['cão', 'Gatos'])['gostos'], 'afinidade'))), 'Igual vence parecido');

function buildCms(): array {
    $db = new TestDatabase();
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    $a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    $c = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    foreach ([$a, $b, $c] as $i => $memberId) {
        $db->runSQL('INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
            VALUES (:id, :name, \'Teste\', \'1990-01-01\', \'M\', :email, \'x\', \'teste\')',
            ['id' => $memberId, 'name' => 'Pessoa ' . $i, 'email' => "p$i@example.test"]);
    }
    $tastes = [$a => ['Música', 'Netflix', 'Padel'], $b => ['Cinema', 'Futebol', 'Marketing', 'Música']];
    foreach ($tastes as $memberId => $names) {
        foreach ($names as $name) {
            $db->runSQL('INSERT OR IGNORE INTO hobbies (nome) VALUES (:nome)', ['nome' => $name]);
            $db->runSQL('INSERT INTO membros_gostos (membro_id, hobbie_id) SELECT :id, id FROM hobbies WHERE nome = :nome',
                ['id' => $memberId, 'nome' => $name]);
        }
    }
    $cms->getMemberConnection()->connect($a, $b);
    $cms->getMemberConnection()->connect($c, $b);
    return [$cms, $a, $b, $c];
}

// Cada abertura da página corre num processo próprio, como num pedido real.
if (($argv[1] ?? '') === 'page') {
    [$cms] = buildCms();
    $session = $cms->getSession();
    $session->id = $argv[2];
    $id = $argv[3];
    $twig = new class {
        public function render($template, $data = []) { return json_encode($data, JSON_UNESCAPED_UNICODE); }
    };
    $_SERVER['REQUEST_METHOD'] = 'GET';
    require APP_ROOT . '/src/pages/profile.php';
    exit;
}

function renderProfile(string $viewer, string $target): array {
    $command = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' page '
        . escapeshellarg($viewer) . ' ' . escapeshellarg($target);
    $data = json_decode((string) shell_exec($command), true);
    if (!is_array($data)) {
        throw new RuntimeException('A página de perfil não respondeu.');
    }
    return $data;
}

// Página real com base temporária.
[$cms, $a, $b, $c] = buildCms();
$names = $cms->getMember()->tasteNames($a);
sort($names);
same(['Música', 'Netflix', 'Padel'], $names, 'Gostos do visitante');
same([], $cms->getMember()->tasteNames($c), 'Membro sem gostos');

$data = renderProfile($a, $b);
same(['Música', 'Cinema', 'Futebol', 'Marketing'], array_column($data['membro']['gostos'], 'nome'), 'Página ordena os gostos');
same(['comum', 'parecido', 'parecido', null], array_column($data['membro']['gostos'], 'afinidade'), 'Página marca os gostos');
same([1, 2], [$data['gostos_comuns'], $data['gostos_parecidos']], 'Página conta os gostos');
same('Música', $data['primeiro_gosto'], 'Secção continua visível');
foreach (['Netflix', 'Padel'] as $private) {
    check(!str_contains(json_encode($data, JSON_UNESCAPED_UNICODE), $private), 'Página não expõe ' . $private);
}

$own = renderProfile($b, $b);
same([0, 0], [$own['gostos_comuns'], $own['gostos_parecidos']], 'Próprio perfil sem destaque');
same(['Cinema', 'Futebol', 'Marketing', 'Música'], array_column($own['membro']['gostos'], 'nome'), 'Próprio perfil por ordem alfabética');
check(!array_key_exists('afinidade', $own['membro']['gostos'][0]), 'Próprio perfil sem marcadores');

$none = renderProfile($c, $b);
same([0, 0], [$none['gostos_comuns'], $none['gostos_parecidos']], 'Visitante sem gostos');
same(['Cinema', 'Futebol', 'Marketing', 'Música'], array_column($none['membro']['gostos'], 'nome'), 'Sem gostos não reordena');

// Template real.
$twig = new Twig\Environment(new Twig\Loader\FilesystemLoader(APP_ROOT . '/templates'));
$render = static fn (array $page) => $twig->render('profile.html', $page + [
    'doc_root' => '/', 'session' => (object) ['id' => $a], 'csrf_token' => 'test-only', 'idade' => 30,
    'id' => $b, 'ligados' => true, 'halloween_enabled' => false, 'total_slides' => 1,
]);
$html = $render($data);
same(1, substr_count($html, 'perfil-gosto--comum'), 'Um cartão em comum');
same(2, substr_count($html, 'perfil-gosto--parecido'), 'Dois cartões parecidos');
check(str_contains($html, '1 em comum</span>'), 'Resumo dos comuns');
check(str_contains($html, '2 parecidos</span>'), 'Resumo dos parecidos no plural');
check(str_contains($html, '<span aria-hidden="true">✦</span> Em comum'), 'Etiqueta em comum');
check((bool) preg_match('/01<\/span>\s*<span class="perfil-gosto-afinidade"><span aria-hidden="true">✦<\/span> Em comum/', $html),
    'O primeiro cartão é o comum');
$ownHtml = $render($own);
check(!str_contains($ownHtml, 'perfil-interesses-afinidade'), 'Próprio perfil sem resumo');
check(!str_contains($ownHtml, 'perfil-gosto-afinidade'), 'Próprio perfil sem etiquetas');
check(str_contains($ownHtml, 'Marketing'), 'Próprio perfil mostra os gostos');
$oneSimilar = $render(['membro' => $data['membro'], 'primeiro_gosto' => 'Música', 'gostos_comuns' => 0, 'gostos_parecidos' => 1]);
check(str_contains($oneSimilar, '1 parecido</span>') && !str_contains($oneSimilar, 'em comum</span>'), 'Resumo no singular');

$output = getenv('MARGOT_PROFILE_TASTES_HTML');
if ($output) {
    preg_match('/<section\s+id="adicional".*?<\/section>/s', $html, $section);
    check(isset($section[0]), 'Secção de interesses encontrada');
    file_put_contents($output, $section[0]);
}

echo "OK: {$checks} verificações de gostos em comum.\n";
