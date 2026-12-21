<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;
use Throwable;

/** Última versão da app com que cada membro abriu a Margot, uma linha por plataforma. */
final class AppVersions {
    public function __construct(private PDO $db) {}

    public static function available(PDO $db): bool {
        try {
            $db->query('SELECT 1 FROM versoes_app LIMIT 1');
            return true;
        } catch (Throwable) {
            return false;
        }
    }

    public static function valid(mixed $platform, mixed $version, mixed $build): bool {
        return in_array($platform, ['ios', 'android'], true)
            && is_string($version) && preg_match('/^\d{1,5}(?:\.\d{1,5}){0,4}$/D', $version) === 1
            && is_string($build) && preg_match('/^\d{1,10}(?:\.\d{1,5}){0,2}$/D', $build) === 1
            && strlen($build) <= 16;
    }

    public function record(string $member, string $platform, string $version, string $build): void {
        $this->db->prepare('REPLACE INTO versoes_app (membro_id, plataforma, versao, build, atualizado_em)
            VALUES (:member, :platform, :version, :build, :at)')->execute([
            'member' => $member, 'platform' => $platform, 'version' => $version, 'build' => $build,
            'at' => gmdate('Y-m-d H:i:s'),
        ]);
    }
}
