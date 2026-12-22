(function (window, document) {
    'use strict';

    var faixa = document.getElementById('perfil-fotos');
    if (!faixa) return;

    var ativo = true;
    var limpezas = [];

    faixa.querySelectorAll('img[data-perfil-foto-pendente]').forEach(function (imagem) {
        var versao = 0;
        var temporizador = null;

        function cancelarEspera() {
            if (temporizador !== null) {
                window.clearTimeout(temporizador);
                temporizador = null;
            }
        }

        function mostrar() {
            cancelarEspera();
            imagem.removeAttribute('data-perfil-foto-pendente');
        }

        function carregou() {
            cancelarEspera();

            var atual = ++versao;
            var origem = imagem.currentSrc || imagem.src;

            if (!imagem.complete || !imagem.naturalWidth) return;

            function concluir() {
                if (!ativo || atual !== versao) return;
                if ((imagem.currentSrc || imagem.src) !== origem) return;
                if (!imagem.complete || !imagem.naturalWidth) return;

                mostrar();
            }

            if (typeof imagem.decode !== 'function') {
                concluir();
                return;
            }

            // Só começa após o download: evita esconder uma foto já carregada
            // caso o WebView não termine a promessa de descodificação.
            temporizador = window.setTimeout(concluir, 1500);

            try {
                Promise.resolve(imagem.decode()).then(concluir, concluir);
            } catch (erro) {
                concluir();
            }
        }

        function falhou() {
            ++versao;
            cancelarEspera();

            // profile.js continua a escolher a fotografia alternativa.
            // A microtarefa deixa os restantes listeners terminar primeiro.
            Promise.resolve().then(function () {
                if (!ativo) return;
                if (!imagem.complete) return;

                if (imagem.naturalWidth) {
                    carregou();
                } else {
                    mostrar();
                }
            });
        }

        imagem.addEventListener('load', carregou);
        imagem.addEventListener('error', falhou);

        if (imagem.complete) {
            if (imagem.naturalWidth) {
                carregou();
            } else {
                mostrar();
            }
        }

        limpezas.push(function () {
            ++versao;
            cancelarEspera();

            imagem.removeEventListener('load', carregou);
            imagem.removeEventListener('error', falhou);
            imagem.removeAttribute('data-perfil-foto-pendente');
        });
    });

    /*
     * Fotos ainda a preparar: o placeholder fica até a versão final existir.
     * Tenta de 2,5 em 2,5 segundos durante 3 minutos e troca a imagem sem recarregar o perfil.
     */
    // Fotos que esta pessoa acabou de enviar deste telemóvel (guardadas por create-account-fotos.js).
    function previasDoEnvio() {
        try {
            var envio = JSON.parse(window.sessionStorage.getItem('margot-fotos-novas') || 'null');
            var membro = decodeURIComponent(window.location.pathname.replace(/\/+$/, '').split('/').pop());
            if (!envio || envio.ate < Date.now()) {
                window.sessionStorage.removeItem('margot-fotos-novas');
                return {};
            }
            return envio.membro === membro ? envio.fotos || {} : {};
        } catch (erro) {
            return {};
        }
    }

    var previas = previasDoEnvio();

    faixa.querySelectorAll('img[data-foto-a-preparar]').forEach(function (imagem) {
        var destino = imagem.getAttribute('data-foto-a-preparar');
        var moldura = imagem.closest('.perfil-slide');
        var previa = moldura ? previas[moldura.getAttribute('data-indice')] : '';
        if (typeof previa === 'string' && previa.indexOf('data:image/jpeg;base64,') === 0) {
            imagem.src = previa;
            moldura.classList.remove('perfil-slide--a-preparar');
            var aviso = moldura.querySelector('.perfil-foto-a-preparar');
            if (aviso) aviso.remove();
        }
        var tentativas = 0;
        var temporizador = null;

        function tentar() {
            temporizador = null;
            if (!ativo) return;
            tentativas++;

            var sonda = new Image();
            sonda.onload = function () {
                if (!ativo) return;
                imagem.src = destino;
                imagem.removeAttribute('data-foto-a-preparar');
                var slide = imagem.closest('.perfil-slide');
                if (slide) {
                    slide.classList.remove('perfil-slide--a-preparar');
                    var legenda = slide.querySelector('.perfil-foto-a-preparar');
                    if (legenda) legenda.remove();
                }
            };
            sonda.onerror = function () {
                if (ativo && tentativas < 72) {
                    temporizador = window.setTimeout(tentar, 2500);
                }
            };
            // O parâmetro evita reaproveitar uma resposta 404 guardada pelo WebView.
            sonda.src = destino + (destino.indexOf('?') === -1 ? '?' : '&') + 'preparada=' + tentativas;
        }

        temporizador = window.setTimeout(tentar, 1200);

        limpezas.push(function () {
            if (temporizador !== null) window.clearTimeout(temporizador);
        });
    });

    function sair() {
        ativo = false;

        limpezas.forEach(function (limpar) {
            limpar();
        });

        limpezas = [];
        document.removeEventListener('margot:page-leave', sair);
    }

    document.addEventListener('margot:page-leave', sair);
})(window, document);