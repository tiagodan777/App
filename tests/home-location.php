<?php
declare(strict_types=1);

// "Casa" (HomeLocation): guardar, entrar/sair com histerese, esconder sem tocar na escolha manual,
// sugerir a casa pelas noites, notificações silenciosas e privacidade. SQLite em memória, sem rede.

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\HomeLocation;
use App\CMS\ProximityRollout;
use App\CMS\PushNotification;

$checks = 0;
function checkHome(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: ' . $label);
    $checks++;
}

$db = new TestDatabase();
$raw = new ReflectionMethod(PDO::class, 'exec');
$me = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
$other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
$outsider = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
foreach ([$me, $other, $outsider] as $i => $id) {
    $db->runSQL('INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
        VALUES (:id, :first, :last, :birth, :gender, :email, :password, :seo)', [
        'id' => $id, 'first' => 'Pessoa ' . $i, 'last' => 'Teste', 'birth' => '1990-01-01', 'gender' => 'M',
        'email' => $i . '@example.test', 'password' => 'x', 'seo' => 'teste'
    ]);
}
ProximityRollout::configure(['home' => 'testers', 'testers' => [$me, $other]]);

// ---------- Sem tabelas: tudo como antes ----------
HomeLocation::resetAvailability();
$home = new HomeLocation($db, new PushNotification($db));
checkHome(!HomeLocation::available($db), 'sem tabelas: desligado em segurança');
checkHome($home->status($me)['enabled'] === false, 'sem tabelas: estado desligado');
checkHome(HomeLocation::hiddenAmong($db, [$me]) === [], 'sem tabelas: ninguém escondido');
checkHome($home->observe($me, 38.7, -9.1, 10.0) === null, 'sem tabelas: observar não faz nada');

$raw->invoke($db, str_replace(['ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
    'CHARACTER SET ascii COLLATE ascii_bin', 'TINYINT(1)', 'SMALLINT UNSIGNED', 'TINYINT UNSIGNED'],
    ['', '', 'INTEGER', 'INTEGER', 'INTEGER'],
    preg_replace('/,\s*KEY [^\n]+/', '', file_get_contents(APP_ROOT . '/database/home.sql'))));
HomeLocation::resetAvailability();
checkHome(HomeLocation::available($db), 'migração aplicada: ligado');

$tz = new DateTimeZone('Europe/Lisbon');
$at = fn(string $local) => (new DateTimeImmutable($local, $tz))->getTimestamp();
$position = function (string $member, float $lat, float $lon, float $accuracy, int $now, int $visible = 1) use ($db) {
    $db->runSQL('DELETE FROM localizacao_membro WHERE membro_id = :m', ['m' => $member]);
    $db->runSQL('INSERT INTO localizacao_membro (membro_id, latitude, longitude, precisao_m, localizacao_ativa, visivel,
        estado_versao, atualizada_em) VALUES (:m, :lat, :lon, :acc, 1, :visible, 3, :at)',
        ['m' => $member, 'lat' => $lat, 'lon' => $lon, 'acc' => $accuracy, 'visible' => $visible,
            'at' => gmdate('Y-m-d H:i:s', $now)]);
};
$device = function (string $member, string $platform, string $installation) use ($db): int {
    $db->runSQL("INSERT INTO push_dispositivos (membro_id, plataforma, token, token_hash, instalacao_id, sessao_hash)
        VALUES (:m, :p, :t, :h, :i, :s)", ['m' => $member, 'p' => $platform, 't' => 'token-' . $installation,
        'h' => hash('sha256', $installation), 'i' => $installation, 's' => str_repeat('a', 64)]);
    return (int) $db->lastInsertId();
};
$queued = fn(string $type) => (int) $db->runSQL("SELECT COUNT(*) FROM push_fila WHERE tipo = :t", ['t' => $type])->fetchColumn();
$visivel = fn(string $member) => (int) $db->runSQL('SELECT visivel FROM localizacao_membro WHERE membro_id = :m',
    ['m' => $member])->fetchColumn();

