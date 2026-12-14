'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), vm = require('node:vm');

function setup() {
    let owner = 'account:a', fail = false;
    const rows = [], events = [], revisions = new Map();
    const app = { LeagueLiveScores: { rosterPoints: row => row.custom_points ?? row.points, supported: () => true }, AccountStorage: {
        owner: () => owner, get: k => revisions.get(owner + k), set: (k, v) => revisions.set(owner + k, v),
    } };
    const ctx = { App: app, crypto: { randomUUID }, CustomEvent, AbortController, setTimeout, clearTimeout,
        WrWireNfl: { loadWeek: async () => ({ fixturesVerified: true, firstKickoff: 2000, completionVerified: false }) },
        dispatchEvent: e => events.push(e), OD: {
        getClient: () => ({ from: () => {
            const query = { select() { return this; }, eq(_, id) { this.id = id; return this; }, order() { return this; }, abortSignal() { return this; },
                range(start, end) { this.data = rows.filter(r => r.owner === owner && r.league_id === this.id).slice(start, end + 1); return this; } };
            return query;
        } }),
        uploadLeagueDoc: async (id, key, text, category) => {
            rows.push({ owner, league_id: id, doc_name: key, chunk_idx: 0, chunk_text: text, category });
            return !fail; // Optionally lose the response after the document was committed.
        },
        deleteLeagueDoc: async (id, key) => { const i = rows.findIndex(r => r.owner === owner && r.league_id === id && r.doc_name === key); if (i >= 0) rows.splice(i, 1); return true; },
    } };
    ctx.window = ctx; vm.createContext(ctx);
    for (const file of ['league-live-scores', 'commish-bylaws', 'league-wire-bylaws', 'league-wire-features', 'league-wire-seventh-seed', 'wire-field-seeding', 'league-wire-journal', 'league-wire-playoffs', 'league-wire-calendar', 'league-wire-reading', 'league-wire-portfolio'])
        vm.runInContext(fs.readFileSync('js/shared/' + file + '.js', 'utf8'), ctx);
    return { ...ctx, rows, events, owner(id) { owner = id; }, fail(value) { fail = value; } };
}

function cutoff(app, { points = [100, 110], possible = [140, 130], meetings = [1, -1], stale = false, three = false, adjust = 0, divisions = 4 } = {}) {
    const end = 3;
    const wins = [3, 3, 3, 3, 2, 2, 1, 1, three ? 1 : 0, 0];
    const table = wins.map((n, i) => ({ rid: i + 1, wins: n, losses: end - n, ties: 0, pf: points[i - 6] ?? 120 }));
    const league = { league_id: '1312100327931019264', season: '2026', settings: { divisions, playoff_teams: 7, start_week: 1, playoff_week_start: 15, last_scored_leg: stale ? 4 : end },
        rosters: table.map((r, i) => ({ roster_id: r.rid, settings: { division: i % 4 + 1, wins: r.wins, losses: r.losses, ties: 0,
            fpts: r.pf + (i === 6 ? adjust : 0), fpts_decimal: 0, ppts: possible[i - 6], ppts_decimal: 0 } })) };
    const weeks = [0, 1, 2].map(i => {
        const play = meetings[i] !== undefined;
        const pairs = play ? [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]] : [[1, 7], [2, 8], [3, 9], [4, 10], [5, 6]];
        return { week: i + 1, rows: pairs.flatMap(([a, b], m) => [
            { roster_id: a, matchup_id: m + 1, points: a === 7 && play ? 100 + meetings[i] : 100 },
            { roster_id: b, matchup_id: m + 1, points: 100 },
        ]) };
    });
    const input = { league, table, weeks, start: 1, end, completedThrough: end, nameFor: id => 'Team ' + id };
    return { ...input, report: app.WrWireSeventhSeed.build(input) };
}

test('seventh place excludes division winners and uses the first separating criterion', () => {
    const app = setup();
    const check = (options, id, criterion) => {
        const { report } = cutoff(app, options);
        assert.equal(report.winnerId, id);
        assert.equal(report.criterion, criterion);
    };
    assert.deepEqual([...app.WrWireSeventhSeed.tiebreakers], ['Head to head matchup', 'Total points scored', 'Efficiency', 'Total points possible']);
    check({ meetings: [1] }, '7', 'head to head matchup');
    check({}, '8', 'total points scored');
    check({ meetings: [] }, '8', 'total points scored');
    check({ points: [100, 100] }, '8', 'efficiency');
    check({ points: [0, 0], possible: [150, 130] }, '7', 'total points possible');
    check({ adjust: 15 }, '7', 'total points scored');
    const lower = cutoff(app);
    lower.table[4].wins--; lower.table[4].losses++; // Three teams now share the record of wildcards two and three.
    assert.equal(app.WrWireSeventhSeed.build(lower).winnerId, '8', 'when an earlier wildcard is also tied, place the third wildcard within the group');
});

