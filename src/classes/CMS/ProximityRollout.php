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

    private static function settings(): array {
        if (self::$settings === null) {
            $file = dirname(__DIR__, 3) . '/config/proximity.php';
            $loaded = is_file($file) ? require $file : [];
            self::$settings = is_array($loaded) ? $loaded : [];
        }
        return self::$settings;
    }
}
