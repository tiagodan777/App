<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;

/**
 * Latest native diagnostics per member and platform (permission level, battery exemption,
 * service state, last stop reason). Whitelisted scalar fields only; never coordinates or tokens.
 * Failures never affect location uploads.
 */
final class LocationDeviceStatus {
    private const FIELDS = [
        'platform' => 'string', 'app_version' => 'string', 'app_build' => 'string', 'os_version' => 'string',
        'manufacturer' => 'string', 'model' => 'string', 'permission' => 'string',
        'background_permission' => 'bool', 'precise' => 'bool', 'battery_optimization_exempt' => 'bool',
        'power_save' => 'bool', 'background_refresh' => 'string', 'service_running' => 'bool',
        'start_requested' => 'bool', 'notifications_enabled' => 'bool', 'last_event' => 'string',
        'last_event_at' => 'int',
    ];

    public function __construct(private PDO $db) {}

    /** @return array<string, string|int|bool>|null */
    public static function sanitize(mixed $device): ?array {
        if (!is_array($device)) return null;
        $clean = [];
        foreach (self::FIELDS as $key => $type) {
            if (!array_key_exists($key, $device)) continue;
            $value = $device[$key];
            if ($type === 'bool' && is_bool($value)) $clean[$key] = $value;
            elseif ($type === 'int' && is_int($value) && $value >= 0) $clean[$key] = $value;
            elseif ($type === 'string' && (is_string($value) || is_int($value))) {
                $text = preg_replace('/[^\p{L}\p{N} ._\-()\/]/u', '', (string) $value) ?? '';
                if ($text !== '') $clean[$key] = mb_substr($text, 0, 80);
            }
        }
        $platform = $clean['platform'] ?? '';
        return in_array($platform, ['ios', 'android'], true) ? $clean : null;
    }

    public function record(string $memberId, mixed $device): bool {
        $clean = self::sanitize($device);
        if ($clean === null || $memberId === '') return false;
        try {
            // REPLACE works on MySQL/MariaDB and on the SQLite test database.
            $statement = $this->db->prepare('REPLACE INTO localizacao_dispositivo_estado
                (membro_id, plataforma, dados, atualizado_em) VALUES (:member, :platform, :data, :at)');
            $statement->execute(['member' => $memberId, 'platform' => $clean['platform'],
                'data' => json_encode($clean, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                'at' => gmdate('Y-m-d H:i:s')]);
            return true;
        } catch (\Throwable $error) {
            // Missing table (migration not run yet) or DB hiccup: diagnostics are optional.
            error_log('[location-device-status] ' . get_class($error));
            return false;
        }
    }
}
