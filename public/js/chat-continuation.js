/* Cartão "continuar a conversa": quem iniciou decide se a conversa fica aberta à distância. */
(function (window, document) {
    'use strict';

    window.desativarContinuacaoMargot?.();

    const card = document.getElementById('chat-continuacao');
    if (!card) return;

    const question = card.querySelector('.chat-continuacao-pergunta');
    const confirm = card.querySelector('.chat-continuacao-confirmar');
    const done = card.querySelector('.chat-continuacao-feito');
    const error = card.querySelector('.chat-continuacao-erro');
    const url = new URL(card.dataset.continuacaoUrl, window.location.href).href;
    const t = (text) => window.MargotI18n?.t?.(text) || text;
    const events = new AbortController();
    const timers = new Set();
    let alive = true;
    let busy = false;

    const later = (callback, delay) => {
        const id = window.setTimeout(() => {
            timers.delete(id);
            if (alive) callback();
        }, delay);
        timers.add(id);
    };

    function show(part) {
        question.hidden = part !== question;
        confirm.hidden = part !== confirm;
        done.hidden = part !== done;
        error.hidden = true;
        part.querySelector('button')?.focus({ preventScroll: true });
    }

    function leave(delay) {
        later(() => {
            card.classList.add('a-sair');
            later(() => card.remove(), 280);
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
        if (busy) return;
        busy = true;
        card.querySelectorAll('button').forEach((button) => { button.disabled = true; });
        try {
            await decide(action);
            if (!alive) return;
            if (action === 'continue_accept') {
                show(done);
                window.MargotI18n?.translate?.(done);
                leave(1800);
            } else {
                leave(0);
            }
        } catch (failure) {
            if (!alive || failure.name === 'AbortError') return;
            error.textContent = t(failure.message);
            error.hidden = false;
        } finally {
            busy = false;
            card.querySelectorAll('button').forEach((button) => { button.disabled = false; });
        }
    }

    card.addEventListener('click', (event) => {
        const button = event.target.closest('[data-continuacao]');
        if (!button || !card.contains(button)) return;
        const choice = button.dataset.continuacao;
        if (choice === 'aceitar') run('continue_accept');
        else if (choice === 'recusar') show(confirm);
        else if (choice === 'voltar') show(question);
        else if (choice === 'confirmar-recusa') run('continue_decline');
    }, { signal: events.signal });

    function destroy() {
        if (!alive) return;
        alive = false;
        events.abort();
        timers.forEach((id) => window.clearTimeout(id));
        timers.clear();
        if (window.desativarContinuacaoMargot === destroy) delete window.desativarContinuacaoMargot;
    }

    window.desativarContinuacaoMargot = destroy;
    document.addEventListener('margot:page-leave', destroy, { signal: events.signal });
    window.addEventListener('pagehide', destroy, { signal: events.signal });
})(window, document);
