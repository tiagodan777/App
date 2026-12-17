<?php
declare(strict_types=1);

/*
 * Email "Já somos 200" + permissões (localização "Sempre" e notificações) + convite.
 *
 *   php email-200-membros.php                         Só conta (não envia nada).
 *   php email-200-membros.php --preview               Grava todas as versões em var/email-200-preview/ (não envia).
 *   php email-200-membros.php --teste EMAIL           Envia só para EMAIL 2 exemplos (localização + notificações, iPhone e Android).
 *   php email-200-membros.php --teste EMAIL todas     Envia só para EMAIL todas as versões.
 *   php email-200-membros.php --teste EMAIL id1,id2   Envia só para EMAIL as versões escolhidas (nomes em --preview).
 *   php email-200-membros.php --membro EMAIL          Envia o email verdadeiro só a esse membro, na versão certa para ele.
 *   php email-200-membros.php --send                  Envia aos membros. Pede para escrever ENVIAR antes de começar.
 *
 * Cada membro enviado fica em var/email-200-membros.log; voltar a correr --send salta esses membros.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = __DIR__;
$mode = $argv[1] ?? '';
if (!in_array($mode, ['', '--preview', '--teste', '--membro', '--send'], true)) {
    fwrite(STDERR, "Argumento inválido. Usa: (nada) | --preview | --teste EMAIL [todas|ids] | --membro EMAIL | --send\n");
    exit(1);
}

const SITE = 'https://margot-app.com';
// Abre a Margot, que verifica a localização e as notificações de uma vez e pede o que falta.
const SETTINGS_LINK = 'https://go.margot-app.com/login/definicoes';
// Abre o cartão de convite da pessoa na Margot (Instagram, TikTok, WhatsApp...).
const INVITE_CARD_LINK = 'https://go.margot-app.com/login/convidar';
const LOG_FILE = __DIR__ . '/var/email-200-membros.log';

/* ---------- Segmentação ---------- */

function language_for(?string $deviceLanguage, ?string $phone, string $email): string {
    if ($deviceLanguage !== null && $deviceLanguage !== '') {
        return preg_match('/^pt/i', $deviceLanguage) ? 'pt' : 'en';
    }
    $tel = preg_replace('/[\s\-()]/', '', (string) $phone);
    if (preg_match('/^(\+|00)?351\d{9}$/', $tel) || preg_match('/^9[1236]\d{7}$/', $tel) || preg_match('/^2\d{8}$/', $tel)) return 'pt';
    if (preg_match('/^(\+|00)?55\d{10,11}$/', $tel)) return 'pt';
    $domain = strtolower(substr(strrchr($email, '@') ?: '', 1));
    if (str_ends_with($domain, '.pt') || str_ends_with($domain, '.br')) return 'pt';
    return 'bi';
}

