-- Executar uma vez (phpMyAdmin → SQL), ANTES do push de "continuar a conversa à distância".
-- Só cria uma tabela nova; não altera dados existentes. Sem ela, valem as regras antigas.
-- Um pedido por par (membro_a_id < membro_b_id). Quem recebeu um Hey ou mensagem e responde
-- fora do raio cria um pedido 'pendente'; quem iniciou decide ('aceite' cria uma ligação).
CREATE TABLE IF NOT EXISTS conversas_continuacao (
    membro_a_id CHAR(36) NOT NULL,
    membro_b_id CHAR(36) NOT NULL,
    iniciador_id CHAR(36) NOT NULL,
    pedido_por_id CHAR(36) NOT NULL,
    estado ENUM('pendente', 'aceite', 'recusada') NOT NULL DEFAULT 'pendente',
    mensagens_enviadas TINYINT UNSIGNED NOT NULL DEFAULT 0,
    heys_enviados TINYINT UNSIGNED NOT NULL DEFAULT 0,
    criada_em DATETIME NOT NULL,
    respondida_em DATETIME NULL,
    PRIMARY KEY (membro_a_id, membro_b_id),
    KEY idx_conversas_continuacao_b (membro_b_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ver pedidos (só leitura):
-- SELECT estado, COUNT(*) FROM conversas_continuacao GROUP BY estado;