test('uneven head-to-head advances to points while exact ties and absent evidence stay open', () => {
    const app = setup();
    const uneven = cutoff(app, { three: true, meetings: [1] }).report;
    assert.equal(uneven.winnerId, '9');
    assert.equal(uneven.criterion, 'total points scored');
    assert.match(uneven.text, /Team 9 leads the seventh-seed race by 10.00 points/);
    assert.match(uneven.body, /120.00 points, Team 9 is 10.00 ahead of Team 8 \(110.00\)/);
    assert.match(uneven.body, /Team 7 trails by 20.00/);
    assert.match(uneven.body, /head-to-head schedules are uneven/);
    assert.match(uneven.related[1].text, /no meeting/);
    assert.match(cutoff(app, { stale: true, points: [100, 100] }).report.body, /possible points.*missing/);
    assert.match(cutoff(app, { points: [100, 100], possible: [120, 120] }).report.body, /All applicable/);
    const args = cutoff(app);
    assert.match(app.WrWireSeventhSeed.build({ ...args, weeks: args.weeks.slice(1) }).body, /missing/);
    assert.match(app.WrWireSeventhSeed.build({ ...args, completedThrough: 2 }).body, /Complete regular-season/);
    assert.match(cutoff(app, { divisions: 3 }).report.body, /connected format differs/);
    for (const league of [{ ...args.league, league_id: 'other', name: 'Psycho League' }, { ...args.league, season: '2024' }])
        assert.equal(app.WrWireSeventhSeed.build({ ...args, league }), null);
    const renewal = { ...args.league, league_id: 'renewal', season: '2027', previous_league_id: args.league.league_id };
    const successor = { ...renewal, league_id: 'successor', season: '2028', previous_league_id: 'renewal' };
    assert.equal(app.WrWireSeventhSeed.build({ ...args, league: renewal }).winnerId, args.report.winnerId);
    assert.equal(app.WrWireSeventhSeed.applies(successor, [{ league: renewal }]), true);
    assert.equal(app.WrWireSeventhSeed.applies({ ...successor, previous_league_id: 'another league' }, [{ league: renewal }]), false);
});

test('the final week spells out exact seventh-seed paths only with the first six clear', () => {
    const app = setup(), args = cutoff(app, { three: true, meetings: [1] });
    args.league.settings.playoff_week_start = 5;
    for (const team of args.table.slice(0, 6)) { team.wins = 3; team.losses = 0; }
    const report = app.WrWireSeventhSeed.build(args);
    assert.match(report.finalWeek.paths.join(' '), /one contender wins.*takes seventh at 2–2/);
    assert.match(report.finalWeek.paths.join(' '), /all three win.*final points totals/);
    assert.match(report.finalWeek.paths.join(' '), /all three lose, Team 10 \(0–3\) can reach 1–3/);
    assert.equal(report.finalWeek.twoWinners.length, 3);
    assert.match(report.finalWeek.twoWinners.find(p => p.names === 'Team 7 and Team 8').outcome, /Team 7 takes seventh on head-to-head \(Week 1\)/);
    assert.match(report.finalWeek.twoWinners.find(p => p.names === 'Team 8 and Team 9').outcome, /no head-to-head meeting. Total points scored comes next/);
    args.table[5].wins--; args.table[5].losses++;
    assert.equal(app.WrWireSeventhSeed.build(args).finalWeek, null, 'a team above the group could still fall into the tie');
});

test('an old playoff rule or missing format cannot authorize a new season’s forecast coverage', () => {
    const app = setup(), args = cutoff(app);
    const league = { ...args.league, league_id: 'renewal', season: '2027', previous_league_id: args.league.league_id };
    const next = app.WrWireStories.build({ ...args, league });
    assert(next.forecastHold); assert(!next.seedReport && !next.seedingRule);
    assert(!next.stories.some(s => s.category === 'Playoff race'));
    const ordinary = { ...league, previous_league_id: null, settings: { playoff_week_start: 5, playoff_teams: 2 } };
    const missing = app.WrWireStories.build({ ...args, league: ordinary });
    assert(missing.forecastHold); assert(!missing.stories.some(s => s.category === 'Playoff race'));
});

