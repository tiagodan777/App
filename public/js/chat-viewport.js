/* iOS com resize=none anima o chat. No browser seguimos o visualViewport. */
window.MargotChatViewport = function (page, list, content) {
    'use strict';

    const cap = window.Capacitor;
    const native = Boolean(cap?.isNativePlatform?.());
    const ios = native && cap?.getPlatform?.() === 'ios';
    const visual = window.visualViewport;
    const reduced = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
    ).matches;

    function plugin(name) {
        if (!native) return null;
        if (cap.isPluginAvailable && !cap.isPluginAvailable(name)) return null;
        return cap.Plugins?.[name]
            || cap.registerPlugin?.(name)
            || null;
    }

    const keyboard = plugin('Keyboard');
    const overlay = ios && Boolean(keyboard);
    const handles = [];
    const removers = [];

    let alive = true;
    let pinned = true;
    let userMoved = false;
    let frame = 0;
    let keyboardHeight = 0;
    let fullHeight = window.innerHeight;
    let keyboardPhase = 'closed';
    let rotating = false;
    const composer = page.querySelector('.chat-form');

    function on(target, name, handler, options) {
        target?.addEventListener(name, handler, options);

        removers.push(() => {
            target?.removeEventListener(name, handler, options);
        });
    }

    function schedule() {
        if (!alive || frame) return;
        frame = requestAnimationFrame(() => update());
    }

    // Teclado do iOS: o tamanho final entra logo e só se anima transform.
    // Animar a altura recalculava o layout das mensagens em cada frame.
    const slideTiming = { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' };
    let slides = [];

    function endSlide() {
        slides.forEach((animation) => animation.cancel());
        slides = [];
        if (list.style.marginTop) {
            list.style.removeProperty('margin-top');
            alignBottom();
        }
    }

    // Desliza a lista inteira (não o conteúdo dentro dela): se fosse o conteúdo,
    // as últimas mensagens ficavam cortadas pelo fundo da lista já encolhida.
    // Ao abrir, a lista estica-se por baixo do cabeçalho durante o deslize,
    // para o topo não abrir um vazio.
    function slide(from) {
        if (reduced || !composer?.animate || Math.abs(from) < 1) return;
        if (from > 0) {
            list.style.marginTop = -from.toFixed(1) + 'px';
            alignBottom();
        }
        const frames = [
            { transform: `translate3d(0,${from.toFixed(1)}px,0)` },
            { transform: 'translate3d(0,0,0)' }
        ];
        const own = [list.animate(frames, slideTiming), composer.animate(frames, slideTiming)];
        slides = own;
        own[0].finished.then(() => { if (slides === own) endSlide(); }).catch(() => {});
    }

    function update(animated = false) {
        frame = 0;
        if (!alive) return;

        const visible = visual?.height || window.innerHeight;
        const top = visual?.offsetTop || 0;

        if (overlay) {
            // O WebView fica inteiro: a página encolhe para cima do teclado.
            // A posição visível antes da mudança já inclui um deslize a meio.
            const before = animated && composer ? composer.getBoundingClientRect().top : 0;
            endSlide();
            page.style.height = Math.max(0, fullHeight - keyboardHeight) + 'px';
            page.style.top = '0px';
            page.classList.toggle('chat-keyboard-open', keyboardHeight > 0);
            alignBottom();
            if (animated && composer) slide(before - composer.getBoundingClientRect().top);
            return;
        } else {
            if (keyboardPhase === 'closed') fullHeight = Math.max(window.innerHeight, visible);
            // No Android com resize o viewport já exclui a área do teclado.
            const height = keyboardPhase === 'open' && keyboardHeight && visible > fullHeight - 80
                ? Math.min(visible, fullHeight - keyboardHeight)
                : visible;
            page.style.height = Math.max(0, height) + 'px';
            page.style.top = top + 'px';
        }

        page.classList.toggle('chat-keyboard-open',
            keyboardHeight > 0 || (!overlay && visible < fullHeight - 80));
        alignBottom();
    }

    // ResizeObserver corre antes da pintura. Adiar a correção para o frame
    // seguinte deixava a última mensagem atrás do compositor durante a subida.
    function alignBottom() {
        if (!alive || !pinned) return;
        const end = Math.max(0, list.scrollHeight - list.clientHeight);
        if (Math.abs(list.scrollTop - end) > 0.5) list.scrollTop = end;
    }

    function reveal() {
        update();
        list.classList.remove('chat-mensagens-a-preparar');
        list.setAttribute('aria-busy', 'false');
    }

    function bottom(smooth = false) {
        if (!alive) return;

        pinned = true;
        userMoved = false;

        if (smooth && !reduced && !keyboardHeight) {
            list.scrollTo({
                top: list.scrollHeight,
                behavior: 'smooth'
            });
        } else {
            schedule();
        }
    }

    function userScroll() {
        userMoved = true;
        pinned = false;
    }

    function scrolled() {
        if (!userMoved) return;

        pinned = (
            list.scrollHeight
            - list.clientHeight
            - list.scrollTop
        ) < 80;
    }

    function insert(article, own) {
        const follow = pinned || own;

        content.append(article);

        if (!reduced) {
            article.animate?.(
                [
                    {
                        opacity: 0,
                        transform: 'translateY(8px)'
                    },
                    {
                        opacity: 1,
                        transform: 'none'
                    }
                ],
                {
                    duration: 180,
                    easing: 'ease-out'
                }
            );
        }

        if (follow) bottom();
    }

    const observer = new ResizeObserver(alignBottom);

    observer.observe(content);
    observer.observe(list);

    on(list, 'scroll', scrolled, { passive: true });
    on(list, 'wheel', userScroll, { passive: true });
    on(list, 'touchmove', userScroll, { passive: true });

    if (!overlay) {
        on(visual, 'resize', schedule);
        on(visual, 'scroll', schedule);
    }
    on(window, 'resize', () => {
        if (keyboardPhase === 'closed' || rotating) {
            fullHeight = window.innerHeight;
        }
        rotating = false;
        schedule();
    });
    on(window, 'orientationchange', () => {
        // Espera o resize com as dimensões da nova orientação.
        rotating = true;
    });
    on(document, 'margot:page-ready', () => {
        cancelAnimationFrame(frame);
        reveal();
    });

    if (keyboard) {
        if (ios) {
            keyboard.setScroll?.({ isDisabled: true }).catch(() => {});
            keyboard.setAccessoryBarVisible({
                isVisible: false
            }).catch(() => {});
        }

        for (const [name, phase] of [
            ['keyboardWillShow', 'opening'],
            ['keyboardDidShow', 'open'],
            ['keyboardWillHide', 'closing'],
            ['keyboardDidHide', 'closed']
        ]) {
            Promise.resolve(
                keyboard.addListener(name, (info) => {
                    if (!alive) return;
                    const show = phase === 'opening' || phase === 'open';
                    // DidShow pode reportar outra altura (barra de sugestões).
                    // Só WillShow define o destino de uma animação já iniciada.
                    if (overlay && ((phase === 'open' && keyboardPhase === 'closing')
                        || (phase === 'closed' && keyboardPhase === 'opening'))) return;
                    if (overlay && phase === 'open' && keyboardHeight > 0) {
                        keyboardPhase = phase;
                        return;
                    }
                    if (show && keyboardPhase === 'closed') {
                        fullHeight = Math.max(fullHeight, window.innerHeight);
                    }
                    keyboardPhase = phase;
                    keyboardHeight = show ? Number(info?.keyboardHeight) || keyboardHeight : 0;
                    if (overlay) {
                        cancelAnimationFrame(frame);
                        update(phase === 'opening' || phase === 'closing');
                    } else {
                        schedule();
                    }
                })
            ).then((handle) => {
                if (alive) {
                    handles.push(handle);
                } else {
                    handle.remove();
                }
            }).catch(() => {});
        }
    }

    reveal();

    return {
        insert,
        bottom,

        destroy() {
            if (!alive) return;

            alive = false;

            cancelAnimationFrame(frame);
            observer.disconnect();

            removers.forEach((remove) => remove());
            handles.forEach((handle) => handle.remove());

            if (overlay) {
                keyboard.setScroll?.({ isDisabled: false }).catch(() => {});
                keyboard.setAccessoryBarVisible({
                    isVisible: true
                }).catch(() => {});
            }
        }
    };
};