<?php
declare(strict_types=1);
// Presença "parado" (LocationPresence): regras do servidor com SQLite em memória e uma simulação
// determinística do sistema inteiro (telemóvel + servidor + canvas). Sem telemóveis nem rede.
require_once dirname(__DIR__) . '/vendor/autoload.php';

use App\CMS\LocationPresence;
use App\CMS\ProximityRollout;
use App\CMS\TemporalProximity;

$checks = 0;
function checkPresence(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: ' . $label);
    $checks++;
}

// ---------- 1. Regras do servidor (SQLite) ----------
$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
LocationPresence::resetAvailability();
checkPresence(!LocationPresence::available($db), 'sem tabela: desligado em segurança');
LocationPresence::resetAvailability();
$db->exec('CREATE TABLE localizacao_membro (membro_id TEXT PRIMARY KEY, latitude REAL, longitude REAL, localizacao_ativa INTEGER)');
$db->exec('CREATE TABLE localizacao_presenca (membro_id TEXT PRIMARY KEY, modo TEXT, latitude REAL, longitude REAL,
    raio_m INTEGER, valida_ate TEXT, atualizada_em TEXT)');
checkPresence(LocationPresence::available($db), 'com tabela: ligado');
ProximityRollout::configure(['v2' => 'all', 'presence' => 'testers', 'testers' => ['tester'], 'presence_max_ttl' => 7200]);

checkPresence(LocationPresence::sanitize(['mode' => 'stationary', 'radius_m' => 9999, 'ttl_s' => 999999])
    === ['mode' => 'stationary', 'radius_m' => 300, 'ttl_s' => 7200], 'raio e validade limitados pelo servidor');
checkPresence(LocationPresence::sanitize(['mode' => 'stationary', 'ttl_s' => 'x']) === null, 'validade inválida rejeitada');
checkPresence(LocationPresence::sanitize(['mode' => 'teleport']) === null, 'modo desconhecido rejeitado');
checkPresence(LocationPresence::sanitize(null) === null, 'builds antigas: sem presence, nada muda');
$low = fn(int $battery, bool $charging = false) => LocationPresence::sanitize(['mode' => 'stationary', 'radius_m' => 150,
    'ttl_s' => 7200, 'battery' => $battery, 'charging' => $charging])['ttl_s'];
checkPresence($low(80) === 7200 && $low(-1) === 7200, 'bateria boa ou desconhecida: validade longa');
checkPresence($low(12) === 1200, 'bateria ≤15%: no máximo 20 min');
checkPresence($low(6) === 600, 'bateria ≤8%: no máximo 10 min');
checkPresence($low(3) === 600, 'bateria 3%: ainda 10 min');
checkPresence($low(2) === 0 && $low(1) === 0, 'bateria ≤2%: sem validade longa');
checkPresence($low(2, true) === 7200, 'a carregar: validade longa');