test('commissioner documents and Wire imports share storage, with scoped retry and removal', async () => {
    const app = setup(), api = app.WrWireBylaws, league = { league_id: 'one' }, other = { league_id: 'two' };
    app.rows.push(...['# Playoffs\nThe final ', 'seed is awarded by points.'].map((text, index) =>
        ({ owner: 'account:a', league_id: 'one', doc_name: 'Constitution', chunk_idx: index, chunk_text: text, category: 'bylaws' })));
    const attempt = {};
    app.fail(true);
    await assert.rejects(api.save(league, 'Commissioner note', 'Wear red on Friday.', 'general', attempt), /retry/);
    app.fail(false);
    await api.save(league, 'Commissioner note', 'Wear red on Friday.', 'general', attempt);
    assert.equal(app.rows.length, 3, 'retry recovers the acknowledged server commit without a duplicate');
    const docs = await api.load(league);
    assert.equal(docs.length, 2);
    assert.equal(docs[0].clauses[0].body, 'The final seed is awarded by points.');
    assert.equal(docs[1].name, 'Commissioner note');
    assert.equal(docs[1].category, 'general');
    assert.equal((await api.load(other)).length, 0);
    app.owner('account:b');
    assert.equal((await api.load(league)).length, 0);
    app.owner('account:a');
    await api.remove(league, docs[1].key);
    assert.equal((await api.load(league)).length, 1);
    assert.equal(app.events.length, 2);
    assert.equal(api.validText('  '), false); assert.equal(api.validText('zip\0data'), false);
});

test('verified absence, cancellation, stale rules, failed reads and identity changes are distinct', async () => {
    const app = setup(), api = app.WrWireBylaws, { league } = cutoff(app);
    const state = await api.loadState(league);
    assert.equal(state.status, 'ready'); assert.equal(api.forecastHold(league, state), '');
    assert.equal(state.docs.length, 0); assert(!state.revision.includes('account:a'));
    assert(api.forecastHold(league, undefined)); assert(api.forecastHold(league, { status: 'loading' }));
    assert(api.forecastHold({ ...league, season: '2025' }, state));
    assert(api.forecastHold({ ...league, league_id: 'another' }, state));
    const pending = api.loadState(league); app.owner('account:b');
    assert.equal((await pending).status, 'error'); assert(api.forecastHold(league, state));
    app.owner(null); assert.equal((await api.loadState(league)).status, 'error');
    app.owner('account:a');
    const controller = new AbortController(); controller.abort();
    assert.equal((await api.loadState(league, controller.signal)).status, 'error');
    app.App.AccountStorage.set('wire_bylaws_revision:' + league.league_id, 'other-tab');
    assert(api.forecastHold(league, state));
    await api.save(league, 'Roster note', 'Friday is red shirt day.', 'general');
    assert.equal(api.forecastHold(league, await api.loadState(league)), '');
    await api.save(league, 'Revised terms', 'The final playoff berth goes to the points leader.', 'bylaws');
    assert(api.forecastHold(league, await api.loadState(league)));
    app.App.Commish.Bylaws.loadDocuments = async () => [{ name: 'Missing text' }];
    assert.equal((await api.loadState(league)).status, 'error');
    app.App.Commish.Bylaws.loadDocuments = async () => { throw Error('Unavailable'); };
    const failed = await api.loadState(league);
    assert.equal(failed.status, 'error'); assert(api.forecastHold(league, failed)); assert.equal(failed.docs.length, 0);
});

