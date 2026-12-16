<?php
declare(strict_types=1);

/*
 * Email "Já somos 200" + permissões (localização "Sempre" e notificações).
 *
 *   php email-200-membros.php                  Só conta (não envia nada).
 *   php email-200-membros.php --preview        Grava exemplos HTML em var/email-200-preview/ (não envia).
 *   php email-200-membros.php --teste EMAIL    Envia só para EMAIL as 15 versões (3 línguas × 5 casos).
 *   php email-200-membros.php --send           Envia aos membros. Pede para escrever ENVIAR antes de começar.
 *
 * Cada membro enviado fica em var/email-200-membros.log; voltar a correr --send salta esses membros.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = __DIR__;
$mode = $argv[1] ?? '';
if (!in_array($mode, ['', '--preview', '--teste', '--send'], true)) {
    fwrite(STDERR, "Argumento inválido. Usa: (nada) | --preview | --teste EMAIL | --send\n");
    exit(1);
}

const SITE = 'https://margot-app.com';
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

/** @return list<array{id:string,name:string,email:string,lang:string,loc:string,push:bool}> */
function recipients(PDO $db): array {
    $rows = $db->query("SELECT m.id, m.primeiro_nome, m.email, m.telefone,
            (SELECT p.idioma FROM push_dispositivos p WHERE p.membro_id = m.id ORDER BY p.atualizado_em DESC LIMIT 1) AS idioma,
            (SELECT MAX(p.ativo) FROM push_dispositivos p WHERE p.membro_id = m.id) AS push_ativo,
            (SELECT COUNT(*) FROM localizacao_dispositivo_estado d
                WHERE d.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci) AS diagnosticos,
            (SELECT COUNT(*) FROM localizacao_dispositivo_estado d
                WHERE d.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci
                AND JSON_UNQUOTE(JSON_EXTRACT(d.dados, '$.background_permission')) = 'true') AS sempre
        FROM membros m ORDER BY m.primeiro_nome")->fetchAll(PDO::FETCH_ASSOC);

    $out = [];
    foreach ($rows as $r) {
        if (!filter_var($r['email'], FILTER_VALIDATE_EMAIL)) continue;
        $loc = (int) $r['diagnosticos'] === 0 ? 'confirma' : ((int) $r['sempre'] > 0 ? 'ok' : 'falta');
        $push = (int) $r['push_ativo'] === 1;
        if ($loc === 'ok' && $push) continue; // Já está tudo certo: não recebe.
        $out[] = [
            'id' => (string) $r['id'],
            'name' => trim((string) $r['primeiro_nome']),
            'email' => (string) $r['email'],
            'lang' => language_for($r['idioma'], $r['telefone'], (string) $r['email']),
            'loc' => $loc,
            'push' => $push,
        ];
    }
    return $out;
}

/* ---------- Conteúdo ---------- */

function h(string $s): string { return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }

function gif(string $file, string $alt): string {
    return '<p style="margin:14px 0;text-align:center"><img src="' . SITE . '/imagens/email/' . $file
        . '" width="280" alt="' . h($alt) . '" style="width:280px;max-width:100%;height:auto;border-radius:18px;border:1px solid #eee"></p>';
}

function steps(array $lines): string {
    $html = '<ul style="margin:8px 0 0;padding-left:20px;color:#333">';
    foreach ($lines as $line) $html .= '<li style="margin:4px 0">' . $line . '</li>';
    return $html . '</ul>';
}

function body(string $lang, string $name, string $loc, bool $push): string {
    $en = $lang === 'en';
    $t = fn(string $pt, string $english) => $en ? $english : $pt;
    $firm = ($loc === 'falta' ? 1 : 0) + ($push ? 0 : 1);
    $p = '<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#1c1c1e">';

    $html = $p . h($t('Olá ', 'Hi ') . ($name !== '' ? $name : ($en ? 'there' : '')) ) . ',</p>';
    $html .= $p . $t('Já somos <strong>200 pessoas na Margot</strong>! Obrigado por fazeres parte disto desde o início.',
        'We’re now <strong>200 people on Margot</strong>! Thanks for being part of it from the start.') . '</p>';

    if ($firm > 0) {
        $html .= $p . ($en
            ? 'We noticed ' . ($firm === 1 ? 'one thing is' : 'two things are') . ' missing on your phone for Margot to work properly.'
            : 'Reparámos que no teu telemóvel ' . ($firm === 1 ? 'falta uma coisa' : 'faltam duas coisas') . ' para a Margot funcionar como deve ser.') . '</p>';
    } else {
        $html .= $p . $t('Para a Margot funcionar como deve ser, confirma estes passos no teu telemóvel. Leva 30 segundos.',
            'For Margot to work properly, please check these steps on your phone. It takes 30 seconds.') . '</p>';
    }

    $section = '<div style="margin:22px 0;padding:18px;border-radius:18px;background:#f6f6f8">';
    $title = '<p style="margin:0 0 8px;font-size:17px;font-weight:700;color:#1c1c1e">';

    if ($loc !== 'ok') {
        $html .= $section . $title . '📍 ' . $t('Localização em “Sempre”', 'Location set to “Always”') . '</p>';
        $html .= $p . ($loc === 'falta'
            ? $t('A tua localização não está em “Sempre”.', 'Your location isn’t set to “Always”.')
            : $t('Confirma que a tua localização está em “Sempre”.', 'Make sure your location is set to “Always”.')) . ' '
            . $t('A Margot só te mostra quem está perto, e só te mostra aos outros, se souber onde estás mesmo com a app fechada. Sem isto ficas invisível na maior parte do tempo e perdes quem passa por ti.',
                'Margot can only show you who’s nearby, and show you to others, if it knows where you are even when the app is closed. Without it you’re invisible most of the time and miss the people who pass by.') . '</p>';
        $html .= gif('localizacao-sempre-' . ($en ? 'en' : 'pt') . '.gif', $t('Sem “Sempre”, deixas de aparecer a quem está perto', 'Without “Always”, you stop appearing to people nearby'));
        $html .= steps([
            $t('iPhone: Definições → Margot → Localização → <strong>Sempre</strong> e <strong>Localização exata</strong> ligada',
                'iPhone: Settings → Margot → Location → <strong>Always</strong>, with <strong>Precise Location</strong> on'),
            $t('Android: Definições → Apps → Margot → Permissões → Localização → <strong>Permitir sempre</strong>',
                'Android: Settings → Apps → Margot → Permissions → Location → <strong>Allow all the time</strong>'),
        ]) . '</div>';
    }

    if (!$push) {
        $html .= $section . $title . '🔔 ' . $t('Notificações', 'Notifications') . '</p>';
        $html .= $p . $t('As tuas notificações da Margot estão desligadas. Sem elas não sabes quando alguém te manda um Hey, uma mensagem ou está perto de ti.',
            'Your Margot notifications are off. Without them you won’t know when someone sends you a Hey, a message, or is near you.') . '</p>';
        $html .= gif('notificacoes-' . ($en ? 'en' : 'pt') . '.gif', $t('Ligar as notificações da Margot', 'Turning on Margot notifications'));
        $html .= steps([
            $t('iPhone: Definições → Margot → Notificações → <strong>Permitir notificações</strong>',
                'iPhone: Settings → Margot → Notifications → <strong>Allow Notifications</strong>'),
            $t('Android: Definições → Apps → Margot → Notificações → <strong>Ativar</strong>',
                'Android: Settings → Apps → Margot → Notifications → <strong>On</strong>'),
        ]) . '</div>';
    }

    if ($firm === 0) {
        $html .= $p . $t('Se já estiver tudo certo, ótimo: não precisas de fazer nada.', 'If everything is already set, great: you don’t need to do anything.') . '</p>';
    }

    $html .= $p . '<span style="color:#6b6b70">' . $t('A tua localização exata nunca é mostrada a ninguém. Os outros só sabem que estás por perto, e podes ficar invisível quando quiseres.',
        'Your exact location is never shown to anyone. Others only know you’re nearby, and you can go invisible whenever you want.') . '</span></p>';

    $html .= $p . $t('<strong>Quantos mais formos, mais gente vais encontrar.</strong> Na Margot, vai ao teu perfil → <strong>Editar</strong> → <strong>Convidar para a Margot</strong>. Lá tens o teu cartão de convite para partilhar no Instagram, no WhatsApp, por mensagem ou no TikTok.',
        '<strong>The more of us there are, the more people you’ll meet.</strong> In Margot, go to your profile → <strong>Edit</strong> → <strong>Invite to Margot</strong>. There you’ll find your invite card to share on Instagram, WhatsApp, Messages or TikTok.') . '</p>';
    $html .= gif('partilhar-margot.gif', $t('Perfil → Editar → Convidar para a Margot', 'Profile → Edit → Invite to Margot'));

    $html .= $p . $t('Até já,<br>Tiago, da Margot', 'See you soon,<br>Tiago, from Margot') . '</p>';
    return $html;
}

function compose(array $r): array {
    $firm = $r['loc'] === 'falta' || !$r['push'];
    $subjectPt = $firm ? 'Já somos 200 na Margot 🎉 (e falta-te um passo)' : 'Já somos 200 na Margot 🎉 Confirma isto em 30 segundos';
    $subjectEn = $firm ? 'We’re 200 on Margot 🎉 (one step left)' : 'We’re 200 on Margot 🎉 Check this in 30 seconds';
    $wrap = fn(string $inner) => '<div style="max-width:520px;margin:0 auto;padding:8px 4px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' . $inner . '</div>';

    if ($r['lang'] === 'en') return [$subjectEn, $wrap(body('en', $r['name'], $r['loc'], $r['push']))];
    if ($r['lang'] === 'pt') return [$subjectPt, $wrap(body('pt', $r['name'], $r['loc'], $r['push']))];

    $divider = '<p style="margin:30px 0 20px;text-align:center;color:#8e8e93;font-size:13px;border-top:1px solid #e5e5ea;padding-top:18px">English version below</p>';
    return [$subjectPt, $wrap(body('pt', $r['name'], $r['loc'], $r['push']) . $divider . body('en', $r['name'], $r['loc'], $r['push']))];
}

// Todas as versões possíveis: 3 línguas × 5 casos (quem tem "Sempre" e push não recebe).
$samples = [];
foreach (['pt', 'en', 'bi'] as $lang) {
    foreach ([['falta', false], ['falta', true], ['confirma', false], ['confirma', true], ['ok', false]] as [$loc, $push]) {
        $samples[] = ['id' => "teste-$lang-$loc-" . ($push ? 'push' : 'sem_push'), 'name' => 'Tiago', 'email' => '',
            'lang' => $lang, 'loc' => $loc, 'push' => $push];
    }
}

/* ---------- Pré-visualização (não precisa de base de dados nem SMTP) ---------- */

if ($mode === '--preview') {
    $dir = $root . '/var/email-200-preview';
    @mkdir($dir, 0775, true);
    foreach ($samples as $s) {
        [$subject, $html] = compose($s);
        file_put_contents("$dir/{$s['id']}.html", '<!doctype html><meta charset="utf-8"><title>' . h($subject) . '</title><p style="font:13px system-ui;color:#888">Assunto: ' . h($subject) . '</p>' . $html);
        echo "$dir/{$s['id']}.html\n";
    }
    exit(0);
}

/* ---------- Base de dados e SMTP ---------- */

require $root . '/vendor/autoload.php';
require $root . '/src/classes/Email/Email.php';
require is_file($root . '/config/config.local.php') ? $root . '/config/config.local.php' : $root . '/config/config.php';
$_COOKIE['margot_language'] = 'pt'; // O texto já vem na língua certa; não deixar o Locale traduzir.

if ($mode === '--teste') {
    $to = (string) ($argv[2] ?? '');
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) {
        fwrite(STDERR, "Usa: php email-200-membros.php --teste o-teu@email\n");
        exit(1);
    }
    $email_config['debug'] = 0;
    $mail = new App\Email\Email($email_config);
    foreach ($samples as $s) {
        [$subject, $html] = compose($s);
        $label = ['pt' => 'PT', 'en' => 'EN', 'bi' => 'PT+EN'][$s['lang']] . ' · localização ' . $s['loc'] . ' · ' . ($s['push'] ? 'push ok' : 'sem push');
        $ok = $mail->sendEmail((string) $email_config['admin_email'], $to, "[TESTE $label] " . $subject, $html);
        echo ($ok ? 'Enviado' : 'FALHOU') . " ($label) → $to\n";
        sleep(2);
    }
    echo "Remetente: {$email_config['admin_email']} · SMTP: {$email_config['server']} como {$email_config['username']}\n";
    exit(0);
}

$db = new PDO($dsn, $username, $password, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$list = recipients($db);
$done = is_file(LOG_FILE) ? array_flip(array_map(fn($l) => explode("\t", $l)[0], file(LOG_FILE, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES))) : [];

$count = [];
foreach ($list as $r) {
    $key = sprintf('%-9s loc=%-8s push=%s', ['pt' => 'português', 'en' => 'inglês', 'bi' => 'PT+EN'][$r['lang']], $r['loc'], $r['push'] ? 'ok' : 'falta');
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
$sent = $failed = 0;
foreach ($list as $r) {
    if (isset($done[$r['id']])) continue;
    [$subject, $html] = compose($r);
    try {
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
