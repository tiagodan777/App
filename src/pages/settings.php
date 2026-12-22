<?php
$data = [];
require_login($session);
$data['membro_id'] = $session->id;
try {
    // A miniatura do perfil usa a foto principal atual, mesmo que tenha mudado noutro aparelho.
    $session->refreshProfilePhoto();
} catch (Throwable $error) {
    error_log('[settings-session-photo] ' . $error->getMessage());
}
echo $twig->render('settings.html', $data);
