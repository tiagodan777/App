(function () {
    'use strict';

    // Curso / profissão e escola / local de trabalho: sugestões mais usadas e pesquisa no
    // catálogo, como nos gostos. O texto escrito à mão também é aceite e entra no catálogo ao guardar.
    var catalogos = {};
    var pedidos = {};
    var pesquisaTimers = {};
    var pesquisaVersoes = {};
    var painelAtual;
    var LIMITE_SUGESTOES = 8;

    function chave(valor) {
        return String(valor || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '');
    }

    function obter(url) {
        return fetch(url, { credentials: 'same-origin' }).then(function (resposta) {
            if (!resposta.ok) throw new Error('Pedido falhou.');
            return resposta.json();
        }).then(function (lista) {
            if (!Array.isArray(lista)) throw new Error('Resposta inválida.');
            return lista
                .map(function (item) { return String(item && item.nome || '').trim(); })
                .filter(Boolean);
        });
    }

    function obterCatalogo(base, tipo) {
        if (catalogos[tipo]) return Promise.resolve(catalogos[tipo]);

        if (!pedidos[tipo]) {
            pedidos[tipo] = obter(base + '?sugestoes=1&tipo=' + encodeURIComponent(tipo))
                .then(function (lista) {
                    catalogos[tipo] = lista;
                    return lista;
                })
                .finally(function () {
                    pedidos[tipo] = null;
                });
        }

        return pedidos[tipo];
    }

    function guardar() {
        if (typeof window.guardarCamposCreateAccount === 'function') {
            window.guardarCamposCreateAccount();
        }
    }

    function fecharResultados(campo) {
        var lista = campo.querySelector('.percurso-resultados');
        var input = campo.querySelector('input');

        lista.replaceChildren();
        lista.hidden = true;
        input.setAttribute('aria-expanded', 'false');
    }

    function marcarSugestoes(campo) {
        var atual = chave(campo.querySelector('input').value);

        campo.querySelectorAll('[data-percurso-valor]').forEach(function (botao) {
            botao.setAttribute(
                'aria-pressed',
                String(atual !== '' && chave(botao.dataset.percursoValor) === atual)
            );
        });
    }

    // Vibração curta de seleção, como nos gostos.
    function toque() {
        try {
            var capacitor = window.Capacitor;

            if (capacitor && capacitor.isNativePlatform && capacitor.isNativePlatform()) {
                var plugin = (capacitor.Plugins && capacitor.Plugins.MargotHaptics)
                    || (capacitor.registerPlugin && capacitor.registerPlugin('MargotHaptics'));

                Promise.resolve(
                    plugin && plugin.play({ type: 'interaction', profile: 'selection' })
                ).catch(function () {});
            } else if (typeof navigator.vibrate === 'function') {
                navigator.vibrate(5);
            }
        } catch (_) {}
    }

    function escolher(campo, valor) {
        toque();

        var input = campo.querySelector('input');

        // Tocar outra vez na sugestão escolhida limpa o campo.
        input.value = chave(input.value) === chave(valor) ? '' : valor;

        clearTimeout(pesquisaTimers[campo.dataset.percursoTipo]);
        pesquisaVersoes[campo.dataset.percursoTipo] = (pesquisaVersoes[campo.dataset.percursoTipo] || 0) + 1;

        fecharResultados(campo);
        marcarSugestoes(campo);
        guardar();
    }

    function criarBotao(texto, classe) {
        var botao = document.createElement('button');

        botao.type = 'button';
        botao.className = classe;
        botao.dataset.percursoValor = texto;
        botao.textContent = texto;

        return botao;
    }

    function mostrarSugestoes(painel, campo, lista) {
        var area = campo.querySelector('[data-percurso-sugestoes]');

        if (!painel.isConnected || painel !== painelAtual) return;

        area.replaceChildren();

        lista.slice(0, LIMITE_SUGESTOES).forEach(function (nome) {
            area.appendChild(criarBotao(nome, 'percurso-sugestao'));
        });

        marcarSugestoes(campo);
    }

    function pesquisar(campo) {
        var tipo = campo.dataset.percursoTipo;
        var input = campo.querySelector('input');
        var termo = input.value.trim();
        var versao = (pesquisaVersoes[tipo] || 0) + 1;

        pesquisaVersoes[tipo] = versao;
        clearTimeout(pesquisaTimers[tipo]);
        fecharResultados(campo);
        marcarSugestoes(campo);

        if (!termo) return;

        pesquisaTimers[tipo] = setTimeout(function () {
            obter(
                painelAtual.dataset.percursoUrl
                + '?tipo=' + encodeURIComponent(tipo)
                + '&termo=' + encodeURIComponent(termo)
            ).then(function (nomes) {
                if (versao !== pesquisaVersoes[tipo] || !input.isConnected) return;

                // Não repete o que já está escrito tal e qual.
                nomes = nomes.filter(function (nome) {
                    return nome !== input.value.trim();
                });

                var lista = campo.querySelector('.percurso-resultados');

                nomes.forEach(function (nome) {
                    var linha = document.createElement('li');
                    var botao = criarBotao(nome, 'percurso-resultado');

                    linha.setAttribute('role', 'option');
                    linha.appendChild(botao);
                    lista.appendChild(linha);
                });

                lista.hidden = !nomes.length;
                input.setAttribute('aria-expanded', String(nomes.length > 0));
            }).catch(function () {});
        }, 180);
    }

    var CAMPOS = {
        estuda: ['curso', 'instituicao'],
        trabalha: ['profissao', 'local_trabalho'],
        ambos: ['curso', 'instituicao', 'profissao', 'local_trabalho']
    };

    var TITULOS = {
        estuda: 'O que estudas e onde?',
        trabalha: 'Em que trabalhas e onde?',
        ambos: 'O que estudas e onde trabalhas?'
    };

    function situacaoAtual() {
        var marcada = document.querySelector('#situacao input[name="situacao"]:checked');
        var valor = marcada ? marcada.value : (window.createAccountDados || {}).situacao;

        return ['estuda', 'trabalha', 'ambos', 'nenhum'].includes(valor) ? valor : '';
    }

    function traduzir(texto) {
        return window.MargotI18n && typeof window.MargotI18n.t === 'function'
            ? window.MargotI18n.t(texto)
            : texto;
    }

    function urlCatalogo() {
        var cache = document.getElementById('create-account-campos-cache');
        var origem = document.querySelector('#percurso[data-percurso-url]')
            || (cache && cache.content && cache.content.querySelector('#percurso'));

        return origem ? origem.dataset.percursoUrl : '';
    }

    // Começa a carregar as sugestões assim que se sabe o que vai ser perguntado.
    function preCarregar(situacao) {
        var url = urlCatalogo();

        if (!url) return;

        (CAMPOS[situacao] || []).forEach(function (tipo) {
            obterCatalogo(url, tipo).catch(function () {});
        });
    }

    function atualizarSituacao(painel) {
        var situacao = situacaoAtual();
        var nenhum = situacao === 'nenhum';
        var seguinte = painel.querySelector('[data-situacao-seguinte]');
        var guardarBotao = painel.querySelector('[data-situacao-guardar]');

        painel.querySelector('[data-situacao-nota]').hidden = !nenhum;

        if (situacao) painel.querySelector('[data-situacao-aviso]').hidden = true;

        if (guardarBotao) {
            // A editar: sem perguntas seguintes, guarda logo.
            guardarBotao.hidden = !nenhum;
            seguinte.hidden = nenhum;
        } else {
            seguinte.setAttribute('data-etapa', nenhum ? '#contactos' : '#percurso');
        }

        preCarregar(situacao);
    }

    function prepararPercurso(painel) {
        var situacao = situacaoAtual();

        if (!CAMPOS[situacao]) {
            // Sem resposta (ou «nenhum»), volta à pergunta.
            if (typeof window.carregarEtapaCreateAccount === 'function') {
                window.carregarEtapaCreateAccount('#situacao', { validar: false, guardar: false });
            }
            return false;
        }

        var estudo = situacao !== 'trabalha';
        var trabalho = situacao !== 'estuda';

        painel.querySelector('[data-percurso-grupo="estudo"]').hidden = !estudo;
        painel.querySelector('[data-percurso-grupo="trabalho"]').hidden = !trabalho;

        painel.querySelectorAll('[data-percurso-subtitulo]').forEach(function (titulo) {
            titulo.hidden = situacao !== 'ambos';
        });

        painel.querySelector('[data-percurso-titulo]').textContent = traduzir(TITULOS[situacao]);

        return true;
    }

    function iniciarPainel() {
        var situacaoPainel = document.querySelector('#create-account-form > #situacao');
        var contactos = document.querySelector('#create-account-form > #contactos');

        if (situacaoPainel) atualizarSituacao(situacaoPainel);

        if (contactos) {
            var anterior = contactos.querySelector('[data-contactos-anterior]');

            if (anterior) {
                anterior.setAttribute(
                    'data-etapa',
                    situacaoAtual() === 'nenhum' ? '#situacao' : '#percurso'
                );
            }
        }

        var painel = document.querySelector('#create-account-form > #percurso');

        if (painel === painelAtual) return;

        painelAtual = painel;

        if (!painel || !prepararPercurso(painel)) return;

        painel.querySelectorAll('[data-percurso-tipo]').forEach(function (campo) {
            var tipo = campo.dataset.percursoTipo;

            if (campo.closest('[hidden]')) return;

            marcarSugestoes(campo);

            obterCatalogo(painel.dataset.percursoUrl, tipo)
                .then(function (lista) {
                    mostrarSugestoes(painel, campo, lista);
                })
                .catch(function () {});
        });
    }

    // A app troca de página sem recarregar e volta a correr este ficheiro em cada visita:
    // ao sair, tudo o que esta visita ligou é desligado, para um toque não valer por dois.
    var visita = new AbortController();
    var observador = null;

    document.addEventListener('margot:page-leave', function () {
        visita.abort();
        observador?.disconnect();
        painelAtual = null;
    }, { once: true, signal: visita.signal });

    document.addEventListener('change', function (event) {
        var painel = event.target.closest && event.target.closest('#situacao');

        if (!painel || event.target.name !== 'situacao') return;

        toque();
        guardar();
        atualizarSituacao(painel);
    }, { signal: visita.signal });

    // Sem escolha, o «Próximo» não avança (corre antes da navegação, que usa jQuery).
    document.addEventListener('click', function (event) {
        var seguinte = event.target.closest && event.target.closest('#situacao [data-situacao-seguinte]');

        if (!seguinte || situacaoAtual()) return;

        event.preventDefault();
        event.stopPropagation();

        var aviso = document.querySelector('#situacao [data-situacao-aviso]');

        if (aviso) aviso.hidden = false;
    }, { capture: true, signal: visita.signal });

    document.addEventListener('click', function (event) {
        var botao = event.target.closest('#percurso [data-percurso-valor]');

        if (botao && painelAtual) {
            escolher(botao.closest('[data-percurso-tipo]'), botao.dataset.percursoValor);
            return;
        }

        // Fecha as listas ao tocar fora delas.
        if (painelAtual) {
            painelAtual.querySelectorAll('[data-percurso-tipo]').forEach(function (campo) {
                if (!campo.contains(event.target)) fecharResultados(campo);
            });
        }
    }, { signal: visita.signal });

    document.addEventListener('input', function (event) {
        var campo = event.target.closest && event.target.closest('#percurso [data-percurso-tipo]');

        if (campo && event.target.matches('input')) pesquisar(campo);
    }, { signal: visita.signal });

    document.addEventListener('keydown', function (event) {
        var campo = event.target.closest && event.target.closest('#percurso [data-percurso-tipo]');

        if (!campo || event.isComposing) return;

        if (event.key === 'Escape') {
            fecharResultados(campo);
        } else if (event.key === 'Enter' && event.target.matches('input')) {
            // Enter confirma o texto escrito sem submeter o formulário.
            event.preventDefault();
            fecharResultados(campo);
            guardar();
            event.target.blur();
        }
    }, { signal: visita.signal });

    function iniciar() {
        var form = document.getElementById('create-account-form');

        if (!form) return;

        observador = new MutationObserver(iniciarPainel);
        observador.observe(form, { childList: true });

        // Com a resposta já dada (edição ou regresso), começa a carregar sem atrasar a navegação.
        preCarregar(situacaoAtual());

        iniciarPainel();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciar, { once: true, signal: visita.signal });
    } else {
        iniciar();
    }
})();
