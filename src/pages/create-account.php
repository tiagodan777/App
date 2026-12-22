<?php
declare(strict_types=1);

use App\CMS\EmailVerification;
use App\CMS\Member;
use App\CMS\PartnershipCampaign;
use App\CMS\Invitation;
use App\Email\Email;
use App\Validate\Validate;

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));

$editing = $method === 'POST'
    ? ($_POST['modo'] ?? '') === 'editar'
    : ($_GET['editar'] ?? '') === '1';

$memberId = trim((string) ($session->id ?? ''));
$member = $cms->getMember();
$base = rtrim((string) DOC_ROOT, '/') . '/';

$invitationCode = '';
$invitationSource = 'codigo';
$campaignSlug = $editing ? null : PartnershipCampaign::slug($_GET['espaco'] ?? null);
$campaignSource = PartnershipCampaign::source($_GET['src'] ?? 'direct', $campaignSlug);

if (!$editing) {
    $fromLink = $_GET['convite'] ?? '';

    $rawInvitation = $fromLink !== ''
        ? $fromLink
        : ($method === 'POST' ? ($_POST['convite'] ?? '') : '');

    if ($rawInvitation !== '') {
        $invitationCode = Invitation::normalize($rawInvitation);
        $invitationSource = $fromLink !== '' ? 'link' : 'codigo';

        if (
            $invitationCode === ''
            || (new Invitation($db))->owner($invitationCode) === ''
        ) {
            if ($method === 'POST') {
                json_response([
                    'success' => false,
                    'message' => 'O código de convite não é válido. Revê-o em «Tens um convite?» no início do registo.'
                ], 422);
            }

            $invitationCode = '';
        }
    }
}

$allSections = [
    'nome',
    'nascimento',
    'sexo',
    'gostos',
    'situacao',
    'percurso',
    'contactos',
    'descricao',
    'fotos',
    'permissoes',
    'palavra-passe'
];

if ($method !== 'POST') {
    $data = ['gostos' => []];
    $photos = [];

    if ($editing) {
        if ($memberId === '') {
            header('Location: ' . $base . 'login');
            exit();
        }

        $current = $member->get($memberId);

        if (!$current) {
            http_response_code(404);
            exit('Membro não encontrado.');
        }

        $birth = DateTimeImmutable::createFromFormat(
            '!Y-m-d',
            (string) $current['nascimento']
        );

        $data = [
            'primeiro_nome' => (string) $current['primeiro_nome'],
            'ultimo_nome' => (string) $current['ultimo_nome'],
            'dia' => $birth ? $birth->format('d') : '',
            'mes' => $birth ? $birth->format('m') : '01',
            'ano' => $birth ? $birth->format('Y') : '',
            'genero' => (string) $current['genero'],
            'gostos' => array_column($current['gostos'] ?? [], 'nome'),
            'situacao' => (string) ($current['situacao'] ?? ''),
            'curso' => (string) ($current['curso'] ?? ''),
            'instituicao' => (string) ($current['instituicao'] ?? ''),
            'profissao' => (string) ($current['profissao'] ?? ''),
            'local_trabalho' => (string) ($current['local_trabalho'] ?? ''),
            'telefone' => (string) $current['telefone'],
            'email' => (string) $current['email'],
            'sobre_ti' => (string) $current['bio']
        ];

        foreach ($current['fotos'] ?? [] as $photo) {
            if (empty($photo['id'])) {
                continue;
            }

            // Uma foto ainda a preparar aparece no seu lugar e é trocada quando ficar pronta.
            $pending = !empty($photo['pendente']);
            $name = basename((string) ($photo['pronta'] ?? $photo['nome_arquivo']));

            if ($name === 'default.webp') {
                continue;
            }

            $photos[] = [
                'id' => (string) $photo['id'],
                'nome' => $name,
                'pendente' => $pending,
                'url' => $base
                    . 'imagens/fotos-perfil-originais/'
                    . rawurlencode($name),
                'fallback' => $base
                    . 'imagens/fotos-perfil/'
                    . rawurlencode($name)
            ];
        }

        if (array_filter(array_column($photos, 'pendente'))) {
            $cms->getImage()->resumeProfilePhotos($memberId);
        }
    }

    $registrationQuery = [];
    if ($invitationCode !== '') {
        $registrationQuery['convite'] = $invitationCode;
    }
    if ($campaignSlug !== null) {
        $registrationQuery['espaco'] = $campaignSlug;
        $registrationQuery['src'] = $campaignSource;
    }
    $registrationUrl = $base . 'create-account'
        . ($registrationQuery ? '?' . http_build_query($registrationQuery) : '');

    echo $twig->render('create-account.html', [
        'registration_url' => $registrationUrl,
        'modo_edicao' => $editing,
        'membro_id_edicao' => $editing ? $memberId : '',
        'dados_iniciais' => $data,
        'fotos_existentes' => $photos,
        'campos_url' => $base
            . 'create-account-campos'
            . ($editing ? '?editar=1' : ''),
        'perfil_url' => $editing
            ? $base . 'profile/' . rawurlencode($memberId)
            : '',
        'idade_minima' => Validate::MINIMUM_AGE,
        'ano_atual' => (int) date('Y'),
        'versao_termos' => Member::TERMS_VERSION,
        'versao_privacidade' => Member::PRIVACY_VERSION,
        'convite_ativo' => $invitationCode,
        'convite_formatado' => Invitation::display($invitationCode)
    ]);

    exit();
}

