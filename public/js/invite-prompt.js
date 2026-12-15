(() => {
    'use strict';

    // Convite na descoberta: num momento aleatório entre 1 e 3 minutos de uso, se houver menos de
    // 5 pessoas por perto, escurece e desfoca o fundo e mostra o cartão de convite da Margot.
    // No máximo uma vez por dia; depois de partilhar, descansa 7 dias.
    if (window.MargotInvitePrompt) return;

    const MAX_NEARBY = 5;
    const FIRST_MS = 60000;
    const LAST_MS = 180000;
    const GIVE_UP_MS = 360000;
    const REST_AFTER_SHARE = 7 * 86400000;

    const text = (pt, en) =>
        window.MargotI18n?.language === 'en' ? en : pt;

    const member = () => String(window.membroId || '');

    let used = 0;
    let lastTick = Date.now();
    let target = FIRST_MS + Math.random() * (LAST_MS - FIRST_MS);
    let done = false;
    let host = null;
    let opening = false;
    let owner = member();
    let cachedInvite = null;

    function localDay() {
        const now = new Date();
        return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    }

    const key = () => 'margot-invite-prompt-v1:' + member();

    function record() {
        try {
            const saved = JSON.parse(localStorage.getItem(key()) || 'null');
            return saved && typeof saved === 'object' ? saved : {};
        } catch (_) {
            return {};
        }
    }

    function remember(change) {
        try {
            localStorage.setItem(key(), JSON.stringify({ ...record(), ...change }));
        } catch (_) {}
    }

    function allowedToday() {
        const saved = record();

        if (Number(saved.sharedAt) && Date.now() - Number(saved.sharedAt) < REST_AFTER_SHARE) return false;

        return saved.day !== localDay();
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
            !document.getElementById('gridCanvas') ||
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
            // Sem convite (rede ou servidor), não volta a tentar nesta sessão.
            opening = false;
            done = true;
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
        remember({ day: localDay(), shownAt: Date.now() });
        window.MargotHaptics?.feedback?.('interaction');

        requestAnimationFrame(() => host?.querySelector('.mic-card')?.focus?.({ preventScroll: true }));

        return true;
    }

    async function tick() {
        const now = Date.now();
        const delta = Math.min(now - lastTick, 2000);
        lastTick = now;

        if (member() !== owner) {
            owner = member();
            used = 0;
            done = false;
            target = FIRST_MS + Math.random() * (LAST_MS - FIRST_MS);
            cachedInvite = null;
            close('member');
        }

        if (done || host || opening) return;
        if (blocked()) return;

        // Só conta o tempo em que a pessoa está mesmo a usar a descoberta.
        used += delta;

        if (used < target) return;

        if (used > GIVE_UP_MS || !allowedToday()) {
            done = true;
            return;
        }

        if (nearby() >= MAX_NEARBY || !calm()) return;

        if (await show()) done = true;
    }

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
