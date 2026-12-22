<?php
namespace App\Email {
    // Sem SMTP: os controladores são reais, nenhum email sai deste teste.
    final class Email {
        public function __construct(array $config) {}
        public function sendEmail(string $from, string $to, string $subject, string $body): bool { return true; }
    }
}
namespace {
    /*
     * Fixture HTTP com estado: a mesma base SQLite e a mesma pasta da app servem vários pedidos,
     * para seguir a criação de conta e a edição do perfil (fotos incluídas) de ponta a ponta.
     * Só funciona com MARGOT_ISOLATED_TESTS=1 e MARGOT_PHOTO_STATE=<pasta temporária>.
     * Usado por tests/profile-photos-http.mjs.
     */
    $state = (string) getenv('MARGOT_PHOTO_STATE');
    if (getenv('MARGOT_ISOLATED_TESTS') !== '1' || $state === '' || !is_dir($state)) {
        http_response_code(404);
        exit;
    }
    define('TEST_SOURCE_ROOT', dirname(__DIR__));
    define('APP_ROOT', $state . '/app');
    define('DOC_ROOT', '/');
    define('DOMAIN', 'https://margot.test');
    if (isset($_GET['inline'])) {
        // Segundos que o pedido pode gastar a preparar fotos antes de as passar ao worker.
        define('PROFILE_PHOTO_INLINE_SECONDS', (float) $_GET['inline']);
    }
    require TEST_SOURCE_ROOT . '/vendor/autoload.php';
    require TEST_SOURCE_ROOT . '/src/functions.php';
    require TEST_SOURCE_ROOT . '/src/http.php';
    require TEST_SOURCE_ROOT . '/src/rate-limit.php';
    require __DIR__ . '/TestDatabase.php';
    $db = new TestDatabase('sqlite:' . $state . '/db.sqlite');
    $cms = new class($db) extends App\CMS\CMS {
        public function __construct($db) { $this->db = $db; }
    };
    $session = $cms->getSession();
    $session->id = (string) ($_GET['as'] ?? '');
    $session->foto_perfil = (string) ($_GET['session_photo'] ?? '');
    $_SESSION['id'] = $session->id;
    $_SESSION['csrf_token'] = str_repeat('c', 64);
    $cookie = $cms->getCookie();
    $push_config = [];
    $email_config = ['admin_email' => 'noreply@example.test'];
    $twig = new class {
        public function render($template, $data = []) {
            return json_encode(['template' => $template, 'data' => $data], JSON_UNESCAPED_UNICODE);
        }
    };
    $page = basename((string) ($_GET['route'] ?? ''));

    // Estado só para as verificações: linhas de fotos_perfil e ficheiros gerados.
    if ($page === '__state') {
        $member = (string) ($_GET['member'] ?? '');
        if (isset($_GET['email'])) {
            $member = (string) $db->runSQL('SELECT id FROM membros WHERE email = :email', ['email' => $_GET['email']])->fetchColumn();
        }
        $rows = $db->runSQL(
            'SELECT id, nome_arquivo, ordem, status FROM fotos_perfil WHERE membro_id = :id ORDER BY ordem, id',
            ['id' => $member]
        )->fetchAll();
        $files = [];
        foreach (['fotos-perfil', 'fotos-perfil-originais', 'fotos-perfil-temp'] as $folder) {
            $path = APP_ROOT . '/public/imagens/' . $folder;
            $files[$folder] = is_dir($path) ? array_values(array_diff(scandir($path), ['.', '..'])) : [];
        }
        $data = $db->runSQL(
            'SELECT id, primeiro_nome, ultimo_nome, nascimento, genero, bio, email FROM membros WHERE id = :id',
            ['id' => $member]
        )->fetch();
        $tastes = $db->runSQL(
            'SELECT h.nome FROM hobbies h INNER JOIN membros_gostos mg ON mg.hobbie_id = h.id WHERE mg.membro_id = :id ORDER BY h.nome',
            ['id' => $member]
        )->fetchAll(PDO::FETCH_COLUMN);
        $last = is_file(APP_ROOT . '/last-session.json') ? json_decode((string) file_get_contents(APP_ROOT . '/last-session.json'), true) : null;
        echo json_encode(['fotos' => $rows, 'ficheiros' => $files, 'membro' => $data, 'gostos' => $tastes, 'sessao' => $last]);
        exit;
    }
    // Faz o trabalho do profile-image-worker.php para este membro.
    if ($page === '__worker') {
        $remaining = $cms->getImage()->processPendingProfilePhotos((string) ($_GET['member'] ?? ''));
        echo json_encode(['pendentes' => $remaining]);
        exit;
    }
    $id = $_GET['target'] ?? null;
    if (!is_file(TEST_SOURCE_ROOT . '/src/pages/' . $page . '.php')) {
        http_response_code(404);
        exit;
    }
    register_shutdown_function(static function () {
        // O JSON da resposta já saiu; a sessão fica num ficheiro para as verificações.
        file_put_contents(APP_ROOT . '/last-session.json', json_encode($_SESSION));
    });
    require TEST_SOURCE_ROOT . '/src/request-guards.php';
    require TEST_SOURCE_ROOT . '/src/pages/' . $page . '.php';
}
