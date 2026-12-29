<?php
declare(strict_types=1);

namespace App\CMS;

use RuntimeException;
use InvalidArgumentException;
use Throwable;

final class Message {
    private Database $db;
    private MessageAccess $access;

    public function __construct(Database $db) {
        $this->db = $db;
        $this->access = new MessageAccess($db);
    }

    public function hiddenUntil(string $membroId, string $outroId): int {
        return (int) ($this->db->runSQL(
            'SELECT ocultar_ate_id
                FROM mensagens_conversas_ocultas
                WHERE membro_id = :membro AND outro_id = :outro
                LIMIT 1',
            ['membro' => $membroId, 'outro' => $outroId]
        )->fetchColumn() ?: 0);
    }

    public function hideConversation(string $membroId, string $outroId): int {
        $ultimoId = (int) ($this->db->runSQL(
            'SELECT MAX(id)
                FROM mensagens_chat
                WHERE ( emissor_id = :eu1 AND destinatario_id = :outro1 )
                    OR ( emissor_id = :outro2 AND destinatario_id = :eu2 )',
            [
                'eu1' => $membroId,
                'outro1' => $outroId,
                'outro2' => $outroId,
                'eu2' => $membroId
            ]
        )->fetchColumn() ?: 0);

        if ($ultimoId <= 0) {
            return 0;
        }

        $this->db->runSQL(
            'INSERT INTO mensagens_conversas_ocultas
                (membro_id, outro_id, ocultar_ate_id, criada_em, atualizada_em)
                VALUES (:membro, :outro, :ultimo, NOW(6), NOW(6))
                ON DUPLICATE KEY UPDATE
                ocultar_ate_id = GREATEST(ocultar_ate_id, VALUES(ocultar_ate_id)),
                atualizada_em = NOW(6)',
            ['membro' => $membroId, 'outro' => $outroId, 'ultimo' => $ultimoId]
        );

        return $ultimoId;
    }

    public function memberPreview(string $membroId): array|false {
        $sql = "SELECT m.id, CONCAT(m.primeiro_nome, ' ', m.ultimo_nome) AS nome,
            COALESCE((
                SELECT CASE WHEN fp.status = 'pendente' THEN 'default.webp' ELSE fp.nome_arquivo END
                FROM fotos_perfil fp
                WHERE fp.membro_id COLLATE utf8mb4_unicode_ci = m.id COLLATE utf8mb4_unicode_ci
                    AND (fp.status IS NULL OR fp.status <> 'erro')
                ORDER BY fp.ordem IS NULL ASC, fp.ordem ASC, fp.id ASC
                LIMIT 1
            ), 'default.webp') AS foto
            FROM membros m
            WHERE m.id COLLATE utf8mb4_unicode_ci = :id COLLATE utf8mb4_unicode_ci
            LIMIT 1";

        $membro = $this->db->runSQL($sql, ['id' => $membroId])->fetch();

        if (!$membro) {
            return false;
        }

        $foto = basename(trim((string) $membro['foto'])) ?: 'default.webp';
        $membro['foto_url'] = DOC_ROOT . 'imagens/fotos-perfil/' . rawurlencode($foto);
        $membro['perfil_url'] = DOC_ROOT . 'profile/' . rawurlencode((string) $membro['id']);

        unset($membro['foto']);

        return $membro;
    }

    public function validReaction(string $emoji): bool {
        if (strlen($emoji) > 64 || preg_match('/\A\X\z/u', $emoji) !== 1) {
            return false;
        }

        // Um emoji pode incluir tom de pele, junções, bandeiras ou uma tecla numérica.
        $symbol = '\p{Extended_Pictographic}\x{FE0F}?\p{Emoji_Modifier}?';

        $pattern = '/\A(?:\p{Regional_Indicator}{2}|[#*0-9]\x{FE0F}?\x{20E3}|'
            . $symbol . '(?:\x{200D}' . $symbol . ')*(?:[\x{E0020}-\x{E007E}]+\x{E007F})?)\z/u';

        return preg_match($pattern, $emoji) === 1;
    }

