<?php
declare(strict_types=1);
// Medidor diário da localização: paragens, regressos, falhas do servidor e privacidade.
// SQLite em memória; com MARGOT_TEST_DSN usa MySQL/MariaDB de teste, só com tabelas temporárias.
define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');
require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\LocationMeter;
use App\CMS\LocationPresence;
use App\CMS\Member;

$checks = 0;
function checkMeter(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: ' . $label);
    $checks++;
}

function meterSql(bool $mysql): string {
    $sql = preg_replace('/^\s*--[^\n]*$/m', '', file_get_contents(APP_ROOT . '/database/location-meter.sql'));
    if ($mysql) return str_replace('CREATE TABLE', 'CREATE TEMPORARY TABLE', $sql);
    $sql = preg_replace(["/ COMMENT '[^']*'/", '/,\s*KEY \w+ \([^)]*\)/', '/ENGINE=InnoDB[^;]*/'], '', $sql);
    return $sql;
}

$dsn = getenv('MARGOT_TEST_DSN') ?: '';
$mysql = $dsn !== '';
$db = $mysql ? new App\CMS\Database($dsn, getenv('MARGOT_TEST_USER') ?: '', getenv('MARGOT_TEST_PASSWORD') ?: '')
    : new App\CMS\Database('sqlite::memory:', null, null);
if ($mysql && !preg_match('/^margot_test_[a-z0-9_]+$/D', (string) $db->query('SELECT DATABASE()')->fetchColumn())) {
    throw new RuntimeException('Recusado: a base tem de ter nome margot_test_*.');
}
$start = strtotime('2026-12-20 12:00:00 UTC');
checkMeter((new LocationMeter($db))->tick($start) === null, 'sem tabelas: não mede e não falha');

$create = $mysql ? 'CREATE TEMPORARY TABLE' : 'CREATE TABLE';
$date = $mysql ? 'DATETIME(3)' : 'TEXT';
foreach ([
    "localizacao_membro (membro_id CHAR(36) PRIMARY KEY, latitude DOUBLE, localizacao_ativa INT, origem VARCHAR(16), atualizada_em $date)",
    "localizacao_dispositivo_estado (membro_id CHAR(36), plataforma VARCHAR(10), dados TEXT, atualizado_em $date, PRIMARY KEY (membro_id, plataforma))",
    "localizacao_presenca (membro_id CHAR(36) PRIMARY KEY, valida_ate $date, atualizada_em $date)",
    "token (membro_id CHAR(36), validade $date, proposito VARCHAR(32))",
    "location_recovery_devices (membro_id CHAR(36), enabled INT, expires_at BIGINT, failures INT, last_error VARCHAR(128))",
] as $table) $db->exec("$create $table");
foreach (explode(';', meterSql($mysql)) as $statement) if (trim($statement) !== '') $db->exec($statement);
LocationPresence::resetAvailability();
checkMeter(LocationMeter::available($db), 'o ficheiro SQL cria as tabelas');

$at = fn(int $time) => gmdate('Y-m-d H:i:s', $time);
$position = fn(string $id, int $time, string $origin = 'background', int $active = 1) =>
    $db->runSQL('REPLACE INTO localizacao_membro VALUES (:id, 38.5, :active, :origin, :at)',
        ['id' => $id, 'active' => $active, 'origin' => $origin, 'at' => $at($time)]);
$device = fn(string $id, int $time, array $data = [], string $platform = 'ios') =>
    $db->runSQL('REPLACE INTO localizacao_dispositivo_estado VALUES (:id, :platform, :data, :at)', ['id' => $id,
        'platform' => $platform, 'at' => $at($time), 'data' => json_encode($data + ['background_permission' => true, 'precise' => true])]);
$grant = fn(string $id, int $until) => $db->runSQL("INSERT INTO token VALUES (:id, :until, 'background_location')",
    ['id' => $id, 'until' => $at($until)]);