if ($editing && $memberId === '') {
    json_response([
        'success' => false,
        'message' => 'A sessão terminou.'
    ], 401);
}

$section = $editing
    ? trim((string) ($_POST['secao'] ?? 'tudo'))
    : 'tudo';

if ($section !== 'tudo' && !in_array($section, $allSections, true)) {
    json_response([
        'success' => false,
        'message' => 'A área de edição não é válida.'
    ], 422);
}

$sections = $section === 'tudo' ? $allSections : [$section];
$form = $member->prepareAccountForm($_POST, $sections, !$editing);

if ($form['errors']) {
    json_response([
        'success' => false,
        'erros' => $form['errors']
    ], 422);
}

$image = $cms->getImage();
$editsPhotos = in_array('fotos', $sections, true);
$newPhotos = [];

try {
    if ($editsPhotos) {
        $newPhotos = $image->receiveProfileUploads(
            $_FILES['imagens'] ?? []
        );
    }

    $photoOrder = $_POST['ordem_fotos'] ?? [];
    $photosToRemove = $_POST['fotos_remover'] ?? [];

    $photosChanged = $editsPhotos && (
        $newPhotos
        || $photosToRemove
        || ($_POST['fotos_alteradas'] ?? '') === '1'
    );

    $oldPhotos = [];

    $db->beginTransaction();

    if ($editing) {
        $savedId = $memberId;

        if (
            $form['changes']
            && !$member->update($savedId, $form['changes'])
        ) {
            throw new DomainException('duplicate');
        }
    } else {
        $savedId = $member->create($form['changes']);

        if ($savedId === false) {
            throw new DomainException('duplicate');
        }

        $member->recordLegalAcceptance($savedId);

        if ($invitationCode !== '') {
            (new Invitation($db))->attribute(
                $savedId,
                $invitationCode,
                $invitationSource
            );
        }
    }

    if ($photosChanged) {
        $oldPhotos = $image->syncProfilePhotos(
            $savedId,
            $newPhotos,
            $photoOrder,
            $photosToRemove
        );
    }

    $db->commit();
} catch (LengthException | InvalidArgumentException $error) {
    if ($db->inTransaction()) {
        $db->rollBack();
    }

    $image->discardProfileUploads($newPhotos);

    json_response([
        'success' => false,
        'erros' => [
            'imagens' => $error->getMessage()
        ]
    ], 422);
} catch (Throwable $error) {
    if ($db->inTransaction()) {
        $db->rollBack();
    }

    $image->discardProfileUploads($newPhotos);

    if (
        $error instanceof DomainException
        && $error->getMessage() === 'duplicate'
    ) {
        json_response([
            'success' => false,
            'erros' => [
                'email' => 'O email ou o número de telefone já está a ser usado.'
            ]
        ], 409);
    }

    error_log('[create-account] ' . $error->getMessage());

    json_response([
        'success' => false,
        'message' => 'Não foi possível guardar a conta.'
    ], 500);
}

