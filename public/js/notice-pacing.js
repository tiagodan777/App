(() => {
    'use strict';

    // Espaça os avisos que aparecem sozinhos na descoberta (privacidade, convite, Casa, avisos de localização).
    // Não decide se um aviso é necessário: só diz quando pode aparecer sem se atropelar com outro.
    if (window.MargotNoticePacing) return;

    const QUIET_AFTER_PERMISSIONS = 45000;
    const GAP_BETWEEN_NOTICES = 60000;
    const storageKey = 'margot-notice-pacing-v1';

    let active = null;
    let state = { quietUntil: 0, lastAt: 0, lastName: '' };

    try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');

        if (saved && typeof saved === 'object') {
            state = {
                quietUntil: Number(saved.quietUntil) || 0,
                lastAt: Number(saved.lastAt) || 0,
                lastName: String(saved.lastName || '')
            };
        }
    } catch (_) {}

    function save() {
        try {
            sessionStorage.setItem(storageKey, JSON.stringify(state));
        } catch (_) {}
    }

    function busy() {
        return Boolean(
            window.MargotWelcome?.busy ||
            window.MargotPermissionUI?.busy ||
            window.MargotDiscoveryTutorial?.busy ||
            document.documentElement.classList.contains('margot-location-required')
        );
    }

    function ready(name) {
        const now = Date.now();

        if (busy()) return false;
        if (active && active !== name) return false;
        if (now < state.quietUntil) return false;

        // O mesmo aviso pode voltar a aparecer (por exemplo, depois de mudar de aba).
        return state.lastName === name || now - state.lastAt >= GAP_BETWEEN_NOTICES;
    }

    // Um aviso que fica aberto até a pessoa responder: bloqueia os outros enquanto estiver visível.
    function shown(name) {
        active = name;
        state.lastAt = Date.now();
        state.lastName = name;
        save();
    }

    function closed(name) {
        if (active === name) active = null;

        state.lastAt = Date.now();
        state.lastName = name;
        save();
    }

    // Um aviso discreto (por exemplo, a faixa no topo): conta para o intervalo, mas não bloqueia.
    function pulse(name) {
        state.lastAt = Date.now();
        state.lastName = name;
        save();
    }

    function quiet(ms = QUIET_AFTER_PERMISSIONS) {
        state.quietUntil = Math.max(state.quietUntil, Date.now() + ms);
        state.lastName = '';
        save();
    }

    document.addEventListener('margot:permission-idle', () => quiet());

    window.MargotNoticePacing = {
        ready,
        shown,
        closed,
        pulse,
        quiet,
        get active() {
            return active;
        },
        QUIET_AFTER_PERMISSIONS,
        GAP_BETWEEN_NOTICES
    };
})();
