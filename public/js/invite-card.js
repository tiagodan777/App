(() => {
    'use strict';

    // Cartão de convite da Margot: o mesmo desenho no aviso da descoberta e na página /invite.
    // Gera também a imagem para partilhar (formato story) e abre cada app de partilha.
    if (window.MargotInviteCard) return;

    const script = document.currentScript;
    const base = new URL('../', script?.src || location.href);

    const text = (pt, en) =>
        window.MargotI18n?.language === 'en' ? en : pt;

    const cap = () => window.Capacitor;
    const native = () => Boolean(cap()?.isNativePlatform?.());
    const platform = () => String(cap()?.getPlatform?.() || 'web').toLowerCase();
    const inviteUrl = /^https:\/\/go\.margot-app\.com\/invite\/[a-f0-9]{16}$/;

    let qrLoading;

    function loadQr() {
        if (window.qrcodegen) return Promise.resolve(window.qrcodegen);

        qrLoading ||= new Promise((resolve, reject) => {
            const tag = document.createElement('script');
            tag.src = new URL('js/vendor/qrcodegen.js', base).href;
            tag.onload = () => window.qrcodegen ? resolve(window.qrcodegen) : reject(new Error('QR'));
            tag.onerror = () => reject(new Error('QR'));
            document.head.append(tag);
        }).catch((error) => {
            qrLoading = null;
            throw error;
        });

        return qrLoading;
    }

    function qrModules(url) {
        const qr = window.qrcodegen.QrCode.encodeText(url, window.qrcodegen.QrCode.Ecc.MEDIUM);
        return qr;
    }

    function qrSvg(url) {
        const qr = qrModules(url);
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        const path = document.createElementNS(ns, 'path');
        const modules = [];

        svg.setAttribute('viewBox', `0 0 ${qr.size + 4} ${qr.size + 4}`);
        svg.setAttribute('shape-rendering', 'crispEdges');
        svg.setAttribute('aria-hidden', 'true');

        for (let y = 0; y < qr.size; y++) {
            for (let x = 0; x < qr.size; x++) {
                if (qr.getModule(x, y)) modules.push(`M${x + 2},${y + 2}h1v1h-1z`);
            }
        }

        path.setAttribute('d', modules.join(''));
        path.setAttribute('fill', '#17131a');
        svg.append(path);

        return svg;
    }

    function message(invite) {
        return text(
            'Vem para a Margot 👋 Vê quem está a menos de 100 m e diz olá. Usa o meu convite: ',
            'Join me on Margot 👋 See who’s less than 100 m away and say hello. Use my invite: '
        ) + invite.url;
    }

    async function fetchInvite() {
        const response = await fetch(new URL('invite?formato=json', base).href, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
        });

        if (!response.ok) throw new Error('Convite indisponível');

        const data = await response.json();

        if (!inviteUrl.test(String(data?.url || ''))) throw new Error('Convite inválido');

        return {
            url: data.url,
            code: String(data.code || ''),
            count: Number(data.count) || 0,
            name: String(data.name || '').slice(0, 40),
            photo: String(data.photo || '')
        };
    }

    function samePhoto(src) {
        try {
            const url = new URL(src || 'imagens/fotos-perfil/default.webp', base);
            return url.origin === location.origin ? url.href : '';
        } catch (_) {
            return '';
        }
    }

    // Cartão em HTML (aviso e página de convites).
    function element(invite) {
        const card = document.createElement('article');
        card.className = 'mic-card';
        card.tabIndex = -1;
        card.setAttribute('aria-label', text('Convite para a Margot', 'Invitation to Margot'));

        card.innerHTML =
            '<span class="mic-rings" aria-hidden="true"><i></i><i></i><i></i></span>' +
            '<span class="mic-shine" aria-hidden="true"></span>' +
            '<header class="mic-top"><span class="mic-kicker"></span><span class="mic-brand">Margot</span></header>' +
            '<p class="mic-title"></p>' +
            '<div class="mic-from"><img alt=""><span><small></small><b></b></span></div>' +
            '<div class="mic-stub"><div class="mic-code"><small></small><b></b><em>margot-app.com</em></div>' +
            '<div class="mic-qr" aria-hidden="true"></div></div>';

        card.querySelector('.mic-kicker').textContent = text('Convite', 'Invitation');

        const title = card.querySelector('.mic-title');
        title.append(
            document.createTextNode(text('Um olá', 'One hello')),
            document.createElement('br'),
            document.createTextNode(text('leva a outro.', 'leads to another.'))
        );

        const photo = card.querySelector('.mic-from img');
        const src = samePhoto(invite.photo);

        if (src) photo.src = src;
        photo.onerror = () => { photo.onerror = null; photo.removeAttribute('src'); };

        card.querySelector('.mic-from small').textContent = text('Convite de', 'From');
        card.querySelector('.mic-from b').textContent = invite.name || text('um amigo', 'a friend');
        card.querySelector('.mic-code small').textContent = text('Código de convite', 'Invite code');
        card.querySelector('.mic-code b').textContent = invite.code;

        const qr = card.querySelector('.mic-qr');

        loadQr().then(() => {
            qr.replaceChildren(qrSvg(invite.url));
        }).catch(() => {
            qr.hidden = true;
        });

        return card;
    }

    function loadImage(src) {
        return new Promise((resolve) => {
            if (!src) return resolve(null);

            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = src;
        });
    }

    function roundRect(context, x, y, width, height, radius) {
        context.beginPath();
        context.moveTo(x + radius, y);
        context.arcTo(x + width, y, x + width, y + height, radius);
        context.arcTo(x + width, y + height, x, y + height, radius);
        context.arcTo(x, y + height, x, y, radius);
        context.arcTo(x, y, x + width, y, radius);
        context.closePath();
    }

    function spaced(context, value, x, y, spacing) {
        let left = x;

        for (const char of value) {
            context.fillText(char, left, y);
            left += context.measureText(char).width + spacing;
        }
    }

    function star(context, x, y, size) {
        context.beginPath();
        context.moveTo(x, y - size);
        context.quadraticCurveTo(x, y, x + size, y);
        context.quadraticCurveTo(x, y, x, y + size);
        context.quadraticCurveTo(x, y, x - size, y);
        context.quadraticCurveTo(x, y, x, y - size);
        context.fill();
    }

    // Imagem 1080×1920 para Instagram, TikTok e partilha geral.
    async function image(invite) {
        const width = 1080;
        const height = 1920;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const context = canvas.getContext('2d');
        const font = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif';

        const background = context.createLinearGradient(0, 0, width, height);
        background.addColorStop(0, '#ff4f6e');
        background.addColorStop(0.55, '#e12346');
        background.addColorStop(1, '#b0103a');
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);

        context.strokeStyle = 'rgba(255,255,255,.16)';
        context.lineWidth = 4;

        [260, 400, 560, 740].forEach((radius) => {
            context.beginPath();
            context.arc(540, 900, radius, 0, Math.PI * 2);
            context.stroke();
        });

        context.setLineDash([14, 18]);
        context.strokeStyle = 'rgba(255,255,255,.28)';
        context.beginPath();
        context.arc(540, 900, 330, 0, Math.PI * 2);
        context.stroke();
        context.setLineDash([]);

        context.fillStyle = 'rgba(255,255,255,.85)';
        star(context, 930, 300, 26);
        star(context, 150, 1180, 18);
        star(context, 960, 1160, 14);

        context.fillStyle = '#fff';
        context.textBaseline = 'alphabetic';
        context.font = `800 34px ${font}`;
        spaced(context, text('CONVITE · MARGOT', 'INVITATION · MARGOT'), 96, 190, 7);

        context.font = `900 150px ${font}`;
        context.fillText(text('Um olá', 'One hello'), 90, 400);
        context.font = `900 ${text('leva a outro.', 'leads to another.').length > 13 ? 116 : 150}px ${font}`;
        context.fillText(text('leva a outro.', 'leads to another.'), 90, 552);

        const photo = await loadImage(samePhoto(invite.photo));

        context.save();
        context.shadowColor = 'rgba(80,0,20,.35)';
        context.shadowBlur = 50;
        context.shadowOffsetY = 20;
        context.fillStyle = '#fff';
        context.beginPath();
        context.arc(540, 900, 170, 0, Math.PI * 2);
        context.fill();
        context.restore();

        context.save();
        context.beginPath();
        context.arc(540, 900, 156, 0, Math.PI * 2);
        context.clip();

        if (photo) {
            const side = Math.min(photo.naturalWidth, photo.naturalHeight);
            context.drawImage(
                photo,
                (photo.naturalWidth - side) / 2,
                (photo.naturalHeight - side) / 2,
                side,
                side,
                384,
                744,
                312,
                312
            );
        } else {
            context.fillStyle = '#ffd6de';
            context.fillRect(384, 744, 312, 312);
            context.fillStyle = '#e12346';
            context.font = `900 140px ${font}`;
            context.textAlign = 'center';
            context.fillText((invite.name || 'M').slice(0, 1).toUpperCase(), 540, 950);
            context.textAlign = 'left';
        }

        context.restore();

        context.textAlign = 'center';
        context.fillStyle = '#fff';
        context.font = `800 64px ${font}`;
        context.fillText(
            invite.name
                ? text(`${invite.name} convida-te`, `${invite.name} invites you`)
                : text('Tens um convite', 'You’re invited'),
            540,
            1170
        );

        context.font = `500 40px ${font}`;
        context.fillStyle = 'rgba(255,255,255,.9)';
        context.fillText(text('Vê quem está a menos de 100 m e diz olá.', 'See who’s less than 100 m away and say hello.'), 540, 1240);
        context.textAlign = 'left';

        const top = 1340;
        const ticketHeight = 440;

        // Bilhete com dois recortes no picotado.
        context.save();
        context.beginPath();
        context.rect(0, 0, width, height);
        context.moveTo(690, top);
        context.arc(660, top, 30, 0, Math.PI * 2);
        context.moveTo(690, top + ticketHeight);
        context.arc(660, top + ticketHeight, 30, 0, Math.PI * 2);
        context.clip('evenodd');
        context.shadowColor = 'rgba(60,0,20,.3)';
        context.shadowBlur = 60;
        context.shadowOffsetY = 24;
        context.fillStyle = '#fff';
        roundRect(context, 72, top, 936, ticketHeight, 48);
        context.fill();
        context.restore();

        context.strokeStyle = '#e8dde1';
        context.lineWidth = 4;
        context.setLineDash([16, 14]);
        context.beginPath();
        context.moveTo(660, top + 46);
        context.lineTo(660, top + ticketHeight - 46);
        context.stroke();
        context.setLineDash([]);

        context.fillStyle = '#8b7c84';
        context.font = `700 28px ${font}`;
        spaced(context, text('CÓDIGO DE CONVITE', 'INVITE CODE'), 128, top + 92, 4);

        const parts = invite.code.split('-');
        context.fillStyle = '#17131a';
        context.font = `800 66px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
        context.fillText(parts.slice(0, 2).join('-'), 124, top + 190);
        context.fillText(parts.slice(2).join('-'), 124, top + 270);

        context.fillStyle = '#e12346';
        context.font = `800 38px ${font}`;
        context.fillText('margot-app.com', 128, top + 370);

        try {
            await loadQr();
            const qr = qrModules(invite.url);
            const size = 300;
            const cell = size / (qr.size + 2);
            const left = 700;
            const qrTop = top + (ticketHeight - size) / 2;

            context.fillStyle = '#17131a';

            for (let y = 0; y < qr.size; y++) {
                for (let x = 0; x < qr.size; x++) {
                    if (qr.getModule(x, y)) {
                        context.fillRect(
                            Math.floor(left + (x + 1) * cell),
                            Math.floor(qrTop + (y + 1) * cell),
                            Math.ceil(cell),
                            Math.ceil(cell)
                        );
                    }
                }
            }
        } catch (_) {
            // Sem QR, o código e a ligação continuam na imagem.
        }

        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob((value) => value ? resolve(value) : reject(new Error('PNG')), 'image/png');
        });

        return blob;
    }

    function base64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    function nativeMethod(name) {
        const headers = cap()?.PluginHeaders;

        if (!Array.isArray(headers)) {
            return name === 'share' && Boolean(cap()?.isPluginAvailable?.('MargotShare'));
        }

        return headers.some((plugin) =>
            plugin?.name === 'MargotShare' &&
            Array.isArray(plugin.methods) &&
            plugin.methods.some((method) => method?.name === name)
        );
    }

    function sharePlugin() {
        return cap()?.Plugins?.MargotShare || cap()?.registerPlugin?.('MargotShare');
    }

    function open(url) {
        // Na app, a navegação para fora é entregue ao sistema (WhatsApp, Mensagens).
        if (native()) {
            window.location.href = url;
        } else {
            window.open(url, '_blank', 'noopener');
        }
    }

    async function copy(value) {
        try {
            await navigator.clipboard.writeText(value);
            return true;
        } catch (_) {
            const area = document.createElement('textarea');
            area.value = value;
            area.setAttribute('readonly', '');
            area.style.cssText = 'position:fixed;opacity:0;top:0;left:0;';
            document.body.append(area);
            area.select();

            let ok = false;
            try { ok = document.execCommand('copy'); } catch (_) {}

            area.remove();
            return ok;
        }
    }

    async function shareFile(invite, withText) {
        const blob = await image(invite);

        if (native() && nativeMethod('shareImage')) {
            const result = await sharePlugin().shareImage({
                image: await base64(blob),
                text: withText ? message(invite) : '',
                target: withText ? '' : invite.target || ''
            });

            return { shared: !result?.cancelled, method: 'image' };
        }

        const file = new File([blob], 'convite-margot.png', { type: 'image/png' });

        if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({
                files: [file],
                ...(withText ? { text: message(invite) } : {})
            });

            return { shared: true, method: 'image' };
        }

        return null;
    }

    async function shareLink(invite) {
        if (native() && nativeMethod('share')) {
            const result = await sharePlugin().share({ url: invite.url });
            return { shared: !result?.cancelled, method: 'link' };
        }

        if (navigator.share) {
            await navigator.share({
                title: text('Um olá leva a outro · Margot', 'One hello leads to another · Margot'),
                text: message(invite),
                url: invite.url
            });

            return { shared: true, method: 'link' };
        }

        const copied = await copy(message(invite));
        return { shared: copied, method: 'copy' };
    }

    // target: instagram, sms, whatsapp, tiktok, more, copy.
    async function share(target, invite) {
        if (!inviteUrl.test(String(invite?.url || ''))) throw new Error('Convite inválido');

        if (target === 'whatsapp') {
            open('https://wa.me/?text=' + encodeURIComponent(message(invite)));
            return { shared: true, method: 'whatsapp' };
        }

        if (target === 'sms') {
            const separator = platform() === 'ios' ? '&' : '?';
            open('sms:' + separator + 'body=' + encodeURIComponent(message(invite)));
            return { shared: true, method: 'sms' };
        }

        if (target === 'copy') {
            return { shared: await copy(invite.url), method: 'copy' };
        }

        if (target === 'instagram' || target === 'tiktok') {
            const result = await shareFile({ ...invite, target }, false);
            if (result) return result;

            // Builds antigas: sem partilha de imagem, partilha a ligação.
            return shareLink(invite);
        }

        const result = await shareFile(invite, true).catch((error) => {
            if (error?.name === 'AbortError') throw error;
            return null;
        });

        return result || shareLink(invite);
    }

    const icons = {
        instagram:
            '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/><circle cx="16.9" cy="7.1" r=".6" fill="#fff"/></svg>',
        sms:
            '<svg viewBox="0 0 24 24" fill="#fff"><path d="M12 4C6.9 4 3 7.3 3 11.4c0 2.3 1.2 4.3 3.2 5.7-.2 1.3-.9 2.5-1.8 3.3 2 0 3.8-.8 5-1.9.8.2 1.7.3 2.6.3 5.1 0 9-3.3 9-7.4S17.1 4 12 4z"/></svg>',
        whatsapp:
            '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"><path d="M4.5 19.5l1.1-3.6A8 8 0 1 1 8.3 18.6z"/><path d="M9.3 8.6c.2-.4.5-.4.7-.4h.5c.2 0 .3.1.4.3l.7 1.6c.1.2 0 .4-.1.5l-.5.6c-.1.1-.1.3 0 .4.6 1 1.4 1.8 2.4 2.3.2.1.3.1.4-.1l.6-.7c.1-.1.3-.2.5-.1l1.6.8c.2.1.3.2.3.4 0 .5-.2 1-.6 1.3-.6.4-1.4.5-2.1.3-1.6-.5-3-1.5-4-2.8-.6-.8-1.2-1.8-1.2-2.8 0-.6.2-1.2.4-1.6z" fill="#fff" stroke="none"/></svg>',
        tiktok:
            '<svg viewBox="0 0 24 24" fill="#fff"><path d="M14.5 3h2.6c.2 1.9 1.6 3.4 3.4 3.6v2.7c-1.3 0-2.5-.4-3.5-1.1v6.4a5.4 5.4 0 1 1-5.4-5.4c.3 0 .6 0 .9.1v2.8a2.7 2.7 0 1 0 2 2.6z"/></svg>'
    };

    const labels = {
        instagram: () => 'Instagram',
        sms: () => text('Mensagens', 'Messages'),
        whatsapp: () => 'WhatsApp',
        tiktok: () => 'TikTok'
    };

    // Fila de botões com as quatro apps.
    function targets() {
        const row = document.createElement('div');
        row.className = 'mic-targets';

        ['instagram', 'sms', 'whatsapp', 'tiktok'].forEach((name) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mic-target mic-' + name;
            button.dataset.shareTarget = name;
            button.innerHTML = '<span class="mic-icon" aria-hidden="true">' + icons[name] + '</span><span class="mic-label"></span>';
            button.querySelector('.mic-label').textContent = labels[name]();
            row.append(button);
        });

        return row;
    }

    window.MargotInviteCard = {
        fetchInvite,
        element,
        targets,
        image,
        share,
        message,
        copy
    };
})();
