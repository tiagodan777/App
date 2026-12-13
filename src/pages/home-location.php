<?php
declare(strict_types=1);

// "Casa". A sessão e o CSRF são validados antes deste ficheiro por request-guards.php.
// Nunca devolve coordenadas: a casa não sai do servidor, nem para o próprio.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    json_response(['success' => false], 405);
}
$member = trim((string) ($session->id ?? ''));
if ($member === '') json_response(['success' => false, 'reason' => 'session_expired'], 401);
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
try {
    $data = json_decode((string) file_get_contents('php://input'), true, 8, JSON_THROW_ON_ERROR);
} catch (JsonException) {
    json_response(['success' => false, 'reason' => 'invalid_request'], 400);
}
$action = is_array($data) && is_string($data['action'] ?? null) ? $data['action'] : '';
$actions = ['status', 'save_suggestion', 'save_current', 'delete', 'radius', 'invisible_at_home',
    'visible_until_leaving', 'ask_later', 'ask_never', 'test_push'];
if (!in_array($action, $actions, true)) json_response(['success' => false, 'reason' => 'invalid_request'], 400);
try {
    $home = new App\CMS\HomeLocation($cms->getDatabase(), $cms->getPushNotification());
    if (!$home->enabledFor($member)) {
        json_response(['success' => $action === 'status', 'reason' => 'unavailable', 'home' => $home->status($member)],
            $action === 'status' ? 200 : 404);
    }
    $done = true;
    $reason = null;
    switch ($action) {
        case 'save_suggestion':
            $done = $home->saveSuggestion($member);
            break;
        case 'save_current':
            $done = $home->saveCurrent($member);
            $reason = $done ? null : 'no_recent_location';
            break;
        case 'delete':
            $home->delete($member);
            break;
        case 'radius':
            if (!is_int($data['radius_m'] ?? null) || !in_array($data['radius_m'], App\CMS\HomeLocation::RADII, true)) {
                json_response(['success' => false, 'reason' => 'invalid_request'], 400);
            }
            $done = $home->setRadius($member, $data['radius_m']);
            break;
        case 'invisible_at_home':
            if (!is_bool($data['value'] ?? null)) json_response(['success' => false, 'reason' => 'invalid_request'], 400);
            $done = $home->setInvisibleAtHome($member, $data['value']);
            break;
        case 'visible_until_leaving':
            if (!is_bool($data['value'] ?? null)) json_response(['success' => false, 'reason' => 'invalid_request'], 400);
            $done = $home->setVisibleUntilLeaving($member, $data['value']);
            break;
        case 'ask_later':
        case 'ask_never':
            $done = $home->answerQuestion($member, $action === 'ask_later' ? 'later' : 'never');
            break;
        case 'test_push':
            // Só para o próprio: as duas notificações reais, 15 s depois (para dar tempo de fechar a app).
            limitarRota('home-test-push', chaveLimiteRequisicoes($member), 6, 60 * 60);
            $key = bin2hex(random_bytes(6));
            $push = $cms->getPushNotification();
            $queued = $push->enqueueHomeQuestion($member, 'home_ask:test:' . $key, 15, true)
                + $push->enqueueHomeNotice($member, 'home:test:' . $key, 25, true);
            $done = $queued > 0;
            $reason = $done ? null : 'no_push_device';
            break;
    }
    json_response(['success' => $done, 'reason' => $reason, 'home' => $home->status($member)], $done ? 200 : 409);
} catch (InvalidArgumentException) {
    json_response(['success' => false, 'reason' => 'invalid_request'], 400);
} catch (Throwable $error) {
    error_log('[home-location] ' . get_class($error));
    json_response(['success' => false, 'reason' => 'unavailable'], 503);
}
