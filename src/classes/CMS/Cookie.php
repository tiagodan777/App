<?php
declare(strict_types=1);

namespace App\CMS;

use RuntimeException;
use Throwable;

class Cookie {
    private const NOME = 'token';
    // Um ano sem abrir a Margot. Cada regresso volta a contar do início (renew).
    private const DURACAO = 31536000;
    private Token $tokens;
    public string $token;

    public function __construct(Database $db) {
        $this->tokens = new Token($db);
        $this->token = trim((string) ($_COOKIE[self::NOME] ?? ''));
    }

    public function create(array $member): string {
        $membroId = trim((string) ($member['id'] ?? ''));
        if ($membroId === '') {
            throw new RuntimeException('Não foi possível criar o cookie de sessão.');
        }
        if ($this->token !== '') {
            $this->tokens->delete($this->token);
        }
        $token = $this->tokens->create($membroId, 'stay_logged_id', self::DURACAO);
        if (!$this->guardar($token, time() + self::DURACAO)) {
            $this->tokens->delete($token);
            throw new RuntimeException('Não foi possível guardar o cookie de sessão.');
        }
        $this->token = $token;
        return $token;
    }

    // Quem volta à app fica com a sessão prolongada. O token é o mesmo, por isso pedidos em paralelo não se atrapalham.
    public function renew(): void {
        try {
            if ($this->token !== '' && $this->tokens->extend($this->token, 'stay_logged_id', self::DURACAO)) {
                $this->guardar($this->token, time() + self::DURACAO);
            }
        } catch (Throwable $error) {
            // A pessoa já entrou: se falhar, mantém-se a validade que tinha.
            error_log('[session-renew] ' . $error->getMessage());
        }
    }

    public function delete(): void {
        try {
            if ($this->token !== '') {
                $this->tokens->delete($this->token);
            }
        } finally {
            $this->guardar('', time() - 3600);
            $this->token = '';
            unset($_COOKIE[self::NOME]);
        }
    }

    private function guardar(string $valor, int $validade): bool {
        return setcookie(self::NOME, $valor, [
            'expires' => $validade,
            'path' => '/',
            'secure' => true,
            'httponly' => true,
            'samesite' => 'Lax'
        ]);
    }
}
