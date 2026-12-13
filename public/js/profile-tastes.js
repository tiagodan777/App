/* Gostos em comum no perfil: aviso breve com háptica ao abrir e destaque quando os cartões aparecem.
 * A seta para descer é só uma sugestão, e só existe (no servidor) para quem já recebeu um Hey ou mensagem. */
(function (window, document) {
    'use strict';

    var perfil = document.getElementById('perfil');
    var seccao = document.getElementById('adicional');

    if (!perfil || !seccao || !seccao.classList.contains('perfil-interesses--afinidade')) {
        return;
    }

    var aviso = document.getElementById('perfil-gostos-aviso');
    var corpo = aviso && aviso.querySelector('.perfil-gostos-aviso-corpo');
    var convite = !!(aviso && aviso.classList.contains('perfil-gostos-aviso--convite'));
    var reduzido = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var temporizadores = [];
    var observador = null;
    var ativo = true;
    var avisoVisivel = false;
    var scrollInicial = perfil.scrollTop;

    function depois(funcao, atraso) {
        temporizadores.push(window.setTimeout(function () {
            if (ativo) funcao();
        }, atraso));
    }

    function haptica(tipos) {
        var haptics = window.MargotHaptics;

        if (window.disableNotifications === true || !haptics || typeof haptics.feedback !== 'function') {
            return;
        }
        tipos.forEach(function (tipo, indice) {
            depois(function () {
                try { haptics.feedback(tipo); } catch (erro) { /* A háptica é opcional. */ }
            }, indice * 120);
        });
    }

    function seccaoVisivel(minimo) {
        var caixa = seccao.getBoundingClientRect();
        var alturaVisivel = Math.min(caixa.bottom, window.innerHeight) - Math.max(caixa.top, 0);
        return alturaVisivel > 0 && alturaVisivel >= Math.min(caixa.height, window.innerHeight) * minimo;
    }

    function ocupado() {
        var classes = document.body.classList;
        return classes.contains('perfil-modal-aberta') ||
            classes.contains('hoje-editor-aberto') ||
            classes.contains('margot-mini-menu-aberto') ||
            document.hidden;
    }

    function jaVisto() {
        try {
            return window.sessionStorage.getItem('margot:gostos-aviso:' + aviso.getAttribute('data-perfil-id')) === '1';
        } catch (erro) {
            return false;
        }
    }

    function marcarVisto() {
        try {
            window.sessionStorage.setItem('margot:gostos-aviso:' + aviso.getAttribute('data-perfil-id'), '1');
        } catch (erro) { /* Sem armazenamento, o aviso pode voltar a aparecer. */ }
    }

    /* Destaque dos cartões quando a secção aparece. */
    function revelar() {
        if (seccao.classList.contains('perfil-interesses--revelar')) return;
        Array.prototype.forEach.call(seccao.querySelectorAll('.perfil-gosto--comum'), function (cartao, indice) {
            cartao.style.setProperty('--perfil-gosto-ordem', String(Math.min(indice, 6)));
        });
        seccao.classList.add('perfil-interesses--revelar');
    }

    if ('IntersectionObserver' in window) {
        observador = new IntersectionObserver(function (entradas) {
            if (entradas.some(function (entrada) { return entrada.isIntersecting; })) {
                revelar();
                esconder();
                if (observador) observador.disconnect();
                observador = null;
            }
        }, { threshold: 0.35 });
        observador.observe(seccao);
    } else {
        revelar();
    }

    /* Aviso em vidro. */
    function esconder() {
        if (!avisoVisivel) return;
        avisoVisivel = false;
        perfil.removeEventListener('scroll', aoFazerScroll);
        if (reduzido) {
            aviso.hidden = true;
            return;
        }
        aviso.classList.remove('perfil-gostos-aviso--entrar');
        aviso.classList.add('perfil-gostos-aviso--sair');
        depois(function () { aviso.hidden = true; }, 300);
    }

    function aoFazerScroll() {
        if (Math.abs(perfil.scrollTop - scrollInicial) > 28) esconder();
    }

    function irParaGostos() {
        var destino = perfil.scrollTop + seccao.getBoundingClientRect().top - Math.max(70, window.innerHeight * 0.18);
        haptica(['interaction']);
        esconder();
        perfil.scrollTo({ top: Math.max(0, destino), behavior: reduzido ? 'auto' : 'smooth' });
    }

    function mostrar() {
        if (ocupado() || seccaoVisivel(0.35)) return;
        marcarVisto();
        avisoVisivel = true;
        scrollInicial = perfil.scrollTop;
        aviso.hidden = false;
        aviso.classList.remove('perfil-gostos-aviso--sair');
        aviso.classList.add('perfil-gostos-aviso--entrar');
        haptica(['interaction', 'heySent']);
        perfil.addEventListener('scroll', aoFazerScroll, { passive: true });
        // Sem convite é só informação; com convite fica um pouco mais, sem insistir.
        depois(esconder, convite ? 7000 : 3600);
    }

    if (aviso && corpo && !jaVisto()) {
        if (convite) corpo.addEventListener('click', irParaGostos);
        depois(mostrar, 650);
    }

    function desativar() {
        ativo = false;
        temporizadores.forEach(window.clearTimeout);
        temporizadores = [];
        if (observador) observador.disconnect();
        observador = null;
        perfil.removeEventListener('scroll', aoFazerScroll);
        if (convite && corpo) corpo.removeEventListener('click', irParaGostos);
        document.removeEventListener('margot:page-leave', desativar);
    }

    document.addEventListener('margot:page-leave', desativar);
})(window, document);
