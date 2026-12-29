<?php
declare(strict_types=1);

// Perguntar com base num gosto: guardar o contexto, quem o vê, o que acontece sem a tabela, e os templates reais.
// "php tests/message-taste.php html" escreve o perfil e o chat renderizados, para o teste de browser.

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require APP_ROOT . '/src/http.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\MessageSuggestions;
use App\CMS\MessageTaste;
use App\CMS\ProximityRollout;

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

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';     // conta de teste
const BRUNO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';   // conta de teste
const CARLA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';   // as outras contas
const ROLLOUT = ['suggestions' => 'testers', 'testers' => [ANA, BRUNO]];

function cms(string $dsn = 'sqlite::memory:'): App\CMS\CMS {
    $file = str_starts_with($dsn, 'sqlite:/') ? substr($dsn, 7) : '';
    $existing = $file !== '' && is_file($file) && filesize($file) > 0;
    $db = new TestDatabase($dsn);
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    if ($existing) return $cms;
    foreach ([ANA => ['Ana', null], BRUNO => ['Bruno', 'Adoro viajar.'], CARLA => ['Carla', null]] as $id => [$name, $bio]) {
        $db->runSQL('INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo, bio)
            VALUES (:id, :name, \'Teste\', \'1990-01-01\', \'M\', :email, \'x\', \'teste\', :bio)',
            ['id' => $id, 'name' => $name, 'email' => "$name@example.test", 'bio' => $bio]);
    }
    $tastes = [ANA => ['Padel'], CARLA => ['Padel', 'Contabilidade'],
        BRUNO => ['Padel', 'Café', 'Benfica', 'Fotografia <analógica>', 'Drogas']];
    foreach ($tastes as $id => $names) {
        foreach ($names as $name) {
            $db->runSQL('INSERT OR IGNORE INTO hobbies (nome) VALUES (:nome)', ['nome' => $name]);
            $db->runSQL('INSERT INTO membros_gostos (membro_id, hobbie_id) SELECT :id, id FROM hobbies WHERE nome = :nome',
                ['id' => $id, 'nome' => $name]);
        }
    }
    $cms->getMemberConnection()->connect(ANA, BRUNO);
    $cms->getMemberConnection()->connect(ANA, CARLA);
    $cms->getMemberConnection()->connect(CARLA, BRUNO);
    return $cms;
}

// Cada pedido corre num processo próprio, com a página real: page <base> <página> <sessão> <id> <GET em JSON> <POST em JSON>
if (($argv[1] ?? '') === 'page') {
    ini_set('display_errors', '0');
    ini_set('error_log', '/dev/null');
    function chaveLimiteRequisicoes(string $value): string { return hash('sha256', $value); }
    function limitarRota(string $group, string $key, int $max, int $window): void {}
    ProximityRollout::configure(ROLLOUT);
    $cms = cms('sqlite:' . $argv[2]);
    $session = (object) ['id' => $argv[4]];
    $id = $argv[5];
    $_GET = json_decode($argv[6], true);
    $_POST = json_decode($argv[7], true);
    $_SERVER['REQUEST_METHOD'] = $_POST ? 'POST' : 'GET';
    $twig = new class {
        public function render($template, $data = []) {
            return json_encode(['template' => $template] + array_intersect_key($data, ['mensagens' => 1, 'perguntar_gosto' => 1]));
        }
    };
    require APP_ROOT . '/src/pages/' . $argv[3] . '.php';
    exit;
}

function request(string $file, string $page, string $session, string $id, array $get = [], array $post = []): array {
    $command = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' page ' . implode(' ', array_map('escapeshellarg',
        [$file, $page, $session, $id, json_encode((object) $get), json_encode((object) $post)])) . ' 2>/dev/null';
    return json_decode((string) shell_exec($command), true) ?? [];
}

function environment(): Twig\Environment {
    return new Twig\Environment(new App\CMS\LanguageTemplateLoader(new Twig\Loader\FilesystemLoader(APP_ROOT . '/templates')));
}

function renderProfile(bool $ask): string {
    $tastes = (new App\CMS\TasteAffinity())->compare(array_map(static fn ($name) => ['nome' => $name],
        ['Padel', 'Café', 'Benfica', 'Fotografia <analógica>', 'Futebol', 'Viajar', 'Séries e filmes', 'Cães']), ['Padel', 'Ténis']);
    return environment()->render('profile.html', [
        'membro' => ['id' => BRUNO, 'nome' => 'Bruno Teste', 'bio' => 'Adoro viajar.', 'fotos' => [], 'gostos' => $tastes['gostos']],
        'primeiro_gosto' => 'Padel', 'gostos_comuns' => $tastes['comuns'], 'gostos_parecidos' => $tastes['parecidos'],
        'doc_root' => '/', 'session' => (object) ['id' => ANA], 'csrf_token' => 'test-only', 'idade' => 30, 'id' => BRUNO,
        'ligados' => true, 'halloween_enabled' => false,
    ] + ($ask ? ['perguntar_gosto' => true] : []));
}

function sample(int $id, string $from, string $text, ?array $taste = null): array {
    return ['id' => $id, 'emissor_id' => $from, 'destinatario_id' => $from === ANA ? BRUNO : ANA, 'minha' => $from === ANA,
        'emissor_nome' => $from === ANA ? 'Ana Teste' : 'Bruno Teste', 'texto' => $text, 'tipo' => 'texto', 'lida' => true,
        'criada_em' => '2026-12-29 12:0' . $id . ':00', 'reply' => null, 'reactions' => []] + ($taste ? ['taste' => $taste] : []);
}

function renderChat(array $messages): string {
    return environment()->render('chat.html', [
        'doc_root' => '/', 'session' => (object) ['id' => ANA], 'membro_id' => ANA, 'csrf_token' => 'test-only',
        'outro' => ['id' => BRUNO, 'nome' => 'Bruno Teste', 'foto_url' => '/imagens/fotos-perfil/default.webp', 'perfil_url' => '/profile/' . BRUNO],
        'mensagens' => $messages,
    ]);
}

if (($argv[1] ?? '') === 'html') {
    echo json_encode(['profile' => renderProfile(true), 'plain' => renderProfile(false), 'chat' => renderChat([
        sample(1, BRUNO, 'Também gosto de padel! Alinhavas num jogo um dia destes?', ['name' => 'Padel', 'source' => 'gosto']),
        sample(2, ANA, 'Bora!'),
        sample(3, ANA, 'Vi que gostas de café. Quantos por dia?', ['name' => 'Café', 'source' => 'gosto']),
        sample(4, BRUNO, 'Também adoro viajar.', ['name' => 'viajar', 'source' => 'descricao']),
    ])], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    exit;
}

ProximityRollout::configure(ROLLOUT);
$cms = cms();
$db = $cms->getDatabase();
$messages = $cms->getMessage();
$tastes = new MessageTaste($db);
$suggestions = new MessageSuggestions($db);

// Só gostos que são mesmo da pessoa.
same('Café', $suggestions->confirm(BRUNO, 'Café'), 'Gosto do perfil');
same('Café', $suggestions->confirm(BRUNO, '  cafe '), 'Escrito de outra forma fica como no perfil');
same('Fotografia <analógica>', $suggestions->confirm(BRUNO, 'Fotografia <analógica>'), 'Texto livre fica igual');
same(null, $suggestions->confirm(BRUNO, 'Contabilidade'), 'Gosto de outra pessoa');
same(null, $suggestions->confirm(BRUNO, 'viajar'), 'A descrição não é um gosto');
same('viajar', $suggestions->confirm(BRUNO, 'viajar', MessageTaste::BIO), 'Referido na descrição');
same('viajar', $suggestions->confirm(BRUNO, 'travelling', MessageTaste::BIO), 'Cartão em inglês, a mesma referência');
same(null, $suggestions->confirm(BRUNO, 'Café', MessageTaste::BIO), 'O gosto não está na descrição');
same(null, $suggestions->confirm(BRUNO, ''), 'Vazio');
same(null, $suggestions->confirm(BRUNO, str_repeat('a', 81)), 'Comprido demais');
same(null, $suggestions->confirm(BRUNO, '!!!'), 'Só pontuação não apanha nada');

// Perguntas para um gosto premido.
$questions = $suggestions->forTaste(ANA, BRUNO, 'Café', 'pt');
same(3, count(array_unique(array_column($questions, 'question'))), 'Três perguntas diferentes');
foreach ($questions as $question) {
    check(str_ends_with($question['text'], $question['question']) && str_contains($question['text'], 'café'),
        'A mensagem diz de que gosto fala: ' . $question['text']);
}
same($questions, $suggestions->forTaste(ANA, BRUNO, 'Café', 'pt'), 'Estáveis durante o dia');
check(str_contains($suggestions->forTaste(ANA, BRUNO, 'Café', 'en')[0]['text'], 'coffee'), 'Em inglês');
check(preg_match('/também|igualmente|em comum|mesm/iu', implode(' ', array_column($suggestions->forTaste(ANA, BRUNO, 'Padel', 'pt'), 'text'))) === 1,
    'Gosto em comum');
same(3, count($suggestions->forTaste(ANA, BRUNO, 'Benfica', 'pt')), 'Gosto desconhecido também tem perguntas');
same([], $suggestions->forTaste(ANA, BRUNO, 'Drogas', 'pt'), 'A app não sugere sobre certos temas');
same([], $suggestions->forTaste(ANA, BRUNO, 'Contabilidade', 'pt'), 'Nem sobre um gosto que não é da pessoa');

// Guardar e ler.
$first = $messages->send(ANA, BRUNO, 'Quantos por dia?', []);
$plain = $messages->send(ANA, BRUNO, 'Olá', []);
check($tastes->save($first, 'Café', MessageTaste::TASTE), 'Guardar');
$expected = ['name' => 'Café', 'source' => 'gosto'];
same($expected, $messages->get($first, BRUNO)['taste'] ?? null, 'Quem recebe vê o gosto');
same($expected, $messages->get($first, ANA)['taste'] ?? null, 'Quem envia também');
check(!array_key_exists('taste', $messages->get($plain, BRUNO)), 'Uma mensagem normal não tem contexto');
same([$expected, null], array_map(static fn ($m) => $m['taste'] ?? null, $messages->history(BRUNO, ANA)), 'Histórico');
same([$expected, null], array_map(static fn ($m) => $m['taste'] ?? null, $messages->previews(BRUNO, [$plain])[ANA]), 'Prévias');

// Quem não é conta de teste recebe uma mensagem normal, sem mais nenhuma consulta.
$toCarla = $messages->send(ANA, CARLA, 'Olá', []);
$tastes->save($toCarla, 'Padel', MessageTaste::TASTE);
$db->statements = [];
check(!array_key_exists('taste', $messages->get($toCarla, CARLA)), 'As outras contas não veem o contexto');
check(!str_contains(implode(' ', $db->statements), 'mensagens_gosto'), 'Nem há consulta à tabela nova');
ProximityRollout::configure(['suggestions' => 'off'] + ROLLOUT);
check(!array_key_exists('taste', $messages->get($first, BRUNO)), 'Desligado, desaparece para todos');
ProximityRollout::configure(ROLLOUT);

// Apagar.
$count = static fn () => (int) $db->query('SELECT COUNT(*) FROM mensagens_gosto')->fetchColumn();
same(2, $count(), 'Duas guardadas');
$messages->deleteSent($first, ANA, BRUNO);
same(1, $count(), 'Apagar a mensagem apaga o contexto');
check($cms->getMember()->delete(CARLA), 'Apagar a conta');
same(0, $count(), 'Apagar a conta também');

// Sem a tabela (antes de correr o SQL).
$bare = cms();
(new ReflectionMethod(PDO::class, 'exec'))->invoke($bare->getDatabase(), 'DROP TABLE mensagens_gosto');
MessageTaste::resetAvailability();
$id = $bare->getMessage()->send(ANA, BRUNO, 'Olá', []);
same(false, (new MessageTaste($bare->getDatabase()))->save($id, 'Café', MessageTaste::TASTE), 'Sem tabela não guarda');
same('Olá', $bare->getMessage()->get($id, BRUNO)['texto'], 'Mas a mensagem lê-se');
same(1, count($bare->getMessage()->history(BRUNO, ANA)), 'O histórico também');
check((bool) $bare->getMessage()->deleteSent($id, ANA, BRUNO), 'E apaga-se');
check($bare->getMember()->delete(CARLA), 'Apagar a conta sem a tabela');
MessageTaste::resetAvailability();

// Páginas reais, com a mesma base entre pedidos.
$file = tempnam(sys_get_temp_dir(), 'margot-gosto-');
try {
    cms('sqlite:' . $file);
    $send = static fn (string $from, string $to, array $post) => request($file, 'messages', $from, $to, [], ['action' => 'send'] + $post);
    $sent = $send(ANA, BRUNO, ['mensagem' => 'Quantos por dia?', 'gosto' => 'Café', 'gosto_origem' => 'gosto']);
    same([true, $expected], [$sent['success'] ?? null, $sent['message']['taste'] ?? null], 'Enviar com um gosto');
    $bio = $send(ANA, BRUNO, ['mensagem' => 'Onde voltavas?', 'gosto' => 'viajar', 'gosto_origem' => 'descricao']);
    same(['name' => 'viajar', 'source' => 'descricao'], $bio['message']['taste'] ?? null, 'Enviar com base na descrição');
    foreach (['de outra pessoa' => 'Contabilidade', 'vazio' => '', 'lista' => ['Café']] as $case => $taste) {
        $other = $send(ANA, BRUNO, ['mensagem' => 'Olá', 'gosto' => $taste]);
        check(($other['success'] ?? false) && !isset($other['message']['taste']), "Gosto $case: a mensagem segue sem contexto");
    }
    $carla = $send(CARLA, BRUNO, ['mensagem' => 'Olá', 'gosto' => 'Café']);
    check(($carla['success'] ?? false) && !isset($carla['message']['taste']), 'As outras contas não conseguem juntar um gosto');
    $history = request($file, 'messages', BRUNO, ANA, ['api' => 'history'])['messages'] ?? [];
    same([$expected, ['name' => 'viajar', 'source' => 'descricao'], null, null, null],
        array_map(static fn ($m) => $m['taste'] ?? null, $history), 'Quem recebe vê o contexto no chat');
    same([null], array_map(static fn ($m) => $m['taste'] ?? null,
        request($file, 'messages', BRUNO, CARLA, ['api' => 'history'])['messages'] ?? []), 'Nada guardado para as outras contas');

    $ideas = request($file, 'message-suggestions', ANA, BRUNO, ['lang' => 'pt', 'gosto' => 'Café']);
    same([true, 3], [$ideas['success'] ?? null, count($ideas['questions'] ?? [])], 'Ideias para um gosto');
    same(5, request($file, 'message-suggestions', ANA, BRUNO, ['lang' => 'pt'])['tastes'] ?? null, 'Número de gostos, para o link');

    same(true, request($file, 'profile', ANA, BRUNO)['perguntar_gosto'] ?? null, 'Perfil de outra pessoa');
    same(false, request($file, 'profile', ANA, ANA)['perguntar_gosto'] ?? null, 'No próprio perfil não');
    same(false, request($file, 'profile', CARLA, BRUNO)['perguntar_gosto'] ?? null, 'As outras contas não');
} finally {
    unlink($file);
}

// Templates.
$plainProfile = renderProfile(false);
check(!preg_match('/gosto-pergunta|perguntar|taste-ask|data-gosto=|perfil-gostos-dica/', $plainProfile), 'Nada de novo no perfil das outras contas');
$asking = renderProfile(true);
same(8, substr_count($asking, ' data-gosto="'), 'Todos os gostos se podem segurar');
same(8, substr_count($asking, 'class="perfil-gosto-perguntar"'), 'E têm um botão para teclado e leitores de ecrã');
check(str_contains($asking, 'data-gosto="Fotografia &lt;analógica&gt;"'), 'O gosto é escapado');
foreach (['id="gosto-pergunta"', 'js/profile-taste-ask.js', 'estilos/profile-taste-ask.css'] as $piece) {
    same(1, substr_count($asking, $piece), 'Perfil com ' . $piece);
}
$caption = static function (string $from, string $text, ?array $taste): string {
    preg_match('/<div class="chat-gosto">.*?<\/div>/s', renderChat([sample(1, $from, $text, $taste)]), $match);
    return trim((string) preg_replace('/\s+/u', ' ', strip_tags(str_replace('</span>', ' ', $match[0] ?? ''))));
};
$bioTaste = ['name' => 'viajar', 'source' => 'descricao'];
same('Bruno perguntou-te com base no teu gosto Café', $caption(BRUNO, 'Quantos?', $expected), 'Recebida, pergunta');
same('Bruno escreveu-te com base no teu gosto Café', $caption(BRUNO, 'Eu também!', $expected), 'Recebida, sem pergunta');
same('Bruno perguntou-te com base na tua descrição viajar', $caption(BRUNO, 'Onde?', $bioTaste), 'Recebida, descrição');
same('Perguntaste com base neste gosto Café', $caption(ANA, 'Quantos?', $expected), 'Enviada');
same('Escreveste com base na descrição viajar', $caption(ANA, 'Eu também!', $bioTaste), 'Enviada, descrição');
same('', $caption(ANA, 'Olá', null), 'Sem gosto, sem contexto');

echo "Message taste: $checks checks passed\n";
