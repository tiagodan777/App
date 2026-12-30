<?php
declare(strict_types=1);

namespace App\CMS;

use App\Validate\Validate;

class Member {
    public const TERMS_VERSION = '1.0';
    public const PRIVACY_VERSION = '1.0';
    private $db;

    public function __construct($db) {
        $this->db = $db;
    }

    public function recordLegalAcceptance(string $memberId): void {
        $this->db->runSQL(
            'INSERT INTO aceitacoes_legais (membro_id, documento, versao)
                VALUES (:id1, :terms, :terms_version), (:id2, :privacy, :privacy_version)',
            [
                'id1' => $memberId,
                'terms' => 'terms',
                'terms_version' => self::TERMS_VERSION,
                'id2' => $memberId,
                'privacy' => 'privacy',
                'privacy_version' => self::PRIVACY_VERSION
            ]
        );
    }

    public function prepareAccountForm(array $input, array $sections, bool $creating): array {
        $value = static fn(string $key): string => is_scalar($input[$key] ?? null) ? trim((string) $input[$key]) : '';
        $selected = array_fill_keys($sections, true);
        $has = static fn(string $section): bool => isset($selected[$section]);
        $data = [
            'primeiro_nome' => $value('primeiro_nome'),
            'ultimo_nome' => $value('ultimo_nome'),
            'genero' => $value('genero'),
            'gostos' => $this->normalizarGostos($input['gostos'] ?? []),
            'percurso' => Percurso::fromInput($input),
            'telefone' => $value('telefone'),
            'email' => $value('email'),
            'sobre_ti' => $value('sobre_ti'),
            'password' => is_string($input['password'] ?? null) ? $input['password'] : ''
        ];
        $day = (int) $value('dia');
        $month = (int) $value('mes');
        $year = (int) $value('ano');
        $data['nascimento'] = checkdate($month, $day, $year) ? sprintf('%04d-%02d-%02d', $year, $month, $day) : '';
        $errors = [];
        $changes = [];
        if ($has('nome')) {
            if (!Validate::isText($data['primeiro_nome'], 1, 60)) {
                $errors['primeiro_nome'] = 'Indica o primeiro nome.';
            }
            if (!Validate::isText($data['ultimo_nome'], 1, 60)) {
                $errors['ultimo_nome'] = 'Indica o último nome.';
            }
            $changes += [
                'primeiro_nome' => $data['primeiro_nome'],
                'ultimo_nome' => $data['ultimo_nome'],
                'nome_seo' => \create_seo_name($data['primeiro_nome'] . ' ' . $data['ultimo_nome'])
            ];
        }
        if ($has('nascimento')) {
            if (!Validate::isAdult($data['nascimento'])) {
                $errors['nascimento'] = 'Indica uma data válida. Tens de ter pelo menos 18 anos.';
            }
            $changes['nascimento'] = $data['nascimento'];
        }
        if ($has('sexo')) {
            if (!Validate::isGenero($data['genero'])) {
                $errors['genero'] = 'Escolhe um género válido.';
            }
            $changes['genero'] = $data['genero'];
        }
        if ($has('gostos')) {
            $changes['gostos'] = $data['gostos'];
        }
        if ($has('situacao') || $has('percurso')) {
            // A situação escolhe as perguntas; os textos são opcionais.
            $messages = [
                'curso' => 'Usa até 80 caracteres no curso.',
                'instituicao' => 'Usa até 80 caracteres no sítio onde estudas.',
                'profissao' => 'Usa até 80 caracteres na profissão.',
                'local_trabalho' => 'Usa até 80 caracteres no sítio onde trabalhas.'
            ];
            foreach ($messages as $field => $message) {
                if (!Percurso::valid($data['percurso'][$field])) {
                    $errors[$field] = $message;
                }
            }
            $changes['percurso'] = $data['percurso'];
        }
        if ($has('contactos')) {
            if (!Validate::isEmail($data['email'])) {
                $errors['email'] = 'Indica um email válido.';
            }
            /*
             * O telefone é opcional.
             * Só é validado quando a pessoa realmente o preenche.
             */
            if ($data['telefone'] !== '' && !Validate::isPhone($data['telefone'])) {
                $errors['telefone'] = 'Indica um número de telefone válido.';
            }
            $changes += ['telefone' => $data['telefone'], 'email' => $data['email']];
        }
        if ($has('descricao')) {
            $changes['sobre_ti'] = $data['sobre_ti'];
        }
        $confirmation = is_string($input['confirma_password'] ?? null) ? $input['confirma_password'] : '';
        $passwordRequested =
            $has('palavra-passe') &&
            ($creating || count($sections) === 1 || $data['password'] !== '' || $confirmation !== '');
        if ($passwordRequested) {
            if (!Validate::isPassword($data['password'])) {
                $errors['password'] = 'Usa pelo menos 8 caracteres, uma maiúscula, uma minúscula e um número.';
            } elseif ($data['password'] !== $confirmation) {
                $errors['confirma_password'] = 'As palavras-passe não são idênticas.';
            }
            $changes['password'] = $data['password'];
        }
        if ($creating) {
            if ($value('aceitou_termos') !== '1') {
                $errors['aceitou_termos'] = 'Aceita os Termos de Utilização.';
            }
            if ($value('aceitou_privacidade') !== '1') {
                $errors['aceitou_privacidade'] = 'Confirma a Política de Privacidade.';
            }
        }
        return ['data' => $data, 'changes' => $changes, 'errors' => $errors];
    }

