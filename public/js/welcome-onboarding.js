(() => {
  'use strict';

  if (window.MargotWelcome) return;

  const script = document.currentScript;
  const base = new URL('../', script.src);

  const profiles = Object.freeze({
    Sofia: {
      file: 'media/onboarding/sofia.jpg',
      size: '180% auto',
      position: '46% 44%'
    },
    Lara: {
      file: 'media/onboarding/lara.jpg',
      size: 'cover',
      position: '48% 28%'
    },
    Alex: {
      file: 'media/onboarding/alex.jpg',
      size: 'auto 260%',
      position: '56% 6%'
    },
    Miguel: {
      file: 'media/onboarding/miguel.jpg',
      size: '140% auto',
      position: '49% 48%'
    }
  });

  const fallback = new URL('imagens/fotos-perfil/default.webp', base).href;
  const text = (pt, en) => (window.MargotI18n?.language === 'en' ? en : pt);
  const member = () => String(window.membroId || '');
  const home = () => document.getElementById('gridCanvas');

  const gate = () =>
    !window.MargotNativeVersion ||
    window.MargotNativeVersion.getState() === 'allowed';

  const auth = (state) => state?.authorization ?? state?.permission;

  const pending = (state) =>
    ['not_determined', 'prompt', 'prompt-with-rationale'].includes(auth(state));

  const pref = (key) => window.MargotPreferencias?.obter(key);
  const memory = new Set();

  let active;
  let cancelActive;
  let inviteTimer;
  let inviteHost;

  function read(id, name) {
    const key = 'margot-welcome-v2:' + id + ':' + name;

    try {
      return memory.has(key) || localStorage.getItem(key) === '1';
    } catch (_) {
      return memory.has(key);
    }
  }

  function save(id, name) {
    const key = 'margot-welcome-v2:' + id + ':' + name;
    memory.add(key);

    try {
      localStorage.setItem(key, '1');
    } catch (_) {}
  }

  function ownPhoto(img) {
    let src = fallback;

    try {
      const url = new URL(script.dataset.photo || fallback, location.href);
      if (url.origin === location.origin) src = url.href;
    } catch (_) {}

    img.alt = text('Tu', 'You');

    img.onerror = () => {
      img.onerror = null;
      img.src = fallback;
    };

    img.src = src;
  }

  const css = `
    :host{font-family:-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif;color:#19171b;--red:#e12346;display:block;height:100%;color-scheme:light;}
    *{box-sizing:border-box;}
    [hidden]{display:none !important;}
    button,input{font:inherit;}
    button{cursor:pointer;-webkit-tap-highlight-color:transparent;}
    button:focus-visible,a:focus-visible{outline:3px solid var(--red);outline-offset:4px;}
    .view{position:relative;isolation:isolate;display:flex;flex-direction:column;height:100%;min-height:0;overflow:auto;background:#fdfcf9;}
    .background{position:absolute;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none;}
    .instruction{flex:none;padding:max(24px,env(safe-area-inset-top)) 24px 18px;text-align:center;background:linear-gradient(#fdfcf9 72%,#fdfcf900);}
    .label{font-size:11px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:#8b7e83;margin-bottom:13px;}
    h1{font-size:clamp(26px,6.7vw,32px);font-weight:700;line-height:1.13;letter-spacing:-.045em;margin:0 auto 12px;max-width:19ch;}
    h1:focus{outline:none;}
    p{font-size:17px;line-height:1.45;margin:0 auto;max-width:31ch;color:#6b6068;}
    .content{position:relative;flex:1;min-height:240px;display:flex;align-items:center;justify-content:center;}
    .actions{display:grid;gap:10px;padding:14px 24px max(20px,env(safe-area-inset-bottom));flex:none;}
    .actions:empty{display:none;}
    .action{width:100%;min-height:52px;padding:14px 20px;border:0;border-radius:999px;background:var(--red);color:white;font-size:17px;font-weight:600;letter-spacing:-.02em;}
    .secondary{background:transparent;color:#81727a;font-size:14px;font-weight:500;min-height:38px;padding:9px;}
    .action:disabled{cursor:default;}
    .nav{flex:none;min-height:68px;position:relative;padding:0 24px max(12px,env(safe-area-inset-bottom));pointer-events:none;}
    .nav-bar{height:54px;border-radius:999px;background:#ede9e7d9;display:flex;align-items:center;justify-content:space-around;backdrop-filter:blur(12px);}
    .nav-bar img{width:24px;height:24px;object-fit:contain;}
    .nav-bar span{display:grid;place-items:center;width:22%;height:42px;border-radius:999px;}
    .nav-bar span:first-child{background:#ffffff90;}
    .stage{position:absolute;inset:0 8px 25px;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;}
    .peer,.self{position:absolute;left:0;top:0;width:62px;height:62px;border-radius:50%;border:2px solid #fff;box-shadow:0 5px 20px #2017201a;background-size:cover;background-color:#eee8e6;object-fit:cover;transform:translate(-50%,-50%);touch-action:none;padding:0;}
    .peer:active{box-shadow:0 4px 20px #e1234633;}
    .self{pointer-events:none;}
    .peer::after{content:'';position:absolute;inset:-6px;border:1px solid #e1234626;border-radius:50%;opacity:0;transition:opacity .2s;}
    .peer:first-of-type::after{opacity:1;}
    .small{position:absolute;left:12px;right:12px;bottom:0;text-align:center;font-size:12px;line-height:1.4;color:#887981;pointer-events:none;}
    .menu .content{align-items:flex-end;min-height:350px;padding:0 12px;}
    .sheet{width:100%;max-width:430px;background:#fff;box-shadow:0 -8px 35px #24111e12;border-radius:38px 38px 24px 24px;padding:12px 18px 24px;display:flex;flex-direction:column;align-items:center;gap:14px;}
    .handle{width:46px;height:4px;border-radius:99px;background:#e3dfe1;margin:0 0 4px;}
    .portrait{width:clamp(110px,29vw,146px);height:clamp(110px,29vw,146px);flex:none;border-radius:50%;border:3px solid #fff;box-shadow:0 8px 28px #25132314;background-size:cover;background-color:#f1ecea;}
    .person-name{font-size:25px;font-weight:700;letter-spacing:-.04em;line-height:1.2;margin:0;text-align:center;width:100%;}
    .example-tag{font-size:11px;color:#97858e;margin-top:-8px;}
    .hey{display:block;flex:none;width:146px;min-height:50px;border:0;border-radius:999px;background:var(--red);color:white;font-size:23px;font-weight:700;margin:0 0 7px;box-shadow:0 8px 20px #e123461a;}
    .composer{width:100%;min-height:48px;border:1px solid #e3dfe7;border-radius:999px;padding:4px;display:flex;gap:9px;align-items:center;background:#f5f4f8;}
    .composer .inert-icon{display:grid;place-items:center;flex:0 0 29px;color:#242126;}
    .composer svg{width:22px;height:22px;display:block;}
    .composer input{min-width:0;width:100%;flex:1;border:0;outline:none;background:transparent;font-size:15px;color:#28232a;pointer-events:none;}
    .send{width:38px;height:38px;flex:0 0 38px;border-radius:50%;display:grid;place-items:center;border:0;background:#7955ff;color:#fff;padding:8px;}
    .send svg{width:23px;height:23px;}
    .success .content,.paper .content{flex:1;min-height:180px;align-items:center;}
    .paper .instruction,.success .instruction{padding-top:max(32px,env(safe-area-inset-top));background:linear-gradient(#fdfcf9 80%,#fdfcf900);}
    .visual{position:relative;width:220px;height:220px;display:grid;place-items:center;margin:12px auto;}
    .visual::before,.visual::after{content:'';position:absolute;border:1px solid #e1234612;border-radius:50%;inset:0;}
    .visual::after{inset:28px;}
    .visual img{width:82px;height:82px;object-fit:cover;border-radius:50%;border:3px solid white;box-shadow:0 8px 25px #35243014;}
    .visual-label{position:absolute;left:12px;right:12px;bottom:0;text-align:center;font-size:12px;color:#8b7c84;}
    .receipt{display:flex;flex-direction:column;align-items:center;gap:18px;}
    .receipt .portrait{width:112px;height:112px;}
    .bubble{font-size:23px;font-weight:650;line-height:1.2;background:var(--red);color:white;border-radius:25px 25px 25px 6px;padding:16px 30px;box-shadow:0 10px 26px #e123461a;}
    .pocket-scene{height:220px;position:relative;overflow:hidden;width:230px;margin:0 auto;}
    .phone{position:absolute;left:80px;top:12px;width:70px;height:132px;border:5px solid #33313a;border-radius:17px;background:#fff;display:grid;place-items:center;animation:pocket 8s ease-in-out infinite;}
    .phone img{width:44px;height:44px;border-radius:50%;object-fit:cover;}
    .pocket{position:absolute;top:115px;left:30px;width:170px;height:150px;background:#899aae;border:2px dashed #e1e5ec;border-radius:5px 5px 60px 60px;box-shadow:0 0 0 7px #899aae;}
    @keyframes pocket{
      0%,22%,100%{transform:translateY(0) rotate(-8deg);}
      45%,80%{transform:translateY(105px);}
    }
    :host([data-paused]) *{animation-play-state:paused !important;}
    @media (prefers-reduced-motion:reduce){
      *{animation:none !important;transition:none !important;}
    }
    @media (max-height:700px){
      .instruction{padding-bottom:12px;}
      h1{font-size:26px;margin-bottom:8px;}
      p{font-size:16px;}
      .label{margin-bottom:9px;}
      .menu .content{min-height:300px;}
      .sheet{gap:10px;padding-bottom:17px;}
      .portrait{width:106px;height:106px;}
      .person-name{font-size:23px;}
      .hey{min-height:46px;margin-bottom:2px;}
      .actions{padding-top:10px;}
      .visual{width:170px;height:170px;}
    }
    .menu .content{min-height:400px;padding:0;overflow:visible;}
    .menu .stage,.menu .small{opacity:.28;pointer-events:none;}
    .sheet{position:relative;z-index:2;max-width:540px;padding:8px 16px 24px;border-radius:min(16vw,75px) min(16vw,75px) 0 0;gap:0;background:rgba(255,255,255,.975);box-shadow:0 -8px 28px #1412191c,0 -22px 55px #1412190e;}
    .handle{position:relative;flex:none;width:114px;height:24px;margin:-8px 0 0;padding:0;border:0;background:transparent;}
    .handle::after{content:'';position:absolute;top:8px;left:0;width:114px;height:3px;border-radius:999px;background:#17171b1f;}
    .profile-header{display:flex;flex-direction:column;align-items:center;width:100%;margin-top:10px;gap:0;}
    .sheet .portrait{width:min(39vw,164px);height:min(39vw,164px);border-width:2px;}
    .sheet .person-name{margin:12px 0 0;font-size:26px;font-weight:750;line-height:1.04;}
    .sheet .example-tag{margin:6px 0 0;line-height:1.3;}
    .sheet .hey{min-width:148px;width:auto;height:58px;min-height:58px;padding:0 32px;margin:15px auto 0;font-size:21px;font-weight:760;box-shadow:none;}
    .sheet .composer{flex:none;margin:16px 0 0;gap:4px;background:#f3f3f7;border-color:#17171b18;}
    .composer .inert-icon{flex:0 0 38px;height:38px;}
    .sheet .microphone{display:none;}
    .composer input{font-size:16px;padding:0 6px;}
    .send{background:#7657ff;}
    .flying-message{position:absolute;left:50%;top:62%;pointer-events:none;padding:12px 22px;border-radius:22px 22px 22px 5px;background:var(--red);color:white;font-weight:700;opacity:0;}
    .send-notice{flex:none;display:flex;align-items:center;gap:12px;margin:0 20px 14px;padding:14px 16px;border:1px solid #e123461c;border-radius:20px;background:#fff8f8;}
    .notice-mark{flex:none;display:grid;place-items:center;width:34px;height:34px;background:var(--red);color:white;border-radius:50%;font-size:18px;}
    .send-notice strong{display:block;font-size:15px;line-height:1.35;}
    .send-notice p{font-size:13px;line-height:1.4;margin:4px 0 0;max-width:none;color:#7b626b;}
    @media(max-height:740px){
      .menu .instruction{padding-top:max(18px,env(safe-area-inset-top));padding-bottom:12px;}
      .menu .content{min-height:300px;}
      .sheet{padding-bottom:16px;}
      .sheet .portrait{width:110px;height:110px;}
      .sheet .person-name{font-size:24px;margin-top:10px;}
      .sheet .hey{height:50px;min-height:50px;margin-top:12px;}
      .sheet .composer{margin-top:12px;}
      .send-notice{padding:10px 14px;margin-bottom:10px;}
    }
    .tip{position:fixed;z-index:2147483000;top:max(18px,env(safe-area-inset-top));left:16px;right:16px;max-width:420px;margin:auto;padding:22px 48px 22px 22px;background:#fdfcf9;box-shadow:0 8px 35px #21151c24;border-radius:24px;}
    .tip strong{font-size:19px;}
    .tip p{font-size:16px;margin:10px 0;}
    .tip a{color:#c91d3e;font-weight:700;}
    .tip button{position:absolute;right:10px;top:10px;width:32px;height:32px;border:0;border-radius:50%;background:#eee9e9;}
  `;

  // Ecrãs de permissões: cenas animadas, texto grande e um esboço do alerta do sistema com a opção certa.
  const sceneCss = `
    .paper{background:#fdfaf6;}
    .paper .background{display:none;}
    .paper::before{content:'';position:absolute;z-index:-1;left:-25%;right:-25%;top:-28%;height:78%;background:radial-gradient(closest-side,#ffd6de,#ffd6de00);pointer-events:none;animation:glow 9s ease-in-out infinite alternate;}
    @keyframes glow{from{transform:translate3d(-5%,0,0) scale(1);}to{transform:translate3d(5%,4%,0) scale(1.1);}}
    .paper .instruction{order:2;flex:none;text-align:left;padding:4px 28px 0;background:none;}
    .paper .content{order:1;flex:1 0 auto;min-height:0;padding:max(42px,calc(env(safe-area-inset-top) + 32px)) 12px 4px;}
    .paper .actions{order:3;padding:18px 28px max(22px,env(safe-area-inset-bottom));}
    .paper .label{color:var(--red);font-size:12px;font-weight:800;letter-spacing:.13em;margin:0 0 10px;}
    .paper h1{font-size:clamp(30px,8.4vw,40px);font-weight:850;line-height:1.03;letter-spacing:-.05em;max-width:15ch;margin:0 0 10px;color:#17131a;}
    .paper .instruction p{font-size:clamp(16.5px,4.5vw,18.5px);line-height:1.4;max-width:34ch;margin:0;color:#5b5059;}
    .paper .action{min-height:58px;font-size:18px;font-weight:750;box-shadow:0 14px 30px -12px #e12346b3;transition:transform .18s cubic-bezier(.2,.9,.3,1.4);}
    .paper .action:active{transform:scale(.96);}
    .paper .secondary{box-shadow:none;min-height:44px;font-size:16px;font-weight:600;color:#85757d;}
    .hint{display:flex;gap:10px;align-items:flex-start;margin:14px 0 0;padding:11px 14px;border-radius:16px;background:#fff;box-shadow:0 10px 26px -18px #2a141f66,inset 0 0 0 1px #e123461a;font-size:15px;line-height:1.35;color:#3d3239;max-width:34ch;}
    .hint::before{content:'';flex:none;width:10px;height:10px;margin-top:5px;border-radius:50%;background:var(--red);box-shadow:0 0 0 5px #e1234622;animation:beat 1.6s ease-in-out infinite;}
    @keyframes beat{50%{box-shadow:0 0 0 9px #e1234608;}}
    .progress{position:absolute;z-index:4;top:max(16px,calc(env(safe-area-inset-top) + 10px));left:28px;right:28px;display:flex;gap:6px;pointer-events:none;}
    .progress i{position:relative;flex:1;height:4px;border-radius:99px;background:#e123461f;overflow:hidden;}
    .progress i.done::after,.progress i.now::after{content:'';position:absolute;inset:0;border-radius:inherit;background:var(--red);}
    .progress i.now::after{animation:fill .9s cubic-bezier(.2,.8,.2,1) .15s both;}
    @keyframes fill{from{transform:translateX(-101%);}}
    .scene{position:relative;width:min(92vw,380px);height:clamp(220px,40vh,350px);--d:min(70vw,29vh,270px);}
    .scene.tall{--d:min(76vw,36vh,310px);}
    .zoom{position:absolute;left:50%;top:0;width:var(--d);height:var(--d);margin-left:calc(var(--d) / -2);animation:zoomout 1.4s cubic-bezier(.16,1,.3,1) both;}
    .tall .zoom{top:50%;margin-top:calc(var(--d) / -2);}
    @keyframes zoomout{from{transform:scale(2.3);opacity:0;}30%{opacity:1;}}
    .ring{position:absolute;inset:0;border-radius:50%;border:2px solid #e1234666;animation:ring 3.6s cubic-bezier(.2,.6,.3,1) infinite;}
    .ring:nth-child(2){animation-delay:1.2s;}
    .ring:nth-child(3){animation-delay:2.4s;}
    @keyframes ring{from{transform:scale(.24);opacity:.95;}to{transform:scale(1.06);opacity:0;}}
    .orbit{position:absolute;inset:5%;border-radius:50%;border:1.5px dashed #e1234659;animation:spin 50s linear infinite;}
    @keyframes spin{to{transform:rotate(360deg);}}
    .distance{position:absolute;left:50%;top:0;transform:translate(-50%,-30%);padding:5px 11px;border-radius:99px;background:#fff;color:var(--red);font-size:12px;font-weight:800;white-space:nowrap;box-shadow:0 8px 20px -8px #e1234677;animation:pop .6s cubic-bezier(.3,1.6,.4,1) 1.1s both;}
    .me{position:absolute;left:50%;top:50%;width:31%;height:31%;margin:-15.5% 0 0 -15.5%;border-radius:50%;object-fit:cover;border:4px solid #fff;box-shadow:0 0 0 3px var(--red),0 18px 34px -10px #e1234699;background:#f1e8ea;}
    .face{position:absolute;width:20%;height:20%;margin:-10% 0 0 -10%;border-radius:50%;border:3px solid #fff;background-color:#eadfe2;background-repeat:no-repeat;box-shadow:0 10px 24px -8px #2a141f66;animation:pop .75s cubic-bezier(.3,1.6,.4,1) both,bob 4.2s ease-in-out infinite;}
    .face.f1{left:18%;top:30%;animation-delay:.5s,1.2s;}
    .face.f2{left:83%;top:24%;animation-delay:.7s,2s;}
    .face.f3{left:80%;top:76%;animation-delay:.9s,.4s;}
    .face.f4{left:24%;top:80%;animation-delay:1.1s,2.8s;}
    @keyframes pop{from{transform:scale(0);}}
    @keyframes bob{50%{translate:0 -7px;}}
    .bubble{position:absolute;padding:7px 13px;border-radius:16px 16px 16px 4px;background:var(--red);color:#fff;font-size:14px;font-weight:800;white-space:nowrap;box-shadow:0 12px 24px -10px #e12346cc;transform-origin:0 100%;animation:bubble 5s cubic-bezier(.3,1.5,.4,1) 1.6s infinite both;}
    .zoom .bubble{left:28%;top:12%;}
    @keyframes bubble{0%{transform:scale(0);opacity:0;}8%,70%{transform:scale(1);opacity:1;}80%,100%{transform:scale(.6);opacity:0;}}
    .caption{position:absolute;left:0;right:0;bottom:0;text-align:center;font-size:13px;color:#8a7a82;}
    .mock{position:absolute;z-index:3;left:50%;bottom:0;width:min(78vw,286px);font-family:-apple-system,BlinkMacSystemFont,Roboto,'Segoe UI',sans-serif;transform:translateX(-50%);animation:rise .85s cubic-bezier(.2,1.25,.35,1) .95s both;}
    @keyframes rise{from{opacity:0;transform:translate(-50%,46px) scale(.9);}}
    .mock.ios{border-radius:15px;background:#f3f2f7f5;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);box-shadow:0 28px 54px -20px #24101c80,0 0 0 1px #0000000a;text-align:center;overflow:hidden;}
    .mock.ios b{display:block;padding:12px 16px 10px;font-size:13px;line-height:1.28;font-weight:650;color:#1c1c1e;}
    .mock.ios span{position:relative;display:block;padding:9px 12px;border-top:1px solid #3c3c4326;font-size:14.5px;line-height:1.25;color:#0a7aff;}
    .mock.ios.row{display:grid;grid-template-columns:1fr 1fr;}
    .mock.ios.row b{grid-column:1/-1;}
    .mock.ios.row span+span{border-left:1px solid #3c3c4326;}
    .mock.android{border-radius:24px;background:#f7f2f8;box-shadow:0 28px 54px -20px #24101c80,0 0 0 1px #0000000a;padding:13px 12px 10px;text-align:center;}
    .mock.android b{display:block;margin:0 6px 9px;font-size:13px;line-height:1.28;font-weight:600;color:#1d1b20;}
    .mock.android span{position:relative;display:block;margin-top:5px;padding:7px 10px;border-radius:99px;background:#ebe1f0;font-size:13.5px;font-weight:600;color:#4a3f5c;}
    .mock .pick{color:var(--red) !important;font-weight:750 !important;background:#fff !important;box-shadow:inset 0 0 0 2px var(--red);animation:pick 1.8s ease-in-out 2s infinite;}
    @keyframes pick{50%{box-shadow:inset 0 0 0 2px var(--red),0 0 0 7px #e1234626;}}
    .opt.pick::after{content:'';position:absolute;right:12px;top:50%;width:26px;height:26px;margin-top:-13px;border-radius:50%;background:#e1234638;border:2px solid #fff;box-shadow:0 6px 14px -4px #2a141f66;animation:tap 1.8s ease-in-out 1.9s infinite both;}
    @keyframes tap{0%{transform:scale(1.4);opacity:0;}20%{transform:scale(1);opacity:1;}40%{transform:scale(.72);}55%,100%{transform:scale(1);opacity:1;}}
    .precision{display:flex;gap:14px;justify-content:center;margin:0 0 6px;}
    .precision i{display:grid;justify-items:center;gap:5px;font-style:normal;font-size:12px;font-weight:600;color:#49454f;}
    .precision i::before{content:'';width:44px;height:44px;border-radius:50%;background:radial-gradient(circle,#6750a4 0 4px,#6750a438 5px 12px,#e6dcee 13px);}
    .precision i+i::before{background:radial-gradient(circle,#6750a42e 0 18px,#e6dcee 19px);}
    .precision i.chosen{color:var(--red);}
    .precision i.chosen::before{box-shadow:0 0 0 3px var(--red);animation:pick 1.8s ease-in-out 2s infinite;}
    .pocketscene .phone2{position:absolute;z-index:1;left:50%;top:3%;width:24%;height:50%;margin-left:-12%;padding:5px;border-radius:20px;background:#1d1a21;box-shadow:0 18px 30px -16px #1d1a21aa;animation:slide 6s cubic-bezier(.65,0,.3,1) infinite;}
    .phone2 img{display:block;width:100%;height:100%;border-radius:15px;object-fit:cover;}
    @keyframes slide{0%,14%{transform:translateY(-4%) rotate(-7deg);}34%,82%{transform:translateY(36%) rotate(0);}100%{transform:translateY(-4%) rotate(-7deg);}}
    .jeans{position:absolute;z-index:2;left:50%;top:34%;width:86%;height:42%;margin-left:-43%;border-radius:22px 22px 34px 34px;background:linear-gradient(165deg,#6f8fb8,#47689b 55%,#3a5886);box-shadow:inset 0 3px 0 #ffffff2e,0 26px 36px -26px #1b2c46aa;overflow:hidden;}
    .jeans::before{content:'';position:absolute;left:22%;right:22%;top:-2px;bottom:16%;border:2px dashed #f2d29acc;border-top:0;border-radius:0 0 48% 48%/0 0 42% 42%;background:#2f4c7a33;}
    .jeans::after{content:'';position:absolute;left:4%;right:4%;top:9%;border-top:2px dashed #f2d29a80;}
    .wave{position:absolute;z-index:3;left:50%;top:32%;width:60%;aspect-ratio:1;margin:-30% 0 0 -30%;border-radius:50%;border:2.5px solid #e12346;opacity:0;animation:wave 6s ease-out infinite;}
    .wave+.wave{animation-delay:.6s;}
    @keyframes wave{0%,36%{transform:scale(.2);opacity:0;}40%{opacity:.85;}62%,100%{transform:scale(1.25);opacity:0;}}
    .pocketscene .bubble{z-index:4;left:60%;top:4%;animation:bubble2 6s cubic-bezier(.3,1.5,.4,1) infinite both;}
    @keyframes bubble2{0%,44%{transform:scale(0);opacity:0;}50%,78%{transform:scale(1);opacity:1;}86%,100%{transform:scale(.6);opacity:0;}}
    .page{position:absolute;left:50%;top:50%;width:min(86vw,326px);padding:14px 14px 10px;border-radius:26px;background:#fff;box-shadow:0 30px 60px -26px #2a141f66,0 0 0 1px #0000000a;font-family:Roboto,'Segoe UI',-apple-system,BlinkMacSystemFont,sans-serif;text-align:left;transform:translate(-50%,-50%);animation:pagein .9s cubic-bezier(.2,1.15,.3,1) .2s both;}
    @keyframes pagein{from{opacity:0;transform:translate(-50%,-34%) scale(.88);}}
    .page .top{display:flex;gap:10px;align-items:center;margin:0 4px 12px;font-size:15.5px;font-weight:600;color:#1d1b20;}
    .page .top::before{content:'←';font-size:18px;color:#49454f;}
    .appline{display:flex;gap:10px;align-items:center;margin:0 4px 8px;font-size:14px;font-weight:600;color:#1d1b20;}
    .appicon{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:9px;background:var(--red);color:#fff;font:800 15px/1 -apple-system,BlinkMacSystemFont,sans-serif;}
    .page small{display:block;margin:8px 6px 2px;font-size:11px;font-weight:600;letter-spacing:.05em;color:#6750a4;}
    .opt{position:relative;display:flex;gap:12px;align-items:center;padding:9px 44px 9px 8px;border-radius:14px;font-size:14px;line-height:1.25;color:#1d1b20;}
    .opt i{flex:none;width:18px;height:18px;border-radius:50%;border:2px solid #79747e;}
    .opt.pick{animation:rowpick 5s ease-in-out 1s infinite both;}
    .opt.pick i{animation:radio 5s ease-in-out 1s infinite both;}
    .opt.pick::after{animation:tap2 5s ease-in-out 1s infinite both;}
    @keyframes radio{0%,30%{border-color:#79747e;box-shadow:none;}36%,100%{border-color:var(--red);box-shadow:inset 0 0 0 3px #fff,inset 0 0 0 9px var(--red);}}
    @keyframes rowpick{0%,30%{background:#fff0;}36%,100%{background:#ffe6eb;color:var(--red);font-weight:700;}}
    @keyframes tap2{0%,8%{transform:scale(1.4);opacity:0;}18%{transform:scale(1);opacity:1;}30%{transform:scale(.7);}38%,80%{transform:scale(1);opacity:1;}92%,100%{opacity:0;}}
    .switch{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px;padding:11px 8px 3px;border-top:1px solid #0000000f;font-size:14px;color:#1d1b20;}
    .switch b{position:relative;flex:none;width:42px;height:25px;border-radius:99px;background:var(--red);box-shadow:0 0 0 0 #e1234633;animation:pick 1.8s ease-in-out 2.4s infinite;}
    .switch b::after{content:'';position:absolute;right:3px;top:3px;width:19px;height:19px;border-radius:50%;background:#fff;}
    .lock{position:absolute;left:50%;top:0;width:min(66vw,240px);height:84%;padding:13% 7% 0;margin-left:max(-33vw,-120px);border-radius:32px;background:linear-gradient(170deg,#2c1d34,#5a2140 58%,#e12346);box-shadow:0 30px 50px -26px #2a141fbb;overflow:hidden;animation:pop .8s cubic-bezier(.2,1.3,.3,1) both;}
    .time{color:#fff;font:300 44px/1 -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-.03em;text-align:center;margin-bottom:12px;}
    .note{display:grid;grid-template-columns:28px 1fr;gap:1px 9px;align-items:center;margin-top:8px;padding:9px 10px;border-radius:17px;background:#ffffffe0;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);text-align:left;animation:note .7s cubic-bezier(.2,1.3,.3,1) .7s both;}
    .note+.note{animation-delay:1.5s;}
    .note .appicon{grid-row:span 2;width:28px;height:28px;font-size:14px;}
    .note b{font-size:12px;color:#3a3138;}
    .note span{font-size:13px;line-height:1.25;color:#1d1a20;}
    @keyframes note{from{opacity:0;transform:translateY(-26px) scale(.9);}}
    .burst{position:absolute;left:50%;top:50%;width:min(46vw,190px);aspect-ratio:1;transform:translate(-50%,-50%);}
    .burst svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;}
    .disc{fill:var(--red);transform-origin:60px 60px;animation:disc .7s cubic-bezier(.3,1.6,.4,1) both;}
    .off .disc{fill:#b9adb3;}
    .tick{fill:none;stroke:#fff;stroke-width:9;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:90;stroke-dashoffset:90;animation:tick .55s ease-out .45s forwards;}
    .slash{fill:none;stroke:#fff;stroke-width:7;stroke-linecap:round;}
    .off svg{animation:wobble 2.8s ease-in-out .8s infinite;}
    @keyframes disc{from{transform:scale(0);}}
    @keyframes tick{to{stroke-dashoffset:0;}}
    @keyframes wobble{0%,100%{transform:rotate(0);}8%{transform:rotate(-7deg);}16%{transform:rotate(6deg);}24%{transform:rotate(0);}}
    .spark{position:absolute;left:50%;top:50%;width:11px;height:11px;margin:-5.5px;border-radius:50%;background:var(--red);opacity:0;animation:spark 1s cubic-bezier(.1,.8,.3,1) .4s both;}
    .spark:nth-child(3n){background:#ffb3c1;width:8px;height:8px;}
    .spark:nth-child(4n){background:#7955ff;}
    @keyframes spark{from{transform:rotate(var(--a)) translateY(0) scale(1);opacity:1;}to{transform:rotate(var(--a)) translateY(calc(var(--r) * -1)) scale(.3);opacity:0;}}
    .steps{list-style:none;margin:0;padding:0;display:grid;gap:9px;width:min(86vw,330px);}
    .steps li{display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:18px;background:#fff;box-shadow:0 12px 24px -18px #2a141f66,0 0 0 1px #00000008;font-size:16px;font-weight:650;color:#241d23;animation:stepin .6s cubic-bezier(.2,1.25,.3,1) both,glowstep 4.8s ease-in-out infinite;}
    .steps li::after{content:'›';margin-left:auto;font-size:24px;line-height:1;color:#b6a8af;}
    .steps li b{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:50%;background:#ffe4e9;color:var(--red);font-size:14px;}
    .steps li:last-child{background:var(--red);color:#fff;}
    .steps li:last-child b{background:#ffffff33;color:#fff;}
    .steps li:last-child::after{content:'✓';font-size:18px;color:#fff;}
    .steps li:nth-child(1){animation-delay:.1s,.6s;}
    .steps li:nth-child(2){animation-delay:.22s,1.8s;}
    .steps li:nth-child(3){animation-delay:.34s,3s;}
    .steps li:nth-child(4){animation-delay:.46s,4.2s;}
    @keyframes stepin{from{opacity:0;transform:translateX(-30px) scale(.94);}}
    @keyframes glowstep{0%,18%,100%{translate:0 0;}6%{translate:6px 0;}}
    .steps-scene{display:grid;place-items:center;height:auto;min-height:220px;}
    .checklist{list-style:none;margin:0;padding:0;display:grid;gap:9px;width:min(86vw,330px);}
    .checklist li{display:flex;align-items:center;gap:12px;padding:13px 14px;border-radius:18px;background:#fff;box-shadow:0 12px 24px -18px #2a141f66,0 0 0 1px #00000008;font-size:16px;font-weight:650;color:#241d23;animation:stepin .6s cubic-bezier(.2,1.25,.3,1) both;}
    .checklist li b{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:50%;background:#e3f5ea;color:#1d8a4b;font-size:15px;}
    .checklist li small{margin-left:auto;font-size:13px;font-weight:650;color:#1d8a4b;white-space:nowrap;}
    .checklist li.missing{box-shadow:0 12px 24px -18px #2a141f66,0 0 0 2px #e1234633;}
    .checklist li.missing b{background:#ffe4e9;color:var(--red);}
    .checklist li.missing small{color:var(--red);}
    .checklist li:nth-child(2){animation-delay:.08s;}
    .checklist li:nth-child(3){animation-delay:.16s;}
    .checklist li:nth-child(4){animation-delay:.24s;}
    @media (prefers-reduced-motion:reduce){
      .opt.pick{background:#ffe6eb;color:var(--red);font-weight:700;}
      .opt.pick i{border-color:var(--red);box-shadow:inset 0 0 0 3px #fff,inset 0 0 0 9px var(--red);}
      .tick{stroke-dashoffset:0;}
      .pocketscene .phone2{transform:translateY(20%);}
      .bubble,.pocketscene .bubble{opacity:1;}
    }
    @media (max-height:700px){
      .paper h1{font-size:30px;margin-bottom:8px;}
      .paper .instruction p{font-size:16px;}
      .hint{margin-top:10px;font-size:14px;padding:9px 12px;}
      .paper .actions{padding-top:12px;}
      .paper .action{min-height:52px;}
      .scene{height:clamp(200px,38vh,280px);--d:min(62vw,27vh,220px);}
      .mock{width:min(76vw,270px);}
      .mock.ios span{padding:8px 10px;font-size:13.5px;}
      .mock.android span{padding:7px 9px;}
      .precision i::before{width:36px;height:36px;}
    }
  `;

  const sceneText = {
    iosLocation: () => [
      text('Permitir que “Margot” use a sua localização?', 'Allow “Margot” to use your location?'),
      [text('Permitir uma vez', 'Allow Once'), false],
      [text('Permitir durante a utilização da app', 'Allow While Using App'), true],
      [text('Não permitir', 'Don’t Allow'), false]
    ],
    androidLocation: () => [
      text('Permitir que a Margot aceda à localização deste dispositivo?', 'Allow Margot to access this device’s location?'),
      [text('Durante a utilização da app', 'While using the app'), true],
      [text('Apenas desta vez', 'Only this time'), false],
      [text('Não permitir', 'Don’t allow'), false]
    ],
    iosAlways: () => [
      text(
        'Permitir que “Margot” também use a sua localização quando não estiver a utilizar a app?',
        'Allow “Margot” to also use your location even when you are not using the app?'
      ),
      [text('Manter apenas durante a utilização', 'Keep Only While Using'), false],
      [text('Mudar para Permitir sempre', 'Change to Always Allow'), true]
    ],
    // Android 11+: a página de localização da Margot, só com as duas opções que importam.
    androidAlways: (label) => [
      text('Acesso à localização para a Margot', 'Location access for Margot'),
      [label || text('Permitir sempre', 'Allow all the time'), true],
      [text('Permitir apenas durante a utilização da app', 'Allow only while using the app'), false]
    ],
    iosNotifications: () => [
      text('“Margot” gostaria de enviar notificações', '“Margot” Would Like to Send You Notifications'),
      [text('Não permitir', 'Don’t Allow'), false],
      [text('Permitir', 'Allow'), true]
    ],
    androidNotifications: () => [
      text('Permitir que a Margot lhe envie notificações?', 'Allow Margot to send you notifications?'),
      [text('Permitir', 'Allow'), true],
      [text('Não permitir', 'Don’t allow'), false]
    ]
  };

  function paintFace(node, name) {
    const profile = profiles[name];
    if (!profile) return;

    node.style.backgroundImage = 'url("' + new URL(profile.file, base).href + '")';
    node.style.backgroundSize = profile.size;
    node.style.backgroundPosition = profile.position;
  }

  function mockAlert(kind, ios, row = false, arg) {
    const [question, ...options] = sceneText[kind](arg);
    const mock = document.createElement('div');

    mock.className = 'mock ' + (ios ? 'ios' : 'android') + (row ? ' row' : '');
    mock.setAttribute('aria-hidden', 'true');

    const title = document.createElement('b');
    title.textContent = question;
    mock.append(title);

    if (kind === 'androidLocation') {
      const precision = document.createElement('div');
      precision.className = 'precision';
      precision.innerHTML = '<i class="chosen"></i><i></i>';
      precision.children[0].textContent = text('Exata', 'Precise');
      precision.children[1].textContent = text('Aproximada', 'Approximate');
      mock.append(precision);
    }

    options.forEach(([label, chosen]) => {
      const option = document.createElement('span');
      option.textContent = label;
      if (chosen) option.className = 'pick';
      mock.append(option);
    });

    return mock;
  }

  function radar({ faces = true, bubble = false } = {}) {
    const zoom = document.createElement('div');
    zoom.className = 'zoom';
    zoom.innerHTML =
      '<span class="ring"></span><span class="ring"></span><span class="ring"></span>' +
      '<span class="orbit"></span><span class="distance"></span>' +
      (faces ? '<span class="face f1"></span><span class="face f2"></span><span class="face f3"></span><span class="face f4"></span>' : '') +
      '<img class="me" alt="">' +
      (bubble ? '<span class="bubble"></span>' : '');

    zoom.querySelector('.distance').textContent = text('100 m', '100 m');
    ownPhoto(zoom.querySelector('.me'));

    ['Sofia', 'Lara', 'Alex', 'Miguel'].forEach((name, index) => {
      const node = zoom.querySelector('.f' + (index + 1));
      if (node) paintFace(node, name);
    });

    const hello = zoom.querySelector('.bubble');
    if (hello) hello.textContent = 'Hey 👋';

    return zoom;
  }

  function burst(ok) {
    const wrap = document.createElement('div');
    wrap.className = 'burst ' + (ok ? 'ok' : 'off');

    wrap.innerHTML = ok
      ? '<svg viewBox="0 0 120 120"><circle class="disc" cx="60" cy="60" r="56"/><path class="tick" d="M36 62l16 16 32-34"/></svg>'
      : '<svg viewBox="0 0 120 120"><circle class="disc" cx="60" cy="60" r="56"/>' +
        '<path d="M60 30c-13 0-23 10-23 23 0 17 23 39 23 39s23-22 23-39c0-13-10-23-23-23z" fill="#fff"/>' +
        '<circle cx="60" cy="53" r="8" fill="#b9adb3"/><path class="slash" d="M34 34l52 52"/>' +
        '<path d="M34 34l52 52" stroke="#b9adb3" stroke-width="2.5" stroke-linecap="round" transform="translate(4 -4)"/></svg>';

    if (ok) {
      for (let index = 0; index < 14; index++) {
        const spark = document.createElement('i');
        spark.className = 'spark';
        spark.style.setProperty('--a', (index * 360 / 14) + 'deg');
        spark.style.setProperty('--r', (90 + (index % 3) * 22) + 'px');
        spark.style.animationDelay = (0.38 + (index % 4) * 0.04) + 's';
        wrap.append(spark);
      }
    }

    return wrap;
  }

  function buildScene(name, { ios, data = {} } = {}) {
    const scene = document.createElement('div');
    scene.className = 'scene';
    scene.setAttribute('aria-hidden', 'true');

    switch (name) {
      case 'welcome':
      case 'finish':
        scene.classList.add('tall');
        scene.append(radar({ bubble: true }));
        break;

      case 'location':
        scene.append(radar(), mockAlert(ios ? 'iosLocation' : 'androidLocation', ios));
        break;

      case 'always': {
        scene.classList.add('pocketscene');
        scene.innerHTML =
          '<div class="phone2"><img alt=""></div><div class="jeans"></div>' +
          '<span class="wave"></span><span class="wave"></span><span class="bubble"></span>';
        ownPhoto(scene.querySelector('img'));
        scene.querySelector('.bubble').textContent = 'Hey 👋';
        // A mesma cena nos dois sistemas; só o alerta imita o do próprio telemóvel.
        scene.append(data.android
          ? mockAlert('androidAlways', false, false, data.label)
          : mockAlert('iosAlways', true, true));
        break;
      }

      case 'android-always': {
        const page = document.createElement('div');
        page.className = 'page';
        page.innerHTML =
          '<div class="top"></div><div class="appline"><span class="appicon">M</span><span>Margot</span></div>' +
          '<small></small><div class="opt pick"><i></i><span></span></div>' +
          '<div class="opt"><i></i><span></span></div><div class="opt"><i></i><span></span></div>' +
          '<div class="opt"><i></i><span></span></div><div class="switch"><span></span><b></b></div>';

        page.querySelector('.top').textContent = text('Autorização de localização', 'Location permission');
        page.querySelector('small').textContent = text('ACESSO À LOCALIZAÇÃO PARA ESTA APP', 'LOCATION ACCESS FOR THIS APP');

        const labels = [
          data.label || text('Permitir sempre', 'Allow all the time'),
          text('Permitir apenas durante a utilização da app', 'Allow only while using the app'),
          text('Perguntar sempre', 'Ask every time'),
          text('Não permitir', 'Don’t allow')
        ];

        page.querySelectorAll('.opt span').forEach((node, index) => {
          node.textContent = labels[index];
        });

        page.querySelector('.switch span').textContent = text('Usar localização exata', 'Use precise location');
        scene.append(page);
        break;
      }

      case 'notifications': {
        const lock = document.createElement('div');
        lock.className = 'lock';
        lock.innerHTML =
          '<div class="time">21:47</div>' +
          '<div class="note"><span class="appicon">M</span><b>Margot</b><span></span></div>' +
          '<div class="note"><span class="appicon">M</span><b>Margot</b><span></span></div>';

        const notes = lock.querySelectorAll('.note > span:last-child');
        notes[0].textContent = text('A Sofia enviou-te um Hey 👋', 'Sofia sent you a Hey 👋');
        notes[1].textContent = text('Miguel: Estás no café da esquina?', 'Miguel: Are you at the corner café?');

        scene.append(lock, mockAlert(ios ? 'iosNotifications' : 'androidNotifications', ios, ios));
        break;
      }

      case 'steps': {
        scene.classList.add('steps-scene');
        const list = document.createElement('ol');
        list.className = 'steps';

        (data.steps || []).forEach((label, index) => {
          const item = document.createElement('li');
          const number = document.createElement('b');
          number.textContent = String(index + 1);
          item.append(number, document.createTextNode(label));
          list.append(item);
        });

        scene.append(list);
        break;
      }

      case 'checklist': {
        scene.classList.add('steps-scene');
        const list = document.createElement('ul');
        list.className = 'checklist';

        (data.items || []).forEach((entry) => {
          const item = document.createElement('li');
          const mark = document.createElement('b');
          const state = document.createElement('small');
          item.className = entry.ok ? 'ok' : 'missing';
          item.dataset.item = entry.key;
          mark.textContent = entry.ok ? '✓' : '!';
          state.textContent = entry.ok ? text('Ativo', 'On') : text('Falta', 'Missing');
          item.append(mark, document.createTextNode(entry.label), state);
          list.append(item);
        });

        scene.append(list);
        break;
      }

      case 'ok':
        scene.append(burst(true));
        break;

      case 'off':
        scene.append(burst(false));
        break;

      default: {
        scene.classList.add('tall');
        scene.append(radar({ faces: false }));
        const caption = document.createElement('span');
        caption.className = 'caption';
        caption.textContent = text('A tua localização exata não é mostrada.', 'Your exact location is not shown.');
        scene.append(caption);
      }
    }

    return scene;
  }

  function progressBar(step) {
    const bar = document.createElement('div');
    bar.className = 'progress';
    bar.setAttribute('aria-hidden', 'true');

    for (let index = 1; index <= 3; index++) {
      const segment = document.createElement('i');
      if (index < step) segment.className = 'done';
      if (index === step) segment.className = 'now';
      bar.append(segment);
    }

    return bar;
  }

  function haptic(type, preview) {
    if (preview || document.hidden) return;

    try {
      if (window.MargotHaptics?.feedback) {
        window.MargotHaptics.feedback(type);
        return;
      }

      const cap = window.Capacitor;
      if (!cap?.isNativePlatform?.()) return;

      const plugin =
        cap.Plugins?.MargotHaptics ||
        (cap.isPluginAvailable?.('MargotHaptics')
          ? cap.registerPlugin?.('MargotHaptics')
          : null);

      Promise.resolve(plugin?.play?.({ type })).catch(() => {});
    } catch (_) {}
  }

  function inviteLater(id) {
    clearInterval(inviteTimer);

    // A dica antiga deu lugar ao cartão de convite (invite-prompt.js), que espera a sua vez.
    if (window.MargotInvitePrompt || read(id, 'invite')) return;

    let seconds = 0;

    inviteTimer = setInterval(() => {
      if (member() !== id) {
        clearInterval(inviteTimer);
        return;
      }

      if (
        document.hidden ||
        !home() ||
        active ||
        !gate() ||
        window.MargotPermissionUI?.busy ||
        document.querySelector('dialog[open],[aria-modal="true"]') ||
        document.body.matches(
          '.perfil-modal-aberta,.heys-abertos,.margot-mini-menu-aberto'
        ) ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(
          document.activeElement?.tagName
        )
      ) return;

      if (++seconds < 40) return;

      clearInterval(inviteTimer);
      inviteHost?.remove();
      inviteHost = document.createElement('div');

      const root = inviteHost.attachShadow({ mode: 'open' });

      root.innerHTML =
        '<style>' + css + '</style>' +
        '<aside class="tip" role="status">' +
        '<strong></strong><p></p><a></a>' +
        '<button type="button">×</button></aside>';

      root.querySelector('strong').textContent = text(
        'Traz os teus amigos.',
        'Bring your friends.'
      );

      root.querySelector('p').textContent = text(
        'Na página de convites tens o teu código, QR e contador.',
        'Your invite page has your code, QR and counter.'
      );

      const link = root.querySelector('a');
      link.href = new URL('invite', base).href;
      link.textContent = text('Ver os meus convites', 'See my invites');

      root.querySelector('button').setAttribute(
        'aria-label',
        text('Fechar', 'Close')
      );

      root.querySelector('button').onclick = () => inviteHost?.remove();

      document.body.append(inviteHost);
      save(id, 'invite');
    }, 1000);
  }

  async function launch({
    state,
    force = false,
    preview = false,
    platform,
    tutorial = true,
    check = false
  } = {}) {
    // check: aberto pela ligação do email. Mostra logo o que está ativo e o que falta, e resolve.
    if (check) {
      force = true;
      tutorial = false;
    }

    const id = member();
    if (!id || !home()) return false;

    const native = Boolean(window.Capacitor?.isNativePlatform?.());

    const system = preview
      ? platform || 'ios'
      : window.Capacitor?.getPlatform?.();

    const ios = system === 'ios';

    const granted = (current) =>
      (
        ios
          ? ['when_in_use', 'always']
          : ['granted', 'precise', 'approximate']
      ).includes(auth(current)) &&
      current?.services_enabled !== false;

    if (
      !preview &&
      (
        !native ||
        state?.available === false ||
        (!force && pref('localizacao') === false)
      )
    ) return false;

    if (!preview && !force && read(id, 'complete') && !pending(state)) {
      inviteLater(id);
      return true;
    }

    const bg = window.MargotBackgroundLocation;
    const ui = window.MargotPermissionUI;

    let simulated = {
      authorization: 'not_determined',
      permission_flow_version: 2,
      always_requested: false,
      background_permission_required: !ios,
      background_permission_granted: ios
    };

    const backgroundMissing = (current) =>
      current?.background_permission_required === true &&
      current?.background_permission_granted !== true;

    const status = async () =>
      preview ? { ...simulated } : bg.status();

    const controller = new AbortController();
    const signal = controller.signal;
    const abort = () => controller.abort();

    cancelActive = abort;

    const valid = () => {
      if (signal.aborted || member() !== id || !home()) {
        throw new DOMException('Interrupted', 'AbortError');
      }
    };

    const wait = (ms) => new Promise((resolve, reject) => {
      valid();

      const stop = () => {
        clearTimeout(timer);
        reject(new DOMException('Interrupted', 'AbortError'));
      };

      const timer = setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve();
      }, ms);

      signal.addEventListener('abort', stop, { once: true });
    });

    async function visible() {
      valid();

      while (document.hidden) {
        await wait(200);
        valid();
      }
    }

    const host = document.createElement('dialog');

    host.setAttribute(
      'aria-label',
      text('Tutorial da Margot', 'Margot tutorial')
    );

    host.style.cssText =
      'padding:0;border:0;margin:0;inset:0;width:100%;' +
      'max-width:none;height:100%;height:100dvh;' +
      'max-height:none;background:#fdfcf9;overflow:auto;';

    const container = document.createElement('div');
    container.style.height = '100%';
    host.append(container);

    const root = container.attachShadow({ mode: 'open' });

    root.innerHTML =
      '<style>' + css + sceneCss + '</style>' +
      '<div class="view">' +
      '<canvas class="background" aria-hidden="true"></canvas>' +
      '<header class="instruction">' +
      '<div class="label"></div><h1 tabindex="-1"></h1><p></p>' +
      '</header><div class="content"></div>' +
      '<footer class="actions"></footer>' +
      '<div class="nav" hidden></div></div>';

    const view = root.querySelector('.view');
    const title = root.querySelector('h1');
    const description = root.querySelector('p');
    const content = root.querySelector('.content');
    const actions = root.querySelector('.actions');
    const nav = root.querySelector('.nav');
    const background = root.querySelector('canvas');
    const context = background.getContext('2d');

    let frame;
    let lastFrame = 0;
    let watcher;
    let scene = null;
    let complete = false;
    let opened = false;
    let menuDismissible = false;

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const animations = new Set();

    function animate(node, frames, duration = 360, delay = 0, easing = 'cubic-bezier(.22,.8,.25,1)') {
      if (motion.matches || !node?.animate || signal.aborted) return;

      node.getAnimations?.({ subtree: false }).forEach((animation) => {
        if (animations.has(animation)) animation.cancel();
      });

      const animation = node.animate(frames, {
        duration,
        delay,
        easing,
        fill: 'backwards'
      });

      animations.add(animation);

      if (document.hidden) animation.pause();

      animation.finished.then(
        () => animations.delete(animation),
        () => animations.delete(animation)
      );
    }

    function mirror(now) {
      if (signal.aborted) return;

      if (
        !document.hidden &&
        context &&
        now - lastFrame > 33 &&
        !view.classList.contains('paper')
      ) {
        lastFrame = now;
        const source = home();

        if (source?.width && source?.height) {
          if (
            background.width !== source.width ||
            background.height !== source.height
          ) {
            background.width = source.width;
            background.height = source.height;
          }

          context.clearRect(0, 0, background.width, background.height);
          context.drawImage(source, 0, 0);
        }
      }

      if (!document.hidden) scene?.draw(now);
      frame = requestAnimationFrame(mirror);
    }

    function heading(a, b, hint = '') {
      title.textContent = a;
      description.textContent = b;

      root.querySelector('.instruction .hint')?.remove();

      if (hint) {
        const note = document.createElement('div');
        note.className = 'hint';
        note.textContent = hint;
        description.after(note);

        animate(
          note,
          [
            { opacity: 0, transform: 'translateY(14px) scale(.96)' },
            { opacity: 1, transform: 'none' }
          ],
          520,
          260,
          'cubic-bezier(.2,1.25,.35,1)'
        );
      }

      animate(
        title,
        [
          { opacity: 0, transform: 'translateY(26px) scale(.97)', filter: 'blur(4px)' },
          { opacity: 1, transform: 'none', filter: 'blur(0)' }
        ],
        560,
        60,
        'cubic-bezier(.16,1,.3,1)'
      );

      animate(
        description,
        [
          { opacity: 0, transform: 'translateY(16px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ],
        520,
        150,
        'cubic-bezier(.16,1,.3,1)'
      );

      title.focus({ preventScroll: true });
    }

    function screen(mode, a, b, options = {}) {
      valid();

      scene?.stop();
      scene = null;

      menuDismissible = false;
      root.querySelector('.send-notice')?.remove();
      root.querySelector('.progress')?.remove();

      view.className = 'view ' + mode;
      content.replaceChildren();
      actions.replaceChildren();
      nav.replaceChildren();
      nav.hidden = true;
      view.scrollTop = 0;

      const topic = options.label || text('Começa por um olá', 'Start with a hello');

      root.querySelector('.label').textContent = preview
        ? text(
            'Pré-visualização • sem pedidos reais • ',
            'Preview • no real requests • '
          ) + (ios ? 'iPhone' : 'Android') + ' • ' + topic
        : topic;

      heading(a, b, options.hint || '');

      if (mode === 'paper') {
        if (options.step !== undefined) view.append(progressBar(options.step));

        content.append(buildScene(options.scene || 'me', { ios, data: options.data }));

        // Cada ecrã entra com zoom, para dar ritmo à sequência.
        animate(
          content,
          [
            { opacity: 0, transform: 'scale(.82)' },
            { opacity: 1, transform: 'none' }
          ],
          760,
          0,
          'cubic-bezier(.2,1.2,.3,1)'
        );

        animate(
          actions,
          [
            { opacity: 0, transform: 'translateY(24px)' },
            { opacity: 1, transform: 'none' }
          ],
          520,
          320,
          'cubic-bezier(.16,1,.3,1)'
        );

        return;
      }

      animate(
        content,
        [
          { opacity: 0, transform: 'translateY(20px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ],
        480,
        70
      );
    }

    function choose(options) {
      valid();

      options.forEach(([value, label, secondary]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.choice = value;
        button.className = 'action' + (secondary ? ' secondary' : '');
        button.textContent = label;
        actions.append(button);
      });

      return new Promise((resolve, reject) => {
        const cleanup = () => {
          root.removeEventListener('click', click);
          signal.removeEventListener('abort', stop);
        };

        const stop = () => {
          cleanup();
          reject(new DOMException('Interrupted', 'AbortError'));
        };

        const click = (event) => {
          const button = event.target.closest?.('[data-choice]');

          const outside =
            !button &&
            menuDismissible &&
            !event.target.closest?.('.sheet');

          if (!outside && (!button || button.disabled)) return;

          const choice = outside ? 'back' : button.dataset.choice;

          event.preventDefault();
          event.stopPropagation();
          cleanup();

          haptic(
            choice === 'hey'
              ? 'heySent'
              : choice === 'message'
                ? 'shutter'
                : 'interaction',
            preview
          );

          root.querySelectorAll('button').forEach((node) => {
            node.disabled = true;
          });

          resolve(choice);
        };

        root.addEventListener('click', click);
        signal.addEventListener('abort', stop, { once: true });
      });
    }

    const next = () => choose([
      ['next', text('Continuar', 'Continue')]
    ]);

    async function result(ok, a, b, step) {
      await visible();
      // Uma pausa curta ao voltar do pedido, para a pessoa perceber o que aconteceu antes do resultado.
      await wait(900);
      if (ok) haptic('heySent', preview);
      screen('paper', a, b, { scene: ok ? 'ok' : 'off', step, label: labels[step] });
      await next();
    }

    function face(node, name) {
      const profile = profiles[name];
      if (!profile) return;

      node.style.backgroundImage =
        'url("' + new URL(profile.file, base).href + '")';

      node.style.backgroundSize = profile.size;
      node.style.backgroundPosition = profile.position;

      if (node.tagName !== 'BUTTON') {
        node.setAttribute('role', 'img');
      }

      node.setAttribute('aria-label', name);
    }

    function navigation() {
      const original = document.getElementById('menuPrincipal');
      if (!original) return;

      const bar = document.createElement('div');
      bar.className = 'nav-bar';

      original.querySelectorAll('li').forEach((item) => {
        const source = item.querySelector('img');
        if (!source) return;

        const slot = document.createElement('span');
        const image = document.createElement('img');
        image.src = source.src;
        image.alt = '';

        slot.append(image);
        bar.append(slot);
      });

      bar.setAttribute('aria-hidden', 'true');
      nav.append(bar);
      nav.hidden = false;
    }

    function startPeople() {
      const stage = document.createElement('div');
      stage.className = 'stage';
      content.append(stage);

      const clamp = (value, min, max) =>
        Math.max(min, Math.min(max, value));

      const people = [
        { name: 'Sofia', x: .20, y: .20, phase: 0, rate: .52 },
        { name: 'Alex', x: .80, y: .20, phase: 2, rate: .64 },
        { name: 'Lara', x: .20, y: .80, phase: 4, rate: .47 },
        { name: 'Miguel', x: .80, y: .80, phase: 3, rate: .59 },
        { name: '', x: .50, y: .50, phase: 1, rate: .55 }
      ].map((person) => {
        const node = document.createElement(
          person.name ? 'button' : 'img'
        );

        node.className = person.name ? 'peer' : 'self';

        if (person.name) {
          node.type = 'button';
          node.dataset.choice = person.name;
          face(node, person.name);

          node.setAttribute(
            'aria-label',
            text('Abrir perfil de ', 'Open profile: ') + person.name
          );
        } else {
          ownPhoto(node);
        }

        stage.append(node);

        return {
          ...person,
          node,
          dx: 0,
          dy: 0,
          vx: 0,
          vy: 0,
          rx: 0,
          ry: 0,
          rvx: 0,
          rvy: 0,
          ox: 0,
          oy: 0
        };
      });

      const pointers = new Map();
      const events = new AbortController();

      let gesture = null;
      let drag = null;
      let moved = false;
      let panX = 0;
      let panY = 0;
      let zoom = 1;
      let angle = 0;
      let velocityX = 0;
      let velocityY = 0;
      let previousTime = 0;
      let elapsed = 0;
      let pinch;

      const two = () => {
        const [a, b] = [...pointers.values()];

        return b
          ? {
              x: (a.x + b.x) / 2,
              y: (a.y + b.y) / 2,
              distance: Math.hypot(b.x - a.x, b.y - a.y),
              angle: Math.atan2(b.y - a.y, b.x - a.x)
            }
          : null;
      };

      function react(dx, dy, source) {
        people.forEach((person) => {
          if (person === source) return;

          const distance = source
            ? Math.hypot(
                person.drawX - source.drawX,
                person.drawY - source.drawY
              )
            : 0;

          const weight = .10 + .24 * Math.exp(-distance / 240);

          person.rvx = clamp(
            person.rvx + clamp(dx, -40, 40) * weight * 12,
            -100,
            100
          );

          person.rvy = clamp(
            person.rvy + clamp(dy, -40, 40) * weight * 12,
            -100,
            100
          );
        });
      }

      stage.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;

        pointers.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY
        });

        velocityX = velocityY = 0;

        if (pointers.size === 1) {
          gesture = {
            x: event.clientX,
            y: event.clientY,
            startX: event.clientX,
            startY: event.clientY,
            time: performance.now()
          };

          drag = people.find(
            (person) =>
              person.node === event.target.closest?.('.peer')
          ) || null;

          if (drag) drag.vx = drag.vy = 0;
          moved = false;
        } else {
          if (drag) drag.vx = drag.vy = 0;
          drag = null;
          moved = true;

          pinch = {
            ...two(),
            zoom,
            rotation: angle,
            panX,
            panY
          };
        }
      }, { signal: events.signal });

      stage.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId) || !gesture) return;

        pointers.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY
        });

        const now = performance.now();

        if (pointers.size > 1) {
          const current = two();

          if (pinch?.distance) {
            zoom = clamp(
              pinch.zoom * current.distance / pinch.distance,
              .5,
              2
            );

            angle = pinch.rotation + Math.atan2(
              Math.sin(current.angle - pinch.angle),
              Math.cos(current.angle - pinch.angle)
            );

            panX = pinch.panX + current.x - pinch.x;
            panY = pinch.panY + current.y - pinch.y;
          }

          moved = true;
          event.preventDefault();
        } else {
          const dx = event.clientX - gesture.x;
          const dy = event.clientY - gesture.y;

          if (
            Math.hypot(
              event.clientX - gesture.startX,
              event.clientY - gesture.startY
            ) > 7
          ) {
            moved = true;
          }

          if (moved) {
            event.preventDefault();

            try {
              stage.setPointerCapture(event.pointerId);
            } catch (_) {}

            const dt = Math.max(8, now - gesture.time) / 1000;

            if (drag) {
              drag.dx += dx;
              drag.dy += dy;
              drag.vx = clamp(dx / dt, -900, 900);
              drag.vy = clamp(dy / dt, -900, 900);
            } else {
              panX += dx;
              panY += dy;
              velocityX = clamp(dx / dt, -900, 900);
              velocityY = clamp(dy / dt, -900, 900);
            }

            react(dx, dy, drag);
          }
        }

        gesture.x = event.clientX;
        gesture.y = event.clientY;
        gesture.time = now;
      }, { signal: events.signal });

      function end(event) {
        if (
          event.type === 'pointercancel' ||
          (gesture && performance.now() - gesture.time > 90)
        ) {
          velocityX = velocityY = 0;
          if (drag) drag.vx = drag.vy = 0;
        }

        pointers.delete(event.pointerId);
        drag = null;
        pinch = null;

        if (!pointers.size) {
          gesture = null;
        } else {
          const remaining = [...pointers.values()][0];

          gesture = {
            ...remaining,
            startX: remaining.x,
            startY: remaining.y,
            time: performance.now()
          };

          moved = true;
        }
      }

      stage.addEventListener('pointerup', end, {
        signal: events.signal
      });

      stage.addEventListener('pointercancel', (event) => {
        moved = true;
        end(event);
      }, { signal: events.signal });

      stage.addEventListener('lostpointercapture', (event) => {
        if (pointers.has(event.pointerId)) {
          moved = true;
          end(event);
        }
      }, { signal: events.signal });

      stage.addEventListener('click', (event) => {
        if (!moved || event.detail === 0) return;

        event.preventDefault();
        event.stopPropagation();
        moved = false;
      }, {
        capture: true,
        signal: events.signal
      });

      scene = {
        draw(now) {
          const dt = previousTime
            ? Math.min((now - previousTime) / 1000, .05)
            : 1 / 60;

          previousTime = now;
          elapsed += dt;

          const width = stage.clientWidth;
          const height = stage.clientHeight;

          if (!width || !height) return;

          const decay = Math.pow(.92, dt * 60);

          if (!pointers.size) {
            if (!motion.matches) {
              panX += velocityX * dt;
              panY += velocityY * dt;
            }

            velocityX *= decay;
            velocityY *= decay;
          }

          panX = clamp(panX, -width * .3, width * .3);
          panY = clamp(panY, -height * .3, height * .3);

          const cx = width / 2;
          const cy = height / 2;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);

          const photoScale = zoom < 1
            ? Math.max(.45, 1 + (zoom - 1) * .8)
            : 1 + (zoom - 1) * .25;

          people.forEach((person) => {
            if (person !== drag) {
              if (!motion.matches) {
                person.dx += person.vx * dt;
                person.dy += person.vy * dt;
              }

              person.vx *= decay;
              person.vy *= decay;
            }

            person.rvx += (-person.rx * 45 - person.rvx * 12) * dt;
            person.rvy += (-person.ry * 45 - person.rvy * 12) * dt;
            person.rx = clamp(person.rx + person.rvx * dt, -22, 22);
            person.ry = clamp(person.ry + person.rvy * dt, -22, 22);

            if (motion.matches) {
              person.ox = person.oy = 0;
            } else if (!pointers.size) {
              const t = elapsed * person.rate;

              const x =
                4 * Math.sin(t + person.phase) +
                2 * Math.sin(t * .61 + person.phase * 2);

              const y =
                4 * Math.cos(t * .83 + person.phase) +
                2 * Math.sin(t * .47 + person.phase);

              person.ox += (x - person.ox) * Math.min(1, dt * 3);
              person.oy += (y - person.oy) * Math.min(1, dt * 3);
            }

            const x = (person.x * width - cx) * zoom;
            const y = (person.y * height - cy) * zoom;

            const margin = Math.min(
              36 * photoScale,
              width / 2,
              height / 2
            );

            const baseX = cx + x * cos - y * sin + panX;
            const baseY = cy + x * sin + y * cos + panY;

            const boundedX = clamp(
              baseX + person.dx,
              margin,
              width - margin
            );

            const boundedY = clamp(
              baseY + person.dy,
              margin,
              height - margin
            );

            if (boundedX !== baseX + person.dx) person.vx = 0;
            if (boundedY !== baseY + person.dy) person.vy = 0;

            person.dx = boundedX - baseX;
            person.dy = boundedY - baseY;

            person.drawX =
              boundedX + person.ox + (motion.matches ? 0 : person.rx);

            person.drawY =
              boundedY + person.oy + (motion.matches ? 0 : person.ry);

            person.node.style.left = person.drawX + 'px';
            person.node.style.top = person.drawY + 'px';

            person.node.style.transform =
              'translate(-50%,-50%) scale(' + photoScale + ')';
          });
        },

        stop() {
          events.abort();
        }
      };

      scene.draw(performance.now());
    }

    function showMenu(name) {
      const sheet = document.createElement('section');
      sheet.className = 'sheet';

      sheet.setAttribute(
        'aria-label',
        text('Perfil de exemplo: ', 'Example profile: ') + name
      );

      sheet.innerHTML = `
        <button class="handle" type="button" data-choice="back"></button>

        <header class="profile-header">
          <div class="portrait"></div>
          <h2 class="person-name"></h2>
          <span class="example-tag"></span>
        </header>

        <button class="hey" type="button" data-choice="hey">Hey</button>

        <div class="composer">
          <span class="inert-icon camera" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.8">
              <path d="M4 6h4l2-3h4l2 3h4v14H4z"/>
              <circle cx="12" cy="12" r="4"/>
            </svg>
          </span>

          <input type="text" readonly tabindex="-1">

          <span class="inert-icon microphone" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.8">
              <rect x="9" y="2" width="6" height="13" rx="3"/>
              <path d="M5 10v2a7 7 0 0014 0v-2M12 19v3M8 22h8"/>
            </svg>
          </span>

          <button class="send" type="button" data-choice="message">
            <svg viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.8"
              stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20V4M5 11l7-7 7 7"/>
            </svg>
          </button>
        </div>
      `;

      sheet.querySelector('.handle').setAttribute(
        'aria-label',
        text('Voltar à descoberta', 'Back to discovery')
      );

      face(sheet.querySelector('.portrait'), name);
      sheet.querySelector('.person-name').textContent = name;

      sheet.querySelector('.example-tag').textContent = text(
        'Perfil de exemplo',
        'Example profile'
      );

      const input = sheet.querySelector('input');
      input.value = text('Olá!', 'Hi!');

      input.setAttribute(
        'aria-label',
        text('Mensagem de exemplo', 'Example message')
      );

      sheet.querySelector('.send').setAttribute(
        'aria-label',
        text('Experimentar mensagem', 'Try a message')
      );

      const source = document.querySelector('.mini-menu');

      [
        ['.camera', '[data-camera-open] svg'],
        ['.microphone', '[data-microphone] svg'],
        ['.send', '.mini-compose-send svg']
      ].forEach(([target, selector]) => {
        const icon = source?.querySelector(selector)?.cloneNode(true);
        if (!icon) return;

        [icon, ...icon.querySelectorAll('*')].forEach((node) => {
          [...node.attributes].forEach((attribute) => {
            if (
              attribute.name === 'id' ||
              attribute.name === 'style' ||
              attribute.name.startsWith('on')
            ) {
              node.removeAttribute(attribute.name);
            }
          });
        });

        icon.setAttribute('aria-hidden', 'true');
        sheet.querySelector(target).replaceChildren(icon);
      });

      content.append(sheet);

      animate(
        sheet,
        [
          { transform: 'translateY(105%)', opacity: .5 },
          { transform: 'translateY(0)', opacity: 1 }
        ],
        520
      );

      return sheet;
    }

    async function closeMenu(sheet) {
      animate(
        sheet,
        [
          { transform: 'translateY(0)', opacity: 1 },
          { transform: 'translateY(105%)', opacity: .5 }
        ],
        240
      );

      await wait(motion.matches ? 0 : 220);

      sheet.remove();
      view.className = 'view demo';

      const stage = content.querySelector('.stage');
      stage.style.removeProperty('height');
      stage.style.removeProperty('bottom');

      nav.hidden = !nav.childElementCount;

      root.querySelectorAll('button').forEach((button) => {
        button.disabled = false;
      });

      heading(
        text('Um olá começa aqui.', 'A hello starts here.'),
        text(
          'Toca numa foto para conheceres o perfil.',
          'Tap a photo to see the profile.'
        )
      );
    }

    async function sendExample(action, name, sheet) {
      const hey = action === 'hey';
      const button = sheet.querySelector(hey ? '.hey' : '.send');

      animate(
        button,
        [
          { transform: 'scale(1)' },
          { transform: 'scale(.88)' },
          { transform: 'scale(1.06)' },
          { transform: 'scale(1)' }
        ],
        420
      );

      const bubble = document.createElement('div');
      bubble.className = 'flying-message';
      bubble.setAttribute('aria-hidden', 'true');
      bubble.textContent = hey ? 'Hey!' : text('Olá!', 'Hi!');
      sheet.append(bubble);

      animate(
        bubble,
        [
          {
            opacity: 0,
            transform: 'translate(-50%,20px) scale(.7)'
          },
          {
            opacity: 1,
            offset: .3,
            transform: 'translate(-50%,-10px) scale(1)'
          },
          {
            opacity: 0,
            transform: 'translate(-50%,-100px) scale(.85)'
          }
        ],
        700
      );

      await wait(motion.matches ? 0 : 680);
      await visible();
      bubble.remove();

      heading(
        hey
          ? text('O teu Hey chega assim.', 'This is how your Hey arrives.')
          : text(
              'É assim que começa a conversa.',
              'This is how a conversation starts.'
            ),
        text(
          'A pessoa recebe um aviso e pode responder-te.',
          'They receive a notification and can reply to you.'
        )
      );

      const notice = document.createElement('aside');
      notice.className = 'send-notice';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      notice.setAttribute('aria-atomic', 'true');

      notice.innerHTML =
        '<span class="notice-mark" aria-hidden="true">✓</span>' +
        '<div><strong></strong><p></p></div>';

      notice.querySelector('strong').textContent =
        (
          hey
            ? text('Hey de exemplo para ', 'Example Hey to ')
            : text('Mensagem de exemplo para ', 'Example message to ')
        ) + name;

      notice.querySelector('p').textContent = text(
        'É só um ensaio. Nada foi enviado.',
        'Just a practice run. Nothing was sent.'
      );

      root.querySelector('.instruction').after(notice);

      animate(
        notice,
        [
          {
            opacity: 0,
            transform: 'translateY(-18px) scale(.96)'
          },
          {
            opacity: 1,
            transform: 'translateY(0) scale(1)'
          }
        ],
        480
      );

      button.textContent = '✓';

      button.setAttribute(
        'aria-label',
        text('Demonstração concluída', 'Demo complete')
      );

      await next();
    }

    async function demo() {
      screen(
        'demo',
        text('Um olá começa aqui.', 'A hello starts here.'),
        text(
          'Toca numa foto para conheceres o perfil.',
          'Tap a photo to see the profile.'
        )
      );

      startPeople();

      const note = document.createElement('span');
      note.className = 'small';

      note.textContent = text(
        'Perfis de exemplo · podes arrastar as fotos',
        'Example profiles · you can drag the photos'
      );

      content.append(note);
      navigation();

      while (true) {
        const selected = await choose([
          ['skip', text('Saltar demonstração', 'Skip demo'), true]
        ]);

        if (selected === 'skip') return;

        if (!Object.prototype.hasOwnProperty.call(profiles, selected)) {
          continue;
        }

        const stage = content.querySelector('.stage');
        stage.style.height = stage.clientHeight + 'px';
        stage.style.bottom = 'auto';

        view.className = 'view demo menu';
        actions.replaceChildren();
        nav.hidden = true;

        heading(
          text('Dá o primeiro olá.', 'Say the first hello.'),
          text(
            'Toca em Hey ou na seta para experimentar.',
            'Tap Hey or the arrow to try it.'
          )
        );

        const sheet = showMenu(selected);
        menuDismissible = true;

        const action = await choose([]);
        menuDismissible = false;

        if (action === 'back') {
          await closeMenu(sheet);
          continue;
        }

        await sendExample(action, selected, sheet);
        return;
      }
    }

    /*
     * No iOS 27 a app não fica inativa enquanto o alerta de «Sempre» está
     * aberto, por isso o plugin nativo responde ao fim de 1 s com o estado
     * antigo. Só aqui, no onboarding, esperamos pela resposta verdadeira:
     * a autorização muda, ou a app fica inativa e volta (o alerta fechou).
     * Um toque na página (não há alerta à frente) ou 8 s também chegam: se a
     * pessoa demorar mais, o onboarding segue e o alerta continua por cima.
     * O pedido em si não muda.
     */
    async function alwaysAnswer(before, request) {
      if (
        !ios ||
        auth(before) !== 'when_in_use' ||
        before?.always_requested === true
      ) {
        return request();
      }

      let left = false;
      let answeredAt = 0;
      let touched = false;
      let handle = null;
      let done = false;

      const touch = () => { touched = true; };

      document.addEventListener('pointerdown', touch, true);

      try {
        try {
          const listener = window.Capacitor?.Plugins?.App?.addListener?.(
            'appStateChange',
            (state) => {
              if (!state?.isActive) {
                left = true;
              } else if (left && !answeredAt) {
                answeredAt = Date.now();
              }
            }
          );

          Promise.resolve(listener).then((value) => {
            handle = value;
            if (done) value?.remove?.();
          }, () => {});
        } catch (_) {
          // Sem o plugin App, ficam a mudança de estado, o toque e o prazo.
        }

        let current = await request();

        // O nativo não chegou a pedir: não há alerta por que esperar.
        if (
          auth(current) !== 'when_in_use' ||
          current?.always_requested !== true
        ) {
          return current;
        }

        touched = false;

        const start = Date.now();

        for (;;) {
          valid();

          const fresh = await status();
          valid();

          if (fresh) current = fresh;

          if (
            auth(current) !== 'when_in_use' ||
            touched ||
            (answeredAt && Date.now() - answeredAt > 1200) ||
            Date.now() - start > 8000
          ) {
            return current;
          }

          await wait(250);
        }
      } finally {
        done = true;
        document.removeEventListener('pointerdown', touch, true);
        handle?.remove?.();
      }
    }

    async function requestLocation(always) {
      valid();

      if (preview) {
        simulated.authorization = always
          ? 'always'
          : ios ? 'when_in_use' : 'granted';

        return;
      }

      const fresh = await status();
      valid();

      await ui.run(() => {
        valid();

        return ui.guide(
          always ? 'always' : 'location',
          () => always && fresh.permission_flow_version !== 2
            ? bg.requestAlways()
            : always
              ? alwaysAnswer(fresh, () => bg.requestPermission(true))
              : bg.requestPermission(always)
        );
      });

      await visible();
    }

    const labels = {
      1: text('Localização', 'Location'),
      2: ios ? text('Sempre', 'Always') : text('Permitir sempre', 'All the time'),
      3: text('Notificações', 'Notifications'),
      4: text('Tudo pronto', 'All set')
    };

    // Android: não há pop-up para «Permitir sempre». O próprio pedido do Android abre a página
    // de localização da Margot; a pessoa escolhe e volta. Sem ecrãs a insistir depois.
    async function requestBackground() {
      valid();

      if (preview) {
        simulated.background_permission_granted = true;
        simulated.background_permission_required = false;
        return;
      }

      await ui.run(() => {
        valid();
        return ui.guide('always', () => bg.requestBackgroundPermission());
      });

      await visible();
    }

    // Ligação do email: uma lista com o que está ativo e o que falta. O botão faz o passo seguinte:
    // o pedido do próprio telemóvel enquanto ainda pode aparecer, senão as Definições da Margot.
    // Ao voltar, a lista é logo atualizada, para a pessoa saber se ficou mesmo tudo certo.
    function outdated(current, notification) {
      if (!current || current.available === false || !window.MargotPushNotifications ||
          notification === 'unsupported') return true;

      return ios
        ? typeof current.authorization !== 'string' || typeof current.precise !== 'boolean' ||
          current.permission_flow_version !== 2
        : typeof current.background_permission_required !== 'boolean' || typeof current.permission !== 'string';
    }

    async function updateNeeded() {
      const store = ios
        ? 'https://apps.apple.com/app/id6803648498'
        : 'https://play.google.com/store/apps/details?id=com.margot.app';

      // Guarda a versão instalada: quando a Margot abrir com outra versão, a verificação repete-se.
      try {
        const info = await window.Capacitor?.Plugins?.App?.getInfo?.();
        localStorage.setItem('margot-verificar-apos-atualizar', JSON.stringify({
          at: Date.now(),
          build: String(info?.build || '') + '/' + String(info?.version || '')
        }));
      } catch (_) {}

      screen(
        'paper',
        text('Atualiza a Margot.', 'Update Margot.'),
        text(
          'A tua versão da Margot é antiga e não consegue ativar a localização «Sempre» e as notificações daqui. Atualiza e volta a abrir a Margot: verificamos tudo logo nessa altura.',
          'Your version of Margot is old and can’t turn on “Always” location and notifications from here. Update and open Margot again: we’ll check everything right away.'
        ),
        { scene: 'off', label: text('A tua Margot', 'Your Margot') }
      );

      const choice = await choose([
        ['update', ios ? text('Atualizar na App Store', 'Update on the App Store') : text('Atualizar no Google Play', 'Update on Google Play')],
        ['later', text('Agora não', 'Not now'), true]
      ]);

      if (choice === 'update') window.open(store, '_blank', 'noopener');
    }

    async function review() {
      const push = window.MargotPushNotifications;
      const asking = ['prompt', 'prompt-with-rationale'];

      for (let round = 0; ; round++) {
        state = await status();
        valid();

        const notification = preview
          ? simulated.notification || 'granted'
          : await push?.permissionState?.();

        valid();

        // Versões antigas da app não dizem o que é preciso (ou nem têm a localização nativa):
        // pede para atualizar e volta a verificar tudo quando a Margot abrir já atualizada.
        if (!preview && outdated(state, notification)) {
          await updateNeeded();
          return;
        }

        const location = granted(state);
        const always = ios ? auth(state) === 'always' : !backgroundMissing(state);
        const precise = ios ? state.precise === true : state.permission === 'precise';
        const notifyOk = !['granted', ...asking, 'denied'].includes(notification) ||
          (notification === 'granted' && pref('notificacoes') !== false);

        const items = [
          { key: 'location', ok: location && pref('localizacao') !== false, label: text('Localização', 'Location') },
          { key: 'always', ok: location && always, label: ios ? text('Localização «Sempre»', 'Location “Always”') : text('Permitir sempre', 'Allow all the time') },
          { key: 'precise', ok: location && precise, label: ios ? text('Localização exata', 'Precise Location') : text('Localização exata', 'Precise location') },
          { key: 'notifications', ok: notifyOk, label: text('Notificações', 'Notifications') }
        ];

        const missing = new Set(items.filter((item) => !item.ok).map((item) => item.key));

        if (!missing.size) {
          haptic('heySent', preview);
          screen(
            'paper',
            text('Está tudo pronto.', 'You’re all set.'),
            text(
              'A Margot funciona mesmo com o telemóvel no bolso, e vais saber logo quando alguém te diz olá.',
              'Margot works even with your phone in your pocket, and you’ll know right away when someone says hello.'
            ),
            { scene: 'checklist', data: { items }, label: text('A tua Margot', 'Your Margot') }
          );
          await choose([['finish', text('Entrar na Margot', 'Enter Margot')]]);
          return;
        }

        // O que o próprio telemóvel ainda deixa pedir, por ordem; o resto só nas Definições.
        const servicesOff = state.services_enabled === false;
        const offInMargot = (key) =>
          (key === 'location' && location && pref('localizacao') === false) ||
          (key === 'notifications' && notification === 'granted' && pref('notificacoes') === false);
        const action =
          [...missing].every(offInMargot) ? 'prefs'
            : !location && pending(state) && !servicesOff ? 'location'
            : location && ios && !always && state.always_requested !== true ? 'always'
              : location && !ios && !always ? 'background'
                : asking.includes(notification) ? 'notifications'
                  : 'settings';

        const where = [];

        if (action === 'settings') {
          if (servicesOff) {
            where.push(ios
              ? text('Em Privacidade e segurança → Serviços de localização, liga a localização.', 'In Privacy & Security → Location Services, turn location on.')
              : text('Liga «Usar localização».', 'Turn on “Use location”.'));
          } else if (missing.has('location') || missing.has('always') || missing.has('precise')) {
            const parts = [];
            if (missing.has('location') || missing.has('always')) {
              parts.push(ios ? text('escolhe «Sempre»', 'choose “Always”') : text('escolhe «Permitir sempre»', 'choose “Allow all the time”'));
            }
            if (missing.has('precise')) {
              parts.push(ios ? text('liga «Localização exata»', 'turn on “Precise Location”') : text('liga «Usar localização exata»', 'turn on “Use precise location”'));
            }
            where.push((ios
              ? text('Toca em Localização, ', 'Tap Location, ')
              : text('Toca em Permissões → Localização, ', 'Tap Permissions → Location, ')) + parts.join(text(' e ', ' and ')) + '.');
          }
          if (missing.has('notifications') && notification === 'denied' && !servicesOff) {
            where.push(ios
              ? text('Toca em Notificações e liga «Permitir notificações».', 'Tap Notifications and turn on “Allow Notifications”.')
              : text('Toca em Notificações e liga «Todas as notificações da Margot».', 'Tap Notifications and turn on “All Margot notifications”.'));
          }
          where.push(text('Depois volta à Margot.', 'Then come back to Margot.'));
        }

        const hints = {
          location: ios
            ? text('No alerta, toca em «Permitir durante a utilização da app».', 'In the alert, tap “Allow While Using App”.')
            : text('No alerta, escolhe «Exata» e depois «Durante a utilização da app».', 'In the alert, choose “Precise”, then “While using the app”.'),
          always: text('No alerta, toca em «Mudar para Permitir sempre».', 'In the alert, tap “Change to Always Allow”.'),
          background: state.background_permission_flow === 2
            ? text('Escolhe «Permitir sempre» e volta à Margot.', 'Choose “Allow all the time” and come back to Margot.')
            : text('Toca em Permissões → Localização → «Permitir sempre» e volta à Margot.', 'Tap Permissions → Location → “Allow all the time” and come back to Margot.'),
          notifications: text('No alerta, toca em «Permitir».', 'In the alert, tap “Allow”.'),
          prefs: '',
          settings: where.join(' ')
        };

        const buttons = {
          location: text('Ativar localização', 'Turn on location'),
          always: text('Ativar «Sempre»', 'Turn on “Always”'),
          background: text('Ativar «Permitir sempre»', 'Turn on “Allow all the time”'),
          notifications: text('Ativar notificações', 'Turn on notifications'),
          prefs: text('Ativar', 'Turn on'),
          settings: text('Abrir as definições', 'Open settings')
        };

        screen(
          'paper',
          round ? text('Ainda falta isto.', 'This is still missing.') : text('Falta só isto.', 'Just this left.'),
          text(
            'Com tudo ativo, continuas visível e recebes os olás de quem passa por ti, mesmo com a Margot fechada.',
            'With everything on, you stay visible and get hellos from people passing by, even with Margot closed.'
          ),
          {
            scene: 'checklist',
            data: { items },
            label: text('A tua Margot', 'Your Margot'),
            hint: hints[action]
          }
        );

        const choice = await choose([
          ['fix', buttons[action]],
          ['later', text('Agora não', 'Not now'), true]
        ]);

        if (choice !== 'fix') return;

        // Quem desligou só dentro da Margot volta a ligar aqui, sem sair da app.
        if (location && pref('localizacao') === false && !preview) {
          window.MargotPreferencias?.definir('localizacao', true);
        }

        if (notification === 'granted' && pref('notificacoes') === false && !preview) {
          window.MargotPreferencias?.definir('notificacoes', true);
          push?.register?.().catch?.(() => {});
        }

        if (action === 'location') {
          await requestLocation(false);
          if (granted(await status()) && !preview) window.MargotPreferencias?.definir('localizacao', true);
        } else if (action === 'always') {
          await requestLocation(true);
        } else if (action === 'background') {
          await requestBackground();
        } else if (action === 'notifications') {
          const value = preview ? 'granted' : await push.requestPermission();
          if (preview) simulated.notification = value;
          if (!preview && ['granted', 'denied'].includes(value)) {
            window.MargotPreferencias?.definir('notificacoes', value === 'granted');
            try {
              localStorage.setItem('margot-notification-intro-v2', value);
            } catch (_) {}
          }
        } else if (action === 'settings' && !preview) {
          await bg.openSettings();
          // Espera que a pessoa vá às Definições e volte; se não chegar a sair, segue na mesma.
          const left = Date.now();
          while (!document.hidden && Date.now() - left < 2500) await wait(150);
        }

        await visible();
        // A mesma pausa curta dos outros resultados, para se perceber o que mudou.
        if (action !== 'prefs') await wait(900);
      }
    }

    root.addEventListener('submit', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });

    document.addEventListener('margot:page-leave', abort, { signal });

    document.addEventListener(
      'visibilitychange',
      () => {
        container.toggleAttribute('data-paused', document.hidden);

        animations.forEach((animation) => {
          if (document.hidden) animation.pause();
          else animation.play();
        });
      },
      { signal }
    );

    host.addEventListener('cancel', (event) => {
      event.preventDefault();

      if (menuDismissible) {
        root.querySelector('.sheet .handle')?.click();
      } else {
        abort();
      }
    }, { signal });

    host.addEventListener('close', () => { if (!window.MargotDiscoveryTutorial?.busy) abort(); }, { signal });

    try {
      while (!gate()) {
        await wait(200);
        valid();
      }

      await visible();

      if (!preview) ui.deferNotifications();

      document.body.append(host);
      host.showModal();
      opened = true;

      frame = requestAnimationFrame(mirror);

      watcher = setInterval(() => {
        if (member() !== id || !home() || !gate()) abort();
      }, 500);

      const name = String(script.dataset.name || '').trim().slice(0, 40);

      if (
        tutorial !== false &&
        (preview || force || !read(id, 'demo'))
      ) {
        screen(
          'paper',
          name ? text('Olá, ' + name + '.', 'Hi, ' + name + '.') : text('Olá.', 'Hi.'),
          text(
            'A Margot mostra-te quem está a menos de 100 m de ti, agora mesmo: no café, na rua, numa festa. Vamos experimentar com perfis de exemplo. Nada é enviado.',
            'Margot shows you who is less than 100 m away, right now: at the café, on the street, at a party. Let’s try it with example profiles. Nothing is sent.'
          ),
          { scene: 'welcome', step: 0, label: 'Margot' }
        );

        await choose([
          ['demo', text('Experimentar', 'Try it')]
        ]);

        await window.MargotDiscoveryTutorial.run({ host, signal, preview });
        if (!preview) save(id, 'demo');
      }

      if (check) {
        await review();
        return true;
      }

      state = await status();
      valid();

      // Só mostramos o passo quando o pop-up nativo ainda pode aparecer (nunca as Definições).
      if (
        (!granted(state) && pending(state) && state.services_enabled !== false) ||
        (granted(state) && !preview && pref('localizacao') === false)
      ) {

        screen(
          'paper',
          text('Quem está a menos de 100 m?', 'Who is less than 100 m away?'),
          text(
            'A Margot usa a tua localização para te mostrar quem está mesmo aqui. Ninguém vê onde estás: só que estás perto.',
            'Margot uses your location to show you who is right here. Nobody sees where you are, only that you are nearby.'
          ),
          {
            scene: 'location',
            step: 1,
            label: labels[1],
            hint: ios
              ? text(
                  'No alerta, toca em «Permitir durante a utilização da app».',
                  'In the alert, tap “Allow While Using App”.'
                )
              : text(
                  'No alerta, escolhe «Exata» e depois «Durante a utilização da app».',
                  'In the alert, choose “Precise”, then “While using the app”.'
                )
          }
        );

        const choice = await choose([
          ['allow', text('Ativar localização', 'Turn on location')],
          ['later', text('Agora não', 'Not now'), true]
        ]);

        if (choice === 'allow') {
          if (!granted(state)) await requestLocation(false);

          state = await status();
          valid();

          if (granted(state) && !preview) {
            window.MargotPreferencias?.definir('localizacao', true);
          }

          await result(
            granted(state),
            granted(state)
              ? text('Localização ativa.', 'Location enabled.')
              : text(
                  'A localização ainda está desligada.',
                  'Location is still off.'
                ),
            granted(state)
              ? text(
                  'Já podes ver quem está a menos de 100 m de ti.',
                  'You can now see who is less than 100 m away.'
                )
              : text(
                  'Sem ela, a Margot não te mostra ninguém, nem te mostra a ninguém. Podes ativá-la nas Definições.',
                  'Without it, Margot can’t show you anyone, or show you to anyone. You can enable it in Settings.'
                ),
            1
          );
        }
      }

      state = await status();
      valid();

      if (
        ios &&
        granted(state) &&
        auth(state) !== 'always' &&
        state.always_requested !== true &&
        (preview || pref('localizacao') !== false)
      ) {
        screen(
          'paper',
          text(
            'Mesmo com o telemóvel no bolso.',
            'Even with your phone in your pocket.'
          ),
          text(
            'Com «Sempre», continuas visível e recebes os olás de quem passa por ti, mesmo com a Margot fechada.',
            'With “Always”, you stay visible and get hellos from people passing by, even with Margot closed.'
          ),
          {
            scene: 'always',
            step: 2,
            label: labels[2],
            hint: text(
              'No alerta, toca em «Mudar para Permitir sempre».',
              'In the alert, tap “Change to Always Allow”.'
            )
          }
        );

        const choice = await choose([
          ['always', text('Continuar', 'Continue')],
          ['later', text('Agora não', 'Not now'), true]
        ]);

        if (choice === 'always') {
          await requestLocation(true);

          state = await status();
          valid();

          if (granted(state) && auth(state) === 'always') {
            await result(
              true,
              text('«Sempre» está ativo.', '“Always” is enabled.'),
              text(
                'Continuas visível mesmo com a Margot fechada.',
                'You stay visible even with Margot closed.'
              ),
              2
            );
          }
        }
      }

      if (!ios) {
        state = await status();
        valid();
      }

      // Android: «Permitir sempre» logo a seguir à localização, como o «Sempre» do iPhone.
      if (
        !ios &&
        granted(state) &&
        backgroundMissing(state) &&
        (preview || pref('localizacao') !== false)
      ) {
        screen(
          'paper',
          text(
            'Mesmo com o telemóvel no bolso.',
            'Even with your phone in your pocket.'
          ),
          text(
            'Com «Permitir sempre», continuas visível e recebes os olás de quem passa por ti, mesmo com a Margot fechada.',
            'With “Allow all the time”, you stay visible and get hellos from people passing by, even with Margot closed.'
          ),
          {
            scene: 'always',
            step: 2,
            label: labels[2],
            data: { android: true, label: state.background_permission_label },
            hint: state.background_permission_flow === 2 || preview
              ? text(
                  'Escolhe «Permitir sempre» e volta à Margot.',
                  'Choose “Allow all the time” and come back to Margot.'
                )
              : text(
                  'Toca em Permissões → Localização → «Permitir sempre» e volta à Margot.',
                  'Tap Permissions → Location → “Allow all the time” and come back to Margot.'
                )
          }
        );

        const choice = await choose([
          ['always', text('Continuar', 'Continue')],
          ['later', text('Agora não', 'Not now'), true]
        ]);

        if (choice === 'always') {
          await requestBackground();

          state = await status();
          valid();

          if (!backgroundMissing(state)) {
            await result(
              true,
              text('«Permitir sempre» está ativo.', '“Allow all the time” is on.'),
              text(
                'Continuas visível mesmo com a Margot fechada.',
                'You stay visible even with Margot closed.'
              ),
              2
            );
          }
        }
      }

      const push = window.MargotPushNotifications;

      const notification = preview
        ? 'prompt'
        : await push?.permissionState?.();

      valid();

      if (
        ['prompt', 'prompt-with-rationale'].includes(notification) ||
        (
          notification === 'granted' &&
          pref('notificacoes') === false
        )
      ) {
        screen(
          'paper',
          text('Não percas um olá.', 'Don’t miss a hello.'),
          text(
            'Avisamos-te quando alguém te envia um Hey ou uma mensagem, mesmo com a Margot fechada.',
            'We’ll let you know when someone sends you a Hey or a message, even with Margot closed.'
          ),
          {
            scene: 'notifications',
            step: 3,
            label: labels[3],
            hint: text('No alerta, toca em «Permitir».', 'In the alert, tap “Allow”.')
          }
        );

        const choice = await choose([
          ['notifications', text('Continuar', 'Continue')],
          ['later', text('Agora não', 'Not now'), true]
        ]);

        if (choice === 'notifications') {
          const value = preview
            ? 'granted'
            : await push.requestPermission();

          await visible();

          if (!preview && ['granted', 'denied'].includes(value)) {
            window.MargotPreferencias?.definir(
              'notificacoes',
              value === 'granted'
            );

            try {
              localStorage.setItem('margot-notification-intro-v2', value);
            } catch (_) {}
          }

          await result(
            value === 'granted',
            value === 'granted'
              ? text('Notificações ativas.', 'Notifications enabled.')
              : text('Notificações desligadas.', 'Notifications are off.'),
            value === 'granted'
              ? text(
                  'Vais saber logo quando alguém te diz olá.',
                  'You’ll know right away when someone says hello.'
                )
              : text(
                  'Podes ativá-las mais tarde.',
                  'You can enable them later.'
                ),
            3
          );
        }
      }

      screen(
        'paper',
        text('Vês alguém?', 'See someone?'),
        text(
          'A Margot ajuda-te a dizer olá!',
          'Margot helps you say hello!'
        ),
        { scene: 'finish', step: 4, label: labels[4] }
      );

      // Vibra quando o «Hey» aparece no radar, como um olá a sério.
      const hello = setTimeout(() => haptic('heySent', preview), motion.matches ? 300 : 1600);

      await choose([
        ['finish', text('Entrar na Margot', 'Enter Margot')]
      ]);

      clearTimeout(hello);

      if (!preview) {
        save(id, 'complete');
        complete = true;
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.warn('Margot tutorial:', error);

        try {
          screen(
            'paper',
            text(
              'Não foi possível concluir este passo.',
              'We could not finish this step.'
            ),
            text(
              'Podes continuar e voltar a tentar nas definições da Margot.',
              'You can continue and try again in Margot settings.'
            ),
            { scene: 'off' }
          );

          await next();
        } catch (_) {}
      }
    } finally {
      abort();
      clearInterval(watcher);
      cancelAnimationFrame(frame);
      scene?.stop();

      animations.forEach((animation) => animation.cancel());
      animations.clear();

      host.close();
      host.remove();
      cancelActive = null;

      // Depois das permissões, os outros avisos esperam um pouco em vez de aparecerem logo.
      if (opened && !preview) window.MargotNoticePacing?.quiet();

      if (complete) inviteLater(id);
    }

    return true;
  }

  function run(options) {
    if (active) return active;

    active = launch(options).finally(() => {
      active = null;
    });

    return active;
  }

  document.addEventListener('margot:page-leave', () => {
    inviteHost?.remove();
  });

  window.MargotWelcome = {
    run,

    preview: (platform) => run({
      preview: true,
      platform
    }),

    cancel: () => cancelActive?.(),

    get busy() {
      return Boolean(active);
    }
  };
})();
