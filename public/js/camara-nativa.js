(function (window, document) {
    'use strict';

    var operacaoAtual = null;
    // Tempo para um toque repetido não abrir a câmara duas vezes.
    var INTERVALO_TOQUES = 1000;

    /*
     * Se o ecrã nativo fechar sem responder, a operação ficaria "em curso" para sempre.
     * Quem consegue tocar outra vez no botão já não o tem aberto, por isso o novo toque
     * substitui a operação à espera. Só não a substitui enquanto se leem as fotos escolhidas.
     */
    function ocupado() {
        return Boolean(
            operacaoAtual &&
            (operacaoAtual.aLer || Date.now() - operacaoAtual.inicio < INTERVALO_TOQUES)
        );
    }

    /*
     * A app carrega o site remoto: Capacitor.registerPlugin não existe lá, só Capacitor.Plugins.
     * A foto vem em base64 porque a página não pode ler ficheiros do telemóvel (origem e CSP).
     */
    function obterCamera() {
        var capacitor = window.Capacitor;
        if (!capacitor || typeof capacitor.isNativePlatform !== 'function' || !capacitor.isNativePlatform()) {
            return null;
        }
        var plugin = capacitor.Plugins && capacitor.Plugins.Camera;
        return plugin && typeof plugin.getPhoto === 'function' ? plugin : null;
    }

    function erroFoiCancelamento(erro) {
        var codigo = String(erro && erro.code ? erro.code : '');
        var mensagem = String(erro && erro.message ? erro.message : '').toLowerCase();
        return ['OS-PLUG-CAMR-0006', 'OS-PLUG-CAMR-0020'].indexOf(codigo) !== -1 || mensagem.indexOf('cancel') !== -1;
    }

    function erroFoiPermissao(erro) {
        var codigo = String(erro && erro.code ? erro.code : '');
        var mensagem = String(erro && erro.message ? erro.message : '').toLowerCase();
        return (
            ['OS-PLUG-CAMR-0003', 'OS-PLUG-CAMR-0005'].indexOf(codigo) !== -1 || mensagem.indexOf('permission') !== -1 ||
            mensagem.indexOf('denied') !== -1
        );
    }

    function mostrarErro(erro) {
        var elementoErro = document.querySelector('#perfil-fotos-erro');
        if (!elementoErro) return;
        elementoErro.textContent = erroFoiPermissao(erro)
            ? 'Não foi possível aceder à câmara ou às fotografias. Ativa a permissão nas definições do telefone.'
            : 'Não foi possível adicionar este ficheiro. Tenta novamente.';
    }

    function ficheiroDaFoto(foto) {
        var base64 = foto && foto.base64String;
        if (!base64) {
            throw new Error('A câmara não devolveu a fotografia.');
        }
        var texto = window.atob(base64);
        var bytes = new Uint8Array(texto.length);
        for (var i = 0; i < texto.length; i += 1) bytes[i] = texto.charCodeAt(i);
        var formato = String(foto.format || 'jpeg').toLowerCase().replace('jpg', 'jpeg');
        return new window.File([bytes], 'margot-foto-' + Date.now() + '.' + (formato === 'jpeg' ? 'jpg' : formato), {
            type: 'image/' + formato,
            lastModified: Date.now()
        });
    }

    function colocarNoInput(ficheiro) {
        var input = document.getElementById('perfil-input-fotos');
        if (!input) return;
        var transferencia = new window.DataTransfer();
        transferencia.items.add(ficheiro);
        input.files = transferencia.files;
        input.dispatchEvent(new window.Event('change', { bubbles: true }));
    }

    async function tirarFotoDePerfil(camera) {
        if (ocupado()) return;
        var esta = { inicio: Date.now(), aLer: false };
        operacaoAtual = esta;
        try {
            var foto = await camera.getPhoto({
                source: 'CAMERA',
                direction: 'FRONT',
                resultType: 'base64',
                quality: 88,
                width: 2048,
                height: 2048,
                correctOrientation: true,
                allowEditing: false,
                saveToGallery: false
            });
            if (operacaoAtual !== esta) return;
            esta.aLer = true;
            colocarNoInput(ficheiroDaFoto(foto));
        } catch (erro) {
            if (operacaoAtual === esta && !erroFoiCancelamento(erro)) {
                console.error('[Margot Camera]', erro);
                mostrarErro(erro);
            }
        } finally {
            if (operacaoAtual === esta) operacaoAtual = null;
        }
    }

    // Só «Tirar foto» usa o ecrã nativo. A galeria e os anexos do chat abrem pelo seletor de ficheiros do sistema.
    document.addEventListener(
        'click',
        function (evento) {
            if (!evento.target || typeof evento.target.closest !== 'function') return;
            if (!evento.target.closest('#perfil-tirar-foto')) return;
            var camera = obterCamera();
            if (!camera) return;
            evento.preventDefault();
            evento.stopImmediatePropagation();
            tirarFotoDePerfil(camera);
        },
        true
    );
})(window, document);
