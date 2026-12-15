<?php
declare(strict_types=1);

// Sugestões e pesquisa de curso / profissão e escola / local de trabalho, como os gostos.
// Os valores novos só entram no catálogo quando a pessoa guarda o perfil.
if (strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')) !== 'GET') {
    header('Allow: GET');
    json_response(['success' => false, 'message' => 'Método não permitido.'], 405);
}

$tipo = trim((string) ($_GET['tipo'] ?? ''));

if (!App\CMS\Percurso::isType($tipo)) {
    json_response(['success' => false, 'message' => 'Tipo inválido.'], 422);
}

$percurso = $cms->getPercurso();

if (($_GET['sugestoes'] ?? '') === '1') {
    json_response($percurso->suggestions($tipo));
}

json_response($percurso->search($tipo, mb_substr((string) ($_GET['termo'] ?? ''), 0, 80, 'UTF-8')));
