/* Indicador de atividade no chat: "…" a escrever, 🎙️ a gravar áudio, 📷 câmara/galeria.
 * Envia o estado próprio pelo WebSocket (chat_typing) e mostra o da outra pessoa.
 * Nada é guardado: o servidor só reencaminha, e o indicador desaparece sozinho. */
(function (window, document) {
    'use strict';

    window.desativarDigitacaoMargot?.();

    const page = document.getElementById('chat-pagina');
    const list = document.getElementById('chat-mensagens');
    const content = document.getElementById('chat-mensagens-conteudo');
    const text = document.getElementById('chat-texto');
    if (!page || !list || !content || !text) return;

    const otherId = String(page.dataset.outroId || '');
    const recording = document.getElementById('chat-recording');
    const camera = document.getElementById('chat-camera');
    const preview = document.getElementById('chat-media-preview');
    const events = new AbortController();
    const on = (target, type, handler, options = {}) =>
        target?.addEventListener(type, handler, { ...options, signal: events.signal });

    const TEXT_IDLE_MS = 5000;
    const CAMERA_MAX_MS = 30000;
    const RESEND_MS = 3000;
    let alive = true;
    let textUntil = 0;
    let cameraUntil = 0;
    let sent = 'stop';
    let sentAt = 0;
    let tick = 0;

    // ---- Estado próprio -------------------------------------------------------------

    function activity(now) {
        if (recording && !recording.hidden) return 'audio';
        if ((camera && camera.open) || (preview && !preview.hidden) || cameraUntil > now) return 'camera';
        if (textUntil > now && text.value.trim()) return 'text';
        return 'stop';
    }

    function publish(force = false) {
        if (!alive || !otherId) return;
        const now = Date.now();
        const current = document.hidden ? 'stop' : activity(now);
        if (current === sent && (current === 'stop' || now - sentAt < RESEND_MS) && !force) return;
        if (current === 'stop' && sent === 'stop') return;
        if (window.AppWebSocket?.isConnected?.()) {
            window.AppWebSocket.send({ type: 'chat_typing', with_member_id: otherId, activity: current });
        }
        sent = current;
        sentAt = now;
    }

    function watch() {
        publish();
        window.clearInterval(tick);
        tick = 0;
        if (sent !== 'stop') tick = window.setInterval(publish, 1000);
    }

    on(text, 'input', () => {
        textUntil = text.value.trim() ? Date.now() + TEXT_IDLE_MS : 0;
        watch();
    });
    on(text, 'blur', () => {
        textUntil = 0;
        watch();
    });
    ['chat-camera-open', 'chat-gallery-open'].forEach((id) => {
        on(document.getElementById(id), 'click', () => {
            cameraUntil = Date.now() + CAMERA_MAX_MS;
            watch();
        });
    });
    // Quando a fotografia ou o vídeo fica pronto (ou a câmara fecha), deixa de valer o prazo.
    const changes = new MutationObserver(() => {
        if ((camera && camera.open) || (preview && !preview.hidden)) cameraUntil = 0;
        if (text.value.trim() === '') textUntil = 0;
        watch();
    });
    [recording, camera, preview].filter(Boolean).forEach((element) =>
        changes.observe(element, { attributes: true, attributeFilter: ['hidden', 'open'] }));
    on(document, 'visibilitychange', () => watch());
    // Enviar: a mensagem chega e o indicador da outra pessoa apaga-se do lado dela.
    on(document.getElementById('chat-form'), 'submit', () => {
        textUntil = 0;
        cameraUntil = 0;
        window.setTimeout(watch, 0);
    });

    // ---- Estado da outra pessoa -----------------------------------------------------

    const LABELS = {
        text: 'A escrever…',
        audio: 'A gravar uma mensagem de voz…',
        camera: 'A tirar uma fotografia ou vídeo…'
    };
    let indicator = null;
    let hideTimer = 0;

    function nearBottom() {
        return list.scrollHeight - list.scrollTop - list.clientHeight < 96;
    }

    function build() {
        const element = document.createElement('div');
        element.className = 'chat-digitando';
        element.setAttribute('role', 'status');
        element.innerHTML = '<div class="chat-digitando-balao" aria-hidden="true">'
            + '<span class="chat-digitando-pontos"><i></i><i></i><i></i></span>'
            + '<span class="chat-digitando-icone"></span></div>'
            + '<span class="chat-digitando-texto"></span>';
        return element;
    }

    function hide() {
        window.clearTimeout(hideTimer);
        if (!indicator) return;
        const leaving = indicator;
        indicator = null;
        leaving.classList.add('a-sair');
        window.setTimeout(() => leaving.remove(), 200);
    }

    function show(kind, ttl) {
        if (!LABELS[kind]) return hide();
        const follow = nearBottom();
        if (!indicator) {
            indicator = build();
            content.after(indicator);
        }
        indicator.dataset.atividade = kind;
        indicator.querySelector('.chat-digitando-icone').textContent = kind === 'audio' ? '🎙️' : kind === 'camera' ? '📷' : '';
        const label = indicator.querySelector('.chat-digitando-texto');
        label.textContent = window.MargotI18n?.t?.(LABELS[kind]) || LABELS[kind];
        if (follow) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(hide, Math.min(Math.max(Number(ttl) || 6000, 1000), 10000));
    }

    on(window, 'app:chat-typing', (event) => {
        const data = event.detail || {};
        if (String(data.from_member_id || '') !== otherId) return;
        if (data.activity === 'stop') hide();
        else show(String(data.activity || ''), data.expires_in_ms);
    });
    on(window, 'app:chat-message', (event) => {
        if (String(event.detail?.message?.emissor_id || '') === otherId) hide();
    });

    function destroy() {
        if (!alive) return;
        // Avisar a outra pessoa antes de sair do chat.
        textUntil = 0;
        cameraUntil = 0;
        if (sent !== 'stop' && window.AppWebSocket?.isConnected?.()) {
            window.AppWebSocket.send({ type: 'chat_typing', with_member_id: otherId, activity: 'stop' });
        }
        alive = false;
        events.abort();
        changes.disconnect();
        window.clearInterval(tick);
        window.clearTimeout(hideTimer);
        indicator?.remove();
        if (window.desativarDigitacaoMargot === destroy) delete window.desativarDigitacaoMargot;
    }

    window.desativarDigitacaoMargot = destroy;
    on(document, 'margot:page-leave', destroy);
    on(window, 'pagehide', destroy);
})(window, document);