$presence = new LocationPresence($db);
$now = 1_800_000_000.0;
$db->exec("INSERT INTO localizacao_membro VALUES ('tester', 38.0, -27.0, 1), ('other', 38.0, -27.0, 1)");
$stationary = ['mode' => 'stationary', 'radius_m' => 150, 'ttl_s' => 7200];
checkPresence($presence->afterSample('tester', 38.0, -27.0, $stationary, $now) === 'stationary', 'tester: presença guardada');
$row = $db->query("SELECT * FROM localizacao_presenca WHERE membro_id = 'tester'")->fetch(PDO::FETCH_ASSOC);
checkPresence($row['valida_ate'] === gmdate('Y-m-d H:i:s', (int) $now + 7200) . '.000', 'validade = agora + ttl');
checkPresence($presence->afterSample('other', 38.0, -27.0, $stationary, $now) === 'moving', 'fora do rollout: não guarda');
checkPresence(!$db->query("SELECT 1 FROM localizacao_presenca WHERE membro_id = 'other'")->fetchColumn(), 'fora do rollout: nada na tabela');
checkPresence($presence->renew('tester', $stationary, $now + 600), 'renovação no mesmo sítio');
$db->exec("UPDATE localizacao_membro SET longitude = -26.997 WHERE membro_id = 'tester'"); // ~260 m
checkPresence(!$presence->renew('tester', $stationary, $now + 1200), 'não renova um sítio de onde já saiu');
checkPresence(!$db->query("SELECT 1 FROM localizacao_presenca WHERE membro_id = 'tester'")->fetchColumn(), 'presença apagada ao sair');
$presence->afterSample('tester', 38.0, -26.997, $stationary, $now);
checkPresence($presence->renew('tester', ['mode' => 'moving'], $now + 60), 'geofence: "moving" sem posição limpa a presença');
checkPresence(!$db->query("SELECT 1 FROM localizacao_presenca WHERE membro_id = 'tester'")->fetchColumn(), 'presença limpa');
$db->exec("UPDATE localizacao_membro SET longitude = -27.0 WHERE membro_id = 'tester'");
$presence->afterSample('tester', 38.0, -27.0, $stationary, $now);
checkPresence($presence->renew('tester', $stationary + ['battery' => 2], $now + 600), 'renovação com 2%: aceite sem pedir GPS');
checkPresence(!$db->query("SELECT 1 FROM localizacao_presenca WHERE membro_id = 'tester'")->fetchColumn(), '2%: presença longa apagada');
checkPresence($presence->afterSample('tester', 38.0, -27.0, $stationary + ['battery' => 2], $now) === 'moving', 'parado com 2%: não guarda presença');
$presence->afterSample('tester', 38.0, -27.0, $stationary, $now);
checkPresence($presence->confirmProbe('tester', 38.0003, -27.0, $now + 1300) === true, 'resposta silenciosa no mesmo sítio renova');
$row = $db->query("SELECT valida_ate FROM localizacao_presenca WHERE membro_id = 'tester'")->fetchColumn();
checkPresence($row === gmdate('Y-m-d H:i:s', (int) $now + 1300 + 7200) . '.000', 'renovada pela validade máxima');
checkPresence($presence->confirmProbe('tester', 38.0, -26.996, $now + 2600) === false, 'resposta silenciosa longe apaga');
checkPresence($presence->confirmProbe('tester', 38.0, -27.0, $now + 2700) === null, 'sem presença: nada a confirmar');
// App encerrada antes de confirmar "parado": a resposta perto da posição anterior cria a presença.
$prev = ['latitude' => 38.0, 'longitude' => -27.0, 'accuracy' => 10];
checkPresence($presence->confirmProbe('tester', 38.0003, -27.0, $now + 2800, $prev, 15.0) === true, 'resposta no mesmo sítio sem presença: fica parado');
$row = $db->query("SELECT latitude, raio_m, valida_ate FROM localizacao_presenca WHERE membro_id = 'tester'")->fetch(PDO::FETCH_ASSOC);
checkPresence((float) $row['latitude'] === 38.0003 && (int) $row['raio_m'] === 150
    && $row['valida_ate'] === gmdate('Y-m-d H:i:s', (int) $now + 2800 + 7200) . '.000', 'presença criada na posição da resposta, validade máxima');
$presence->clear('tester');
checkPresence($presence->confirmProbe('tester', 38.0, -26.998, $now + 2900, $prev, 15.0) === null, 'resposta longe da anterior (~175 m): continua em movimento');
checkPresence($presence->confirmProbe('tester', 38.0003, -27.0, $now + 2900, $prev, 500.0) === null, 'resposta imprecisa (500 m): não cria presença');
checkPresence($presence->confirmProbe('other', 38.0003, -27.0, $now + 2900, $prev, 15.0) === null, 'fora do rollout: não cria presença');
checkPresence(!$db->query("SELECT 1 FROM localizacao_presenca WHERE membro_id = 'other'")->fetchColumn(), 'fora do rollout: nada na tabela');
$presence->clear('tester');
// Orçamento: BUSY_PROBES+ perguntas em 24 h => de 10 em 10 min.
$db->exec('CREATE TABLE probe_budget (a TEXT)');
$db->exec("INSERT INTO probe_budget VALUES ('" . json_encode(range(1796000000, 1796000000 + (LocationPresence::BUSY_PROBES - 1) * 300, 300)) . "'), ('"
    . json_encode(range(1796000000, 1796000000 + (LocationPresence::BUSY_PROBES - 2) * 300, 300)) . "'), ('[]')");
$busy = $db->query('SELECT ' . LocationPresence::busySql('a') . ' FROM probe_budget')->fetchAll(PDO::FETCH_COLUMN);
checkPresence(array_map('intval', $busy) === [1, 0, 0], 'orçamento: BUSY_PROBES perguntas = ocupado, menos = normal');
checkPresence(str_contains(LocationPresence::recentlyConfirmedSql($db, 'm', 'a'), (string) LocationPresence::BUSY_PROBE_AFTER_SECONDS)
    && str_contains(LocationPresence::recentlyConfirmedSql($db, 'm'), 'INTERVAL ' . LocationPresence::PROBE_AFTER_SECONDS . ' SECOND'),
    'parado: 5 min normalmente, 10 min com orçamento ocupado');
