<?php
declare(strict_types=1);

namespace App\CMS;

/** Decide, por par de membros, se as regras de proximidade v2 estão ativas. */
final class ProximityRollout {
    private static ?array $settings = null;

    /** Só para testes: injeta configuração; null volta a ler o ficheiro. */
    public static function configure(?array $settings): void {
        self::$settings = $settings;
    }

    public static function mode(): string {
        $env = strtolower(trim((string) (getenv('MARGOT_PROXIMITY_V2') ?: '')));
        $mode = $env !== '' ? $env : strtolower((string) (self::settings()['v2'] ?? 'off'));
        return in_array($mode, ['off', 'testers', 'all'], true) ? $mode : 'off';
    }

    public static function enabledFor(string $first, string $second): bool {
        $mode = self::mode();
        if ($mode === 'all') return true;
        if ($mode !== 'testers') return false;
        $testers = self::settings()['testers'] ?? [];
        return in_array($first, $testers, true) || in_array($second, $testers, true);
    }

    /** Presença "parado" (LocationPresence): por membro, não por par. */
    public static function presenceMode(): string {
        $env = strtolower(trim((string) (getenv('MARGOT_PRESENCE') ?: '')));
        $mode = $env !== '' ? $env : strtolower((string) (self::settings()['presence'] ?? 'off'));
        return in_array($mode, ['off', 'testers', 'all'], true) ? $mode : 'off';
    }

    public static function presenceEnabledFor(string $member): bool {
        $mode = self::presenceMode();
        if ($mode === 'all') return true;
        return $mode === 'testers' && in_array($member, self::settings()['testers'] ?? [], true);
    }

    /** "Casa" (HomeLocation): por membro. Variável de ambiente MARGOT_HOME tem prioridade. */
    public static function homeMode(): string {
        $env = strtolower(trim((string) (getenv('MARGOT_HOME') ?: '')));
        $mode = $env !== '' ? $env : strtolower((string) (self::settings()['home'] ?? 'off'));
        return in_array($mode, ['off', 'testers', 'all'], true) ? $mode : 'off';
    }

    public static function homeEnabledFor(string $member): bool {
        $mode = self::homeMode();
        if ($mode === 'all') return true;
        return $mode === 'testers' && in_array($member, self::settings()['testers'] ?? [], true);
    }

    /**
     * Mensagens sugeridas no mini menu (MessageSuggestions): por quem escreve, nunca por quem recebe.
     * Variável de ambiente MARGOT_SUGGESTIONS tem prioridade.
     */
    public static function suggestionsMode(): string {
        $env = strtolower(trim((string) (getenv('MARGOT_SUGGESTIONS') ?: '')));
        $mode = $env !== '' ? $env : strtolower((string) (self::settings()['suggestions'] ?? 'off'));
        return in_array($mode, ['off', 'testers', 'all'], true) ? $mode : 'off';
    }

    public static function suggestionsEnabledFor(string $member): bool {
        if ($member === '') return false;
        $mode = self::suggestionsMode();
        if ($mode === 'all') return true;
        return $mode === 'testers' && in_array($member, self::settings()['testers'] ?? [], true);
    }

    public static function presenceMaxTtl(): int {
        $ttl = (int) (self::settings()['presence_max_ttl'] ?? 3600);
        return max(LocationPresence::MIN_TTL, min(4 * 3600, $ttl));
    }

    private static function settings(): array {
        if (self::$settings === null) {
            $file = dirname(__DIR__, 3) . '/config/proximity.php';
            $loaded = is_file($file) ? require $file : [];
            self::$settings = is_array($loaded) ? $loaded : [];
        }
        return self::$settings;
    }
}
