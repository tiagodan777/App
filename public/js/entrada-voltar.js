/* Criar conta: uma seta no canto para voltar sempre à primeira página. */
(function (window, document) {
    'use strict';

    var config = window.createAccountConfig || {};
    var form = document.getElementById('create-account-form');

    if (!form || config.modoEdicao === true) return;

    var script = document.currentScript;
    if (script && !document.querySelector('link[data-margot-entrada]')) {
        var estilo = document.createElement('link');
        estilo.rel = 'stylesheet';
        estilo.href = new URL('../estilos/entrada-voltar.css', script.src).href;
        estilo.setAttribute('data-margot-entrada', '');
        document.head.append(estilo);
    }

    var seta = document.createElement('a');
    seta.href = '?etapa=introducao';
    seta.className = 'margot-voltar';
    seta.hidden = true;
    seta.setAttribute('aria-label', 'Voltar ao início');
    seta.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

    seta.addEventListener('click', function (evento) {
        if (typeof window.carregarEtapaCreateAccount !== 'function') return;

        evento.preventDefault();
        window.carregarEtapaCreateAccount('#introducao', { validar: false, guardar: true });
    });

    document.body.append(seta);

    function atualizar() {
        var etapa = form.querySelector(':scope > div[id]');
        seta.hidden = !etapa || etapa.id === 'introducao';
    }

    new MutationObserver(atualizar).observe(form, { childList: true });
    atualizar();
})(window, document);