// Um dia inteiro parado em casa: 5 min até 120 perguntas, depois 10 min. Nunca esgota as 180.
$hist = []; $out = 0;
for ($t = 0, $last = -1e9; $t < 3 * 86400; $t += 30) {
    $hist = array_values(array_filter($hist, fn($h) => $t - $h < 86400));
    $every = count($hist) >= LocationPresence::BUSY_PROBES ? LocationPresence::BUSY_PROBE_AFTER_SECONDS : LocationPresence::PROBE_AFTER_SECONDS;
    if ($t - $last >= $every) { if (count($hist) >= App\CMS\LocationRecovery::MAX_DAILY) $out++; else { $hist[] = $t; $last = $t; } }
}
checkPresence($out === 0 && count($hist) < App\CMS\LocationRecovery::MAX_DAILY, 'parado 3 dias: nunca fica sem perguntas (' . count($hist) . '/24 h)');

$base = ['latitude' => 38.0, 'longitude' => -27.0, 'p_lat' => 38.0, 'p_lon' => -27.0, 'p_radius' => 150, 'p_valid' => $now + 3600];
$v = LocationPresence::effectiveValidity($base, $now - 1800, 600, $now);
checkPresence($v['stationary'] && $v['valid_until'] === $now + 3600, 'parado: válido além dos 10 min');
$v = LocationPresence::effectiveValidity(['p_valid' => $now - 1] + $base, $now - 1800, 600, $now);
checkPresence(!$v['stationary'] && $v['valid_until'] === $now - 1200.0, 'presença expirada: regra normal');
$v = LocationPresence::effectiveValidity(['longitude' => -26.997] + $base, $now - 1800, 600, $now);
checkPresence(!$v['stationary'], 'última posição fora do raio: regra normal');
putenv('MARGOT_PRESENCE=off');
checkPresence(!LocationPresence::effectiveValidity($base, $now - 1800, 600, $now)['stationary'], 'MARGOT_PRESENCE=off desliga');
putenv('MARGOT_PRESENCE');

$timeline = new TemporalProximity();
$fix = fn(float $x, float $t, float $acc = 10) => ['latitude' => 38.0, 'longitude' => -27 + $x / 87_620,
    'accuracy' => $acc, 'updated_at' => $now + $t, 'revision' => 1];
$timeline->observe('a', $fix(0, 0));
$timeline->observe('a', $fix(300, 20)); // 15 m/s: marcado em movimento
checkPresence($timeline->distance('a', 'b', $fix(300, 20), $fix(330, 600), $now + 600, true) === null,
    'em movimento e velho: escondido (regra atual)');
checkPresence($timeline->distance('a', 'b', $fix(300, 20) + ['stationary' => true], $fix(330, 600), $now + 600, true) !== null,
    'presença "parado" confirmada: não é tratado como em movimento');

// ---------- 2. Simulação do sistema inteiro ----------
final class PresenceSimHarness {
    use App\CMS\Realtime\Discovery;
    private const LOCALIZACAO_MAXIMA_IDADE_SEGUNDOS = 600;
    public function near(array $a, array $b, int $now): bool { $d = null; return $this->confirmarProximidade('a', 'b', $a, $b, $now, $d); }
    public function observe(string $id, array $fix): void { $this->locationTimeline()->observe($id, $fix); }
}

