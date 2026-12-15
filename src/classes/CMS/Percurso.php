<?php
declare(strict_types=1);

namespace App\CMS;

use PDO;
use Throwable;

/**
 * Se o membro estuda, trabalha, as duas coisas ou nenhuma; o curso e onde estuda; a profissão e onde trabalha.
 * Funciona como os gostos: catálogos que crescem com o que as pessoas escrevem,
 * e sugestões ordenadas pelo número de membros que usam cada valor.
 */
class Percurso {
    public const MAX_LENGTH = 80;
    public const SITUATIONS = ['estuda', 'trabalha', 'ambos', 'nenhum'];
    public const FIELDS = ['curso', 'instituicao', 'profissao', 'local_trabalho'];

    /** tipo => [tabela do catálogo, coluna em membros_percurso] */
    private const TYPES = [
        'curso' => ['cursos', 'curso_id'],
        'instituicao' => ['instituicoes', 'instituicao_id'],
        'profissao' => ['profissoes', 'profissao_id'],
        'local_trabalho' => ['locais_trabalho', 'local_trabalho_id']
    ];

    /** @var array<int, bool> */
    private static array $available = [];
    private $db;

    public function __construct($db) {
        $this->db = $db;
    }

    /** As tabelas só existem depois de correr database/curso-instituicao.sql. */
    public static function available(PDO $db): bool {
        $key = spl_object_id($db);
        if (!array_key_exists($key, self::$available)) {
            try {
                $db->query('SELECT situacao, local_trabalho_id FROM membros_percurso LIMIT 1');
                self::$available[$key] = true;
            } catch (Throwable) {
                self::$available[$key] = false;
                try {
                    // A tabela existe mas é a da primeira versão da migração (sem situação nem trabalho).
                    $db->query('SELECT 1 FROM membros_percurso LIMIT 1');
                    error_log('[percurso] membros_percurso sem as colunas novas: corre database/curso-instituicao.sql');
                } catch (Throwable) {
                }
            }
        }
        return self::$available[$key];
    }

    /** Só para testes. */
    public static function resetAvailability(): void { self::$available = []; }

    public static function isType(string $type): bool {
        return isset(self::TYPES[$type]);
    }

    /** Os campos que cada situação pergunta. */
    public static function fieldsFor(string $situation): array {
        return match ($situation) {
            'estuda' => ['curso', 'instituicao'],
            'trabalha' => ['profissao', 'local_trabalho'],
            'ambos' => self::FIELDS,
            default => []
        };
    }

    /** Espaços a mais removidos; vazio quando não há texto. */
    public static function normalize($value): string {
        if (!is_scalar($value)) {
            return '';
        }
        return trim((string) preg_replace('/\s+/u', ' ', (string) $value));
    }

    public static function valid(string $value): bool {
        return mb_strlen($value, 'UTF-8') <= self::MAX_LENGTH;
    }

    /**
     * A situação e os quatro campos, já limpos; os campos que a situação não pergunta ficam vazios.
     * @return array{situacao: string, curso: string, instituicao: string, profissao: string, local_trabalho: string}
     */
    public static function fromInput(array $input): array {
        $situation = self::normalize($input['situacao'] ?? '');
        if (!in_array($situation, self::SITUATIONS, true)) {
            $situation = '';
        }
        $result = ['situacao' => $situation];
        $asked = self::fieldsFor($situation);
        foreach (self::FIELDS as $field) {
            $result[$field] = in_array($field, $asked, true) ? self::normalize($input[$field] ?? '') : '';
        }
        return $result;
    }

    /** @return list<array{nome: string}> */
    public function search(string $type, string $term): array {
        $term = self::normalize($term);
        if (!self::isType($type) || $term === '' || !self::available($this->db)) {
            return [];
        }
        [$table, $column] = self::TYPES[$type];
        return $this->db->runSQL(
            "SELECT c.nome
                FROM {$table} c
                LEFT JOIN (
                    SELECT {$column} AS id, COUNT(*) AS total
                    FROM membros_percurso
                    WHERE {$column} IS NOT NULL
                    GROUP BY {$column}
                ) usos ON usos.id = c.id
                WHERE c.nome LIKE :contains
                ORDER BY CASE
                    WHEN c.nome = :exact THEN 1
                    WHEN c.nome LIKE :starts THEN 2
                    WHEN c.nome LIKE :word THEN 3
                    ELSE 4
                END, COALESCE(usos.total, 0) DESC, CHAR_LENGTH(c.nome), c.nome
                LIMIT 8",
            [
                'contains' => '%' . $term . '%',
                'exact' => $term,
                'starts' => $term . '%',
                'word' => '% ' . $term . '%'
            ]
        )->fetchAll(PDO::FETCH_ASSOC);
    }

