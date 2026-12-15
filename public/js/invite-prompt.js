(() => {
    'use strict';

    // Convite: em qualquer página, num momento aleatório no primeiro minuto depois de abrir a app,
    // escurece e desfoca o fundo e mostra o cartão de convite da Margot.
    // No máximo 1 vez por dia e 3 vezes em 7 dias; depois de partilhar, descansa 7 dias.
    if (window.MargotInvitePrompt) return;

    const MAX_NEARBY = 5;
    const PER_DAY = 1;
    const PER_WEEK = 3;
    const WEEK_MS = 7 * 86400000;
    const EARLIEST_MS = 5000;
    const LATEST_MS = 45000;
    const WINDOW_MS = 60000;
    // Voltar à app depois de 10 minutos fora conta como uma nova abertura.
    const NEW_OPEN_AFTER_MS = 10 * 60000;
    const REST_AFTER_SHARE = 7 * 86400000;

    const text = (pt, en) =>
        window.MargotI18n?.language === 'en' ? en : pt;

    const member = () => String(window.membroId || '');

    let host = null;
    let opening = false;
    let owner = member();
    let cachedInvite = null;

    function localDay() {
        const now = new Date();
        return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    }

    // v2: a contagem recomeçou do zero para todos em 15/12/2026 (a partilha da v1 continua a contar).
    const key = () => 'margot-invite-prompt-v2:' + member();
    const oldKey = () => 'margot-invite-prompt-v1:' + member();
    const openKey = () => 'margot-invite-open-v2:' + member();

    function record() {
        try {
            const saved = JSON.parse(localStorage.getItem(key()) || 'null');
            if (saved && typeof saved === 'object') return saved;

            const old = JSON.parse(localStorage.getItem(oldKey()) || 'null');
            return Number(old?.sharedAt) ? { sharedAt: Number(old.sharedAt) } : {};
        } catch (_) {
            return {};
        }
    }

    function remember(change) {
        try {
            localStorage.setItem(key(), JSON.stringify({ ...record(), ...change }));
        } catch (_) {}
    }

    function sameDay(time) {
        const day = new Date(time);
        const now = new Date();
        return day.getFullYear() === now.getFullYear() && day.getMonth() === now.getMonth() && day.getDate() === now.getDate();
    }

    // Quando foi mostrado nos últimos 7 dias (as versões anteriores só guardavam o dia e a contagem).
    function shows() {
        const saved = record();
        const now = Date.now();
        const list = Array.isArray(saved.shows) ? saved.shows.map(Number) : [];

        if (!list.length && saved.day === localDay() && Number(saved.count) > 0) {
            list.push(Number(saved.shownAt) || now);
        }

        return list.filter((time) => time > now - WEEK_MS && time <= now);
    }

    function shownToday() {
        return shows().filter(sameDay).length;
    }

    function allowedToday() {
        const saved = record();

        if (Number(saved.sharedAt) && Date.now() - Number(saved.sharedAt) < REST_AFTER_SHARE) return false;

        return shownToday() < PER_DAY && shows().length < PER_WEEK;
    }

    // A abertura atual da app fica em sessionStorage, para o minuto continuar a contar entre páginas.
    function newOpen(now = Date.now()) {
        return {
            openedAt: now,
            at: now + EARLIEST_MS + Math.random() * (LATEST_MS - EARLIEST_MS),
            done: false
        };
    }

    function currentOpen() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(openKey()) || 'null');
            if (saved && Number(saved.openedAt)) return saved;
        } catch (_) {}

        const fresh = newOpen();
        saveOpen(fresh);
        return fresh;
    }

    function saveOpen(value) {
        try {
            sessionStorage.setItem(openKey(), JSON.stringify(value));
        } catch (_) {}
    }

    function nearby() {
        const id = member();
        const people = new Set();

        document.querySelectorAll('.foto[data-membro-id]:not([data-margot-demo]):not(.a-remover)').forEach((photo) => {
            const person = String(photo.dataset.membroId || '');
            if (person && person !== id) people.add(person);
        });

        return people.size;
    }

    function blocked() {
        return (
            !member() ||
            document.hidden ||
            window.MargotWelcome?.busy ||
            window.MargotDiscoveryTutorial?.busy ||
            window.MargotPermissionUI?.busy ||
            window.MargotLocationRequired?.visible ||
            document.body.hasAttribute('aria-busy') ||
            (window.MargotNativeVersion && window.MargotNativeVersion.getState() !== 'allowed')
        );
    }

    function calm() {
        return !(
            document.querySelector('dialog[open]') ||
            document.querySelector('[data-margot-casa-popup]') ||
            document.body.matches('.perfil-modal-aberta,.perfil-camera-aberta,.heys-abertos,.margot-mini-menu-aberto,.hoje-editor-aberto,.margot-demo') ||
            document.activeElement?.matches('input,textarea,select,[contenteditable="true"]') ||
            (window.AppWebSocket?.isConnected && !window.AppWebSocket.isConnected()) ||
            (window.MargotNoticePacing && !window.MargotNoticePacing.ready('invite'))
        );
    }

    function lead(count) {
        // Fora da descoberta não se sabe quem está perto.
        if (!document.getElementById('gridCanvas') || count >= MAX_NEARBY) {
            return text('Quanto mais amigos na Margot, mais olás.', 'The more friends on Margot, the more hellos.');
        }

        if (count === 0) return text('Ainda não há ninguém por perto.', 'Nobody nearby yet.');
        if (count === 1) return text('Só 1 pessoa por perto.', 'Only 1 person nearby.');
        return text('Só ' + count + ' pessoas por perto.', 'Only ' + count + ' people nearby.');
    }

    function close(reason) {
        if (!host) return;

        const old = host;
        host = null;

        window.MargotNoticePacing?.closed('invite');
        document.documentElement.classList.remove('margot-invite-open');

        if (reason !== 'shared') remember({ dismissedAt: Date.now() });

        old.classList.add('is-leaving');
        old.setAttribute('aria-hidden', 'true');

        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        setTimeout(() => old.remove(), reduced ? 0 : 380);
    }

    async function show(force = false) {
        if (host || opening || !window.MargotInviteCard) return false;

        opening = true;

        let invite = cachedInvite;

        try {
            invite ||= await window.MargotInviteCard.fetchInvite();
            cachedInvite = invite;
        } catch (_) {
            // Sem convite (rede ou servidor), não volta a tentar nesta abertura.
            opening = false;
            saveOpen({ ...currentOpen(), done: true });
            return false;
        }

        opening = false;

        if (!force && (blocked() || !calm())) return false;

        const count = nearby();

        host = document.createElement('div');
        host.className = 'mip';
        host.setAttribute('role', 'dialog');
        host.setAttribute('aria-modal', 'true');
        host.setAttribute('aria-labelledby', 'mip-title');

        host.innerHTML =
            '<button type="button" class="mip-backdrop" tabindex="-1"></button>' +
            '<div class="mip-stage">' +
            '<p class="mip-lead"><span></span><b id="mip-title"></b></p>' +
            '<div class="mip-slot"></div>' +
            '<div class="mip-row"></div>' +
            '<div class="mip-more"><button type="button" data-share-target="copy"></button><button type="button" data-share-target="more"></button></div>' +
            '<p class="mip-status" role="status" aria-live="polite"></p>' +
            '<button type="button" class="mip-close"></button>' +
            '</div>';

        host.querySelector('.mip-lead span').textContent = lead(count);
        host.querySelector('.mip-lead b').textContent = text('Traz os teus amigos para a Margot.', 'Bring your friends to Margot.');
        host.querySelector('.mip-slot').append(window.MargotInviteCard.element(invite));
        host.querySelector('.mip-row').append(window.MargotInviteCard.targets());
        host.querySelector('[data-share-target="copy"]').textContent = text('Copiar ligação', 'Copy link');
        host.querySelector('[data-share-target="more"]').textContent = text('Mais opções', 'More options');
        host.querySelector('.mip-close').textContent = text('Agora não', 'Not now');
        host.querySelector('.mip-backdrop').setAttribute('aria-label', text('Fechar convite', 'Close invitation'));

        const status = host.querySelector('.mip-status');

        host.addEventListener('click', async (event) => {
            if (event.target.closest('.mip-close, .mip-backdrop')) {
                close('dismissed');
                return;
            }

            const button = event.target.closest('[data-share-target]');
            if (!button || button.disabled) return;

            const choice = button.dataset.shareTarget;
            button.disabled = true;
            status.textContent = ['instagram', 'tiktok', 'more'].includes(choice)
                ? text('A preparar o teu cartão…', 'Getting your card ready…')
                : '';
            window.MargotHaptics?.feedback?.('interaction');

            try {
                const result = await window.MargotInviteCard.share(choice, invite);

                if (choice === 'copy') {
                    status.textContent = result?.shared
                        ? text('Ligação copiada. Cola-a onde quiseres.', 'Link copied. Paste it anywhere.')
                        : invite.url;
                    return;
                }

                if (result?.method === 'copy') {
                    status.textContent = text('Convite copiado. Cola-o numa mensagem.', 'Invite copied. Paste it in a message.');
                    return;
                }

                if (result?.shared) {
                    remember({ sharedAt: Date.now() });
                    close('shared');
                } else {
                    status.textContent = '';
                }
            } catch (error) {
                if (error?.name !== 'AbortError') {
                    status.textContent = text(
                        'Não foi possível abrir essa app. Tenta copiar a ligação.',
                        'Couldn’t open that app. Try copying the link.'
                    );
                }
            } finally {
                button.disabled = false;
            }
        });

        host.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') close('dismissed');
        });

        document.body.append(host);
        document.documentElement.classList.add('margot-invite-open');
        window.MargotNoticePacing?.shown('invite');
        const now = Date.now();
        remember({ day: localDay(), count: shownToday() + 1, shownAt: now, shows: [...shows(), now] });
        saveOpen({ ...currentOpen(), done: true });
        window.MargotHaptics?.feedback?.('interaction');

        requestAnimationFrame(() => host?.querySelector('.mic-card')?.focus?.({ preventScroll: true }));

        return true;
    }

    async function tick() {
        if (member() !== owner) {
            owner = member();
            cachedInvite = null;
            close('member');
        }

        if (!member() || host || opening) return;

        const open = currentOpen();
        const now = Date.now();

        if (open.done || now < open.at) return;

        // Só no primeiro minuto depois de abrir; se não houve um momento calmo, fica para a próxima abertura.
        if (now > open.openedAt + WINDOW_MS || !allowedToday()) {
            saveOpen({ ...open, done: true });
            return;
        }

        if (blocked() || !calm()) return;

        await show();
    }

    let hiddenAt = 0;

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            hiddenAt = Date.now();
            return;
        }

        if (hiddenAt && Date.now() - hiddenAt >= NEW_OPEN_AFTER_MS) saveOpen(newOpen());
        hiddenAt = 0;
    });

    document.addEventListener('margot:page-leave', () => close('page'));
    setInterval(tick, 1000);

    window.MargotInvitePrompt = {
        show: () => show(true),
        close: () => close('dismissed'),
        get visible() {
            return Boolean(host);
        }
    };
})();