/** Port of PresenceDetector (Swift/Java) for the simulation. */
final class SimDetector {
    public bool $stationary = false; public ?array $anchor = null; private array $samples = [];
    public function reset(): void { $this->stationary = false; $this->anchor = null; $this->samples = []; }
    public function observe(array $f): ?string {
        if ($f['accuracy'] <= 0 || $f['accuracy'] > 100) return null;
        $walking = $f['accuracy'] <= 25 && $f['speed'] >= 2;
        if ($this->stationary) {
            $exit = max(60, min(150, $this->anchor['accuracy'] + $f['accuracy'] + 30));
            if ($walking || TemporalProximity::metres($this->anchor, $f) > $exit) { $this->reset(); $this->samples = [$f]; return 'moving'; }
            return null;
        }
        if ($walking || ($f['accuracy'] <= 25 && $f['speed'] >= 1)) { $this->samples = [$f]; return null; }
        $this->samples[] = $f;
        $this->samples = array_values(array_filter($this->samples, fn($s) => $f['t'] - $s['t'] <= 180));
        while (count($this->samples) > 1) {
            $best = $this->best();
            $ok = true;
            foreach ($this->samples as $s) if (TemporalProximity::metres($best, $s) > max(30, min(80, $best['accuracy'] + $s['accuracy']))) $ok = false;
            if ($ok) break;
            array_shift($this->samples);
        }
        if (count($this->samples) < 3 || $f['t'] - $this->samples[0]['t'] < 120) return null;
        $this->stationary = true; $this->anchor = $this->best(); $this->samples = [];
        return 'stationary';
    }
    private function best(): array { $b = $this->samples[0]; foreach ($this->samples as $s) if ($s['accuracy'] < $b['accuracy']) $b = $s; return $b; }
}

/**
 * $truth(t) => metres east of the observer. Events: kill (process dead, wake services remain),
 * battery (phone off), presence (new build or legacy). Geofence exit is delivered $exitDelay s
 * after the member is really > 150 m from the anchor. Old builds: GPS fix every 180 s while alive.
 */
