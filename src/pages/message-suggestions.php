<?php
declare(strict_types=1);

use App\CMS\Locale;
use App\CMS\MessageSuggestions;
use App\CMS\ProximityRollout;

// Mensagens sugeridas no mini menu. Quem não é conta de teste recebe a mesma página
// que qualquer endereço que não existe.
$viewerId = trim((string) ($session->id ?? ''));
if (!ProximityRollout::suggestionsEnabledFor($viewerId)) {
    require APP_ROOT . '/src/pages/error-page.php';
    return;
}
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    header('Allow: GET');
    json_response(['success' => false], 405);
}
limitarRota('message-suggestions', chaveLimiteRequisicoes($viewerId), 120, 5 * 60);
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();

$targetId = trim((string) ($id ?? ''));
$language = in_array($_GET['lang'] ?? null, ['pt', 'en'], true) ? $_GET['lang'] : Locale::current();
try {
    // As mesmas regras de quem pode ver o perfil: distância, idade, bloqueios.
    if ($targetId === $viewerId || !$cms->getProfileAccess()->canView($viewerId, $targetId)) {
        json_response(['success' => false, 'message' => 'Perfil indisponível.'], 404);
    }
    $suggestions = new MessageSuggestions($cms->getDatabase());
    // Um gosto premido no perfil: perguntas só sobre ele.
    if (is_string($_GET['gosto'] ?? null)) {
        json_response(['success' => true, 'questions' => $suggestions->forTaste($viewerId, $targetId, $_GET['gosto'], $language)]);
    }
    json_response([
        'success' => true,
        'suggestions' => $suggestions->forPair($viewerId, $targetId, $language),
        'tastes' => count($cms->getMember()->tasteNames($targetId)),
    ]);
} catch (Throwable $error) {
    error_log('[message-suggestions] ' . get_class($error));
    json_response(['success' => false], 500);
}
