(() => {
  'use strict';

  if (window.MargotInteractiveBack) return;
  window.MargotInteractiveBack = true;

  let snapshot = null;
  let owner = '';
  let gesture = null;
  let layer = null;
  let parallax = null;
  let motion = null;
  let entering = false;
  let opening = null;
  let transitioning = false;
  let blockClickUntil = 0;
  let viewportWidth = innerWidth;

  const member = () => String(window.membroId || '');

  const reduced = () =>
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  const editable = 'input,textarea,select,[contenteditable]';

  const blocked =
    `${editable},button,a,audio,video,.chat-balao,[data-margot-no-back-swipe]`;

  const properties = [
    'transform',
    'z-index',
    'will-change',
    'box-shadow'
  ];

  const style = document.createElement('style');

  style.textContent = `
    [data-invitation] [data-copy-link] {
      margin-top: 20px;
    }

    [data-invitation] [data-invite-status]:not(:empty) {
      padding: 12px 16px;
      border-radius: 14px;
      background: #fbe9ee;
      color: #92233c;
      font-size: 15px;
      font-weight: 600;
    }

    body.margot-interactive-back #margot-page-loading {
      display: none !important;
    }

    [data-margot-back-preview] .mensagens-pagina::-webkit-scrollbar {
      display: none;
    }

    [data-margot-chat-opening] {
      z-index: 1101;
    }

    [data-margot-chat-opening] .chat-voltar {
      padding: 0;
      border: 0;
      background: transparent;
    }

    [data-margot-chat-opening] [role="status"] {
      margin: 24px 16px;
      text-align: center;
      color: var(--text-muted, #767680);
      font-size: 14px;
    }

    /* Nesta transição, o chat e a lista precisam de partilhar a mesma ordem de camadas. */
    body:has(> [data-margot-back-preview]) > [data-margot-pagina]:has(#chat-pagina) {
      view-transition-name: none;
    }

    @media (prefers-color-scheme: dark) {
      [data-invitation] [data-invite-status]:not(:empty) {
        background: #402730;
        color: #ffb8c8;
      }
    }
  `;

  document.head.append(style);

  const clock = new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit' });

  function showTimes(content) {
    for (const node of content.querySelectorAll('time[datetime]')) {
      const value = node.dateTime.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
      const date = new Date(value + (/Z$|[+-]\d\d:\d\d$/.test(value) ? '' : 'Z'));
      if (!Number.isNaN(date.getTime())) node.textContent = clock.format(date);
    }
  }

  function startOpening(link, cancel, preview) {
    if (opening || reduced() || document.hidden || !link.isConnected ||
        !link.closest('#conversas-lista') || !Element.prototype.animate) return;

    const template = document.getElementById('margot-chat-opening-template');
    if (!template) return;
    const panel = document.createElement('aside');
    const english = window.MargotI18n?.language === 'en';
    panel.className = 'chat-pagina';
    panel.dataset.margotChatOpening = '';
    panel.append(template.content.cloneNode(true));
    // Use the same template and CSS as the real chat, without duplicate live IDs.
    panel.querySelector('#chat-enviar').hidden = true;
    panel.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    const composer = panel.querySelector('.chat-form');
    composer.inert = true;
    composer.setAttribute('aria-hidden', 'true');
    composer.addEventListener('submit', event => event.preventDefault());
    const oldBack = panel.querySelector('.chat-voltar');
    const back = document.createElement('button');
    back.type = 'button';
    back.className = oldBack.className;
    back.innerHTML = oldBack.innerHTML;
    back.dataset.margotCancelChat = '';
    back.setAttribute('aria-label', english ? 'Back to messages' : 'Voltar às mensagens');
    back.addEventListener('click', cancel);
    oldBack.replaceWith(back);
    const person = panel.querySelector('.chat-pessoa');
    person.removeAttribute('href');
    person.querySelector('strong').textContent =
      link.dataset.membroNome || link.querySelector('strong')?.textContent.trim() || '';

    const photo = link.querySelector('img');
    const avatar = person.querySelector('img');
    avatar.alt = '';
    if (photo?.currentSrc || photo?.src) avatar.src = photo.currentSrc || photo.src;

    const visual = window.visualViewport;
    panel.style.height = (visual?.height || innerHeight) + 'px';
    panel.style.top = (visual?.offsetTop || 0) + 'px';
    const list = panel.querySelector('.chat-mensagens');
    let original;
    if (preview) {
      const content = document.createElement('div');
      content.className = 'chat-mensagens-conteudo';
      content.innerHTML = preview;
      // Comparar o HTML do servidor antes de traduzir os rótulos e as horas.
      original = [...content.children].map(node => node.outerHTML);
      showTimes(content);
      list.replaceChildren(content);
    }
    document.body.append(panel);
    if (preview) list.scrollTop = list.scrollHeight;
    const animation = panel.animate([
      { transform: 'translateX(calc(-50% + 100vw))' },
      { transform: 'translateX(-50%)' }
    ], { duration: 240, easing: 'cubic-bezier(.22,.72,.2,1)' });
    const timer = preview ? null : setTimeout(() => {
      panel.querySelector('[role="status"]').textContent =
        english ? 'Loading messages…' : 'A carregar mensagens…';
    }, 320);
    opening = { panel, animation, timer, original };
  }

  function previewMessages(page) {
    if (!opening) return;
    let list = page.querySelector('#chat-mensagens');
    if (!list) return;
    clearTimeout(opening.timer);

    // Emprestar a lista ao painel evita criar dois leitores para cada vídeo.
    // Só se repõem os IDs quando a página anterior já tiver saído.
    list.querySelectorAll('script').forEach(node => node.remove());
    const marker = document.createComment('chat-mensagens');
    list.replaceWith(marker);
    const ids = [list, ...list.querySelectorAll('[id]')].map(node => [node, node.id]);
    ids.forEach(([node]) => node.removeAttribute('id'));
    const shown = opening.panel.querySelector('.chat-mensagens');
    const recent = shown.querySelector('.chat-mensagens-conteudo');
    const full = list.querySelector('.chat-mensagens-conteudo');
    const offset = full && recent ? full.childElementCount - recent.childElementCount : -1;
    // Se o histórico recente ainda coincide, só falta inserir as mensagens
    // anteriores. As imagens descodificadas e os leitores continuam montados.
    if (offset >= 0 && opening.original?.every((html, i) =>
        html === full.children[offset + i].outerHTML)) {
      recent.prepend(...[...full.children].slice(0, offset));
      shown.setAttribute('aria-label', list.getAttribute('aria-label') || '');
      shown.setAttribute('aria-live', 'polite');
      list = shown;
      ids.length = 0;
      ids.push([list, 'chat-mensagens'], [recent, 'chat-mensagens-conteudo']);
    } else {
      showTimes(list);
      shown.replaceWith(list);
    }
    list.classList.remove('chat-mensagens-a-preparar');
    list.setAttribute('aria-busy', 'false');
    list.inert = true;
    list.scrollTop = list.scrollHeight;

    opening.restore = () => {
      const parent = marker.parentNode;
      if (parent.moveBefore && marker.isConnected && list.isConnected) {
        parent.moveBefore(list, marker);
        marker.remove();
      } else {
        marker.replaceWith(list);
      }
      ids.forEach(([node, id]) => { node.id = id; });
      list.inert = false;
      opening.restore = null;
    };
  }

  function stopOpening() {
    if (!opening) return;
    clearTimeout(opening.timer);
    opening.restore?.();
    opening.animation.cancel();
    opening.panel.remove();
    opening = null;
  }

  // A folha de estilos da lista sai do documento quando o chat entra.
  // Guardar só as propriedades usadas na imagem de fundo do gesto de voltar.
  const previewStyles = `
    display position top left right bottom z-index box-sizing width height
    margin padding border border-radius background color opacity box-shadow
    font-family font-size font-weight line-height letter-spacing text-align
    text-decoration white-space text-overflow overflow transform object-fit
    flex-direction align-items justify-content align-self gap visibility
    backdrop-filter -webkit-backdrop-filter filter
  `.trim().split(/\s+/);

  function visualCopy(source, outsideViewport = new Set()) {
    const copy = source.cloneNode(true);

    const originals = [
      source,
      ...source.querySelectorAll('*')
    ];

    const copies = [
      copy,
      ...copy.querySelectorAll('*')
    ];

    originals.forEach((node, index) => {
      const target = copies[index];
      const row = node.closest('.conversa-item');
      if (row && row !== node && outsideViewport.has(row)) return;
      const computed = getComputedStyle(node);
      const declarations = [];

      if (target.style.cssText) declarations.push(target.style.cssText);

      for (const key of previewStyles) {
        const value = computed.getPropertyValue(key);
        if (value) declarations.push(`${key}:${value}`);
      }

      // Escreve os estilos de uma só vez para evitar centenas de alterações por elemento.
      target.style.cssText = declarations.join(';');
      target.style.animation = 'none';
      target.style.transition = 'none';

      target.removeAttribute('id');
      target.removeAttribute('data-margot-pagina');

      if (node.scrollTop) target.dataset.previewScroll = String(node.scrollTop);

      if (outsideViewport.has(node)) {
        // Mantém o espaço para repor o scroll sem copiar o conteúdo que não se vê.
        target.style.visibility = 'hidden';
        target.replaceChildren();
      }

      for (const attribute of [...target.attributes]) {
        if (/^on/i.test(attribute.name)) {
          target.removeAttribute(attribute.name);
        }
      }

      if (node instanceof HTMLImageElement) {
        target.loading = 'eager';

        if (node.currentSrc) {
          target.src = node.currentSrc;
        }

        target.removeAttribute('srcset');
      }
    });

    copy.querySelectorAll(
      'script,dialog,iframe,object,embed'
    ).forEach(node => node.remove());

    return copy;
  }

  function capture() {
    const source = document.querySelector('[data-margot-pagina]');
    const list = source?.querySelector('#conversas-lista');
    if (!list) return false;

    const outsideViewport = new Set();
    for (const row of list.querySelectorAll('.conversa-item')) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom < -160 || top > innerHeight + 160) outsideViewport.add(row);
    }

    const copy = visualCopy(source, outsideViewport);
    const menu = document.getElementById('menuPrincipal');
    if (menu && getComputedStyle(menu).display !== 'none') {
      copy.append(visualCopy(menu));
    }

    Object.assign(copy.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      margin: '0',
      transform: 'none',
      visibility: 'visible',
      overflow: 'hidden'
    });

    snapshot = copy;
    owner = member();

    return true;
  }

  function showPreview() {
    if (layer || !snapshot || owner !== member()) return;

    layer = document.createElement('div');
    layer.inert = true;

    layer.setAttribute('aria-hidden', 'true');
    layer.dataset.margotBackPreview = '';

    layer.style.cssText =
      'position:fixed;inset:0;overflow:hidden;' +
      'pointer-events:none;z-index:1040;' +
      'background:var(--mensagens-fundo,#fbfafc)';

    // Sombra por cima da lista, como no iOS: escura por baixo do chat, some ao voltar.
    const shade = document.createElement('div');
    shade.style.cssText =
      'position:absolute;inset:0;pointer-events:none;background:#000;opacity:0';

    layer.append(snapshot, shade);
    document.body.append(layer);

    layer.querySelectorAll(
      '[data-preview-scroll]'
    ).forEach(node => {
      node.scrollTop = Number(node.dataset.previewScroll);
    });

    // As conversas visíveis entram em cascata: cada linha atrasa-se um pouco mais.
    const rows = [...snapshot.querySelectorAll('.conversa-item')]
      .filter(row => row.style.visibility !== 'hidden')
      .slice(0, 14)
      .map((row, index) => {
        // A mesma cópia pode ser mostrada várias vezes: guardar o transform original.
        if (row.dataset.parallaxBase === undefined) {
          row.dataset.parallaxBase = row.style.transform || '';
        }
        const base = row.dataset.parallaxBase;
        row.style.willChange = 'transform';
        return {
          row,
          base: !base || base === 'none' ? '' : base,
          lag: Math.min(64, 10 + index * 6)
        };
      });

    snapshot.style.willChange = 'transform';
    parallax = { snapshot, shade, rows };
  }

  // p = 0: chat por cima de tudo; p = 1: lista no sítio e chat fora do ecrã.
  function progress(x) {
    if (!parallax) return;
    const rest = 1 - Math.max(0, Math.min(1, x / innerWidth));
    parallax.snapshot.style.transform =
      `translate3d(${(-0.3 * innerWidth * rest).toFixed(2)}px,0,0)`;
    parallax.shade.style.opacity = (0.16 * rest).toFixed(3);
    for (const item of parallax.rows) {
      item.row.style.transform =
        `translate3d(${(-item.lag * rest).toFixed(2)}px,0,0) ${item.base}`;
    }
  }

  function restore(current) {
    if (!current) return;

    properties.forEach((key, index) => {
      const [value, priority] = current.original[index];

      if (value) {
        current.chat.style.setProperty(key, value, priority);
      } else {
        current.chat.style.removeProperty(key);
      }
    });
  }

  function clear() {
    motion?.cancel();
    motion = null;

    restore(gesture);

    gesture = null;
    entering = false;

    layer?.remove();
    layer = null;
    parallax = null;

    document.body.classList.remove('margot-interactive-back');
  }

  function record(chat) {
    return {
      chat,

      original: properties.map(key => [
        chat.style.getPropertyValue(key),
        chat.style.getPropertyPriority(key)
      ]),

      base: getComputedStyle(chat).transform,
      dx: 0,
      horizontal: false,
      ending: false,
      committed: false
    };
  }

  function transform(current, x) {
    const base = current.base === 'none'
      ? ''
      : current.base;

    return `translate3d(${x}px,0,0) ${base}`;
  }

  function position(current, x) {
    current.dx = Math.max(0, Math.min(innerWidth, x));

    current.chat.style.transform = transform(
      current,
      current.dx
    );

    progress(current.dx);
  }

  // Mola como a do iOS (resposta ~0,22 s, sem ressalto nem cauda lenta). Continua a
  // velocidade do dedo e move o chat, a lista e as linhas no mesmo frame.
  function spring(current, destination, velocity) {
    const stiffness = (2 * Math.PI / 0.22) ** 2;
    const damping = 4 * Math.PI / 0.22;
    let x = current.dx;
    let v = Math.max(-6000, Math.min(6000, velocity || 0));
    let last = performance.now();
    const started = last;
    let frame = 0;
    let done;

    const finished = new Promise(resolve => { done = resolve; });

    const step = now => {
      let left = Math.min(64, now - last) / 1000;
      last = now;
      while (left > 0) {
        const dt = Math.min(left, 1 / 240);
        v += (-stiffness * (x - destination) - damping * v) * dt;
        x += v * dt;
        left -= dt;
      }
      const settled =
        (Math.abs(x - destination) < 2 && Math.abs(v) < 150) ||
        now - started > 600;
      position(current, settled ? destination : x);
      if (settled) {
        done();
      } else {
        frame = requestAnimationFrame(step);
      }
    };

    frame = requestAnimationFrame(step);

    return {
      finished,
      cancel() {
        cancelAnimationFrame(frame);
        done();
      }
    };
  }

  async function animate(current, destination, velocity = 0) {
    if (document.hidden || reduced()) {
      position(current, destination);
      return;
    }

    const animation = spring(current, destination, velocity);

    motion = animation;

    await animation.finished;

    if (motion === animation) {
      motion = null;
    }

    if (gesture !== current) return;

    position(current, destination);
  }

  async function finish(commit, velocity = 0) {
    const current = gesture;

    if (!current || current.ending) return;

    if (!current.horizontal) {
      clear();
      return;
    }

    current.ending = true;
    current.committed = commit;

    await animate(current, commit ? innerWidth : 0, velocity);

    if (gesture !== current) return;

    if (!commit) {
      clear();
      return;
    }

    if (document.activeElement?.matches(editable)) {
      document.activeElement.blur();
    }

    try {
      await window.MargotNavigation.backTo(current.url);
    } finally {
      if (gesture === current) {
        clear();
      }
      blockClickUntil = performance.now() + 500;
    }
  }

  function startHorizontal(current) {
    current.horizontal = true;

    showPreview();

    current.chat.style.zIndex = '1041';
    current.chat.style.willChange = 'transform';
    current.chat.style.boxShadow = '-12px 0 32px rgba(0,0,0,.12)';

    document.body.classList.add('margot-interactive-back');

    window.MargotNavigation.prefetch?.(current.url);
  }

  document.addEventListener('touchstart', event => {
    if (
      entering ||
      gesture ||
      event.touches.length !== 1 ||
      document.hidden ||
      document.body.hasAttribute('aria-busy')
    ) {
      return;
    }

    // Um toque novo é uma intenção nova; o click do gesto anterior não é.
    blockClickUntil = 0;

    const chat = document.getElementById('chat-pagina');
    const link = chat?.querySelector('[data-margot-voltar]');

    if (
      !chat?.contains(event.target) ||
      !link ||
      !window.MargotNavigation
    ) {
      return;
    }

    // No próprio chat, este atributo bloqueia o controlador antigo.
    const control = event.target.closest(blocked);

    if (control && control !== chat) return;

    if (
      document.querySelector('dialog[open]') ||
      document.body.matches(
        '.perfil-modal-aberta,.heys-abertos,.margot-mini-menu-aberto'
      )
    ) {
      return;
    }

    if (!snapshot || owner !== member()) return;

    const touch = event.touches[0];

    gesture = Object.assign(record(chat), {
      x: touch.clientX,
      y: touch.clientY,
      samples: [{ x: 0, time: performance.now() }],
      url: link.href
    });
  }, {
    passive: true
  });

  document.addEventListener('touchmove', event => {
    const current = gesture;

    if (!current || current.ending || entering) return;

    if (event.touches.length !== 1) {
      void finish(false);
      return;
    }

    const dx = event.touches[0].clientX - current.x;
    const dy = event.touches[0].clientY - current.y;

    if (!current.horizontal) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) {
        return;
      }

      if (dx <= 0 || Math.abs(dy) >= dx) {
        clear();
        return;
      }

      if (dx < Math.abs(dy) * 1.4) return;

      // Não disputar um scroll que o sistema já assumiu.
      if (!event.cancelable) {
        clear();
        return;
      }

      startHorizontal(current);
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    position(current, dx);
    sample(current, dx);
  }, {
    passive: false
  });

  document.addEventListener('touchend', event => {
    const current = gesture;

    if (!current || current.ending || entering) return;

    const touch = event.changedTouches[0];

    const dx = touch
      ? touch.clientX - current.x
      : current.dx;

    const dy = touch
      ? touch.clientY - current.y
      : 0;

    const now = performance.now();
    const recent = current.samples.filter(point => now - point.time <= 120);
    const first = recent[0];
    const speed = first ? (dx - first.x) / Math.max(1, now - first.time) : 0;

    const horizontal =
      dx > 0 && dx > Math.abs(dy) * 1.4;

    const commit =
      horizontal &&
      (
        (dx >= innerWidth * 0.3 && speed >= -0.15) ||
        (dx >= 48 && speed >= 0.5)
      );

    // Um swipe rápido pode terminar sem um touchmove utilizável.
    if (!current.horizontal && commit) {
      startHorizontal(current);
    }

    if (current.horizontal) {
      if (event.cancelable) {
        event.preventDefault();
      }

      position(current, dx);
      blockClickUntil = performance.now() + 700;
    }

    // px/ms do gesto para px/s da mola.
    void finish(commit, speed * 1000);
  }, {
    passive: false
  });

  document.addEventListener('touchcancel', () => {
    if (!gesture?.committed) {
      clear();
    }
  }, {
    passive: true
  });

  function sample(current, x) {
    const time = performance.now();
    current.samples.push({ x, time });
    current.samples = current.samples.filter(point => time - point.time <= 120);
  }

  // Impede que o click sintetizado depois do swipe abra a conversa por baixo.
  document.addEventListener('click', event => {
    if (gesture?.horizontal || performance.now() < blockClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  window.MargotChatMotion = {
    startOpening,
    previewMessages,
    restoreMessages() { opening?.restore?.(); },
    stopOpening,
    // Só lista <-> chat. Chat <-> perfil usa a animação lateral normal: aqui o
    // chat entraria pela direita sobre uma imagem antiga da lista.
    handles(page) {
      return Boolean(
        (page.querySelector('#chat-pagina') && document.getElementById('conversas-lista')) ||
        (document.getElementById('chat-pagina') && page.querySelector('#conversas-lista'))
      );
    },
    async transition(render, page) {
      transitioning = true;
      window.MargotExperience?.navigationReady();
      const incoming = page.querySelector('#chat-pagina');
      const outgoing = document.getElementById('chat-pagina');
      try {
        if (incoming) {
          clear();
          capture();
          entering = true;
          if (opening) {
            const pending = opening;
            pending.panel.inert = true;
            incoming.style.visibility = 'hidden';
            try {
              await pending.animation.finished.catch(() => {});
              await render();
            } finally {
              incoming.style.removeProperty('visibility');
              stopOpening();
            }
          } else {
            showPreview();
            await render();
            gesture = record(incoming);
            incoming.style.zIndex = '1041';
            incoming.style.willChange = 'transform';
            incoming.style.boxShadow = '-12px 0 32px rgba(0,0,0,.12)';
            position(gesture, innerWidth);
            await animate(gesture, 0);
          }
        } else if (outgoing) {
          // Um swipe confirmado já levou o chat para fora do ecrã.
          if (!gesture?.committed) {
            clear();
            gesture = record(outgoing);
            gesture.ending = true;
            showPreview();
            outgoing.style.zIndex = '1041';
            outgoing.style.willChange = 'transform';
            outgoing.style.boxShadow = '-12px 0 32px rgba(0,0,0,.12)';
            if (layer) await animate(gesture, innerWidth);
          }
          await render();
        }
      } finally {
        clear();
        transitioning = false;
      }
    }
  };

  document.addEventListener('margot:page-leave', () => {
    if (!transitioning) clear();
  });

  document.addEventListener('margot:page-ready', () => {
    const chat = document.getElementById('chat-pagina');

    if (chat && snapshot && owner === member()) {
      chat.setAttribute('data-margot-no-back-swipe', '');
    }

    const page = document.querySelector('[data-invitation]');
    const button = page?.querySelector('[data-copy-link]');
    const status = page?.querySelector('[data-invite-status]');

    if (button && status) {
      button.after(status);
    }
  });

  window.addEventListener('resize', () => {
    // O teclado e as barras do Safari alteram a altura, não a direção do gesto.
    if (innerWidth === viewportWidth) return;
    viewportWidth = innerWidth;
    clear();
  });

  const forget = () => {
    stopOpening();
    clear();
    snapshot = null;
    owner = '';
  };

  window.addEventListener('pagehide', forget);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopOpening();
      clear();
    }

    if (owner !== member()) {
      forget();
    }
  });
})();