$iosDevice = $device($me, 'ios', '11111111-1111-4111-8111-111111111111');
$androidDevice = $device($me, 'android', '22222222-2222-4222-8222-222222222222');

// ---------- Rollout ----------
checkHome($home->status($outsider)['enabled'] === false, 'fora do rollout: desligado');
$position($outsider, 38.7, -9.1, 10, time());
checkHome($home->saveCurrent($outsider) === false, 'fora do rollout: não guarda');

// ---------- Guardar a casa onde estou ----------
$homeLat = 38.7200; $homeLon = -9.1400;
$now = $at('2026-12-10 20:00');
$position($me, $homeLat, $homeLon, 12, $now - 300);
checkHome($home->saveCurrent($me, $now), 'guarda a casa na posição recente');
$status = $home->status($me, $now);
checkHome($status['set'] && $status['radius_m'] === 100, 'raio por omissão: 100 m');
checkHome($status['at_home'] && $status['hidden'], 'logo em casa e escondido');
checkHome(!array_key_exists('latitude', $status) && !str_contains(json_encode($status), '38.72'),
    'o estado nunca leva coordenadas');
checkHome($queued('home') === 0, 'guardar não manda aviso');
checkHome($visivel($me) === 1, 'a escolha manual (visivel) fica intacta');
checkHome(HomeLocation::hiddenAmong($db, [$me, $other]) === [$me => true], 'escondido só quem está em casa');

$position($me, $homeLat, $homeLon, 12, $now - 3 * 3600);
checkHome(!$home->saveCurrent($me, $now), 'sem posição recente: não guarda');

// ---------- Sair e entrar (histerese, precisão) ----------
$east = fn(float $metres) => $homeLon + $metres / (111320 * cos(deg2rad($homeLat)));
checkHome($home->observe($me, $homeLat, $east(150), 10, $now)['at_home'], '150 m: ainda dentro da margem de saída');
checkHome($home->observe($me, $homeLat, $east(260), 300, $now)['at_home'], 'longe mas impreciso: não sai');
checkHome(!$home->observe($me, $homeLat, $east(260), 10, $now)['at_home'], '260 m com boa precisão: sai');
checkHome(HomeLocation::hiddenAmong($db, [$me]) === [], 'fora de casa: visível como escolheu');
checkHome(!$home->observe($me, $homeLat, $east(160), 10, $now)['at_home'], 'a voltar, 160 m: ainda fora');
checkHome($home->observe($me, $homeLat, $east(160), 80, $now + 60)['entered'], 'perto com imprecisão: na dúvida esconde');
checkHome($queued('home') === 2, 'ao entrar: aviso silencioso para cada dispositivo');
$data = json_decode((string) $db->runSQL("SELECT dados_json FROM push_fila WHERE tipo = 'home' LIMIT 1")->fetchColumn(), true);
checkHome($data['type'] === 'home' && !isset($data['latitude']), 'aviso sem coordenadas');
$titles = $db->runSQL("SELECT titulo, corpo FROM push_fila WHERE tipo = 'home' LIMIT 1")->fetch(PDO::FETCH_ASSOC);
checkHome($titles['titulo'] === 'Em casa' && $titles['corpo'] === 'Estás invisível.', 'texto do aviso');
$home->observe($me, $homeLat, $east(400), 10, $now + 120);
$home->observe($me, $homeLat, $homeLon, 10, $now + 180);
checkHome($queued('home') === 2, 'no máximo um aviso a cada 8 h');
$home->observe($me, $homeLat, $east(400), 10, $now + 9 * 3600);
$home->observe($me, $homeLat, $homeLon, 10, $now + 9 * 3600 + 60);
checkHome($queued('home') === 4, 'passadas 8 h, novo aviso');

