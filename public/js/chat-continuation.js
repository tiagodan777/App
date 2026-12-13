/* Cartão "continuar a conversa": quem iniciou decide se a conversa fica aberta à distância.
 * O cartão vem no HTML do chat ou aparece em tempo real quando chega um Hey ou mensagem
 * da outra pessoa com o chat aberto (pedido a ?api=continuation). */
(function (window, document) {
    'use strict';

    window.desativarContinuacaoMargot?.();

    const page = document.getElementById('chat-pagina');
    const form = document.getElementById('chat-form');
    if (!page || !form) return;

    const otherId = String(page.dataset.outroId || '');
    const url = new URL(form.getAttribute('action'), window.location.href).href;
    const t = (text) => window.MargotI18n?.t?.(text) || text;
    const events = new AbortController();
    const timers = new Set();
    let alive = true;
    let card = null;
    let busy = false;
    let refreshing = false;
    let refreshTimer = 0;

    const later = (callback, delay) => {
        const id = window.setTimeout(() => {
            timers.delete(id);
            if (alive) callback();
        }, delay);
        timers.add(id);
        return id;
    };

    const part = (name) => card?.querySelector('.chat-continuacao-' + name);

    function show(name) {
        ['pergunta', 'confirmar', 'feito'].forEach((item) => { part(item).hidden = item !== name; });
        part('erro').hidden = true;
        part(name).querySelector('button')?.focus({ preventScroll: true });
    }

    function leave(delay) {
        const leaving = card;
        if (!leaving) return;
        later(() => {
            leaving.classList.add('a-sair');
            later(() => {
                leaving.remove();
                if (card === leaving) card = null;
            }, 280);
        }, delay);
    }

    async function decide(action, retried = false) {
        const body = new FormData();
        body.set('action', action);
        const response = await fetch(url, {
            method: 'POST',
            body,
            credentials: 'same-origin',
            headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
            signal: events.signal
        });
        let data = {};
        try {
            data = await response.json();
        } catch (failure) {
            if (failure.name === 'AbortError') throw failure;
        }
        if (response.status === 403 && data.code === 'csrf_expired' && !retried
            && window.MargotCsrf?.updateToken(data.csrf_token)) {
            return decide(action, true);
        }
        if (!response.ok || data.success !== true) {
            throw new Error(typeof data.message === 'string' ? data.message : 'Não foi possível guardar a tua resposta. Tenta novamente.');
        }
        return data;
    }

    async function run(action) {
        if (busy || !card) return;
        busy = true;
        const current = card;
        current.querySelectorAll('button').forEach((button) => { button.disabled = true; });
        try {
            await decide(action);
            if (!alive || card !== current) return;
            if (action === 'continue_accept') {
                // O mesmo háptico do "conectar": aceitar tem o mesmo efeito.
                try { window.MargotHaptics?.play?.('connection', { other_member_id: otherId }); } catch (_) {}
                current.classList.add('aceite');
                show('feito');
                window.MargotI18n?.translate?.(part('feito'));
                leave(1800);
            } else {
                leave(0);
            }
        } catch (failure) {
            if (!alive || failure.name === 'AbortError' || card !== current) return;
            part('erro').textContent = t(failure.message);
            part('erro').hidden = false;
        } finally {
            busy = false;
            current.querySelectorAll('button').forEach((button) => { button.disabled = false; });
        }
    }

    function attach(element) {
        card = element;
        card.addEventListener('click', (event) => {
            const button = event.target.closest('[data-continuacao]');
            if (!button || !card || !card.contains(button)) return;
            const choice = button.dataset.continuacao;
            if (choice === 'aceitar') run('continue_accept');
            else if (choice === 'recusar') show('confirmar');
            else if (choice === 'voltar') show('pergunta');
            else if (choice === 'confirmar-recusa') run('continue_decline');
        }, { signal: events.signal });
    }

    async function refresh() {
        if (!alive || card || refreshing || document.hidden) return;
        refreshing = true;
        try {
            const address = new URL(url);
            address.searchParams.set('api', 'continuation');
            const response = await fetch(address.href, {
                credentials: 'same-origin',
                headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                signal: events.signal
            });
            const data = response.ok ? await response.json() : null;
            if (!alive || card || !data || data.pending !== true || typeof data.html !== 'string') return;
            const template = document.createElement('template');
            template.innerHTML = data.html.trim();
            const element = template.content.querySelector('#chat-continuacao');
            if (!element || !form.isConnected) return;
            form.before(element);
            window.MargotI18n?.translate?.(element);
            attach(element);
        } catch (failure) {
            // Sem rede, o cartão aparece da próxima vez que o chat for aberto.
        } finally {
            refreshing = false;
        }
    }

    function scheduleRefresh() {
        window.clearTimeout(refreshTimer);
        refreshTimer = later(refresh, 400);
    }

    const fromOther = (id) => otherId !== '' && String(id || '') === otherId;
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: events.signal });

    on(window, 'app:chat-message', (event) => {
        if (fromOther(event.detail?.message?.emissor_id)) scheduleRefresh();
    });
    on(window, 'app:hey-recebido', (event) => {
        if (fromOther(event.detail?.from_member_id)) scheduleRefresh();
    });
    on(window, 'app:chat-push-recebido', (event) => {
        if (fromOther(event.detail?.from_member_id)) scheduleRefresh();
    });
    on(document, 'visibilitychange', () => {
        if (!document.hidden) scheduleRefresh();
    });
    // Ligados por outro caminho (conectar): o pedido deixa de fazer sentido.
    on(window, 'app:connection-created', (event) => {
        if (card && !busy && fromOther(event.detail?.other_member_id)) leave(0);
    });

    const existing = document.getElementById('chat-continuacao');
    if (existing) attach(existing);

    function destroy() {
        if (!alive) return;
        alive = false;
        events.abort();
        timers.forEach((id) => window.clearTimeout(id));
        timers.clear();
        if (window.desativarContinuacaoMargot === destroy) delete window.desativarContinuacaoMargot;
    }

    window.desativarContinuacaoMargot = destroy;
    on(document, 'margot:page-leave', destroy);
    on(window, 'pagehide', destroy);
})(window, document);
