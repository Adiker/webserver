const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8');
const historyKey = 'adiker.statusHistory.v1';
const epoch = Date.UTC(2026, 0, 3);
const day = 86400000;
const settle = () => new Promise(setImmediate);

test('index uses the current script even when an older release is cached', () => {
    const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
    const version = createHash('sha256').update(source).digest('hex').slice(0, 12);
    const scripts = [...html.matchAll(/<script\s+src="(js\/app\.js[^"]*)"/g)];
    assert.deepEqual(scripts.map(match => match[1]), [`js/app.js?v=${version}`]);
});

// Run the actual entry point in a fresh page. An aborted fetch deliberately
// stays pending until the test settles it, including with a late HTTP result.
function page({ stored = {}, denied, online = true, hidden = false } = {}) {
    let now = epoch;
    let slept = 0;
    let timerId = 0;
    const timers = new Map();
    const pending = new Map();
    const calls = [];
    const overlaps = [];
    after(() => assert.deepEqual(overlaps, [], 'more than one pending request per service'));
    const elements = new Map();
    const element = (id) => {
        if (id.startsWith('history-')) return null;
        if (!elements.has(id)) elements.set(id, Object.assign(new EventTarget(), {
            id, classList: { add() {}, remove() {}, toggle() {} },
            setAttribute() {}, querySelector: () => null
        }));
        return elements.get(id);
    };
    const window = new EventTarget();
    const document = Object.assign(new EventTarget(), {
        visibilityState: hidden ? 'hidden' : 'visible',
        documentElement: element('html'), getElementById: element, querySelector: () => null
    });
    const navigator = { onLine: online };
    const context = {
        window, document, navigator, AbortController,
        Date: class extends Date { static now() { return now; } },
        performance: { now: () => now - epoch - slept },
        setTimeout(fn, delay) {
            timers.set(timerId, { fn, due: now + delay });
            return timerId++;
        },
        clearTimeout: (id) => timers.delete(id),
        fetch(url, { signal }) {
            calls.push(url);
            return new Promise((resolve, reject) => {
                if (pending.has(url)) overlaps.push(url);
                pending.set(url, { signal, resolve, reject });
            });
        },
        get localStorage() {
            if (denied === 'access') throw new Error('storage blocked');
            return {
                getItem(key) {
                    if (denied === 'read') throw new Error('read blocked');
                    return stored[key] ?? null;
                },
                setItem(key, value) {
                    if (denied === 'write') throw new Error('quota exceeded');
                    stored[key] = value;
                }
            };
        }
    };
    const { services, states } = vm.runInNewContext(
        source + '\n;({ services: SERVICES, states: SERVICE_STATE })', context
    );
    const count = services.length;

    async function tick(ms) {
        const end = now + ms;
        while (true) {
            const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
            if (!next || next[1].due > end) break;
            timers.delete(next[0]);
            now = Math.max(now, next[1].due);
            next[1].fn();
            await settle();
        }
        now = end;
    }

    async function reply(status = 200, ms = 0) {
        await tick(ms);
        assert.equal(pending.size, count);
        for (const { key, url } of services) {
            const request = pending.get(url);
            pending.delete(url);
            const code = typeof status === 'object' ? status[key] ?? 200 : status;
            if (code === 'error') request.reject(new TypeError('network'));
            else request.resolve({ status: code, ok: code === 200 });
        }
        await settle();
    }

    function event(type) {
        if (type === 'hidden' || type === 'visible') {
            document.visibilityState = type;
            document.dispatchEvent(new Event('visibilitychange'));
        } else {
            if (type === 'online' || type === 'offline') navigator.onLine = type === 'online';
            window.dispatchEvent(new Event(type));
        }
    }
    return {
        count, states, calls, pending, timers, tick, reply, event,
        sleep(ms) {
            now += ms;
            slept += ms;
        },
        text: (id) => element(id).textContent,
        click: (id) => element(id).dispatchEvent(new Event('click')),
        html: document.documentElement, theme: element('theme-toggle')
    };
}