// ---------- Visível até sair ----------
checkHome($home->setVisibleUntilLeaving($me, true, $now), 'ficar visível em casa');
checkHome(HomeLocation::hiddenAmong($db, [$me]) === [] && $home->status($me)['visible_until_leaving'], 'exceção ativa');
checkHome($visivel($me) === 1, 'exceção não mexe na escolha manual');
$home->observe($me, $homeLat, $east(400), 10, $now + 10 * 3600);
$home->observe($me, $homeLat, $homeLon, 10, $now + 10 * 3600 + 60);
checkHome(HomeLocation::hiddenAmong($db, [$me]) === [$me => true], 'ao voltar a casa, a exceção acabou');
checkHome(!$home->setVisibleUntilLeaving($me, true, $now) || $home->status($me)['at_home'], 'exceção só em casa');
$home->setVisibleUntilLeaving($me, false, $now);

// ---------- Escolha manual invisível: sem aviso ----------
$before = $queued('home');
$position($me, $homeLat, $east(400), 10, $now + 30 * 3600, 0);
$home->observe($me, $homeLat, $east(400), 10, $now + 30 * 3600);
$home->observe($me, $homeLat, $homeLon, 10, $now + 30 * 3600 + 60);
checkHome($queued('home') === $before, 'já invisível à mão: nada muda, sem aviso');
checkHome($visivel($me) === 0, 'e a escolha manual continua invisível');
$position($me, $homeLat, $homeLon, 10, $now, 1);

// ---------- Definições ----------
checkHome($home->setRadius($me, 400, $now) && $home->status($me)['radius_m'] === 400, 'muda o raio');
$threw = false;
try { $home->setRadius($me, 50, $now); } catch (InvalidArgumentException) { $threw = true; }
checkHome($threw, 'raio fora das opções recusado');
checkHome($home->setInvisibleAtHome($me, false, $now) && HomeLocation::hiddenAmong($db, [$me]) === [],
    'desligar "invisível em casa"');
$home->setInvisibleAtHome($me, true, $now);
$home->delete($me);
checkHome(!$home->status($me)['set'] && HomeLocation::hiddenAmong($db, [$me]) === [], 'apagar a casa');

// ---------- Android: só com canal silencioso confirmado ----------
$job = fn(int $deviceId, string $type, array $data = []) => ['tipo' => $type, 'membro_id' => $me,
    'dispositivo_id' => $deviceId, 'criado_em' => gmdate('Y-m-d H:i:s'), 'dados' => ['type' => $type] + $data];
$push = new PushNotification($db);
$deliver = function (array $queuedJob) use ($push): bool { return $push->isDeliverable($queuedJob); };
$testJob = $job($androidDevice, 'home', ['test' => '1']);
checkHome(!$push->isDeliverable($testJob), 'Android sem canal margot_home: não envia (tocaria)');
$home->confirmSilentChannel('android', '22222222-2222-4222-8222-222222222222', true);
$testJob = $job($androidDevice, 'home', ['test' => '1']);
checkHome($push->isDeliverable($testJob), 'Android com canal confirmado: envia');
$testJob = $job($iosDevice, 'home', ['test' => '1']);
checkHome($push->isDeliverable($testJob), 'iOS: envia sempre em silêncio');
$realJob = $job($iosDevice, 'home');
checkHome(!$push->isDeliverable($realJob), 'aviso real cancelado se já não está escondido em casa');
$home->confirmSilentChannel('android', '22222222-2222-4222-8222-222222222222', false);
$testJob = $job($androidDevice, 'home', ['test' => '1']);
checkHome(!$push->isDeliverable($testJob), 'canal retirado: deixa de enviar');
$home->confirmSilentChannel('android', '22222222-2222-4222-8222-222222222222', true);

