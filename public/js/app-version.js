/* Diz ao servidor que versão da app está instalada: uma vez por dia, ou logo que a versão mude.
   Funciona também nas builds antigas, porque só usa o plugin App. Nunca bloqueia nem mostra nada. */
(function () {
    'use strict';

    const cap = window.Capacitor;
    if (!cap?.isNativePlatform?.() || window.MargotAppVersion) return;
    window.MargotAppVersion = true;

    const KEY = 'margot-app-version';
    const endpoint = new URL('../app-version', document.currentScript.src).href;
    const platform = cap.getPlatform();
    let busy = false;
    let lastTry = -Infinity;

    async function report() {
        const member = document.querySelector('meta[name="margot-member-id"]')?.content || '';
        const app = cap.Plugins?.App;
        if (!member || !app?.getInfo || busy || document.hidden || Date.now() - lastTry < 600000) return;
        busy = true;
        try {
            const info = await app.getInfo();
            const version = String(info?.version || '');
            const build = String(info?.build || '');
            const mark = [member, version, build, new Date().toISOString().slice(0, 10)].join('|');
            let sent = null;
            try { sent = localStorage.getItem(KEY); } catch (_) {}
            if (!version || !build || sent === mark) return;
            lastTry = Date.now();
            const response = await fetch(endpoint, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                body: JSON.stringify({ platform, version, build })
            });
            if (response.ok && (await response.json()).success === true) {
                try { localStorage.setItem(KEY, mark); } catch (_) {}
            }
        } catch (_) {
        } finally {
            busy = false;
        }
    }

    document.addEventListener('visibilitychange', report);
    document.addEventListener('margot:page-ready', report);
    report();
})();
