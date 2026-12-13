<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;
use Throwable;

/**
 * Regras de proximidade para mensagens e Heys entre pessoas que não estão ligadas.
 *
 * - Dentro do raio: até haver resposta, no máximo 2 mensagens e 2 Heys.
 * - Fora do raio, só quem recebeu o último Hey ou mensagem pode responder. O primeiro envio
 *   cria um pedido "pendente"; até a outra pessoa decidir, quem pediu envia no máximo
 *   2 mensagens e 2 Heys à distância. Conta o último contacto e não o primeiro de sempre,
 *   porque um par pode ter conversas antigas (ou mensagens apagadas).
 * - Quem tem um pedido por decidir não envia à distância: decide no cartão.
 * - Aceitar cria uma ligação (o mesmo efeito do "conectar"). Recusar não bloqueia nada:
 *   voltam a valer as regras normais, e um envio dentro do raio apaga a recusa.
 *
 * Os pares ligados não passam por aqui: quem chama já os deixa passar.
 */
final class ConversationContinuation {
    public const LIMIT = 2;

    public const MESSAGE_OUT_OF_RADIUS = 'Para continuar a conversar, têm de estar perto um do outro ou estar ligados na Margot.';
    public const HEY_OUT_OF_RADIUS = 'Esta pessoa já não está dentro do raio disponível.';
    public const DECLINED = 'Já não estão perto. Só poderão voltar a conversar quando voltarem a estar próximos.';
    public const MESSAGE_LIMIT = 'Já enviaste duas mensagens. Quando a outra pessoa responder ou te enviar um Hey, podes continuar.';
    public const HEY_LIMIT = 'Já enviaste dois Heys. Quando a outra pessoa responder, podes continuar.';
    public const MESSAGE_WAITING = 'Já enviaste duas mensagens. Podes continuar quando a outra pessoa aceitar ou quando voltarem a estar perto.';
    public const HEY_WAITING = 'Já enviaste dois Heys. Podes continuar quando a outra pessoa aceitar ou quando voltarem a estar perto.';
    public const DECIDE_FIRST = 'Esta pessoa quer continuar a conversa à distância. Aceita o pedido no chat para poderem continuar.';

    /** @var array<int, bool> */
    private static array $available = [];

    public function __construct(private PDO $db) {
    }

