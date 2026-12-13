<?php
declare(strict_types=1);

namespace App\CMS;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use PDO;
use Throwable;

/**
 * "Casa": cada pessoa pode guardar a sua casa e, quando lá está, fica invisível por omissão.
 *
 * Regras:
 *  - Nunca altera `localizacao_membro.visivel`, a escolha manual de invisibilidade. A casa só se
 *    sobrepõe na hora de mostrar a outros (Discovery e NearbyPresenceNotification).
 *  - Só lê a localização que já existe; não muda a forma como é recolhida.
 *  - A casa nunca sai do servidor: nem para outros membros, nem para o próprio cliente.
 *  - Entrar é fácil (na dúvida, esconde); sair só a > raio + 100 m com boa precisão, para que o
 *    sítio onde a pessoa volta a aparecer não aponte a porta.
 *  - Sem as tabelas de database/home.sql, ou fora do rollout, tudo funciona como antes.
 */
final class HomeLocation {
    public const RADII = [100, 200, 400];
    public const DEFAULT_RADIUS = 100;
    public const EXIT_MARGIN = 100;
    public const MAX_ACCURACY = 100;
    public const NOTICE_GAP_SECONDS = 8 * 3600;
    public const NIGHT_FIRST_HOUR = 2;
    public const NIGHT_LAST_HOUR = 5;
    public const NIGHT_WINDOW_DAYS = 14;
    public const NIGHT_RETENTION_DAYS = 21;
    public const NIGHTS_NEEDED = 4;
    public const CANDIDATE_RADIUS = 150;
    public const ASK_FIRST_HOUR = 9;
    public const ASK_LAST_HOUR = 22;
    public const ASK_RETRY_DAYS = 14;
    public const MAX_ASKS = 2;
    public const POSITION_MAX_AGE = 1800;
    public const SCAN_POSITION_MAX_AGE = 3 * 3600;
    public const DEFAULT_TIMEZONE = 'Europe/Lisbon';

    /** @var array<int, bool> por ligação PDO */
    private static array $available = [];

    public function __construct(private PDO $db, private ?PushNotification $push = null) {}

    public static function available(PDO $db): bool {
        $key = spl_object_id($db);
        if (!array_key_exists($key, self::$available)) {
            try {
                $db->query('SELECT 1 FROM casa_membro LIMIT 1');
                $db->query('SELECT 1 FROM casa_pergunta LIMIT 1');
                $db->query('SELECT 1 FROM casa_noites LIMIT 1');
                $db->query('SELECT 1 FROM casa_dispositivos LIMIT 1');
                self::$available[$key] = true;
            } catch (Throwable) {
                self::$available[$key] = false;
            }
        }
        return self::$available[$key];
    }

    /** Só para testes. */
    public static function resetAvailability(): void { self::$available = []; }

    public function enabledFor(string $memberId): bool {
        return $memberId !== '' && ProximityRollout::homeEnabledFor($memberId) && self::available($this->db);
    }

