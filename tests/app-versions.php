<?php
declare(strict_types=1);
// Versão da app por membro: validação, gravação, tabela em falta e eliminação da conta (SQLite em memória).
define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');
require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\AppVersions;
use App\CMS\Member;

$checks = 0;
function checkVersion(bool $ok, string $label): void {
    global $checks;
    if (!$ok) throw new RuntimeException('FAIL: ' . $label);
    $checks++;
}

checkVersion(AppVersions::valid('ios', '1.4', '3') && AppVersions::valid('android', '1.2.5', '9'), 'versões normais');
foreach ([['web', '1.4', '3'], ['ios', '1.4<b>', '3'], ['ios', '', '3'], ['ios', '1.4', ''], ['ios', 1.4, 3],
    ['ios', null, null], [['ios'], '1.4', '3'], ['ios', "1.4\n", '3'], ['ios', '1.4', str_repeat('9', 20)]] as $bad) {
    checkVersion(!AppVersions::valid(...$bad), 'recusar ' . json_encode($bad));
}

$db = new TestDatabase();
$a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
$b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
$c = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
foreach ([$a, $b, $c] as $i => $id) {
    $db->runSQL("INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
        VALUES (:id, 'Pessoa', 'Teste', '1990-01-01', 'M', :email, 'x', 'teste')", ['id' => $id, 'email' => "$i@example.test"]);
}
checkVersion(!AppVersions::available($db), 'sem tabela: desligado');
checkVersion((new Member($db))->delete($c), 'sem tabela: apagar a conta continua a funcionar');

// A app nunca cria tabelas; aqui usa-se o PDO original para aplicar o SQL que se corre à mão.
(new ReflectionMethod(PDO::class, 'exec'))->invoke($db, str_replace('ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci', '',
    file_get_contents(APP_ROOT . '/database/app-versions.sql')));
checkVersion(AppVersions::available($db), 'com tabela: ligado');
$versions = new AppVersions($db);
$versions->record($a, 'ios', '1.3', '1');
$versions->record($a, 'ios', '1.4', '3');
$versions->record($a, 'android', '1.4', '9');
$versions->record($b, 'android', '1.1', '6');
$rows = $db->query("SELECT plataforma, versao || '/' || build FROM versoes_app WHERE membro_id = '$a' ORDER BY plataforma")
    ->fetchAll(PDO::FETCH_KEY_PAIR);
checkVersion($rows === ['android' => '1.4/9', 'ios' => '1.4/3'], 'uma linha por plataforma, com a última versão');
checkVersion((new Member($db))->delete($a), 'apagar a conta');
checkVersion($db->query('SELECT membro_id FROM versoes_app')->fetchAll(PDO::FETCH_COLUMN) === [$b], 'só sai a versão da conta apagada');

echo "PASS: {$checks} verificações da versão da app (SQLite).\n";