function simulatePresence(callable $truth, int $duration, array $o = []): array {
    $newBuild = $o['new'] ?? true; $kill = $o['kill'] ?? PHP_INT_MAX; $battery = $o['battery'] ?? PHP_INT_MAX;
    $exitDelay = $o['exit_delay'] ?? 120; $indoorAcc = $o['indoor_accuracy'] ?? 35; $ttl = $o['ttl'] ?? 7200;
    $batteryReport = $o['battery_report'] ?? true;
    // iPhone: the server sends a silent location push 5 min after the last confirmation, then
    // retries every 3 min; the extension answers even with the app closed. Android: no probes.
    $probes = $o['probes'] ?? true; $networkOff = $o['network_off'] ?? PHP_INT_MAX;
    $lastConfirm = 0; $lastProbe = -999;
    // Battery drains linearly from battery_start% to 0% at the moment the phone switches off.
    $start = $o['battery_start'] ?? 20;
    $level = fn(int $t) => $battery === PHP_INT_MAX || !$batteryReport ? -1 : (int) round($start * (1 - $t / $battery));
    $serverTtl = fn(int $t) => LocationPresence::sanitize(['mode' => 'stationary', 'radius_m' => 150, 'ttl_s' => $ttl,
        'battery' => $level($t), 'charging' => false])['ttl_s'];
    $h = new PresenceSimHarness();
    $det = new SimDetector();
    $row = null; $presenceRow = null; $alive = true; $lastUpload = -999; $lastRenew = 0; $outsideSince = null;
    $near = 0; $nearVisible = 0; $ghost = 0; $farSince = null;
    $sample = fn(float $x, int $t, float $acc, float $speed) => ['latitude' => 38.0, 'longitude' => -27 + $x / 87_620,
        'accuracy' => $acc, 'updated_at' => 1_800_000_000 + $t, 't' => $t, 'speed' => $speed, 'revision' => 1];
    for ($t = 0; $t <= $duration; $t++) {
        $x = $truth($t); $prev = $truth(max(0, $t - 1)); $speed = abs($x - $prev);
        if ($t >= $battery) { $alive = false; }
        elseif ($t === $kill) { $alive = false; }
        $online = $t < $networkOff;
        // Real server: stationary presences are probed PROBE_AFTER_SECONDS after the last
        // confirmation; anyone else whose app is asleep, once the position is >180 s old.
        $dueProbe = $presenceRow !== null ? $t - $lastConfirm >= LocationPresence::PROBE_AFTER_SECONDS
            : (!$alive && $row !== null && $t - ($row['updated_at'] - 1_800_000_000) >= 180);
        if ($probes && $newBuild && $dueProbe && $t - $lastProbe >= 180) {
            $lastProbe = $t;
            if ($t < $battery && $online) {
                $here = $sample($x, $t, 15, 0);
                if ($presenceRow !== null && TemporalProximity::metres(['latitude' => $presenceRow['p_lat'], 'longitude' => $presenceRow['p_lon']], $here) <= 150) {
                    $presenceRow['p_valid'] = 1_800_000_000 + $t + ProximityRollout::presenceMaxTtl();
                    $row = $here; $h->observe('a', $row); $lastConfirm = $t;
                } else { $presenceRow = null; $row = $here; $h->observe('a', $row); $lastConfirm = $t; }
            }
        }
        if ($t < $battery && $det->stationary && $det->anchor !== null) {
            // Geofence (system service): relaunches even a killed app.
            $away = TemporalProximity::metres($det->anchor, $sample($x, $t, 10, 0)) > 150;
            $outsideSince = $away ? ($outsideSince ?? $t) : null;
            if ($newBuild && $outsideSince !== null && $t - $outsideSince >= $exitDelay) {
                $det->reset(); $alive = true; $outsideSince = null;
                if ($online) $presenceRow = null; // presence_only moving (needs network)
            }
        }
        if ($alive && $t < $battery && $online) {
            $moving = $speed >= 1;
            $acc = $moving ? 10.0 : $indoorAcc;
            $cheap = $newBuild && $det->stationary;
            $every = $cheap ? 60 : ($newBuild ? 5 : 30);
            if ($t % $every === 0) {
                $jitter = $moving ? 0 : ((($t * 7) % 9) - 4) * ($indoorAcc / 10);
                $f = $sample($x + $jitter, $t, $acc, $moving ? $speed : 0);
                $event = $newBuild ? $det->observe($f) : null;
                if ($event === 'stationary') {
                    $row = $sample(($det->anchor['longitude'] + 27) * 87_620, $t, $det->anchor['accuracy'], 0);
                    $h->observe('a', $row);
                    $presenceRow = $serverTtl($t) > 0 ? ['p_lat' => $row['latitude'], 'p_lon' => $row['longitude'],
                        'p_radius' => 150, 'p_valid' => $row['updated_at'] + $serverTtl($t)] : null;
                    $lastUpload = $t; $lastRenew = $t; $lastConfirm = $t;
                } elseif (!$det->stationary && ($t - $lastUpload >= ($moving ? 10 : 180) || $event === 'moving')) {
                    $row = $f; $presenceRow = null; $lastUpload = $t;
                    $h->observe('a', $row);
                }
            }
            $lowBattery = $level($t) >= 0 && $level($t) <= 15;
            if ($newBuild && $det->stationary && $t - $lastRenew >= ($lowBattery ? 300 : 600) && $presenceRow !== null) {
                $lastRenew = $t; $lastConfirm = $t;
                if ($serverTtl($t) > 0) $presenceRow['p_valid'] = 1_800_000_000 + $t + $serverTtl($t);
                else $presenceRow = null;
            }
        }
        if ($row === null || $t < 60 || $t % 5 !== 0) continue;
        $now = 1_800_000_000 + $t;
        $validity = LocationPresence::effectiveValidity(($presenceRow ?? []) + $row, (float) $row['updated_at'], 600, (float) $now);
        $observer = $sample(30, $t, 10, 0);
        $visible = $now <= $validity['valid_until']
            && $h->near($row + ['stationary' => $validity['stationary']], $observer, $now);
        $real = abs($x - 30);
        if ($real <= 150 && $t < $battery) { $near++; if ($visible) $nearVisible++; }
        if ($real > 200 || $t >= $battery) { $farSince ??= $t; if ($visible && $t - $farSince > 45) $ghost += 5; }
        else $farSince = null;
    }
    return ['visible_near' => $near ? round(100 * $nearVisible / $near, 1) : null, 'ghost_seconds' => $ghost];
}

