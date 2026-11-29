-- Executar uma vez (phpMyAdmin → SQL). Só cria uma tabela nova; não altera dados existentes.
-- Sem esta tabela a app continua a funcionar: o servidor apenas não guarda o diagnóstico.
CREATE TABLE IF NOT EXISTS localizacao_dispositivo_estado (
    membro_id CHAR(36) NOT NULL,
    plataforma VARCHAR(10) NOT NULL,
    dados TEXT NOT NULL,
    atualizado_em DATETIME(3) NOT NULL,
    PRIMARY KEY (membro_id, plataforma)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Painel (só leitura): estado de cada aparelho com localização ativa.
-- SELECT d.plataforma,
--        JSON_UNQUOTE(JSON_EXTRACT(d.dados,'$.app_build'))            AS build,
--        JSON_UNQUOTE(JSON_EXTRACT(d.dados,'$.permission'))           AS permissao,
--        JSON_EXTRACT(d.dados,'$.background_permission')              AS sempre,
--        JSON_EXTRACT(d.dados,'$.battery_optimization_exempt')        AS sem_otimizacao_bateria,
--        JSON_EXTRACT(d.dados,'$.service_running')                    AS servico_ativo,
--        JSON_UNQUOTE(JSON_EXTRACT(d.dados,'$.last_event'))           AS ultimo_evento,
--        JSON_UNQUOTE(JSON_EXTRACT(d.dados,'$.manufacturer'))         AS marca,
--        d.atualizado_em,
--        lm.atualizada_em AS ultima_posicao
-- FROM localizacao_dispositivo_estado d
-- LEFT JOIN localizacao_membro lm ON lm.membro_id COLLATE utf8mb4_unicode_ci = d.membro_id
-- ORDER BY d.atualizado_em DESC;