    /** Sem a tabela (antes da migração), valem as regras antigas: fora do raio não se envia. */
    public static function available(PDO $db): bool {
        $key = spl_object_id($db);
        if (!array_key_exists($key, self::$available)) {
            try {
                $db->query('SELECT 1 FROM conversas_continuacao LIMIT 1');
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
     * @return array{allowed: bool, status: int, reason: string, message: string}
     */
    public function check(string $senderId, string $recipientId, string $kind, bool $inRadius): array {
        $hey = $this->kind($kind) === 'hey';
        if ($inRadius) {
            if (!$this->hasReceived($senderId, $recipientId)
                && $this->countSent($senderId, $recipientId, $hey) >= self::LIMIT) {
                return $this->deny(429, 'initiator_limit', $hey ? self::HEY_LIMIT : self::MESSAGE_LIMIT);
            }
            return $this->allow();
        }
        $outOfRadius = $this->deny(403, 'out_of_radius', $hey ? self::HEY_OUT_OF_RADIUS : self::MESSAGE_OUT_OF_RADIUS);
        if (!self::available($this->db)) return $outOfRadius;
        $row = $this->row($senderId, $recipientId);
        if ($row !== null && $row['estado'] === 'recusada') {
            return $this->deny(403, 'declined', self::DECLINED);
        }
        if ($row !== null && $row['estado'] === 'pendente') {
            if ($row['pedido_por_id'] !== $senderId) {
                return $this->deny(403, 'decide_first', self::DECIDE_FIRST);
            }
            if ((int) $row[$hey ? 'heys_enviados' : 'mensagens_enviadas'] >= self::LIMIT) {
                return $this->deny(429, 'waiting', $hey ? self::HEY_WAITING : self::MESSAGE_WAITING);
            }
            return $this->allow();
        }
        // Sem pedido em curso: só responde quem recebeu o último contacto.
        if ($this->lastSenderId($senderId, $recipientId) !== $recipientId) {
            return $outOfRadius;
        }
        return $this->allow();
    }

    /** Regista um envio já autorizado por check(). Devolve true se criou um pedido novo. */
    public function recordSent(string $senderId, string $recipientId, string $kind, bool $inRadius): bool {
        if (!self::available($this->db)) return false;
        [$a, $b] = $this->pair($senderId, $recipientId);
        if ($inRadius) {
            $this->db->prepare("DELETE FROM conversas_continuacao
                WHERE membro_a_id = :a AND membro_b_id = :b AND estado = 'recusada'")
                ->execute(['a' => $a, 'b' => $b]);
            return false;
        }
        $column = $this->kind($kind) === 'hey' ? 'heys_enviados' : 'mensagens_enviadas';
        $row = $this->row($senderId, $recipientId);
        if ($row !== null && $row['estado'] === 'pendente' && $row['pedido_por_id'] === $senderId) {
            $this->db->prepare("UPDATE conversas_continuacao SET {$column} = {$column} + 1
                WHERE membro_a_id = :a AND membro_b_id = :b")
                ->execute(['a' => $a, 'b' => $b]);
            return false;
        }
        $values = [
            'a' => $a, 'b' => $b, 'initiator' => $recipientId, 'requester' => $senderId,
            'messages' => $column === 'mensagens_enviadas' ? 1 : 0,
            'heys' => $column === 'heys_enviados' ? 1 : 0,
            'now' => gmdate('Y-m-d H:i:s')
        ];
        if ($row === null) {
            $this->db->prepare("INSERT INTO conversas_continuacao
                ( membro_a_id, membro_b_id, iniciador_id, pedido_por_id, estado, mensagens_enviadas, heys_enviados,
                criada_em, respondida_em )
                VALUES ( :a, :b, :initiator, :requester, 'pendente', :messages, :heys, :now, NULL )")
                ->execute($values);
        } else {
            $this->db->prepare("UPDATE conversas_continuacao
                SET iniciador_id = :initiator, pedido_por_id = :requester, estado = 'pendente',
                mensagens_enviadas = :messages, heys_enviados = :heys, criada_em = :now, respondida_em = NULL
                WHERE membro_a_id = :a AND membro_b_id = :b")
                ->execute($values);
        }
        return true;
    }

    /** O cartão só aparece a quem iniciou, enquanto o pedido estiver pendente. */
    public function pendingFor(string $viewerId, string $otherId): bool {
        if (!self::available($this->db)) return false;
        $row = $this->row($viewerId, $otherId);
        return $row !== null && $row['estado'] === 'pendente' && $row['iniciador_id'] === $viewerId;
    }

    public function accept(string $viewerId, string $otherId): bool {
        if (!$this->decide($viewerId, $otherId, 'aceite')) return false;
        (new MemberConnection($this->db))->connect($viewerId, $otherId);
        return true;
    }

    public function decline(string $viewerId, string $otherId): bool {
        return $this->decide($viewerId, $otherId, 'recusada');
    }

    private function decide(string $viewerId, string $otherId, string $state): bool {
        if (!self::available($this->db)) return false;
        [$a, $b] = $this->pair($viewerId, $otherId);
        $statement = $this->db->prepare("UPDATE conversas_continuacao
            SET estado = :state, respondida_em = :now
            WHERE membro_a_id = :a AND membro_b_id = :b AND iniciador_id = :viewer AND estado = 'pendente'");
        $statement->execute(['state' => $state, 'now' => gmdate('Y-m-d H:i:s'), 'a' => $a, 'b' => $b, 'viewer' => $viewerId]);
        return $statement->rowCount() > 0;
    }

    /** Quem enviou o último Hey ou mensagem do par; null se ainda não houve contacto. */
    public function lastSenderId(string $firstId, string $secondId): ?string {
        $params = ['a1' => $firstId, 'b1' => $secondId, 'b2' => $secondId, 'a2' => $firstId];
        $pairSql = '( emissor_id = :a1 AND destinatario_id = :b1 ) OR ( emissor_id = :b2 AND destinatario_id = :a2 )';
        $last = null;
        foreach ([
            "SELECT emissor_id, criada_em FROM mensagens_chat WHERE {$pairSql} ORDER BY criada_em DESC, id DESC LIMIT 1",
            "SELECT emissor_id, criada_em FROM notificacao WHERE tipo = 'hey' AND ( {$pairSql} ) ORDER BY criada_em DESC, id DESC LIMIT 1"
        ] as $sql) {
            $statement = $this->db->prepare($sql);
            $statement->execute($params);
            $row = $statement->fetch(PDO::FETCH_ASSOC);
            if ($row && ($last === null || strcmp((string) $row['criada_em'], (string) $last['criada_em']) > 0)) {
                $last = $row;
            }
        }
        return $last === null ? null : (string) $last['emissor_id'];
    }

    private function hasReceived(string $memberId, string $otherId): bool {
        foreach ([
            'SELECT 1 FROM mensagens_chat WHERE emissor_id = :other AND destinatario_id = :me LIMIT 1',
            "SELECT 1 FROM notificacao WHERE tipo = 'hey' AND emissor_id = :other AND destinatario_id = :me LIMIT 1"
        ] as $sql) {
            $statement = $this->db->prepare($sql);
            $statement->execute(['other' => $otherId, 'me' => $memberId]);
            if ($statement->fetchColumn()) return true;
        }
        return false;
    }

    private function countSent(string $senderId, string $recipientId, bool $hey): int {
        $statement = $this->db->prepare($hey
            ? "SELECT COUNT(*) FROM notificacao WHERE tipo = 'hey' AND emissor_id = :me AND destinatario_id = :other"
            : 'SELECT COUNT(*) FROM mensagens_chat WHERE emissor_id = :me AND destinatario_id = :other');
        $statement->execute(['me' => $senderId, 'other' => $recipientId]);
        return (int) $statement->fetchColumn();
    }

    /** @return array<string, mixed>|null */
    private function row(string $firstId, string $secondId): ?array {
        [$a, $b] = $this->pair($firstId, $secondId);
        $statement = $this->db->prepare('SELECT iniciador_id, pedido_por_id, estado, mensagens_enviadas, heys_enviados
            FROM conversas_continuacao
            WHERE membro_a_id = :a AND membro_b_id = :b
            LIMIT 1');
        $statement->execute(['a' => $a, 'b' => $b]);
        $row = $statement->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    private function pair(string $firstId, string $secondId): array {
        $firstId = trim($firstId);
        $secondId = trim($secondId);
        return strcmp($firstId, $secondId) <= 0 ? [$firstId, $secondId] : [$secondId, $firstId];
    }

    private function kind(string $kind): string {
        return $kind === 'hey' ? 'hey' : 'message';
    }

    private function allow(): array {
        return ['allowed' => true, 'status' => 200, 'reason' => '', 'message' => ''];
    }

    private function deny(int $status, string $reason, string $message): array {
        return ['allowed' => false, 'status' => $status, 'reason' => $reason, 'message' => $message];
    }
}