if ($oldPhotos) {
    $image->deleteProfileFiles($oldPhotos);
}

if ($newPhotos) {
    /*
     * As fotos novas ficam prontas já neste pedido, a principal primeiro, enquanto houver tempo.
     * O que faltar passa para o worker; até lá, o perfil mostra o placeholder no lugar delas.
     */
    $remaining = count($newPhotos);

    try {
        ignore_user_abort(true);
        set_time_limit(120);
        $remaining = $image->processPendingProfilePhotos(
            $savedId,
            defined('PROFILE_PHOTO_INLINE_SECONDS') ? (float) PROFILE_PHOTO_INLINE_SECONDS : 3.0,
            false
        );
    } catch (Throwable $error) {
        error_log('[create-account-photos] ' . $error->getMessage());
    }

    if ($remaining > 0) {
        try {
            $image->startProfileWorker($savedId);
        } catch (Throwable $error) {
            error_log('[create-account-worker] ' . $error->getMessage());
        }
    }
}

if ($editing && $photosChanged) {
    try {
        $session->refreshProfilePhoto();
    } catch (Throwable $error) {
        error_log('[create-account-session-photo] ' . $error->getMessage());
    }
}

// Nunca responder «guardado» quando uma fotografia nova falhou: a pessoa fica no editor e pode repetir.
if ($editing && $image->failedProfilePhotoCount($savedId, $newPhotos) > 0) {
    json_response([
        'success' => false,
        'message' => 'Não conseguimos preparar uma das fotografias. Toca em «Guardar fotografias» para tentar de novo.'
    ], 500);
}

if ($editing) {
    json_response([
        'success' => true,
        'redirect' => $base . 'profile/' . rawurlencode($savedId)
    ]);
}

if ($campaignSlug !== null) {
    try {
        (new PartnershipCampaign($db))->recordRegistration($savedId, $campaignSlug, $campaignSource);
    } catch (Throwable $error) {
        // Falhas na medição não impedem a criação de contas nem a verificação de email.
        error_log('[margot-campaign] Registo: ' . get_class($error));
    }
}

if (session_status() === PHP_SESSION_ACTIVE) session_regenerate_id(true);

// This session may correct only the account it has just created, for 24 hours.
$_SESSION['pending_registration'] = ['id' => (string) $savedId, 'expires' => time() + 86400];
$confirmationEmailSent = false;

try {
    $verification = new EmailVerification($db);

    $request = $verification->createRequest(
        (string) $form['data']['email']
    );

    if ($request) {
        $link = rtrim((string) DOMAIN, '/')
            . '/verify-email/?token='
            . rawurlencode($request['token']);

        $name = htmlspecialchars(
            $request['primeiro_nome'],
            ENT_QUOTES,
            'UTF-8'
        );

        $safeLink = htmlspecialchars(
            $link,
            ENT_QUOTES,
            'UTF-8'
        );

        $body =
            "<p>Olá {$name},</p><p>Confirma o teu email para utilizares a Margot.</p>" .
            "<p><a href=\"{$safeLink}\">Confirmar o meu email</a></p>";

        try {
            $confirmationEmailSent = (new Email($email_config))->sendEmail(
                (string) $email_config['admin_email'],
                $request['email'],
                'Confirma o teu email na Margot',
                $body
            );
        } catch (Throwable $error) {
            $verification->cancelRequest($request['token']);

            error_log('[create-account-email] ' . $error->getMessage());
        }
    }
} catch (Throwable $error) {
    error_log('[create-account-verification] ' . $error->getMessage());
}

json_response([
    'success' => true,
    'redirect' => $base . 'login?sucesso=' . ($confirmationEmailSent ? 'confirma-email' : 'email-pendente'),
    'confirmation_email_sent' => $confirmationEmailSent,
    'message' => 'A conta foi criada. Confirma o teu email antes de entrares.'
]);