// ---------- Sugerir a casa pelas noites ----------
$db->runSQL('DELETE FROM push_fila');
$db->runSQL("INSERT INTO preferencias_lembretes (membro_id, fuso_horario) VALUES (:m, 'Europe/Lisbon')", ['m' => $me]);
$night = fn(int $day) => $at(sprintf('2026-12-%02d 03:10', $day));
// Quem apagou a casa de propósito não volta a ser perguntado automaticamente.
$position($me, $homeLat, $homeLon, 15, $at('2026-12-01 03:00') - 600);
checkHome($home->scanNights($at('2026-12-01 03:00')) === 0, 'apagou a casa: não volta a sugerir sozinha');
$db->runSQL('DELETE FROM casa_pergunta');
foreach ([1, 2, 3] as $day) {
    $position($me, $homeLat + 0.0002 * $day, $homeLon, 15, $night($day) - 600);
    checkHome($home->scanNights($night($day)) === 1, 'noite ' . $day . ' registada');
}
checkHome($home->scanNights($night(3) + 600) === 0, 'uma observação por noite');
$position($me, 38.80, -9.30, 15, $at('2026-12-03 23:00'));
checkHome($home->scanNights($at('2026-12-03 23:10')) === 0, 'fora da janela 02h-05h: nada');
checkHome($home->candidate($me, $night(4)) === null, '3 noites: ainda não sugere');
$position($me, 38.80, -9.30, 15, $night(4) - 600);
$home->scanNights($night(4));
checkHome($home->candidate($me, $night(4)) === null, 'noite noutro sítio não conta');
$position($me, $homeLat, $homeLon, 15, $night(5) - 600);
$home->scanNights($night(5));
$candidate = $home->candidate($me, $night(5));
checkHome($candidate !== null && $candidate['nights'] === 4, '4 noites no mesmo sítio: candidata');
checkHome(HomeLocation::distanceMetres($candidate['latitude'], $candidate['longitude'], $homeLat, $homeLon) < 50,
    'candidata no centro das noites');
$other1 = (int) $db->runSQL('SELECT COUNT(*) FROM casa_noites WHERE membro_id = :m', ['m' => $other])->fetchColumn();
checkHome($other1 === 0, 'sem posição: sem noites');

$home->observe($me, $homeLat, $homeLon, 10, $at('2026-12-05 23:30'));
checkHome($queued('home_ask') === 0, 'de noite nunca pergunta');
$home->observe($me, 38.80, -9.30, 10, $at('2026-12-05 19:00'));
checkHome($queued('home_ask') === 0, 'longe da candidata não pergunta');
$home->observe($me, $homeLat, $homeLon, 10, $at('2026-12-05 19:00'));
checkHome($queued('home_ask') === 2, 'em casa, de dia: pergunta silenciosa');
$ask = $db->runSQL("SELECT titulo, corpo, url FROM push_fila WHERE tipo = 'home_ask' LIMIT 1")->fetch(PDO::FETCH_ASSOC);
checkHome($ask['titulo'] === 'Queres ficar invisível em casa?'
    && $ask['corpo'] === 'Podes escolher um sítio onde ninguém te vê na Margot.' && $ask['url'] === '/?casa=sugestao',
    'texto e destino da pergunta');
checkHome($home->status($me)['ask'] === true, 'pop-up pendente na app');
$home->observe($me, $homeLat, $homeLon, 10, $at('2026-12-05 20:00'));
checkHome($queued('home_ask') === 2, 'não repete enquanto espera resposta');
checkHome($deliver($job($iosDevice, 'home_ask')), 'pergunta pendente: entrega');

checkHome($home->answerQuestion($me, 'later', $at('2026-12-05 20:00')), 'agora não');
$home->observe($me, $homeLat, $homeLon, 10, $at('2026-12-10 12:00'));
checkHome($queued('home_ask') === 2, 'agora não: espera 14 dias');
checkHome(!$deliver($job($iosDevice, 'home_ask')), 'pergunta respondida: cancela');
// Mais noites para a candidata continuar válida 14 dias depois.
foreach ([16, 17, 18, 19] as $day) {
    $position($me, $homeLat, $homeLon, 15, $night($day) - 600);
    $home->scanNights($night($day));
}
$home->observe($me, $homeLat, $homeLon, 10, $at('2026-12-20 12:00'));
checkHome($queued('home_ask') === 4, 'passados 14 dias: pergunta outra vez');
$home->answerQuestion($me, 'later', $at('2026-12-20 12:00'));
$home->observe($me, $homeLat, $homeLon, 10, $at('2027-01-10 12:00'));
checkHome($queued('home_ask') === 4, 'no máximo 2 perguntas');