$day = fn(string $date, string $platform) => $db->runSQL('SELECT * FROM localizacao_medidor_dia
    WHERE dia = :day AND plataforma = :platform', ['day' => $date, 'platform' => $platform])->fetch();
$stops = fn(string $id) => $db->runSQL('SELECT * FROM localizacao_medidor_paragens WHERE membro_id = :id ORDER BY parou_em',
    ['id' => $id])->fetchAll();

// ---------- Primeira medição ----------
$opened = $start - 5 * 86400;
foreach (['anda', 'para', 'abre', 'desliga', 'quieto'] as $id) {
    $device($id, $opened); $position($id, $start - 60); $grant($id, $start + 90 * 86400);
}
$db->runSQL('INSERT INTO location_recovery_devices VALUES (:id, 1, :expires, 5, NULL)', ['id' => 'para', 'expires' => $start + 90 * 86400]);
$device('velha', $opened - 10 * 86400, ['battery_optimization_exempt' => false, 'last_event' => 'stop'], 'android');
$position('velha', $start - 10 * 86400);
$device('uso', $opened, ['background_permission' => false]); $position('uso', $start - 60);   // "Ao usar a app"
$device('saiu', $opened); $position('saiu', 0);                                                // terminou sessão
$device('off', $opened); $position('off', $start - 60, 'background', 0);                       // desligada na Margot
$position('antiga', $start - 60);                                                              // app sem diagnóstico

$meter = new LocationMeter($db);
$now = $start;
checkMeter($meter->tick($now) === 6, 'só mede quem tem "Sempre", sessão iniciada e a localização ligada');
$ios = $day('2026-12-20', 'ios');
checkMeter((int) $ios['pessoas'] === 5 && (float) $ios['a_enviar_pct'] === 100.0, 'iPhone: todas a enviar');
checkMeter((int) $ios['pararam'] === 0 && $ios['recuperacao_pct'] === null, 'sem paragens não há percentagem inventada');
$android = $day('2026-12-20', 'android');
checkMeter((int) $android['paradas_7_dias'] === 1 && (float) $android['a_enviar_pct'] === 0.0
    && $android['a_enviar_ativas_pct'] === null, 'parada há mais de 7 dias fica à parte');
checkMeter((int) $android['pararam'] === 0 && (int) $stops('velha')[0]['ja_parada'] === 1, 'quem já estava parado não conta como paragem nova');
checkMeter($stops('velha')[0]['detalhe'] === 'autorização expirada ou apagada; bateria com restrições; último evento: stop',
    'motivo provável no Android');
checkMeter($meter->tick($now + 60) === null, 'reinícios seguidos não contam a dobrar');

// "anda" continua a enviar; "quieto" fica só com a presença; os outros três deixam de enviar às 12:00.
$run = function (int $minutes, array $moving = ['anda']) use (&$now, &$meter, $position, $db, $at): void {
    for ($i = 0; $i < $minutes; $i += 10) {
        $now += 600;
        foreach ($moving as $id) $position($id, $now - 30);
        $db->runSQL('REPLACE INTO localizacao_presenca VALUES (:id, :until, :at)',
            ['id' => 'quieto', 'until' => $at($now + 2700), 'at' => $at($now - 30)]);
        $meter->tick($now);
    }
};
$run(20);
checkMeter($stops('para') === [], '21 min sem posição ainda não é paragem');
$run(40);
$stop = $stops('para');
checkMeter(count($stop) === 1 && str_starts_with($stop[0]['parou_em'], $at($start - 60)) && $stop[0]['voltou_em'] === null,
    'uma só paragem, com a hora da última posição');
checkMeter($stop[0]['detalhe'] === 'pergunta silenciosa: sem resposta há várias tentativas', 'iPhone que não responde à pergunta');
checkMeter(str_contains($stops('abre')[0]['detalhe'], 'sem registo'), 'iPhone sem registo para a pergunta silenciosa');
checkMeter($stops('quieto') === [], 'parado num sítio, com a presença válida, não é paragem');
checkMeter((int) $day('2026-12-20', 'ios')['continuam_paradas'] === 3, 'três paradas');

// "para" volta sem abrir a app; "abre" volta porque abriu; "desliga" termina sessão.
$device('abre', $now + 300);
$position('desliga', 0);
$run(10, ['anda', 'para', 'abre']);
checkMeter($stops('para')[0]['como'] === 'sozinha', 'voltou sozinha');
checkMeter($stops('abre')[0]['como'] === 'abriu_app', 'voltou porque abriu a app');
checkMeter($stops('desliga')[0]['como'] === 'desligou', 'terminou sessão');
$ios = $day('2026-12-20', 'ios');
checkMeter([(int) $ios['pararam'], (int) $ios['voltaram_sozinhas'], (int) $ios['voltaram_ao_abrir'], (int) $ios['desligaram'],
    (int) $ios['continuam_paradas'], (float) $ios['recuperacao_pct']] === [3, 1, 1, 1, 0, 50.0], 'recuperação = 1 de 2');

// A posição veio da app aberta no ecrã: nunca conta como "sozinha", mesmo sem diagnóstico novo.
$run(50, ['anda', 'abre']);
$position('para', $now + 590, 'foreground');
$run(10, ['anda', 'abre']);
checkMeter($stops('para')[1]['como'] === 'abriu_app', 'na dúvida, não conta como recuperação');

// ---------- Servidor em baixo 3 horas: não inventa paragens nem recuperações ----------
$before = count($stops('anda')) + count($stops('abre'));
$now += 3 * 3600;
$meter = new LocationMeter($db);
checkMeter($meter->tick($now) === null, 'depois de uma falha espera pelos telemóveis');
$run(20, ['anda', 'para', 'abre']);
checkMeter((int) $day('2026-12-20', 'ios')['pararam'] === 4, 'durante a espera nada muda');
$run(30, ['anda', 'para', 'abre']);
checkMeter(count($stops('anda')) + count($stops('abre')) === $before, 'a falha do servidor não conta como paragem');

// ---------- Outro dia: a paragem fica no dia em que aconteceu, mesmo que volte depois ----------
$run(60, ['anda', 'abre']);
$last = $stops('para');
$stoppedDay = end($last)['dia'];
while ((new DateTimeImmutable('@' . $now))->setTimezone(new DateTimeZone('Atlantic/Azores'))->format('Y-m-d') === '2026-12-20') $run(10, ['anda', 'abre']);
$run(10, ['anda', 'abre', 'para']);
$ios = $day('2026-12-20', 'ios');
checkMeter($stoppedDay === '2026-12-20' && (int) $ios['pararam'] === 5 && (int) $ios['voltaram_sozinhas'] === 2
    && (float) $ios['recuperacao_pct'] === 50.0, 'regresso no dia seguinte atualiza o dia da paragem');
checkMeter((int) $day('2026-12-21', 'ios')['pararam'] === 0, 'o dia novo começa a zero');

// ---------- Privacidade ----------
$columns = array_keys($stops('para')[0]);
checkMeter(array_intersect($columns, ['latitude', 'longitude', 'token']) === [], 'nunca guarda coordenadas');
$now += 91 * 86400;
$meter->tick($now); $now += 2400;
foreach (['anda', 'para', 'abre'] as $id) $position($id, $now - 30);
$meter->tick($now);
checkMeter($stops('desliga') === [], 'paragens antigas apagadas ao fim de 90 dias');

if (!$mysql) {
    $site = new TestDatabase();
    $ids = ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'];
    foreach ($ids as $i => $id) {
        $site->runSQL("INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
            VALUES (:id, 'Pessoa', 'Teste', '1990-01-01', 'M', :email, 'x', 'teste')", ['id' => $id, 'email' => "$i@example.test"]);
    }
    checkMeter((new Member($site))->delete($ids[0]), 'sem tabelas: apagar a conta continua a funcionar');
    (new ReflectionMethod(PDO::class, 'exec'))->invoke($site, meterSql(false));
    $site->runSQL("INSERT INTO localizacao_medidor_estado VALUES (:id, 'ios', 1, '2026-12-20 12:00:00')", ['id' => $ids[1]]);
    $site->runSQL("INSERT INTO localizacao_medidor_paragens (id, membro_id, plataforma, dia, parou_em)
        VALUES ('x', :id, 'ios', '2026-12-20', '2026-12-20 12:00:00')", ['id' => $ids[1]]);
    checkMeter((new Member($site))->delete($ids[1]), 'apagar a conta');
    checkMeter((int) $site->query('SELECT (SELECT COUNT(*) FROM localizacao_medidor_estado)
        + (SELECT COUNT(*) FROM localizacao_medidor_paragens)')->fetchColumn() === 0, 'apagar a conta apaga as medições');
}

echo "PASS: {$checks} verificações do medidor da localização (" . ($mysql ? 'MySQL/MariaDB' : 'SQLite') . ").\n";