    public function belongsToConversation(int $mensagemId, string $membroId, string $outroId): bool {
        return (bool) $this->db->runSQL(
            'SELECT 1
                FROM mensagens_chat
                WHERE id = :mensagem AND (
                    (emissor_id = :eu1 AND destinatario_id = :outro1)
                    OR (emissor_id = :outro2 AND destinatario_id = :eu2)
                )
                LIMIT 1',
            [
                'mensagem' => $mensagemId,
                'eu1' => $membroId,
                'outro1' => $outroId,
                'outro2' => $outroId,
                'eu2' => $membroId
            ]
        )->fetchColumn();
    }

    public function reactions(int $mensagemId): array {
        $linhas = $this->db->runSQL(
            'SELECT membro_id, emoji
                FROM mensagens_reacoes
                WHERE mensagem_id = :mensagem
                ORDER BY atualizada_em ASC, membro_id ASC',
            ['mensagem' => $mensagemId]
        )->fetchAll();

        return array_values(
            array_map(
                static fn(array $linha): array => [
                    'member_id' => (string) ($linha['membro_id'] ?? ''),
                    'emoji' => (string) ($linha['emoji'] ?? '')
                ],
                $linhas
            )
        );
    }

    public function withReactions(array $mensagens): array {
        if ($mensagens === []) {
            return [];
        }

        $ids = [];

        foreach ($mensagens as $mensagem) {
            $id = (int) ($mensagem['id'] ?? 0);

            if ($id > 0) {
                $ids[$id] = true;
            }
        }

        if ($ids === []) {
            return $mensagens;
        }

        $parametros = [];
        $marcadores = [];

        foreach (array_keys($ids) as $indice => $id) {
            $chave = 'reacao_id_' . $indice;
            $marcadores[] = ':' . $chave;
            $parametros[$chave] = (int) $id;
        }

        $linhas = $this->db->runSQL(
            'SELECT mensagem_id, membro_id, emoji
                FROM mensagens_reacoes
                WHERE mensagem_id IN (' . implode(', ', $marcadores) . ')
                ORDER BY mensagem_id ASC, atualizada_em ASC, membro_id ASC',
            $parametros
        )->fetchAll();

        $porMensagem = [];

        foreach ($linhas as $linha) {
            $mensagemId = (int) ($linha['mensagem_id'] ?? 0);

            if ($mensagemId <= 0) {
                continue;
            }

            $porMensagem[$mensagemId] ??= [];
            $porMensagem[$mensagemId][] = [
                'member_id' => (string) ($linha['membro_id'] ?? ''),
                'emoji' => (string) ($linha['emoji'] ?? '')
            ];
        }

        foreach ($mensagens as &$mensagem) {
            $mensagemId = (int) ($mensagem['id'] ?? 0);
            $mensagem['reactions'] = $porMensagem[$mensagemId] ?? [];
        }

        unset($mensagem);

        return $mensagens;
    }

