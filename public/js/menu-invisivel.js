(function (window, document) {
    'use strict';


    function iniciar() {
        var botao = document.getElementById('alternar-invisivel');
        var estado = document.getElementById('alternar-invisivel-estado');
        var preferencias = window.MargotPreferencias;
        if (!botao) {
            return;
        }
        if (!preferencias) {
            console.error('preferencias.js tem de ser carregado antes de menu-invisivel.js.');
            botao.disabled = true;
            return;
        }
        function estaInvisivel() {
            return preferencias.obter('invisivel') === true;
        }
        // "Casa": esconde por cima da escolha manual, sem a alterar.
        function casa() {
            return window.MargotHome && typeof window.MargotHome.current === 'function'
                ? window.MargotHome.current() : null;
        }
        function escondidoEmCasa() {
            var estado = casa();
            return !estaInvisivel() && Boolean(estado && estado.enabled && estado.hidden);
        }
        function visivelAteSair() {
            var estado = casa();
            return !estaInvisivel() && Boolean(estado && estado.enabled && estado.visible_until_leaving);
        }
        function renderizar() {
            var emCasa = escondidoEmCasa();
            var invisivel = estaInvisivel() || emCasa;
            var localizacaoDesativada = preferencias.obter('localizacao') === false;
            var etiqueta = emCasa ? 'Invisível em casa. Ficar visível até saíres'
                : visivelAteSair() ? 'Visível até saíres de casa. Voltar a ficar invisível'
                : invisivel ? 'Voltar a ficar visível' : 'Ficar invisível';
            botao.dataset.invisivel = String(invisivel);
            botao.dataset.emCasa = String(emCasa);
            botao.dataset.localizacaoDesativada = String(localizacaoDesativada);
            botao.setAttribute('aria-pressed', String(invisivel));
            botao.setAttribute('aria-label', etiqueta);
            botao.title = etiqueta;
            if (estado) {
                estado.textContent = emCasa ? 'Invisível em casa'
                    : invisivel ? 'Modo invisível ativo' : 'Modo invisível desativado';
            }
        }
        function mostrarMensagem(mensagem, tipo) {
            if (typeof window.mostrarMensagemTemporaria !== 'function') {
                return;
            }
            window.mostrarMensagemTemporaria(mensagem, tipo || 'sucesso');
        }
        function alternarCasa(visivel) {
            botao.disabled = true;
            window.MargotHome.setVisibleUntilLeaving(visivel).then(function (resultado) {
                if (!resultado || !resultado.ok) {
                    mostrarMensagem('Não foi possível alterar o modo invisível.', 'erro');
                    return;
                }
                mostrarMensagem(visivel
                    ? 'Estás visível até saíres de casa.'
                    : 'Voltaste a ficar invisível em casa.');
            }).catch(function () {
                mostrarMensagem('Não foi possível alterar o modo invisível.', 'erro');
            }).finally(function () {
                botao.disabled = false;
                renderizar();
            });
        }
        botao.addEventListener('click', function () {
            if (escondidoEmCasa()) {
                alternarCasa(true);
                return;
            }
            if (visivelAteSair()) {
                alternarCasa(false);
                return;
            }
            var novoEstado = !estaInvisivel();
            var guardou = preferencias.definir('invisivel', novoEstado);
            if (!guardou) {
                mostrarMensagem('Não foi possível alterar o modo invisível.', 'erro');
                return;
            }
            renderizar();
            if (novoEstado) {
                mostrarMensagem('Modo invisível ativado. Ficas escondido dos outros. Se permitires a localização, a Margot continua a recebê-la para te avisar de pessoas visíveis por perto.');
                return;
            }
            if (preferencias.obter('localizacao') === false) {
                mostrarMensagem(
                    'O modo invisível foi desativado, mas a localização continua desativada nas preferências.',
                    'erro'
                );
                return;
            }
            mostrarMensagem('Modo invisível desativado. Voltaste a aparecer entre as pessoas por perto.');
        });
        window.addEventListener('margot:preferencias-alteradas', renderizar);
        window.addEventListener('margot:casa-estado', renderizar);
        renderizar();
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciar, { once: true });
    } else {
        iniciar();
    }
})(window, document);