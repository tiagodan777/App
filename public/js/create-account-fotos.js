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
            (indice === 0 ? 'Foto principal' : 'Foto ' + (indice + 1)) + '. Toca para trocar, tornar principal ou remover.'
        );
        const imagem = document.createElement('img');
        imagem.alt = '';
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
        lista.innerHTML = '';
        window.fotosPerfil.forEach(function (foto, indice) {
            lista.appendChild(criarCartao(foto, indice));
        });
        for (let indice = window.fotosPerfil.length; indice < MAX_FOTOS; indice++) {
            lista.appendChild(criarPlaceholder());
        }
    }

    function aplicarEspelho(video) {
        const transformacao = cameraPerfil === 'user' ? 'scaleX(-1)' : 'none';
        video.style.transform = transformacao;
        video.style.webkitTransform = transformacao;
    }

    async function iniciarCamera() {
        const ui = elementos();
        if (!ui.interfaceCamera || !ui.video || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            mostrarErro('A câmara não está disponível neste dispositivo.');
            return;
        }
        pararCamera();
        try {
            streamPerfil = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: cameraPerfil },
                    width: { ideal: 1920 },
                    height: { ideal: 1440 },
                    aspectRatio: { ideal: 4 / 3 }
                },
                audio: false
            });
            ui.video.srcObject = streamPerfil;
            aplicarEspelho(ui.video);
            ui.interfaceCamera.style.display = 'flex';
            if (ui.conteudo) {
                ui.conteudo.style.display = 'none';
            }
            document.body.classList.add('perfil-camera-aberta');
            await ui.video.play();
        } catch (erro) {
            console.error(erro);
            mostrarErro('Não foi possível abrir a câmara. Verifica as permissões.');
            fecharCamera();
        }
    }

    function pararCamera() {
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
        true
    );
    $(document).on('click', '[data-perfil-trocar]', abrirGaleria);
    $(document).on('click', '[data-perfil-menu-fechar]', fecharMenu);
    $(document).on('click', '[data-perfil-menu-principal]', function () {
        const id = menuFotoId;
        fecharMenu();
        if (id) tornarPrincipal(id);
    });
    $(document).on('click', '[data-perfil-menu-remover]', function () {
        const id = menuFotoId;
        fecharMenu();
        if (id) removerFoto(id);
    });
    $(document).on('click', '.perfil-foto-cartao', function () {
        abrirMenu(String(this.dataset.id || ''));
    });
    $(document).on('keydown', '.perfil-foto-cartao', function (evento) {
        if (evento.target !== this || (evento.key !== 'Enter' && evento.key !== ' ')) return;
        evento.preventDefault();
        abrirMenu(String(this.dataset.id || ''));
    });
    $(document).on('keydown', function (evento) {
        if (evento.key === 'Escape' && menuFotoId) fecharMenu();
    });
    $(document).on('click', '#perfil-tirar-foto', iniciarCamera);
    $(document).on(
        'click',
        '#perfil-escolher-fotos, #perfil-abrir-galeria-camera, .perfil-foto-placeholder',
        abrirGaleria
    );
    $(document).on('change', '#perfil-input-fotos', function () {
        if (!this.files || !this.files.length) {
            return;
        }
        adicionarFicheiros(this.files);
        this.value = '';
        fecharCamera();
    });
    $(document).on('click', '.perfil-remover-foto', function (evento) {
        evento.stopPropagation();
        removerFoto(String($(this).data('id')));
    });
    $(document).on('click', '.perfil-definir-principal', function (evento) {
        evento.stopPropagation();
        tornarPrincipal(String($(this).data('id')));
    });
    $(document).on('click', '#perfil-fechar-camera', fecharCamera);
    $(document).on('click', '#perfil-capturar-foto', capturarFoto);
    $(document).on('click', '#perfil-trocar-camera', function () {
        cameraPerfil = cameraPerfil === 'user' ? 'environment' : 'user';
        iniciarCamera();
    });
    window.addEventListener('pagehide', function () {
        fecharMenu();
        esperas.forEach(function (espera) {
            window.clearTimeout(espera);
        });
        esperas.clear();
        pararCamera();
        window.fotosPerfil.forEach(libertarUrl);
    });
})(window, document, jQuery);
