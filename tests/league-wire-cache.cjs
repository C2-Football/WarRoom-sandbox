'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const disk = new Map();
const row = (rid, points) => ({ roster_id: rid, points, matchup_id: 1, starters: ['p'], players_points: { p: 5, bench: 8 } });
const older = { league_id: 'old', season: '2025', status: 'complete', previous_league_id: null, settings: { playoff_week_start: 2 }, rosters: [{ roster_id: 1, owner_id: 'a' }, { roster_id: 2, owner_id: 'b' }], users: [{ user_id: 'a', display_name: 'A' }] };
const current = { league_id: 'current', season: '2026' };
let calls = [];
const fetcher = async url => { calls.push(url); const path = url.split('/league/')[1]; const body = { current: { ...current, previous_league_id: 'old' }, old: older, 'old/rosters': older.rosters, 'old/users': older.users, 'old/matchups/1': [row(1, 20), row(2, 10)] }[path]; return { ok: !!body, json: async () => body }; };
function runtime(store = disk) {
    const root = { console, setTimeout, clearTimeout, AbortController, fetch: fetcher, WrWireArchiveCache: { read: async id => structuredClone(store.get(id)), write: async s => { if (s.league.status === 'complete') store.set(s.league.league_id, structuredClone(s)); } } };
    root.window = root; vm.createContext(root);
    for (const file of ['league-live-scores', 'league-live-table', 'league-wire-journal']) vm.runInContext(fs.readFileSync(`js/shared/${file}.js`, 'utf8'), root);
    return root;
}
(async () => {
    const first = await runtime().WrWireStories.loadArchive({ league: current, fetcher });
    assert(first.complete); assert(disk.has('old')); assert.equal(calls.length, 5);
    calls = [];
    const reopened = await runtime().WrWireStories.loadArchive({ league: current, fetcher });
    assert(reopened.complete); assert.equal(calls.length, 1, 'new browser context fetches only current lineage; no historical endpoints');
    assert.equal(reopened.seasons[0].weeks[0].rows[0].points, 20);
    calls = [];
    await runtime().WrWireStories.loadArchive({ league: current, fetcher, force: true });
    assert.equal(calls.length, 5, 'explicit recheck bypasses historical cache');
    const corrupt = new Map([['old', { ...first.seasons[0], weeks: [{ week: 1, rows: [row(1, 999)] }] }]]);
    calls = [];
    const recovered = await runtime(corrupt).WrWireStories.loadArchive({ league: current, fetcher });
    assert.equal(calls.length, 5); assert.equal(recovered.seasons[0].weeks[0].rows[0].points, 20, 'incomplete stored scores are fetched again');
    const wrong = new Map([['old', { ...first.seasons[0], league: { ...older, league_id: 'other' } }]]);
    calls = []; await runtime(wrong).WrWireStories.loadArchive({ league: current, fetcher }); assert.equal(calls.length, 5, 'cache identity checked');
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(runtime().WrWireStories.loadArchive({ league: current, signal: aborted.signal, fetcher }), /interrupted/);
    // Exercise storage adapter denial and compaction through its public methods.
    const storage = { setTimeout, clearTimeout, indexedDB: { open() { throw Error('denied'); } } }; storage.window = storage; vm.createContext(storage);
    vm.runInContext(fs.readFileSync('js/shared/league-wire-cache.js', 'utf8'), storage);
    assert.equal(await storage.WrWireArchiveCache.read('old'), null);
    assert.equal(await storage.WrWireArchiveCache.write(first.seasons[0]), false);
    // Exercise the actual compacting writer. A new tab must retain every
    // input needed for division assignment, season totals and attribution.
    const saved = new Map();
    function tab() {
        const request = result => {
            const ref = {result:structuredClone(result)};
            queueMicrotask(()=>ref.onsuccess());
            return ref;
        };
        const db = { transaction(_, mode) {
            const tx = {objectStore:()=>({
                put:item=>saved.set(item.id,structuredClone(item)),
                get:key=>request(saved.get(key)), getAll:()=>request([...saved.values()]),
                delete:key=>saved.delete(key),
            })};
            if (mode==='readwrite') setImmediate(()=>tx.oncomplete());
            return tx;
        }};
        const root = runtime();
        root.indexedDB = {open(){const ref={result:db}; queueMicrotask(()=>ref.onsuccess());return ref;}};
        for (const file of ['league-wire-cache','wire-field-seeding']) vm.runInContext(fs.readFileSync('js/shared/'+file+'.js','utf8'), root);
        return root;
    }
    const archive = tab();
    const divisionLeague = {...older,settings:{...older.settings,divisions:2,playoff_teams:2,playoff_seed_type:0,last_scored_leg:1},
        users:[{user_id:'a',display_name:'A',metadata:{team_name:'Team A',avatar:'https://sleepercdn.com/uploads/example'}}],
        rosters:[1,2,3,4].map((n,i)=>({roster_id:n,owner_id:String.fromCharCode(97+i),co_owners:['alt'+n],players:['bench'],
            settings:{division:i%2,wins:i<2?1:0,losses:i<2?0:1,ties:0,fpts:100-i*10,fpts_decimal:25,
                fpts_against:100-((i+2)%4)*10,fpts_against_decimal:25,ppts:120,ppts_decimal:32}}))};
    const full = {league:divisionLeague,weeks:[{week:1,rows:[1,2,3,4].map((n,i)=>({...row(n,100-i*10+0.25),matchup_id:i%2+1}))}]};
    const model = (root,season) => {
        const rows = root.WrWireStories.build({...season,start:1,end:1}).table.map(t=>({...t,id:String(t.rid),pointsFor:t.pf}));
        return root.App.PlayoffSeeding.prepare({league:season.league,race:{throughWeek:1,slots:2,rows}});
    };
    assert(await archive.WrWireArchiveCache.write(full));
    const reopenedTab = tab(), compact = await reopenedTab.WrWireArchiveCache.read('old');
    assert.deepEqual(compact.league.rosters[0].settings,divisionLeague.rosters[0].settings);
    assert.deepEqual(compact.league.rosters[0].co_owners,['alt1']);
    assert.equal(compact.league.users[0].metadata.avatar,divisionLeague.users[0].metadata.avatar);
    assert.equal(compact.league.rosters[0].players,undefined);
    assert.equal(compact.weeks[0].rows[0].players_points.bench,undefined);
    assert.equal(model(reopenedTab,compact).available,true);
    assert.equal(JSON.stringify(model(archive,full).current),JSON.stringify(model(reopenedTab,compact).current));
    saved.get('old').version = 1;
    assert.equal(await tab().WrWireArchiveCache.read('old'),null,'old compacted records cannot silently erase divisions');
    calls=[];
    const renewed = await tab().WrWireStories.loadArchive({league:current,fetcher});
    assert.equal(renewed.complete,true);
    assert.equal(calls.length,5,'an older cache entry is fetched again and rewritten');
    assert.equal(saved.get('old').version,2);
    console.log('PASS Wire persistent archive: reload reuse, manual recheck, corrupt and wrong-league cache recovery, cancellation and storage denial');
})().catch(error => { console.error(error); process.exitCode = 1; });
