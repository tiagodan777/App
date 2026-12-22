<?php
declare(strict_types=1);

// Templates reais (Twig) para tests/profile-photos-browser.mjs: o editor do perfil, as Definições
// e o próprio perfil com uma foto ainda a preparar. Escreve JSON no ficheiro indicado em argv[1].
define('APP_ROOT', dirname(__DIR__));
require APP_ROOT . '/vendor/autoload.php';

$twig = new Twig\Environment(new Twig\Loader\FilesystemLoader(APP_ROOT . '/templates'));
$member = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
$session = (object) ['id' => $member, 'foto_perfil' => 'principal.webp', 'primeiro_nome' => 'Rita'];
$common = ['doc_root' => '/', 'session' => $session, 'csrf_token' => 'test-only', 'cookie' => (object) []];

$main = static function (string $html, string $pattern): string {
    if (!preg_match($pattern, $html, $match)) {
        throw new RuntimeException('Bloco não encontrado: ' . $pattern);
    }
    return $match[0];
};

$campos = $twig->render('create-account-campos.html', $common + [
    'modo_edicao' => true,
    'ano_atual' => 2026,
    'idade_minima' => 18,
    'versao_termos' => '1.0',
    'versao_privacidade' => '1.0'
]);

$settings = $main(
    $twig->render('settings.html', $common + ['membro_id' => $member]),
    '/<main class="definicoes-pagina">.*<\/main>/s'
);

$profile = $main(
    $twig->render('profile.html', $common + [
        'membro' => [
            'id' => $member,
            'nome' => 'Rita Fotos',
            'bio' => '',
            'gostos' => [],
            'percurso' => [],
            'fotos' => [
                ['id' => 'p1', 'nome_arquivo' => 'default.webp', 'ordem' => 0, 'pendente' => true, 'pronta' => 'a-preparar.webp'],
                ['id' => 'p2', 'nome_arquivo' => 'pronta.webp', 'ordem' => 1, 'pendente' => false, 'pronta' => 'pronta.webp']
            ]
        ],
        'primeiro_gosto' => '',
        'idade' => 30,
        'id' => $member,
        'ligados' => false,
        'halloween_enabled' => false,
        'gostos_comuns' => 0,
        'gostos_parecidos' => 0,
        'gostos_convite' => false
    ]),
    '/<main id="perfil".*?<\/main>/s'
);

file_put_contents($argv[1], json_encode(['campos' => $campos, 'settings' => $settings, 'profile' => $profile], JSON_UNESCAPED_UNICODE));