    public function react(int $mensagemId, string $membroId, string $emoji, bool $alternar, ?string &$reactionVersion = null): array {
        $reactionVersion = null;
        if (!$this->validReaction($emoji)) {
            throw new InvalidArgumentException('Reação inválida.');
        }

        $this->db->beginTransaction();
        try {
            // Serializa alterações à mesma mensagem, incluindo pedidos repetidos.
            $message = $this->db->runSQL(
                'SELECT id FROM mensagens_chat WHERE id = :id
                    AND (emissor_id = :sender OR destinatario_id = :recipient) FOR UPDATE',
                ['id' => $mensagemId, 'sender' => $membroId, 'recipient' => $membroId]
            )->fetchColumn();
            if (!$message) throw new InvalidArgumentException('A mensagem não é válida.');

            $existente = (string) ($this->db->runSQL(
                'SELECT emoji FROM mensagens_reacoes
                    WHERE mensagem_id = :mensagem AND membro_id = :membro LIMIT 1',
                ['mensagem' => $mensagemId, 'membro' => $membroId]
            )->fetchColumn() ?: '');
            $version = null;

            if ($alternar && $existente === $emoji) {
                $this->db->runSQL(
                    'DELETE FROM mensagens_reacoes WHERE mensagem_id = :mensagem AND membro_id = :membro',
                    ['mensagem' => $mensagemId, 'membro' => $membroId]
                );
            } elseif ($existente !== $emoji) {
                $this->db->runSQL(
                    'INSERT INTO mensagens_reacoes (mensagem_id, membro_id, emoji, atualizada_em)
                        VALUES (:mensagem, :membro, :emoji, NOW(6))
                        ON DUPLICATE KEY UPDATE emoji = VALUES(emoji), atualizada_em = NOW(6)',
                    ['mensagem' => $mensagemId, 'membro' => $membroId, 'emoji' => $emoji]
                );
                $version = (string) $this->db->runSQL(
                    'SELECT atualizada_em FROM mensagens_reacoes
                        WHERE mensagem_id = :mensagem AND membro_id = :membro',
                    ['mensagem' => $mensagemId, 'membro' => $membroId]
                )->fetchColumn();
            }

            $reactions = $this->reactions($mensagemId);
            $this->db->commit();
            $reactionVersion = $version;
            return $reactions;
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
    }

    public function deleteSent(int $mensagemId, string $membroId, string $outroId): array|false {
        $mensagem = $this->db->runSQL(
            'SELECT id, emissor_id, destinatario_id, ficheiro_nome, visualizacao_unica
                FROM mensagens_chat
                WHERE id = :mensagem AND (
                    (emissor_id = :eu1 AND destinatario_id = :outro1)
                    OR (emissor_id = :outro2 AND destinatario_id = :eu2)
                )
                LIMIT 1',
            [
                'mensagem' => $mensagemId,
                'eu1' => $membroId,
                'outro1' => $outroId,
                'outro2' => $outroId,
                'eu2' => $membroId
            ]
        )->fetch();

        if (!$mensagem) {
            return false;
        }

        if ((string) ($mensagem['emissor_id'] ?? '') !== $membroId) {
            throw new InvalidArgumentException('Só podes apagar mensagens que enviaste.');
        }

        $ficheiro = basename(trim((string) ($mensagem['ficheiro_nome'] ?? '')));
        $this->db->beginTransaction();

        try {
            $this->db->runSQL(
                'INSERT INTO mensagens_apagadas
                    (mensagem_id, emissor_id, destinatario_id, apagada_em)
                    VALUES (:mensagem, :emissor, :destinatario, NOW(6))
                    ON DUPLICATE KEY UPDATE
                    emissor_id = VALUES(emissor_id),
                    destinatario_id = VALUES(destinatario_id),
                    apagada_em = NOW(6)',
                [
                    'mensagem' => $mensagemId,
                    'emissor' => $membroId,
                    'destinatario' => $outroId
                ]
            );

            $this->db->runSQL(
                'DELETE FROM mensagens_reacoes WHERE mensagem_id = :mensagem',
                ['mensagem' => $mensagemId]
            );

            $eliminada = $this->db->runSQL(
                'DELETE FROM mensagens_chat
                    WHERE id = :mensagem
                        AND emissor_id = :emissor
                        AND destinatario_id = :destinatario',
                [
                    'mensagem' => $mensagemId,
                    'emissor' => $membroId,
                    'destinatario' => $outroId
                ]
            );

            if ($eliminada->rowCount() !== 1) {
                throw new RuntimeException('A mensagem já não existe.');
            }

            $this->db->commit();
        } catch (Throwable $erro) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }

            throw $erro;
        }

        (new MessageTaste($this->db))->delete($mensagemId);

        if ($ficheiro !== '') {
            $pasta = !empty($mensagem['visualizacao_unica'])
                ? MessageOnce::folder()
                : APP_ROOT . '/public/media/mensagens/';

            $caminho = $pasta . $ficheiro;

            if (is_file($caminho)) {
                @unlink($caminho);
            }
        }

