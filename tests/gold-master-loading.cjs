'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');

test('Only game styles are tagged. Raw pages retain their cascade.', () => {
    const tags = read('index.html').match(/<link [^>]*data-wr-styles="[^"]+"[^>]*>/g);
    const files = new Set(), counts = {};
    for (const tag of tags) {
        assert.match(tag, /rel="stylesheet"/);
        const file = tag.match(/href="([^"?]+)/)[1];
        const group = tag.match(/data-wr-styles="([^"]+)"/)[1];
        counts[group] = (counts[group] || 0) + 1;
        assert.match(file, /^(?:time-league|duat|vault-|game-).*\.css$/);
        assert.ok(read(file).length);
        files.add(file);
    }
    assert.equal(files.size, 39);
    assert.deepEqual(counts, {timeleague:19, duat:16, 'timeleague duat':4});
});

function browser() {
    const scripts = [], events = [];
    const sheets = ['timeleague', 'duat', 'timeleague duat'].map(group => ({
        group, requests:0, value:'wr-pending',
        get rel() { return this.value; },
        set rel(value) { this.value = value; if (value === 'stylesheet') this.requests++; },
        getAttribute(key) { return key === 'href' ? group + '.css' : group; }
    }));
    const document = {
        querySelectorAll(selector) {
            const group = selector.split('"')[1];
            if (selector.startsWith('link')) return sheets.filter(t => t.group.split(' ').includes(group));
            return [{getAttribute:key => key === 'type' ? 'text/wr-deferred' : group + '.js'}];
        },
        createElement() { return {}; },
        head:{appendChild:s => scripts.push(s)}
    };
    const window = {dispatchEvent:e => events.push(e.detail.group)};
    const CustomEvent = class { constructor(type, options) { this.detail = options.detail; } };
    vm.runInNewContext(read('js/module-loader.js'), {document, window, CustomEvent, setTimeout, clearTimeout});
    return {sheets, scripts, events, load:window.wrLoadModuleGroup, ready:window.wrModuleGroupLoaded};
}

test('League views do not activate game sheets. Both games wait for the same shared sheet.', async () => {
    const {scripts, sheets, load, ready, events} = browser();
    const market = load('fa');
    scripts[0].onload();
    await market;
    assert.deepEqual(sheets.map(s => s.requests), [0,0,0]);
    const vault = load('timeleague'), duat = load('duat');
    assert.equal(vault, load('timeleague'));
    assert.deepEqual(sheets.map(s => s.requests), [1,1,1]);
    sheets[0].onload(); sheets[1].onload();
    scripts[1].onload(); scripts[2].onload();
    await Promise.resolve();
    assert.ok(!ready('timeleague') && !ready('duat'));
    sheets[2].onload();
    await Promise.all([duat, vault]);
    assert.deepEqual(events.sort(), ['duat','fa','timeleague']);
});

test('A CSS error mid-load cannot replay a script. Retry fetches only the failed sheet.', async () => {
    const {scripts, sheets, load, ready} = browser();
    const pending = load('duat');
    sheets[1].onerror(); sheets[2].onload();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(pending, load('duat'));
    scripts[0].onload();
    await assert.rejects(pending, /duat\.css/);
    assert.equal(ready('duat'), false);
    const retry = load('duat');
    assert.deepEqual(sheets.map(s => s.requests), [0,2,1]);
    assert.equal(scripts.length, 1);
    sheets[1].onload();
    await retry;
    assert.ok(ready('duat'));
});
