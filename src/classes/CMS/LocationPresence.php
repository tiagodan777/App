<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;
use Throwable;

/**
 * "Parado" é um estado que dura, não uma posição que expira.
 *
 * Quando o telemóvel (build nova) confirma que a pessoa está parada, envia uma vez a posição com
 * presence.mode = "stationary", arma a geofence do sistema e desliga o GPS. O servidor guarda
 * essa presença com uma validade longa (até presence_max_ttl). A presença acaba quando:
 *  - chega uma amostra "moving" (a geofence/movimento acordou o telemóvel), ou outra posição
 *    fora do raio (ex.: a WebView em primeiro plano);
 *  - a validade termina sem renovação (telemóvel desligado, sem bateria, app desinstalada).
 * Enquanto a app está viva, o telemóvel renova a presença sem GPS (presence_only).
 *
 * Builds antigas não enviam presence: nada muda para elas. Tudo passa por ProximityRollout
 * (testers/all/off) e falha em segurança se a tabela não existir.
 */
final class LocationPresence {
    public const MIN_RADIUS = 50;
    public const MAX_RADIUS = 300;
    public const DEFAULT_RADIUS = 150;
    public const MIN_TTL = 60;
    /** Bateria (sem carregar): abaixo disto não há validade longa; abaixo de LOW_BATTERY, curta. */
    public const CRITICAL_BATTERY = 2;
    public const VERY_LOW_BATTERY = 8;
    public const VERY_LOW_BATTERY_TTL = 600;
    public const LOW_BATTERY = 15;
    public const LOW_BATTERY_TTL = 1200;

    /** @var array<int, bool> por ligação PDO */
    private static array $available = [];

    public function __construct(private PDO $db) {}

    /** Valida o objeto "presence" enviado pelo telemóvel. */
    public static function sanitize(mixed $presence): ?array {
        if (!is_array($presence)) return null;
        $mode = $presence['mode'] ?? null;
        if ($mode === 'moving') return ['mode' => 'moving'];
        if ($mode !== 'stationary') return null;
        $radius = $presence['radius_m'] ?? self::DEFAULT_RADIUS;
        $ttl = $presence['ttl_s'] ?? null;
        if (!is_int($radius) && !(is_float($radius) && is_finite($radius))) return null;
        if (!is_int($ttl) && !(is_float($ttl) && is_finite($ttl))) return null;
        $ttl = (int) max(self::MIN_TTL, min(ProximityRollout::presenceMaxTtl(), round((float) $ttl)));
        $battery = $presence['battery'] ?? null;
        $charging = ($presence['charging'] ?? false) === true;
        if (is_int($battery) && $battery >= 0 && $battery <= 100 && !$charging) {
            // Um telemóvel quase sem bateria vai desligar-se: nunca o mostrar horas depois.
            if ($battery <= self::CRITICAL_BATTERY) $ttl = 0;
            elseif ($battery <= self::VERY_LOW_BATTERY) $ttl = min($ttl, self::VERY_LOW_BATTERY_TTL);
            elseif ($battery <= self::LOW_BATTERY) $ttl = min($ttl, self::LOW_BATTERY_TTL);
        }
        return [
            'mode' => 'stationary',
            'radius_m' => (int) max(self::MIN_RADIUS, min(self::MAX_RADIUS, round((float) $radius))),
            'ttl_s' => $ttl,
        ];
    }

    public static function available(PDO $db): bool {
        $key = spl_object_id($db);
        if (!array_key_exists($key, self::$available)) {
            try {
                $db->query('SELECT 1 FROM localizacao_presenca LIMIT 1');
                self::$available[$key] = true;
            } catch (Throwable) {
                self::$available[$key] = false;
            }
        }
        return self::$available[$key];
    }

    /** Só para testes. */
    public static function resetAvailability(): void { self::$available = []; }

