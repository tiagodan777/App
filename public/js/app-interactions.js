(function (window, document) {
    'use strict';

    if (window.MargotInteractionGuard) return;

    window.MargotInteractionGuard = true;

    const plugin = name =>
        window.Capacitor?.Plugins?.[name] ||
        window.Capacitor?.registerPlugin?.(name);

    const native = () =>
        Boolean(window.Capacitor?.isNativePlatform?.());

    const form = () =>
        document.getElementById('create-account-form');

    let observer;
    let observedForm;
    let direction = 1;
    let lastHaptic = 0;

    function isTextControl(event) {
        const target =
            event.composedPath?.()[0] ||
            event.target;

        const element =
            target instanceof Element
                ? target
                : target?.parentElement;

        return Boolean(
            element &&
            (
                element.isContentEditable ||
                element.closest('input, textarea, select')
            )
        );
    }

    for (const name of [
        'contextmenu',
        'selectstart',
        'dragstart'
    ]) {
        document.addEventListener(
            name,
            event => {
                if (!isTextControl(event)) {
                    event.preventDefault();
                }
            },
            {
                capture: true,
                passive: false
            }
        );
    }

    function hideAccessory() {
        if (
            !form() ||
            !native() ||
            window.Capacitor.getPlatform() !== 'ios'
        ) {
            return;
        }

        try {
            Promise.resolve(
                plugin('Keyboard')?.setAccessoryBarVisible({
                    isVisible: false
                })
            ).catch(() => {});
        } catch (_) {}
    }

    function animateStep(element) {
        if (
            !element?.animate ||
            window.matchMedia(
                '(prefers-reduced-motion: reduce)'
            ).matches
        ) {
            return;
        }

        /*
         * Substitui a entrada curta aplicada pelo controlador
         * existente, sem duplicá-la.
         */
        element.getAnimations().forEach(animation => {
            animation.cancel();
        });

        const animation = element.animate(
            [
                {
                    opacity: 0,
                    filter: 'blur(5px)',
                    transform:
                        `translate3d(${direction * 24}px,8px,0) scale(.985)`
                },
                {
                    opacity: 1,
                    filter: 'blur(0)',
                    transform:
                        'translate3d(0,0,0) scale(1)'
                }
            ],
            {
                duration: 380,
                easing: 'cubic-bezier(.2,.8,.2,1)'
            }
        );

        animation.finished.catch(() => {});
    }

    function setup() {
        const current = form();

        hideAccessory();

        if (current === observedForm) return;

        observer?.disconnect();

        observedForm = current;

        if (!current) return;

        observer = new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (
                        node instanceof Element &&
                        node.parentElement === current &&
                        node.tagName === 'DIV'
                    ) {
                        animateStep(node);
                    }
                }
            }

            hideAccessory();
        });

        observer.observe(current, {
            childList: true
        });
    }

    document.addEventListener(
        'click',
        event => {
            const link = event.target.closest?.(
                '#create-account-form [data-etapa]'
            );

            if (
                !link ||
                link.getAttribute('aria-disabled') === 'true'
            ) {
                return;
            }

            const current = form()?.querySelector('div[id]');

            const templates =
                document.getElementById(
                    'create-account-campos-cache'
                )?.content;

            const steps = templates
                ? Array.from(
                    templates.querySelectorAll('div[id]')
                ).map(node => '#' + node.id)
                : [];

            direction =
                steps.indexOf(link.dataset.etapa) <
                steps.indexOf('#' + current?.id)
                    ? -1
                    : 1;

            if (
                !native() ||
                Date.now() - lastHaptic < 140
            ) {
                return;
            }

            lastHaptic = Date.now();

            function fallback() {
                try { navigator.vibrate?.(18); } catch (_) {}
            }
            try {
                if (!window.Capacitor.isPluginAvailable?.('MargotHaptics')) {
                    fallback();
                    return;
                }
                // O tipo mantém compatibilidade; a nova build usa o perfil de navegação.
                Promise.resolve(
                    plugin('MargotHaptics')?.play({
                        type: 'heySent',
                        profile: 'navigation'
                    })
                ).catch(fallback);
            } catch (_) { fallback(); }
        },
        true
    );

    document.addEventListener(
        'focusin',
        hideAccessory
    );

    window.addEventListener(
        'keyboardWillShow',
        hideAccessory
    );

    window.addEventListener(
        'keyboardDidShow',
        hideAccessory
    );

    document.addEventListener(
        'margot:page-ready',
        setup
    );

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            setup,
            { once: true }
        );
    } else {
        setup();
    }
})(window, document);

/*
 * Menu principal em Liquid Glass.
 * Em repouso, uma pastilha marca o separador escolhido. Ao premir aparece uma lente
 * de vidro que amplia os ícones; a deslizar, segue o dedo, vibra em cada separador
 * e só navega ao largar. Um toque simples continua a ser o clique normal do link.
 */
