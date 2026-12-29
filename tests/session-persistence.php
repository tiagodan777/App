<?php
declare(strict_types=1);

// "Manter sessão iniciada": quem volta à app continua dentro e a validade recomeça a contar.
// Corre as linhas reais de src/bootstrap.php num servidor local, com SQLite temporário.

const MEMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const YEAR = 31536000;

require dirname(__DIR__) . '/vendor/autoload.php';
require __DIR__ . '/TestDatabase.php';

if (PHP_SAPI === 'cli-server') {
    ini_set('display_errors', '0');
    session_save_path(getenv('MARGOT_TEST_SESSIONS'));
    $db = new TestDatabase('sqlite:' . getenv('MARGOT_TEST_DB'));
    $session = new App\CMS\Session($db);
    $cookie = new App\CMS\Cookie($db);
    if (isset($_GET['login'])) {
        $session->create(membro_id: MEMBER);
        $cookie->create(['id' => MEMBER]);
    } elseif (isset($_GET['logout'])) {
        $cookie->delete();
        $session->delete();
    } else {
        preg_match('/^if \(\$session->id === \'\' && \$cookie->token.*?^}$/ms',
            (string) file_get_contents(dirname(__DIR__) . '/src/bootstrap.php'), $restore);
        eval($restore[0]);
    }
    echo json_encode(['id' => $session->id]);
    return;
}

$checks = 0;
function check(bool $condition, string $message): void {
    global $checks;
    if (!$condition) throw new RuntimeException($message);
    $checks++;
}

$folder = sys_get_temp_dir() . '/margot-sessao-' . bin2hex(random_bytes(6));
mkdir($folder . '/sessions', 0700, true);
$file = $folder . '/test.sqlite';
$db = new TestDatabase('sqlite:' . $file);
$db->runSQL("INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
    VALUES (:id, 'Ana', 'Teste', '1990-01-01', 'F', 'ana@example.test', 'x', 'ana')", ['id' => MEMBER]);
$probe = stream_socket_server('tcp://127.0.0.1:0');
$address = stream_socket_get_name($probe, false);
fclose($probe);
$server = proc_open([PHP_BINARY, '-S', $address, __FILE__], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']],
    $pipes, null, ['MARGOT_TEST_DB' => $file, 'MARGOT_TEST_SESSIONS' => $folder . '/sessions'] + getenv());

// Devolve o membro da sessão e os cookies que a resposta mudou: nome => [valor, segundos até expirar].
$request = static function (string $query = '', array $cookies = []) use ($address): array {
    $header = 'Cookie: ' . http_build_query($cookies, '', '; ');
    $body = file_get_contents("http://$address/?$query", false, stream_context_create(['http' => ['header' => $header, 'timeout' => 10]]));
    $set = [];
    foreach ($http_response_header as $line) {
        if (!preg_match('/^Set-Cookie: ([^=]+)=([^;]*)(.*)$/i', $line, $match)) continue;
        $set[$match[1]] = [$match[2], preg_match('/expires=([^;]+)/i', $match[3], $date) ? strtotime($date[1]) - time() : 0, $match[3]];
    }
    return [json_decode((string) $body, true)['id'] ?? null, $set];
};
$left = static fn(): int => strtotime($db->runSQL("SELECT validade FROM token WHERE proposito = 'stay_logged_id'")->fetchColumn() . ' UTC') - time();
$expireIn = static fn(int $seconds) => $db->runSQL('UPDATE token SET validade = :date', ['date' => gmdate('Y-m-d H:i:s', time() + $seconds)]);
$near = static fn(int $value): bool => abs($value - YEAR) < 60;

try {
    for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', (int) substr(strrchr($address, ':'), 1)); $i++) usleep(100000);

    [$id, $set] = $request('login');
    $token = $set['token'][0];
    check($id === MEMBER && $near($set['token'][1]) && $near($left()), 'Entrar dura um ano');
    foreach (['HttpOnly', 'secure', 'SameSite=Lax'] as $flag) check(stripos($set['token'][2], $flag) !== false, "Cookie com $flag");

    // Quem entrou com a regra antiga e volta com 3 dias por gastar.
    $expireIn(3 * 86400);
    [$id, $set] = $request('', ['token' => $token]);
    check($id === MEMBER, 'A app fechada volta a entrar sozinha');
    check($set['token'][0] === $token && $near($set['token'][1]) && $near($left()), 'E fica com um ano, com o mesmo token');
    foreach (['HttpOnly', 'secure', 'SameSite=Lax'] as $flag) check(stripos($set['token'][2], $flag) !== false, "Cookie renovado com $flag");

    [$id, $again] = $request('', ['token' => $token, 'PHPSESSID' => $set['PHPSESSID'][0]]);
    check($id === MEMBER && !isset($again['token']), 'Com a sessão ativa nada muda');
    check($request('', ['token' => $token])[0] === MEMBER, 'Um segundo pedido em paralelo também entra');

    // Expirado, inventado ou terminado: nunca volta.
    $expireIn(-10);
    [$id, $set] = $request('', ['token' => $token]);
    check($id === '' && $set['token'][1] < 0, 'Expirado não entra e o cookie é apagado');
    check($request('', ['token' => str_repeat('a', 64)])[0] === '', 'Inventado não entra');
    $token = $request('login')[1]['token'][0];
    $request('logout', ['token' => $token]);
    check($request('', ['token' => $token])[0] === '', 'Depois de terminar sessão não entra');
    $token = $request('login')[1]['token'][0];
    (new App\CMS\Token($db))->deleteForMember(MEMBER);
    check($request('', ['token' => $token])[0] === '', 'Mudar a palavra-passe termina as outras sessões');
    $other = (new App\CMS\Token($db))->create(MEMBER, 'password_reset');
    check(!(new App\CMS\Token($db))->extend($other, 'stay_logged_id', YEAR), 'Só prolonga tokens de sessão');
} finally {
    proc_terminate($server);
    proc_close($server);
    foreach (array_merge(glob($folder . '/sessions/*') ?: [], [$file]) as $path) @unlink($path);
    @rmdir($folder . '/sessions');
    @rmdir($folder);
}
echo "Session persistence: $checks checks passed\n";
