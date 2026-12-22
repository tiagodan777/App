(function (window, document, $) {
    'use strict';

    const MAX_FOTOS = 6;
    const LADO_MAXIMO = 2400;
    const config = window.createAccountConfig || {};
    window.fotosPerfil = [];
    const fotosRemovidas = new Set();
    let streamPerfil = null;
    let cameraPerfil = 'user';
    let capturaEmCurso = false;
    let fotosAlteradas = false;
    // Foto que a próxima escolha da galeria ou da câmara vai substituir (tocar numa foto → Trocar).
    let substituirId = null;
    let menuFotoId = null;
    const esperas = new Map();
    // Arrastar para ordenar: no toque começa ao manter premido, para não prender o deslizar da página.
    const ESPERA_ARRASTO = 220;
    const FOLGA_TOQUE = 10;
    const FOLGA_RATO = 6;
    let arrasto = null;
    let ignorarCliqueAte = 0;
    let pedidoCamera = 0;
    // A app troca de página sem recarregar e volta a correr este ficheiro em cada visita:
    // ao sair, tudo o que esta visita ligou é desligado, para um toque não valer por dois.
    const visita = new AbortController();
    const ouvirCaptura = { capture: true, signal: visita.signal };

    function elementos() {
        return {
            interfaceCamera: document.getElementById('perfil-camera-interface'),
            conteudo: document.getElementById('perfil-fotos-conteudo'),
            video: document.getElementById('perfil-camera-video'),
            canvas: document.getElementById('perfil-camera-canvas'),
            input: document.getElementById('perfil-input-fotos'),
            lista: document.getElementById('perfil-lista-fotos'),
            erro: document.getElementById('perfil-fotos-erro'),
            capturar: document.getElementById('perfil-capturar-foto')
        };
    }

    function mostrarErro(mensagem) {
        const erro = elementos().erro;
        if (erro) {
            erro.textContent = mensagem || '';
        }
    }

    function gerarId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        return Date.now().toString(36) + Math.random().toString(36).substring(2);
    }

    function nomeSeguro(nome) {
        return String(nome || 'foto.jpg')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9._-]/g, '-');
    }

    function eImagem(file) {
        if (!file) return false;
        if (String(file.type || '').startsWith('image/')) {
            return true;
        }

        /*
         * Alguns ficheiros HEIC escolhidos no iPhone
         * chegam ao JavaScript sem MIME.
         */
        return /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(String(file.name || ''));
    }

    function inicializarExistentes() {
        const existentes = Array.isArray(config.fotosExistentes) ? config.fotosExistentes : [];
        existentes.slice(0, MAX_FOTOS).forEach(function (foto) {
            const dbId = String(foto.id || '').trim();
            if (!dbId) return;
            window.fotosPerfil.push({
                id: 'existente-' + dbId,
                dbId: dbId,
                existente: true,
                pendente: foto.pendente === true,
                file: null,
                url: String(foto.url || ''),
                fallback: String(foto.fallback || '/imagens/fotos-perfil/default.webp')
            });
        });
    }

    function libertarUrl(foto) {
        if (foto && !foto.existente && foto.url && foto.url.startsWith('blob:')) {
            URL.revokeObjectURL(foto.url);
        }
    }

    function indiceDaFoto(id) {
        return window.fotosPerfil.findIndex(function (foto) {
            return foto.id === id;
        });
    }

    function novaFoto(file) {
        return {
            id: gerarId(),
            existente: false,
            file: file,
            url: URL.createObjectURL(file),
            fallback: ''
        };
    }

    // A primeira imagem escolhida fica no lugar da foto a trocar; as restantes juntam-se no fim.
    function substituirFoto(id, ficheiros) {
        const indice = indiceDaFoto(id);
        const primeira = ficheiros.findIndex(eImagem);
        if (indice === -1 || primeira === -1) {
            return ficheiros;
        }
        const antiga = window.fotosPerfil[indice];
        if (antiga.existente) {
            fotosRemovidas.add(antiga.dbId);
        }
        pararEspera(antiga.id);
        libertarUrl(antiga);
        window.fotosPerfil.splice(indice, 1, novaFoto(ficheiros[primeira]));
        fotosAlteradas = true;
        return ficheiros.filter(function (_, posicao) {
            return posicao !== primeira;
        });
    }

    function adicionarFicheiros(files) {
        mostrarErro('');
        let ficheiros = Array.from(files || []);
        const alvo = substituirId;
        substituirId = null;
        if (alvo) {
            const antes = ficheiros.length;
            ficheiros = substituirFoto(alvo, ficheiros);
            if (ficheiros.length < antes && !ficheiros.length) {
                renderizar();
                return;
            }
        }
        const vagas = MAX_FOTOS - window.fotosPerfil.length;
        let adicionou = false;
        let ignorouTipo = false;
        for (const file of ficheiros.slice(0, Math.max(0, vagas))) {
            if (!eImagem(file)) {
                ignorouTipo = true;
                continue;
            }
            const repetida = window.fotosPerfil.some(function (foto) {
                return (
                    foto.file &&
                    foto.file.name === file.name &&
                    foto.file.size === file.size &&
                    foto.file.lastModified === file.lastModified
                );
            });
            if (repetida) continue;
            window.fotosPerfil.push(novaFoto(file));
            adicionou = true;
        }
        if (adicionou || alvo) {
            fotosAlteradas = true;
        }
        if (ficheiros.length > vagas) {
            mostrarErro(
                window.fotosPerfil.length >= MAX_FOTOS
                    ? 'Já tens 6 fotografias. Toca numa para a trocar.'
                    : 'Podes adicionar no máximo 6 fotografias.'
            );
        } else if (ignorouTipo) {
            mostrarErro('Uma das fotografias não tem um formato suportado.');
        }
        renderizar();
    }

    function removerFoto(id) {
        const indice = window.fotosPerfil.findIndex(function (foto) {
            return foto.id === id;
        });
        if (indice === -1) return;
        const foto = window.fotosPerfil[indice];
        if (foto.existente) {
            fotosRemovidas.add(foto.dbId);
        }
        pararEspera(foto.id);
        libertarUrl(foto);
        window.fotosPerfil.splice(indice, 1);
        fotosAlteradas = true;
        mostrarErro('');
        renderizar();
    }

    function tornarPrincipal(id) {
        const indice = window.fotosPerfil.findIndex(function (foto) {
            return foto.id === id;
        });
        if (indice <= 0) return;
        window.fotosPerfil.unshift(window.fotosPerfil.splice(indice, 1)[0]);
        fotosAlteradas = true;
        renderizar();
    }

    function criarPlaceholder() {
        const botao = document.createElement('button');
        botao.type = 'button';
        botao.className = 'perfil-foto-placeholder';
        botao.innerHTML =
            '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' +
            '<line x1="12" y1="5" x2="12" y2="19"></line>' +
            '<line x1="5" y1="12" x2="19" y2="12"></line>' +
            '</svg>' +
            '<span>Adicionar</span>';
        return botao;
    }

    function pararEspera(id) {
        const espera = esperas.get(id);
        if (espera) {
            window.clearTimeout(espera);
            esperas.delete(id);
        }
    }

    // Foto já guardada mas ainda a preparar no servidor: troca-a quando a versão final existir.
    function esperarFotoPronta(foto, tentativa) {
        if (esperas.has(foto.id) || tentativa > 72) return;
        esperas.set(foto.id, window.setTimeout(function () {
            esperas.delete(foto.id);
            const sonda = new Image();
            sonda.onload = function () {
                if (indiceDaFoto(foto.id) === -1) return;
                foto.pendente = false;
                renderizar();
            };
            sonda.onerror = function () {
                if (indiceDaFoto(foto.id) !== -1) esperarFotoPronta(foto, tentativa + 1);
            };
            sonda.src = foto.url + (foto.url.indexOf('?') === -1 ? '?' : '&') + 'preparada=' + tentativa;
        }, tentativa === 0 ? 1200 : 2500));
    }

    /*
     * Alguns formatos (HEIC fora do Safari) não se desenham a partir do ficheiro.
     * Tenta descodificar de outra forma; se não der, mostra o cartão "Foto escolhida",
     * nunca o avatar por omissão, que parecia uma foto perdida.
     */
    async function previaAlternativa(foto, imagem, cartao) {
        try {
            if (foto.file && typeof window.createImageBitmap === 'function') {
                const bitmap = await window.createImageBitmap(foto.file);
                const escala = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(bitmap.width * escala));
                canvas.height = Math.max(1, Math.round(bitmap.height * escala));
                canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                if (typeof bitmap.close === 'function') bitmap.close();
                imagem.src = canvas.toDataURL('image/jpeg', 0.85);
                return;
            }
        } catch (erro) {
            /* Sem descodificador neste navegador: o servidor converte na mesma. */
        }
        cartao.classList.add('sem-previa');
        imagem.removeAttribute('src');
        imagem.hidden = true;
    }

    function criarCartao(foto, indice) {
        const cartao = document.createElement('article');
        cartao.className =
            'perfil-foto-cartao' + (indice === 0 ? ' principal' : '') + (foto.pendente ? ' a-preparar' : '');
        cartao.dataset.id = foto.id;
        cartao.tabIndex = 0;
        cartao.setAttribute('role', 'button');
        cartao.setAttribute(
            'aria-label',
            (indice === 0 ? 'Foto principal' : 'Foto ' + (indice + 1)) + '. Toca para trocar, tornar principal ou remover. Arrasta para mudar a ordem.'
        );
        const imagem = document.createElement('img');
        imagem.alt = '';
        imagem.draggable = false;
        if (foto.pendente) {
            imagem.src = '/imagens/fotos-perfil/default.webp';
            esperarFotoPronta(foto, 0);
        } else {
            imagem.src = foto.url;
            imagem.onerror = function () {
                this.onerror = null;
                if (foto.existente) {
                    this.src = foto.fallback || '/imagens/fotos-perfil/default.webp';
                } else {
                    previaAlternativa(foto, this, cartao);
                }
            };
        }
        const legenda = document.createElement('span');
        legenda.className = 'perfil-foto-legenda';
        legenda.textContent = foto.pendente ? 'A preparar…' : 'Foto escolhida';
        const remover = document.createElement('button');
        remover.type = 'button';
        remover.className = 'perfil-remover-foto';
        remover.dataset.id = foto.id;
        remover.setAttribute('aria-label', 'Remover fotografia');
        remover.innerHTML =
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">' +
            '<line x1="18" y1="6" x2="6" y2="18"></line>' +
            '<line x1="6" y1="6" x2="18" y2="18"></line>' +
            '</svg>';
        cartao.append(imagem, legenda, remover);
        if (indice === 0) {
            const etiqueta = document.createElement('span');
            etiqueta.className = 'perfil-foto-principal';
            etiqueta.textContent = 'Principal';
            cartao.appendChild(etiqueta);
        } else {
            const principal = document.createElement('button');
            principal.type = 'button';
            principal.className = 'perfil-definir-principal';
            principal.dataset.id = foto.id;
            principal.textContent = 'Tornar principal';
            cartao.appendChild(principal);
        }
        return cartao;
    }

    function renderizar() {
        const lista = elementos().lista;
        if (!lista) return;
        if (arrasto && arrasto.ativo) {
            // Uma foto ficou pronta a meio do gesto: a grelha é desenhada quando a foto for largada.
            arrasto.redesenhar = true;
            return;
        }
        lista.innerHTML = '';
        window.fotosPerfil.forEach(function (foto, indice) {
            lista.appendChild(criarCartao(foto, indice));
        });
        for (let indice = window.fotosPerfil.length; indice < MAX_FOTOS; indice++) {
            lista.appendChild(criarPlaceholder());
        }
    }

    function prepararArrasto(evento) {
        if (arrasto) {
            // Segundo dedo ou segundo botão: não muda a ordem.
            if (evento.pointerId !== arrasto.pointerId) terminarArrasto(false);
            return;
        }
        if (!evento.isPrimary || evento.button !== 0 || window.fotosPerfil.length < 2) return;
        const alvo = evento.target && typeof evento.target.closest === 'function' ? evento.target : null;
        const cartao = alvo && alvo.closest('#perfil-lista-fotos .perfil-foto-cartao');
        if (!cartao || alvo.closest('.perfil-remover-foto')) return;
        const toque = evento.pointerType !== 'mouse';
        arrasto = {
            pointerId: evento.pointerId,
            cartao: cartao,
            toque: toque,
            ativo: false,
            redesenhar: false,
            x: evento.clientX,
            y: evento.clientY,
            temporizador: toque ? window.setTimeout(comecarArrasto, ESPERA_ARRASTO) : null
        };
    }

    function comecarArrasto() {
        if (!arrasto || arrasto.ativo) return;
        const lista = elementos().lista;
        const cartoes = lista ? Array.from(lista.querySelectorAll('.perfil-foto-cartao')) : [];
        const origem = cartoes.indexOf(arrasto.cartao);
        if (origem === -1) {
            terminarArrasto(false);
            return;
        }
        window.clearTimeout(arrasto.temporizador);
        arrasto.ativo = true;
        arrasto.cartoes = cartoes;
        arrasto.origem = origem;
        arrasto.destino = origem;
        arrasto.lugares = cartoes.map(function (cartao) {
            const caixa = cartao.getBoundingClientRect();
            return { x: caixa.left + caixa.width / 2, y: caixa.top + caixa.height / 2 };
        });
        lista.classList.add('a-ordenar');
        arrasto.cartao.classList.add('a-arrastar');
        try {
            window.MargotHaptics?.feedback?.('interaction');
        } catch (_) {
            /* A ordenação não depende da háptica. */
        }
    }

    function moverArrasto(evento) {
        if (!arrasto || evento.pointerId !== arrasto.pointerId) return;
        const dx = evento.clientX - arrasto.x;
        const dy = evento.clientY - arrasto.y;
        if (!arrasto.ativo) {
            const distancia = Math.hypot(dx, dy);
            if (arrasto.toque) {
                // Mexeu antes de manter premido: está a deslizar a página.
                if (distancia > FOLGA_TOQUE) terminarArrasto(false);
                return;
            }
            if (distancia < FOLGA_RATO) return;
            comecarArrasto();
            if (!arrasto) return;
        }
        const lugares = arrasto.lugares;
        const centro = { x: lugares[arrasto.origem].x + dx, y: lugares[arrasto.origem].y + dy };
        const distanciaAoLugar = function (lugar) {
            return Math.hypot(lugar.x - centro.x, lugar.y - centro.y);
        };
        let destino = 0;
        lugares.forEach(function (lugar, indice) {
            if (distanciaAoLugar(lugar) < distanciaAoLugar(lugares[destino])) destino = indice;
        });
        arrasto.destino = destino;
        arrasto.cartao.style.transform = 'translate(' + dx + 'px, ' + dy + 'px) scale(1.06)';

        // As outras fotos afastam-se já para o lugar onde vão ficar.
        arrasto.cartoes.forEach(function (cartao, indice) {
            if (indice === arrasto.origem) return;
            let lugar = indice;
            if (indice > arrasto.origem && indice <= destino) lugar--;
            if (indice < arrasto.origem && indice >= destino) lugar++;
            cartao.style.transform =
                'translate(' + (lugares[lugar].x - lugares[indice].x) + 'px, ' +
                (lugares[lugar].y - lugares[indice].y) + 'px)';
        });
    }

    function terminarArrasto(largar) {
        if (!arrasto) return;
        const fim = arrasto;
        arrasto = null;
        window.clearTimeout(fim.temporizador);
        if (!fim.ativo) return;
        // O clique que o navegador envia ao largar não pode abrir o menu da foto.
        ignorarCliqueAte = Date.now() + 350;
        const lista = elementos().lista;
        if (lista) lista.classList.remove('a-ordenar');
        fim.cartao.classList.remove('a-arrastar');
        fim.cartoes.forEach(function (cartao) {
            cartao.style.transform = '';
        });
        const mudou = largar && fim.destino !== fim.origem;
        if (mudou) {
            const indice = indiceDaFoto(fim.cartao.dataset.id);
            if (indice !== -1) {
                window.fotosPerfil.splice(fim.destino, 0, window.fotosPerfil.splice(indice, 1)[0]);
                fotosAlteradas = true;
                mostrarErro('');
            }
        }
        if (mudou || fim.redesenhar) renderizar();
    }

    function aplicarEspelho(video) {
        const transformacao = cameraPerfil === 'user' ? 'scaleX(-1)' : 'none';
        video.style.transform = transformacao;
        video.style.webkitTransform = transformacao;
    }

    function mensagemDaCamera(erro) {
        const nome = String((erro && erro.name) || '');
        if (nome === 'NotAllowedError' || nome === 'SecurityError') {
            return 'A câmara está bloqueada. Permite o acesso à câmara nas definições do navegador ou toca em «Escolher fotos».';
        }
        if (nome === 'NotFoundError') {
            return 'Não encontrámos nenhuma câmara. Toca em «Escolher fotos».';
        }
        if (nome === 'NotReadableError' || nome === 'AbortError') {
            return 'A câmara está a ser usada por outra aplicação. Fecha-a e tenta de novo.';
        }
        return 'Não foi possível abrir a câmara. Tenta de novo ou toca em «Escolher fotos».';
    }

    async function pedirCamera() {
        try {
            return await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: cameraPerfil },
                    width: { ideal: 1920 },
                    height: { ideal: 1440 },
                    aspectRatio: { ideal: 4 / 3 }
                },
                audio: false
            });
        } catch (erro) {
            if (['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(erro && erro.name)) throw erro;
            // Algumas câmaras recusam a resolução pedida: tenta com a que tiverem.
            return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
    }

    async function iniciarCamera() {
        mostrarErro('');
        const ui = elementos();
        if (!ui.interfaceCamera || !ui.video || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            mostrarErro('A câmara não está disponível neste dispositivo.');
            return;
        }
        pararCamera();
        const pedido = ++pedidoCamera;
        try {
            const stream = await pedirCamera();
            if (pedido !== pedidoCamera || !ui.video.isConnected) {
                // Entretanto a câmara foi fechada ou pedida outra vez.
                stream.getTracks().forEach(function (track) {
                    track.stop();
                });
                return;
            }
            streamPerfil = stream;
            ui.video.srcObject = streamPerfil;
            aplicarEspelho(ui.video);
            ui.interfaceCamera.style.display = 'flex';
            if (ui.conteudo) {
                ui.conteudo.style.display = 'none';
            }
            document.body.classList.add('perfil-camera-aberta');
            await ui.video.play();
        } catch (erro) {
            if (pedido !== pedidoCamera) return;
            console.error(erro);
            mostrarErro(mensagemDaCamera(erro));
            fecharCamera();
        }
    }

    function pararCamera() {
        pedidoCamera++;
        if (streamPerfil) {
            streamPerfil.getTracks().forEach(function (track) {
                track.stop();
            });
        }
        streamPerfil = null;
        const video = document.getElementById('perfil-camera-video');
        if (video) {
            video.srcObject = null;
        }
    }

    function fecharCamera() {
        const ui = elementos();
        pararCamera();
        if (ui.interfaceCamera) {
            ui.interfaceCamera.style.display = 'none';
        }
        if (ui.conteudo) {
            ui.conteudo.style.display = 'flex';
        }
        document.body.classList.remove('perfil-camera-aberta');
    }

    function desenharCaptura(video, canvas) {
        const larguraOrigem = video.videoWidth;
        const alturaOrigem = video.videoHeight;
        const escala = Math.min(1, LADO_MAXIMO / Math.max(larguraOrigem, alturaOrigem));
        const largura = Math.max(1, Math.round(larguraOrigem * escala));
        const altura = Math.max(1, Math.round(alturaOrigem * escala));
        canvas.width = largura;
        canvas.height = altura;
        const contexto = canvas.getContext('2d');
        if (!contexto) {
            throw new Error('Não foi possível preparar a fotografia.');
        }
        contexto.save();
        if (cameraPerfil === 'user') {
            contexto.translate(largura, 0);
            contexto.scale(-1, 1);
        }
        contexto.drawImage(video, 0, 0, larguraOrigem, alturaOrigem, 0, 0, largura, altura);
        contexto.restore();
        return canvas;
    }

    function canvasParaBlob(canvas) {
        return new Promise(function (resolve, reject) {
            canvas.toBlob(
                function (blob) {
                    if (blob) {
                        resolve(blob);
                    } else {
                        reject(new Error('Não foi possível gerar a fotografia.'));
                    }
                },
                'image/jpeg',
                0.92
            );
        });
    }

    async function capturarFoto() {
        const ui = elementos();
        if (capturaEmCurso || !ui.video || !ui.canvas || !ui.capturar) {
            return;
        }
        if (ui.video.readyState < 2 || !ui.video.videoWidth || !ui.video.videoHeight) {
            mostrarErro('A câmara ainda está a iniciar.');
            return;
        }
        if (window.fotosPerfil.length >= MAX_FOTOS) {
            mostrarErro('Já adicionaste o máximo de 6 fotografias.');
            fecharCamera();
            return;
        }
        capturaEmCurso = true;
        ui.capturar.classList.add('a-capturar');
        try {
            const blob = await canvasParaBlob(desenharCaptura(ui.video, ui.canvas));
            const agora = Date.now();
            adicionarFicheiros([
                new File([blob], 'foto-perfil-' + agora + '.jpg', { type: 'image/jpeg', lastModified: agora })
            ]);
            fecharCamera();
        } catch (erro) {
            console.error(erro);
            mostrarErro('Não foi possível tirar a fotografia.');
        } finally {
            capturaEmCurso = false;
            ui.capturar.classList.remove('a-capturar');
        }
    }

    function fecharMenu() {
        menuFotoId = null;
        document.querySelectorAll('.perfil-foto-menu').forEach(function (menu) {
            menu.remove();
        });
    }

    // Tocar numa foto abre as ações dessa foto, com "Trocar" em primeiro.
    function abrirMenu(id) {
        const indice = indiceDaFoto(id);
        if (indice === -1) return;
        fecharMenu();
        menuFotoId = id;
        const menu = document.createElement('div');
        menu.className = 'perfil-foto-menu';
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-modal', 'true');
        menu.setAttribute('aria-label', indice === 0 ? 'Foto principal' : 'Foto ' + (indice + 1));
        menu.innerHTML =
            '<div class="perfil-foto-menu-fundo" data-perfil-menu-fechar></div>' +
            '<div class="perfil-foto-menu-painel">' +
            '<button type="button" class="perfil-foto-menu-trocar" data-perfil-trocar>Trocar esta fotografia</button>' +
            (indice === 0
                ? ''
                : '<button type="button" data-perfil-menu-principal>Tornar principal</button>') +
            '<button type="button" class="perfil-foto-menu-remover" data-perfil-menu-remover>Remover</button>' +
            '<button type="button" class="perfil-foto-menu-cancelar" data-perfil-menu-fechar>Cancelar</button>' +
            '</div>';
        document.body.appendChild(menu);
        const trocar = menu.querySelector('[data-perfil-trocar]');
        if (trocar) trocar.focus();
    }

    function abrirGaleria() {
        const input = elementos().input;
        if (input) input.click();
    }
    window.inicializarEtapaFotos = renderizar;
    window.pararCameraPerfil = function () {
        terminarArrasto(false);
        fecharMenu();
        fecharCamera();
    };
    window.validarFotosPerfil = function () {
        mostrarErro('');
        return true;
    };
    window.adicionarFotosPerfilAoFormData = function (formData) {
        let indiceNova = 0;
        formData.append('fotos_alteradas', fotosAlteradas ? '1' : '0');
        window.fotosPerfil.forEach(function (foto, indice) {
            if (foto.existente) {
                formData.append('ordem_fotos[]', 'existente:' + foto.dbId);
                return;
            }
            if (!foto.file) return;
            formData.append(
                'imagens[]',
                foto.file,
                nomeSeguro(foto.file.name || 'foto-perfil-' + (indice + 1) + '.jpg')
            );
            formData.append('ordem_fotos[]', 'nova:' + indiceNova);
            indiceNova++;
        });
        fotosRemovidas.forEach(function (id) {
            formData.append('fotos_remover[]', id);
        });
    };
    inicializarExistentes();
    window.addEventListener('pointerdown', prepararArrasto, true);
    window.addEventListener('pointermove', moverArrasto, true);
    window.addEventListener('pointerup', function (evento) {
        if (arrasto && evento.pointerId === arrasto.pointerId) terminarArrasto(true);
    }, ouvirCaptura);
    window.addEventListener('pointercancel', function (evento) {
        if (arrasto && evento.pointerId === arrasto.pointerId) terminarArrasto(false);
    }, ouvirCaptura);
    window.addEventListener('blur', function () {
        terminarArrasto(false);
    }, { signal: visita.signal });
    // Com a foto na mão, a página não desliza nem recua com o gesto de voltar.
    window.addEventListener('touchmove', function (evento) {
        if (!arrasto || !arrasto.ativo) return;
        if (evento.cancelable) evento.preventDefault();
        evento.stopPropagation();
    }, { capture: true, passive: false, signal: visita.signal });
    window.addEventListener('contextmenu', function (evento) {
        if (arrasto && arrasto.toque) evento.preventDefault();
    }, ouvirCaptura);
    window.addEventListener('click', function (evento) {
        if (Date.now() >= ignorarCliqueAte) return;
        ignorarCliqueAte = 0;
        evento.preventDefault();
        evento.stopImmediatePropagation();
    }, ouvirCaptura);
    /*
     * Corre antes de camara-nativa.js (que trata estes toques na app e os interrompe):
     * decide se a próxima foto escolhida substitui uma foto ou se junta às outras.
     */
    window.addEventListener(
        'click',
        function (evento) {
            const alvo = evento.target && typeof evento.target.closest === 'function' ? evento.target : null;
            if (!alvo) return;
            if (alvo.closest('[data-perfil-trocar]')) {
                substituirId = menuFotoId;
                window.setTimeout(fecharMenu, 0);
                return;
            }
            if (alvo.closest('#perfil-tirar-foto, #perfil-escolher-fotos, .perfil-foto-placeholder')) {
                substituirId = null;
            }
        },
        ouvirCaptura
    );
    $(document).on('click.perfilFotos', '[data-perfil-trocar]', abrirGaleria);
    $(document).on('click.perfilFotos', '[data-perfil-menu-fechar]', fecharMenu);
    $(document).on('click.perfilFotos', '[data-perfil-menu-principal]', function () {
        const id = menuFotoId;
        fecharMenu();
        if (id) tornarPrincipal(id);
    });
    $(document).on('click.perfilFotos', '[data-perfil-menu-remover]', function () {
        const id = menuFotoId;
        fecharMenu();
        if (id) removerFoto(id);
    });
    $(document).on('click.perfilFotos', '.perfil-foto-cartao', function () {
        abrirMenu(String(this.dataset.id || ''));
    });
    $(document).on('keydown.perfilFotos', '.perfil-foto-cartao', function (evento) {
        if (evento.target !== this || (evento.key !== 'Enter' && evento.key !== ' ')) return;
        evento.preventDefault();
        abrirMenu(String(this.dataset.id || ''));
    });
    $(document).on('keydown.perfilFotos', function (evento) {
        if (evento.key === 'Escape' && menuFotoId) fecharMenu();
    });
    $(document).on('click.perfilFotos', '#perfil-tirar-foto', iniciarCamera);
    $(document).on(
        'click.perfilFotos',
        '#perfil-escolher-fotos, #perfil-abrir-galeria-camera, .perfil-foto-placeholder',
        abrirGaleria
    );
    $(document).on('change.perfilFotos', '#perfil-input-fotos', function () {
        if (!this.files || !this.files.length) {
            return;
        }
        adicionarFicheiros(this.files);
        this.value = '';
        fecharCamera();
    });
    $(document).on('click.perfilFotos', '.perfil-remover-foto', function (evento) {
        evento.stopPropagation();
        removerFoto(String($(this).data('id')));
    });
    $(document).on('click.perfilFotos', '.perfil-definir-principal', function (evento) {
        evento.stopPropagation();
        tornarPrincipal(String($(this).data('id')));
    });
    $(document).on('click.perfilFotos', '#perfil-fechar-camera', fecharCamera);
    $(document).on('click.perfilFotos', '#perfil-capturar-foto', capturarFoto);
    $(document).on('click.perfilFotos', '#perfil-trocar-camera', function () {
        cameraPerfil = cameraPerfil === 'user' ? 'environment' : 'user';
        iniciarCamera();
    });
    function libertarRecursos() {
        terminarArrasto(false);
        fecharMenu();
        esperas.forEach(function (espera) {
            window.clearTimeout(espera);
        });
        esperas.clear();
        fecharCamera();
        window.fotosPerfil.forEach(libertarUrl);
    }
    window.addEventListener('pagehide', libertarRecursos, { signal: visita.signal });
    document.addEventListener('margot:page-leave', function () {
        libertarRecursos();
        visita.abort();
        $(document).off('.perfilFotos');
    }, { once: true, signal: visita.signal });
})(window, document, jQuery);