(() => {
    'use strict';
    if (window.MargotMenuMotion) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let bar = null, lens = null, copy = null, observer = null, resize = null;
    let frame = 0, copyFrame = 0, collapseTimer = 0, motionUntil = 0;
    let touch = null, swallowClickUntil = 0, dispatching = false;

    const items = () => Array.from(bar?.children || []).filter(item => item !== lens);
    const tabs = () => Array.from(bar?.querySelectorAll(':scope > li > a[href]') || []);
    const current = () => bar?.querySelector(':scope > li > a[aria-current="page"], :scope > li > a.active') || null;
    const center = element => element.offsetLeft + element.offsetWidth / 2;
    // offsetLeft do <a> é relativo ao <li>; tudo aqui está em coordenadas da barra.
    const tabCenter = link => link.parentElement.offsetLeft + center(link);
    const set = (name, value) => bar.style.setProperty(name, value);
    const haptic = () => { try { window.MargotHaptics?.feedback?.('interaction'); } catch (_) {} };

    function updateSelection() {
        frame = 0;
        if (!bar) return;
        const link = current();
        if (!link || !link.offsetWidth) {
            bar.dataset.menuReady = 'false';
            return;
        }
        const inset = Math.min(4, link.offsetWidth / 10);
        set('--menu-choice-x', (link.parentElement.offsetLeft + link.offsetLeft + inset) + 'px');
        set('--menu-choice-width', (link.offsetWidth - inset * 2) + 'px');
        set('--menu-choice-height', link.offsetHeight + 'px');
        bar.dataset.menuReady = 'true';
    }
    function schedule() {
        if (!frame) frame = requestAnimationFrame(updateSelection);
    }

    // A lente mostra uma cópia da barra, ampliada e pintada; sem ids nem foco.
    function buildCopy() {
        copyFrame = 0;
        if (!bar || !copy) return;
        const clones = items().map(source => {
            const clone = source.cloneNode(true);
            const sourceImages = source.querySelectorAll('img');
            clone.querySelectorAll('img').forEach((image, index) => {
                const original = sourceImages[index];
                if (original && getComputedStyle(original).display === 'none') return image.remove();
                if (!image.classList.contains('menu-icone')) {
                    image.classList.add('menu-icone');
                    image.style.setProperty('--menu-icone', `url("${image.src}")`);
                }
            });
            clone.querySelectorAll('.texto-apenas-leitor').forEach(element => element.remove());
            [clone, ...clone.querySelectorAll('*')].forEach(element => {
                element.removeAttribute('id');
                element.removeAttribute('aria-current');
                element.removeAttribute('aria-label');
                element.removeAttribute('aria-pressed');
                element.removeAttribute('title');
                if (element.matches('a, button')) element.tabIndex = -1;
            });
            return clone;
        });
        copy.replaceChildren(...clones);
    }
    function scheduleCopy() {
        if (!copyFrame) copyFrame = requestAnimationFrame(buildCopy);
    }

    function placeLens(x) {
        const list = items();
        if (!list.length) return;
        const width = Math.round(list[0].offsetWidth * 1.32);
        const height = bar.clientHeight + 18;
        const left = x - width / 2;
        set('--menu-lente-w', width + 'px');
        set('--menu-lente-h', height + 'px');
        set('--menu-lente-x', left + 'px');
        set('--menu-lente-cx', -left + 'px');
        set('--menu-lente-cy', (height - bar.clientHeight) / 2 + 'px');
        set('--menu-lente-bw', bar.clientWidth + 'px');
        set('--menu-lente-bh', bar.clientHeight + 'px');
        set('--menu-lente-ox', x + 'px');
        list.forEach(item => {
            item.style.setProperty('--menu-lente-l', (left - item.offsetLeft) + 'px');
            item.style.setProperty('--menu-lente-r', (left + width - item.offsetLeft) + 'px');
        });
    }
    function nearest(x) {
        let best = null, distance = Infinity;
        tabs().forEach(link => {
            const d = Math.abs(tabCenter(link) - x);
            if (d < distance) { distance = d; best = link; }
        });
        return best;
    }
    function barX(event) {
        const bounds = bar.getBoundingClientRect();
        return (event.clientX - bounds.left) * (bar.offsetWidth / (bounds.width || 1));
    }
    // Elástico nas pontas, como nos menus da Apple.
    function limit(x) {
        const list = items();
        const first = center(list[0]), last = center(list[list.length - 1]);
        if (x < first) return first - Math.sqrt(first - x) * 3;
        if (x > last) return last + Math.sqrt(x - last) * 3;
        return x;
    }
    function showLens(x) {
        clearTimeout(collapseTimer);
        if (copyFrame) { cancelAnimationFrame(copyFrame); buildCopy(); }
        if (bar.dataset.menuLens !== 'true') {
            const selected = current();
            // A lente nasce no separador escolhido e vai até ao dedo.
            if (selected) placeLens(tabCenter(selected));
            void lens.offsetWidth;
            bar.dataset.menuLens = 'true';
        }
        placeLens(x);
    }
    function hideLens(link) {
        if (!bar) return;
        delete bar.dataset.menuDragging;
        if (link) placeLens(tabCenter(link));
        motionUntil = performance.now() + 420;
        clearTimeout(collapseTimer);
        // A lente encaixa e só depois encolhe para a pastilha.
        collapseTimer = setTimeout(() => {
            if (bar && !touch) delete bar.dataset.menuLens;
        }, reduced.matches ? 0 : 170);
    }

    function start(event) {
        if (!bar || !event.isPrimary || event.button !== 0) return;
        if (event.target?.closest?.('#menuPrincipal > nav > ul') !== bar) return;
        if (bar.dataset.menuLens === 'true' && touch) end(true);
        swallowClickUntil = 0;
        window.MargotNavigation?.finishAnimation?.();
        const control = event.target.closest('a[href], .menu-principal-botao');
        const eye = Boolean(control && !control.matches('a[href]'));
        const x = barX(event);
        const link = control?.matches('a[href]') ? control : nearest(x);
        touch = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, eye, link, dragging: false };
        // O olho é um botão: só um deslize o transforma em lente.
        if (eye || !link) return;
        showLens(tabCenter(link));
        if (link !== current()) haptic();
    }
    function move(event) {
        if (!touch || event.pointerId !== touch.pointerId) return;
        if (!touch.dragging) {
            const dx = event.clientX - touch.x, dy = event.clientY - touch.y;
            if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) return end(true);
            if (Math.abs(dx) < 6) return;
            touch.dragging = true;
            try { bar.setPointerCapture(event.pointerId); } catch (_) {}
            bar.dataset.menuDragging = 'true';
        }
        const x = limit(barX(event));
        showLens(x);
        const link = nearest(x);
        if (link && link !== touch.link) {
            touch.link = link;
            haptic();
        }
    }
    function end(cancelled) {
        const finished = touch;
        touch = null;
        if (!finished || !bar) return;
        try { bar.releasePointerCapture(finished.pointerId); } catch (_) {}
        if (finished.eye && !finished.dragging) return;
        if (cancelled) {
            hideLens(current());
            return;
        }
        const link = finished.link;
        hideLens(link);
        if (!finished.dragging) return; // o clique normal do link trata da navegação
        // O clique que o browser gera a seguir ao deslize não conta.
        swallowClickUntil = performance.now() + 450;
        if (link && link !== current()) {
            dispatching = true;
            try {
                link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1 }));
            } finally {
                dispatching = false;
            }
        }
    }

    function setup() {
        const next = document.querySelector('#menuPrincipal > nav > ul');
        if (!next || next === bar) return;
        observer?.disconnect();
        resize?.disconnect();
        bar = next;
        bar.dataset.menuMotion = 'true';
        lens = bar.querySelector(':scope > li.menu-lente');
        if (!lens) {
            lens = document.createElement('li');
            lens.className = 'menu-lente';
            lens.setAttribute('role', 'presentation');
            lens.setAttribute('aria-hidden', 'true');
            copy = document.createElement('ul');
            copy.className = 'menu-lente-itens';
            copy.inert = true;
            lens.append(copy);
            bar.append(lens);
        } else {
            copy = lens.querySelector('.menu-lente-itens');
        }
        observer = new MutationObserver(records => {
            if (records.every(record => lens.contains(record.target))) return;
            schedule();
            scheduleCopy();
        });
        observer.observe(bar, {
            subtree: true, childList: true, characterData: true, attributes: true,
            attributeFilter: ['class', 'aria-current', 'data-invisivel', 'aria-pressed', 'hidden']
        });
        if (window.ResizeObserver) {
            resize = new ResizeObserver(schedule);
            resize.observe(bar);
        }
        buildCopy();
        schedule();
    }
    function reset() {
        touch = null;
        motionUntil = 0;
        clearTimeout(collapseTimer);
        if (bar) {
            delete bar.dataset.menuLens;
            delete bar.dataset.menuDragging;
        }
    }

    window.addEventListener('click', event => {
        if (dispatching || performance.now() > swallowClickUntil) return;
        if (!event.target?.closest?.('#menuPrincipal')) return;
        swallowClickUntil = 0;
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);
    document.addEventListener('pointerdown', start, { capture: true, passive: true });
    document.addEventListener('pointermove', move, { capture: true, passive: true });
    document.addEventListener('pointerup', event => {
        if (touch && event.pointerId === touch.pointerId) end(false);
    }, { capture: true, passive: true });
    document.addEventListener('pointercancel', event => {
        if (touch && event.pointerId === touch.pointerId) end(true);
    }, { capture: true, passive: true });
    reduced.addEventListener?.('change', reset);
    document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
    window.addEventListener('pagehide', reset);
    window.addEventListener('resize', schedule, { passive: true });
    document.addEventListener('margot:page-ready', () => { setup(); schedule(); });
    window.MargotMenuMotion = {
        isAnimating: () => Boolean(touch) || bar?.dataset.menuLens === 'true' || performance.now() < motionUntil,
        isDragging: () => Boolean(touch?.dragging)
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup, { once: true });
    else setup();
})();
