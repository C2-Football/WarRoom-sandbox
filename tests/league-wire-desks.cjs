'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const ctx = { console }; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync('js/shared/league-live-scores.js', 'utf8'), ctx);
for (const name of ['identity', 'records', 'trends']) vm.runInContext(fs.readFileSync(`js/shared/league-wire-${name}.js`, 'utf8'), ctx);
const league = { league_id: '100', season: '2026', settings: {}, scoring_settings: { factor: 2 }, rosters: [{ roster_id: 1, owner_id: 'a', players: ['a', 'b', 'c', 'd', 'e'] }], users: [{ user_id: 'a', display_name: 'Owner A', metadata: { team_name: 'Team A' } }] };
const previous = { league_id: '99', season: '2025', rosters: [{ roster_id: 8, owner_id: 'a' }], users: [{ user_id: 'a', display_name: 'Owner A', metadata: { team_name: 'Old A' } }] };
const holder = { rosterId: 1, week: 2, points: 0 };
const edition = { completedThrough: 2, high: 0, records: [holder], stories: [], archive: { high: 99, records: [{ season: '2025', week: 4, ownerId: 'a', ownerName: 'Owner A', teamName: 'Old A' }], margin: 30, margins: [{ season: '2025', week: 4, ownerId: 'b', name: 'Owner B' }], seasons: ['2025', '2026'], allSeasons: ['2025', '2026'] } };
const book = ctx.WrWireRecords.build({ league, edition, priorSeasons: [{ league: previous }] });
assert.equal(book.cards.length, 3, 'record book is independent of record-breaking news');
assert.equal(book.cards[0].value, 0, 'verified zero is a record, not missing evidence');
assert.equal(book.cards[0].holders[0].ownerName, 'Owner A');
assert.equal(book.cards[1].holders[0].sourceUrl, 'https://api.sleeper.app/v1/league/99/matchups/4');
assert.equal(ctx.WrWireRecords.filter(book, { ownerFilter: { ownerId: 'a', rosterId: 1 }, season: '2026' }).length, 2, 'owner follows across changed roster slots');
assert.equal(ctx.WrWireRecords.filter(book, { ownerFilter: { ownerId: null, rosterId: 1 }, season: '2026' }).length, 1, 'unknown owner cannot inherit old roster history');
assert.equal(ctx.WrWireRecords.filter(book, { search: 'Old A' }).length, 1);
const trends = ctx.WrWireTrends;
assert.deepEqual([...trends.windowFor(1)], []);
assert.deepEqual([...trends.windowFor(2)], [1, 2]);
assert.deepEqual([...trends.windowFor(9)], [4, 5, 6, 7, 8, 9]);
const players = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(pid => [pid, { full_name: pid.toUpperCase(), position: 'RB' }]));
const weeks = [1, 2, 3, 4].map(week => ({ week, stats: { a: { gp: 1, pts: week < 3 ? 5 : 10 }, b: { gp: 1, pts: week < 3 ? 0 : -3 }, c: { gp: 1, pts: week < 3 ? 12 : 5 }, d: { gp: 0, pts: 999 }, ...(week !== 2 ? { e: { gp: 1, pts: 100 } } : {}) } }));
const calculate = (raw, scoring) => raw.pts * scoring.factor;
const result = trends.build({ league, throughWeek: 4, weeks: [...weeks, { week: 5, stats: { a: { gp: 1, pts: 9999 } } }], players, calculate });
assert.equal(result.rows.find(row => row.pid === 'a').delta, 10, 'league scoring and selected completed-week cutoff apply');
assert.equal(result.rows.find(row => row.pid === 'b').delta, -6, 'real zero and negative scores count');
assert(!result.rows.some(row => ['d', 'e'].includes(row.pid)), 'absences and missing observations do not become zero');
const activeOnly = weeks.map(entry => ({ week: entry.week, stats: { a: { gms_active: 1, pos_rank_ppr: 999, pts: entry.week < 3 ? 10 : 0 } } }));
assert.equal(trends.build({ league, throughWeek: 4, weeks: activeOnly, players, calculate }).rows.length, 0, 'being active without a recorded appearance cannot create zero-point games');
assert.match(trends.build({ league, throughWeek: 4, weeks: weeks.slice(1), players, calculate }).reason, /could not load/);
(async () => {
    const calls = []; let concurrent = 0, peak = 0;
    await trends.load({ league, throughWeek: 4, players, calculate, getWeekStats: async (season, week, type) => { calls.push([season, week, type]); concurrent++; peak = Math.max(peak, concurrent); await Promise.resolve(); concurrent--; return weeks[week - 1].stats; } });
    assert.equal(calls.length, 4); assert(peak <= 2); assert(calls.every(call => call[0] === '2026' && call[2] === 'regular'));
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => trends.load({ league, throughWeek: 4, players, calculate, signal: abort.signal, getWeekStats: () => { throw Error('Should not fetch'); } }), { name: 'AbortError' });
    console.log('PASS Wire desks: standing records, owner scope, historical sources, recent weekly windows, league scoring, missing evidence and bounded loading');
})().catch(error => { console.error(error); process.exitCode = 1; });

// Presentation may combine one result across scopes, but must retain holders,
// season boundaries, verification links and unrelated records with equal values.
{
    const babel = require('@babel/standalone');
    ctx.React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }) };
    vm.runInContext(babel.transform(fs.readFileSync('js/components/league-wire-records.js', 'utf8'), { presets: ['react'] }).code, ctx);
    const nodes = n => n && typeof n === 'object' ? [n, ...n.children.flatMap(nodes)] : [];
    const text = n => n == null || typeof n === 'boolean' ? '' : typeof n !== 'object' ? String(n) : n.children.map(text).join(' ');
    const season = book.cards[0], same = { ...season.holders[0], rosterId: undefined };
    const archive = { ...book.cards[1], value: 0, holders: [same] };
    const margin = { ...book.cards[2], value: 0, holders: [same] };
    const render = (cards, search = '') => ctx.WrWireRecordBook({ league, book: { ...book, cards }, search });
    const rows = tree => nodes(tree).filter(n => n.type === 'article');
    const tree = render([season, archive, margin]);
    assert.equal(rows(tree).length, 2);
    assert.equal(nodes(rows(tree)[0]).filter(n => n.type === 'a').length, 1);
    assert.match(text(tree), /Season scoring high.*Archive scoring high.*Largest archived win/);
    assert.match(text(tree), /Partial archive/);
    assert.equal(rows(render([season, { ...archive, holders: [same, ...book.cards[1].holders] }])).length, 2);
    assert.match(text(render([season, archive], 'Archive')), /Archive scoring high/);
    assert.doesNotMatch(text(tree), /MARKS TO BEAT|Standing records from/);
}
