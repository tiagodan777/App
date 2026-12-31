<?php
declare(strict_types=1);

// Autorização de localização (30 dias): quem a usa nunca é cortado; quem sai ou deixa de a usar, é.
// Corre as páginas reais num servidor local, com SQLite temporário. Os dias passam recuando as datas.

const MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DAY = 86400;

require dirname(__DIR__) . '/vendor/autoload.php';
require __DIR__ . '/TestDatabase.php';

if (PHP_SAPI === 'cli-server') {
    ini_set('display_errors', '0');
    session_save_path(getenv('MARGOT_TEST_SESSIONS'));
    define('APP_ROOT', dirname(__DIR__));
    define('DOC_ROOT', '/');
    require APP_ROOT . '/src/functions.php';
    require APP_ROOT . '/src/http.php';
    $db = new TestDatabase('sqlite:' . getenv('MARGOT_TEST_DB'));
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    $session = $cms->getSession();
    $cookie = $cms->getCookie();
    if (isset($_GET['entrar'])) $session->create(membro_id: $_GET['entrar']);
    require APP_ROOT . '/src/pages/' . basename($_GET['page']) . '.php';
    return;
}

$checks = 0;
function check(bool $condition, string $message): void {
    global $checks;
    if (!$condition) throw new RuntimeException($message);
    $checks++;
}

$folder = sys_get_temp_dir() . '/margot-autorizacao-' . bin2hex(random_bytes(6));
mkdir($folder . '/sessions', 0700, true);
$file = $folder . '/test.sqlite';
$db = new TestDatabase('sqlite:' . $file);
$tables = new PDO('sqlite:' . $file);
$tables->exec('CREATE TABLE localizacao_presenca (membro_id TEXT PRIMARY KEY, modo TEXT, latitude REAL, longitude REAL,
        raio_m INTEGER, valida_ate TEXT, atualizada_em TEXT);
    CREATE TABLE location_recovery_devices (device_key TEXT PRIMARY KEY, registration_id TEXT UNIQUE, membro_id TEXT,
        token_hash TEXT, apns_token TEXT, environment TEXT, enabled INTEGER DEFAULT 1, expires_at INTEGER,
        next_at INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, attempts_json TEXT, last_capture TEXT, request_id TEXT,
        request_until INTEGER DEFAULT 0, last_error TEXT, recovery_version INTEGER DEFAULT 1)');
$tables = null;
foreach ([MEMBER => 'ana', OTHER => 'rui'] as $id => $name) {
    $db->runSQL("INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
        VALUES (:id, 'Pessoa', 'Teste', '1990-01-01', 'F', :email, 'x', :seo)",
        ['id' => $id, 'email' => "$name@example.test", 'seo' => $name]);
}
$probe = stream_socket_server('tcp://127.0.0.1:0');
$address = stream_socket_get_name($probe, false);
fclose($probe);
$server = proc_open([PHP_BINARY, '-S', $address, __FILE__], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
    $pipes, null, ['MARGOT_TEST_DB' => $file, 'MARGOT_TEST_SESSIONS' => $folder . '/sessions'] + getenv());

// Devolve [estado HTTP, resposta, cookie da sessão].
$request = static function (string $page, array $data = [], string $token = '', string $session = '', string $enter = '') use ($address): array {
    $headers = ['Content-Type: application/json', 'X-Requested-With: XMLHttpRequest'];
    if ($token !== '') $headers[] = 'Authorization: Bearer ' . $token;
    if ($session !== '') $headers[] = 'Cookie: PHPSESSID=' . $session;
    $body = file_get_contents("http://$address/?page=$page" . ($enter === '' ? '' : "&entrar=$enter"), false,
        stream_context_create(['http' => ['method' => 'POST', 'header' => $headers, 'content' => json_encode((object) $data),
            'ignore_errors' => true, 'follow_location' => 0, 'timeout' => 10]]));
    foreach ($http_response_header as $line) {
        if (preg_match('/^Set-Cookie: PHPSESSID=([^;]*)/i', $line, $match)) $session = $match[1];
    }
    preg_match('/ (\d{3})/', $http_response_header[0], $status);
    return [(int) $status[1], json_decode((string) $body, true) ?? [], $session];
};
// Abrir a app: a página pede a autorização com a sessão da pessoa.
$open = static fn(string $session = '', string $enter = ''): array => $request('background-location-token', [], '', $session, $enter);
// O telemóvel sozinho, com a app fechada: só tem o token.
$place = static fn(): array => ['latitude' => 38.7, 'longitude' => -9.1, 'accuracy' => 10, 'location_policy_version' => 1,
    'timestamp' => floor(microtime(true) * 1000)];
