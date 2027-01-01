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
    assert.equal(files.size, 40);
    assert.deepEqual(counts, {timeleague:20, duat:16, 'timeleague duat':4});
    const draft = tags.findIndex(tag => tag.includes('href="vault-draft-table.css'));
    const playthrough = tags.findIndex(tag => tag.includes('href="time-league-playthrough.css'));
    assert.ok(draft >= 0 && playthrough > draft, 'The Vault layout follows its base draft styles');
    assert.match(tags[playthrough], /data-wr-styles="timeleague"/, 'The playthrough layout loads only in The Vault');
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

test('Startup hints overlap the parser-blocking files and preserve lazy modules and stylesheet order', () => {
    const { preloadBootAssets } = require('../scripts/boot-preloads.cjs');
    const body = `<body><script>WRShared.loadMany(WR_SHARED_FILES);</script>
      <script src="https://cdn.example.com/react.js"></script>
      <script data-wire-status="hash" src="js/shared/league-wire-updates.js?v=123"></script>
      <script type="text/wr-deferred" data-wr-defer="draft" src="js/draft.js?v=234"></script>
      <script type="text/wr-lens-runtime" src="js/vendor/lens-visuals.js"></script>
      <link rel="wr-pending" href="vault.css" data-wr-styles="timeleague">
      <link rel="stylesheet" href="duat.css" data-wr-styles="duat">
      <link rel="stylesheet" href="../league.css?v=456">
      <script src="./compiled/js/app.js?v=567"></script></body>`;
    const html = preloadBootAssets('<head><script src="js/early.js"></script></head>' + body);
    assert.ok(html.endsWith('</head>' + body));
    assert.deepEqual(html.match(/<link rel="preload"[^>]*>/g), [
        '<link rel="preload" as="script" href="js/shared/league-wire-updates.js?v=123">',
        '<link rel="preload" as="style" href="../league.css?v=456">',
        '<link rel="preload" as="script" href="./compiled/js/app.js?v=567">',
    ]);
    const standalone = '<head></head><body><script src="single.js"></script></body>';
    assert.equal(preloadBootAssets(standalone), standalone);
});
