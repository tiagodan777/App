(function (window, document) {
    'use strict';

    if (window.MargotNavigation) return;

    var seletorPagina = '[data-margot-pagina]';
    var aNavegar = false;
    var faseNavegacao = 'idle';
    var urlEmNavegacao = null;
    var navegacaoPendente = null;
    var posicaoHistorico = 0;
    var controlador = null;
    var urlRenderizada = window.location.href;
    var paginas = new Map();
    var toqueConversa = null;
    var transicaoAtual = null;
    var animacaoAtual = null;
    var retornoHistorico = null;

    function fecharTecladoDaPagina() {
        var campo = document.activeElement;
        if (!campo?.matches('input, textarea, [contenteditable]')) return;
        campo.blur();
        var cap = window.Capacitor;
        if (!cap?.isNativePlatform?.()) return;
        var teclado = cap.Plugins?.Keyboard;
        if (!teclado && cap.isPluginAvailable?.('Keyboard')) {
            teclado = cap.registerPlugin?.('Keyboard');
        }
        try { Promise.resolve(teclado?.hide?.()).catch(function () {}); }
        catch (_) { /* O blur continua a funcionar sem o plugin. */ }
    }

    async function animarTroca(renderizar, pagina, direcao, semAnimacao) {
        if (!semAnimacao && window.MargotChatMotion?.handles(pagina)) {
            await window.MargotChatMotion.transition(renderizar, pagina);
            return;
        }
        var destino = caminhoNormalizado(urlEmNavegacao || urlRenderizada);
        var origem = caminhoNormalizado(urlRenderizada);
        // Chat <-> perfil desliza para o lado; o resto de /messages fica sem animação.
        var chatPerfil = (/^\/messages\/[^/]+/.test(origem) && /^\/profile\//.test(destino)) ||
            (/^\/profile\//.test(origem) && /^\/messages\/[^/]+/.test(destino));
        var reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
            (!chatPerfil && (/^\/messages(?:\/|$)/.test(destino) || /^\/messages(?:\/|$)/.test(origem)));
        if (semAnimacao === true || reduzir || document.hidden) {
            await renderizar();
            return;
        }
        var raiz = document.documentElement;
        raiz.setAttribute('data-margot-navigation', direcao < 0 ? 'back' : 'forward');
        try {
            if (typeof document.startViewTransition === 'function' && !window.MargotMenuMotion?.isAnimating()) {
                // O browser guarda imagens das páginas; nunca duplicamos o DOM nem os seus IDs.
                transicaoAtual = document.startViewTransition(renderizar);
                transicaoAtual.ready.catch(function () {});
                var terminada = transicaoAtual.finished.catch(function () {});
                await transicaoAtual.updateCallbackDone;
                if (navegacaoPendente) transicaoAtual.skipTransition();
                await terminada;
            } else {
                await renderizar();
                if (navegacaoPendente) return;
                animacaoAtual = pagina.animate?.([
                    { transform: 'translateX(' + (direcao < 0 ? '-100%' : '100%') + ')' },
                    { transform: 'translateX(0)' }
                ], { duration: 240, easing: 'cubic-bezier(.22,.72,.2,1)' });
                await animacaoAtual?.finished.catch(function () {});
            }
        } finally {
            transicaoAtual = null;
            animacaoAtual = null;
            raiz.removeAttribute('data-margot-navigation');
        }
    }
    var versaoDados = 0;
    var buscar = window.fetch.bind(window);

    // Apenas as três abas, em memória, por 15 segundos. Nunca guarda conversas ou formulários.
    function invalidarPaginas() {
        cancelarToqueConversa();
        versaoDados++;
        paginas.clear();
    }

    window.fetch = function (entrada, opcoes) {
        var metodo = opcoes?.method || entrada?.method || 'GET';
        var destino = new URL(entrada?.url || entrada, window.location.href);

        if (
            destino.origin === window.location.origin &&
            !['GET', 'HEAD'].includes(metodo.toUpperCase())
        ) {
            invalidarPaginas();
            return buscar(entrada, opcoes).finally(invalidarPaginas);
        }

        return buscar(entrada, opcoes);
    };

    document.addEventListener('submit', invalidarPaginas, true);

    window.jQuery?.(document).ajaxSuccess(function (_evento, _xhr, pedido) {
        if (!['GET', 'HEAD'].includes(String(pedido.type || 'GET').toUpperCase()))
            invalidarPaginas();
    });

    [
        'app:chat-message',
        'app:chat-messages-read',
        'app:hey-recebido',
        'app:connection-created'
    ].forEach(function (nome) {
        window.addEventListener(nome, invalidarPaginas);
    });

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) invalidarPaginas();
    });

    var recursosPreCarregados = new Map();
    var scriptsCarregados = new Map();
    var posicoesAbas = new Map();
    var ESPERA_MAXIMA_RECURSO = 5000;
    var TEMPO_REAQUECER = 15000;

    /*
     * Swipe para voltar em praticamente qualquer ponto do ecrã.
     * A margem esquerda fica reservada ao gesto nativo do iOS
     * para evitar que o mesmo gesto dispare dois backs.
     */
    var SWIPE_BACK_MARGEM_NATIVA = 24;
    var SWIPE_BACK_DISTANCIA_MINIMA = 70;
    var SWIPE_BACK_MOVIMENTO_INICIAL = 12;
    var SWIPE_BACK_RAZAO_HORIZONTAL = 1.2;
    var SWIPE_BACK_VELOCIDADE_MINIMA = 0.45;
    var swipeBack = {
        ativo: false,
        horizontal: false,
        ignorar: false,
        inicioX: 0,
        inicioY: 0,
        ultimoX: 0,
        ultimoY: 0,
        inicioTempo: 0
    };

    function urlAbsoluta(url) {
        return new URL(url, window.location.href).href;
    }

    function caminhoNormalizado(url) {
        var caminho = new URL(url, window.location.href).pathname.replace(/\/+$/, '') || '/';
        return caminho === '/index' ? '/' : caminho;
    }

    function chavePagina(url) {
        var destino = new URL(url, window.location.href);
        return caminhoNormalizado(destino.href) + destino.search;
    }

    function ePaginaAtual(url) {
        return chavePagina(url) === chavePagina(urlRenderizada);
    }

    function indiceMenu(url) {
        var caminho = caminhoNormalizado(url);

        if (caminho === '/') {
            return 0;
        }

        if (caminho === '/messages') {
            return 1;
        }

        if (caminho.indexOf('/profile/') === 0) {
            return 2;
        }

        return null;
    }

    function atualizarMenu(url) {
        var caminho = caminhoNormalizado(url);

        document.querySelectorAll('#menuPrincipal a[href]').forEach(function (link) {
            var ativo = caminhoNormalizado(link.href) === caminho;
            link.classList.toggle('active', ativo);

            if (ativo) {
                link.setAttribute('aria-current', 'page');
            } else {
                link.removeAttribute('aria-current');
            }
        });
    }

    // O ecrã atual continua utilizável enquanto os recursos do destino carregam.
    function aguardarRecurso(elemento, sinal) {
        return new Promise(function (resolver, rejeitar) {
            if (sinal && sinal.aborted) {
                rejeitar(new DOMException('Navegação substituída', 'AbortError'));
                return;
            }

            if (elemento.sheet) {
                resolver();
                return;
            }

            var temporizador = window.setTimeout(falhou, ESPERA_MAXIMA_RECURSO);

            function terminar(erro) {
                window.clearTimeout(temporizador);
                elemento.removeEventListener('load', carregou);
                elemento.removeEventListener('error', falhou);

                if (sinal) sinal.removeEventListener('abort', cancelar);
                if (erro) rejeitar(erro);
                else resolver();
            }

            function carregou() {
                terminar();
            }

            function falhou() {
                terminar(new Error('Não foi possível carregar ' + elemento.href));
            }

            function cancelar() {
                terminar(new DOMException('Navegação substituída', 'AbortError'));
            }

            elemento.addEventListener('load', carregou, { once: true });
            elemento.addEventListener('error', falhou, { once: true });

            if (sinal) sinal.addEventListener('abort', cancelar, { once: true });
        });
    }

    function adicionarPreload(href, tipo) {
        href = urlAbsoluta(href);

        if (
            tipo === 'script' &&
            Array.from(document.scripts).some(function (script) {
                return script.src === href;
            })
        ) {
            return Promise.resolve();
        }

        var chave = tipo + ':' + href;
        var anterior = recursosPreCarregados.get(chave);
        if (anterior) return anterior.promessa;

        var preload = document.createElement('link');
        preload.rel = 'preload';
        preload.href = href;
        preload.as = tipo;
        preload.setAttribute('data-margot-preload', '');

        var promessa = aguardarRecurso(preload).catch(function (erro) {
            if (recursosPreCarregados.get(chave)?.link === preload)
                recursosPreCarregados.delete(chave);

            preload.remove();
            throw erro;
        });

        recursosPreCarregados.set(chave, {
            promessa: promessa,
            link: preload,
            criadoEm: Date.now()
        });

        document.head.appendChild(preload);
        return promessa;
    }

    function carregarScript(src) {
        var href = urlAbsoluta(src);

        if (!scriptsCarregados.has(href)) {
            var promessa = buscar(href, { credentials: 'same-origin' })
                .then(function (resposta) {
                    if (!resposta.ok) throw new Error('Não foi possível carregar ' + href);
                    return resposta.text();
                })
                .catch(function (erro) {
                    scriptsCarregados.delete(href);
                    throw erro;
                });

            scriptsCarregados.set(href, promessa);
        }

        return scriptsCarregados.get(href);
    }

    function preAquecerRecursos(documentoNovo) {
        var recursos = [];

        documentoNovo.head
            .querySelectorAll('link[data-margot-page-style][href]')
            .forEach(function (link) {
                adicionarPreload(link.getAttribute('href'), 'style').catch(function () {});
            });

        var pagina = documentoNovo.querySelector(seletorPagina);

        if (pagina)
            pagina.querySelectorAll('script[src]').forEach(function (script) {
                if (script.type !== 'module')
                    recursos.push(carregarScript(script.getAttribute('src')));
            });

        return Promise.all(recursos);
    }

    function aguardarPagina(promessa, sinal) {
        if (!sinal) return promessa;

        return new Promise(function (resolver, rejeitar) {
            function cancelar() {
                rejeitar(new DOMException('Navegação substituída', 'AbortError'));
            }

            if (sinal.aborted) {
                cancelar();
                return;
            }

            sinal.addEventListener('abort', cancelar, { once: true });

            promessa.then(resolver, rejeitar).finally(function () {
                sinal.removeEventListener('abort', cancelar);
            });
        });
    }

    // Um pedido só para o toque em curso. O servidor só marca como lida
    // quando chat.js inicia, depois de confirmado o clique.
    function cancelarToqueConversa() {
        if (!toqueConversa) return;
        clearTimeout(toqueConversa.timer);
        toqueConversa.controller.abort();
        toqueConversa = null;
    }

    function prepararConversa(link) {
        cancelarToqueConversa();
        if (aNavegar || navigator.connection?.saveData ||
            new URL(link.href).origin !== location.origin) return;

        var controller = new AbortController();
        var pedido = carregarPagina(link.href, controller.signal, true);
        toqueConversa = {
            link: link,
            controller: controller,
            pedido: pedido,
            timer: setTimeout(cancelarToqueConversa, 480)
        };
        pedido.catch(function () {
            if (toqueConversa?.pedido === pedido) cancelarToqueConversa();
        });
    }

    function carregarPagina(url, sinal, conversa = false) {
        var href = urlAbsoluta(url);
        var cacheavel = eAbaPrincipal(href);
        var chave = chavePagina(href);
        var guardada = paginas.get(chave);

        if (cacheavel && guardada && Date.now() - guardada.criadoEm < TEMPO_REAQUECER) {
            return aguardarPagina(guardada.promessa, sinal);
        }

        var versao = versaoDados;
        var entrada = { criadoEm: Date.now() };

        entrada.promessa = buscar(href, {
            credentials: 'same-origin',
            headers: conversa
                ? { 'X-Requested-With': 'XMLHttpRequest', 'X-Margot-Chat': 'fragment' }
                : { 'X-Requested-With': 'XMLHttpRequest' },
            cache: conversa ? 'no-store' : 'default',
            // Pedidos das abas são partilhados com o pré-carregamento.
            signal: cacheavel ? undefined : sinal
        })
            .then(async function (resposta) {
                if (!resposta.ok || new URL(resposta.url).origin !== window.location.origin) {
                    throw new Error('Não foi possível abrir a página');
                }

                var html = await resposta.text();

                if (versao !== versaoDados || caminhoNormalizado(resposta.url) === '/login') {
                    if (paginas.get(chave) === entrada) paginas.delete(chave);
                }

                return { url: resposta.url, html: html };
            })
            .catch(function (erro) {
                if (paginas.get(chave) === entrada) paginas.delete(chave);
                throw erro;
            });

        if (cacheavel) paginas.set(chave, entrada);
        return aguardarPagina(entrada.promessa, sinal);
    }

    async function preAquecerPagina(url) {
        var href = urlAbsoluta(url);
        if (!eAbaPrincipal(href) || ePaginaAtual(href)) return;

        try {
            var resposta = await carregarPagina(href);
            if (caminhoNormalizado(resposta.url) === '/login') return;

            var documentoNovo = new DOMParser().parseFromString(resposta.html, 'text/html');
            await preAquecerRecursos(documentoNovo);
        } catch (erro) {
            // A navegação real apresenta a falha, se ainda existir.
        }
    }

    async function prepararEstilos(documentoNovo, sinal) {
        var atuais = Array.from(document.head.querySelectorAll('link[data-margot-page-style]'));
        var novos = Array.from(documentoNovo.head.querySelectorAll('link[data-margot-page-style]'));
        var preparados = [];

        var hrefs = novos.map(function (link) {
            return urlAbsoluta(link.getAttribute('href'));
        });

        try {
            await Promise.all(
                novos.map(function (origem) {
                    var href = urlAbsoluta(origem.getAttribute('href'));

                    if (
                        atuais.some(function (link) {
                            return link.href === href;
                        })
                    )
                        return;

                    var link = origem.cloneNode();
                    var media = origem.getAttribute('media');

                    link.href = href;
                    link.media = 'not all';
                    preparados.push({ link: link, media: media });

                    var carregamento = aguardarRecurso(link, sinal);
                    const theme = document.head.querySelector('link[href*="/theme.css"]');

                    document.head.appendChild(link);
                    if (theme) document.head.appendChild(theme);

                    return carregamento;
                })
            );
        } catch (erro) {
            preparados.forEach(function (item) {
                item.link.remove();
            });
            throw erro;
        }

        return {
            aplicar: function () {
                preparados.forEach(function (item) {
                    if (item.media === null) item.link.removeAttribute('media');
                    else item.link.media = item.media;
                });

                atuais.forEach(function (link) {
                    if (!hrefs.includes(link.href)) link.remove();
                });
            },

            cancelar: function () {
                preparados.forEach(function (item) {
                    item.link.remove();
                });
            }
        };
    }

    function eAbaPrincipal(url) {
        return Array.from(document.querySelectorAll('#menuPrincipal a[href]')).some(
            function (link) {
                return chavePagina(link.href) === chavePagina(url);
            }
        );
    }

    function guardarPosicaoAba(pagina) {
        if (!eAbaPrincipal(urlRenderizada)) return;

        var conteudo = pagina.querySelector('main') || pagina.firstElementChild;

        posicoesAbas.set(chavePagina(urlRenderizada), {
            janela: window.scrollY,
            pagina: pagina.scrollTop,
            conteudo: conteudo ? conteudo.scrollTop : 0
        });
    }

    function reporPosicaoAba(pagina, url) {
        var posicao = posicoesAbas.get(chavePagina(url));

        window.scrollTo(0, posicao ? posicao.janela : 0);
        pagina.scrollTop = posicao ? posicao.pagina : 0;

        var conteudo = pagina.querySelector('main') || pagina.firstElementChild;
        if (conteudo) conteudo.scrollTop = posicao ? posicao.conteudo : 0;
    }

    function retirarScripts(pagina) {
        var scripts = Array.from(pagina.querySelectorAll('script'));

        scripts.forEach(function (script) {
            script.remove();
        });

        return scripts;
    }

    async function executarScript(origem) {
        if (origem.src && origem.type !== 'module') {
            var conteudo = await carregarScript(origem.getAttribute('src'));
            origem = origem.cloneNode();
            origem.removeAttribute('src');
            origem.textContent = conteudo;
        }

        return new Promise(function (resolver, rejeitar) {
            var script = document.createElement('script');

            Array.from(origem.attributes).forEach(function (atributo) {
                script.setAttribute(atributo.name, atributo.value);
            });

            script.async = false;

            if (origem.src) {
                script.src = urlAbsoluta(origem.getAttribute('src'));

                script.addEventListener(
                    'load',
                    function () {
                        script.remove();
                        resolver();
                    },
                    { once: true }
                );

                script.addEventListener(
                    'error',
                    function () {
                        var src = script.src;
                        script.remove();
                        rejeitar(new Error('Não foi possível carregar ' + src));
                    },
                    { once: true }
                );
            } else {
                script.textContent = origem.textContent;
            }

            document.body.appendChild(script);

            if (!origem.src) {
                script.remove();
                resolver();
            }
        });
    }

    async function executarScripts(scripts) {
        for (var indice = 0; indice < scripts.length; indice += 1) {
            await executarScript(scripts[indice]);
        }
    }

    function colocarNavegacaoPendente(url, opcoes) {
        navegacaoPendente = {
            url: urlAbsoluta(url),
            opcoes: Object.assign({}, opcoes || {})
        };

        atualizarMenu(navegacaoPendente.url);
        transicaoAtual?.skipTransition();
        animacaoAtual?.cancel();

        if ((faseNavegacao === 'fetch' || faseNavegacao === 'prepare') && controlador)
            controlador.abort();
    }

    async function trocarPagina(url, opcoes) {
        opcoes = opcoes || {};
        url = urlAbsoluta(url);

        if (aNavegar) {
            if (url === urlEmNavegacao && controlador && !controlador.signal.aborted) {
                navegacaoPendente = null;
                atualizarMenu(url);
                return;
            }

            colocarNavegacaoPendente(url, opcoes);
            return;
        }

        if (ePaginaAtual(url)) {
            atualizarMenu(url);
            return;
        }

        fecharTecladoDaPagina();
        aNavegar = true;
        faseNavegacao = 'fetch';
        urlEmNavegacao = url;
        var antecipado = toqueConversa && toqueConversa.link === opcoes.conversa
            && toqueConversa.link.href === url ? toqueConversa : null;
        if (antecipado) {
            clearTimeout(antecipado.timer);
            toqueConversa = null;
        } else {
            cancelarToqueConversa();
        }
        controlador = antecipado?.controller || new AbortController();

        var estilos = null;
        var paginaNova = null;

        atualizarMenu(url);
        document.body.setAttribute('aria-busy', 'true'); try { window.MargotExperience?.navigationStart(url, carregarScript); } catch (_) {}

        try {
            var pedido = antecipado?.pedido || carregarPagina(url, controlador.signal, Boolean(opcoes.conversa));
            if (opcoes.conversa) {
                window.MargotChatMotion?.startOpening(opcoes.conversa, function () {
                    if (faseNavegacao === 'fetch' || faseNavegacao === 'prepare') controlador?.abort();
                }, opcoes.previa);
            }
            var resposta = await pedido;

            if (controlador.signal.aborted)
                throw new DOMException('Navegação substituída', 'AbortError');

            var html = resposta.html;
            var documentoNovo = new DOMParser().parseFromString(html, 'text/html');

            paginaNova = documentoNovo.querySelector(seletorPagina);
            var paginaAtual = document.querySelector(seletorPagina);

            if (!paginaNova || !paginaAtual || caminhoNormalizado(resposta.url) === '/login') {
                window.location.assign(resposta.url);
                return;
            }

            window.MargotChatMotion?.previewMessages(paginaNova);
            faseNavegacao = 'prepare';

            // Descarrega em paralelo; só executa depois de existir um único DOM da página.
            var preparacao = await Promise.allSettled([
                prepararEstilos(documentoNovo, controlador.signal),
                preAquecerRecursos(documentoNovo)
            ]);

            if (preparacao[0].status === 'fulfilled') estilos = preparacao[0].value;

            for (var resultado of preparacao) {
                if (resultado.status === 'rejected') throw resultado.reason;
            }

            if (controlador.signal.aborted)
                throw new DOMException('Navegação substituída', 'AbortError');

            var scripts = retirarScripts(paginaNova);
            faseNavegacao = 'render';

            var direcao = opcoes.direcao === -1 ? -1 : 1;
            if (!opcoes.direcao && opcoes.aba) {
                var de = indiceMenu(urlRenderizada);
                var para = indiceMenu(resposta.url);
                if (de !== null && para !== null && para < de) direcao = -1;
            }
            await animarTroca(async function () {
                guardarPosicaoAba(paginaAtual);
                document.dispatchEvent(new CustomEvent('margot:page-leave'));

                paginaNova.style.visibility = 'hidden';
                paginaNova.style.pointerEvents = 'none';

                paginaAtual.replaceWith(paginaNova);
                window.MargotChatMotion?.restoreMessages?.();
                estilos.aplicar();
                estilos = null;

                window.scrollTo(0, 0);
                document.title = documentoNovo.title || document.title;
                var urlAnterior = urlRenderizada;
                urlRenderizada = resposta.url;

                if (!navegacaoPendente) {
                    if (opcoes.historico === 'push') {
                        posicaoHistorico += 1;
                        history.pushState({ margotPosition: posicaoHistorico, margotPrevious: urlAnterior }, '', resposta.url);
                    } else if (opcoes.historico === 'replace') {
                        history.replaceState({ margotPosition: posicaoHistorico }, '', resposta.url);
                    }
                }

                // Os scripts veem o URL de destino e um único DOM, mesmo com outro toque pendente.
                await executarScripts(scripts);
                reporPosicaoAba(paginaNova, resposta.url);
                

                paginaNova.style.removeProperty('visibility');
                paginaNova.style.removeProperty('pointer-events');
                document.dispatchEvent(new CustomEvent('margot:page-ready'));

            }, paginaNova, direcao, opcoes.aba === true);

            if (!navegacaoPendente) {
                atualizarMenu(resposta.url);
            }
        } catch (erro) {
            if (erro.name !== 'AbortError') {
                var destino = navegacaoPendente ? navegacaoPendente.url : url;
                navegacaoPendente = null;
                window.location.assign(destino);
            }
        } finally {
            window.MargotChatMotion?.stopOpening();
            if (estilos) estilos.cancelar();

            if (paginaNova) {
                paginaNova.style.removeProperty('visibility');
                paginaNova.style.removeProperty('pointer-events');
            }

            document.body.classList.remove('margot-a-navegar');
            document.body.removeAttribute('aria-busy');

            controlador = null;
            urlEmNavegacao = null;
            faseNavegacao = 'idle';
            aNavegar = false;

            if (navegacaoPendente) {
                var pendente = navegacaoPendente;
                navegacaoPendente = null;
                if (pendente.opcoes.historico === 'back') {
                    if (!ePaginaAtual(pendente.url)) await voltarPagina(pendente.url);
                    else atualizarMenu(pendente.url);
                } else {
                    await trocarPagina(pendente.url, pendente.opcoes);
                }
            }
        }
    }

    function voltarPagina(urlAlternativo) {
        if (retornoHistorico) return retornoHistorico.promise;
        urlAlternativo = urlAlternativo || urlAlternativoParaVoltar();
        if (aNavegar) {
            colocarNavegacaoPendente(urlAlternativo, {
                historico: 'back',
                direcao: -1
            });
            return;
        }

        if (posicaoHistorico > 0) {
            var resolver;
            var promise = new Promise(function (resolve) { resolver = resolve; });
            retornoHistorico = { promise: promise, resolve: resolver };
            history.back();
            return promise;
        }

        return trocarPagina(urlAlternativo, { historico: 'replace', direcao: -1 });
    }

    // O gesto revela a lista de conversas, mesmo se o chat veio de outra página.
    function voltarPara(url) {
        if (history.state?.margotPrevious && chavePagina(history.state.margotPrevious) === chavePagina(url)) return voltarPagina(url);
        return trocarPagina(url, { historico: 'replace', direcao: -1 });
    }

    /*
     * Swipe horizontal para voltar.
     *
     * Pode começar praticamente em qualquer ponto do ecrã.
     * Não interfere com a galeria do perfil nem com elementos
     * marcados manualmente com data-margot-no-back-swipe.
     */
    function elementoBloqueiaSwipeBack(elemento) {
        if (!(elemento instanceof Element)) {
            return false;
        }

        return Boolean(
            document.querySelector('dialog[open]') ||
            document.body.matches('.perfil-modal-aberta, .heys-abertos, .margot-mini-menu-aberto') ||
            elemento.closest('#perfil-galeria, .perfil-lightbox, .mini-menu, .chat-balao, ' +
                'input, textarea, select, button, a, audio, video, [contenteditable], ' +
                '[data-margot-no-back-swipe]')
        );
    }

    function limparSwipeBack() {
        swipeBack.ativo = false;
        swipeBack.horizontal = false;
        swipeBack.ignorar = false;
        swipeBack.inicioX = 0;
        swipeBack.inicioY = 0;
        swipeBack.ultimoX = 0;
        swipeBack.ultimoY = 0;
        swipeBack.inicioTempo = 0;
    }

    function urlAlternativoParaVoltar() {
        var link = document.querySelector('[data-margot-voltar][href]');

        if (link && link.href) {
            return link.href;
        }

        return '/';
    }

    function iniciarSwipeBack(evento) {
        if (aNavegar || caminhoNormalizado(urlRenderizada) === '/'
            || !evento.touches || evento.touches.length !== 1) {
            limparSwipeBack();
            return;
        }

        var toque = evento.touches[0];

        if (elementoBloqueiaSwipeBack(evento.target)) {
            limparSwipeBack();
            swipeBack.ignorar = true;
            return;
        }

        if (toque.clientX <= SWIPE_BACK_MARGEM_NATIVA) {
            limparSwipeBack();
            swipeBack.ignorar = true;
            return;
        }

        swipeBack.ativo = true;
        swipeBack.horizontal = false;
        swipeBack.ignorar = false;
        swipeBack.inicioX = toque.clientX;
        swipeBack.inicioY = toque.clientY;
        swipeBack.ultimoX = toque.clientX;
        swipeBack.ultimoY = toque.clientY;
        swipeBack.inicioTempo = performance.now();
    }

    function moverSwipeBack(evento) {
        if (
            !swipeBack.ativo ||
            swipeBack.ignorar ||
            !evento.touches ||
            evento.touches.length !== 1
        ) {
            return;
        }

        var toque = evento.touches[0];
        var diferencaX = toque.clientX - swipeBack.inicioX;
        var diferencaY = toque.clientY - swipeBack.inicioY;

        swipeBack.ultimoX = toque.clientX;
        swipeBack.ultimoY = toque.clientY;

        if (diferencaX <= 0) {
            if (Math.abs(diferencaX) > SWIPE_BACK_MOVIMENTO_INICIAL) {
                limparSwipeBack();
            }
            return;
        }

        if (!swipeBack.horizontal) {
            var horizontal = Math.abs(diferencaX);
            var vertical = Math.abs(diferencaY);

            if (
                horizontal < SWIPE_BACK_MOVIMENTO_INICIAL &&
                vertical < SWIPE_BACK_MOVIMENTO_INICIAL
            ) {
                return;
            }

            if (vertical >= horizontal) {
                limparSwipeBack();
                return;
            }

            if (horizontal < vertical * SWIPE_BACK_RAZAO_HORIZONTAL) {
                return;
            }

            swipeBack.horizontal = true;

            // Usa apenas a cache existente das abas; não guarda conversas.
            preAquecerPagina(urlAlternativoParaVoltar());
        }

        if (swipeBack.horizontal) {
            evento.preventDefault();
        }
    }

    function terminarSwipeBack() {
        if (aNavegar || caminhoNormalizado(urlRenderizada) === '/'
            || !swipeBack.ativo || swipeBack.ignorar) {
            limparSwipeBack();
            return;
        }

        var diferencaX = swipeBack.ultimoX - swipeBack.inicioX;
        var diferencaY = swipeBack.ultimoY - swipeBack.inicioY;
        var duracao = Math.max(1, performance.now() - swipeBack.inicioTempo);
        var velocidade = diferencaX / duracao;

        var gestoHorizontal =
            swipeBack.horizontal &&
            diferencaX > 0 &&
            Math.abs(diferencaX) > Math.abs(diferencaY) * SWIPE_BACK_RAZAO_HORIZONTAL;

        var distanciaSuficiente = diferencaX >= SWIPE_BACK_DISTANCIA_MINIMA;
        var velocidadeSuficiente = diferencaX >= 35 && velocidade >= SWIPE_BACK_VELOCIDADE_MINIMA;

        limparSwipeBack();

        if (!gestoHorizontal || (!distanciaSuficiente && !velocidadeSuficiente)) {
            return;
        }

        voltarPagina(urlAlternativoParaVoltar());
    }

    function cancelarSwipeBack() {
        limparSwipeBack();
    }

    document.addEventListener('touchstart', iniciarSwipeBack, { passive: true });
    document.addEventListener('touchmove', moverSwipeBack, { passive: false });
    document.addEventListener('touchend', terminarSwipeBack, { passive: true });
    document.addEventListener('touchcancel', cancelarSwipeBack, { passive: true });

    /*
     * Navegação por links internos.
     *
     * Antes só o menu principal e os links com
     * data-margot-voltar usavam a transição. Isso fazia
     * conversa -> chat, chat -> perfil, perfil -> definições
     * e outros links internos abrirem com um reload seco.
     *
     * Os links internos usam este controlador. O menu principal
     * troca de página sem animação; os restantes mantêm a direção.
     * Links externos, downloads, novas janelas e âncoras continuam nativos.
     */
    document.addEventListener('click', function (evento) {
        var link = evento.target.closest('a[href]');

        if (
            !link ||
            evento.defaultPrevented ||
            (evento.button !== undefined && evento.button !== 0) ||
            evento.metaKey ||
            evento.ctrlKey ||
            evento.shiftKey ||
            evento.altKey ||
            link.hasAttribute('download') ||
            link.hasAttribute('data-margot-sem-animacao')
        ) {
            return;
        }

        var alvo = String(link.getAttribute('target') || '').toLowerCase();

        if (alvo && alvo !== '_self' && alvo !== '_top') {
            return;
        }

        var hrefOriginal = String(link.getAttribute('href') || '').trim();

        if (!hrefOriginal || hrefOriginal.charAt(0) === '#') {
            return;
        }

        var url;

        try {
            url = new URL(link.href, window.location.href);
        } catch (erro) {
            return;
        }

        if (
            (url.protocol !== 'http:' && url.protocol !== 'https:') ||
            url.origin !== window.location.origin
        ) {
            return;
        }

        var atual = new URL(window.location.href);

        if (
            chavePagina(url.href) === chavePagina(atual.href) &&
            url.hash &&
            url.hash !== atual.hash
        ) {
            return;
        }

        if (link.matches('[data-margot-voltar]')) {
            evento.preventDefault();
            voltarPagina(url.href);
            return;
        }

        evento.preventDefault();

        trocarPagina(url.href, {
            historico: 'push',
            aba: Boolean(link.closest('#menuPrincipal'))
        });
    });

    window.addEventListener('popstate', async function (evento) {
        var proximaPosicao =
            evento.state && Number.isFinite(evento.state.margotPosition)
                ? evento.state.margotPosition
                : posicaoHistorico - 1;

        // O histórico determina voltar/avançar, mesmo entre abas fora da sua ordem visual.
        var direcao = proximaPosicao < posicaoHistorico ? -1 : 1;

        posicaoHistorico = proximaPosicao;
        var retorno = retornoHistorico;
        try {
            await trocarPagina(window.location.href, { historico: 'pop', direcao: direcao });
        } finally {
            if (retornoHistorico === retorno) retornoHistorico = null;
            retorno?.resolve();
        }
    });

    document.addEventListener(
        'pointerdown',
        function (evento) {
            var conversa = evento.target.closest('#conversas-lista a.conversa-item[href]');
            if (conversa && evento.button === 0 && evento.isPrimary) prepararConversa(conversa);
            var link = evento.target.closest('#menuPrincipal a[href]');
            if (link) preAquecerPagina(link.href);
        },
        { passive: true }
    );

    document.addEventListener('pointercancel', cancelarToqueConversa);
    document.addEventListener('contextmenu', cancelarToqueConversa);
    window.addEventListener('pagehide', cancelarToqueConversa);

    function aquecerAbas() {
        document.querySelectorAll('#menuPrincipal a[href]').forEach(function (link) {
            preAquecerPagina(link.href);
        });
    }

    if (window.requestIdleCallback)
        window.requestIdleCallback(aquecerAbas, { timeout: 1500 });
    else window.setTimeout(aquecerAbas, 600);

    history.replaceState({ margotPosition: posicaoHistorico }, '', window.location.href);
    atualizarMenu(window.location.href);

    window.MargotNavigation = {
        finishAnimation: function () {
            transicaoAtual?.skipTransition();
            animacaoAtual?.cancel();
        },
        navigate: trocarPagina,
        back: voltarPagina,
        backTo: voltarPara,
        isLoading: function () { return faseNavegacao === 'fetch' || faseNavegacao === 'prepare'; },
        prefetch: preAquecerPagina
    };
    window.MargotExperience?.prepareChat(carregarScript);
})(window, document);
