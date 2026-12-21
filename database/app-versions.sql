-- Versão da app de cada membro: executar uma vez (phpMyAdmin → SQL).
-- Só cria uma tabela nova; não altera nenhuma tabela nem dado existente.
-- Sem esta tabela a Margot continua a funcionar como antes (a versão só não fica guardada).
CREATE TABLE IF NOT EXISTS versoes_app (
    membro_id CHAR(36) NOT NULL,
    plataforma VARCHAR(10) NOT NULL,
    versao VARCHAR(32) NOT NULL,
    build VARCHAR(16) NOT NULL,
    atualizado_em DATETIME NOT NULL,
    PRIMARY KEY (membro_id, plataforma)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