    /** @return string[] nomes dos gostos do membro */
    public function tasteNames(string $id): array {
        return array_map('strval', $this->db->runSQL(
            'SELECT h.nome
                FROM hobbies h
                INNER JOIN membros_gostos mg ON mg.hobbie_id = h.id
                WHERE mg.membro_id = :id',
            ['id' => $id]
        )->fetchAll(\PDO::FETCH_COLUMN));
    }

    public function get(string $id): array|false {
        $member = $this->db->runSQL(
            "SELECT m.id, m.primeiro_nome, m.ultimo_nome, CONCAT(m.primeiro_nome, ' ', m.ultimo_nome) AS nome,
                m.nascimento, m.genero, m.objetivo, m.telefone, m.email, m.bio, m.nome_seo
                FROM membros m
                WHERE m.id = :id
                LIMIT 1",
            ['id' => $id]
        )->fetch();
        if (!$member) {
            return false;
        }
        /*
         * Fotos ainda a preparar entram na sua posição, com o placeholder em vez da imagem:
         * assim nunca aparece uma foto antiga no lugar de uma nova.
         * 'pronta' é o nome que a foto terá quando o worker a acabar.
         */
        $member['fotos'] = array_map(
            static function (array $photo): array {
                $pending = ($photo['status'] ?? null) === 'pendente';
                $name = (string) $photo['nome_arquivo'];
                return [
                    'id' => $photo['id'],
                    'nome_arquivo' => $pending ? 'default.webp' : $name,
                    'ordem' => $photo['ordem'],
                    'pendente' => $pending,
                    'pronta' => $pending ? Image::readyProfileName($name) : $name
                ];
            },
            $this->db->runSQL(
                "SELECT id, nome_arquivo, ordem, status
                    FROM fotos_perfil
                    WHERE membro_id = :id AND ( status IS NULL OR status <> 'erro' )
                    ORDER BY ordem IS NULL, ordem, id",
                ['id' => $id]
            )->fetchAll()
        );
        $member['gostos'] = $this->db->runSQL(
            'SELECT h.nome
                FROM hobbies h
                INNER JOIN membros_gostos mg ON mg.hobbie_id = h.id
                WHERE mg.membro_id = :id
                ORDER BY h.nome',
            ['id' => $id]
        )->fetchAll();
        $member += (new Percurso($this->db))->forMember($id);
        if (!$member['fotos']) {
            $member['fotos'] = [[
                'id' => null,
                'nome_arquivo' => 'default.webp',
                'ordem' => 1,
                'pendente' => false,
                'pronta' => 'default.webp'
            ]];
        }
        return $member;
    }