test('the actual edition cites relevant clauses, publishes plain text and scopes seed reporting', () => {
    const app = setup(), { league, weeks, start, end, nameFor } = cutoff(app);
    const generic = { ...league, league_id: 'test', settings: { ...league.settings, divisions: 0, playoff_seed_type: 0, playoff_week_start: 6 } };
    const toDoc = (name, text, category) => ({ key: name, name, text, imported: true, category, clauses: app.App.Commish.Bylaws.parseClauses(text) });
    const rule = toDoc('Office bylaws', '# Playoffs\nThe final seed goes to the points leader.\n# Scoring\nA matchup uses adjusted scoring.', 'bylaws');
    const note = toDoc('Friday colors', 'Wear red on Friday.', 'general');
    const build = (l, documents) => app.WrWireStories.build({ league: l, weeks, start, end, nameFor, documents });
    const withRules = build(generic, [rule, note]);
    assert.match(withRules.seedingRule.text, /points leader/);
    assert(withRules.stories.some(s => s.text === 'Friday colors' && s.body === note.text));
    assert(withRules.stories.some(s => s.kind === 'recap' && s.related.some(r => /Office bylaws.*Scoring/.test(r.label) && /adjusted scoring/.test(r.text))));
    assert.equal(app.WrWirePlayoffs.race({ league: generic, edition: withRules }).supported, false);
    assert.equal(app.WrWirePlayoffs.race({ league: generic, edition: build(generic, []) }).supported, true);
    assert.match(build(generic, [toDoc('Format', 'The six teams with the most points make the playoffs.', 'bylaws')]).seedingRule.text, /most points/);
    assert.equal(build(generic, [toDoc('Bonus', 'To qualify for the bonus, score 200 points in a matchup.', 'bylaws')]).seedingRule, null);
    const psycho = build(league, []);
    assert(psycho.stories.some(s => s.bylawReport && s.text === psycho.seedReport.text));
    const referenced = build(league, [rule]).stories.find(s => s.bylawReport);
    assert(referenced.related.some(r => /Saved clause.*Office bylaws/.test(r.label) && /points leader/.test(r.text)));
    const ruling = toDoc('Week three ruling', 'The commissioner advances Team 7 after reviewing the tied field.', 'playoff_ruling');
    const ruled = build(league, [ruling, note]);
    assert.equal(ruled.seedReport.body, ruling.text);
    assert.equal(ruled.seedReport.finalWeek, undefined);
    assert.equal(ruled.seedingRule.label, ruling.name);
    assert(ruled.seedReport.related.some(r => r.label.startsWith('Wildcard candidates')));
    const pastWeek = app.WrWireStories.build({ league, weeks, start, end: 2, nameFor, documents: [rule, ruling, note], latest: false });
    assert.equal(pastWeek.seedingRule.text, app.WrWireSeventhSeed.rule);
    assert(!pastWeek.stories.some(s => s.text === note.name || s.text === ruling.name));
    const plain = build(generic, []);
    assert.equal(plain.seedReport, null);
    assert(!plain.stories.some(s => s.bylawReport));
});

test('CTB news, standings and saved rulings use the same six-team overall rule', () => {
    const app = setup(), args = cutoff(app);
    const league = {...args.league, league_id:'1356311207652360192', settings:{...args.league.settings, playoff_teams:6, league_average_match:1}};
    const oldText = 'The league playoffs will feature four teams.';
    const oldHandbook = {key:'bylaws', name:'League handbook', imported:true, category:'bylaws', text:oldText, clauses:app.App.Commish.Bylaws.parseClauses(oldText)};
    const edition = app.WrWireStories.build({...args, league, documents:[oldHandbook]});
    assert.equal(edition.seedingRule, app.WrWireFieldSeeding.ctbRule);
    assert(edition.stories.some(s => s.bylawReport && s.body.includes('top six teams by overall record')));
    assert.equal(app.WrWirePlayoffs.race({league,edition}).supported, true);
    const ruling = {key:'updated', name:'Commissioner amendment', imported:true, category:'playoff_ruling', text:'The commissioner will assign the sixth seed.', clauses:[]};
    const updated = app.WrWireStories.build({...args, league, documents:[ruling]});
    assert.equal(updated.seedingRule.text, ruling.text);
    assert.equal(app.WrWirePlayoffs.race({league,edition:updated}).supported, false);
});

test('the portfolio refreshes saved sources per account and per league even with a warm news cache', async () => {
    const app = setup(), { league, weeks } = cutoff(app);
    const leagues = [league, { ...league, league_id: 'other', name: 'Other' }];
    app.App.LeagueLiveTable = { loadHistory: async () => ({ priorWeeks: weeks }) };
    app.WrWireStories.loadArchive = async () => ({ seasons: [], complete: true });
    const fetcher = async url => ({ ok: true, json: async () => url.endsWith('/state/nfl') ? { season: '2026', season_type: 'regular', week: 4 } : weeks[0].rows });
    const read = async () => {
        const entries = new Map();
        await app.WrWirePortfolio.load({ leagues, fetcher, now: () => 1000, onUpdate: v => entries.set(v.league.league_id, v) });
        return entries;
    };
    await read();
    app.App.AccountStorage.set = () => { throw Error('Storage quota exceeded'); };
    await app.WrWireBylaws.save(league, 'Test notebook', 'A note unique to this league.', 'general');
    const current = await read();
    assert(current.get(league.league_id).stories.some(s => s.text === 'Test notebook'));
    assert(!current.get('other').stories.some(s => s.text === 'Test notebook'));
    const doc = current.get(league.league_id).documentState.docs[0];
    app.owner('account:b');
    assert(!(await read()).get(league.league_id).stories.some(s => s.text === 'Test notebook'));
    app.owner('account:a');
    await app.WrWireBylaws.remove(league, doc.key);
    assert(!(await read()).get(league.league_id).stories.some(s => s.text === 'Test notebook'));
});