test('storage access, reads and writes can fail without losing controls or polling', async () => {
    for (const denied of ['access', 'read', 'write']) {
        const p = page({ denied, stored: { 'adiker.theme': 'dark', 'adiker.lang': 'en' } });
        p.click('lang-pl');
        p.click('theme-toggle');
        await p.reply();
        await p.reply(200, 820);
        p.event('hidden');
        p.event('visible');
        p.click('theme-toggle');
        assert.equal(p.html.lang, 'pl');
        assert.match(p.theme.innerHTML, /Motyw: OLED/);
        assert.equal(p.text('jf-text'), 'Sprawdzanie…');
        assert.equal(p.states.jf.history.length, 1);
        assert.equal(p.calls.length, 3 * p.count);
    }
});

test('reject invalid preferences and malformed history, keep existing keys and limits', async () => {
    const stored = { 'adiker.lang': 'constructor', 'adiker.theme': 'blue', [historyKey]: '{' };
    const p = page({ stored });
    assert.equal(p.html.lang, 'en');
    assert.match(p.theme.innerHTML, /Theme: Dark/);
    assert.equal(p.states.jf.history.length, 0);
    p.click('lang-pl');
    p.click('theme-toggle');
    assert.equal(stored['adiker.lang'], 'pl');
    assert.equal(stored['adiker.theme'], 'light');

    const sample = { at: epoch, online: true, latency: 23 };
    stored[historyKey] = JSON.stringify({
        jf: Array.from({ length: 28 }, (_, latency) => ({ ...sample, latency })),
        fb: [null, {}, { ...sample, at: epoch - 2 * day - 1 }, { ...sample, at: epoch + 1 },
            { ...sample, online: 'false' }, { ...sample, latency: -7 }, { ...sample, at: epoch - 2 * day }],
        mu: 'bad'
    });
    const q = page({ stored });
    assert.equal(q.html.lang, 'pl');
    assert.match(q.theme.innerHTML, /Motyw: Jasny/);
    assert.equal(q.states.jf.history.length, 24);
    assert.equal(q.states.jf.history[0].latency, 4);
    assert.equal(q.states.fb.history.length, 2);
    assert.equal(q.states.fb.history[0].latency, null);
    assert.equal(q.states.mu.history.length, 0);
    await q.reply(503, 1);
    q.event('pagehide');
    const saved = JSON.parse(stored[historyKey]);
    assert.equal(saved.jf.length, 24);
    assert.equal(saved.jf[0].latency, 5);
    assert.equal(saved.fb.length, 2);
    q.sleep(3 * day);
    q.event('pageshow');
    assert.equal(q.states.jf.history.length, 0);
});

test('one fetch per service across page, visibility and network events, even during abort', async () => {
    const p = page({ online: false, hidden: true });
    p.event('visible');
    assert.equal(p.text('dash-overall'), 'No current data');
    assert.equal(p.calls.length, 0);
    p.event('online');
    p.event('pageshow');
    p.event('visible');
    assert.equal(p.calls.length, p.count);
    p.event('hidden');
    p.event('pagehide');
    p.event('visible');
    p.event('offline');
    p.event('pageshow');
    assert.equal(p.timers.size, 0);
    assert.ok([...p.pending.values()].every(({ signal }) => signal.aborted));
    p.event('online');
    p.event('online');
    p.event('hidden');
    p.event('visible');
    assert.equal(p.calls.length, p.count);
    await p.reply({ jf: 503, fb: 'error' });
    assert.equal(p.calls.length, 2 * p.count);
    assert.equal(p.timers.size, p.count);
    assert.equal(p.text('dash-lastcheck'), 'Last update: --');
    for (const state of Object.values(p.states)) {
        assert.equal(state.status, 'checking');
        assert.equal(state.history.length, 0);
        assert.equal(state.failCount, 0);
    }
    await p.reply();
    p.event('pageshow');
    p.event('online');
    assert.equal(p.timers.size, p.count);
    p.event('pagehide');
    p.event('visible');
    await p.tick(60000);
    assert.equal(p.calls.length, 2 * p.count);
    assert.equal(p.timers.size, 0);
    p.event('pageshow');
    assert.equal(p.calls.length, 3 * p.count);
});

