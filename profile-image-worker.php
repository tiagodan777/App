<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Acesso negado.');
}
require_once __DIR__ . '/src/bootstrap.php';
$membroId = trim((string) ($argv[1] ?? ''));
$uuidValido = preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $membroId);
if (!$uuidValido) {
    fwrite(STDERR, "ID de membro inválido.\n");
    exit(1);
}
try {
    // Prepara todas as fotos pendentes do membro, por ordem. Se o pedido de edição ou outro worker
    // já as estiver a preparar, espera pela vez; volta a ler até não haver fotos novas por preparar.
    $pendentes = $cms->getImage()->processPendingProfilePhotos($membroId);
    if ($pendentes > 0) {
        error_log(sprintf('Ficaram %d fotos pendentes do membro %s.', $pendentes, $membroId));
    }
    exit(0);
} catch (Throwable $erro) {
    error_log('Erro geral no worker de fotos de perfil: ' . $erro->getMessage());
    fwrite(STDERR, $erro->getMessage() . PHP_EOL);
    exit(1);
}
