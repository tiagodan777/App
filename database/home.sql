-- "Casa": executar uma vez (phpMyAdmin → SQL), ANTES do merge desta funcionalidade.
-- Só cria tabelas novas; não altera nenhuma tabela nem dado existente.
-- Sem estas tabelas a Margot continua a funcionar como antes (a casa fica desligada).

-- A casa de cada pessoa. Nunca é mostrada a outros membros nem enviada ao cliente.
CREATE TABLE IF NOT EXISTS casa_membro (
    membro_id CHAR(36) NOT NULL,
    latitude DOUBLE NOT NULL,
    longitude DOUBLE NOT NULL,
    raio_m SMALLINT UNSIGNED NOT NULL DEFAULT 100,
    invisivel_em_casa TINYINT(1) NOT NULL DEFAULT 1,
    em_casa TINYINT(1) NOT NULL DEFAULT 0,
    em_casa_desde DATETIME DEFAULT NULL,
    visivel_ate_sair TINYINT(1) NOT NULL DEFAULT 0,
    aviso_enviado_em DATETIME DEFAULT NULL,
    criada_em DATETIME NOT NULL,
    atualizada_em DATETIME NOT NULL,
    PRIMARY KEY (membro_id),
    KEY idx_casa_membro_oculto (em_casa, invisivel_em_casa, visivel_ate_sair)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Estado da pergunta "Queres ficar invisível em casa?" (asked, later, never, done).
CREATE TABLE IF NOT EXISTS casa_pergunta (
    membro_id CHAR(36) NOT NULL,
    estado VARCHAR(12) NOT NULL,
    perguntas TINYINT UNSIGNED NOT NULL DEFAULT 0,
    perguntada_em DATETIME DEFAULT NULL,
    latitude DOUBLE DEFAULT NULL,
    longitude DOUBLE DEFAULT NULL,
    PRIMARY KEY (membro_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Uma observação por noite (02h-05h locais), guardada no máximo 21 dias, só para sugerir a casa.
-- Apagada ao guardar a casa, ao recusar a pergunta e ao apagar a conta.
CREATE TABLE IF NOT EXISTS casa_noites (
    membro_id CHAR(36) NOT NULL,
    noite DATE NOT NULL,
    latitude DOUBLE NOT NULL,
    longitude DOUBLE NOT NULL,
    PRIMARY KEY (membro_id, noite),
    KEY idx_casa_noites_noite (noite)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Instalações Android que confirmaram o canal silencioso margot_home.
-- Sem ele, o Android usaria um canal genérico que toca; por isso só estas recebem os avisos da casa.
CREATE TABLE IF NOT EXISTS casa_dispositivos (
    plataforma VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    instalacao_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    confirmado_em DATETIME NOT NULL,
    PRIMARY KEY (plataforma, instalacao_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ver o estado (só leitura, sem coordenadas):
-- SELECT membro_id, raio_m, invisivel_em_casa, em_casa, visivel_ate_sair, aviso_enviado_em FROM casa_membro;
-- SELECT membro_id, estado, perguntas, perguntada_em FROM casa_pergunta;
-- SELECT membro_id, COUNT(*) AS noites FROM casa_noites GROUP BY membro_id;
