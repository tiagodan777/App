<?php
declare(strict_types=1);

// Versão da app instalada (app-version.js). O CSRF é validado antes por request-guards.php.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    json_response(['success' => false], 405);
}
$member = trim((string) ($session->id ?? ''));
if ($member === '') json_response(['success' => false, 'reason' => 'session_expired'], 401);
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
$data = json_decode((string) file_get_contents('php://input'), true, 4);
$platform = is_array($data) ? ($data['platform'] ?? null) : null;
$version = is_array($data) ? ($data['version'] ?? null) : null;
$build = is_array($data) ? ($data['build'] ?? null) : null;
if (!App\CMS\AppVersions::valid($platform, $version, $build)) {
    json_response(['success' => false, 'reason' => 'invalid_request'], 400);
}
$db = $cms->getDatabase();
// Antes de a tabela existir: responde sem erro e a app volta a tentar noutra abertura.
if (!App\CMS\AppVersions::available($db)) json_response(['success' => false, 'reason' => 'unavailable']);
try {
    (new App\CMS\AppVersions($db))->record($member, $platform, $version, $build);
    json_response(['success' => true]);
} catch (Throwable $error) {
    error_log('[app-version] ' . get_class($error));
    json_response(['success' => false, 'reason' => 'server_error'], 500);
}