    /**
     * Depois de uma amostra aceite. Sem "presence" (builds antigas) não faz nada.
     * Devolve o modo aplicado ou null.
     */
    public function afterSample(string $memberId, float $latitude, float $longitude, mixed $rawPresence,
                                ?float $now = null): ?string {
        $presence = self::sanitize($rawPresence);
        if ($presence === null || !self::available($this->db)) return null;
        if ($presence['mode'] === 'moving' || $presence['ttl_s'] <= 0 || !ProximityRollout::presenceEnabledFor($memberId)) {
            $this->clear($memberId);
            return 'moving';
        }
        $now ??= microtime(true);
        $this->db->prepare('DELETE FROM localizacao_presenca WHERE membro_id = :member')
            ->execute(['member' => $memberId]);
        $this->db->prepare('INSERT INTO localizacao_presenca
                (membro_id, modo, latitude, longitude, raio_m, valida_ate, atualizada_em)
                VALUES (:member, :mode, :latitude, :longitude, :radius, :valid_until, :now)')
            ->execute([
                'member' => $memberId, 'mode' => 'parado', 'latitude' => $latitude, 'longitude' => $longitude,
                'radius' => $presence['radius_m'], 'valid_until' => self::datetime($now + $presence['ttl_s']),
                'now' => self::datetime($now),
            ]);
        return 'stationary';
    }

    /**
     * Renovação sem GPS: só prolonga uma presença "parado" existente cujo centro ainda coincide
     * com a última posição guardada do membro (ninguém renova um sítio de onde já saiu).
     */
    public function renew(string $memberId, mixed $rawPresence, ?float $now = null): bool {
        $presence = self::sanitize($rawPresence);
        if ($presence === null || !self::available($this->db)) return false;
        if ($presence['mode'] === 'moving' || $presence['ttl_s'] <= 0) {
            // Saiu do sítio (geofence) antes de ter posição nova, ou bateria quase a acabar:
            // volta a valer só a regra normal dos 10 min. Aceite: o telemóvel não precisa de GPS.
            $this->clear($memberId);
            return true;
        }
        if (!ProximityRollout::presenceEnabledFor($memberId)) return false;
        $now ??= microtime(true);
        // Duas consultas simples (sem JOIN): as tabelas podem ter colações diferentes.
        $statement = $this->db->prepare('SELECT latitude AS p_lat, longitude AS p_lon, raio_m
            FROM localizacao_presenca WHERE membro_id = :member AND modo = :mode');
        $statement->execute(['member' => $memberId, 'mode' => 'parado']);
        $presenceRow = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$presenceRow) return false;
        $statement = $this->db->prepare('SELECT latitude, longitude, localizacao_ativa
            FROM localizacao_membro WHERE membro_id = :member');
        $statement->execute(['member' => $memberId]);
        $locationRow = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$locationRow) return false;
        $row = $presenceRow + $locationRow;
        if (!(int) $row['localizacao_ativa'] || $row['latitude'] === null) return false;
        $center = ['latitude' => (float) $row['p_lat'], 'longitude' => (float) $row['p_lon']];
        $last = ['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude']];
        if (TemporalProximity::metres($center, $last) > (float) $row['raio_m']) {
            $this->clear($memberId);
            return false;
        }
        $this->db->prepare('UPDATE localizacao_presenca SET valida_ate = :valid_until, atualizada_em = :now
                WHERE membro_id = :member AND modo = :mode')
            ->execute(['valid_until' => self::datetime($now + $presence['ttl_s']), 'now' => self::datetime($now),
                'member' => $memberId, 'mode' => 'parado']);
        return true;
    }

    /** Quanto tempo uma presença "parado" dura sem confirmação antes de o servidor perguntar ao iPhone. */
    public const PROBE_AFTER_SECONDS = 300;
    /**
     * Orçamento: com BUSY_PROBES ou mais perguntas nas últimas 24 h (ex.: parado em casa o dia todo),
     * pergunta só de 10 em 10 min. Assim um dia inteiro fica abaixo de LocationRecovery::MAX_DAILY
     * e o telemóvel nunca fica sem perguntas (antes: 180 esgotadas em ~9 h e a pessoa desaparecia).
     */
    public const BUSY_PROBES = 72;
    public const BUSY_PROBE_AFTER_SECONDS = 600;
    /** Resposta a uma pergunta perto da posição anterior: a pessoa está parada (app encerrada). */
    public const PROBE_STILL_MIN = 50;
    public const PROBE_STILL_MAX = 120;
    public const PROBE_MAX_ACCURACY = 100;

    /** SQL: verdadeiro quando o histórico de perguntas (JSON [t1,t2,...]) já vai em BUSY_PROBES. */
    public static function busySql(string $attemptsColumn): string {
        // Cada entrada ocupa 11 caracteres ("1796210923,"); evita interpretar JSON no MySQL.
        return 'LENGTH(' . $attemptsColumn . ') > ' . (self::BUSY_PROBES * 11);
    }

    /**
     * Resposta a uma notificação silenciosa de localização (app encerrada): se o telemóvel ainda
     * está dentro do raio, a presença é renovada; se não, é apagada (saiu sem a geofence avisar).
     */
    public function confirmProbe(string $memberId, float $latitude, float $longitude, ?float $now = null,
                                 ?array $previous = null, ?float $accuracy = null): ?bool {
        if (!self::available($this->db)) return null;
        $statement = $this->db->prepare('SELECT latitude, longitude, raio_m FROM localizacao_presenca
            WHERE membro_id = :member AND modo = :mode');
        $statement->execute(['member' => $memberId, 'mode' => 'parado']);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            // App encerrada antes de o telemóvel confirmar "parado": se a resposta cai perto da
            // posição anterior, o servidor marca-o como parado (visível até 45 min sem confirmação,
            // perguntas de 5 em 5 min em vez de 3 em 3).
            if ($previous === null || !ProximityRollout::presenceEnabledFor($memberId)
                || !isset($previous['latitude'], $previous['longitude'])) return null;
            $accuracy = $accuracy !== null && is_finite($accuracy) && $accuracy > 0 ? $accuracy : self::PROBE_MAX_ACCURACY;
            $previousAccuracy = (float) ($previous['accuracy'] ?? self::PROBE_MAX_ACCURACY);
            if ($accuracy > self::PROBE_MAX_ACCURACY) return null;
            $still = max(self::PROBE_STILL_MIN, min(self::PROBE_STILL_MAX, $accuracy + $previousAccuracy + 30));
            if (TemporalProximity::metres(['latitude' => (float) $previous['latitude'], 'longitude' => (float) $previous['longitude']],
                ['latitude' => $latitude, 'longitude' => $longitude]) > $still) return null;
            return $this->afterSample($memberId, $latitude, $longitude, ['mode' => 'stationary',
                'radius_m' => self::DEFAULT_RADIUS, 'ttl_s' => ProximityRollout::presenceMaxTtl()], $now) === 'stationary';
        }
        $inside = TemporalProximity::metres(['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude']],
            ['latitude' => $latitude, 'longitude' => $longitude]) <= (float) $row['raio_m'];
        if (!$inside || !ProximityRollout::presenceEnabledFor($memberId)) {
            $this->clear($memberId);
            return false;
        }
        $now ??= microtime(true);
        $this->db->prepare('UPDATE localizacao_presenca SET valida_ate = :valid_until, atualizada_em = :now
                WHERE membro_id = :member AND modo = :mode')
            ->execute(['valid_until' => self::datetime($now + ProximityRollout::presenceMaxTtl()),
                'now' => self::datetime($now), 'member' => $memberId, 'mode' => 'parado']);
        return true;
    }

    /**
     * SQL para LocationRecovery: não perguntar a quem confirmou "parado" há menos de
     * PROBE_AFTER_SECONDS (a app viva renova sozinha de 10 em 10 min).
     */
    public static function recentlyConfirmedSql(PDO $db, string $memberColumn, ?string $attemptsColumn = null): string {
        if (!self::available($db) || ProximityRollout::presenceMode() === 'off') return '';
        $after = $attemptsColumn === null ? (string) self::PROBE_AFTER_SECONDS
            : '(CASE WHEN ' . self::busySql($attemptsColumn) . ' THEN ' . self::BUSY_PROBE_AFTER_SECONDS
                . ' ELSE ' . self::PROBE_AFTER_SECONDS . ' END)';
        return ' AND NOT EXISTS (SELECT 1 FROM localizacao_presenca lp_probe
            WHERE lp_probe.membro_id COLLATE utf8mb4_unicode_ci = ' . $memberColumn . ' COLLATE utf8mb4_unicode_ci
              AND lp_probe.valida_ate > UTC_TIMESTAMP()
              AND lp_probe.atualizada_em > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ' . $after . ' SECOND))';
    }

    public function clear(string $memberId): void {
        if (!self::available($this->db)) return;
        $this->db->prepare('DELETE FROM localizacao_presenca WHERE membro_id = :member')
            ->execute(['member' => $memberId]);
    }

    /**
     * Prazo efetivo de uma posição: a validade normal ou a presença "parado", se ainda for válida,
     * ativa no rollout e a posição guardada estiver dentro do raio da presença.
     * @return array{valid_until: float, stationary: bool}
     */
    public static function effectiveValidity(array $row, float $captured, int $normalSeconds, float $now): array {
        $normal = $captured + $normalSeconds;
        $presenceUntil = isset($row['p_valid']) ? (float) $row['p_valid'] : 0.0;
        if ($presenceUntil <= $now || ProximityRollout::presenceMode() === 'off'
            || !isset($row['p_lat'], $row['p_lon'], $row['p_radius'], $row['latitude'], $row['longitude'])) {
            return ['valid_until' => $normal, 'stationary' => false];
        }
        $inside = TemporalProximity::metres(
            ['latitude' => (float) $row['p_lat'], 'longitude' => (float) $row['p_lon']],
            ['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude']]
        ) <= (float) $row['p_radius'];
        if (!$inside) return ['valid_until' => $normal, 'stationary' => false];
        return ['valid_until' => max($normal, $presenceUntil), 'stationary' => true];
    }

    /** SQL de frescura para consultas de proximidade: posição recente ou presença "parado" válida. */
    public static function freshSql(PDO $db, string $alias, int $seconds): string {
        $recent = "{$alias}.atualizada_em >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL {$seconds} SECOND)";
        if (!self::available($db) || ProximityRollout::presenceMode() === 'off') return $recent;
        return "({$recent} OR EXISTS (SELECT 1 FROM localizacao_presenca lp_fresh
            WHERE lp_fresh.membro_id COLLATE utf8mb4_unicode_ci = {$alias}.membro_id COLLATE utf8mb4_unicode_ci
              AND lp_fresh.valida_ate > UTC_TIMESTAMP()))";
    }

    private static function datetime(float $epoch): string {
        $milliseconds = (int) floor($epoch * 1000);
        return gmdate('Y-m-d H:i:s', intdiv($milliseconds, 1000)) . sprintf('.%03d', $milliseconds % 1000);
    }
}