$db->runSQL("UPDATE casa_pergunta SET estado = 'asked' WHERE membro_id = :m", ['m' => $me]);
checkHome($home->answerQuestion($me, 'never'), 'não perguntar mais');
checkHome((int) $db->runSQL('SELECT COUNT(*) FROM casa_noites WHERE membro_id = :m', ['m' => $me])->fetchColumn() === 0,
    'não perguntar mais: apaga as noites');
$position($me, $homeLat, $homeLon, 15, $at('2027-01-11 03:00') - 600);
checkHome($home->scanNights($at('2027-01-11 03:00')) === 0, 'recusou: deixa de guardar noites');

// Guardar a sugestão usa a média das noites, não a posição do momento.
$db->runSQL("UPDATE casa_pergunta SET estado = 'asked', latitude = :lat, longitude = :lon WHERE membro_id = :m",
    ['lat' => 38.7300, 'lon' => -9.1500, 'm' => $me]);
$position($me, 38.7301, -9.1500, 10, time());
checkHome($home->saveSuggestion($me), 'guarda a sugestão');
checkHome($home->status($me)['set'] && $home->status($me)['ask'] === false, 'sugestão guardada');
checkHome((string) $db->runSQL("SELECT estado FROM casa_pergunta WHERE membro_id = :m", ['m' => $me])->fetchColumn() === 'done',
    'pergunta encerrada');

// ---------- Privacidade: quem está escondido em casa não conta para ninguém ----------
$nearby = new App\CMS\NearbyPresenceNotification($db, $push);
$count = new ReflectionMethod($nearby, 'nearbyCount');
$position($other, 38.7500, -9.2000, 10, time());
checkHome($count->invoke($nearby, $outsider, 38.7501, -9.2000) === 1, 'vizinho visível conta');
$position($other, 38.7500, -9.2000, 10, time() - 60);
$home->saveCurrent($other);
$position($other, 38.7500, -9.2000, 10, time());
checkHome(HomeLocation::hiddenAmong($db, [$other]) === [$other => true], 'vizinho em casa');
checkHome($count->invoke($nearby, $outsider, 38.7501, -9.2000) === 0, 'em casa: não conta para a proximidade');
$home->setVisibleUntilLeaving($other, true);
checkHome($count->invoke($nearby, $outsider, 38.7501, -9.2000) === 1, 'visível até sair: volta a contar');

// ---------- Retenção e apagar a conta ----------
$db->runSQL("INSERT INTO casa_noites (membro_id, noite, latitude, longitude) VALUES (:m, '2026-01-01', 1, 1)", ['m' => $other]);
$home->scanNights($at('2026-12-10 12:00'));
checkHome((int) $db->runSQL('SELECT COUNT(*) FROM casa_noites WHERE membro_id = :m', ['m' => $other])->fetchColumn() === 0,
    'noites com mais de 21 dias apagadas');
$db->runSQL("INSERT INTO casa_noites (membro_id, noite, latitude, longitude) VALUES (:m, '2026-12-09', 1, 1)", ['m' => $me]);
checkHome((new App\CMS\Member($db))->delete($me) !== false, 'apaga a conta');
foreach (['casa_membro', 'casa_pergunta', 'casa_noites'] as $table) {
    checkHome((int) $db->runSQL("SELECT COUNT(*) FROM {$table} WHERE membro_id = :m", ['m' => $me])->fetchColumn() === 0,
        'apagar conta limpa ' . $table);
}

// ---------- Desligado por configuração ----------
ProximityRollout::configure(['home' => 'off', 'testers' => [$me, $other]]);
checkHome($home->status($other)['enabled'] === false && HomeLocation::hiddenAmong($db, [$other]) === [], 'home=off: desligado');
ProximityRollout::configure(null);

echo "Casa: {$checks} verificações OK\n";
