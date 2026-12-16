(function (window) {
    'use strict';

    var app = null;
    var HOST_DEEP_LINK = 'go.margot-app.com';
    var URL_LOGIN = 'https://margot-app.com/login';

    function estaNaAplicacaoNativa() {
        return Boolean(
            window.Capacitor &&
            typeof window.Capacitor.isNativePlatform === 'function' &&
            window.Capacitor.isNativePlatform() &&
            typeof window.Capacitor.registerPlugin === 'function'
        );
    }

    function obterApp() {
        if (app) {
            return app;
        }

        app = window.Capacitor.registerPlugin('App');

        return app;
    }

    function obterDestino(urlRecebido) {
        if (!urlRecebido) {
            return null;
        }

        try {
            var url = new URL(urlRecebido);

            if (
                url.protocol !== 'https:' ||
                url.hostname !== HOST_DEEP_LINK
            ) {
                return null;
            }

            if (
                url.username ||
                url.password ||
                (url.port && url.port !== '443')
            ) {
                return null;
            }

            if (/^\/invite\/[a-f0-9]{16}\/?$/i.test(url.pathname)) {
                return 'https://margot-app.com'
                    + url.pathname.toLowerCase();
            }

            // Ligação dos emails para o cartão de convite da própria pessoa.
            if (/^\/login\/convidar\/?$/i.test(url.pathname)) {
                return 'https://margot-app.com/invite';
            }

            if (
                url.pathname === '/login' ||
                url.pathname.indexOf('/login/') === 0
            ) {
                return URL_LOGIN;
            }
        } catch (erro) {
            console.error('[Margot Deep Links]', erro);
        }

        return null;
    }

    // Ligação dos emails: go.margot-app.com/login/definicoes abre a Margot e verifica as permissões.
    function pedeDefinicoes(urlRecebido) {
        try {
            var url = new URL(urlRecebido);
            return url.protocol === 'https:' &&
                url.hostname === HOST_DEEP_LINK &&
                /^\/login\/definicoes\/?$/i.test(url.pathname);
        } catch (erro) {
            return false;
        }
    }

    // Em vez de abrir as Definições às cegas, a Margot mostra o que está ativo e o que falta
    // (localização «Sempre», exata e notificações) e resolve, dentro da app (welcome-onboarding.js).
    // O pedido fica guardado uns minutos: sobrevive à ida para a página inicial e ao início de sessão.
    var CHAVE_VERIFICAR = 'margot-verificar-permissoes';
    var PRAZO_VERIFICAR = 15 * 60000;
    var verificacao = null;

    function pedidoVerificar() {
        try {
            var pedido = Number(window.localStorage.getItem(CHAVE_VERIFICAR) || 0);
            if (pedido && Date.now() - pedido < PRAZO_VERIFICAR) {
                return true;
            }
            window.localStorage.removeItem(CHAVE_VERIFICAR);
        } catch (erro) {}

        return false;
    }

    function verificarQuandoPronto() {
        if (verificacao || !pedidoVerificar()) {
            return;
        }

        var inicio = Date.now();

        verificacao = window.setInterval(function () {
            var parar = !pedidoVerificar() || Date.now() - inicio > 60000;
            var welcome = window.MargotWelcome;

            if (!parar && (
                document.visibilityState !== 'visible' ||
                !window.membroId ||
                !document.getElementById('gridCanvas') ||
                !welcome ||
                welcome.busy ||
                (window.MargotPermissionUI && window.MargotPermissionUI.busy)
            )) {
                return;
            }

            window.clearInterval(verificacao);
            verificacao = null;

            if (parar) {
                return;
            }

            try {
                window.localStorage.removeItem(CHAVE_VERIFICAR);
            } catch (erro) {}

            Promise.resolve(welcome.run({ check: true })).catch(function (erro) {
                console.error('[Margot Deep Links]', erro);
            });
        }, 400);
    }

    function verificarPermissoes() {
        try {
            window.localStorage.setItem(CHAVE_VERIFICAR, String(Date.now()));
        } catch (erro) {}

        // A lista só existe na página inicial; noutra página da app, vai para lá.
        if (window.membroId && !document.getElementById('gridCanvas')) {
            window.location.assign('https://margot-app.com/index/');
            return;
        }

        verificarQuandoPronto();
    }

    function abrirDeepLink(urlRecebido) {
        if (pedeDefinicoes(urlRecebido)) {
            verificarPermissoes();
            return;
        }

        var destino = obterDestino(urlRecebido);

        if (!destino) {
            return;
        }

        try {
            var urlDestino = new URL(destino);

            if (
                window.location.hostname === urlDestino.hostname &&
                (
                    window.location.pathname === urlDestino.pathname ||
                    window.location.pathname === urlDestino.pathname + '/'
                ) &&
                window.location.search === urlDestino.search
            ) {
                return;
            }
        } catch (erro) {
            console.error('[Margot Deep Links]', erro);
        }

        window.location.assign(destino);
    }

    async function iniciar() {
        if (!estaNaAplicacaoNativa()) {
            return;
        }

        verificarQuandoPronto();
        document.addEventListener('margot:page-ready', verificarQuandoPronto);

        try {
            var appPlugin = obterApp();

            await appPlugin.addListener('appUrlOpen', function (evento) {
                if (evento && evento.url) {
                    abrirDeepLink(evento.url);
                }
            });

            var lancamento = await appPlugin.getLaunchUrl();

            if (lancamento && lancamento.url) {
                var jaTratado = false;
                try {
                    jaTratado = window.sessionStorage.getItem('margot-launch-url') === lancamento.url;
                    window.sessionStorage.setItem('margot-launch-url', lancamento.url);
                } catch (erro) {}

                if (!jaTratado || !pedeDefinicoes(lancamento.url)) {
                    abrirDeepLink(lancamento.url);
                }
            }
        } catch (erro) {
            console.error('[Margot Deep Links]', erro);
        }
    }

    iniciar();
})(window);