/** @return list<array<string, mixed>> */
function recipients(PDO $db): array {
    $rows = $db->query("SELECT m.id, m.primeiro_nome, m.email, m.telefone,
            (SELECT p.idioma FROM push_dispositivos p WHERE p.membro_id = m.id ORDER BY p.atualizado_em DESC LIMIT 1) AS idioma,
            (SELECT p.plataforma FROM push_dispositivos p WHERE p.membro_id = m.id ORDER BY p.atualizado_em DESC LIMIT 1) AS plataforma_push,
            (SELECT d.plataforma FROM localizacao_dispositivo_estado d
                WHERE d.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci
                ORDER BY d.atualizado_em DESC LIMIT 1) AS plataforma_diag,
            (SELECT MAX(p.ativo) FROM push_dispositivos p WHERE p.membro_id = m.id) AS push_ativo,
            (SELECT COUNT(*) FROM localizacao_dispositivo_estado d
                WHERE d.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci) AS diagnosticos,
            (SELECT COUNT(*) FROM localizacao_dispositivo_estado d
                WHERE d.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci
                AND JSON_UNQUOTE(JSON_EXTRACT(d.dados, '$.background_permission')) = 'true') AS sempre,
            (SELECT c.codigo FROM membro_convites c WHERE c.membro_id = m.id) AS convite
        FROM membros m ORDER BY m.primeiro_nome")->fetchAll(PDO::FETCH_ASSOC);

    $out = [];
    foreach ($rows as $r) {
        if (!filter_var($r['email'], FILTER_VALIDATE_EMAIL)) continue;
        $plat = (string) ($r['plataforma_diag'] ?: $r['plataforma_push'] ?: '');
        $out[] = [
            'id' => (string) $r['id'],
            'name' => trim((string) $r['primeiro_nome']),
            'email' => (string) $r['email'],
            'lang' => language_for($r['idioma'], $r['telefone'], (string) $r['email']),
            'loc' => (int) $r['diagnosticos'] === 0 ? 'confirma' : ((int) $r['sempre'] > 0 ? 'ok' : 'falta'),
            'push' => (int) $r['push_ativo'] === 1,
            'plat' => in_array($plat, ['ios', 'android'], true) ? $plat : '',
            'code' => (string) ($r['convite'] ?? ''),
        ];
    }
    return $out;
}

/* ---------- Conteúdo ---------- */

function h(string $s): string { return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }

function gif(string $file, string $alt): string {
    return '<p style="margin:16px 0;text-align:center"><img src="' . SITE . '/imagens/email/' . $file
        . '" width="260" alt="' . h($alt) . '" style="width:260px;max-width:100%;height:auto;border-radius:18px;border:1px solid #eee"></p>';
}

function button(string $href, string $label, string $color = '#e11d48', string $text = '#ffffff'): string {
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 8px"><tr>'
        . '<td align="center" bgcolor="' . $color . '" style="border-radius:14px;background:' . $color . '">'
        . '<a href="' . h($href) . '" style="display:block;padding:17px 18px;font-size:18px;line-height:1.2;font-weight:800;color:' . $text
        . ';text-decoration:none;border-radius:14px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' . $label . '</a>'
        . '</td></tr></table>';
}

function step(string $n, string $title, string $status, bool $bad, string $cta, string $why, string $gif): string {
    return '<div style="margin:18px 0;padding:20px;border-radius:20px;background:#ffffff;border:1px solid #ececf0">'
        . '<p style="margin:0 0 6px;font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#e11d48">' . $n . '</p>'
        . '<p style="margin:0 0 10px;font-size:22px;line-height:1.25;font-weight:800;color:#1c1c1e">' . $title . '</p>'
        . '<p style="margin:0 0 4px;display:inline-block;padding:5px 12px;border-radius:999px;font-size:14px;font-weight:700;'
            . ($bad ? 'background:#fde8ec;color:#b4123a' : 'background:#eef0f4;color:#3a3a3c') . '">' . $status . '</p>'
        . $cta
        . '<p style="margin:14px 0 0;font-size:15px;line-height:1.5;color:#48484a">' . $why . '</p>'
        . $gif . '</div>';
}

function invite_url(string $code): string {
    return 'https://go.margot-app.com/invite/' . ($code !== '' ? $code : '0000000000000000');
}

function body(string $lang, array $r): string {
    $en = $lang === 'en';
    $t = fn(string $pt, string $english) => $en ? $english : $pt;
    $loc = $r['loc'];
    $push = $r['push'];
    $plat = $r['plat'];
    $firm = ($loc === 'falta' ? 1 : 0) + ($push ? 0 : 1);
    $total = ($loc !== 'ok' ? 1 : 0) + ($push ? 0 : 1);
    $text = '<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#1c1c1e">';
    $settings = $t('Abrir a Margot e ativar →', 'Open Margot and turn it on →');
    $after = '<p style="margin:0 0 4px;font-size:15px;line-height:1.5;color:#1c1c1e">'
        . $t('A Margot verifica <strong>a localização e as notificações</strong> de uma vez e pede-te só o que falta.',
            'Margot checks <strong>location and notifications</strong> in one go and only asks for what’s missing.') . '</p>';

    $html = $text . h($t('Olá ', 'Hi ') . ($r['name'] !== '' ? $r['name'] : ($en ? 'there' : ''))) . ',</p>';
    $html .= '<p style="margin:0 0 6px;font-size:28px;line-height:1.15;font-weight:800;color:#1c1c1e">'
        . $t('Já somos 200 na Margot 🎉', 'We’re 200 on Margot 🎉') . '</p>';
    $html .= $text . $t('Obrigado por fazeres parte disto desde o início.', 'Thanks for being part of it from the start.') . '</p>';

    // O que a pessoa tem de fazer, numa frase (quem tem tudo certo não vê esta caixa).
    if ($total > 0) {
        $html .= '<div style="margin:20px 0 6px;padding:16px 18px;border-radius:16px;background:' . ($firm ? '#fff1f3' : '#f4f5f7') . '">';
        if ($firm) {
            $html .= '<p style="margin:0 0 4px;font-size:17px;line-height:1.4;font-weight:800;color:#1c1c1e">'
                . $t('A Margot não está a funcionar bem no teu telemóvel.', 'Margot isn’t working properly on your phone.') . '</p>'
                . '<p style="margin:0;font-size:15px;line-height:1.5;color:#3a3a3c">'
                . ($en ? 'You need to do <strong>' . ($total === 1 ? '1 thing' : '2 things') . '</strong>. It takes <strong>less than a minute</strong>.'
                    : 'Tens de fazer <strong>' . ($total === 1 ? '1 coisa' : '2 coisas') . '</strong>. Leva <strong>menos de 1 minuto</strong>.') . '</p>';
        } else {
            $html .= '<p style="margin:0 0 4px;font-size:17px;line-height:1.4;font-weight:800;color:#1c1c1e">'
                . $t('<strong style="font-weight:900;color:#e11d48">Confirma</strong> 1 coisa no teu telemóvel.', '<strong style="font-weight:900;color:#e11d48">Check</strong> 1 thing on your phone.') . '</p>'
                . '<p style="margin:0;font-size:15px;line-height:1.5;color:#3a3a3c">'
                . $t('Leva <strong>30 segundos</strong>. Se já estiver certo, <strong>não precisas de fazer nada</strong>.',
                    'It takes <strong>30 seconds</strong>. If it’s already set, <strong>you don’t need to do anything</strong>.') . '</p>';
        }
        $html .= '</div>';
    }

    $n = 0;
    if ($loc !== 'ok') {
        $html .= step($t('Passo ', 'Step ') . ++$n,
            $t('Põe a localização em <span style="color:#e11d48">“Sempre”</span>', 'Set location to <span style="color:#e11d48">“Always”</span>'),
            $loc === 'falta' ? $t('Agora: não está em “Sempre”', 'Now: not set to “Always”') : $t('<strong style="font-weight:900;color:#e11d48">Confirma</strong> se está em “Sempre”', '<strong style="font-weight:900;color:#e11d48">Check</strong> it’s set to “Always”'),
            $loc === 'falta',
            button(SETTINGS_LINK, $settings) . $after,
            $t('Sem isto, <strong>ficas invisível</strong> quando a app está fechada e assim <strong>ninguém te consegue mandar um Hey ou uma mensagem</strong>, porque não apareces.',
                'Without it, <strong>you’re invisible</strong> when the app is closed, so <strong>nobody can send you a Hey or a message</strong>, because you don’t show up.'),
            gif('localizacao-sempre-' . ($en ? 'en' : 'pt') . '.gif', $t('Sem “Sempre”, deixas de aparecer a quem está perto', 'Without “Always”, you stop appearing to people nearby')));
    }
    if (!$push) {
        $html .= step($t('Passo ', 'Step ') . ++$n,
            $t('Liga as <span style="color:#e11d48">notificações</span>', 'Turn on <span style="color:#e11d48">notifications</span>'),
            $t('Agora: desligadas', 'Now: off'),
            true,
            button(SETTINGS_LINK, $settings) . $after,
            $t('Sem elas <strong>não sabes</strong> quando alguém te manda um <strong>Hey</strong>, uma <strong>mensagem</strong> ou está <strong>perto de ti</strong>.',
                'Without them <strong>you won’t know</strong> when someone sends you a <strong>Hey</strong>, a <strong>message</strong>, or is <strong>near you</strong>.'),
            gif('notificacoes-' . ($en ? 'en' : 'pt') . '.gif', $t('Ligar as notificações da Margot', 'Turning on Margot notifications')));
    }

    // Convite: botões que funcionam em qualquer telemóvel, com o link pessoal da pessoa.
    $url = invite_url($r['code']);
    $message = $t('Experimenta a Margot 👋 Vês quem está perto de ti e podes mandar um Hey. Entra com o meu convite: ',
        'Try Margot 👋 See who’s near you and send a Hey. Join with my invite: ') . $url;
    $html .= '<div style="margin:30px 0 18px;padding:22px 20px;border-radius:20px;background:#e11d48;color:#ffffff">'
        . '<p style="margin:0 0 8px;font-size:24px;line-height:1.2;font-weight:800;color:#ffffff">' . $t('Traz os teus amigos.', 'Bring your friends.') . '</p>'
        . '<p style="margin:0 0 6px;font-size:16px;line-height:1.5;color:#ffffff">'
        . $t('Quantos mais formos, <strong>mais gente vais encontrar</strong>. Envia o teu convite por WhatsApp, mensagem, <strong>Instagram</strong> ou <strong>TikTok</strong>:',
            'The more of us there are, <strong>the more people you’ll meet</strong>. Send your invite on WhatsApp, by text, on <strong>Instagram</strong> or <strong>TikTok</strong>:') . '</p>'
        . button('https://wa.me/?text=' . rawurlencode($message), $t('Enviar no WhatsApp →', 'Send on WhatsApp →'), '#ffffff', '#e11d48')
        . button('sms:?&body=' . rawurlencode($message), $t('Enviar por mensagem →', 'Send by text message →'), '#ffffff', '#e11d48')
        // Abre o cartão de convite na Margot, que tem os botões do Instagram e do TikTok.
        . button(INVITE_CARD_LINK, $t('Instagram ou TikTok →', 'Instagram or TikTok →'), '#ffffff', '#e11d48')
        . '<p style="margin:12px 0 0;font-size:14px;line-height:1.5;color:#ffffff">' . $t('O teu link:', 'Your link:')
        . ' <a href="' . h($url) . '" style="color:#ffffff;font-weight:800">' . h(preg_replace('~^https://~', '', $url)) . '</a></p></div>';
    // Onde está o cartão de convite: 3 passos curtos, um por linha.
    $where = fn(string $n, string $label) => '<tr><td width="34" valign="top" style="padding:5px 0">'
        . '<span style="display:inline-block;width:26px;height:26px;line-height:26px;border-radius:13px;background:#fde8ec;color:#e11d48;'
        . 'font-size:14px;font-weight:800;text-align:center">' . $n . '</span></td>'
        . '<td valign="middle" style="padding:5px 0;font-size:16px;line-height:1.4;color:#1c1c1e">' . $label . '</td></tr>';
    $html .= $text . $t('No <strong>Instagram</strong> e no <strong>TikTok</strong>, publica o teu cartão de convite nos stories ou num vídeo. O botão acima abre-o na Margot. Também o encontras assim:',
        'On <strong>Instagram</strong> and <strong>TikTok</strong>, post your invite card in your stories or a video. The button above opens it in Margot. You can also find it like this:') . '</p>';
    $html .= '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 6px">'
        . $where('1', $t('Abre o teu <strong>Perfil</strong>', 'Open your <strong>Profile</strong>'))
        . $where('2', $t('Toca em <strong>Editar</strong>', 'Tap <strong>Edit</strong>'))
        . $where('3', $t('Toca em <strong>Convidar para a Margot</strong>', 'Tap <strong>Invite to Margot</strong>'))
        . '</table>';
    $html .= gif('partilhar-margot-' . ($en ? 'en' : 'pt') . '.gif', $t('Perfil → Editar → Convidar para a Margot', 'Profile → Edit → Invite to Margot'));

    $html .= $text . $t('Até já,<br><strong>Tiago</strong>, fundador da Margot', 'See you soon,<br><strong>Tiago</strong>, founder of Margot') . '</p>';
    $html .= '<p style="margin:22px 0 0;font-size:13px;line-height:1.5;color:#8e8e93">'
        . $t('A tua localização exata nunca é mostrada a ninguém. Os outros só sabem que estás por perto, e podes ficar invisível quando quiseres.',
            'Your exact location is never shown to anyone. Others only know you’re nearby, and you can go invisible whenever you want.') . '</p>';
    return $html;
}

function compose(array $r): array {
    $firm = $r['loc'] === 'falta' || !$r['push'];
    $total = ($r['loc'] !== 'ok' ? 1 : 0) + ($r['push'] ? 0 : 1);
    if ($total === 0) {
        $subjectPt = 'Já somos 200 na Margot 🎉 Obrigado!';
        $subjectEn = 'We’re 200 on Margot 🎉 Thank you!';
    } elseif ($firm) {
        $subjectPt = 'Já somos 200 na Margot 🎉 ' . ($total === 1 ? 'Falta-te 1 passo' : 'Faltam-te 2 passos');
        $subjectEn = 'We’re 200 on Margot 🎉 ' . ($total === 1 ? '1 step left' : '2 steps left');
    } else {
        $subjectPt = 'Já somos 200 na Margot 🎉 Confirma isto em 30 segundos';
        $subjectEn = 'We’re 200 on Margot 🎉 Check this in 30 seconds';
    }
    $wrap = fn(string $inner) => '<div style="max-width:520px;margin:0 auto;padding:8px 4px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' . $inner . '</div>';

    if ($r['lang'] === 'en') return [$subjectEn, $wrap(body('en', $r))];
    if ($r['lang'] === 'pt') return [$subjectPt, $wrap(body('pt', $r))];

    $divider = '<p style="margin:30px 0 20px;text-align:center;color:#8e8e93;font-size:13px;border-top:1px solid #e5e5ea;padding-top:18px">English version below</p>';
    return [$subjectPt, $wrap(body('pt', $r) . $divider . body('en', $r))];
}

// Todas as versões: 3 línguas × 6 casos × telemóvel (iPhone, Android, desconhecido).
$samples = [];
foreach (['pt', 'en', 'bi'] as $lang) {
    foreach ([['falta', false], ['falta', true], ['confirma', false], ['confirma', true], ['ok', false], ['ok', true]] as [$loc, $push]) {
        foreach (['ios', 'android', ''] as $plat) {
            $samples[] = ['id' => "teste-$lang-$loc-" . ($push ? 'push' : 'sem_push') . '-' . ($plat ?: 'desconhecido'),
                'name' => 'Tiago', 'email' => '', 'lang' => $lang, 'loc' => $loc, 'push' => $push, 'plat' => $plat, 'code' => ''];
        }
    }
}

/* ---------- Pré-visualização (não precisa de base de dados nem SMTP) ---------- */

if ($mode === '--preview') {
    $dir = $root . '/var/email-200-preview';
    @mkdir($dir, 0775, true);
    foreach ($samples as $s) {
        [$subject, $html] = compose($s);
        file_put_contents("$dir/{$s['id']}.html", '<!doctype html><meta charset="utf-8"><title>' . h($subject) . '</title><p style="font:13px system-ui;color:#888">Assunto: ' . h($subject) . '</p>' . $html);
    }
    echo count($samples) . " versões em $dir\n";
    exit(0);
}

/* ---------- Base de dados e SMTP ---------- */

require $root . '/vendor/autoload.php';
require $root . '/src/classes/Email/Email.php';
require $root . '/src/classes/CMS/Invitation.php';
require is_file($root . '/config/config.local.php') ? $root . '/config/config.local.php' : $root . '/config/config.php';
$_COOKIE['margot_language'] = 'pt'; // O texto já vem na língua certa; não deixar o Locale traduzir.
$db = new PDO($dsn, $username, $password, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);

if ($mode === '--teste') {
    $to = (string) ($argv[2] ?? '');
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
        fwrite(STDERR, "Usa: php email-200-membros.php --teste o-teu@email [todas|ids]\n");
        exit(1);
    }
    // O convite dos testes usa o link verdadeiro de quem recebe o teste, se for membro.
    $query = $db->prepare('SELECT id FROM membros WHERE email = :email LIMIT 1');
    $query->execute(['email' => $to]);
    $memberId = (string) ($query->fetchColumn() ?: '');
    $code = $memberId !== '' ? (new App\CMS\Invitation($db))->personalCode($memberId) : '';

    // Por omissão, 2 exemplos: faltam a localização e as notificações, um para iPhone e outro para Android.
    $pick = (string) ($argv[3] ?? 'teste-pt-falta-sem_push-ios,teste-pt-falta-sem_push-android');
    if ($pick !== 'todas') {
        $wanted = array_map('trim', explode(',', $pick));
        $samples = array_values(array_filter($samples, fn($s) => in_array($s['id'], $wanted, true)));
        if (!$samples) {
            fwrite(STDERR, "Nenhuma versão com esse nome. Vê os nomes com --preview.\n");
            exit(1);
        }
    }
    $email_config['debug'] = 0;
    $mail = new App\Email\Email($email_config);
    foreach ($samples as $s) {
        $s['code'] = $code;
        [$subject, $html] = compose($s);
        $label = ['pt' => 'PT', 'en' => 'EN', 'bi' => 'PT+EN'][$s['lang']] . ' · ' . ($s['plat'] ?: 'telemóvel desconhecido')
            . ' · localização ' . $s['loc'] . ' · ' . ($s['push'] ? 'push ok' : 'sem push');
        $ok = $mail->sendEmail((string) $email_config['admin_email'], $to, "[TESTE $label] " . $subject, $html);
        echo ($ok ? 'Enviado' : 'FALHOU') . " ($label) → $to\n";
        sleep(2);
    }
    echo "Remetente: {$email_config['admin_email']} · SMTP: {$email_config['server']} como {$email_config['username']}\n";
    exit(0);
}

