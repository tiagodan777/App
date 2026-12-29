<?php
declare(strict_types=1);

function responderPerfilIndisponivel($twig): never {
    http_response_code(404);

    header('Cache-Control: no-store, no-cache, must-revalidate');
    header('Pragma: no-cache');
    header('X-Robots-Tag: noindex, nofollow');
    header('Referrer-Policy: no-referrer');

    echo $twig->render('error-page.html', [
        'page_title' => 'Perfil indisponível',
        'heading' => 'Perfil indisponível',
        'message' => 'Não foi possível abrir este perfil.',
    ]);

    exit();
}

require_login($session);

header('Cache-Control: no-store, no-cache, must-revalidate');
header('Pragma: no-cache');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

if (strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    exit();
}

$viewerId = trim((string) ($session->id ?? ''));
$profileId = trim((string) ($id ?? ''));
$profileAccess = $cms->getProfileAccess();

if (!$profileAccess->canView($viewerId, $profileId)) {
    responderPerfilIndisponivel($twig);
}

$member = $cms->getMember()->get($profileId);

if (!$member) {
    responderPerfilIndisponivel($twig);
}

unset(
    $member['telefone'],
    $member['email'],
    $member['password']
);

try {
    $age = calcularIdade((string) ($member['nascimento'] ?? ''));
} catch (Throwable) {
    responderPerfilIndisponivel($twig);
}

if ($viewerId === $profileId) {
    // Fotos que ficaram por preparar voltam ao worker; a sessão acompanha a foto principal.
    if (array_filter(array_column($member['fotos'], 'pendente'))) {
        $cms->getImage()->resumeProfilePhotos($profileId);
    }

    try {
        $session->refreshProfilePhoto();
    } catch (Throwable $error) {
        error_log('[profile-session-photo] ' . $error->getMessage());
    }
}

$connected = $viewerId !== $profileId
    ? $cms->getMemberConnection()->areConnected($viewerId, $profileId)
    : false;

// Destaca os gostos parecidos com os do visitante; só saem marcadores, nunca os gostos dele.
$tasteAffinity = ['comuns' => 0, 'parecidos' => 0];
if ($viewerId !== $profileId && !empty($member['gostos'])) {
    $tasteAffinity = (new App\CMS\TasteAffinity())->compare(
        $member['gostos'],
        $cms->getMember()->tasteNames($viewerId)
    );
    $member['gostos'] = $tasteAffinity['gostos'];
}

echo $twig->render('profile.html', [
    'halloween_enabled' => (
        new App\CMS\HalloweenWardrobe()
    )->allowed($viewerId),
    'membro' => $member,
    'primeiro_gosto' => trim(
        (string) ($member['gostos'][0]['nome'] ?? '')
    ),
    'idade' => $age,
    'id' => $profileId,
    'ligados' => $connected,
    'gostos_comuns' => $tasteAffinity['comuns'],
    'gostos_parecidos' => $tasteAffinity['parecidos'],
    // Só quem já recebeu um Hey ou mensagem desta pessoa vê o convite para descer até aos gostos.
    'gostos_convite' => ($tasteAffinity['comuns'] + $tasteAffinity['parecidos']) > 0
        && $profileAccess->receivedContact($viewerId, $profileId),
    // Premir um gosto para perguntar com base nele: só nas contas de teste.
    'perguntar_gosto' => $viewerId !== $profileId && App\CMS\ProximityRollout::suggestionsEnabledFor($viewerId),
]);