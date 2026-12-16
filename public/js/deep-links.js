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

    // Ligação dos emails: go.margot-app.com/login/definicoes abre as definições da Margot no telemóvel.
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

    // O iOS e o Android recusam abrir as definições enquanto a app ainda não está ativa no ecrã
    // (acabou de ser aberta pela ligação). Espera até estar ativa e visível, e só então abre.
    var definicoesPendentes = false;

    function abrirDefinicoes() {
        if (definicoesPendentes) {
            return;
        }

        definicoesPendentes = true;
        var appPlugin = obterApp();
        var tentativas = 0;

        function tentar() {
            Promise.resolve(appPlugin.getState ? appPlugin.getState() : { isActive: true })
                .catch(function () { return { isActive: true }; })
                .then(function (estado) {
                    if ((!estado || !estado.isActive || document.visibilityState !== 'visible') && tentativas++ < 40) {
                        window.setTimeout(tentar, 250);
                        return;
                    }

                    window.setTimeout(function () {
                        definicoesPendentes = false;
                        try {
                            // A app verifica tudo de uma vez (localização "Sempre", exata e notificações)
                            // com o fluxo do onboarding. Sem esse fluxo (página sem sessão), abre as definições.
                            if (window.MargotLocationOnboarding && typeof window.MargotLocationOnboarding.open === 'function') {
                                Promise.resolve(window.MargotLocationOnboarding.open({ source: 'email' }))
                                    .catch(function (erro) { console.error('[Margot Deep Links]', erro); });
                                return;
                            }
                            Promise.resolve(window.Capacitor.registerPlugin('BackgroundLocation').openSettings())
                                .catch(function (erro) { console.error('[Margot Deep Links]', erro); });
                        } catch (erro) {
                            console.error('[Margot Deep Links]', erro);
                        }
                    }, 700);
                });
        }

        tentar();
    }

    function abrirDeepLink(urlRecebido) {
        if (pedeDefinicoes(urlRecebido)) {
            abrirDefinicoes();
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