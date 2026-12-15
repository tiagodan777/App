(() => {
    'use strict';

    // Ecrã que diz claramente que a Margot não funciona sem localização.
    // Só mostra e esconde; quem decide quando é location-onboarding.js, com o estado nativo.
    if (window.MargotLocationRequired) return;

    const text = (pt, en) =>
        window.MargotI18n?.language === 'en' ? en : pt;

    let host;
    let current = '';
    let busy = false;

    function photo() {
        const source = document.querySelector('script[data-photo][src*="welcome-onboarding"]');
        const fallback = new URL('/imagens/fotos-perfil/default.webp', location.href).href;

        try {
            const url = new URL(source?.dataset.photo || fallback, location.href);
            return url.origin === location.origin ? url.href : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function copy(kind, ios) {
        if (kind === 'pending') {
            return {
                kicker: text('Falta um passo', 'One step left'),
                title: text('Sem localização, a Margot não funciona.', 'Margot doesn’t work without location.'),
                body: text(
                    'Para veres quem está a menos de 100 m (e para te verem a ti), autoriza a localização.',
                    'To see who is less than 100 m away (and to be seen), allow location.'
                ),
                steps: [],
                action: text('Ativar localização', 'Turn on location')
            };
        }

        if (kind === 'disabled') {
            return {
                kicker: text('Localização desligada na Margot', 'Location off in Margot'),
                title: text('Sem localização, a Margot não funciona.', 'Margot doesn’t work without location.'),
                body: text(
                    'Desligaste a localização nas preferências da Margot. Assim, não vês quem está perto e ninguém te vê.',
                    'You turned location off in Margot preferences, so you can’t see who is nearby and nobody can see you.'
                ),
                steps: [],
                action: text('Ligar localização', 'Turn location on')
            };
        }

        if (kind === 'services') {
            return {
                kicker: text('Localização do telemóvel desligada', 'Phone location is off'),
                title: text('Sem localização, a Margot não funciona.', 'Margot doesn’t work without location.'),
                body: text(
                    'A localização do telemóvel está desligada. Sem ela, não vês quem está perto e ninguém te vê.',
                    'Your phone’s location is off. Without it, you can’t see who is nearby and nobody can see you.'
                ),
                steps: ios
                    ? [
                        text('Abre as Definições', 'Open Settings'),
                        text('Privacidade e segurança → Serviços de localização', 'Privacy & Security → Location Services'),
                        text('Liga os Serviços de localização', 'Turn Location Services on')
                    ]
                    : [
                        text('Abre as definições de localização', 'Open location settings'),
                        text('Liga «Usar localização»', 'Turn on “Use location”')
                    ],
                action: text('Abrir Definições', 'Open Settings')
            };
        }

        return {
            kicker: text('Localização não autorizada', 'Location not allowed'),
            title: text('Sem localização, a Margot não funciona.', 'Margot doesn’t work without location.'),
            body: text(
                'Não conseguimos mostrar-te quem está a menos de 100 m, e ninguém te encontra.',
                'We can’t show you who is less than 100 m away, and nobody can find you.'
            ),
            steps: ios
                ? [
                    text('Abre as Definições da Margot', 'Open Margot Settings'),
                    text('Toca em «Localização»', 'Tap “Location”'),
                    text('Escolhe «Sempre»', 'Choose “Always”')
                ]
                : [
                    text('Abre as definições da Margot', 'Open Margot settings'),
                    text('Toca em «Permissões» → «Localização»', 'Tap “Permissions” → “Location”'),
                    text('Escolhe «Permitir sempre» e liga «Usar localização exata»', 'Choose “Allow all the time” and turn on “Use precise location”')
                ],
            action: text('Abrir Definições', 'Open Settings')
        };
    }

    function build() {
        host = document.createElement('section');
        host.id = 'margot-location-required';
        host.className = 'margot-location-required';
        host.setAttribute('role', 'dialog');
        host.setAttribute('aria-modal', 'false');
        host.setAttribute('aria-labelledby', 'mlr-title');
        host.setAttribute('aria-describedby', 'mlr-text');

        host.innerHTML =
            '<div class="mlr-card">' +
            '<div class="mlr-art" aria-hidden="true">' +
            '<span class="mlr-ring"></span><span class="mlr-ring"></span>' +
            '<span class="mlr-ghost g1">?</span><span class="mlr-ghost g2">?</span><span class="mlr-ghost g3">?</span>' +
            '<img class="mlr-me" alt="">' +
            '<span class="mlr-pin"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 10.4-4.1"/><path d="M17.7 8.6c.2.5.3 1 .3 1.4 0 2.6-1.4 5.2-3 7.2"/>' +
            '<circle cx="12" cy="10" r="2"/><path d="M4 4l16 16"/></svg></span>' +
            '</div>' +
            '<p class="mlr-kicker"></p>' +
            '<h2 id="mlr-title"></h2>' +
            '<p class="mlr-text" id="mlr-text"></p>' +
            '<ol class="mlr-steps"></ol>' +
            '<button type="button" class="mlr-action"></button>' +
            '<p class="mlr-foot" role="status"></p>' +
            '</div>';

        const image = host.querySelector('.mlr-me');
        image.onerror = () => {
            image.onerror = null;
            image.removeAttribute('src');
        };
        image.src = photo();

        document.body.append(host);
    }

    function show({ kind, ios, onAction }) {
        if (!host) build();

        const content = copy(kind, ios);
        const changed = current !== kind || host.hidden;

        current = kind;

        if (changed) {
            host.querySelector('.mlr-kicker').textContent = content.kicker;
            host.querySelector('h2').textContent = content.title;
            host.querySelector('.mlr-text').textContent = content.body;

            const steps = host.querySelector('.mlr-steps');
            steps.replaceChildren();
            steps.hidden = content.steps.length === 0;

            content.steps.forEach((label, index) => {
                const item = document.createElement('li');
                const number = document.createElement('b');
                number.textContent = String(index + 1);
                item.append(number, document.createTextNode(label));
                steps.append(item);
            });

            const foot = host.querySelector('.mlr-foot');
            foot.removeAttribute('data-error');
            foot.textContent = text(
                'As tuas mensagens e o teu perfil continuam no menu.',
                'Your messages and profile are still in the menu.'
            );
        }

        const button = host.querySelector('.mlr-action');
        button.textContent = content.action;
        button.disabled = busy;

        button.onclick = async () => {
            if (busy) return;

            busy = true;
            button.disabled = true;
            window.MargotHaptics?.feedback?.('interaction');

            try {
                await onAction?.();
            } catch (_) {
                const foot = host?.querySelector('.mlr-foot');

                if (foot) {
                    foot.setAttribute('data-error', '');
                    foot.textContent = ios
                        ? text('Abre Definições → Margot → Localização.', 'Open Settings → Margot → Location.')
                        : text('Abre as definições do telemóvel → Apps → Margot → Permissões → Localização.', 'Open phone settings → Apps → Margot → Permissions → Location.');
                }
            } finally {
                busy = false;
                if (host) host.querySelector('.mlr-action').disabled = false;
            }
        };

        host.hidden = false;
        document.documentElement.classList.add('margot-location-required');
    }

    function hide() {
        current = '';
        document.documentElement.classList.remove('margot-location-required');

        if (host) host.hidden = true;
    }

    window.MargotLocationRequired = {
        show,
        hide,
        get visible() {
            return Boolean(host && !host.hidden);
        },
        get kind() {
            return current;
        }
    };
})();
