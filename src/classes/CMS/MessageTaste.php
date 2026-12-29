<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;
use Throwable;

/*
 * O gosto que deu origem a uma mensagem ("perguntou-te com base no teu gosto: Padel").
 * Fica numa tabela à parte (database/message-taste.sql). Sem ela, ou para quem não é conta de teste,
 * a mensagem é uma mensagem normal. Uma falha aqui nunca pode impedir uma mensagem de ser enviada ou lida.
 */
final class MessageTaste {
    public const TASTE = 'gosto';
    public const BIO = 'descricao';

    /** @var array<int, bool> */
    private static array $available = [];

    public function __construct(private PDO $db) {
    }

    public static function available(PDO $db): bool {
        $key = spl_object_id($db);
        if (!array_key_exists($key, self::$available)) {
            try {
                $db->query('SELECT 1 FROM mensagens_gosto LIMIT 1');
                self::$available[$key] = true;
            } catch (Throwable) {
                self::$available[$key] = false;
            }
        }
        return self::$available[$key];
    }

    /** Só para testes. */
    public static function resetAvailability(): void { self::$available = []; }

    /** Quem vê o contexto, tanto nas mensagens que envia como nas que recebe. */
    public static function visibleTo(string $memberId): bool {
        return ProximityRollout::suggestionsEnabledFor($memberId);
    }

    /** $name já foi confirmado por MessageSuggestions::confirm. */
    public function save(int $messageId, string $name, string $source): bool {
        if ($messageId < 1 || $name === '' || !self::available($this->db)) return false;
        return $this->db->prepare('INSERT INTO mensagens_gosto (mensagem_id, gosto, origem) VALUES (:message, :name, :source)')
            ->execute(['message' => $messageId, 'name' => $name, 'source' => $source === self::BIO ? self::BIO : self::TASTE]);
    }

    public function delete(int $messageId): void {
        try {
            if (!self::available($this->db)) return;
            $this->db->prepare('DELETE FROM mensagens_gosto WHERE mensagem_id = :message')->execute(['message' => $messageId]);
        } catch (Throwable $error) {
            error_log('[message-taste] ' . $error->getMessage());
        }
    }

    /**
     * Junta 'taste' => ['name' => ..., 'source' => gosto|descricao] às mensagens que têm contexto.
     *
     * @param array<int, array> $messages
     */
    public function attach(array $messages, string $viewerId): array {
        if ($messages === [] || !self::visibleTo($viewerId)) return $messages;
        try {
            if (!self::available($this->db)) return $messages;
            $ids = array_values(array_unique(array_map(static fn (array $message) => (int) ($message['id'] ?? 0), $messages)));
            $statement = $this->db->prepare('SELECT mensagem_id, gosto, origem FROM mensagens_gosto WHERE mensagem_id IN ('
                . implode(',', $ids) . ')');
            $statement->execute();
            $tastes = [];
            foreach ($statement->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $tastes[(int) $row['mensagem_id']] = ['name' => (string) $row['gosto'], 'source' => (string) $row['origem']];
            }
            foreach ($messages as &$message) {
                if (isset($tastes[(int) $message['id']])) $message['taste'] = $tastes[(int) $message['id']];
            }
            unset($message);
        } catch (Throwable $error) {
            error_log('[message-taste] ' . $error->getMessage());
        }
        return $messages;
    }
}