$list = recipients($db);

if ($mode === '--membro') {
    $to = strtolower(trim((string) ($argv[2] ?? '')));
    $found = array_values(array_filter($list, fn($r) => strtolower($r['email']) === $to));
    if (!$found) {
        fwrite(STDERR, "Nenhum membro com o email $to. Nada foi enviado.\n");
        exit(1);
    }
    $r = $found[0];
    if ($r['code'] === '') $r['code'] = (new App\CMS\Invitation($db))->personalCode($r['id']);
    [$subject, $html] = compose($r);
    printf("%s <%s> · %s · %s · localização %s · %s\nAssunto: %s\n", $r['name'], $r['email'],
        ['pt' => 'português', 'en' => 'inglês', 'bi' => 'PT+EN'][$r['lang']], $r['plat'] ?: 'telemóvel desconhecido',
        $r['loc'], $r['push'] ? 'push ok' : 'sem push', $subject);
    $email_config['debug'] = 0;
    $ok = (new App\Email\Email($email_config))->sendEmail((string) $email_config['admin_email'], $r['email'], $subject, $html);
    if ($ok) {
        // Fica no registo: o --send depois salta este membro.
        file_put_contents(LOG_FILE, $r['id'] . "\t" . gmdate('c') . "\t" . $r['lang'] . "\t" . $r['loc'] . "\t" . ($r['push'] ? 'push' : 'sem_push') . "\n", FILE_APPEND | LOCK_EX);
    }
    echo ($ok ? 'Enviado' : 'FALHOU') . " → {$r['email']}\n";
    exit($ok ? 0 : 1);
}
$done = is_file(LOG_FILE) ? array_flip(array_map(fn($l) => explode("\t", $l)[0], file(LOG_FILE, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES))) : [];