    public static function distanceMetres(float $lat1, float $lon1, float $lat2, float $lon2): float {
        $radius = 6371000.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) ** 2 + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLon / 2) ** 2;
        return 2 * $radius * asin(min(1.0, sqrt($a)));
    }

    // ---------- Estado para o próprio (sem coordenadas) ----------

    public function status(string $memberId, ?int $now = null): array {
        $enabled = $this->enabledFor($memberId);
        $status = ['enabled' => $enabled, 'set' => false, 'radius_m' => self::DEFAULT_RADIUS,
            'invisible_at_home' => true, 'at_home' => false, 'hidden' => false, 'visible_until_leaving' => false,
            'ask' => false];
        if (!$enabled) return $status;
        $home = $this->home($memberId);
        if ($home !== null) {
            $status['set'] = true;
            $status['radius_m'] = (int) $home['raio_m'];
            $status['invisible_at_home'] = (bool) $home['invisivel_em_casa'];
            $status['at_home'] = (bool) $home['em_casa'];
            $status['visible_until_leaving'] = (bool) $home['em_casa'] && (bool) $home['visivel_ate_sair'];
            $status['hidden'] = self::hides($home);
            return $status;
        }
        $ask = $this->question($memberId);
        $status['ask'] = $ask !== null && $ask['estado'] === 'asked' && $ask['latitude'] !== null;
        return $status;
    }

    private static function hides(array $home): bool {
        return (bool) $home['em_casa'] && (bool) $home['invisivel_em_casa'] && !(bool) $home['visivel_ate_sair'];
    }

    /** Membros desta lista que estão escondidos por estarem em casa. */
    public static function hiddenAmong(PDO $db, array $memberIds): array {
        $memberIds = array_values(array_unique(array_filter(array_map('strval', $memberIds), fn($id) => $id !== '')));
        if ($memberIds === [] || ProximityRollout::homeMode() === 'off' || !self::available($db)) return [];
        $hidden = [];
        foreach (array_chunk($memberIds, 500) as $chunk) {
            $placeholders = implode(',', array_fill(0, count($chunk), '?'));
            $statement = $db->prepare("SELECT membro_id FROM casa_membro
                WHERE em_casa = 1 AND invisivel_em_casa = 1 AND visivel_ate_sair = 0
                AND membro_id IN ({$placeholders})");
            $statement->execute($chunk);
            foreach ($statement->fetchAll(PDO::FETCH_COLUMN) as $memberId) {
                if (ProximityRollout::homeEnabledFor((string) $memberId)) $hidden[(string) $memberId] = true;
            }
        }
        return $hidden;
    }

    // ---------- Guardar, mudar e apagar ----------

    /** Guarda a casa no sítio onde a pessoa está agora (posição já guardada no servidor). */
    public function saveCurrent(string $memberId, ?int $now = null): bool {
        if (!$this->enabledFor($memberId)) return false;
        $position = $this->currentPosition($memberId, self::POSITION_MAX_AGE, $now);
        if ($position === null) return false;
        $this->store($memberId, $position['latitude'], $position['longitude'], $now);
        $this->observe($memberId, $position['latitude'], $position['longitude'], $position['accuracy'], $now, false);
        return true;
    }

    /** Guarda a casa sugerida (média das noites), a partir da pergunta. */
    public function saveSuggestion(string $memberId, ?int $now = null): bool {
        if (!$this->enabledFor($memberId)) return false;
        $ask = $this->question($memberId);
        if ($ask === null || $ask['latitude'] === null || $ask['longitude'] === null) return false;
        $this->store($memberId, (float) $ask['latitude'], (float) $ask['longitude'], $now);
        $position = $this->currentPosition($memberId, self::POSITION_MAX_AGE, $now);
        if ($position !== null) {
            $this->observe($memberId, $position['latitude'], $position['longitude'], $position['accuracy'], $now, false);
        }
        return true;
    }

    public function setRadius(string $memberId, int $radius, ?int $now = null): bool {
        if (!in_array($radius, self::RADII, true)) throw new InvalidArgumentException('Raio inválido.');
        if (!$this->enabledFor($memberId) || $this->home($memberId) === null) return false;
        $this->db->prepare('UPDATE casa_membro SET raio_m = :radius, atualizada_em = :now WHERE membro_id = :member')
            ->execute(['radius' => $radius, 'now' => self::date($now), 'member' => $memberId]);
        $this->reobserve($memberId, $now);
        return true;
    }

    public function setInvisibleAtHome(string $memberId, bool $invisible, ?int $now = null): bool {
        if (!$this->enabledFor($memberId) || $this->home($memberId) === null) return false;
        $this->db->prepare('UPDATE casa_membro SET invisivel_em_casa = :invisible, visivel_ate_sair = 0,
            atualizada_em = :now WHERE membro_id = :member')
            ->execute(['invisible' => $invisible ? 1 : 0, 'now' => self::date($now), 'member' => $memberId]);
        return true;
    }

    /** Exceção manual: ficar visível até sair de casa. Não toca na escolha manual de invisibilidade. */
    public function setVisibleUntilLeaving(string $memberId, bool $visible, ?int $now = null): bool {
        if (!$this->enabledFor($memberId)) return false;
        $home = $this->home($memberId);
        if ($home === null || ($visible && !(bool) $home['em_casa'])) return false;
        $this->db->prepare('UPDATE casa_membro SET visivel_ate_sair = :visible, atualizada_em = :now
            WHERE membro_id = :member')
            ->execute(['visible' => $visible ? 1 : 0, 'now' => self::date($now), 'member' => $memberId]);
        return true;
    }

    public function delete(string $memberId): void {
        if (!self::available($this->db)) return;
        $this->db->prepare('DELETE FROM casa_membro WHERE membro_id = :member')->execute(['member' => $memberId]);
    }

    /** Apaga tudo o que a casa guarda sobre a pessoa (apagar conta). */
    public function forget(string $memberId): void {
        if (!self::available($this->db)) return;
        foreach (['casa_membro', 'casa_pergunta', 'casa_noites'] as $table) {
            $this->db->prepare("DELETE FROM {$table} WHERE membro_id = :member")->execute(['member' => $memberId]);
        }
    }

    public function answerQuestion(string $memberId, string $answer, ?int $now = null): bool {
        if (!in_array($answer, ['later', 'never'], true)) throw new InvalidArgumentException('Resposta inválida.');
        if (!$this->enabledFor($memberId) || $this->question($memberId) === null) return false;
        $this->db->prepare('UPDATE casa_pergunta SET estado = :answer WHERE membro_id = :member')
            ->execute(['answer' => $answer, 'member' => $memberId]);
        if ($answer === 'never') $this->forgetNights($memberId);
        return true;
    }

    // ---------- Em casa ou fora ----------

    /**
     * Chamado depois de uma posição já aceite e guardada. Nunca altera a posição nem a visibilidade manual.
     * @return array{at_home: bool, entered: bool}|null null quando não há casa.
     */
    public function observe(string $memberId, float $latitude, float $longitude, ?float $accuracy,
        ?int $now = null, bool $notify = true): ?array {
        if (!$this->enabledFor($memberId) || !is_finite($latitude) || !is_finite($longitude)) return null;
        $home = $this->home($memberId);
        if ($home === null) {
            $this->maybeAsk($memberId, $latitude, $longitude, $accuracy, $now);
            return null;
        }
        $now ??= time();
        $accuracy = $accuracy !== null && is_finite($accuracy) ? max(0.0, $accuracy) : (float) self::MAX_ACCURACY;
        $distance = self::distanceMetres((float) $home['latitude'], (float) $home['longitude'], $latitude, $longitude);
        $radius = (float) $home['raio_m'];
        $wasHome = (bool) $home['em_casa'];
        $atHome = $wasHome
            ? !($accuracy <= self::MAX_ACCURACY && $distance > $radius + self::EXIT_MARGIN)
            : $distance - min($accuracy, (float) self::MAX_ACCURACY) <= $radius;
        if ($atHome === $wasHome) return ['at_home' => $atHome, 'entered' => false];
        if ($atHome) {
            $this->db->prepare('UPDATE casa_membro SET em_casa = 1, em_casa_desde = :now, visivel_ate_sair = 0,
                atualizada_em = :updated WHERE membro_id = :member')
                ->execute(['now' => self::date($now), 'updated' => self::date($now), 'member' => $memberId]);
            $home['em_casa'] = 1;
            $home['visivel_ate_sair'] = 0;
            if ($notify && self::hides($home)) $this->notifyAtHome($memberId, $home, $now);
        } else {
            $this->db->prepare('UPDATE casa_membro SET em_casa = 0, em_casa_desde = NULL, visivel_ate_sair = 0,
                atualizada_em = :updated WHERE membro_id = :member')
                ->execute(['updated' => self::date($now), 'member' => $memberId]);
        }
        return ['at_home' => $atHome, 'entered' => $atHome];
    }

    private function reobserve(string $memberId, ?int $now): void {
        $position = $this->currentPosition($memberId, self::POSITION_MAX_AGE, $now);
        if ($position !== null) {
            $this->observe($memberId, $position['latitude'], $position['longitude'], $position['accuracy'], $now, false);
        }
    }

    private function notifyAtHome(string $memberId, array $home, int $now): void {
        if ($this->push === null) return;
        $last = $home['aviso_enviado_em'] ? strtotime($home['aviso_enviado_em'] . ' UTC') : false;
        // A manual invisibility choice already hides the person: nothing changes, no notice.
        if (!$this->manuallyVisible($memberId)) return;
        if ($last !== false && $now - $last < self::NOTICE_GAP_SECONDS) return;
        $this->db->prepare('UPDATE casa_membro SET aviso_enviado_em = :now WHERE membro_id = :member')
            ->execute(['now' => self::date($now), 'member' => $memberId]);
        $this->push->enqueueHomeNotice($memberId, 'home:' . $memberId . ':' . gmdate('YmdHi', $now));
    }

    private function manuallyVisible(string $memberId): bool {
        $statement = $this->db->prepare('SELECT localizacao_ativa, visivel FROM localizacao_membro WHERE membro_id = :member');
        $statement->execute(['member' => $memberId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return $row !== false && (bool) $row['localizacao_ativa'] && (bool) $row['visivel'];
    }

    /** Para isDeliverable: o aviso só segue se a casa ainda esconde a pessoa. */
    public function stillHidden(string $memberId): bool {
        if (!$this->enabledFor($memberId)) return false;
        $home = $this->home($memberId);
        return $home !== null && self::hides($home);
    }

    /** Para isDeliverable: a pergunta só segue se ainda está à espera de resposta. */
    public function questionPending(string $memberId): bool {
        if (!$this->enabledFor($memberId) || $this->home($memberId) !== null) return false;
        $ask = $this->question($memberId);
        return $ask !== null && $ask['estado'] === 'asked';
    }

    // ---------- Sugerir a casa ----------

    /**
     * Varredura periódica (push-worker): entre as 02h e as 05h locais guarda uma observação por noite
     * para quem ainda não tem casa. Só lê posições já guardadas.
     */
    public function scanNights(?int $now = null): int {
        if (ProximityRollout::homeMode() === 'off' || !self::available($this->db)) return 0;
        $now ??= time();
        $recorded = 0;
        foreach ($this->freshPositions($now) as $row) {
            $memberId = (string) $row['membro_id'];
            if (!ProximityRollout::homeEnabledFor($memberId)) continue;
            $local = (new DateTimeImmutable('@' . $now))->setTimezone($this->timezone($row['fuso_horario'] ?? null));
            $hour = (int) $local->format('G');
            if ($hour < self::NIGHT_FIRST_HOUR || $hour >= self::NIGHT_LAST_HOUR) continue;
            $night = $local->modify('-1 day')->format('Y-m-d');
            $exists = $this->db->prepare('SELECT 1 FROM casa_noites WHERE membro_id = :member AND noite = :night');
            $exists->execute(['member' => $memberId, 'night' => $night]);
            if ($exists->fetchColumn()) continue;
            $this->db->prepare('INSERT INTO casa_noites (membro_id, noite, latitude, longitude)
                VALUES (:member, :night, :latitude, :longitude)')
                ->execute(['member' => $memberId, 'night' => $night,
                    'latitude' => round($row['latitude'], 4), 'longitude' => round($row['longitude'], 4)]);
            $recorded++;
        }
        $this->db->prepare('DELETE FROM casa_noites WHERE noite < :limit')
            ->execute(['limit' => gmdate('Y-m-d', $now - self::NIGHT_RETENTION_DAYS * 86400)]);
        return $recorded;
    }

    /** @return array{latitude: float, longitude: float, nights: int}|null */
    public function candidate(string $memberId, ?int $now = null): ?array {
        $now ??= time();
        $statement = $this->db->prepare('SELECT latitude, longitude FROM casa_noites
            WHERE membro_id = :member AND noite >= :since');
        $statement->execute(['member' => $memberId,
            'since' => gmdate('Y-m-d', $now - (self::NIGHT_WINDOW_DAYS + 1) * 86400)]);
        $nights = array_map(fn($row) => [(float) $row['latitude'], (float) $row['longitude']],
            $statement->fetchAll(PDO::FETCH_ASSOC));
        $best = [];
        foreach ($nights as $center) {
            $close = array_values(array_filter($nights, fn($night) =>
                self::distanceMetres($center[0], $center[1], $night[0], $night[1]) <= self::CANDIDATE_RADIUS));
            if (count($close) > count($best)) $best = $close;
        }
        if (count($best) < self::NIGHTS_NEEDED) return null;
        $latitudes = array_column($best, 0);
        $longitudes = array_column($best, 1);
        return ['latitude' => round(self::median($latitudes), 6), 'longitude' => round(self::median($longitudes), 6),
            'nights' => count($best)];
    }

    private function maybeAsk(string $memberId, float $latitude, float $longitude, ?float $accuracy, ?int $now): void {
        $now ??= time();
        if ($accuracy !== null && $accuracy > self::MAX_ACCURACY) return;
        $ask = $this->question($memberId);
        if ($ask !== null) {
            if (in_array($ask['estado'], ['never', 'done', 'asked'], true)) return;
            $askedAt = $ask['perguntada_em'] ? strtotime($ask['perguntada_em'] . ' UTC') : 0;
            if ((int) $ask['perguntas'] >= self::MAX_ASKS || $now - $askedAt < self::ASK_RETRY_DAYS * 86400) return;
        }
        $local = (new DateTimeImmutable('@' . $now))->setTimezone($this->timezone($this->memberTimezone($memberId)));
        $hour = (int) $local->format('G');
        if ($hour < self::ASK_FIRST_HOUR || $hour >= self::ASK_LAST_HOUR) return;
        $candidate = $this->candidate($memberId, $now);
        if ($candidate === null || self::distanceMetres($candidate['latitude'], $candidate['longitude'], $latitude, $longitude)
            > self::CANDIDATE_RADIUS) return;
        $asks = $ask === null ? 1 : (int) $ask['perguntas'] + 1;
        $parameters = ['member' => $memberId, 'asks' => $asks, 'now' => self::date($now),
            'latitude' => $candidate['latitude'], 'longitude' => $candidate['longitude']];
        $this->db->prepare($ask === null
            ? "INSERT INTO casa_pergunta (membro_id, estado, perguntas, perguntada_em, latitude, longitude)
                VALUES (:member, 'asked', :asks, :now, :latitude, :longitude)"
            : "UPDATE casa_pergunta SET estado = 'asked', perguntas = :asks, perguntada_em = :now,
                latitude = :latitude, longitude = :longitude WHERE membro_id = :member")->execute($parameters);
        $this->push?->enqueueHomeQuestion($memberId, 'home_ask:' . $memberId . ':' . $asks);
    }

    // ---------- Android: canal silencioso confirmado ----------

    public function confirmSilentChannel(string $platform, string $installationId, bool $ready, ?int $now = null): void {
        $installationId = strtolower(trim($installationId));
        if ($platform !== 'android' || !preg_match('/^[a-f0-9-]{36}$/D', $installationId)
            || !self::available($this->db)) return;
        $this->db->prepare('DELETE FROM casa_dispositivos WHERE plataforma = :platform AND instalacao_id = :installation')
            ->execute(['platform' => $platform, 'installation' => $installationId]);
        if (!$ready) return;
        $this->db->prepare('INSERT INTO casa_dispositivos (plataforma, instalacao_id, confirmado_em)
            VALUES (:platform, :installation, :now)')
            ->execute(['platform' => $platform, 'installation' => $installationId, 'now' => self::date($now)]);
    }

    /** iOS não precisa de canal; Android só com margot_home confirmado (senão tocaria). */
    public function deviceCanReceiveSilently(int $deviceId): bool {
        $statement = $this->db->prepare('SELECT plataforma, instalacao_id FROM push_dispositivos WHERE id = :id');
        $statement->execute(['id' => $deviceId]);
        $device = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$device) return false;
        if ($device['plataforma'] === 'ios') return true;
        if ($device['plataforma'] !== 'android' || !self::available($this->db)) return false;
        $statement = $this->db->prepare('SELECT 1 FROM casa_dispositivos WHERE plataforma = :platform
            AND instalacao_id = :installation');
        $statement->execute(['platform' => 'android', 'installation' => (string) $device['instalacao_id']]);
        return (bool) $statement->fetchColumn();
    }

    // ---------- Auxiliares ----------

    private function store(string $memberId, float $latitude, float $longitude, ?int $now): void {
        if (abs($latitude) > 90 || abs($longitude) > 180) throw new InvalidArgumentException('Coordenadas inválidas.');
        $existing = $this->home($memberId);
        $parameters = ['member' => $memberId, 'latitude' => round($latitude, 6), 'longitude' => round($longitude, 6),
            'now' => self::date($now)];
        if ($existing === null) {
            $this->db->prepare('INSERT INTO casa_membro (membro_id, latitude, longitude, raio_m, invisivel_em_casa,
                em_casa, visivel_ate_sair, criada_em, atualizada_em)
                VALUES (:member, :latitude, :longitude, ' . self::DEFAULT_RADIUS . ', 1, 0, 0, :now, :now2)')
                ->execute($parameters + ['now2' => self::date($now)]);
        } else {
            $this->db->prepare('UPDATE casa_membro SET latitude = :latitude, longitude = :longitude, em_casa = 0,
                em_casa_desde = NULL, visivel_ate_sair = 0, atualizada_em = :now WHERE membro_id = :member')
                ->execute($parameters);
        }
        $question = $this->question($memberId);
        $this->db->prepare($question === null
            ? "INSERT INTO casa_pergunta (membro_id, estado, perguntas) VALUES (:member, 'done', 0)"
            : "UPDATE casa_pergunta SET estado = 'done' WHERE membro_id = :member")->execute(['member' => $memberId]);
        $this->forgetNights($memberId);
    }

    private function forgetNights(string $memberId): void {
        $this->db->prepare('DELETE FROM casa_noites WHERE membro_id = :member')->execute(['member' => $memberId]);
    }

    private function home(string $memberId): ?array {
        $statement = $this->db->prepare('SELECT latitude, longitude, raio_m, invisivel_em_casa, em_casa,
            visivel_ate_sair, aviso_enviado_em FROM casa_membro WHERE membro_id = :member');
        $statement->execute(['member' => $memberId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    private function question(string $memberId): ?array {
        $statement = $this->db->prepare('SELECT estado, perguntas, perguntada_em, latitude, longitude
            FROM casa_pergunta WHERE membro_id = :member');
        $statement->execute(['member' => $memberId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /** @return array{latitude: float, longitude: float, accuracy: ?float}|null */
    private function currentPosition(string $memberId, int $maxAge, ?int $now): ?array {
        $now ??= time();
        $statement = $this->db->prepare('SELECT latitude, longitude, precisao_m, atualizada_em FROM localizacao_membro
            WHERE membro_id = :member AND localizacao_ativa = 1 AND latitude IS NOT NULL AND longitude IS NOT NULL');
        $statement->execute(['member' => $memberId]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        if (!$row) return null;
        $updated = strtotime((string) $row['atualizada_em'] . ' UTC');
        if ($updated === false || $now - $updated > $maxAge) {
            $presence = $this->validPresence($memberId, $now);
            return $presence;
        }
        return ['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude'],
            'accuracy' => $row['precisao_m'] === null ? null : (float) $row['precisao_m']];
    }

    private function validPresence(string $memberId, int $now): ?array {
        if (!LocationPresence::available($this->db)) return null;
        $statement = $this->db->prepare('SELECT latitude, longitude, raio_m FROM localizacao_presenca
            WHERE membro_id = :member AND valida_ate > :now');
        $statement->execute(['member' => $memberId, 'now' => self::date($now)]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return $row ? ['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude'],
            'accuracy' => (float) $row['raio_m']] : null;
    }

    /** Posições ainda válidas de quem não tem casa nem recusou a pergunta. */
    private function freshPositions(int $now): array {
        $statement = $this->db->prepare("SELECT lm.membro_id, lm.latitude, lm.longitude, lm.precisao_m, lm.atualizada_em
            FROM localizacao_membro lm
            WHERE lm.localizacao_ativa = 1 AND lm.latitude IS NOT NULL AND lm.longitude IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM casa_membro c
                  WHERE c.membro_id COLLATE utf8mb4_unicode_ci = lm.membro_id COLLATE utf8mb4_unicode_ci)
              AND NOT EXISTS (SELECT 1 FROM casa_pergunta p
                  WHERE p.membro_id COLLATE utf8mb4_unicode_ci = lm.membro_id COLLATE utf8mb4_unicode_ci
                  AND p.estado IN ('never', 'done'))");
        $statement->execute();
        $rows = [];
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $memberId = (string) $row['membro_id'];
            $updated = strtotime((string) $row['atualizada_em'] . ' UTC');
            $position = null;
            if ($updated !== false && $now - $updated <= self::SCAN_POSITION_MAX_AGE
                && ($row['precisao_m'] === null || (float) $row['precisao_m'] <= self::MAX_ACCURACY)) {
                $position = ['latitude' => (float) $row['latitude'], 'longitude' => (float) $row['longitude']];
            } else {
                $position = $this->validPresence($memberId, $now);
            }
            if ($position === null) continue;
            $rows[] = ['membro_id' => $memberId, 'latitude' => $position['latitude'],
                'longitude' => $position['longitude'], 'fuso_horario' => $this->memberTimezone($memberId)];
        }
        return $rows;
    }

    private function memberTimezone(string $memberId): ?string {
        try {
            $statement = $this->db->prepare('SELECT fuso_horario FROM preferencias_lembretes WHERE membro_id = :member');
            $statement->execute(['member' => $memberId]);
            $timezone = $statement->fetchColumn();
            return is_string($timezone) ? $timezone : null;
        } catch (Throwable) {
            return null;
        }
    }

    private function timezone(?string $name): DateTimeZone {
        // "UTC" é o valor por omissão antigo das preferências, não uma escolha: usa a hora de Portugal.
        if ($name === null || $name === '' || $name === 'UTC') $name = self::DEFAULT_TIMEZONE;
        try {
            return new DateTimeZone($name);
        } catch (Throwable) {
            return new DateTimeZone(self::DEFAULT_TIMEZONE);
        }
    }

    private static function median(array $values): float {
        sort($values);
        $count = count($values);
        $middle = intdiv($count, 2);
        return $count % 2 ? (float) $values[$middle] : ((float) $values[$middle - 1] + (float) $values[$middle]) / 2;
    }

    private static function date(?int $now): string {
        return gmdate('Y-m-d H:i:s', $now ?? time());
    }
}