$send = static fn(string $token, array $data = []): array => $request('background-location-update',
    $data + $place() + ['app_state' => 'background'], $token);
$left = static fn(string $token): int => (int) strtotime($db->runSQL('SELECT validade FROM token WHERE token = :hash',
    ['hash' => App\CMS\Token::hash($token)])->fetchColumn() . ' UTC') - time();
$full = static fn(int $seconds): bool => abs($seconds - 30 * DAY) < 60;
$days = static function (int $number) use ($db): void {
    $db->exec("UPDATE token SET validade = datetime(validade, '-$number days')");
    $db->exec("UPDATE localizacao_membro SET capturada_em = datetime(capturada_em, '-$number days'),
        atualizada_em = datetime(atualizada_em, '-$number days')");
    $db->exec("UPDATE localizacao_presenca SET valida_ate = datetime(valida_ate, '-$number days')");
    $db->exec('UPDATE location_recovery_devices SET expires_at = expires_at - ' . $number * DAY);
};

try {
    for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', (int) substr(strrchr($address, ':'), 1)); $i++) usleep(100000);

    // Abrir a app.
    [$status, $first, $session] = $open('', MEMBER);
    $token = $first['token'] ?? '';
    check($status === 200 && preg_match('/^[a-f0-9]{64}$/D', $token) === 1 && $full($first['expires_in']), 'A primeira autorização dura 30 dias');
    (new App\CMS\Location($db))->setState(MEMBER, 0, true, true);
    foreach ([28 => 'no dia 28', 29 => 'no dia 29'] as $number => $when) {
        $days($number);
        $again = $open($session)[1];
        check($again['token'] === $token, "Abrir $when mantém o mesmo token");
        check($full($again['expires_in']) && $full($left($token)), "Abrir $when recomeça os 30 dias");
    }

    // Nunca mais abrir a app: o que o telemóvel envia sozinho chega.
    for ($day = 1; $day <= 90; $day++) {
        $days(1);
        [$status, $answer] = $send($token);
        check($status === 200 && $answer['accepted'] === true, "Dia $day sem abrir a app: posição recusada");
    }
    $still = ['presence' => ['mode' => 'stationary', 'radius_m' => 150, 'ttl_s' => 2700]];
    $days(1);
    check($send($token, $still)[1]['presence'] === 'stationary', 'Fica parado');
    for ($day = 1; $day <= 90; $day++) {
        $days(1);
        [$status, $answer] = $request('background-location-update', $still + ['presence_only' => true], $token);
        check($status === 200 && $answer['accepted'] === true, "Dia $day parado, sem posição nova: presença recusada");
    }
    $days(20);
    check($request('background-location-update', ['state_only' => true, 'app_state' => 'background'], $token)[0] === 200
        && $full($left($token)), 'Avisar que a app foi para segundo plano também conta');

    // iPhone: o registo entrega a data nova à extensão e responder à pergunta silenciosa também conta.
    $days(28);
    [$status, $registered] = $request('location-recovery', ['action' => 'register', 'apns_token' => str_repeat('c', 64),
        'environment' => 'production', 'recovery_version' => 2], $token);
    check($status === 200 && $full($registered['expires_in']) && $registered['expires_in'] <= 30 * DAY,
        'O iPhone recebe 30 dias novos, nunca mais do que aceita');
    $days(20);
    putenv('MARGOT_LOCATION_RECOVERY_ENABLED=1');
    putenv('MARGOT_LOCATION_RECOVERY_MEMBERS=*');
    $job = (new App\CMS\LocationRecovery($db))->nextRequest();
    $reply = ['registration_id' => $registered['registration_id'], 'request_id' => $job['request_id'] ?? ''];
    check($request('location-recovery', ['action' => 'check'] + $reply, $token)[1]['capture'] === true, 'O iPhone pode responder');
    check($request('location-recovery', ['action' => 'upload'] + $reply + $place(), $token)[1]['accepted'] === true
        && $full($left($token)), 'Responder à pergunta silenciosa recomeça os 30 dias');

    // Cada telemóvel tem a sua, e trocar de conta no mesmo telemóvel não aproveita a anterior.
    [, $second, $otherSession] = $open('', MEMBER);
    $days(20);
    $send($token);
    check($second['token'] !== $token && $full($left($token)) && !$full($left($second['token'])),
        'Usar um telemóvel não prolonga o outro');
    $changed = $open($otherSession, OTHER)[1];
    check($changed['member_id'] === OTHER && $changed['token'] !== $second['token'] && $send($second['token'])[0] === 401,
        'Outra conta recebe outro token e o anterior acaba');

    // Quem deixa de usar, sai ou desliga continua a ficar sem autorização.
    $days(31);
    check($send($token)[0] === 401 && $send($token)[0] === 401 && $left($token) < 0, '31 dias sem dar sinal: acaba e não volta');
    $new = $open($session)[1]['token'];
    check($new !== $token && $send($new)[0] === 200, 'Voltar a abrir a app dá uma nova');
    check($request('logout', [], '', $session)[0] === 303 && $send($new)[0] === 401, 'Depois de terminar sessão não envia');
    [, $answer] = $open('', MEMBER);
    $days(20);
    check($request('background-location-update', ['active' => false], $answer['token'])[1]['reason'] === 'grant_revoked'
        && $send($answer['token'])[0] === 401, 'Desligar a localização acaba com a autorização');

    // Regras da renovação.
    $tokens = new App\CMS\Token($db);
    $short = $tokens->create(MEMBER, 'background_location', DAY);
    $writes = static fn(): int => count(preg_grep('/^\s*UPDATE token/', $db->statements));
    $before = $writes();
    $ends = $tokens->renewBackground($short);
    check($full($ends - time()) && $writes() === $before + 1, 'Renova');
    for ($i = 0; $i < 200; $i++) $tokens->renewBackground($short);
    check($writes() === $before + 1, 'Centenas de envios no mesmo dia: uma única escrita');
    $long = $tokens->create(MEMBER, 'background_location', 90 * DAY);
    check($tokens->renewBackground($long) - time() > 89 * DAY && $left($long) > 89 * DAY, 'Nunca encurta');
    $login = $tokens->create(MEMBER, 'stay_logged_id', DAY);
    check($tokens->renewBackground($login) === 0 && $left($login) <= DAY, 'Só renova autorizações de localização');
    check($tokens->renewBackground(str_repeat('a', 64)) === 0 && $tokens->renewBackground('') === 0, 'Inventado não serve');
    $short = $tokens->create(MEMBER, 'background_location', DAY);
    $db->exec('PRAGMA query_only = ON');
    $log = ini_set('error_log', '/dev/null');
    check(abs($tokens->renewBackground($short) - time() - DAY) < 60, 'Se a base falhar, a posição segue com a data que tinha');
    ini_set('error_log', (string) $log);
    $db->exec('PRAGMA query_only = OFF');
    $tokens->deleteForMember(MEMBER);
    check($tokens->renewBackground($short) === 0, 'Mudar a palavra-passe acaba com todas');
} finally {
    proc_terminate($server);
    proc_close($server);
    foreach (array_merge(glob($folder . '/sessions/*') ?: [], [$file]) as $path) @unlink($path);
    @rmdir($folder . '/sessions');
    @rmdir($folder);
}
echo "Location authorization: $checks checks passed\n";
