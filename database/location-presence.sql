-- Executar uma vez (phpMyAdmin → SQL), ANTES do merge do PR "presença parada".
-- Só cria uma tabela nova; não altera dados existentes. Sem ela tudo continua como antes.
CREATE TABLE IF NOT EXISTS localizacao_presenca (
    membro_id CHAR(36) NOT NULL,
    modo VARCHAR(12) NOT NULL,
    latitude DOUBLE NOT NULL,
    longitude DOUBLE NOT NULL,
    raio_m SMALLINT UNSIGNED NOT NULL,
    valida_ate DATETIME(3) NOT NULL,
    atualizada_em DATETIME(3) NOT NULL,
    PRIMARY KEY (membro_id),
    KEY idx_localizacao_presenca_valida (valida_ate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ver quem está "parado" agora (só leitura):
-- SELECT lp.membro_id, lp.raio_m, lp.valida_ate,
--        TIMESTAMPDIFF(SECOND, lm.atualizada_em, UTC_TIMESTAMP()) AS idade_ultima_posicao_s
-- FROM localizacao_presenca lp JOIN localizacao_membro lm ON lm.membro_id COLLATE utf8mb4_unicode_ci = lp.membro_id COLLATE utf8mb4_unicode_ci
-- WHERE lp.valida_ate > UTC_TIMESTAMP();