ProximityRollout::configure(['v2' => 'all', 'presence' => 'all', 'testers' => [], 'presence_max_ttl' => 2700]);
$bar = fn(int $t) => 0.0;
$leave = fn(int $leaveAt) => fn(int $t) => $t < $leaveAt ? 0.0 : ($t - $leaveAt) * 1.4;
$results = [
    'bar_3h_app_viva' => simulatePresence($bar, 3 * 3600),
    'bar_3h_app_morta_aos_20min' => simulatePresence($bar, 3 * 3600, ['kill' => 1200]),
    'bar_3h_app_morta_sem_notificacao_silenciosa' => simulatePresence($bar, 3 * 3600, ['kill' => 1200, 'probes' => false]),
    // Teste real de 30/11: app suspensa pelo iOS quando parado; geofence a demorar 35 min.
    'vai_e_volta_app_suspensa_geofence_35min' => simulatePresence(
        fn(int $t) => $t < 1800 ? 0.0 : ($t < 2014 ? ($t - 1800) * 1.4 : ($t < 2600 ? 300.0 : ($t < 2793 ? 300 - ($t - 2600) * 1.4 : 30.0))),
        4200, ['kill' => 600, 'exit_delay' => 2100]),
    'sai_de_casa_sem_dados_moveis' => simulatePresence($leave(1800), 2 * 3600, ['network_off' => 1790]),
    'bar_dentro_de_casa_precisao_70m' => simulatePresence($bar, 3600, ['indoor_accuracy' => 70]),
    'sai_do_bar_a_pe' => simulatePresence($leave(1800), 2700),
    'sai_do_bar_app_morta' => simulatePresence($leave(1800), 2700, ['kill' => 600]),
    'sai_do_bar_geofence_lenta_5min' => simulatePresence($leave(1800), 2700, ['exit_delay' => 300]),
    'sai_do_bar_app_morta_geofence_lenta_5min' => simulatePresence($leave(1800), 2700, ['kill' => 600, 'exit_delay' => 300]),
    // 20% → 0% em 160 min (~1% a cada 8 min, parado).
    'bateria_acaba_no_bar' => simulatePresence($bar, 4 * 3600, ['battery' => 9600]),
    'telemovel_desligado_sem_aviso_de_bateria' => simulatePresence($bar, 3 * 3600, ['battery' => 1800, 'battery_report' => false]),
    'build_antiga_bar_app_viva' => simulatePresence($bar, 3600, ['new' => false]),
    'build_antiga_bar_app_morta' => simulatePresence($bar, 3600, ['new' => false, 'kill' => 600]),
];
fwrite(STDERR, json_encode($results, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n");

checkPresence($results['bar_3h_app_viva']['visible_near'] >= 99, 'bar 3 h com a app viva: sempre visível');
checkPresence($results['bar_3h_app_morta_aos_20min']['visible_near'] >= 99, 'iPhone com app encerrada no bar: sempre visível (notificação silenciosa)');
checkPresence($results['bar_3h_app_morta_sem_notificacao_silenciosa']['visible_near'] < 40, 'sem notificação silenciosa: só 45 min (limite conhecido no Android morto)');
checkPresence($results['sai_de_casa_sem_dados_moveis']['ghost_seconds'] <= 2700, 'sair sem dados móveis: fantasma no máximo 45 min');
checkPresence($results['vai_e_volta_app_suspensa_geofence_35min']['ghost_seconds'] <= 360, 'app suspensa e geofence lenta: sai em ≤ ~5 min (notificação silenciosa)');
checkPresence($results['vai_e_volta_app_suspensa_geofence_35min']['visible_near'] >= 85, 'app suspensa e geofence lenta: volta a aparecer em ≤ ~5 min');
checkPresence($results['bar_dentro_de_casa_precisao_70m']['visible_near'] >= 99, 'dentro de casa com 70 m de erro: visível');
checkPresence($results['sai_do_bar_a_pe']['ghost_seconds'] <= 180, 'sair a pé: no máximo ~3 min "fantasma"');
checkPresence($results['sai_do_bar_app_morta']['ghost_seconds'] <= 180, 'sair com a app morta: a geofence acorda');
checkPresence($results['sai_do_bar_geofence_lenta_5min']['ghost_seconds'] <= 330, 'geofence lenta: fantasma limitado ao atraso');
checkPresence($results['sai_do_bar_app_morta_geofence_lenta_5min']['ghost_seconds'] <= 330, 'app morta + geofence lenta: fantasma ≤ atraso');
// Limites conhecidos, documentados (sem push de localização não há como saber):
checkPresence($results['bateria_acaba_no_bar']['ghost_seconds'] <= 600, 'bateria a acabar: no máximo ~10 min depois de desligar');
checkPresence($results['bateria_acaba_no_bar']['visible_near'] >= 80, 'bateria a acabar: visível quase até ao fim');
checkPresence($results['telemovel_desligado_sem_aviso_de_bateria']['ghost_seconds'] <= 2700, 'desligado com bateria boa: fantasma no máximo 45 min');
checkPresence($results['build_antiga_bar_app_morta']['visible_near'] < 35, 'build antiga com app morta: desaparece (é o problema de hoje)');

ProximityRollout::configure(null);
echo json_encode(['checks' => $checks, 'scenarios' => $results, 'simulated_only' => true], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n";