    public function create(array $member): string|false {
        $tastes = $this->normalizarGostos($member['gostos'] ?? []);
        $member['email'] = $this->normalizarEmail((string) ($member['email'] ?? ''));
        /*
         * Se não existir telefone, guarda NULL.
         * Isto permite várias contas sem telefone apesar do índice UNIQUE.
         */
        $member['telefone'] = $this->normalizarTelefone((string) ($member['telefone'] ?? ''));
        $password = password_hash((string) ($member['password'] ?? ''), PASSWORD_DEFAULT);
        if ($password === false) {
            throw new \RuntimeException('Não foi possível proteger a palavra-passe.');
        }
        $managesTransaction = !$this->db->inTransaction();
        try {
            if ($managesTransaction) {
                $this->db->beginTransaction();
            }
            $this->db->runSQL(
                'INSERT INTO membros ( primeiro_nome, ultimo_nome, nascimento, genero, telefone, email, bio, password,
                    nome_seo )
                    VALUES ( :primeiro_nome, :ultimo_nome, :nascimento, :genero, :telefone, :email, :bio, :password,
                    :nome_seo )',
                [
                    'primeiro_nome' => $member['primeiro_nome'],
                    'ultimo_nome' => $member['ultimo_nome'],
                    'nascimento' => $member['nascimento'],
                    'genero' => $member['genero'],
                    'telefone' => $member['telefone'],
                    'email' => $member['email'],
                    'bio' => $member['sobre_ti'],
                    'password' => $password,
                    'nome_seo' => $member['nome_seo']
                ]
            );
            $id = $this->db->runSQL(
                'SELECT id
                    FROM membros
                    WHERE email = :email
                    LIMIT 1',
                ['email' => $member['email']]
            )->fetchColumn();
            if (!$id) {
                throw new \RuntimeException('Não foi possível obter o membro criado.');
            }
            $this->sincronizarGostos((string) $id, $tastes);
            if (is_array($member['percurso'] ?? null)) {
                (new Percurso($this->db))->save((string) $id, $member['percurso']);
            }
            if ($managesTransaction) {
                $this->db->commit();
            }
            return (string) $id;
        } catch (\Throwable $error) {
            if ($managesTransaction && $this->db->inTransaction()) {
                $this->db->rollBack();
            }
            if ($error instanceof \PDOException && (int) ($error->errorInfo[1] ?? 0) === 1062) {
                return false;
            }
            throw $error;
        }
    }

    public function update(string $id, array $changes): bool {
        if (trim($id) === '') {
            return false;
        }
        $hasTastes = array_key_exists('gostos', $changes);
        $tastes = $hasTastes ? $this->normalizarGostos($changes['gostos']) : [];
        $pathValues = is_array($changes['percurso'] ?? null) ? $changes['percurso'] : null;
        unset($changes['gostos'], $changes['percurso'], $changes['dia'], $changes['mes'], $changes['ano']);
        $columns = [
            'primeiro_nome' => 'primeiro_nome',
            'ultimo_nome' => 'ultimo_nome',
            'nascimento' => 'nascimento',
            'genero' => 'genero',
            'nome_seo' => 'nome_seo'
        ];
        $sets = [];
        $params = ['id' => $id];
        foreach ($columns as $key => $column) {
            if (!array_key_exists($key, $changes)) {
                continue;
            }
            $sets[] = $column . ' = :' . $key;
            $params[$key] = trim((string) $changes[$key]);
        }
        if (array_key_exists('telefone', $changes)) {
            $sets[] = 'telefone = :telefone';
            /*
             * Apagar o conteúdo do campo passa a remover o telefone
             * da conta, guardando NULL em vez de ''.
             */
            $params['telefone'] = $this->normalizarTelefone((string) $changes['telefone']);
        }
        if (array_key_exists('email', $changes)) {
            $sets[] = 'email = :email';
            $params['email'] = $this->normalizarEmail((string) $changes['email']);
        }
        if (array_key_exists('sobre_ti', $changes)) {
            $sets[] = 'bio = :bio';
            $params['bio'] = trim((string) $changes['sobre_ti']);
        }
        if (!empty($changes['password'])) {
            $sets[] = 'password = :password';
            $params['password'] = password_hash((string) $changes['password'], PASSWORD_DEFAULT);
            if ($params['password'] === false) {
                throw new \RuntimeException('Não foi possível proteger a palavra-passe.');
            }
        }
        if (!$sets && !$hasTastes && $pathValues === null) {
            return true;
        }
        $managesTransaction = !$this->db->inTransaction();
        try {
            if ($managesTransaction) {
                $this->db->beginTransaction();
            }
            if ($sets) {
                $this->db->runSQL('UPDATE membros SET ' . implode(', ', $sets) . ' WHERE id = :id', $params);
            }
            if ($hasTastes) {
                $this->sincronizarGostos($id, $tastes);
            }
            if ($pathValues !== null) {
                (new Percurso($this->db))->save($id, $pathValues);
            }
            if ($managesTransaction) {
                $this->db->commit();
            }
            return true;
        } catch (\Throwable $error) {
            if ($managesTransaction && $this->db->inTransaction()) {
                $this->db->rollBack();
            }
            if ($error instanceof \PDOException && (int) ($error->errorInfo[1] ?? 0) === 1062) {
                return false;
            }
            throw $error;
        }
    }

    private function normalizarEmail(string $email): string {
        return mb_strtolower(trim($email), 'UTF-8');
    }

    private function normalizarTelefone(string $phone): ?string {
        $phone = trim($phone);
        if ($phone === '') {
            return null;
        }
        $normalized = (string) preg_replace('/\D+/', '', $phone);
        return $normalized === '' ? null : $normalized;
    }

    private function normalizarGostos($tastes): array {
        if (!is_array($tastes)) {
            return [];
        }
        $result = [];
        foreach ($tastes as $taste) {
            if (!is_scalar($taste)) {
                continue;
            }
            $taste = trim((string) $taste);
            if ($taste !== '') {
                $result[mb_strtolower($taste, 'UTF-8')] = $taste;
            }
        }
        return array_values($result);
    }

    private function sincronizarGostos(string $memberId, array $tastes): void {
        $this->db->runSQL(
            'DELETE
                FROM membros_gostos
                WHERE membro_id = :id',
            ['id' => $memberId]
        );
        foreach ($tastes as $taste) {
            $this->db->runSQL(
                'INSERT IGNORE INTO hobbies (nome)
                    VALUES (:nome)',
                ['nome' => $taste]
            );
            $hobbyId = $this->db->runSQL(
                'SELECT id
                    FROM hobbies
                    WHERE nome = :nome
                    LIMIT 1',
                ['nome' => $taste]
            )->fetchColumn();
            if (!$hobbyId) {
                throw new \RuntimeException('Não foi possível guardar um gosto.');
            }
            $this->db->runSQL(
                'INSERT IGNORE INTO membros_gostos ( membro_id, hobbie_id )
                    VALUES ( :member, :hobby )',
                ['member' => $memberId, 'hobby' => $hobbyId]
            );
        }
    }

    public function login(string $username, string $password): array|false {
        $username = trim($username);
        if ($username === '' || $password === '') {
            return false;
        }
        $select = "SELECT m.id, m.primeiro_nome, m.ultimo_nome, m.nascimento, m.genero, m.objetivo, m.email, m.telefone,
            m.password, m.adesao, m.bio, m.nome_seo, COALESCE( ( SELECT CASE WHEN fp.status = 'pendente' THEN 'default.webp' ELSE fp.nome_arquivo END
            FROM fotos_perfil fp
            WHERE fp.membro_id = m.id AND ( fp.status IS NULL OR fp.status <> 'erro' )
            ORDER BY fp.ordem IS NULL, fp.ordem
            LIMIT 1 ), 'default.webp' ) AS foto_perfil
            FROM membros m
            WHERE ";
        if (filter_var($username, FILTER_VALIDATE_EMAIL)) {
            $condition = 'LOWER(TRIM(m.email)) = :username';
            $username = $this->normalizarEmail($username);
        } else {
            $condition = "REPLACE(
                    REPLACE(
                        REPLACE(
                            REPLACE(
                                REPLACE(
                                    REPLACE(
                                        REPLACE(
                                            TRIM(m.telefone),
                                            '+',
                                            ''
                                        ),
                                        ' ',
                                        ''
                                    ),
                                    '-',
                                    ''
                                ),
                                '(',
                                ''
                            ),
                            ')',
                            ''
                        ),
                        '.',
                        ''
                    ),
                    '/',
                    ''
                ) = :username";
            $telefone = $this->normalizarTelefone($username);
            if ($telefone === null) {
                return false;
            }
            $username = $telefone;
        }
        if ($username === '') {
            return false;
        }
        $sql = $select . $condition . ' AND ' . Validate::adultSqlColumnCondition('m.nascimento') . ' LIMIT 1';
        $member = $this->db->runSQL($sql, ['username' => $username])->fetch();
        if (!$member || !password_verify($password, (string) $member['password'])) {
            return false;
        }
        if (password_needs_rehash((string) $member['password'], PASSWORD_DEFAULT)) {
            $hash = password_hash($password, PASSWORD_DEFAULT);
            if ($hash !== false) {
                $this->db->runSQL(
                    'UPDATE membros
                        SET password = :password
                        WHERE id = :id',
                    ['password' => $hash, 'id' => $member['id']]
                );
                $member['password'] = $hash;
            }
        }
        return $member;
    }

    public function delete(string $id): bool {
        if (trim($id) === '') {
            return false;
        }
        $photos = $this->db->runSQL(
            'SELECT nome_arquivo
                FROM fotos_perfil
                WHERE membro_id = :id',
            ['id' => $id]
        )->fetchAll(\PDO::FETCH_COLUMN);
        $messageFiles = $this->db->runSQL(
            'SELECT ficheiro_nome
                FROM mensagens_chat
                WHERE ( emissor_id = :id1 OR destinatario_id = :id2 ) AND ficheiro_nome IS NOT NULL',
            ['id1' => $id, 'id2' => $id]
        )->fetchAll(\PDO::FETCH_COLUMN);
        $pair = ['id1' => $id, 'id2' => $id];
        $one = ['id' => $id];
        $deletes = [
            // As reações de outras pessoas também pertencem às conversas removidas.
            ['DELETE FROM mensagens_reacoes WHERE membro_id = :id OR mensagem_id IN
                (SELECT id FROM mensagens_chat WHERE emissor_id = :id1 OR destinatario_id = :id2)', $one + $pair],
            ...(MessageTaste::available($this->db) ? [['DELETE FROM mensagens_gosto WHERE mensagem_id IN
                (SELECT id FROM mensagens_chat WHERE emissor_id = :id1 OR destinatario_id = :id2)', $pair]] : []),
            ['DELETE FROM mensagens_chat WHERE emissor_id = :id1 OR destinatario_id = :id2', $pair],
            ['DELETE FROM mensagens_apagadas WHERE emissor_id = :id1 OR destinatario_id = :id2', $pair],
            ['DELETE FROM mensagens_conversas_ocultas WHERE membro_id = :id1 OR outro_id = :id2', $pair],
            ['DELETE FROM mensagens WHERE pessoa_enviou = :id1 OR pessoa_recebeu = :id2', $pair],
            ['DELETE FROM notificacao WHERE emissor_id = :id1 OR destinatario_id = :id2', $pair],
            ['DELETE FROM bloqueados WHERE pessoa_bloqueou_id = :id1 OR pessoa_bloqueada_id = :id2', $pair],
            ['DELETE FROM denuncias WHERE membro_denuncia = :id1 OR membro_denunciado = :id2', $pair],
            ['DELETE FROM ligacoes_membros WHERE membro_a_id = :id1 OR membro_b_id = :id2', $pair],
            ...(ConversationContinuation::available($this->db)
                ? [['DELETE FROM conversas_continuacao WHERE membro_a_id = :id1 OR membro_b_id = :id2', $pair]] : []),
            ['DELETE FROM membro_hoje WHERE membro_id = :id', $one],
            ['DELETE FROM estado_app_membro WHERE membro_id = :id', $one],
            ['DELETE FROM localizacoes WHERE membro_id = :id', $one],
            ['DELETE FROM token WHERE membro_id = :id', $one],
            ['DELETE FROM localizacao_membro WHERE membro_id = :id', $one],
            ...(HomeLocation::available($this->db) ? [
                ['DELETE FROM casa_membro WHERE membro_id = :id', $one],
                ['DELETE FROM casa_pergunta WHERE membro_id = :id', $one],
                ['DELETE FROM casa_noites WHERE membro_id = :id', $one]
            ] : []),
            ['DELETE FROM membros_gostos WHERE membro_id = :id', $one],
            ...(AppVersions::available($this->db) ? [['DELETE FROM versoes_app WHERE membro_id = :id', $one]] : []),
            ...(LocationMeter::available($this->db) ? [
                ['DELETE FROM localizacao_medidor_estado WHERE membro_id = :id', $one],
                ['DELETE FROM localizacao_medidor_paragens WHERE membro_id = :id', $one]
            ] : []),
            ...(Percurso::available($this->db) ? [['DELETE FROM membros_percurso WHERE membro_id = :id', $one]] : []),
            ['DELETE FROM fotos_perfil WHERE membro_id = :id', $one]
        ];
        try {
            $this->db->beginTransaction();
            foreach ($deletes as [$sql, $params]) {
                $this->db->runSQL($sql, $params);
            }
            $deleted =
                $this->db->runSQL(
                    'DELETE
                        FROM membros
                        WHERE id = :id',
                    ['id' => $id]
                )->rowCount() === 1;
            $this->db->commit();
        } catch (\Throwable $error) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            throw $error;
        }
        if (!$deleted) {
            return false;
        }
        $this->apagarFicheiros(
            $photos,
            [
                APP_ROOT . '/public/imagens/fotos-perfil/',
                APP_ROOT . '/public/imagens/fotos-perfil-originais/',
                APP_ROOT . '/public/imagens/fotos-perfil-temp/'
            ],
            ['default.webp']
        );
        $this->apagarFicheiros($messageFiles, [APP_ROOT . '/public/media/mensagens/']);
        return true;
    }

    private function apagarFicheiros(array $names, array $directories, array $protected = []): void {
        foreach (array_unique($names) as $name) {
            $name = basename(trim((string) $name));
            if ($name === '' || in_array($name, $protected, true)) {
                continue;
            }
            foreach ($directories as $directory) {
                $path = rtrim($directory, '/') . '/' . $name;
                if (is_file($path) && !@unlink($path)) {
                    error_log('Não foi possível apagar: ' . $path);
                }
            }
        }
    }

    public function exists(string $id): bool {
        return (bool) $this->db->runSQL('SELECT 1 FROM membros WHERE id = :id LIMIT 1', ['id' => $id])->fetchColumn();
    }

    public function emailVerified(string $id): bool {
        return (bool) $this->db->runSQL('SELECT email_verificado_em FROM membros WHERE id = :id LIMIT 1', ['id' => $id])->fetchColumn();
    }
}