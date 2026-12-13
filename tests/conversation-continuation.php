<?php
declare(strict_types=1);

// Regras de proximidade para mensagens e Heys entre pessoas não ligadas (ConversationContinuation).

define('APP_ROOT', dirname(__DIR__));
define('DOC_ROOT', '/');

require APP_ROOT . '/vendor/autoload.php';
require APP_ROOT . '/src/functions.php';
require __DIR__ . '/TestDatabase.php';

use App\CMS\ConversationContinuation as Continuation;

$checks = 0;

function check(bool $condition, string $message): void {
    global $checks;
    if (!$condition) throw new RuntimeException($message);
    $checks++;
}

function same($expected, $actual, string $message): void {
    check($expected === $actual, $message . ': ' . json_encode($actual, JSON_UNESCAPED_UNICODE));
}

$db = new TestDatabase();
$ids = [
    'a' => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'b' => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'd' => 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    'e' => 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
];
foreach (array_values($ids) as $i => $id) {
    $db->runSQL('INSERT INTO membros (id, primeiro_nome, ultimo_nome, nascimento, genero, email, password, nome_seo)
        VALUES (:id, :first, :last, :birth, :gender, :email, :password, :seo)', [
        'id' => $id, 'first' => 'Pessoa ' . $i, 'last' => 'Teste', 'birth' => '1990-01-01', 'gender' => 'M',
        'email' => $i . '@example.test', 'password' => 'x', 'seo' => 'teste'
    ]);
}
['a' => $a, 'b' => $b, 'd' => $d, 'e' => $e] = $ids;

$messages = new App\CMS\Message($db);
$connections = new App\CMS\MemberConnection($db);
$rules = new Continuation($db);
$clock = 0;

// Cada envio tem um instante próprio para a ordem do "primeiro contacto" ser determinística.
function sendMessage(string $from, string $to, bool $inRadius): array {
    global $rules, $messages, $db, $clock;
    $result = $rules->check($from, $to, 'message', $inRadius);
    if ($result['allowed']) {
        $id = $messages->send($from, $to, 'Olá', []);
        $db->runSQL('UPDATE mensagens_chat SET criada_em = :at WHERE id = :id',
            ['at' => sprintf('2026-12-01 10:%02d:00', ++$clock), 'id' => $id]);
        $rules->recordSent($from, $to, 'message', $inRadius);
    }
    return $result;
}

