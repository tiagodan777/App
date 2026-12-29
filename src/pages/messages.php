<?php
declare(strict_types=1);

$messages = $cms->getMessage();
$access = $cms->getMessageAccess();
$continuation = new App\CMS\ConversationContinuation($cms->getDatabase());
$membroId = trim((string) ($session->id ?? ''));
$outroId = trim((string) ($id ?? ''));
$api = trim((string) ($_GET['api'] ?? ''));
$metodo = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$json = $api !== '' || $metodo === 'POST';

function conversaIndisponivel($twig, bool $json): never {
    if ($json) {
        json_response([
            'success' => false,
            'message' => 'Esta conversa não está disponível.'
        ], 404);
    }

    http_response_code(404);
    header('Cache-Control: no-store, no-cache, must-revalidate');
    header('X-Robots-Tag: noindex, nofollow');
    header('Referrer-Policy: no-referrer');

    echo $twig->render('error-page.html', [
        'message' => 'Esta conversa não está disponível.'
    ]);

    exit();
}

if ($membroId === '') {
    if ($json) {
        json_response([
            'success' => false,
            'message' => 'A sessão terminou.'
        ], 401);
    }

    redirect(DOC_ROOT . 'login');
}

if (!in_array($metodo, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');

    json_response([
        'success' => false,
        'message' => 'Método não permitido.'
    ], 405);
}

try {
    if ($metodo === 'GET' && $api === 'previews' && $outroId === '') {
        // Libertar a sessão antes de consultar as prévias para o toque não
        // ter de esperar pela conclusão deste pedido de baixa prioridade.
        if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
        $last = $_GET['last'] ?? '';
        $ids = is_string($last) ? explode(',', $last, 11) : [];
        $previews = [];
        foreach ($messages->previews($membroId, $ids) as $peer => $items) {
            $previews[$peer] = [
                'last' => $items[array_key_last($items)]['id'],
                'html' => $twig->render('partials/chat-items.html', [
                    'mensagens' => $items,
                    'membro_id' => $membroId
                ])
            ];
        }
        json_response(['member' => $membroId, 'previews' => $previews]);
    }

    if ($metodo === 'GET' && $api === 'conversations') {
        json_response([
            'success' => true,
            'conversations' => $messages->conversations($membroId),
            'unread_count' => $messages->unreadCount($membroId)
        ]);
    }

    if ($metodo === 'GET' && $api !== 'history' && $outroId === '') {
        echo $twig->render('messages.html', [
            'membro_id' => $membroId,
            'conversas' => $messages->conversations($membroId),
            'mensagens_nao_lidas' => $messages->unreadCount($membroId)
        ]);

        return;
    }

    $contexto = $access->context($membroId, $outroId);

    if (!$contexto) {
        conversaIndisponivel($twig, $json);
    }

    $membroId = (string) $contexto['membro_id'];
    $outroId = (string) $contexto['outro_id'];
    $existente = (bool) $contexto['conversa_existente'];
    $ligados = (bool) $contexto['ligados'];

    if ($metodo === 'GET') {
        if (!$existente && !$ligados && !$cms->getProfileAccess()->canView($membroId, $outroId)) {
            conversaIndisponivel($twig, $json);
        }

        // Estado do cartão "continuar a conversa", pedido pelo chat aberto quando chega um
        // Hey ou mensagem da outra pessoa (o cartão aparece sem sair e voltar a entrar).
        if ($api === 'continuation') {
            $pendente = false;
            if (!$ligados) {
                try {
                    $pendente = $continuation->pendingFor($membroId, $outroId);
                } catch (Throwable $erro) {
                    error_log('[continuation] ' . $erro->getMessage());
                }
            }
            $outro = $pendente ? $messages->memberPreview($outroId) : false;
            header('Cache-Control: private, no-store');
            json_response([
                'success' => true,
                'pending' => (bool) $outro,
                'html' => $outro ? $twig->render('partials/chat-continuation.html', [
                    'continuacao_pendente' => true,
                    'outro' => $outro
                ]) : ''
            ]);
        }

        if ($api === 'history') {
            json_response([
                'success' => true,
                'messages' => $messages->history(
                    $membroId,
                    $outroId,
                    max(0, (int) ($_GET['after_id'] ?? 0))
                )
            ]);
        }

        $outro = $messages->memberPreview($outroId);

        if (!$outro) {
            conversaIndisponivel($twig, false);
        }

        // A navegação interna inicia o pedido ao tocar. Um gesto de scroll ou
        // pressão longa não deve confirmar a leitura (chat.js envia mark_read).
        $fragment = ($_SERVER['HTTP_X_MARGOT_CHAT'] ?? '') === 'fragment';
        if ($fragment) {
            header('Cache-Control: private, no-store');
        } else {
            $messages->markRead($membroId, $outroId);
        }

        // Cartão "continuar a conversa": para quem iniciou, enquanto houver um pedido pendente.
        // O pedido só nasce quando a outra pessoa respondeu fora do raio. Não se volta a medir
        // a distância aqui: cada telemóvel pode ver o outro de forma diferente, e esconder o
        // cartão deixava quem respondeu bloqueado à espera de uma decisão que nunca aparecia.
        $continuacaoPendente = false;
        if (!$ligados) {
            try {
                $continuacaoPendente = $continuation->pendingFor($membroId, $outroId);
            } catch (Throwable $erro) {
                error_log('[continuation] ' . $erro->getMessage());
            }
        }

        echo $twig->render('chat.html', [
            'chat_fragment' => $fragment,
            'membro_id' => $membroId,
            'outro' => $outro,
            'continuacao_pendente' => $continuacaoPendente,
            'mensagens' => $messages->history($membroId, $outroId, withPhoto: false)
        ]);

        return;
    }

    $acao = trim((string) ($_POST['action'] ?? 'send'));

    if (
        in_array($acao, ['mark_read', 'delete_message', 'react'], true)
        && !$existente
        && !$ligados
    ) {
        conversaIndisponivel($twig, true);
    }

    if ($acao === 'continue_accept' || $acao === 'continue_decline') {
        $aceitar = $acao === 'continue_accept';
        $decidido = !$ligados && ($aceitar
            ? $continuation->accept($membroId, $outroId)
            : $continuation->decline($membroId, $outroId));

        if (!$decidido && !($aceitar && $ligados)) {
            json_response([
                'success' => false,
                'message' => 'Este pedido já não está disponível.'
            ], 409);
        }

        if ($aceitar && $decidido) {
            // A falha de push não deve desfazer a decisão já guardada.
            foreach ([[$membroId, $outroId], [$outroId, $membroId]] as [$destinatario, $outro]) {
                try {
                    $cms->getPushNotification()->enqueueContinuation($destinatario, $outro);
                } catch (Throwable $erro) {
                    error_log('[continuation-push] ' . $erro->getMessage());
                }
            }
        }

        json_response([
            'success' => true,
            'accepted' => $aceitar
        ]);
    }

    if ($acao === 'open_photo') {
        $photoId = filter_var($_POST['message_id'] ?? null, FILTER_VALIDATE_INT);

        if (!$photoId || $photoId < 1) {
            throw new InvalidArgumentException('Fotografia inválida.');
        }

        $photo = (new App\CMS\MessageOnce($cms->getDatabase()))->consume(
            $photoId,
            $membroId,
            $outroId
        );

        header('Content-Type: ' . $photo['mime']);
        header('Cache-Control: private, no-store, max-age=0');
        header('X-Content-Type-Options: nosniff');

        echo $photo['bytes'];
        exit();
    }

    if ($acao === 'mark_read') {
        $messages->markRead($membroId, $outroId);

        json_response([
            'success' => true,
            'unread_count' => $messages->unreadCount($membroId)
        ]);
    }

    if ($acao === 'delete_conversation') {
        if (!$existente) {
            conversaIndisponivel($twig, true);
        }

        $corte = $messages->hideConversation($membroId, $outroId);

        json_response([
            'success' => true,
            'deleted' => true,
            'hidden_until_id' => $corte,
            'unread_count' => $messages->unreadCount($membroId)
        ]);
    }

    if ($acao === 'delete_message' || $acao === 'react') {
        $mensagemId = filter_var($_POST['message_id'] ?? null, FILTER_VALIDATE_INT);

        if ($mensagemId === false || $mensagemId < 1) {
            json_response([
                'success' => false,
                'message' => 'A mensagem não é válida.'
            ], 422);
        }

        if ($acao === 'delete_message') {
            try {
                $apagada = $messages->deleteSent($mensagemId, $membroId, $outroId);
            } catch (InvalidArgumentException $erro) {
                json_response([
                    'success' => false,
                    'message' => $erro->getMessage()
                ], 403);
            }

            if (!$apagada) {
                json_response([
                    'success' => false,
                    'message' => 'A mensagem já não existe.'
                ], 404);
            }

            json_response([
                'success' => true,
                'deleted' => true,
                'message_id' => $mensagemId,
                'unread_count' => $messages->unreadCount($membroId)
            ]);
        }

        if (!$messages->belongsToConversation($mensagemId, $membroId, $outroId)) {
            json_response([
                'success' => false,
                'message' => 'A mensagem não é válida.'
            ], 422);
        }

        $emoji = trim((string) ($_POST['emoji'] ?? ''));

        if (!$messages->validReaction($emoji)) {
            json_response([
                'success' => false,
                'message' => 'A reação não é válida.'
            ], 422);
        }

        $reactionVersion = null;
        $reacoes = $messages->react(
            $mensagemId,
            $membroId,
            $emoji,
            filter_var($_POST['toggle'] ?? false, FILTER_VALIDATE_BOOLEAN),
            $reactionVersion
        );

        if ($reactionVersion !== null) {
            // Uma falha de push não deve fazer repetir ou retirar uma reação já guardada.
            try {
                $cms->getPushNotification()->enqueueReaction(
                    $membroId, $outroId, $mensagemId, $emoji, $reactionVersion
                );
            } catch (Throwable $erro) {
                error_log('[reaction-push] ' . $erro->getMessage());
            }
        }

        json_response([
            'success' => true,
            'message_id' => $mensagemId,
            'reactions' => $reacoes
        ]);
    }

    if ($acao !== 'send') {
        json_response([
            'success' => false,
            'message' => 'Ação inválida.'
        ], 422);
    }

    // Pares ligados conversam sem limites. Os restantes seguem ConversationContinuation:
    // quem iniciou só envia dentro do raio; quem recebeu pode responder à distância.
    $dentroDoRaio = $ligados || $access->validProximityToken(
        $membroId,
        $outroId,
        (string) ($_POST['profile_access_token'] ?? '')
    );

    if (!$ligados) {
        $regra = $continuation->check($membroId, $outroId, 'message', $dentroDoRaio);

        if (!$regra['allowed']) {
            json_response([
                'success' => false,
                'code' => $regra['reason'],
                'message' => $regra['message']
            ], $regra['status']);
        }
    }

    $texto = trim((string) ($_POST['mensagem'] ?? ($_POST['texto'] ?? '')));

    if (mb_strlen($texto) > 2000) {
        json_response([
            'success' => false,
            'message' => 'A mensagem pode ter no máximo 2000 caracteres.'
        ], 422);
    }

    $media = (new App\CMS\MessageMedia())->receive(
        $_FILES['media'] ?? [],
        ($_POST['media_kind'] ?? '') === 'audio',
        filter_var($_POST['view_once'] ?? false, FILTER_VALIDATE_BOOLEAN)
    );

    if ($texto === '' && $media === []) {
        json_response([
            'success' => false,
            'message' => 'Escreve uma mensagem ou escolhe um ficheiro.'
        ], 422);
    }

    $replyId = empty($_POST['reply_to'])
        ? null
        : filter_var($_POST['reply_to'], FILTER_VALIDATE_INT);

    if ($replyId === false || ($replyId !== null && $replyId < 1)) {
        throw new InvalidArgumentException('A resposta não é válida.');
    }

    $mensagemId = $messages->send(
        $membroId,
        $outroId,
        $texto,
        $media,
        $replyId
    );

    // O gosto que deu origem à mensagem, só nas contas de teste. Se não for de quem recebe ou se falhar, segue sem ele.
    $gosto = $_POST['gosto'] ?? '';
    if (is_string($gosto) && trim($gosto) !== '' && App\CMS\ProximityRollout::suggestionsEnabledFor($membroId)) {
        try {
            $origem = ($_POST['gosto_origem'] ?? '') === App\CMS\MessageTaste::BIO
                ? App\CMS\MessageTaste::BIO : App\CMS\MessageTaste::TASTE;
            $gosto = (new App\CMS\MessageSuggestions($cms->getDatabase()))->confirm($outroId, $gosto, $origem);
            if ($gosto !== null) (new App\CMS\MessageTaste($cms->getDatabase()))->save($mensagemId, $gosto, $origem);
        } catch (Throwable $erro) {
            error_log('[message-taste] ' . $erro->getMessage());
        }
    }

    if (!$ligados) {
        try {
            $continuation->recordSent($membroId, $outroId, 'message', $dentroDoRaio);
        } catch (Throwable $erro) {
            error_log('[continuation] ' . $erro->getMessage());
        }
    }

    // A falha de push não deve repetir uma mensagem já guardada.
    try {
        $cms->getPushNotification()->enqueueMessage($membroId, $outroId, $mensagemId);
    } catch (Throwable $erro) {
        error_log('[messages-push] ' . $erro->getMessage());
    }

    json_response([
        'success' => true,
        'message' => $messages->get($mensagemId, $membroId)
    ], 201);
} catch (InvalidArgumentException $erro) {
    if ($json) {
        json_response([
            'success' => false,
            'message' => $erro->getMessage()
        ], 422);
    }

    http_response_code(422);

    echo $twig->render('error-page.html', [
        'message' => 'Não foi possível processar a mensagem.'
    ]);
} catch (Throwable $erro) {
    error_log('[messages] ' . $erro->getMessage());

    if ($json) {
        json_response([
            'success' => false,
            'message' => 'Não foi possível processar as mensagens.'
        ], 500);
    }

    http_response_code(500);

    echo $twig->render('error-page.html', [
        'message' => 'Não foi possível abrir as mensagens.'
    ]);
}
