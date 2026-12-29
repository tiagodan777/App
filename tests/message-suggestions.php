<?php
declare(strict_types=1);

// Mensagens sugeridas no mini menu: quem as vê, regras da escolha, resposta da página real e o template.
// "php tests/message-suggestions.php html on|off" escreve o ecrã principal renderizado, para o teste de browser.

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require APP_ROOT . '/src/http.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\MessageSuggestionPhrases;
use App\CMS\MessageSuggestions;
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

const TESTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSON = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const STRANGER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PLAIN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function renderHome(bool $enabled, ?string $templates = null): array {
    $twig = new Twig\Environment(new App\CMS\LanguageTemplateLoader(
        new Twig\Loader\FilesystemLoader($templates ?? APP_ROOT . '/templates')
    ));
    $data = ['doc_root' => '/', 'halloween_enabled' => false, 'membro_id' => TESTER,
        'session' => (object) ['id' => TESTER], 'csrf_token' => 'test-only'] + ($enabled ? ['sugestoes_enabled' => true] : []);
    $page = $twig->load('index.html');
    return ['styles' => $page->renderBlock('styles', $data), 'content' => $page->renderBlock('content', $data)];
}

if (($argv[1] ?? '') === 'html') {
    echo json_encode(renderHome(($argv[2] ?? '') === 'on'), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    exit;
}

function buildCms(): App\CMS\CMS {
    $db = new TestDatabase();
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    foreach ([TESTER => null, PERSON => 'Adoro viajar.', STRANGER => null, PLAIN => null] as $memberId => $bio) {
        $db->runSQL('INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo, bio)
            VALUES (:id, :name, \'Teste\', \'1990-01-01\', \'M\', :email, \'x\', \'teste\', :bio)',
            ['id' => $memberId, 'name' => 'Pessoa', 'email' => substr($memberId, 0, 8) . '@example.test', 'bio' => $bio]);
    }
    foreach ([TESTER => ['Música', 'Contabilidade'], PERSON => ['Música', 'Padel']] as $memberId => $names) {
        foreach ($names as $name) {
            $db->runSQL('INSERT OR IGNORE INTO hobbies (nome) VALUES (:nome)', ['nome' => $name]);
            $db->runSQL('INSERT INTO membros_gostos (membro_id, hobbie_id) SELECT :id, id FROM hobbies WHERE nome = :nome',
                ['id' => $memberId, 'nome' => $name]);
        }
    }
    $cms->getMemberConnection()->connect(TESTER, PERSON);
    $cms->getMemberConnection()->connect(PLAIN, PERSON);
    return $cms;
}

// Cada pedido corre num processo próprio, com a página real.
if (($argv[1] ?? '') === 'page') {
    ini_set('display_errors', '0');
    function chaveLimiteRequisicoes(string $value): string { return hash('sha256', $value); }
    function limitarRota(string $group, string $key, int $max, int $window): void {}
    ProximityRollout::configure(['suggestions' => $argv[5] ?? 'testers', 'testers' => [TESTER]]);
    $cms = buildCms();
    $session = (object) ['id' => $argv[2]];
    $id = $argv[3];
    $_GET['lang'] = $argv[4] ?? 'pt';
    $_SERVER['REQUEST_METHOD'] = $argv[6] ?? 'GET';
    $twig = new class {
        public function render($template, $data = []) { return '<' . $template . '>'; }
    };
    register_shutdown_function(static function () { echo "\n" . http_response_code(); });
    require APP_ROOT . '/src/pages/message-suggestions.php';
    exit;
}

function request(string ...$arguments): array {
    $command = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' page '
        . implode(' ', array_map('escapeshellarg', $arguments)) . ' 2>/dev/null';
    $output = (string) shell_exec($command);
    $split = strrpos($output, "\n");
    return [(int) substr($output, $split + 1), trim(substr($output, 0, $split))];
}

// Quem vê: só quem escreve conta, nunca quem recebe.
ProximityRollout::configure(['suggestions' => 'testers', 'testers' => [TESTER]]);
check(ProximityRollout::suggestionsEnabledFor(TESTER), 'Conta de teste vê');
check(!ProximityRollout::suggestionsEnabledFor(PLAIN), 'As outras não');
check(!ProximityRollout::suggestionsEnabledFor(''), 'Sem sessão não');
ProximityRollout::configure(['suggestions' => 'banana', 'testers' => [TESTER]]);
check(!ProximityRollout::suggestionsEnabledFor(TESTER), 'Modo desconhecido fica desligado');
ProximityRollout::configure(['testers' => [TESTER]]);
check(!ProximityRollout::suggestionsEnabledFor(TESTER), 'Sem configuração fica desligado');
ProximityRollout::configure(['suggestions' => 'all', 'testers' => []]);
check(ProximityRollout::suggestionsEnabledFor(PLAIN), 'Abrir a toda a gente');
putenv('MARGOT_SUGGESTIONS=off');
check(!ProximityRollout::suggestionsEnabledFor(PLAIN), 'A variável de ambiente desliga');
putenv('MARGOT_SUGGESTIONS');
ProximityRollout::configure(null);
same('testers', ProximityRollout::suggestionsMode(), 'A configuração real é só para contas de teste');

// Regras da escolha.
$suggestions = new MessageSuggestions(new TestDatabase());
$kinds = static fn (array $cards) => array_column($cards, 'kind');
$abouts = static fn (array $cards) => array_column($cards, 'about');

$cards = $suggestions->build('Martim', ['Marketing', 'Cinema', 'Padel', 'Música'], '', ['musica', 'Netflix'], 'pt', 's');
same(['comum', 'gosto', 'gosto'], $kinds($cards), 'Em comum primeiro');
same(['Música', 'Cinema', 'Padel'], $abouts($cards), 'Depois parecidos e conhecidos; os vagos no fim');
check(str_starts_with($cards[0]['text'], 'Olá, Martim! '), 'Só a primeira cumprimenta');
check(!str_contains($cards[1]['text'], 'Olá'), 'As outras não repetem o cumprimento');
check((bool) preg_match('/também/i', $cards[0]['text']), 'Diz que o gosto é partilhado');
check(str_contains($cards[0]['text'], 'de música'), 'Gosto em minúsculas a meio da frase');
check(!str_contains(json_encode($cards, JSON_UNESCAPED_UNICODE), 'Netflix'), 'Os gostos de quem escreve não aparecem');
same($cards, $suggestions->build('Martim', ['Música', 'Padel', 'Cinema', 'Marketing'], '', ['musica', 'Netflix'], 'pt', 's'),
    'Estável para o mesmo par, qualquer que seja a ordem da base');
$variants = [];
for ($i = 0; $i < 20; $i++) $variants[$suggestions->build('Ana', ['Padel'], '', [], 'pt', "p$i")[0]['text']] = true;
check(count($variants) >= 10, 'Pessoas diferentes recebem propostas diferentes');

$english = $suggestions->build('Martim', ['Música', 'Música rock', 'Cães'], '', ['Música'], 'en', 's');
check(str_starts_with($english[0]['text'], 'Hi, Martim! '), 'Cumprimento em inglês');
check(str_contains($english[0]['text'], 'music'), 'Gosto conhecido traduzido');
check(!str_contains(implode(' ', array_column($english, 'text')), 'música'), 'Sem português no meio do inglês');
same('Cães', $english[1]['about'], 'A etiqueta mostra o gosto como está no perfil');

same(['gosto', 'gosto', 'geral'], $kinds($suggestions->build('A', ['Ténis', 'Padel'], '', [], 'pt', 'x')), 'Tema repetido só para completar');
$names = $abouts($suggestions->build('A', ['Ténis', 'Padel', 'Cinema', 'Ler'], '', [], 'pt', 'x'));
check(count(array_intersect($names, ['Ténis', 'Padel'])) === 1, 'Três temas diferentes quando há');

// Descrição.
$bio = $suggestions->build('Rui', [], 'Engenheiro. Adoro viajar e fotografia! IG: @rui', [], 'pt', 's');
same(['descricao', 'descricao', 'geral'], $kinds($bio), 'Usa a descrição quando faltam gostos');
same(['viajar', 'fotografia', null], $abouts($bio), 'Pela ordem em que aparecem');
check(!str_contains(json_encode($bio, JSON_UNESCAPED_UNICODE), '@rui'), 'Nunca copia texto da descrição');
foreach (['Não gosto de futebol', 'I hate football', 'Nunca vou ao ginásio'] as $negative) {
    same(['geral', 'geral', 'geral'], $kinds($suggestions->build('Rui', [], $negative, [], 'pt', 's')), 'Negação: ' . $negative);
}

// Sem gostos nem descrição.
foreach (['pt', 'en'] as $language) {
    $general = $suggestions->build('Rui', [], '', ['Música'], $language, 's');
    same(['geral', 'geral', 'geral'], $kinds($general), "Sem perfil há sugestões gerais ($language)");
    same(3, count(array_unique(array_column($general, 'text'))), "Gerais todas diferentes ($language)");
}

// Texto livre dos gostos e do nome.
$free = $suggestions->build("<b>x</b>", ['Sexo', 'Cocaína', 'https://spam.example', '@conta', '912345678', str_repeat('a', 60), 'Futebol'], '', [], 'pt', 's');
same(['Futebol', null, null], $abouts($free), 'Gostos impróprios, contactos e textos enormes não viram mensagem');
check(str_starts_with($free[0]['text'], 'Olá! '), 'Um nome estranho não entra no cumprimento');
check(str_contains(implode(' ', array_column($suggestions->build('A', ['Harry Potter'], '', [], 'pt', 's'), 'text')), 'Harry Potter'),
    'Um nome próprio mantém as maiúsculas');

// As frases: pares completos, curtas, sem repetições nem palavras com género ou do português do Brasil.
$tidy = static function (array $pairs, string $where, int $minimum): void {
    check(count($pairs) >= $minimum, "Frases que cheguem: $where");
    foreach ([0, 1] as $column) {
        $phrases = array_column($pairs, $column);
        same(count($pairs), count(array_unique($phrases)), "Sem repetidas nem em falta: $where");
        foreach ($phrases as $phrase) {
            check(mb_strlen($phrase) <= 60, "Curta: $phrase");
            check(!preg_match("/['\"]|\s{2}|^\s|\s$/", $phrase), "Bem escrita: $phrase");
            check(preg_match('/[.?!]$/', $phrase) === 1, "Pontuada: $phrase");
        }
    }
    foreach (array_column($pairs, 0) as $phrase) {
        check(!preg_match('/\b(?:sozinh[oa]|obrigad[oa]|cansad[oa]|viciad[oa]|apaixonad[oa]|curios[oa]|fã[os]?|você|legal|celular|time)\b/iu', $phrase),
            "Sem género e em português de Portugal: $phrase");
    }
};
foreach (MessageSuggestionPhrases::OPENINGS as $kind => $openings) $tidy($openings, "aberturas $kind", 2);
$tidy(MessageSuggestionPhrases::UNKNOWN, 'gosto desconhecido', 6);
$tidy(MessageSuggestionPhrases::GENERAL, 'gerais', 12);

$owner = [];
$longest = 0;
foreach (MessageSuggestionPhrases::THEMES as $theme => [$tastes, $questions]) {
    $tidy($questions, $theme, 6);
    foreach ($tastes as $names) {
        foreach ($names as $name) {
            $key = App\CMS\TasteAffinity::normalize($name);
            check(($owner[$key] ?? $theme) === $theme, "Um gosto só num tema: $name");
            $owner[$key] = $theme;
        }
        foreach (['pt', 'en'] as $language) {
            foreach (range(1, 12) as $seed) {
                foreach ([[], $names] as $mine) {
                    $text = $suggestions->build('Maximiliano', [$names[0]], '', $mine, $language, "$seed")[0]['text'];
                    $longest = max($longest, mb_strlen($text));
                    check(!str_contains($text, '{x}'), "Frase completa: $text");
                }
            }
        }
    }
}
check($longest <= MessageSuggestions::MAX_LENGTH, 'A maior frase tem ' . $longest . ' caracteres');

// Os três cartões não repetem perguntas nem começos, mesmo com temas parecidos ou gostos desconhecidos.
$mixes = [['Ginásio', 'Escalada', 'Yoga'], ['Ténis', 'Padel', 'Squash'], ['Cães', 'Gatos', 'Animais'],
    ['Filatelia', 'Numismática', 'Apicultura'], ['Restaurantes', 'Café', 'Vinho'], ['Surf', 'Natação', 'Pôr do sol']];
foreach ($mixes as $mix) {
    foreach ([[], $mix] as $mine) {
        foreach (range(1, 40) as $seed) {
            foreach (['pt', 'en'] as $language) {
                $texts = array_column($suggestions->build('', $mix, '', $mine, $language, "m$seed"), 'text');
                $texts[0] = preg_replace('/^(?:Olá|Hi)! /u', '', $texts[0]);
                $starts = $ends = [];
                foreach ($texts as $text) {
                    preg_match('/^(.*?[.!]) (.+)$/u', $text, $parts);
                    $starts[] = str_replace(array_merge(...array_values(array_map(
                        static fn ($taste) => [mb_strtolower($taste), $taste], $mix))), '', $parts[1]);
                    $ends[] = $parts[2];
                }
                same(3, count(array_unique($ends)), 'Perguntas diferentes: ' . implode(' | ', $texts));
                if ($language === 'pt') same(3, count(array_unique($starts)), 'Começos diferentes: ' . implode(' | ', $texts));
            }
        }
    }
}

// Um gosto desconhecido nunca leva "de": pode pedir "do" ou "da".
foreach ([[], ['Benfica']] as $mine) {
    foreach (range(1, 30) as $seed) {
        $text = $suggestions->build('', ['Benfica'], '', $mine, 'pt', "b$seed")[0]['text'];
        check(str_contains($text, 'Benfica') && !str_contains($text, 'de Benfica'), "Gosto desconhecido: $text");
    }
}

// Página real.
[$status, $body] = request(TESTER, PERSON);
$data = json_decode($body, true);
same([200, true, 3], [$status, $data['success'] ?? null, count($data['suggestions'] ?? [])], 'Conta de teste recebe três');
same(['text', 'kind', 'about'], array_keys($data['suggestions'][0]), 'Só o necessário sai do servidor');
same(['comum', 'gosto', 'descricao'], array_column($data['suggestions'], 'kind'), 'Gosto em comum, gosto e descrição');
check(!str_contains($body, 'Contabilidade'), 'Os gostos de quem escreve não saem');
check(str_contains(request(TESTER, PERSON, 'en')[1], 'Hi, Pessoa!'), 'Inglês a pedido');
same(404, request(TESTER, STRANGER)[0], 'Sem acesso ao perfil não há sugestões');
same(404, request(TESTER, TESTER)[0], 'Nem para o próprio');
same(404, request(TESTER, '../x')[0], 'Nem com um id inválido');
same(405, request(TESTER, PERSON, 'pt', 'testers', 'POST')[0], 'Só leitura');
same([404, '<error-page.html>'], request(PLAIN, PERSON), 'As outras contas recebem a página de endereço inexistente');
same([404, '<error-page.html>'], request('', PERSON), 'Sem sessão também');
same([404, '<error-page.html>'], request(TESTER, PERSON, 'pt', 'off'), 'Desligado para todos');

// Ecrã principal: sem conta de teste não há marcação, estilos nem script.
$plain = implode('', renderHome(false));
check(!preg_match('/sugest/i', (string) preg_replace('/\?v=[^"]*"/', '"', $plain)), 'Nada das sugestões no HTML das outras contas');
$tester = implode('', renderHome(true));
foreach (['id="mini-sugestoes"', 'js/mini-sugestoes.js', 'estilos/mini-sugestoes.css', 'data-sugestoes-abrir'] as $piece) {
    same(1, substr_count($tester, $piece), 'Conta de teste recebe ' . $piece);
}
check(strpos($tester, 'js/mini-sugestoes.js') < strpos($tester, 'js/index-mini-menu.js'), 'Carrega antes do mini menu');

echo "Message suggestions: $checks checks passed\n";
