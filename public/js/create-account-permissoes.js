(function (window, document, $) {
    'use strict';

    var API = window.MargotPreferencias;
    var aPedir = { localizacao: false, notificacoes: false };

    if (!API) {
        console.error('preferencias.js tem de ser carregado antes de create-account-permissoes.js.');
        return;
    }

    function aplicacaoNativa() {
        return Boolean(
            window.Capacitor &&
            typeof window.Capacitor.isNativePlatform === 'function' &&
            window.Capacitor.isNativePlatform()
        );
    }

    var geolocalizacaoPlugin = null;

    function geolocalizacaoNativa() {
        if (!aplicacaoNativa() || !window.Capacitor) {
            return null;
        }

        if (geolocalizacaoPlugin) {
            return geolocalizacaoPlugin;
        }

        var plugins = window.Capacitor.Plugins || {};

        if (plugins.Geolocation) {
            geolocalizacaoPlugin = plugins.Geolocation;
            return geolocalizacaoPlugin;
        }

        if (typeof window.Capacitor.registerPlugin === 'function') {
            geolocalizacaoPlugin = window.Capacitor.registerPlugin('Geolocation');
            return geolocalizacaoPlugin;
        }

        return null;
    }

    function notificacoesNativas() {
        var push = window.MargotPushNotifications;
        return aplicacaoNativa() && push && push.isAvailable() ? push : null;
    }

    function estadoConcedido(estado) {
        return estado === 'granted' || estado === 'limited';
    }

    function cartao(tipo) {
        return $('.permissao-cartao[data-permissao="' + tipo + '"]');
    }

    function definirErro(mensagem) {
        $('#permissoes-erro').text(mensagem || '');
    }

    async function estadoLocalizacao() {
        var geolocalizacao = geolocalizacaoNativa();

        if (aplicacaoNativa() && geolocalizacao) {
            try {
                var permissoes = await geolocalizacao.checkPermissions();
                return permissoes.location || permissoes.coarseLocation || 'prompt';
            } catch (erro) {
                return 'unknown';
            }
        }

        if (!window.isSecureContext || !navigator.geolocation) return 'unsupported';
        if (!navigator.permissions || !navigator.permissions.query) return 'unknown';

        try {
            return (await navigator.permissions.query({ name: 'geolocation' })).state;
        } catch (erro) {
            return 'unknown';
        }
    }

    async function estadoNotificacoes() {
        var push = notificacoesNativas();

        if (push) {
            return push.permissionState();
        }

        if (!window.isSecureContext || !('Notification' in window)) return 'unsupported';

        return Notification.permission;
    }

    function textoEstado(tipo, preferencia, estado) {
        var destino = aplicacaoNativa() ? 'da app' : 'do navegador';

        if (preferencia === false) {
            if (estadoConcedido(estado)) return 'Desativada na Margot. O sistema ainda tem autorização.';
            if (estado === 'denied') return 'Desativada e bloqueada nas definições ' + destino + '.';
            return 'Desativada na Margot.';
        }

        if (estado === 'denied') return 'Bloqueada nas definições ' + destino + '.';
        if (estado === 'unsupported') return 'Não está disponível neste dispositivo.';
        if (aPedir[tipo]) return 'À espera da tua resposta…';

        if (preferencia === true) {
            return tipo === 'localizacao'
                ? 'Ativa: a Margot pode usar a tua localização.'
                : 'Ativas: a Margot pode enviar-te notificações.';
        }

        return 'Ainda não escolheste.';
    }

    async function renderizarTipo(tipo) {
        var $cartao = cartao(tipo);

        if (!$cartao.length) return;

        var preferencia = API.obter(tipo);
        var estado = tipo === 'localizacao' ? await estadoLocalizacao() : await estadoNotificacoes();

        var sistemaPermite =
            tipo === 'localizacao'
                ? geolocalizacaoNativa()
                    ? estadoConcedido(estado)
                    : estado !== 'denied' && estado !== 'unsupported'
                : estadoConcedido(estado);

        var ativa = preferencia === true && sistemaPermite;

        $cartao.attr('data-ativa', ativa ? 'true' : 'false');
        $cartao.find('.permissao-estado').text(textoEstado(tipo, preferencia, estado));

        $cartao
            .find('.permissao-ativar')
            .prop('hidden', ativa)
            .prop('disabled', aPedir[tipo] || estado === 'unsupported');

        $cartao.find('.permissao-desativar').prop('hidden', !ativa).prop('disabled', aPedir[tipo]);
    }

    async function renderizar() {
        await Promise.all([renderizarTipo('localizacao'), renderizarTipo('notificacoes')]);
        $('#permissoes-proximo').removeClass('desativado').attr('aria-disabled', 'false');
    }

    async function sincronizarComSistema() {
        var localizacao = await estadoLocalizacao();
        var notificacoes = await estadoNotificacoes();

        if (localizacao === 'unsupported' || localizacao === 'denied') {
            API.definir('localizacao', false);
        } else if (!API.foiEscolhida('localizacao') && estadoConcedido(localizacao)) {
            API.definir('localizacao', true);
        }

        if (notificacoes === 'unsupported' || notificacoes === 'denied') {
            API.definir('notificacoes', false);
        } else if (notificacoes === 'granted' && (!API.foiEscolhida('notificacoes')
            || (API.obter('notificacoes') === false && !API.desligadaPelaPessoa?.('notificacoes')))) {
            API.definir('notificacoes', true);
        }

        await renderizar();
    }

    async function ativarLocalizacaoNativa(geolocalizacao) {
        try {
            var permissoes = await geolocalizacao.checkPermissions();
            var estado = permissoes.location || permissoes.coarseLocation || 'prompt';

            if (!estadoConcedido(estado)) {
                permissoes = await window.MargotPermissionUI.run(() =>
                    window.MargotPermissionUI.guide('location', () =>
                        geolocalizacao.requestPermissions({ permissions: ['location'] })
                    )
                );

                estado = permissoes.location || permissoes.coarseLocation || 'denied';
            }

            API.definir('localizacao', estadoConcedido(estado));

            if (!estadoConcedido(estado)) {
                definirErro('A localização está bloqueada. Podes permiti-la nas definições da app.');
            }
        } catch (erro) {
            API.definir('localizacao', false);
            definirErro('Não foi possível pedir a permissão de localização. Tenta novamente.');
        } finally {
            aPedir.localizacao = false;
            await renderizar();
        }
    }

    function ativarLocalizacaoWeb() {
        if (!window.isSecureContext || !navigator.geolocation) {
            aPedir.localizacao = false;
            API.definir('localizacao', false);
            definirErro('A localização não está disponível neste dispositivo.');
            renderizar();
            return;
        }

        navigator.geolocation.getCurrentPosition(
            function () {
                aPedir.localizacao = false;
                API.definir('localizacao', true);
                renderizar();
            },
            function (erro) {
                aPedir.localizacao = false;
                API.definir('localizacao', false);

                definirErro(
                    erro.code === 1
                        ? 'A localização está bloqueada. Podes permiti-la nas definições deste site.'
                        : 'Não foi possível obter a localização. Tenta novamente.'
                );

                renderizar();
            },
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
        );
    }

    function ativarLocalizacao() {
        if (aPedir.localizacao || aPedir.notificacoes) return;

        aPedir.localizacao = true;
        definirErro('');
        renderizar();

        var geolocalizacao = geolocalizacaoNativa();

        if (geolocalizacao) {
            ativarLocalizacaoNativa(geolocalizacao);
            return;
        }

        ativarLocalizacaoWeb();
    }

    async function ativarNotificacoes() {
        if (aPedir.localizacao || aPedir.notificacoes) return;

        var push = notificacoesNativas();

        if (push) {
            aPedir.notificacoes = true;
            definirErro('');
            await renderizar();

            try {
                var estadoNativo = await push.requestPermission();
                var concedida = estadoConcedido(estadoNativo);

                API.definir('notificacoes', concedida);

                if (!concedida) {
                    definirErro('As notificações estão bloqueadas. Podes permiti-las nas definições da app.');
                }
            } catch (erro) {
                definirErro('Não foi possível pedir a permissão para notificações.');
            } finally {
                aPedir.notificacoes = false;
                await renderizar();
            }

            return;
        }

        if (!window.isSecureContext || !('Notification' in window)) {
            API.definir('notificacoes', false);
            definirErro('As notificações não estão disponíveis aqui. No iPhone, instala a Margot no ecrã principal.');
            await renderizar();
            return;
        }

        if (Notification.permission === 'denied') {
            API.definir('notificacoes', false);
            definirErro('As notificações estão bloqueadas. Permite-as nas definições deste site.');
            await renderizar();
            return;
        }

        aPedir.notificacoes = true;
        definirErro('');
        renderizar();

        try {
            var pedido =
                Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();

            var resposta = await pedido;

            API.definir('notificacoes', resposta === 'granted');

            if (resposta !== 'granted') {
                definirErro('As notificações ficaram desativadas. Podes ativá-las mais tarde ao editar o perfil.');
            }
        } catch (erro) {
            API.definir('notificacoes', false);
            definirErro('Não foi possível pedir a permissão para notificações.');
        }

        aPedir.notificacoes = false;
        await renderizar();
    }

    function desativar(tipo) {
        API.definir(tipo, false, 'pessoa');

        if (tipo === 'localizacao') {
            definirErro(
                aplicacaoNativa()
                    ? 'A Margot deixou de usar a tua localização. Podes remover também a autorização nas definições da app.'
                    : 'A Margot deixou de usar a tua localização. Podes remover também a autorização nas definições deste site.'
            );
        } else {
            definirErro(
                aplicacaoNativa()
                    ? 'A Margot deixou de enviar notificações neste dispositivo. Podes remover também a autorização nas definições da app.'
                    : 'A Margot deixou de criar notificações. Podes remover também a autorização nas definições deste site.'
            );
        }

        renderizar();
    }

    window.inicializarEtapaPermissoes = function () {
        if (!document.getElementById('permissoes')) return;

        if (window.createAccountConfig?.modoEdicao === true) {
            sincronizarComSistema();
        }
    };

    window.validarEtapaPermissoes = function () {
        if (window.createAccountConfig?.modoEdicao !== true) return true;

        var valido = API.foiEscolhida('localizacao') && API.foiEscolhida('notificacoes');

        if (!valido) {
            definirErro('Escolhe se queres ativar ou desativar as duas opções.');
        }

        return valido;
    };

    $(document)
        .off('click.margotPermissoes', '.permissao-ativar')
        .on('click.margotPermissoes', '.permissao-ativar', function () {
            var tipo = String($(this).data('permissao') || '');

            if (tipo === 'localizacao') ativarLocalizacao();
            if (tipo === 'notificacoes') ativarNotificacoes();
        })
        .off('click.margotPermissoes', '.permissao-desativar')
        .on('click.margotPermissoes', '.permissao-desativar', function () {
            var tipo = String($(this).data('permissao') || '');

            if (tipo === 'localizacao' || tipo === 'notificacoes') {
                desativar(tipo);
            }
        });
})(window, document, jQuery);