<?php
declare(strict_types=1);
// Device diagnostics: whitelist, sanitising and storage (SQLite in memory). No real DB.
require_once dirname(__DIR__).'/vendor/autoload.php';

use App\CMS\LocationDeviceStatus;

$checks = 0;
function verifyDevice(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: '.$label);
    $checks++;
}

verifyDevice(LocationDeviceStatus::sanitize(null) === null, 'missing device ignored');
verifyDevice(LocationDeviceStatus::sanitize(['platform' => 'windows']) === null, 'unknown platform ignored');
$clean = LocationDeviceStatus::sanitize([
    'platform' => 'android', 'app_build' => 8, 'permission' => 'precise<script>',
    'background_permission' => false, 'battery_optimization_exempt' => 'yes',
    'latitude' => 38.7, 'token' => str_repeat('a', 64), 'model' => str_repeat('x', 200),
    'last_event' => 'stop_location_off', 'last_event_at' => 1800000000000,
]);
verifyDevice($clean['platform'] === 'android' && $clean['app_build'] === '8', 'whitelisted fields kept');
verifyDevice($clean['permission'] === 'precisescript', 'markup stripped');
verifyDevice(!isset($clean['latitude']) && !isset($clean['token']), 'coordinates and tokens never stored');
verifyDevice(!isset($clean['battery_optimization_exempt']), 'wrong types dropped');
verifyDevice(mb_strlen($clean['model']) === 80, 'long strings truncated');

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$status = new LocationDeviceStatus($db);
$previousLog = ini_set('error_log', '/dev/null');
verifyDevice($status->record('m1', ['platform' => 'ios']) === false, 'missing table never throws');
ini_set('error_log', (string) $previousLog);
$db->exec('CREATE TABLE localizacao_dispositivo_estado (membro_id TEXT NOT NULL, plataforma TEXT NOT NULL,
    dados TEXT NOT NULL, atualizado_em TEXT NOT NULL, PRIMARY KEY (membro_id, plataforma))');
verifyDevice($status->record('m1', ['platform' => 'ios', 'permission' => 'when_in_use']), 'stored');
verifyDevice($status->record('m1', ['platform' => 'ios', 'permission' => 'always']), 'replaced');
verifyDevice($status->record('m1', ['platform' => 'android', 'permission' => 'precise']), 'second platform');
$rows = $db->query('SELECT plataforma, dados FROM localizacao_dispositivo_estado ORDER BY plataforma')->fetchAll(PDO::FETCH_KEY_PAIR);
verifyDevice(count($rows) === 2 && json_decode($rows['ios'], true)['permission'] === 'always', 'one row per member and platform');

echo "PASS: {$checks} verificações do diagnóstico de dispositivos (SQLite).\n";
