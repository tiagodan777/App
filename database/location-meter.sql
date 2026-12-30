-- Medidor diário da localização: executar uma vez (phpMyAdmin → SQL).
-- Só cria tabelas novas; não altera nenhuma tabela nem dado existente.
-- Sem estas tabelas a Margot continua a funcionar como antes (só não há medições).
-- Nunca guarda coordenadas.

-- O resultado: uma linha por dia (hora dos Açores) e plataforma. É esta que interessa abrir.
CREATE TABLE IF NOT EXISTS localizacao_medidor_dia (
    dia DATE NOT NULL,
    plataforma VARCHAR(10) NOT NULL,
    pessoas INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'com Sempre ligado, na última medição do dia',
    a_enviar_pct DECIMAL(5,1) DEFAULT NULL COMMENT 'média do dia, todas as pessoas',
    a_enviar_ativas_pct DECIMAL(5,1) DEFAULT NULL COMMENT 'igual, sem quem está parado há mais de 7 dias',
    paradas_7_dias INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'paradas há mais de 7 dias (podem ter apagado a app)',
    pararam INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'paragens novas neste dia',
    voltaram_sozinhas INT UNSIGNED NOT NULL DEFAULT 0,
    voltaram_ao_abrir INT UNSIGNED NOT NULL DEFAULT 0,
    desligaram INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'terminaram sessão, tiraram Sempre ou desligaram na Margot',
    continuam_paradas INT UNSIGNED NOT NULL DEFAULT 0,
    recuperacao_pct DECIMAL(5,1) DEFAULT NULL COMMENT 'voltaram sozinhas / (pararam - desligaram)',
    amostras INT UNSIGNED NOT NULL DEFAULT 0,
    soma_pessoas INT UNSIGNED NOT NULL DEFAULT 0,
    soma_ativas INT UNSIGNED NOT NULL DEFAULT 0,
    soma_a_enviar INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, plataforma)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cada paragem (mais de 30 min sem posição válida) e como acabou. Apagada ao fim de 90 dias.
CREATE TABLE IF NOT EXISTS localizacao_medidor_paragens (
    id CHAR(32) NOT NULL,
    membro_id CHAR(36) NOT NULL,
    plataforma VARCHAR(10) NOT NULL,
    dia DATE NOT NULL,
    parou_em DATETIME NOT NULL,
    voltou_em DATETIME DEFAULT NULL,
    como VARCHAR(12) DEFAULT NULL COMMENT 'sozinha, abriu_app ou desligou (vazio = continua parada)',
    ja_parada TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'já estava parada quando começou a ser medida',
    detalhe VARCHAR(190) NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_medidor_paragens_dia (dia, plataforma),
    KEY idx_medidor_paragens_membro (membro_id, voltou_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem está a ser medido neste momento.
CREATE TABLE IF NOT EXISTS localizacao_medidor_estado (
    membro_id CHAR(36) NOT NULL,
    plataforma VARCHAR(10) NOT NULL,
    a_enviar TINYINT(1) NOT NULL,
    visto_em DATETIME NOT NULL,
    PRIMARY KEY (membro_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ver os últimos dias (só leitura):
-- SELECT dia, plataforma, pessoas, a_enviar_pct, a_enviar_ativas_pct, pararam, voltaram_sozinhas,
--        voltaram_ao_abrir, desligaram, continuam_paradas, recuperacao_pct
-- FROM localizacao_medidor_dia ORDER BY dia DESC, plataforma;

-- Ver porque estão paradas as pessoas neste momento (só leitura, sem nomes):
-- SELECT plataforma, detalhe, COUNT(*) AS pessoas
-- FROM localizacao_medidor_paragens WHERE voltou_em IS NULL
-- GROUP BY plataforma, detalhe ORDER BY pessoas DESC;