test('HTTP errors, network errors and timeouts reset samples and back off independently', async () => {
    const p = page();
    await p.reply(200, 300);
    assert.equal(p.text('dash-jf-latency'), '-- ms');
    assert.equal(p.states.jf.history.length, 0);
    await p.reply(200, 810);
    assert.equal(p.states.jf.latency, 10);
    await p.reply(200, 15030);
    assert.equal(p.states.jf.latency, 20);
    await p.reply({ jf: 503, fb: 'error' }, 15050);
    assert.equal(p.text('dash-jf-text'), 'Unreachable');
    assert.equal(p.text('fb-text'), 'Unknown');
    assert.equal(p.text('dash-overall'), '1 unreachable · 4/6 online');
    assert.equal(p.states.jf.history.length, 3);
    assert.equal(p.states.jf.history.at(-1).online, false);
    assert.equal(p.states.fb.history.length, 2);
    assert.equal(p.states.am.latency, 30);
    for (const state of [p.states.jf, p.states.fb]) {
        assert.equal(state.latency, null);
        assert.equal(state.latencySamples.length, 0);
        assert.equal(state.warmedUp, false);
    }
    await p.tick(9999);
    assert.equal(p.pending.size, 0);
    await p.tick(1);
    assert.equal(p.pending.size, 2);
    await p.tick(2500);
    assert.ok([...p.pending.values()].every(({ signal }) => signal.aborted));
    for (const request of p.pending.values()) request.resolve({ ok: true, status: 200 });
    p.pending.clear();
    await settle();
    assert.equal(p.states.jf.status, 'unknown');
    assert.equal(p.text('dash-overall'), 'Unknown: 2 · 4/6 online');
    assert.equal(p.states.jf.failCount, 2);
    assert.equal(p.states.jf.history.length, 3);
    assert.equal(p.states.fb.history.length, 2);
});

test('retry delays cap at 60 seconds and a fresh warm-up precedes new latency', async () => {
    const p = page();
    for (const delay of [10000, 20000, 40000, 60000, 60000]) {
        await p.reply(503);
        await p.tick(delay - 1);
        assert.equal(p.pending.size, 0);
        await p.tick(1);
    }
    await p.reply(200, 1500);
    assert.equal(p.states.jf.latency, null);
    assert.equal(p.states.jf.failCount, 0);
    await p.reply(200, 842);
    assert.equal(p.states.jf.latency, 42);
    assert.equal(p.states.jf.history.length, 6);
    await p.tick(15000);
    await p.reply('error', 2500);
    assert.equal(p.states.jf.status, 'unknown');
    assert.equal(p.states.jf.history.length, 6);
    await p.reply(200, 10010);
    assert.equal(p.states.jf.latency, null);
    await p.reply(200, 803);
    assert.equal(p.states.jf.latency, 3);
});

test('sleep during a scheduled wait or fetch cannot become a latency or outage', async () => {
    const p = page();
    await p.reply();
    await p.reply(200, 830);
    p.sleep(60000);
    await p.tick(0);
    assert.equal(p.states.jf.latency, null);
    await p.reply(200, 300);
    assert.equal(p.states.jf.latency, null);
    await p.tick(800);
    p.sleep(60000);
    await p.reply(503);
    assert.equal(p.states.jf.status, 'checking');
    assert.equal(p.states.jf.failCount, 0);
    assert.equal(p.states.jf.history.length, 1);
    await p.reply();
    await p.reply(200, 807);
    assert.equal(p.states.jf.latency, 7);
});