test('portfolio retains recaps and standings while withholding stale, pending, failed and overridden forecasts', async () => {
    const app = setup(), { league, weeks } = cutoff(app), api = app.WrWirePortfolio;
    app.App.LeagueLiveTable = { loadHistory: async () => ({ priorWeeks: weeks }) };
    app.WrWireStories.loadArchive = async () => ({ seasons: [], complete: true });
    const fetcher = async url => ({ ok: true, json: async () => url.endsWith('/state/nfl') ? { season: '2026', season_type: 'regular', week: 4 } : weeks[0].rows });
    const read = async (force = false, onUpdate = () => {}) => {
        let last;
        await api.load({ leagues: [league], fetcher, force, now: () => 1000, onUpdate: entry => { last = entry; onUpdate(entry); } });
        return last;
    };
    const held = entry => {
        assert(entry.stories.some(s => s.kind === 'recap'));
        assert(!entry.stories.some(s => s.category === 'Playoff race'));
        assert(entry.race?.forecastHold); assert(!entry.seedReport); assert(!entry.race.seedingRule); assert(!entry.race.calendar);
        assert.equal(entry.race.rows.length, 10); assert(entry.race.rows.every(r => r.status === 'Record range'));
    };
    const verified = await read();
    assert.equal(verified.race.forecastHold, ''); assert.equal(verified.race.calendar.firstKickoff, 2000);
    assert(verified.seedReport); assert.equal(verified.race.ruleRevision, verified.documentState.revision);
    held(api.retained(verified, true));
    const library = app.App.Commish.Bylaws, original = library.loadDocuments;
    library.loadDocuments = async () => { throw Error('Synthetic outage'); };
    const failed = await read();
    assert.equal(failed.status, 'partial'); assert.equal(failed.documentState.status, 'error'); held(failed);
    const stale = app.WrWireReading.retain(verified, { league, week: 5, documentRevision: verified.documentRevision,
        status: 'error', currentError: 'Calendar outage', stories: [] });
    held(api.retained(stale));
    let resume, pending;
    library.loadDocuments = () => new Promise(resolve => { resume = resolve; });
    const waiting = read(true, entry => { if (entry.currentReady && entry.documentState.status === 'loading') pending = entry; });
    await new Promise(resolve => setImmediate(resolve));
    held(pending); resume([]);
    assert((await waiting).seedReport);
    library.loadDocuments = original;
    await app.WrWireBylaws.save(league, 'Commissioner ruling', 'The last berth remains under review.', 'playoff_ruling');
    held(api.retained(verified)); held(await read());
    const [ruling] = await app.WrWireBylaws.load(league);
    await app.WrWireBylaws.remove(league, ruling.key);
    assert((await read()).seedReport);
    app.WrWireNfl.loadWeek = async () => ({ fixturesVerified: true, completionVerified: true });
    app.App.LeagueLiveTable.loadHistory = async () => ({ priorWeeks: [...weeks, { week: 4, rows: weeks[0].rows }] });
    const provisional = await read(true);
    assert(provisional.provisional); held(provisional);
});

test('rule view shows one comparison and retains unverified or imported decisions', () => {
    const app = setup(), { league } = cutoff(app);
    const React = {
        createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
        useState: initial => [initial, () => {}], useRef: current => ({ current }), useEffect() {},
    };
    const ctx = { React, window: app };
    vm.createContext(ctx);
    vm.runInContext(require('@babel/standalone').transform(fs.readFileSync('js/components/league-wire-bylaws.js', 'utf8'), { presets: ['react'] }).code, ctx);
    const text = n => n == null || typeof n === 'boolean' ? '' : typeof n !== 'object' ? String(n) : n.children.map(text).join(' ');
    const state = { status: 'ready', docs: [], owner: app.App.AccountStorage.owner(), revision: app.WrWireBylaws.revision(league) };
    const render = report => text(app.WrWireBylawsEditor({ league, report, state }));
    const comparison = [{ id: 'one', name: 'Team One', record: '2–1', pf: '111.01' }];
    const report = { text: 'Team One leads', body: 'Repeated 111.01', comparison, winnerId: 'one', criterion: 'total points scored', related: [{label:'Week 3'}, {label:'Rule'}] };
    const shown = render(report);
    assert.equal(shown.split('111.01').length, 2);
    assert.match(shown, /Current order by.*total points scored/);
    assert.match(shown, /64,000 characters/);
    assert.match(render({ ...report, winnerId: null, body: 'Pending ruling' }), /Pending ruling/);
    assert.match(render({ text: 'Imported', body: 'Commissioner decision', related: [] }), /Commissioner decision/);
});
