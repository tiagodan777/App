// Preferências: só um «Desativar» carregado pela pessoa conta como escolha.
import fs from 'node:fs'; import vm from 'node:vm'; import assert from 'node:assert/strict';
const src=fs.readFileSync(new URL('../public/js/preferencias.js', import.meta.url),'utf8');
const store=new Map(), events=[];
const window={localStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},
  dispatchEvent:e=>events.push(e), addEventListener(){}};
const document={querySelector:()=>({content:'m1'}),documentElement:{setAttribute(){}}};
vm.runInNewContext(src,{window,document,CustomEvent:class{constructor(t,o){this.type=t;this.detail=o?.detail;}},console,JSON});
const P=window.MargotPreferencias;
P.definir('notificacoes',false); assert.equal(P.desligadaPelaPessoa('notificacoes'),false,'recusa do sistema não é escolha');
P.definir('notificacoes',false,'pessoa'); assert.equal(P.desligadaPelaPessoa('notificacoes'),true,'Desativar é escolha');
P.definir('notificacoes',true); assert.equal(P.desligadaPelaPessoa('notificacoes'),false,'ligar limpa a escolha');
P.definir('notificacoes',false); assert.equal(P.desligadaPelaPessoa('notificacoes'),false,'nova recusa do sistema não é escolha');
console.log('preferencias ok');
