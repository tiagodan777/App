-- Executar uma vez (phpMyAdmin → SQL), ANTES do push de "perguntar com base num gosto".
-- Só cria uma tabela nova; não altera dados existentes. Sem ela, as mensagens seguem como sempre, sem o contexto.
-- Uma linha por mensagem que nasceu de um gosto (cartão do mini menu ou gosto premido no perfil).
-- 'gosto' é o texto que estava no perfil de quem recebe quando a mensagem foi enviada.
CREATE TABLE IF NOT EXISTS mensagens_gosto (
    mensagem_id BIGINT UNSIGNED NOT NULL,
    gosto VARCHAR(80) NOT NULL,
    origem ENUM('gosto', 'descricao') NOT NULL DEFAULT 'gosto',
    PRIMARY KEY (mensagem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ver quantas mensagens nasceram de um gosto (só leitura):
-- SELECT origem, COUNT(*) FROM mensagens_gosto GROUP BY origem;
