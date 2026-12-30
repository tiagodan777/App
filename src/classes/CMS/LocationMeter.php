<?php
declare(strict_types=1);

namespace App\CMS;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use Throwable;

/**
 * Medidor diário: quem tem "Sempre" ligado está mesmo a enviar? Quantas pessoas pararam e quantas
 * voltaram sozinhas? Só lê o que os telemóveis já enviaram e escreve nas suas próprias tabelas;
 * nunca altera posições, presença, autorizações nem envios. Nunca guarda coordenadas.
 *
 * "Voltou sozinha" só é contado quando não há sinal de a app ter sido aberta. Na dúvida, conta
 * como "abriu a app", para a percentagem de recuperação nunca parecer melhor do que é.
 */
final class LocationMeter {
    /** Sem posição válida durante mais tempo do que isto = paragem. */
    public const STOPPED_AFTER = 1800;
    /** Falha do próprio medidor: depois dela espera, para não inventar paragens nem regressos. */
    private const GAP = 1500;
    private const MIN_INTERVAL = 300;
    private const OPENED_MARGIN = 600;
    private const LONG_STOPPED = 604800;
    private const REVIEW_DAYS = 7;
    private const RETENTION_DAYS = 90;
    private const TIMEZONE = 'Atlantic/Azores';

    private int $waitUntil = 0;
    private int $lastTick = 0;

    public function __construct(private PDO $db) {}

    /** Não fica em cache: o worker vive semanas e as tabelas podem ser criadas depois de arrancar. */
    public static function available(PDO $db): bool {
        try {
            foreach (['dia', 'paragens', 'estado'] as $table) {
                $db->query('SELECT 1 FROM localizacao_medidor_' . $table . ' LIMIT 1')->fetchAll();
            }
            return true;
        } catch (Throwable) {
            return false;
        }
    }

