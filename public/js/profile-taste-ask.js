/*
 * Segurar um gosto no perfil para perguntar com base nele. Só é carregado nas contas de teste
 * (ProximityRollout::suggestionsEnabledFor). O gosto cresce, há uma háptica e abre uma caixa própria;
 * a mensagem segue com o gosto, e quem recebe vê de onde veio a pergunta.
 */
(function (window, document) {
    'use strict';

    var perfil = document.getElementById('perfil');
    var seccao = document.getElementById('adicional');
    var janela = document.getElementById('gosto-pergunta');
    var form = janela && janela.querySelector('form');
    if (!perfil || !seccao || !form) return;

    var SEGURAR = 380;
    // Mais do que isto e o dedo está a fazer scroll ou a voltar atrás.
    var TOLERANCIA = 10;
    var PRAZO_ENVIO = 30000;

    var membro = janela.dataset.membroId;
    var palco = janela.querySelector('.gosto-pergunta-palco');
    var lugar = janela.querySelector('[data-gosto-cartao]');
    var texto = form.querySelector('textarea');
    var enviar = form.querySelector('[type="submit"]');
    var erro = form.querySelector('.gosto-pergunta-erro');
    var ideias = form.querySelector('.gosto-pergunta-ideias');
    var calmo = window.matchMedia('(prefers-reduced-motion: reduce)');
    var eventos = new AbortController();
    var rascunhos = new Map();
    var perguntas = new Map();
    var toque = null;
    var aberto = null;
    var aEnviar = false;
    var alturaTeclado = 0;
    var alturaInicial = window.innerHeight;
    var ouvintesTeclado = [];
    var temporizadorFecho = null;

    function ouvir(alvo, tipo, funcao, opcoes) {
        alvo.addEventListener(tipo, funcao, Object.assign({ signal: eventos.signal }, opcoes));
    }

    function traduzir(valor) {
        return window.MargotI18n?.t(valor) ?? valor;
    }

    /* ---- Segurar ---- */

    function largarToque() {
        if (!toque) return;
        window.clearTimeout(toque.temporizador);
        toque.cartao.classList.remove('a-segurar');
        toque = null;
    }

    // Depois de a caixa abrir, o dedo que ainda está no ecrã não faz scroll nem volta atrás.
    function prenderDedo(evento) {
        if (evento.cancelable) evento.preventDefault();
        evento.stopImmediatePropagation();
    }

    function soltarDedo() {
        window.removeEventListener('touchmove', prenderDedo, true);
        window.removeEventListener('pointermove', prenderDedo, true);
        window.removeEventListener('touchend', soltarDedo, true);
        window.removeEventListener('touchcancel', soltarDedo, true);
        window.removeEventListener('pointerup', soltarDedo, true);
    }

    function segurou() {
        var cartao = toque.cartao;
        largarToque();
        window.addEventListener('touchmove', prenderDedo, { capture: true, passive: false });
        window.addEventListener('pointermove', prenderDedo, true);
        window.addEventListener('touchend', soltarDedo, true);
        window.addEventListener('touchcancel', soltarDedo, true);
        window.addEventListener('pointerup', soltarDedo, true);
        window.MargotHaptics?.feedback('heySent');
        abrir(cartao);
    }

    ouvir(seccao, 'pointerdown', function (evento) {
        var cartao = evento.target.closest('.perfil-gosto[data-gosto]');
        largarToque();
        if (!cartao || aberto || !evento.isPrimary || evento.button !== 0) return;
        toque = {
            cartao: cartao, x: evento.clientX, y: evento.clientY,
            temporizador: window.setTimeout(segurou, SEGURAR)
        };
        cartao.classList.add('a-segurar');
    });
    ouvir(window, 'pointermove', function (evento) {
        if (toque && Math.hypot(evento.clientX - toque.x, evento.clientY - toque.y) > TOLERANCIA) largarToque();
    }, { passive: true });
    ouvir(window, 'pointerup', largarToque);
    ouvir(window, 'pointercancel', largarToque);
    ouvir(perfil, 'scroll', largarToque, { passive: true });
    // No Android, segurar abre um menu do sistema.
    ouvir(seccao, 'contextmenu', function (evento) {
        if (evento.target.closest('.perfil-gosto[data-gosto]')) evento.preventDefault();
    });
    // Teclado e leitores de ecrã: cada gosto tem um botão que só aparece com foco.
    ouvir(seccao, 'click', function (evento) {
        var botao = evento.target.closest('.perfil-gosto-perguntar');
        if (botao && !aberto) abrir(botao.closest('.perfil-gosto'));
    });

    /* ---- Caixa ---- */

    function ajustarAltura() {
        if (!aberto) return;
        var vista = window.visualViewport;
        var altura = Math.min(
            vista ? vista.height : window.innerHeight,
            // O Android pode já ter encolhido a página: nunca subtrair o teclado duas vezes.
            alturaInicial - alturaTeclado
        );
        janela.style.setProperty('--gosto-altura', Math.round(altura) + 'px');
        janela.style.setProperty('--gosto-topo', Math.round(vista ? vista.offsetTop : 0) + 'px');
        janela.classList.toggle('com-teclado', altura < alturaInicial - 80);
        janela.classList.toggle('apertada', altura < 380);
    }

    function ajustarTexto() {
        texto.style.height = 'auto';
        texto.style.height = Math.min(texto.scrollHeight, 118) + 'px';
        enviar.disabled = aEnviar || !texto.value.trim();
        ideias.querySelectorAll('button').forEach(function (botao) {
            botao.setAttribute('aria-pressed', String(botao.dataset.texto === texto.value));
        });
    }

    function mostrarErro(mensagem) {
        erro.textContent = mensagem ? traduzir(mensagem) : '';
        erro.hidden = !mensagem;
    }

    /* O cartão sai do sítio onde estava e cresce até ao lugar dele por cima da caixa. */
    function animarCartao(origem, sentido) {
        var copia = lugar.firstElementChild;
        if (!copia || calmo.matches || typeof copia.animate !== 'function') return null;
        var de = origem.getBoundingClientRect();
        var para = lugar.getBoundingClientRect();
        if (!de.width || !para.width) return null;
        var longe = {
            transform: 'translate(' + (de.left - para.left) + 'px,' + (de.top - para.top) + 'px) scale(' +
                de.width / para.width + ',' + de.height / para.height + ')'
        };
        return copia.animate(sentido === 'abrir' ? [longe, { transform: 'none' }] : [{ transform: 'none' }, longe], {
            duration: sentido === 'abrir' ? 460 : 240,
            easing: sentido === 'abrir' ? 'cubic-bezier(.2,1.25,.32,1)' : 'cubic-bezier(.3,.7,.3,1)',
            fill: 'both'
        });
    }

    function abrir(cartao) {
        if (aberto || !cartao) return;
        window.clearTimeout(temporizadorFecho);
        aberto = { cartao: cartao, gosto: cartao.dataset.gosto, foco: document.activeElement };
        alturaInicial = window.innerHeight;
        alturaTeclado = 0;

        var copia = document.createElement('div');
        copia.className = cartao.className;
        copia.classList.remove('a-segurar');
        copia.append.apply(copia, Array.from(cartao.children).filter(function (filho) {
            return !filho.matches('.perfil-gosto-perguntar');
        }).map(function (filho) { return filho.cloneNode(true); }));
        lugar.replaceChildren(copia);

        texto.value = rascunhos.get(aberto.gosto) || '';
        // O tradutor da página não mexe em caixas de texto.
        texto.placeholder = traduzir('Escreve a tua pergunta…');
        mostrarErro('');
        mostrarIdeias([]);
        janela.hidden = false;
        document.documentElement.classList.add('perfil-modal-aberta', 'gosto-pergunta-aberta');
        document.body.classList.add('perfil-modal-aberta');
        ajustarAltura();
        ajustarTexto();
        animarCartao(cartao, 'abrir');
        cartao.classList.add('levantado');
        void janela.offsetWidth;
        janela.classList.add('aberta');
        janela.focus({ preventScroll: true });
        pedirIdeias(aberto.gosto);
    }

    function fechar() {
        if (!aberto || aEnviar) return;
        var anterior = aberto;
        guardarRascunho();
        aberto = null;
        texto.blur();
        janela.classList.remove('aberta', 'com-teclado', 'apertada');
        var animacao = animarCartao(anterior.cartao, 'fechar');
        temporizadorFecho = window.setTimeout(function () {
            anterior.cartao.classList.remove('levantado');
            janela.hidden = true;
            lugar.replaceChildren();
            document.documentElement.classList.remove('perfil-modal-aberta', 'gosto-pergunta-aberta');
            document.body.classList.remove('perfil-modal-aberta');
            if (anterior.foco?.isConnected) anterior.foco.focus?.({ preventScroll: true });
        }, animacao ? 240 : 0);
    }

    function guardarRascunho() {
        if (texto.value.trim()) rascunhos.set(aberto.gosto, texto.value);
        else rascunhos.delete(aberto.gosto);
    }

    /* ---- Ideias: as mesmas perguntas dos cartões, só sobre este gosto ---- */

    function mostrarIdeias(lista) {
        ideias.replaceChildren.apply(ideias, lista.map(function (ideia) {
            var botao = document.createElement('button');
            botao.type = 'button';
            botao.textContent = ideia.question;
            // A mensagem completa diz de que gosto fala, para fazer sentido também na notificação.
            botao.dataset.texto = ideia.text;
            botao.addEventListener('click', function () {
                if (aEnviar) return;
                window.MargotHaptics?.feedback('interaction');
                texto.value = texto.value === ideia.text ? '' : ideia.text;
                mostrarErro('');
                ajustarTexto();
            });
            return botao;
        }));
        ideias.hidden = !lista.length;
        ajustarTexto();
    }

    async function pedirIdeias(gosto) {
        if (!perguntas.has(gosto)) {
            try {
                var lingua = window.MargotI18n?.language === 'en' ? 'en' : 'pt';
                var resposta = await window.fetch(janela.dataset.sugestoesUrl + '?lang=' + lingua + '&gosto=' + encodeURIComponent(gosto), {
                    credentials: 'same-origin', cache: 'no-store', signal: eventos.signal,
                    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
                });
                var dados = resposta.ok ? await resposta.json() : null;
                if (!dados || !dados.success || !Array.isArray(dados.questions)) return;
                perguntas.set(gosto, dados.questions.filter(function (ideia) {
                    return ideia && typeof ideia.question === 'string' && typeof ideia.text === 'string' && ideia.text.trim();
                }).slice(0, 3));
            } catch (falha) {
                return; // Sem ideias, a caixa continua a servir para escrever.
            }
        }
        if (aberto && aberto.gosto === gosto) mostrarIdeias(perguntas.get(gosto));
    }

    /* ---- Envio ---- */

    async function submeter(evento) {
        evento.preventDefault();
        evento.stopPropagation();
        var mensagem = texto.value.trim();
        if (!aberto || aEnviar || !mensagem) return;

        var gosto = aberto.gosto;
        var dados = new FormData();
        dados.set('action', 'send');
        dados.set('mensagem', mensagem);
        dados.set('gosto', gosto);
        dados.set('gosto_origem', 'gosto');
        dados.set('profile_access_token', window.AppWebSocket?.profileAccessToken?.(membro) || '');

        ocupar(true);
        mostrarErro('');
        var controlador = new AbortController();
        var prazo = window.setTimeout(function () { controlador.abort(); }, PRAZO_ENVIO);
        var recusa = '';
        try {
            var resposta = await window.fetch(janela.dataset.mensagensUrl, {
                method: 'POST', body: dados, credentials: 'same-origin', signal: controlador.signal,
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
            });
            var resultado = await resposta.json();
            if (!resposta.ok || !resultado.success) {
                recusa = resultado.message || 'Não foi possível enviar a mensagem.';
                throw new Error(recusa);
            }
            if (window.AppWebSocket?.isConnected?.()) {
                // O servidor já guardou a mensagem; uma falha do socket não a desfaz.
                try { window.AppWebSocket.send({ type: 'chat_publish', message_id: resultado.message.id }); } catch (falha) {}
            }
            rascunhos.delete(gosto);
            if (eventos.signal.aborted) return;
            ocupar(false);
            texto.value = '';
            window.MargotHaptics?.feedback('heySent');
            fechar();
            window.mostrarMensagemTemporaria?.('Mensagem enviada.', 'sucesso');
        } catch (falha) {
            if (eventos.signal.aborted) return;
            ocupar(false);
            mostrarErro(recusa || 'Envio não confirmado. Verifica a conversa antes de voltares a enviar.');
        } finally {
            window.clearTimeout(prazo);
        }
    }

    function ocupar(valor) {
        aEnviar = valor;
        texto.readOnly = valor;
        form.setAttribute('aria-busy', String(valor));
        enviar.setAttribute('aria-label', traduzir(valor ? 'A enviar pergunta' : 'Enviar pergunta'));
        ajustarTexto();
    }

    ouvir(form, 'submit', submeter);
    ouvir(texto, 'input', function () {
        mostrarErro('');
        ajustarTexto();
    });
    ouvir(janela, 'click', function (evento) {
        if (evento.target.matches('[data-gosto-fechar]')) fechar();
    });
    // Tocar em enviar não fecha o teclado a meio do toque.
    ouvir(enviar, 'pointerdown', function (evento) { evento.preventDefault(); });
    ouvir(document, 'keydown', function (evento) {
        if (!aberto) return;
        if (evento.key === 'Escape') {
            evento.preventDefault();
            fechar();
        } else if (evento.key === 'Enter' && evento.target === texto && (evento.metaKey || evento.ctrlKey)) {
            evento.preventDefault();
            form.requestSubmit();
        } else if (evento.key === 'Tab') {
            var alvos = Array.from(janela.querySelectorAll('button, textarea')).filter(function (alvo) {
                return !alvo.disabled && alvo.offsetParent !== null;
            });
            // Sempre à mão: no Safari, o Tab salta os botões e saía da caixa.
            var atual = alvos.indexOf(document.activeElement);
            var seguinte = evento.shiftKey ? (atual <= 0 ? alvos.length - 1 : atual - 1) : (atual + 1) % alvos.length;
            evento.preventDefault();
            alvos[seguinte]?.focus();
        }
    });

    /* ---- Teclado do telemóvel ---- */

    ouvir(window, 'resize', ajustarAltura, { passive: true });
    if (window.visualViewport) {
        ouvir(window.visualViewport, 'resize', ajustarAltura);
        ouvir(window.visualViewport, 'scroll', ajustarAltura);
    }

    (function ligarTecladoNativo() {
        var capacitor = window.Capacitor;
        var teclado = capacitor?.isNativePlatform?.() && capacitor.Plugins?.Keyboard;
        if (!teclado || typeof teclado.addListener !== 'function') return;
        [['keyboardWillShow', true], ['keyboardDidShow', true], ['keyboardWillHide', false], ['keyboardDidHide', false]]
            .forEach(function (par) {
                Promise.resolve(teclado.addListener(par[0], function (info) {
                    alturaTeclado = par[1] ? Math.max(0, Number(info && info.keyboardHeight) || 0) : 0;
                    ajustarAltura();
                })).then(function (ouvinte) {
                    if (eventos.signal.aborted) ouvinte?.remove?.();
                    else ouvintesTeclado.push(ouvinte);
                }).catch(function () {});
            });
    })();

    /* ---- Vindo do mini menu ("Ver todos os gostos de…"): abre já nos gostos ---- */

    function irParaGostos() {
        var destino = perfil.scrollTop + seccao.getBoundingClientRect().top - Math.max(60, window.innerHeight * 0.1);
        perfil.scrollTo({ top: Math.max(0, destino), behavior: 'auto' });
        seccao.classList.add('gostos-em-destaque');
    }

    if (new URLSearchParams(window.location.search).get('gostos') === '1') {
        window.requestAnimationFrame(irParaGostos);
        // A navegação da app repõe o scroll a zero depois de correr os scripts.
        ouvir(document, 'margot:page-ready', irParaGostos, { once: true });
    }

    ouvir(document, 'margot:page-leave', function () {
        largarToque();
        soltarDedo();
        window.clearTimeout(temporizadorFecho);
        ouvintesTeclado.forEach(function (ouvinte) { ouvinte?.remove?.(); });
        document.documentElement.classList.remove('perfil-modal-aberta', 'gosto-pergunta-aberta');
        document.body.classList.remove('perfil-modal-aberta');
        eventos.abort();
    });
})(window, document);
