import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../public/js/app-version.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

async function open({member = 'm1', info = {version: '1.4', build: '3'}, native = true, storage = new Map(),
    answer = {success: true}, plugin = true, now = 1.8e12} = {}) {
    const calls = [], handlers = {};
    const clock = {now};
    class FakeDate extends Date {
        constructor() { super(clock.now); }
        static now() { return clock.now; }
    }
    const context = {
        URL, JSON, Date: FakeDate, String,
        localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v)},
        document: {
            hidden: false, currentScript: {src: 'https://margot.test/js/app-version.js?v=1'},
            querySelector: () => ({content: member}),
            addEventListener: (name, fn) => { handlers[name] = fn; }
        },
        Capacitor: {isNativePlatform: () => native, getPlatform: () => 'ios',
            Plugins: plugin ? {App: {getInfo: async () => info}} : {}},
        fetch: async (url, options) => { calls.push([url, JSON.parse(options.body)]); return {ok: true, json: async () => answer}; }
    };
    context.window = context;
    vm.runInNewContext(source, context);
    await tick();
    return {calls, handlers, storage, clock};
}

test('envia a versão uma vez por dia e logo que ela mude', async () => {
    const first = await open();
    assert.deepEqual(first.calls, [['https://margot.test/app-version', {platform: 'ios', version: '1.4', build: '3'}]]);
    const {storage} = first;
    assert.equal((await open({storage})).calls.length, 0);
    assert.equal((await open({storage, info: {version: '1.5', build: '1'}})).calls.length, 1);
    assert.equal((await open({storage, info: {version: '1.5', build: '1'}, now: 1.8e12 + 86400000})).calls.length, 1);
    assert.equal((await open({storage, member: 'm2'})).calls.length, 1);
});

test('no browser, sem sessão ou sem o plugin não envia nada', async () => {
    assert.equal((await open({native: false})).calls.length, 0);
    assert.equal((await open({member: ''})).calls.length, 0);
    assert.equal((await open({plugin: false})).calls.length, 0);
});

test('se o servidor não guardar, volta a tentar mais tarde sem insistir', async () => {
    const run = await open({answer: {success: false}});
    assert.equal(run.storage.size, 0);
    run.handlers.visibilitychange(); await tick();
    assert.equal(run.calls.length, 1);
    run.clock.now += 600001;
    run.handlers.visibilitychange(); await tick();
    assert.equal(run.calls.length, 2);
});