    /** Uma medição. Devolve quantas pessoas mediu, ou null se não era altura de medir. */
    public function tick(?int $now = null): ?int {
        $now ??= time();
        if (!self::available($this->db)) return null;
        $last = max($this->lastTick,
            self::epoch($this->db->query('SELECT MAX(visto_em) FROM localizacao_medidor_estado')->fetchColumn()));
        if ($last > 0 && $now - $last < self::MIN_INTERVAL) return null;
        if ($last > 0 && $now - $last > self::GAP && $this->waitUntil === 0) {
            // Se o servidor esteve em baixo, ninguém conseguiu enviar: dá tempo aos telemóveis.
            $this->waitUntil = $now + self::STOPPED_AFTER;
        }
        if ($now < $this->waitUntil) return null;
        $this->waitUntil = 0;

        $people = $this->people($now);
        $this->db->beginTransaction();
        try {
            $this->measure($people, $now);
            $this->db->commit();
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
        $this->lastTick = $now;
        return count($people);
    }

    /** @return array<string, array{platform: string, sending: bool, last: int, opened: int, foreground: bool, detail: string}> */
    private function people(int $now): array {
        // O aparelho mais recente de cada pessoa. O diagnóstico só é enviado ao abrir e fechar a app no ecrã.
        $devices = [];
        foreach ($this->rows('SELECT membro_id, plataforma, dados, atualizado_em FROM localizacao_dispositivo_estado') as $row) {
            $at = self::epoch($row['atualizado_em']);
            if ($at > ($devices[$row['membro_id']]['at'] ?? -1)) {
                $devices[$row['membro_id']] = ['at' => $at, 'platform' => (string) $row['plataforma'],
                    'data' => json_decode((string) $row['dados'], true) ?: []];
            }
        }
        $presence = [];
        if (LocationPresence::available($this->db)) {
            foreach ($this->rows('SELECT membro_id, valida_ate, atualizada_em FROM localizacao_presenca') as $row) {
                $presence[$row['membro_id']] = [self::epoch($row['valida_ate']), self::epoch($row['atualizada_em'])];
            }
        }
        $authorized = [];
        foreach ($this->rows("SELECT membro_id, validade FROM token WHERE proposito = 'background_location'") as $row) {
            if (self::epoch($row['validade']) > $now) $authorized[$row['membro_id']] = true;
        }
        $recovery = $this->recovery($now);

        $people = [];
        foreach ($this->rows('SELECT membro_id, localizacao_ativa, origem, atualizada_em FROM localizacao_membro
            WHERE latitude IS NOT NULL') as $row) {
            $id = (string) $row['membro_id'];
            $device = $devices[$id] ?? null;
            $position = self::epoch($row['atualizada_em']);
            // 1970 = terminou sessão. Só entra quem devia mesmo estar a enviar com a app fechada.
            if ($device === null || $position <= 86400 || !(int) $row['localizacao_ativa']
                || ($device['data']['background_permission'] ?? false) !== true) continue;
            [$validUntil, $confirmed] = $presence[$id] ?? [0, 0];
            $people[$id] = [
                'platform' => $device['platform'],
                'sending' => $now - $position <= self::STOPPED_AFTER || $validUntil > $now,
                'last' => max($position, $confirmed),
                'opened' => $device['at'],
                'foreground' => $row['origem'] === 'foreground',
                'detail' => self::detail($device, isset($authorized[$id]), $recovery === null ? null : ($recovery[$id] ?? 'sem registo')),
            ];
        }
        return $people;
    }

    /** Estado da pergunta silenciosa de cada iPhone; null se não for possível saber. */
    private function recovery(int $now): ?array {
        try {
            $result = [];
            foreach ($this->rows('SELECT membro_id, enabled, expires_at, failures, last_error FROM location_recovery_devices
                ORDER BY expires_at') as $row) {
                $result[$row['membro_id']] = match (true) {
                    (int) $row['expires_at'] <= $now => 'registo expirado',
                    !(int) $row['enabled'] => 'recusada pela Apple (' . $row['last_error'] . ')',
                    (string) $row['last_error'] !== '' => 'erro (' . $row['last_error'] . ')',
                    (int) $row['failures'] === 0 => 'ativa',
                    (int) $row['failures'] < 5 => 'sem resposta',
                    default => 'sem resposta há várias tentativas',
                };
            }
            return $result;
        } catch (Throwable) {
            return null;
        }
    }

    private static function detail(array $device, bool $authorized, ?string $recovery): string {
        $parts = [];
        if (!$authorized) $parts[] = 'autorização expirada ou apagada';
        if (($device['data']['precise'] ?? true) === false) $parts[] = 'localização exata desligada';
        if ($device['platform'] === 'ios') {
            $parts[] = 'pergunta silenciosa: ' . ($recovery ?? 'desconhecida');
        } else {
            $parts[] = ($device['data']['battery_optimization_exempt'] ?? false) === true
                ? 'bateria sem restrições' : 'bateria com restrições';
            if (isset($device['data']['last_event'])) $parts[] = 'último evento: ' . $device['data']['last_event'];
        }
        return mb_substr(implode('; ', $parts), 0, 190);
    }

    private function measure(array $people, int $now): void {
        $day = (new DateTimeImmutable('@' . $now))->setTimezone(new DateTimeZone(self::TIMEZONE));
        $today = $day->format('Y-m-d');
        $known = [];
        foreach ($this->rows('SELECT membro_id, visto_em FROM localizacao_medidor_estado') as $row) {
            $known[$row['membro_id']] = self::epoch($row['visto_em']);
        }
        $open = [];
        foreach ($this->rows('SELECT id, membro_id FROM localizacao_medidor_paragens WHERE voltou_em IS NULL') as $row) {
            $open[$row['membro_id']] = $row['id'];
        }
        $close = $this->db->prepare('UPDATE localizacao_medidor_paragens SET voltou_em = :at, como = :how WHERE id = :id');
        $describe = $this->db->prepare('UPDATE localizacao_medidor_paragens SET detalhe = :detail WHERE id = :id');
        $stop = $this->db->prepare('INSERT INTO localizacao_medidor_paragens
            (id, membro_id, plataforma, dia, parou_em, ja_parada, detalhe)
            VALUES (:id, :member, :platform, :day, :at, :already, :detail)');
        $state = $this->db->prepare('REPLACE INTO localizacao_medidor_estado (membro_id, plataforma, a_enviar, visto_em)
            VALUES (:member, :platform, :sending, :at)');
        $empty = ['people' => 0, 'active' => 0, 'sending' => 0, 'long' => 0];
        $totals = ['ios' => $empty, 'android' => $empty];

        foreach ($people as $id => $person) {
            $id = (string) $id;
            $long = !$person['sending'] && $now - $person['last'] > self::LONG_STOPPED;
            $total = &$totals[$person['platform']];
            $total['people']++;
            $total['active'] += $long ? 0 : 1;
            $total['sending'] += $person['sending'] ? 1 : 0;
            $total['long'] += $long ? 1 : 0;
            unset($total);
            if ($person['sending'] && isset($open[$id])) {
                $opened = $person['foreground'] || $person['opened'] >= ($known[$id] ?? 0) - self::OPENED_MARGIN;
                $close->execute(['at' => self::date($now), 'how' => $opened ? 'abriu_app' : 'sozinha', 'id' => $open[$id]]);
            } elseif (!$person['sending'] && isset($open[$id])) {
                $describe->execute(['detail' => $person['detail'], 'id' => $open[$id]]);
            } elseif (!$person['sending']) {
                $stop->execute(['id' => bin2hex(random_bytes(16)), 'member' => $id, 'platform' => $person['platform'],
                    'day' => $today, 'at' => self::date($person['last']), 'already' => isset($known[$id]) ? 0 : 1,
                    'detail' => $person['detail']]);
            }
            $state->execute(['member' => $id, 'platform' => $person['platform'],
                'sending' => $person['sending'] ? 1 : 0, 'at' => self::date($now)]);
        }
        // Terminou sessão, tirou "Sempre", desligou na Margot ou apagou a conta: deixa de ser medida.
        foreach (array_diff_key($open, $people) as $id) {
            $close->execute(['at' => self::date($now), 'how' => 'desligou', 'id' => $id]);
        }
        $forget = $this->db->prepare('DELETE FROM localizacao_medidor_estado WHERE membro_id = :member');
        foreach (array_keys(array_diff_key($known, $people)) as $id) $forget->execute(['member' => (string) $id]);

        foreach ($totals as $platform => $total) $this->addSample($today, $platform, $total);
        $this->review($day->modify('-' . self::REVIEW_DAYS . ' days')->format('Y-m-d'));
        $this->db->prepare('DELETE FROM localizacao_medidor_paragens WHERE voltou_em IS NOT NULL AND voltou_em < :limit')
            ->execute(['limit' => self::date($now - self::RETENTION_DAYS * 86400)]);
    }

    private function addSample(string $day, string $platform, array $total): void {
        $statement = $this->db->prepare('SELECT amostras, soma_pessoas, soma_ativas, soma_a_enviar
            FROM localizacao_medidor_dia WHERE dia = :day AND plataforma = :platform');
        $statement->execute(['day' => $day, 'platform' => $platform]);
        $row = $statement->fetch(PDO::FETCH_ASSOC)
            ?: ['amostras' => 0, 'soma_pessoas' => 0, 'soma_ativas' => 0, 'soma_a_enviar' => 0];
        $all = (int) $row['soma_pessoas'] + $total['people'];
        $active = (int) $row['soma_ativas'] + $total['active'];
        $sending = (int) $row['soma_a_enviar'] + $total['sending'];
        // As contagens de paragens são preenchidas logo a seguir por review().
        $this->db->prepare('REPLACE INTO localizacao_medidor_dia (dia, plataforma, pessoas, a_enviar_pct, a_enviar_ativas_pct,
                paradas_7_dias, amostras, soma_pessoas, soma_ativas, soma_a_enviar)
            VALUES (:day, :platform, :people, :pct, :active_pct, :long_stopped, :samples, :all_sum, :active_sum, :sending_sum)')
            ->execute(['day' => $day, 'platform' => $platform, 'people' => $total['people'],
                'pct' => self::percent($sending, $all), 'active_pct' => self::percent($sending, $active),
                'long_stopped' => $total['long'], 'samples' => (int) $row['amostras'] + 1,
                'all_sum' => $all, 'active_sum' => $active, 'sending_sum' => $sending]);
    }

    /** Quem parou num dia pode voltar nos seguintes: os últimos dias são sempre recontados. */
    private function review(string $since): void {
        $counts = [];
        $statement = $this->db->prepare('SELECT dia, plataforma, como, COUNT(*) AS total FROM localizacao_medidor_paragens
            WHERE dia >= :since AND ja_parada = 0 GROUP BY dia, plataforma, como');
        $statement->execute(['since' => $since]);
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $counts[$row['dia']][$row['plataforma']][$row['como'] ?? 'parada'] = (int) $row['total'];
        }
        $statement = $this->db->prepare('SELECT dia, plataforma FROM localizacao_medidor_dia WHERE dia >= :since');
        $statement->execute(['since' => $since]);
        $update = $this->db->prepare('UPDATE localizacao_medidor_dia SET pararam = :stopped, voltaram_sozinhas = :alone,
            voltaram_ao_abrir = :opened, desligaram = :disabled, continuam_paradas = :still, recuperacao_pct = :pct
            WHERE dia = :day AND plataforma = :platform');
        foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $count = $counts[$row['dia']][$row['plataforma']] ?? [];
            $stopped = array_sum($count);
            $disabled = $count['desligou'] ?? 0;
            $alone = $count['sozinha'] ?? 0;
            $update->execute(['stopped' => $stopped, 'alone' => $alone, 'opened' => $count['abriu_app'] ?? 0,
                'disabled' => $disabled, 'still' => $count['parada'] ?? 0,
                'pct' => self::percent($alone, $stopped - $disabled),
                'day' => $row['dia'], 'platform' => $row['plataforma']]);
        }
    }

    private function rows(string $sql): array {
        return $this->db->query($sql)->fetchAll(PDO::FETCH_ASSOC);
    }

    private static function percent(int $part, int $whole): ?float {
        return $whole > 0 ? round($part * 100 / $whole, 1) : null;
    }

    private static function epoch(mixed $value): int {
        return is_string($value) && $value !== '' ? (int) strtotime($value . ' UTC') : 0;
    }

    private static function date(int $epoch): string {
        return gmdate('Y-m-d H:i:s', $epoch);
    }
}
