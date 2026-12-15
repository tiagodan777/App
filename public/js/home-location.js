(function (window, document) {
    'use strict';

    // "Casa": estado para o menu invisível, pop-up da sugestão e secção nas Definições.
    // A casa nunca chega ao cliente: só o estado (definida, em casa, escondido).
    if (window.MargotHome) return;

    var member = String(window.membroId || '');
    var status = null;
    var pending = null;
    var popup = null;
    var EVENT = 'margot:casa-estado';

    function text(pt, en) {
        return window.MargotI18n && window.MargotI18n.language === 'en' ? en : pt;
    }

    function haptic(type) {
        try { window.MargotHaptics && window.MargotHaptics.feedback(type); } catch (_) {}
    }

    async function request(action, extra) {
        var csrf = document.querySelector('meta[name="csrf-token"]');
        if (!member || !csrf || !csrf.content) throw new Error('Sessão indisponível.');
        var controller = new AbortController();
        var timer = window.setTimeout(function () { controller.abort(); }, 10000);
        try {
            var response = await window.fetch('/home-location/', {
                method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.content,
                    'X-Requested-With': 'XMLHttpRequest' },
                body: JSON.stringify(Object.assign({ action: action }, extra || {}))
            });
            var result = await response.json().catch(function () { return {}; });
            if (result && result.home && typeof result.home.enabled === 'boolean') publish(result.home);
            return { ok: response.ok && result.success === true, reason: result.reason || null, home: result.home || null };
        } finally {
            window.clearTimeout(timer);
        }
    }

    function publish(next) {
        status = next;
        window.dispatchEvent(new CustomEvent(EVENT, { detail: Object.assign({}, next) }));
    }

    function refresh() {
        if (pending) return pending;
        pending = request('status').catch(function () { return null; })
            .finally(function () { pending = null; });
        return pending;
    }

    // ---------- Pop-up ----------

    function closePopup() {
        if (!popup) return;
        if (window.MargotNoticePacing) window.MargotNoticePacing.closed('home');
        popup.remove();
        popup = null;
        document.documentElement.classList.remove('margot-casa-popup-aberto');
    }

    function clearQuery() {
        try {
            var url = new URL(window.location.href);
            if (url.searchParams.get('casa') !== 'sugestao') return;
            url.searchParams.delete('casa');
            window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
        } catch (_) {}
    }

    function showPopup() {
        if (popup || !status || !status.enabled || status.set) return;
        popup = document.createElement('div');
        popup.setAttribute('data-margot-casa-popup', '');
        popup.style.cssText = 'position:fixed;inset:0;z-index:10050;';
        var root = popup.attachShadow({ mode: 'open' });
        root.innerHTML = '' +
            '<style>' +
            ':host{color-scheme:light dark}*{box-sizing:border-box}' +
            '.fundo{position:absolute;inset:0;background:rgba(24,16,20,.42);display:flex;align-items:center;' +
            'justify-content:center;padding:24px;animation:aparecer .22s ease-out}' +
            '.cartao{width:min(100%,360px);padding:24px 22px 18px;border-radius:28px;background:#fffdfa;color:#252126;' +
            'text-align:center;box-shadow:0 18px 50px rgba(51,27,36,.2);' +
            'font:15px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;animation:subir .28s ease-out}' +
            '.icone{width:54px;height:54px;margin:0 auto 12px;border-radius:50%;background:#fde8ec;color:#e12346;' +
            'display:flex;align-items:center;justify-content:center}' +
            'h2{margin:0 0 8px;font-size:20px;font-weight:650;letter-spacing:-.4px}' +
            'p{margin:0 0 18px;color:#625960}' +
            'button{width:100%;min-height:46px;border-radius:999px;font:inherit;font-weight:600;cursor:pointer;margin:0 0 8px}' +
            '.guardar{border:0;background:#e12346;color:#fff}' +
            '.depois{border:1px solid rgba(52,28,36,.14);background:transparent;color:#252126}' +
            '.nunca{border:0;background:none;color:#7d7075;font-weight:500;text-decoration:underline;min-height:36px;margin:0}' +
            '.cartao:focus{outline:none}' +
            '.erro{min-height:0;margin:4px 0 0;color:#b4233c;font-size:13px}' +
            'button:disabled{opacity:.6}' +
            '@media (prefers-color-scheme:dark){.cartao{background:#211c1f;color:#f4eef0}p{color:#c4b8bd}' +
            '.depois{color:#f4eef0;border-color:rgba(255,255,255,.18)}.icone{background:#3b1d25}}' +
            '@keyframes aparecer{from{opacity:0}}@keyframes subir{from{opacity:0;transform:translateY(14px) scale(.98)}}' +
            '@media (prefers-reduced-motion:reduce){.fundo,.cartao{animation:none}}' +
            '</style>' +
            '<div class="fundo"><section class="cartao" role="dialog" aria-modal="true" aria-labelledby="casa-titulo" tabindex="-1">' +
            '<div class="icone" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/></svg></div>' +
            '<h2 id="casa-titulo"></h2><p class="texto"></p>' +
            '<button type="button" class="guardar" data-acao="guardar"></button>' +
            '<button type="button" class="depois" data-acao="depois"></button>' +
            '<button type="button" class="nunca" data-acao="nunca"></button>' +
            '<p class="erro" role="alert"></p>' +
            '</section></div>';
        root.getElementById('casa-titulo').textContent = text('Ficar invisível em casa', 'Stay invisible at home');
        root.querySelector('.texto').textContent = text(
            'Guarda este sítio como a tua casa e, sempre que estiveres aqui, ficas invisível na Margot. ' +
            'Só tu sabes onde é. Podes mudar ou apagar quando quiseres nas Definições.',
            'Save this place as your home and you\'ll be invisible on Margot whenever you\'re here. ' +
            'Only you know where it is. You can change or delete it anytime in Settings.');
        root.querySelector('[data-acao="guardar"]').textContent = text('Guardar como casa', 'Save as home');
        root.querySelector('[data-acao="depois"]').textContent = text('Agora não', 'Not now');
        root.querySelector('[data-acao="nunca"]').textContent = text('Não perguntar mais', 'Don\'t ask again');
        var error = root.querySelector('.erro');
        var buttons = root.querySelectorAll('button');
        buttons.forEach(function (button) {
            button.addEventListener('click', async function () {
                var action = button.getAttribute('data-acao');
                haptic('interaction');
                buttons.forEach(function (item) { item.disabled = true; });
                error.textContent = '';
                var serverAction = action === 'guardar'
                    ? (status && status.ask ? 'save_suggestion' : 'save_current')
                    : action === 'depois' ? 'ask_later' : 'ask_never';
                var result = await request(serverAction).catch(function () { return { ok: false }; });
                if (!result.ok && action === 'guardar') {
                    buttons.forEach(function (item) { item.disabled = false; });
                    error.textContent = result.reason === 'no_recent_location'
                        ? text('Ainda não temos a tua localização. Tenta daqui a pouco.',
                            'We don\'t have your location yet. Try again shortly.')
                        : text('Não foi possível guardar. Tenta novamente.', 'Couldn\'t save. Try again.');
                    return;
                }
                closePopup();
                clearQuery();
                if (action === 'guardar' && typeof window.mostrarMensagemTemporaria === 'function') {
                    window.mostrarMensagemTemporaria(text('Casa guardada. Aqui ficas invisível.',
                        'Home saved. You\'re invisible here.'), 'sucesso');
                }
            });
        });
        document.documentElement.classList.add('margot-casa-popup-aberto');
        document.body.appendChild(popup);
        if (window.MargotNoticePacing) window.MargotNoticePacing.shown('home');
        window.setTimeout(function () {
            var dialog = root.querySelector('.cartao');
            if (dialog) dialog.focus({ preventScroll: true });
        }, 50);
    }

    function wantsPopup() {
        var fromNotification = false;
        try { fromNotification = new URL(window.location.href).searchParams.get('casa') === 'sugestao'; } catch (_) {}
        if (!document.getElementById('gridCanvas') && !fromNotification) return false;
        return fromNotification || Boolean(status && status.ask);
    }

    function maybeShowPopup() {
        if (!status || !status.enabled || status.set || !wantsPopup()) {
            if (status && status.set) clearQuery();
            return;
        }
        // Espera que outros avisos de arranque fechem, sem nunca se sobrepor a um diálogo aberto.
        // Sem notificação, também espera a sua vez entre os avisos (até 3 minutos).
        var fromNotification = false;
        try { fromNotification = new URL(window.location.href).searchParams.get('casa') === 'sugestao'; } catch (_) {}
        var tries = 0;
        var pacedTries = 0;
        (function wait() {
            if (popup) return;
            var busy = document.hidden || document.querySelector('dialog[open]') ||
                (window.MargotWelcome && window.MargotWelcome.busy) ||
                (window.MargotPermissionUI && window.MargotPermissionUI.busy);
            if (busy && tries++ < 40) {
                window.setTimeout(wait, 750);
                return;
            }
            if (busy) return;
            var paced = !fromNotification && window.MargotNoticePacing && !window.MargotNoticePacing.ready('home');
            if (paced && pacedTries++ < 240) {
                window.setTimeout(wait, 750);
                return;
            }
            if (!paced) showPopup();
        })();
    }

    // ---------- Definições ----------

    var renderSettings = null;

    // A app troca de página sem recarregar: a secção é ligada sempre que aparece uma página nova.
    function initSettings() {
        var section = document.querySelector('[data-home-settings]');
        if (!section || section.dataset.homeReady === '1') return;
        section.dataset.homeReady = '1';
        var state = section.querySelector('[data-home-state]');
        var save = section.querySelector('[data-home-save]');
        var remove = section.querySelector('[data-home-delete]');
        var radius = section.querySelector('[data-home-radius]');
        var invisible = section.querySelector('[data-home-invisible]');
        var test = section.querySelector('[data-home-test]');
        var message = section.querySelector('[data-home-message]');
        var controls = section.querySelectorAll('[data-home-when-set]');

        function say(value, error) {
            message.textContent = value || '';
            message.dataset.tipo = error ? 'erro' : 'ok';
        }

        function render(home) {
            section.hidden = !home || !home.enabled;
            if (section.hidden) return;
            state.textContent = home.set
                ? (home.at_home
                    ? (home.hidden ? text('Definida · estás em casa e invisível', 'Set · you\'re at home and invisible')
                        : text('Definida · estás em casa', 'Set · you\'re at home'))
                    : text('Definida · raio de ' + home.radius_m + ' m', 'Set · ' + home.radius_m + ' m radius'))
                : text('Ainda não definiste a tua casa.', 'You haven\'t set your home yet.');
            save.textContent = home.set ? text('Mudar para o sítio onde estou', 'Move it to where I am')
                : text('Usar o sítio onde estou agora', 'Use where I am now');
            controls.forEach(function (control) { control.hidden = !home.set; });
            radius.value = String(home.radius_m);
            invisible.checked = home.invisible_at_home === true;
        }

        async function run(action, extra, success) {
            section.setAttribute('aria-busy', 'true');
            say('');
            var result = await request(action, extra).catch(function () { return { ok: false }; });
            section.removeAttribute('aria-busy');
            if (result.ok) {
                say(success);
                haptic('interaction');
                return;
            }
            if (result.home) render(result.home);
            say(result.reason === 'no_recent_location'
                ? text('Ainda não temos a tua localização. Abre o início e tenta outra vez.',
                    'We don\'t have your location yet. Open the home screen and try again.')
                : result.reason === 'no_push_device'
                    ? text('Ativa as notificações neste telemóvel para receberes o teste.',
                        'Turn on notifications on this phone to get the test.')
                    : text('Não foi possível guardar. Tenta novamente.', 'Couldn\'t save. Try again.'), true);
        }

        save.addEventListener('click', function () {
            run('save_current', null, text('Casa guardada. Aqui ficas invisível.', 'Home saved. You\'re invisible here.'));
        });
        remove.addEventListener('click', function () {
            if (!window.confirm(text('Apagar a tua casa?', 'Delete your home?'))) return;
            run('delete', null, text('Casa apagada.', 'Home deleted.'));
        });
        radius.addEventListener('change', function () {
            run('radius', { radius_m: Number(radius.value) }, text('Raio guardado.', 'Radius saved.'));
        });
        invisible.addEventListener('change', function () {
            run('invisible_at_home', { value: invisible.checked }, invisible.checked
                ? text('Em casa ficas invisível.', 'You\'ll be invisible at home.')
                : text('Em casa ficas como escolheste no menu.', 'At home you\'ll follow your choice in the menu.'));
        });
        test.addEventListener('click', function () {
            run('test_push', null, text(
                'Fecha a app: as duas notificações chegam daqui a uns segundos, em silêncio.',
                'Close the app: both notifications will arrive in a few seconds, silently.'));
        });
        renderSettings = function (home) {
            if (section.isConnected) render(home);
        };
        if (status) render(status);
    }

    window.addEventListener(EVENT, function (event) {
        if (renderSettings) renderSettings(event.detail);
    });

    window.MargotHome = {
        current: function () { return status && Object.assign({}, status); },
        refresh: refresh,
        setVisibleUntilLeaving: function (value) { return request('visible_until_leaving', { value: value === true }); },
        showPopup: function () { return refresh().then(showPopup); }
    };

    function start() {
        if (!member) return;
        initSettings();
        refresh().then(maybeShowPopup);
        document.addEventListener('margot:page-ready', function () {
            initSettings();
            refresh().then(maybeShowPopup);
        });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') refresh().then(maybeShowPopup);
        });
        // Entrar ou sair de casa com a app aberta: o menu acompanha sem esperar por um regresso à app.
        window.setInterval(function () {
            if (document.visibilityState === 'visible' && status && status.enabled && status.set) refresh();
        }, 120000);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})(window, document);