$count = [];
foreach ($list as $r) {
    $key = sprintf('%-9s %-8s loc=%-8s push=%s', ['pt' => 'português', 'en' => 'inglês', 'bi' => 'PT+EN'][$r['lang']],
        $r['plat'] ?: '?', $r['loc'], $r['push'] ? 'ok' : 'falta');
    $count[$key] = ($count[$key] ?? 0) + 1;
}
ksort($count);
foreach ($count as $k => $n) printf("%4d  %s\n", $n, $k);
printf("%4d  TOTAL  (já enviados antes: %d)\n", count($list), count(array_intersect_key(array_flip(array_column($list, 'id')), $done)));

if ($mode === '') {
    echo "\nNada foi enviado. Para enviar: php email-200-membros.php --send\n";
    exit(0);
}

/* ---------- Envio real ---------- */

echo "\nRemetente: {$email_config['admin_email']}\nEscreve ENVIAR para mandar o email a estas pessoas: ";
if (trim((string) fgets(STDIN)) !== 'ENVIAR') {
    echo "Cancelado. Nada foi enviado.\n";
    exit(0);
}

$email_config['debug'] = 0;
$mail = new App\Email\Email($email_config);
$invitations = new App\CMS\Invitation($db);
$sent = $failed = 0;
foreach ($list as $r) {
    if (isset($done[$r['id']])) continue;
    try {
        if ($r['code'] === '') $r['code'] = $invitations->personalCode($r['id']);
        [$subject, $html] = compose($r);
        $ok = $mail->sendEmail((string) $email_config['admin_email'], $r['email'], $subject, $html);
    } catch (Throwable $e) {
        $ok = false;
        fwrite(STDERR, "Erro {$r['id']}: {$e->getMessage()}\n");
    }
    if ($ok) {
        file_put_contents(LOG_FILE, $r['id'] . "\t" . gmdate('c') . "\t" . $r['lang'] . "\t" . $r['loc'] . "\t" . ($r['push'] ? 'push' : 'sem_push') . "\n", FILE_APPEND | LOCK_EX);
        $sent++;
    } else {
        $failed++;
    }
    echo "\r$sent enviados, $failed falhas";
    sleep(2); // Devagar, para o SMTP não bloquear.
}
echo "\nFeito: $sent enviados, $failed falhas. Se houver falhas, volta a correr --send: os enviados são saltados.\n";