        return [
            'id' => $mensagemId,
            'emissor_id' => $membroId,
            'destinatario_id' => $outroId
        ];
    }

    public static function selectSql(bool $withPhoto = true): string {
        $photo = $withPhoto ? "COALESCE((
                SELECT CASE WHEN fp.status = 'pendente' THEN 'default.webp' ELSE fp.nome_arquivo END
                FROM fotos_perfil fp
                WHERE fp.membro_id COLLATE utf8mb4_unicode_ci = em.id COLLATE utf8mb4_unicode_ci
                    AND (fp.status IS NULL OR fp.status <> 'erro')
                ORDER BY fp.ordem IS NULL ASC, fp.ordem ASC, fp.id ASC
                LIMIT 1
            ), 'default.webp')" : "NULL";
        return "SELECT msg.id, msg.emissor_id, msg.destinatario_id, msg.texto, msg.tipo,
            msg.ficheiro_nome, msg.ficheiro_mime, msg.ficheiro_tamanho, msg.resposta_a_id,
            msg.visualizacao_unica, msg.aberta_em,
            original.id AS resposta_id,
            original.emissor_id AS resposta_emissor,
            original.texto AS resposta_texto,
            original.tipo AS resposta_tipo,
            msg.lida, msg.criada_em, msg.lida_em,
            CONCAT(em.primeiro_nome, ' ', em.ultimo_nome) AS emissor_nome,
            {$photo} AS emissor_foto
            FROM mensagens_chat msg
            INNER JOIN membros em
                ON em.id COLLATE utf8mb4_unicode_ci = msg.emissor_id COLLATE utf8mb4_unicode_ci
            LEFT JOIN mensagens_chat original
                ON original.id = msg.resposta_a_id AND (
                    (original.emissor_id = msg.emissor_id
                        AND original.destinatario_id = msg.destinatario_id)
                    OR (original.emissor_id = msg.destinatario_id
                        AND original.destinatario_id = msg.emissor_id)
                ) ";
    }

    public static function present(array $mensagem, string $membroId): array {
        $root = defined('DOC_ROOT') ? DOC_ROOT : '/';
        $ficheiro = basename(trim((string) ($mensagem['ficheiro_nome'] ?? '')));
        $foto = basename(trim((string) ($mensagem['emissor_foto'] ?? 'default.webp'))) ?: 'default.webp';

        $mensagem['id'] = (int) $mensagem['id'];
        $mensagem['lida'] = (bool) $mensagem['lida'];
        $mensagem['minha'] = (string) $mensagem['emissor_id'] === $membroId;
        $mensagem['texto'] = (string) ($mensagem['texto'] ?? '');

        $mensagem['media_url'] = $ficheiro === ''
            ? null
            : $root . 'media/mensagens/' . rawurlencode($ficheiro);

        $mensagem['view_once'] = (bool) ($mensagem['visualizacao_unica'] ?? false);
        $mensagem['opened'] = !empty($mensagem['aberta_em']);

        if ($mensagem['view_once']) {
            $mensagem['media_url'] = null;
        } elseif ($ficheiro !== '' && ($mensagem['tipo'] ?? '') === 'imagem' && defined('APP_ROOT')) {
            // Também funciona para o histórico anterior à introdução das dimensões.
            $path = APP_ROOT . '/public/media/mensagens/' . $ficheiro;
            $size = @getimagesize($path);
            if ($size && $size[0] > 0 && $size[1] > 0) {
                [$width, $height] = $size;
                if ($size[2] === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
                    $orientation = @exif_read_data($path, 'IFD0')['Orientation'] ?? 1;
                    if (in_array($orientation, [5, 6, 7, 8], true)) {
                        [$width, $height] = [$height, $width];
                    }
                }
                $mensagem['media_width'] = $width;
                $mensagem['media_height'] = $height;
            }
        }

        unset($mensagem['visualizacao_unica'], $mensagem['aberta_em']);

        $mensagem['emissor_foto_url'] = $root . 'imagens/fotos-perfil/' . rawurlencode($foto);
        $mensagem['emissor_perfil_url'] = $root . 'profile/' . rawurlencode((string) $mensagem['emissor_id']);

        $mensagem['reply'] = empty($mensagem['resposta_a_id']) ? null : [
            'id' => (int) $mensagem['resposta_a_id'],
            'available' => !empty($mensagem['resposta_id']),
            'sender_id' => $mensagem['resposta_emissor'] ?? null,
            'text' => $mensagem['resposta_texto'] ?? '',
            'type' => $mensagem['resposta_tipo'] ?? null
        ];

        unset(
            $mensagem['ficheiro_nome'],
            $mensagem['emissor_foto'],
            $mensagem['resposta_a_id'],
            $mensagem['resposta_id'],
            $mensagem['resposta_emissor'],
            $mensagem['resposta_texto'],
            $mensagem['resposta_tipo']
        );

        return $mensagem;
    }

    public function get(int $mensagemId, string $membroId): array|false {
        $sql = $this->selectSql() .
            ' WHERE msg.id = :id
                AND (msg.emissor_id = :membro1 OR msg.destinatario_id = :membro2)
                LIMIT 1';

        $mensagem = $this->db->runSQL($sql, [
            'id' => $mensagemId,
            'membro1' => $membroId,
            'membro2' => $membroId
        ])->fetch();

        if (!$mensagem) {
            return false;
        }

        $preparada = $this->present($mensagem, $membroId);
        $comReacoes = (new MessageTaste($this->db))->attach($this->withReactions([$preparada]), $membroId);

        return $comReacoes[0] ?? $preparada;
    }

    public function history(string $membroId, string $outroId, int $depoisDe = 0, bool $withPhoto = true): array {
        $incremental = $depoisDe > 0;
        $corte = $this->hiddenUntil($membroId, $outroId);
        $depoisDe = max($depoisDe, $corte);

        $sql = self::selectSql($withPhoto) .
            ' WHERE (
                (msg.emissor_id = :eu1 AND msg.destinatario_id = :outro1)
                OR (msg.emissor_id = :outro2 AND msg.destinatario_id = :eu2)
            )';

        $parametros = [
            'eu1' => $membroId,
            'outro1' => $outroId,
            'outro2' => $outroId,
            'eu2' => $membroId
        ];

        if ($depoisDe > 0) {
            $sql .= ' AND msg.id > :depois';
            $parametros['depois'] = $depoisDe;
        }

        $sql .= $incremental
            ? ' ORDER BY msg.id ASC LIMIT 100'
            : ' ORDER BY msg.id DESC LIMIT 100';

        $mensagens = $this->db->runSQL($sql, $parametros)->fetchAll();

        if (!$incremental) {
            $mensagens = array_reverse($mensagens);
        }

        $preparadas = array_map(
            fn(array $mensagem): array => $this->present($mensagem, $membroId),
            $mensagens
        );

        return (new MessageTaste($this->db))->attach($this->withReactions($preparadas), $membroId);
    }

    private function conversationRows(string $membroId, array $lastIds = []): ?array {
        $membro = $this->access->member($membroId);

        if (!$membro) {
            return null;
        }

        $faixaEtaria = $this->access->ageGroup((string) ($membro['nascimento'] ?? ''));

        if ($faixaEtaria === null) {
            return null;
        }

        $condicaoFaixaEtaria = $this->access->ageCondition($faixaEtaria, 'p');

        // Para a prévia só interessam os pares visíveis. Limitar a pesquisa
        // pela chave primária antes de agrupar, mantendo os filtros da lista.
        $filter = $lastIds ? ' AND id IN (' . implode(',', array_map('intval', $lastIds)) . ')' : '';
        $sql = "SELECT ultima.id, ultima.emissor_id, ultima.destinatario_id,
            ultima.texto, ultima.tipo, ultima.criada_em, conversa.outro_id,
            COALESCE(ocultada.ocultar_ate_id, 0) AS corte,
            CONCAT(p.primeiro_nome, ' ', p.ultimo_nome) AS outro_nome,
            COALESCE((
                SELECT CASE WHEN fp.status = 'pendente' THEN 'default.webp' ELSE fp.nome_arquivo END
                FROM fotos_perfil fp
                WHERE fp.membro_id COLLATE utf8mb4_unicode_ci = p.id COLLATE utf8mb4_unicode_ci
                    AND (fp.status IS NULL OR fp.status <> 'erro')
                ORDER BY fp.ordem IS NULL ASC, fp.ordem ASC, fp.id ASC
                LIMIT 1
            ), 'default.webp') AS outro_foto,
            (
                SELECT COUNT(*)
                FROM mensagens_chat nao_lida
                WHERE nao_lida.emissor_id = conversa.outro_id
                    AND nao_lida.destinatario_id = :eu4
                    AND nao_lida.lida = 0
                    AND nao_lida.id > COALESCE(ocultada.ocultar_ate_id, 0)
            ) AS nao_lidas
            FROM (
                SELECT participacao.outro_id, MAX(participacao.id) AS ultima_id
                FROM (
                    SELECT id, destinatario_id AS outro_id
                    FROM mensagens_chat
                    WHERE emissor_id = :eu1{$filter}
                    UNION ALL
                    SELECT id, emissor_id AS outro_id
                    FROM mensagens_chat
                    WHERE destinatario_id = :eu2{$filter}
                ) participacao
                GROUP BY participacao.outro_id
            ) conversa
            INNER JOIN mensagens_chat ultima ON ultima.id = conversa.ultima_id
            INNER JOIN membros p
                ON p.id COLLATE utf8mb4_unicode_ci = conversa.outro_id COLLATE utf8mb4_unicode_ci
            LEFT JOIN mensagens_conversas_ocultas ocultada
                ON ocultada.membro_id = :eu7
                AND ocultada.outro_id COLLATE utf8mb4_unicode_ci = conversa.outro_id COLLATE utf8mb4_unicode_ci
            WHERE {$condicaoFaixaEtaria}
                AND ultima.id > COALESCE(ocultada.ocultar_ate_id, 0)
                AND NOT EXISTS (
                    SELECT 1
                    FROM bloqueados b
                    WHERE (
                        b.pessoa_bloqueou_id = :eu5
                        AND b.pessoa_bloqueada_id COLLATE utf8mb4_unicode_ci =
                            conversa.outro_id COLLATE utf8mb4_unicode_ci
                    ) OR (
                        b.pessoa_bloqueou_id COLLATE utf8mb4_unicode_ci =
                            conversa.outro_id COLLATE utf8mb4_unicode_ci
                        AND b.pessoa_bloqueada_id = :eu6
                    )
                )
            ORDER BY ultima.id DESC
            LIMIT 100";

        return $this->db->runSQL($sql, [
            'eu1' => $membroId,
            'eu2' => $membroId,
            'eu4' => $membroId,
            'eu5' => $membroId,
            'eu6' => $membroId,
            'eu7' => $membroId
        ])->fetchAll();
    }

    // Os IDs recebidos servem apenas para escolher linhas da lista autorizada.
    // Um pedido para o ecrã inteiro, sem confirmar leitura ou abrir fotos únicas.
    public function previews(string $membroId, array $lastIds): array {
        $lastIds = array_filter(array_slice($lastIds, 0, 10), static fn($id) => ctype_digit((string) $id));
        if (!$lastIds) return [];

        $parts = [];
        $params = [];
        $cutoffs = [];
        foreach ($this->conversationRows($membroId, $lastIds) ?? [] as $row) {
            $last = (int) $row['id'];

            $other = (string) $row['outro_id'];
            $cutoffs[$other] = (int) $row['corte'];
            // Limitar cada sentido pelo índice (emissor_id, destinatario_id, id).
            foreach ([[$membroId, $other], [$other, $membroId]] as [$from, $to]) {
                $n = count($parts);
                $parts[] = "SELECT id FROM (
                    SELECT id FROM mensagens_chat
                    WHERE emissor_id = :sender$n AND destinatario_id = :recipient$n
                        AND id > :cut$n AND id <= :last$n
                    ORDER BY id DESC LIMIT 16
                ) recent$n";
                $params["sender$n"] = $from;
                $params["recipient$n"] = $to;
                $params["cut$n"] = $cutoffs[$other];
                $params["last$n"] = $last;
            }
        }
        if (!$parts) return [];

        $sql = self::selectSql(false) . ' INNER JOIN (' . implode(' UNION ALL ', $parts)
            . ') recent ON recent.id = msg.id ORDER BY msg.id DESC';
        $items = [];
        $counts = [];
        foreach ($this->db->runSQL($sql, $params) as $row) {
            $other = $row['emissor_id'] === $membroId ? $row['destinatario_id'] : $row['emissor_id'];
            if (!isset($cutoffs[$other]) || ($counts[$other] ?? 0) >= 16) continue;
            $counts[$other] = ($counts[$other] ?? 0) + 1;
            if ((int) $row['resposta_a_id'] <= $cutoffs[$other]) {
                $row['resposta_id'] = $row['resposta_texto'] = null;
            }
            $items[] = self::present($row, $membroId);
        }

        $groups = [];
        foreach ((new MessageTaste($this->db))->attach($this->withReactions(array_reverse($items)), $membroId) as $item) {
            $other = $item['minha'] ? $item['destinatario_id'] : $item['emissor_id'];
            $groups[$other][] = $item;
        }
        return $groups;
    }

    public function conversations(string $membroId): array {
        $linhas = $this->conversationRows($membroId);
        if ($linhas === null) return [];

        $conversas = array_map(static function (array $linha) use ($membroId): array {
            $foto = basename(trim((string) $linha['outro_foto'])) ?: 'default.webp';
            $texto = trim((string) ($linha['texto'] ?? ''));

            if ($texto === '') {
                $texto = match ($linha['tipo']) {
                    'imagem' => 'Fotografia',
                    'video' => 'Vídeo',
                    'audio' => 'Mensagem de voz',
                    default => 'Mensagem'
                };
            }

            if ((string) $linha['emissor_id'] === $membroId) {
                $texto = 'Tu: ' . $texto;
            }

            return [
                'id' => (int) $linha['id'],
                'outro_id' => (string) $linha['outro_id'],
                'outro_nome' => (string) $linha['outro_nome'],
                'outro_foto_url' => DOC_ROOT . 'imagens/fotos-perfil/' . rawurlencode($foto),
                'chat_url' => DOC_ROOT . 'messages/' . rawurlencode((string) $linha['outro_id']),
                'perfil_url' => DOC_ROOT . 'profile/' . rawurlencode((string) $linha['outro_id']),
                'resumo' => $texto,
                'criada_em' => (string) $linha['criada_em'],
                'nao_lidas' => (int) $linha['nao_lidas']
            ];
        }, $linhas);

        $idsVisiveis = [];

        foreach ($conversas as $conversa) {
            $idsVisiveis[(string) $conversa['outro_id']] = true;
        }

        $ligacoes = (new MemberConnection($this->db))->connectionsFor($membroId);

        foreach ($ligacoes as $ligacao) {
            $outroId = trim((string) ($ligacao['outro_id'] ?? ''));

            if (
                $outroId === ''
                || isset($idsVisiveis[$outroId])
                || $this->access->areBlocked($membroId, $outroId)
            ) {
                continue;
            }

            $outro = $this->memberPreview($outroId);

            if (!$outro) {
                continue;
            }

            $conversas[] = [
                'id' => 0,
                'outro_id' => $outroId,
                'outro_nome' => (string) $outro['nome'],
                'outro_foto_url' => (string) $outro['foto_url'],
                'chat_url' => DOC_ROOT . 'messages/' . rawurlencode($outroId),
                'perfil_url' => (string) $outro['perfil_url'],
                'resumo' => 'Ligados na Margot',
                'criada_em' => (string) ($ligacao['criada_em'] ?? ''),
                'nao_lidas' => 0,
                'ligados' => true
            ];

            $idsVisiveis[$outroId] = true;
        }

        usort(
            $conversas,
            static fn(array $a, array $b): int => strcmp(
                (string) ($b['criada_em'] ?? ''),
                (string) ($a['criada_em'] ?? '')
            )
        );

        return array_slice($conversas, 0, 100);
    }

    public function unreadCount(string $membroId): int {
        $membro = $this->access->member($membroId);

        if (!$membro) {
            return 0;
        }

        $faixaEtaria = $this->access->ageGroup((string) ($membro['nascimento'] ?? ''));

        if ($faixaEtaria === null) {
            return 0;
        }

        $condicaoFaixaEtaria = $this->access->ageCondition($faixaEtaria, 'em');

        return (int) $this->db->runSQL(
            "SELECT COUNT(*)
                FROM mensagens_chat msg
                INNER JOIN membros em
                    ON em.id COLLATE utf8mb4_unicode_ci = msg.emissor_id COLLATE utf8mb4_unicode_ci
                WHERE msg.destinatario_id = :id
                    AND msg.lida = 0
                    AND {$condicaoFaixaEtaria}
                    AND msg.id > COALESCE((
                        SELECT ocultada.ocultar_ate_id
                        FROM mensagens_conversas_ocultas ocultada
                        WHERE ocultada.membro_id = :eu3
                            AND ocultada.outro_id COLLATE utf8mb4_unicode_ci =
                                msg.emissor_id COLLATE utf8mb4_unicode_ci
                        LIMIT 1
                    ), 0)
                    AND NOT EXISTS (
                        SELECT 1
                        FROM bloqueados b
                        WHERE (
                            b.pessoa_bloqueou_id = :eu1
                            AND b.pessoa_bloqueada_id COLLATE utf8mb4_unicode_ci =
                                msg.emissor_id COLLATE utf8mb4_unicode_ci
                        ) OR (
                            b.pessoa_bloqueou_id COLLATE utf8mb4_unicode_ci =
                                msg.emissor_id COLLATE utf8mb4_unicode_ci
                            AND b.pessoa_bloqueada_id = :eu2
                        )
                    )",
            [
                'id' => $membroId,
                'eu1' => $membroId,
                'eu2' => $membroId,
                'eu3' => $membroId
            ]
        )->fetchColumn();
    }

    public function markRead(string $memberId, string $otherId): void {
        $this->db->runSQL(
            'UPDATE mensagens_chat
                SET lida = 1, lida_em = COALESCE(lida_em, NOW(6))
                WHERE emissor_id = :other AND destinatario_id = :me AND lida = 0',
            ['other' => $otherId, 'me' => $memberId]
        );
    }

    public function send(
        string $senderId,
        string $recipientId,
        string $text,
        array $media,
        ?int $replyId = null
    ): int {
        try {
            if (
                $replyId !== null
                && (
                    !$this->belongsToConversation($replyId, $senderId, $recipientId)
                    || $replyId <= $this->hiddenUntil($senderId, $recipientId)
                )
            ) {
                throw new InvalidArgumentException(
                    'A mensagem a que estás a responder já não está disponível.'
                );
            }

            $this->db->runSQL(
                'INSERT INTO mensagens_chat
                    (emissor_id, destinatario_id, texto, tipo, ficheiro_nome, ficheiro_mime,
                    ficheiro_tamanho, resposta_a_id, visualizacao_unica, lida, criada_em)
                    VALUES
                    (:sender, :recipient, :text, :type, :file, :mime, :size, :reply, :once, 0, NOW(6))',
                [
                    'sender' => $senderId,
                    'recipient' => $recipientId,
                    'text' => $text === '' ? null : $text,
                    'type' => $media['tipo'] ?? 'texto',
                    'file' => $media['nome'] ?? null,
                    'mime' => $media['mime'] ?? null,
                    'size' => $media['tamanho'] ?? null,
                    'reply' => $replyId,
                    'once' => !empty($media['view_once']) ? 1 : 0
                ]
            );

            return (int) $this->db->lastInsertId();
        } catch (Throwable $error) {
            if (isset($media['caminho']) && is_file($media['caminho'])) {
                @unlink($media['caminho']);
            }

            throw $error;
        }
    }
}