function sendHey(string $from, string $to, bool $inRadius): array {
    global $rules, $db, $clock;
    $result = $rules->check($from, $to, 'hey', $inRadius);
    if ($result['allowed']) {
        $db->runSQL("INSERT INTO notificacao (emissor_id, destinatario_id, tipo, lida, criada_em)
            VALUES (:from, :to, 'hey', 0, :at)", ['from' => $from, 'to' => $to, 'at' => sprintf('2026-12-01 10:%02d:00', ++$clock)]);
        $rules->recordSent($from, $to, 'hey', $inRadius);
    }
    return $result;
}

// Sem contacto anterior, fora do raio ninguém começa uma conversa.
same(null, $rules->lastSenderId($a, $b), 'Sem contacto inicial');
same('out_of_radius', sendMessage($a, $b, false)['reason'], 'Iniciar fora do raio');
same(Continuation::MESSAGE_OUT_OF_RADIUS, sendMessage($a, $b, false)['message'], 'Texto sem "100 metros"');
same('out_of_radius', sendHey($a, $b, false)['reason'], 'Hey inicial fora do raio');

// Quem inicia: 2 mensagens e 2 Heys dentro do raio até haver resposta.
check(sendMessage($a, $b, true)['allowed'], '1.ª mensagem dentro do raio');
check(sendMessage($a, $b, true)['allowed'], '2.ª mensagem dentro do raio');
$third = sendMessage($a, $b, true);
same([false, 429, 'initiator_limit'], [$third['allowed'], $third['status'], $third['reason']], '3.ª mensagem recusada');
check(sendHey($a, $b, true)['allowed'], '1.º Hey dentro do raio');
check(sendHey($a, $b, true)['allowed'], '2.º Hey dentro do raio');
same(Continuation::HEY_LIMIT, sendHey($a, $b, true)['message'], '3.º Hey recusado');
same($a, $rules->lastSenderId($b, $a), 'Último contacto');
same('out_of_radius', sendMessage($a, $b, false)['reason'], 'Quem enviou por último não envia à distância');
same(false, $rules->pendingFor($a, $b), 'Sem pedido antes de resposta à distância');

// Quem recebeu responde fora do raio: cria pedido pendente, com 2 mensagens e 2 Heys.
check(sendMessage($b, $a, false)['allowed'], 'Quem recebeu responde à distância');
same(true, $rules->pendingFor($a, $b), 'Cartão para quem iniciou');
same(false, $rules->pendingFor($b, $a), 'Sem cartão para quem pediu');
check(sendMessage($b, $a, false)['allowed'], '2.ª resposta à distância');
same([429, Continuation::MESSAGE_WAITING], array_values(array_intersect_key(sendMessage($b, $a, false), ['status' => 0, 'message' => 0])), '3.ª resposta à distância');
check(sendHey($b, $a, false)['allowed'], 'Hey de resposta à distância');
check(sendHey($b, $a, false)['allowed'], '2.º Hey à distância');
same('waiting', sendHey($b, $a, false)['reason'], '3.º Hey à distância');

// Quem iniciou continua sem poder enviar fora do raio, mas dentro do raio já não tem limite.
same([403, 'decide_first', Continuation::DECIDE_FIRST], array_values(array_intersect_key(sendMessage($a, $b, false), ['status' => 0, 'reason' => 0, 'message' => 0])), 'Com pedido por decidir, decide no cartão');
same('decide_first', sendHey($a, $b, false)['reason'], 'Hey com pedido por decidir');
check(sendMessage($a, $b, true)['allowed'], 'Depois da resposta, sem limite dentro do raio');
check(sendHey($a, $b, true)['allowed'], 'Depois da resposta, Heys sem limite dentro do raio');

// Recusar: só quem iniciou decide; não é bloqueio, voltam as regras de proximidade.
same(false, $rules->decline($b, $a), 'Quem pediu não pode recusar');
same(false, $rules->accept($b, $a), 'Quem pediu não pode aceitar');
same(true, $rules->decline($a, $b), 'Recusar');
same(false, $rules->pendingFor($a, $b), 'Sem cartão depois de recusar');
same(false, $connections->areConnected($a, $b), 'Recusar não liga');
same(Continuation::DECLINED, sendMessage($b, $a, false)['message'], 'Depois de recusar, à distância não');
same('declined', sendHey($b, $a, false)['reason'], 'Depois de recusar, Hey à distância não');
same(false, $rules->decline($a, $b), 'Recusar duas vezes');
check(sendMessage($b, $a, true)['allowed'], 'Dentro do raio voltam a falar');
same(0, (int) $db->runSQL("SELECT COUNT(*) FROM conversas_continuacao WHERE estado = 'recusada'")->fetchColumn(), 'Recusa apagada');
same('out_of_radius', sendMessage($b, $a, false)['reason'], 'Sem recusa, vale o último contacto');
check(sendMessage($a, $b, true)['allowed'], 'Resposta perto');
check(sendMessage($b, $a, false)['allowed'], 'A recusa acaba quando voltam a falar perto; novo pedido');
same(true, $rules->pendingFor($a, $b), 'Novo cartão depois de voltarem a estar perto');

// Aceitar: cria a ligação, como o "conectar".
same(true, $rules->accept($a, $b), 'Aceitar');
same(true, $connections->areConnected($a, $b), 'Aceitar liga as duas pessoas');
same(false, $rules->pendingFor($a, $b), 'Sem cartão depois de aceitar');
same(false, $rules->accept($a, $b), 'Aceitar duas vezes');

// Se a ligação for removida depois, um novo envio à distância volta a pedir.
$connections->disconnect($a, $b);
same('out_of_radius', sendMessage($b, $a, false)['reason'], 'Depois de desligar, vale o último contacto');
check(sendMessage($a, $b, true)['allowed'], 'Mensagem perto depois de desligar');
check(sendMessage($b, $a, false)['allowed'], 'Depois de desligar, quem recebeu pode voltar a pedir');
same(true, $rules->pendingFor($a, $b), 'Novo pedido depois de desligar');

// O primeiro contacto pode ser um Hey; o outro par é independente.
// Par com história: E falou primeiro há muito tempo; agora D escreve perto e E responde de longe.
check(sendMessage($e, $d, true)['allowed'], 'Conversa antiga de E');
check(sendMessage($d, $e, true)['allowed'], 'D responde perto');
check(sendMessage($e, $d, false)['allowed'], 'E responde de longe mesmo tendo falado primeiro');
same(true, $rules->pendingFor($d, $e), 'Cartão para D');
same(true, $rules->decline($d, $e), 'D recusa');
$db->runSQL('DELETE FROM conversas_continuacao');
check(sendHey($d, $e, true)['allowed'], 'Hey inicial');
check(sendHey($e, $d, false)['allowed'], 'Hey de volta à distância');
same(true, $rules->pendingFor($d, $e), 'Cartão depois de um Hey à distância');
same(false, $rules->pendingFor($a, $e), 'Pares independentes');

// Sem a tabela (antes da migração) valem as regras antigas.
$old = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$old->exec("CREATE TABLE mensagens_chat (id INTEGER PRIMARY KEY, emissor_id TEXT, destinatario_id TEXT, criada_em TEXT);
    CREATE TABLE notificacao (id INTEGER PRIMARY KEY, emissor_id TEXT, destinatario_id TEXT, tipo TEXT, criada_em TEXT);
    INSERT INTO mensagens_chat (emissor_id, destinatario_id, criada_em) VALUES ('$a', '$b', '2026-12-01 10:00:00');");
$legacy = new Continuation($old);
same(false, Continuation::available($old), 'Tabela em falta');
same('out_of_radius', $legacy->check($b, $a, 'message', false)['reason'], 'Sem tabela, à distância não');
check($legacy->check($b, $a, 'message', true)['allowed'], 'Sem tabela, dentro do raio sim');
same(false, $legacy->recordSent($b, $a, 'message', false), 'Sem tabela, nada a registar');
same(false, $legacy->pendingFor($a, $b), 'Sem tabela, sem cartão');

// Push em inglês para quem tem o idioma "en".
[$title, $body] = App\CMS\Locale::pushText('en', 'message', 'Podem continuar a conversar', 'x',
    ['type' => 'continuation', 'from_name' => 'Pessoa 1'], true);
same(['You can keep talking', "You're no longer near Pessoa 1, but your chat stays open at any distance."], [$title, $body], 'Push em inglês');
same(['Podem continuar a conversar', 'x'], App\CMS\Locale::pushText('pt', 'message', 'Podem continuar a conversar', 'x', ['type' => 'continuation'], true), 'Push em português');

echo "conversation-continuation: {$checks} verificações\n";
