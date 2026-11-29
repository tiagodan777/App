<?php
declare(strict_types=1);
// Deterministic simulation of the production proximity code (Discovery + TemporalProximity)
// with synthetic GPS, upload cadence, accuracy and network delay. No phones, DB or network.
require_once dirname(__DIR__).'/vendor/autoload.php';

use App\CMS\ProximityRollout;
use App\CMS\TemporalProximity;

final class ProximityV2Harness {
    use App\CMS\Realtime\Discovery;
    private const LOCALIZACAO_MAXIMA_IDADE_SEGUNDOS = 600;
    public function observe(string $id, array $fix): void { $this->locationTimeline()->observe($id, $fix); }
    public function near(array $a, array $b, int $now): bool {
        $distance = null;
        return $this->confirmarProximidade('a', 'b', $a, $b, $now, $distance);
    }
}

$checks = 0;
function verifyV2(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: '.$label);
    $checks++;
}
function fixV2(float $x, float $y, float $t, float $accuracy): array {
    return ['latitude' => 38 + $y/111194.9266, 'longitude' => -25 + $x/(111194.9266*cos(deg2rad(38))),
        'accuracy' => $accuracy, 'updated_at' => 1800000000 + $t, 'revision' => 1];
}

/**
 * $truth(id, t) => [x, y] real position; $uploads(id, t) => accuracy or null (no upload).
 * Returns visibility while truly near (<=150 m) and false positives while truly far (>200 m).
 */
function simulateV2(callable $truth, callable $uploads, int $duration, int $delay = 3, int $from = 60): array {
    $h = new ProximityV2Harness();
    $pending = []; $latest = [];
    $near = 0; $nearVisible = 0; $far = 0; $farVisible = 0;
    for ($t = 0; $t <= $duration; $t++) {
        foreach (['a', 'b'] as $id) {
            $accuracy = $uploads($id, $t);
            if ($accuracy === null) continue;
            [$x, $y] = $truth($id, $t);
            $jitter = (($t * 7 + ($id === 'b' ? 3 : 0)) % 9) - 4; // deterministic GPS noise, metres
            $pending[$t + $delay][] = [$id, fixV2($x + $jitter, $y, $t, $accuracy)];
        }
        foreach ($pending[$t] ?? [] as [$id, $fix]) { $latest[$id] = $fix; $h->observe($id, $fix); }
        // The WebSocket reloads persisted positions every 5 s.
        if ($t < $from || count($latest) < 2 || $t % 5 !== 0) continue;
        $real = realDistanceV2($truth, $t);
        $visible = $h->near($latest['a'], $latest['b'], 1800000000 + $t);
        if ($real <= 150) { $near++; if ($visible) $nearVisible++; }
        // A false positive is "shown while really far, and already far 45 s ago": with
        // 30-40 s Android uploads, nobody can learn about a separation before the next fix.
        elseif ($real > 200) {
            $far++;
            if ($visible && realDistanceV2($truth, max(0, $t - 45)) > 200) $farVisible++;
        }
    }
    return ['near' => $near, 'recall' => $near ? $nearVisible / $near : 1.0,
        'far' => $far, 'false_positives' => $farVisible];
}

function realDistanceV2(callable $truth, int $t): float {
    [$ax, $ay] = $truth('a', $t); [$bx, $by] = $truth('b', $t);
    return hypot($ax - $bx, $ay - $by);
}

