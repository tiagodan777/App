/*
 * Mensagens sugeridas no mini menu. Só é carregado nas contas de teste
 * (ProximityRollout::suggestionsEnabledFor); sem este ficheiro o mini menu é o de sempre.
 *
 * O mini menu ganha uma segunda posição. Na normal vê-se só a ponta dos cartões; arrastando para
 * cima, com algum peso, o painel sobe e os cartões endireitam-se. index-tap-foto.js continua dono do
 * gesto e pergunta aqui onde deve ficar.
 */
(function (window, document) {
    'use strict';

    window.MargotMiniSugestoes?.destruir();

    var menu = document.querySelector('.mini-menu');
    var seccao = document.getElementById('mini-sugestoes');
    var trilho = seccao && seccao.querySelector('[data-sugestoes-trilho]');
    var botaoAbrir = document.querySelector('[data-sugestoes-abrir]');
    var linkGostos = seccao && seccao.querySelector('[data-sugestoes-gostos]');
    var form = menu && menu.querySelector('.mini-menu-mensagem');
    var input = form && form.querySelector('[name="mensagem"]');
    if (!menu || !seccao || !trilho || !botaoAbrir || !linkGostos || !form || !input) return;

    // Altura a mais por baixo do painel, para poder subir sem mostrar o fim. Igual ao CSS.
    var EXTRA = 320;
    // Quanto se vê dos cartões na posição normal, acima da área segura.
    var PONTA = 40;
    var FOLGA = 18;
    // Dedo a percorrer para mudar de posição, e o mínimo para um gesto rápido contar.
    var LIMIAR = 64;
    var MINIMO_RAPIDO = 32;
    var VELOCIDADE = 0.6;
    // Antes do limiar o painel só anda uma parte do que o dedo anda: é isso que lhe dá peso.
    var PESO = 0.42;
    var VALIDADE = 5 * 60 * 1000;

    var eventos = new AbortController();
    var calmo = window.matchMedia('(prefers-reduced-motion: reduce)');
    var cache = new Map();
    var pedido = null;
    var destinatario = '';
    var cartoes = [];
    var medidas = { subida: 0, ponta: 0, aberta: 0 };
    var progresso = 0;
    var arrastando = false;
    var cartaoAtivo = 0;
    var escolhido = null;
    var textoAnterior = '';
    var gostoAnterior = null;
    // O gosto que acompanha o rascunho de cada pessoa; sobrevive à troca de página, como o próprio rascunho.
    var gostos = (window.MargotMiniGostos ||= new Map());
    var campoGosto = campoEscondido('gosto');
    var campoOrigem = campoEscondido('gosto_origem');
    var ficha = criarFicha();
    var frameScroll = null;

    menu.classList.add('mini-menu-sugestoes');
    menu.style.setProperty('--mini-sugestoes-extra', EXTRA + 'px');

    function ouvir(elemento, tipo, acao, opcoes) {
        elemento.addEventListener(tipo, acao, Object.assign({ signal: eventos.signal }, opcoes));
    }

    function comAnexo() {
        return form.matches('.mini-compose-has-media, .mini-compose-preparing, .mini-compose-recording');
    }

    function campoEscondido(nome) {
        var campo = document.createElement('input');
        campo.type = 'hidden';
        campo.name = nome;
        form.append(campo);
        return campo;
    }

    /* Por cima do campo: o que a outra pessoa vai ver com a mensagem, e como tirar. */
    function criarFicha() {
        var elemento = document.createElement('div');
        var legenda = document.createElement('span');
        var nome = document.createElement('strong');
        var tirar = document.createElement('button');
        elemento.className = 'mini-gosto-ficha';
        elemento.hidden = true;
        legenda.textContent = 'Com base em';
        nome.setAttribute('data-i18n-skip', '');
        tirar.type = 'button';
        tirar.textContent = '×';
        tirar.addEventListener('click', function () { definirGosto(null); });
        elemento.append(legenda, nome, tirar);
        form.append(elemento);
        return elemento;
    }

    /* gosto: { name, source } ou null. Segue com a mensagem enquanto houver texto no campo. */
    function definirGosto(gosto) {
        if (gosto) gostos.set(destinatario, gosto);
        else gostos.delete(destinatario);
        campoGosto.value = gosto ? gosto.name : '';
        campoOrigem.value = gosto ? gosto.source : '';
        ficha.hidden = !gosto;
        ficha.querySelector('strong').textContent = gosto ? gosto.name : '';
        if (gosto) ficha.querySelector('button').setAttribute('aria-label', traduzir('Tirar o gosto ' + gosto.name));
    }

    function gostoDe(sugestao) {
        return sugestao.about
            ? { name: sugestao.about, source: sugestao.kind === 'descricao' ? 'descricao' : 'gosto' }
            : null;
    }

    function traduzir(texto) {
        return window.MargotI18n?.t(texto) ?? texto;
    }

    function disponivel() {
        return cartoes.length > 0 && !comAnexo() && !document.body.classList.contains('margot-demo');
    }

    function tecladoAberto() {
        return document.body.classList.contains('margot-mini-menu-teclado') || document.activeElement === input;
    }

    function limitar(valor, minimo, maximo) {
        return Math.min(maximo, Math.max(minimo, valor));
    }

    function medir() {
        // Com o teclado aberto o ecrã encolhe: valem as últimas medidas.
        if (arrastando || tecladoAberto()) return;
        var altura = menu.offsetHeight;
        var visivel = (altura - EXTRA) * 0.85;
        var segura = parseFloat(window.getComputedStyle(seccao).paddingBottom) || 0;
        var aberta = form.offsetTop + form.offsetHeight + FOLGA;
        var conteudo = linkGostos.hidden
            ? trilho.offsetHeight + Math.max(FOLGA, segura)
            : linkGostos.offsetTop + linkGostos.offsetHeight + Math.max(6, segura);
        var precisa = aberta + conteudo - visivel;
        var espacoAcima = window.innerHeight - visivel - 24;
        medidas = {
            aberta: aberta,
            ponta: Math.max(aberta, visivel - PONTA - segura * 0.35),
            subida: Math.round(limitar(precisa, 48, Math.min(espacoAcima, EXTRA)))
        };
        seccao.style.top = aberta + 'px';
    }

    function posicao(acoesAbertas, expandido) {
        if (acoesAbertas) return EXTRA + 'px';
        medir();
        return 'calc((100% - ' + EXTRA + 'px) * 0.15 + ' + (EXTRA - (expandido ? distancia() : 0)) + 'px)';
    }

    function distancia() {
        return disponivel() ? medidas.subida : 0;
    }

    function transicao() {
        return calmo.matches ? '0.2s ease-out' : '0.46s cubic-bezier(.2,1.16,.32,1)';
    }

    /* 0 = só a ponta; 1 = cartões à vista. */
    function mover(valor, assente) {
        progresso = valor;
        var falta = 1 - limitar(valor, 0, 1);
        seccao.style.transition = assente ? 'transform ' + transicao() : 'none';
        // Cada cartão inclina-se sozinho: inclinar o trilho cortava o cartão da lateral.
        trilho.style.setProperty('--assentar', assente ? transicao() : '0s');
        trilho.style.setProperty('--falta', falta.toFixed(4));
        seccao.style.transform = 'translate3d(0,' + falta * (medidas.ponta - medidas.aberta) + 'px,0)';
        if (arrastando) return;
        var aberta = valor === 1 && disponivel();
        // Fechados, os cartões não recebem toques: o dedo arrasta o painel.
        seccao.inert = !aberta;
        seccao.classList.toggle('aberta', aberta);
        botaoAbrir.setAttribute('aria-expanded', String(aberta));
    }

    function peso(percurso, total) {
        var leve = Math.min(percurso, LIMIAR) * PESO;
        // Passado o limiar, recupera o atraso e acompanha o dedo.
        return Math.min(total, leve + Math.max(0, percurso - LIMIAR) * 1.25);
    }

    function arrastar(dedo, vinhaAberta) {
        var total = distancia();
        var paraCima = Math.max(0, -dedo);
        var paraBaixo = Math.max(0, dedo);
        var desvio;
        arrastando = true;

        if (vinhaAberta) {
            var descida = peso(paraBaixo, total);
            // Depois da posição normal segue o dedo, para fechar o painel de uma vez.
            desvio = descida + Math.max(0, paraBaixo - total - LIMIAR) - paraCima * 0.12;
            mover(1 - descida / total, false);
            return { menu: desvio, passou: paraBaixo >= LIMIAR };
        }

        var subida = peso(paraCima, total);
        desvio = paraBaixo - subida - Math.max(0, paraCima - total - LIMIAR) * 0.12;
        mover(subida / total, false);
        return { menu: desvio, passou: paraCima >= LIMIAR };
    }

    function largar(dedo, velocidade, vinhaAberta) {
        arrastando = false;
        if (vinhaAberta) {
            if (dedo > distancia() + 100) return 'fechar';
            return dedo >= LIMIAR || (dedo >= MINIMO_RAPIDO && velocidade > VELOCIDADE) ? 'normal' : 'expandido';
        }
        // Para baixo, as mesmas regras de sempre.
        if (dedo > 90 || velocidade > 0.5) return 'fechar';
        return -dedo >= LIMIAR || (-dedo >= MINIMO_RAPIDO && velocidade < -VELOCIDADE) ? 'expandido' : 'normal';
    }

    function recolocar(expandir) {
        // Quem manda na posição com o teclado aberto é o index-mini-menu.js.
        if (arrastando || tecladoAberto() || menu.getAttribute('aria-hidden') !== 'false') return;
        if (window.definirMiniMenuExpandido) window.definirMiniMenuExpandido(expandir);
    }

    function etiqueta(sugestao) {
        var linha = document.createElement('span');
        linha.className = 'mini-sugestao-etiqueta';
        function parte(texto, gosto) {
            var span = document.createElement('span');
            span.textContent = texto;
            // O nome do gosto é da pessoa: nunca é traduzido.
            if (gosto) {
                span.className = 'mini-sugestao-gosto';
                span.setAttribute('data-i18n-skip', '');
            }
            linha.append(span);
        }
        if (sugestao.about) parte(sugestao.about, true);
        if (sugestao.kind === 'comum') parte('Em comum');
        else if (sugestao.kind === 'descricao') parte('Da descrição');
        else if (sugestao.kind !== 'gosto') parte('Para começar');
        return linha;
    }

    /* "Também gosto de padel! | Alinhavas num jogo?": só a pergunta leva cor. O texto junto fica igual. */
    function separarPergunta(elemento, texto) {
        var partes = texto.match(/^([^?]*[.!]\s+)([^]*\?[^]*)$/) || [texto, '', texto];
        var pergunta = document.createElement('span');
        pergunta.className = 'mini-sugestao-pergunta';
        pergunta.textContent = partes[2];
        elemento.append(partes[1], pergunta);
    }

    function criarCartao(sugestao, indice) {
        var item = document.createElement('li');
        var botao = document.createElement('button');
        var texto = document.createElement('span');
        botao.type = 'button';
        botao.className = 'mini-sugestao';
        botao.dataset.tom = sugestao.kind === 'comum' ? 'comum' : String(indice % 3);
        botao.setAttribute('aria-pressed', 'false');
        texto.className = 'mini-sugestao-texto';
        texto.setAttribute('data-i18n-skip', '');
        botao.dataset.tamanho = sugestao.text.length <= 58 ? 'g' : sugestao.text.length <= 88 ? 'm' : 'p';
        separarPergunta(texto, sugestao.text);
        botao.append(etiqueta(sugestao), texto);
        botao.addEventListener('click', function () { escolher(botao, sugestao); });
        item.append(botao);
        return item;
    }

    function marcar(botao) {
        escolhido = botao;
        trilho.querySelectorAll('.mini-sugestao').forEach(function (outro) {
            outro.setAttribute('aria-pressed', String(outro === botao));
        });
    }

    function preencher(texto) {
        input.value = texto;
        // mini-compose.js guarda o rascunho e troca o microfone pelo botão de enviar.
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    /* Preenche o campo, sem enviar. Tocar outra vez no mesmo cartão devolve o que lá estava. */
    function escolher(botao, sugestao) {
        if (input.readOnly) return;
        window.MargotHaptics?.feedback('interaction');
        if (escolhido === botao) {
            marcar(null);
            preencher(textoAnterior);
            definirGosto(textoAnterior.trim() ? gostoAnterior : null);
            return;
        }
        if (!escolhido) {
            textoAnterior = input.value;
            gostoAnterior = gostos.get(destinatario) || null;
        }
        preencher(sugestao.text);
        marcar(botao);
        definirGosto(gostoDe(sugestao));
        botao.closest('li').scrollIntoView({
            behavior: calmo.matches ? 'auto' : 'smooth', block: 'nearest', inline: 'center'
        });
    }

    function inclinar() {
        frameScroll = null;
        trilho.style.setProperty('--assentar', '0s');
        var itens = Array.from(trilho.children);
        if (!itens.length) return;
        var centro = trilho.scrollLeft + trilho.clientWidth / 2;
        var maximo = trilho.scrollWidth - trilho.clientWidth;
        var perto = 0;
        var menor = Infinity;
        itens.forEach(function (item, indice) {
            var afastamento = (item.offsetLeft + item.offsetWidth / 2 - centro) / item.offsetWidth;
            item.style.setProperty('--desvio', limitar(afastamento, -1, 1).toFixed(3));
            if (Math.abs(afastamento) < menor) {
                menor = Math.abs(afastamento);
                perto = indice;
            }
        });
        if (trilho.scrollLeft <= 2) perto = 0;
        else if (trilho.scrollLeft >= maximo - 2) perto = itens.length - 1;
        if (perto !== cartaoAtivo) {
            cartaoAtivo = perto;
            if (progresso === 1) window.MargotHaptics?.feedback('interaction');
        }
    }

    function limpar() {
        cartoes = [];
        escolhido = null;
        textoAnterior = '';
        gostoAnterior = null;
        cartaoAtivo = 0;
        linkGostos.hidden = true;
        seccao.hidden = true;
        seccao.inert = true;
        seccao.classList.remove('aberta', 'entrar');
        botaoAbrir.hidden = true;
        trilho.replaceChildren();
    }

    function prepararLink(total) {
        var nome = (menu.querySelector('header h1')?.textContent || '').trim().split(/\s+/)[0];
        var perfil = menu.querySelector('header a[href]');
        if (!total || !nome || !perfil) return;
        // ?gostos=1: o perfil abre já nos gostos (js/profile-taste-ask.js).
        linkGostos.href = perfil.href.split(/[?#]/)[0] + '?gostos=1';
        linkGostos.querySelector('span').textContent = traduzir('Ver todos os gostos de ' + nome);
        linkGostos.hidden = false;
    }

    function mostrarCartoes(sugestoes, total) {
        limpar();
        if (!sugestoes.length) return;
        cartoes = sugestoes;
        prepararLink(total);
        trilho.replaceChildren.apply(trilho, sugestoes.map(criarCartao));
        // Um rascunho igual a uma sugestão continua marcado.
        var igual = sugestoes.findIndex(function (sugestao) { return sugestao.text === input.value; });
        if (igual >= 0) marcar(trilho.children[igual].firstElementChild);
        seccao.hidden = false;
        botaoAbrir.hidden = false;
        trilho.scrollLeft = 0;
        arrastando = false;
        medir();
        mover(0, false);
        inclinar();
        seccao.classList.add('entrar');
    }

    function validas(lista) {
        return (Array.isArray(lista) ? lista : []).filter(function (sugestao) {
            return sugestao && typeof sugestao.text === 'string' && sugestao.text.trim() !== '';
        }).slice(0, 6);
    }

    /* Chamado quando o mini menu é preparado para uma pessoa (ao tocar na fotografia). */
    async function mostrar(id, proprio) {
        id = String(id || '');
        if (id === destinatario && (cartoes.length || pedido)) {
            trilho.scrollLeft = 0;
            return;
        }
        pedido?.abort();
        pedido = null;
        destinatario = id;
        limpar();
        definirGosto(input.value.trim() && !proprio ? gostos.get(id) || null : null);
        if (!id || proprio) return;

        var guardado = cache.get(id);
        if (guardado && Date.now() - guardado.em < VALIDADE) {
            mostrarCartoes(guardado.sugestoes, guardado.total);
            return;
        }

        var controlador = pedido = new AbortController();
        try {
            var lingua = window.MargotI18n?.language === 'en' ? 'en' : 'pt';
            var resposta = await fetch('/message-suggestions/' + encodeURIComponent(id) + '?lang=' + lingua, {
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                signal: controlador.signal
            });
            var dados = resposta.ok ? await resposta.json() : null;
            if (controlador.signal.aborted || pedido !== controlador) return;
            var sugestoes = dados && dados.success ? validas(dados.suggestions) : [];
            var total = Number(dados && dados.tastes) || 0;
            if (sugestoes.length) cache.set(id, { em: Date.now(), sugestoes: sugestoes, total: total });
            mostrarCartoes(sugestoes, total);
        } catch (erro) {
            // Sem rede ou sem resposta: o mini menu fica como sempre foi, sem cartões.
        } finally {
            if (pedido === controlador) pedido = null;
        }
    }

    ouvir(trilho, 'scroll', function () {
        if (frameScroll === null) frameScroll = window.requestAnimationFrame(inclinar);
    }, { passive: true });
    ouvir(seccao, 'animationend', function (evento) {
        if (evento.target === seccao) seccao.classList.remove('entrar');
    });
    ouvir(botaoAbrir, 'click', function () { recolocar(progresso !== 1); });
    ouvir(linkGostos, 'click', function (evento) {
        if (evento.defaultPrevented || evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
        if (typeof window.MargotNavigation?.navigate !== 'function') return;
        evento.preventDefault();
        evento.stopPropagation();
        window.MargotNavigation.navigate(linkGostos.href, { historico: 'push', direcao: 1 });
    });
    ouvir(input, 'input', function () {
        // Sem texto já não há mensagem a que juntar o gosto.
        if (!input.value.trim() && !ficha.hidden) definirGosto(null);
        if (escolhido && input.value !== escolhido.querySelector('.mini-sugestao-texto').textContent) marcar(null);
    });
    ouvir(document, 'submit', function (evento) {
        if (evento.target !== form) return;
        // O envio limpa o campo logo a seguir; se não limpar, não foi enviado nada.
        window.setTimeout(function () {
            if (eventos.signal.aborted || input.value !== '') return;
            marcar(null);
            textoAnterior = '';
            definirGosto(null);
            recolocar(false);
        }, 0);
    }, { capture: true });
    ouvir(window, 'resize', function () { recolocar(progresso === 1); }, { passive: true });

    // O formulário cresce com anexos, gravações e avisos de envio.
    var anexoAntes = comAnexo();
    var observadorTamanho = 'ResizeObserver' in window
        ? new ResizeObserver(function () { recolocar(progresso === 1); })
        : null;
    observadorTamanho?.observe(form);
    observadorTamanho?.observe(menu.querySelector('header'));
    var observadorAnexo = new MutationObserver(function () {
        var anexo = comAnexo();
        if (anexo === anexoAntes) return;
        anexoAntes = anexo;
        // Um anexo enviado limpa o campo sem avisar.
        if (!input.value.trim()) definirGosto(null);
        seccao.classList.toggle('com-anexo', anexo);
        recolocar(false);
    });
    observadorAnexo.observe(form, { attributes: true, attributeFilter: ['class'] });

    function destruir() {
        eventos.abort();
        pedido?.abort();
        observadorTamanho?.disconnect();
        observadorAnexo.disconnect();
        if (frameScroll !== null) window.cancelAnimationFrame(frameScroll);
        if (window.MargotMiniSugestoes === api) delete window.MargotMiniSugestoes;
    }

    var api = window.MargotMiniSugestoes = {
        mostrar: mostrar,
        posicao: posicao,
        distancia: distancia,
        transicao: transicao,
        mover: mover,
        arrastar: arrastar,
        largar: largar,
        gosto: function () { return gostos.get(destinatario) || null; },
        definirGosto: definirGosto,
        destruir: destruir
    };

    ouvir(document, 'margot:page-leave', destruir);
})(window, document);