    /**
     * Os mais usados primeiro; sem uso, a ordem da lista inicial.
     * @return list<array{nome: string}>
     */
    public function suggestions(string $type, int $limit = 16): array {
        if (!self::isType($type) || !self::available($this->db)) {
            return [];
        }
        [$table, $column] = self::TYPES[$type];
        $limit = max(1, min(60, $limit));
        return $this->db->runSQL(
            "SELECT c.nome
                FROM {$table} c
                LEFT JOIN (
                    SELECT {$column} AS id, COUNT(*) AS total
                    FROM membros_percurso
                    WHERE {$column} IS NOT NULL
                    GROUP BY {$column}
                ) usos ON usos.id = c.id
                WHERE TRIM(c.nome) <> ''
                ORDER BY COALESCE(usos.total, 0) DESC, c.id
                LIMIT {$limit}"
        )->fetchAll(PDO::FETCH_ASSOC);
    }

    /**
     * Os valores guardados e as linhas a mostrar no perfil: estudo primeiro, depois trabalho.
     * @return array{situacao: string, curso: string, instituicao: string, profissao: string,
     *     local_trabalho: string, percurso: list<array{principal: string, local: string}>}
     */
    public function forMember(string $memberId): array {
        $values = self::fromInput([]);
        if ($memberId !== '' && self::available($this->db)) {
            $row = $this->db->runSQL(
                'SELECT mp.situacao, c.nome AS curso, i.nome AS instituicao, p.nome AS profissao,
                        l.nome AS local_trabalho
                    FROM membros_percurso mp
                    LEFT JOIN cursos c ON c.id = mp.curso_id
                    LEFT JOIN instituicoes i ON i.id = mp.instituicao_id
                    LEFT JOIN profissoes p ON p.id = mp.profissao_id
                    LEFT JOIN locais_trabalho l ON l.id = mp.local_trabalho_id
                    WHERE mp.membro_id = :id
                    LIMIT 1',
                ['id' => $memberId]
            )->fetch(PDO::FETCH_ASSOC);
            if ($row) {
                $values = self::fromInput(array_map(static fn($value) => (string) ($value ?? ''), $row));
            }
        }
        $lines = [];
        foreach ([['curso', 'instituicao'], ['profissao', 'local_trabalho']] as [$main, $place]) {
            if ($values[$main] !== '' || $values[$place] !== '') {
                $lines[] = ['principal' => $values[$main], 'local' => $values[$place]];
            }
        }
        return $values + ['percurso' => $lines];
    }

    /** Guarda a situação e os campos que ela pergunta. Valores novos entram no catálogo. */
    public function save(string $memberId, array $input): void {
        if ($memberId === '' || !self::available($this->db)) {
            return;
        }
        $values = self::fromInput($input);
        $this->db->runSQL('DELETE FROM membros_percurso WHERE membro_id = :id', ['id' => $memberId]);
        if ($values['situacao'] === '') {
            return;
        }
        $params = ['id' => $memberId, 'situacao' => $values['situacao']];
        foreach (self::FIELDS as $field) {
            $params[$field] = $values[$field] === '' ? null : $this->catalogId($field, $values[$field]);
        }
        $this->db->runSQL(
            'INSERT INTO membros_percurso
                ( membro_id, situacao, curso_id, instituicao_id, profissao_id, local_trabalho_id )
                VALUES ( :id, :situacao, :curso, :instituicao, :profissao, :local_trabalho )',
            $params
        );
    }

    private function catalogId(string $type, string $name): int {
        if (!self::valid($name)) {
            throw new \InvalidArgumentException('Valor demasiado longo.');
        }
        $table = self::TYPES[$type][0];
        $this->db->runSQL("INSERT IGNORE INTO {$table} (nome) VALUES (:nome)", ['nome' => $name]);
        $id = $this->db->runSQL(
            "SELECT id FROM {$table} WHERE nome = :nome LIMIT 1",
            ['nome' => $name]
        )->fetchColumn();
        if (!$id) {
            throw new \RuntimeException('Não foi possível guardar o percurso.');
        }
        return (int) $id;
    }
}