$every = fn(int $seconds, int $phase = 0) => fn(int $t) => $t >= $phase && ($t - $phase) % $seconds === 0;
$results = [];
foreach (['off', 'all'] as $mode) {
    ProximityRollout::configure(['v2' => $mode, 'testers' => []]);

    // 1. Arrives by car, then sits 20 m away indoors (Android: 30 s while driving, 180 s parked).
    foreach ([30, 45, 70] as $indoor) {
        $arrive = 300;
        $r = simulateV2(
            fn($id, $t) => $id === 'a' ? [0, 0] : [$t < $arrive ? 20 - ($arrive - $t) * 15 : 20, 0],
            function ($id, $t) use ($arrive, $indoor) {
                if ($id === 'a') return $t % 180 === 0 ? 10.0 : null;
                if ($t < $arrive) return $t % 30 === 0 ? 10.0 : null;
                return ($t - $arrive) % 180 === 0 ? (float) $indoor : null;
            }, 3600, 3, $arrive + 200);
        $results["parked_indoor_{$indoor}m_$mode"] = $r;
    }

    // 2. Same train/bus, two passengers 10 m apart, Android/iPhone cadences.
    foreach ([[30, 30, 'android_android'], [40, 40, 'android_android_40s'], [10, 30, 'iphone_android']] as [$ca, $cb, $name]) {
        foreach ([60, 100] as $kmh) {
            $v = $kmh / 3.6;
            $r = simulateV2(
                fn($id, $t) => [$t * $v + ($id === 'b' ? 10 : 0), 0],
                fn($id, $t) => ($id === 'a' ? $every($ca)($t) : $every($cb, 13)($t)) ? 10.0 : null,
                900);
            $results["same_vehicle_{$name}_{$kmh}kmh_$mode"] = $r;
        }
    }

    // 3. Different vehicles on the same road, 250 m apart (must never be shown).
    $v = 100 / 3.6;
    $results["separate_vehicles_$mode"] = simulateV2(
        fn($id, $t) => [$t * $v + ($id === 'b' ? 250 : 0), 0],
        fn($id, $t) => ($id === 'a' ? $every(30)($t) : $every(30, 17)($t)) ? 10.0 : null, 900);

    // 4. Opposite directions on parallel tracks 20 m apart: only near while really near.
    $results["opposite_directions_$mode"] = simulateV2(
        fn($id, $t) => $id === 'a' ? [$t * 15, 0] : [9000 - $t * 15, 20],
        fn($id, $t) => ($id === 'a' ? $every(30)($t) : $every(30, 11)($t)) ? 10.0 : null, 600, 3, 0);

    // 5. One passenger leaves at a station; the other continues.
    $results["passenger_exit_$mode"] = simulateV2(
        fn($id, $t) => $id === 'b' && $t >= 300 ? [300 * 20, 0] : [$t * 20 + ($id === 'b' ? 10 : 0), 0],
        fn($id, $t) => ($id === 'a' ? $every(30)($t) : $every(30, 7)($t)) ? 10.0 : null, 900);

    // 7. Same vehicle, but b's phone goes silent at 300 s (tunnel/killed app): must not be invented.
    $v = 60 / 3.6;
    $results["silent_moving_phone_$mode"] = simulateV2(
        fn($id, $t) => [$t * $v + ($id === 'b' ? 10 : 0), 0],
        fn($id, $t) => ($id === 'a' ? $every(30)($t) : ($t < 300 && $every(30, 13)($t))) ? 10.0 : null, 900, 3, 420);

    // 6. Stationary person whose indoor GPS jumps 100 m back and forth (precise readings).
    $results["indoor_jumps_$mode"] = simulateV2(
        fn($id, $t) => [$id === 'a' ? 0 : 20, 0],
        fn($id, $t) => $every(30, $id === 'a' ? 0 : 5)($t) ? 20.0 : null, 1800);
}
// The jump is applied to the uploaded fix, not to the truth: wrap the uploader for scenario 6.
foreach (['off', 'all'] as $mode) {
    ProximityRollout::configure(['v2' => $mode, 'testers' => []]);
    $h = new ProximityV2Harness(); $visible = 0; $total = 0;
    for ($t = 0; $t <= 1800; $t += 5) {
        if ($t % 30 === 0) $h->observe('a', fixV2(0, 0, $t, 20));
        if (($t - 5) % 30 === 0 && $t >= 5) $h->observe('b', fixV2(20 + ((($t - 5) / 30) % 2 ? 100 : 0), 0, $t, 20));
        if ($t < 60) continue;
        $a = fixV2(0, 0, $t - ($t % 30), 20);
        $bt = $t - (($t - 5) % 30);
        $b = fixV2(20 + ((($bt - 5) / 30) % 2 ? 100 : 0), 0, $bt, 20);
        $total++; if ($h->near($a, $b, 1800000000 + $t)) $visible++;
    }
    $results["indoor_jumps_$mode"] = ['near' => $total, 'recall' => $visible / $total, 'far' => 0, 'false_positives' => 0];
}

$summary = [];
foreach ($results as $name => $r) $summary[$name] = ($r['near'] ? sprintf('%3.0f%% visível perto', 100 * $r['recall']) : 'nunca perto') . sprintf(', %d falsos positivos', $r['false_positives']);
fwrite(STDERR, json_encode($summary, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n");

// v1 (off) must keep today's behaviour exactly; documented here as a baseline.
verifyV2($results['parked_indoor_45m_off']['recall'] < 0.1, 'baseline reproduces hidden parked indoor person');
foreach ([30, 45, 70] as $indoor) {
    verifyV2($results["parked_indoor_{$indoor}m_all"]['recall'] >= 0.95, "v2 parked indoor {$indoor} m stays visible");
}
foreach ([60, 100] as $kmh) foreach (['android_android', 'android_android_40s', 'iphone_android'] as $name) {
    verifyV2($results["same_vehicle_{$name}_{$kmh}kmh_all"]['recall'] >= 0.9, "v2 same vehicle {$name} {$kmh} km/h visible");
    verifyV2($results["same_vehicle_{$name}_{$kmh}kmh_all"]['recall'] >= $results["same_vehicle_{$name}_{$kmh}kmh_off"]['recall'],
        "v2 never worse than v1 for {$name} {$kmh} km/h");
}
foreach (['off', 'all'] as $mode) {
    foreach (['separate_vehicles', 'opposite_directions', 'passenger_exit'] as $scenario) {
        verifyV2($results["{$scenario}_$mode"]['false_positives'] === 0, "{$scenario} has no false positives ($mode)");
    }
}
verifyV2($results['silent_moving_phone_all']['recall'] < 0.01, 'v2 does not invent presence for a silent moving phone');
verifyV2($results['indoor_jumps_all']['recall'] >= $results['indoor_jumps_off']['recall'], 'v2 not worse with indoor jumps');

// Rollout switch.
ProximityRollout::configure(['v2' => 'testers', 'testers' => ['t1']]);
verifyV2(ProximityRollout::enabledFor('t1', 'x') && ProximityRollout::enabledFor('x', 't1'), 'tester pair uses v2');
verifyV2(!ProximityRollout::enabledFor('x', 'y'), 'non-tester pair keeps v1');
ProximityRollout::configure(['v2' => 'banana']);
verifyV2(!ProximityRollout::enabledFor('t1', 'x'), 'unknown mode is off');
putenv('MARGOT_PROXIMITY_V2=off');
ProximityRollout::configure(['v2' => 'all']);
verifyV2(!ProximityRollout::enabledFor('x', 'y'), 'environment kill switch wins');
putenv('MARGOT_PROXIMITY_V2');
ProximityRollout::configure(null);

echo json_encode(['checks' => $checks, 'scenarios' => $summary, 'simulated_only' => true],
    JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE) . "\n";
