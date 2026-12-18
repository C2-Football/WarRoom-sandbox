'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), babel = require('@babel/standalone');
const source = babel.transform(fs.readFileSync('js/components/league-wire.js', 'utf8'), { presets: ['react'] }).code;
const nodes = node => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(nodes)] : [];
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : (node.children || []).map(text).join(' ').replace(/\s+/g, ' ');
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const rows = (a, b) => [{ roster_id: 1, matchup_id: 1, points: a }, { roster_id: 2, matchup_id: 1, points: b }];
const weeks = [1, 2, 3].map(week => ({ week, rows: rows(week * 10 + 90, 80) }));
function harness(phone = false, rules = false) {
    let cursor = 0, owner = 'account:a', tree;
    const slots = [], effects = [], timers = new Map(), intervals = new Map(), listeners = new Set(), history = [], calendar = [], scoreCalls = [];
    const React = {
        createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
        useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
        useRef: initial => { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
        useMemo: fn => fn(), useCallback: fn => fn,
        useEffect: (fn, deps) => { const i = cursor++, old = slots[i]; if (!old || deps.some((v, n) => v !== old.deps[n])) { slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn(); }); } },
    };
    const document = { hidden: false, addEventListener: (name, fn) => listeners.add(fn), removeEventListener: (name, fn) => listeners.delete(fn) };
    const window = { document, AbortController, S: { nflState: { season: '2026', season_type: 'regular', week: 3 } }, WR: { useViewport: () => ({ isPhone: phone }) }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
        App: { AccountStorage: { owner: () => owner }, LeagueLiveScores: {
            useScores: args => { scoreCalls.push(args); const week = args.week || 3; return { week, rows: week === 3 ? rows(120, 80) : rows(0, 0), error: null, refresh() {} }; },
            rosterPoints: r => r.custom_points ?? r.points, supported: () => true,
        }, LeagueLiveTable: { loadHistory: args => new Promise((resolve, reject) => history.push({ ...args, resolve, reject })) } },
        WrWireCalendar: {
            load: args => new Promise((resolve, reject) => calendar.push({ ...args, resolve, reject })),
            period: (league, value) => ({ start: 1, end: value.completedWeek, week: value.completedWeek + 1, live: true, provisional: value.provisional }),
        },
    };
    const ctx = { window, React, console, setTimeout: fn => { const id = {}; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id), setInterval: fn => { const id = {}; intervals.set(id, fn); return id; }, clearInterval: id => intervals.delete(id) };
    vm.createContext(ctx);
    const scoreStub = window.App.LeagueLiveScores;
    vm.runInContext(fs.readFileSync('js/shared/league-live-scores.js', 'utf8'), ctx);
    Object.assign(window.App.LeagueLiveScores, scoreStub);
    for (const name of ['league-wire-reading', 'league-wire-journal']) vm.runInContext(fs.readFileSync(`js/shared/${name}.js`, 'utf8'), ctx);
    window.WrWireStories.loadArchive = async () => ({ seasons: [], complete: true });
    vm.runInContext(source, ctx);
    const props = { currentLeague: { league_id: 'one', name: 'League One', season: '2026', settings: { playoff_week_start: 15 }, rosters: [{ roster_id: 1, owner_id: 'a' }, { roster_id: 2, owner_id: 'b' }], users: [{ user_id: 'a', display_name: 'Alpha' }, { user_id: 'b', display_name: 'Beta' }] }, transactions: [] };
    props.standings = [{ rosterId: 1, teamName: '  Alpha ' }, { rosterId: 2, teamName: ' ', displayName: ' Beta ' }];
    if (rules) {
        const { load } = window.WrWireCalendar;
        for (const name of ['league-wire-calendar', 'league-wire-bylaws', 'league-wire-playoffs']) vm.runInContext(fs.readFileSync(`js/shared/${name}.js`, 'utf8'), ctx);
        vm.runInContext(babel.transform(fs.readFileSync('js/components/league-wire-bylaws.js', 'utf8'), { presets: ['react'] }).code, ctx);
        window.WrWireCalendar.load = load;
        window.App.Commish = { Bylaws: { loadDocuments: async () => [] } };
        window.WrWireStudio = function Studio() {};
        window.WrWireHuntDesk = function Hunt() {};
        props.currentLeague.settings = { playoff_week_start: 4, playoff_teams: 1, playoff_seed_type: 0, last_scored_leg: 2 };
    }
    return { history, calendar, scoreCalls, window, render() { cursor = 0; tree = window.WrLeagueWire(props); return tree; }, effects() { while (effects.length) effects.shift()(); },
        renderEditor(state) { cursor = 0; return window.WrWireBylawsEditor({ league: props.currentLeague, state }); },
        open() { nodes(tree).find(n => ['wr-wire-brand', 'wr-wire-mobile-launch'].includes(n.props.className)).props.onClick(); },
        tick() { [...intervals.values()].forEach(fn => fn()); }, visible() { [...listeners].forEach(fn => fn()); }, owner(value) { owner = value; }, unmount() { slots.forEach(slot => slot?.cleanup?.()); } };
}
(async () => {
    const app = harness();
    const build = app.window.WrWireStories.build;
    app.window.WrWireStories.build = opts => {
        assert.equal(opts.nameFor(1), 'Alpha', 'trim the team name before interpolating punctuation');
        assert.equal(opts.nameFor(2), 'Beta', 'blank team names fall back to the trimmed display name');
        return build(opts);
    };
    app.render(); app.effects(); await settle();
    assert.equal(app.calendar.length, 1); assert.equal(app.history[0].week, 3, 'initial fallback only reads completed calendar weeks');
    app.history[0].resolve({ priorWeeks: weeks.slice(0, 2), updatedAt: 1000 }); await settle();
    app.render(); app.open(); app.render(); app.effects(); await settle();
    // Opening cancels the earlier calendar request and checks the edition afresh.
    const completion = { nfl: app.window.S.nflState, completedWeek: 3, provisional: true, checkedAt: 2000 };
    app.calendar.at(-1).resolve(completion); await settle();
    let tree = app.render(); app.effects(); await settle();
    assert.equal(app.history.at(-1).week, 4, 'NFL finals permit this week in the history request before calendar rollover');
    assert.match(text(tree), /Results through Week 2/, 'last readable edition stays visible while its replacement loads');
    assert(app.scoreCalls.some(call => call.week === 4 && call.enabled), 'upcoming previews request a separate Week 4 board');
    app.history.at(-1).resolve({ priorWeeks: weeks, updatedAt: 3000 }); await settle(); tree = app.render();
    assert.match(text(tree), /Results through Week 3/); assert.match(text(tree), /Week 4 matchups/);
    assert.match(text(tree), /Week\s+3\s+scores may change with stat corrections/);
    const scoreStrip = nodes(tree).find(n => n.props.className === 'wr-journal-scorestrip');
    assert(scoreStrip && /120\.00/.test(text(scoreStrip)), 'actual score rail keeps Week 3 totals rather than upcoming zeros');
    nodes(tree).find(n => n.type === 'button' && text(n) === 'This week').props.onClick(); tree = app.render();
    assert.match(text(tree), /WK 4.*MATCHUP PREVIEW|WK 4.*MATCHUP TO WATCH/);
    nodes(tree).find(n => n.type === 'button' && text(n) === 'Stories').props.onClick(); tree = app.render();
    app.window.document.hidden = true; const hiddenHistory = app.history.length, hiddenCalendar = app.calendar.length; app.tick();
    assert.equal(app.history.length, hiddenHistory); assert.equal(app.calendar.length, hiddenCalendar, 'background views do not poll');
    app.window.document.hidden = false; app.visible(); await settle();
    assert.equal(app.history.length, hiddenHistory + 1); assert.equal(app.calendar.length, hiddenCalendar + 1);
    assert.equal(app.history.at(-1).force, true, 'visibility refresh bypasses the completed-score cache for corrections');
    const corrected = [...weeks.slice(0, 2), { week: 3, rows: rows(75, 80) }];
    app.history.at(-1).resolve({ priorWeeks: corrected, updatedAt: 4000 }); await settle(); tree = app.render();
    assert.match(text(tree), /Beta ended a 3-game winning streak for Alpha|Beta avenged the Week 2 loss to Alpha, 80\.00–75\.00/, 'fresh corrected totals rewrite the edition');
    const oldCalendar = app.calendar.at(-1); app.owner('account:b'); tree = app.render();
    assert.doesNotMatch(text(tree), /Beta ended a 3-game winning streak/, 'an account switch immediately hides old reporting');
    app.effects(); assert(oldCalendar.signal.aborted, 'scope changes cancel calendar work');
    oldCalendar.resolve({ ...completion, completedWeek: 9 }); await settle(); tree = app.render(); assert.doesNotMatch(text(tree), /Results through Week 9/, 'late calendar response cannot leak across accounts');
    app.unmount(); assert(app.history.at(-1).signal.aborted); assert(app.calendar.at(-1).signal.aborted);
    const phone = harness(true); phone.render(); phone.effects(); await settle(); assert.equal(phone.calendar.length, 0); assert.equal(phone.history.length, 0, 'collapsed phone launcher avoids background edition work');
    let finishArchive;
    phone.window.WrWireStories.loadArchive = () => new Promise(resolve => { finishArchive = resolve; });
    phone.open(); phone.render(); phone.effects(); assert.equal(phone.calendar.length, 1); assert.equal(phone.history.length, 1);
    nodes(phone.render()).find(n => n.type === 'button' && text(n) === 'Trends').props.onClick();
    function checkArchiveStatus(expected) {
        const view = nodes(phone.render());
        const tools = view.find(n => n.props.className === 'wr-journal-tools');
        const notes = view.filter(n => n.props.className === 'wr-wire-coverage-note');
        assert.equal(notes.length, 1);
        assert.match(text(notes[0]), expected);
        assert(nodes(tools).includes(notes[0]), 'archive status belongs inside Editions & teams so it cannot move the Trends retry button');
    }
    checkArchiveStatus(/Loading history/);
    finishArchive({ seasons: [], complete: false }); await settle();
    checkArchiveStatus(/Retry history/);
    phone.unmount();
    const live = harness(false, true);
    live.render(); live.effects(); await settle();
    live.render(); live.open(); live.render(); live.effects();
    const verified = { nfl: live.window.S.nflState, completedWeek: 2, fixturesVerified: true, firstKickoff: 5000, checkedAt: 2000 };
    live.calendar.at(-1).resolve(verified);
    live.history.at(-1).resolve({ priorWeeks: weeks.slice(0, 2), updatedAt: 2000 }); await settle();
    const overview = nodes(live.render());
    assert(!overview.some(n=>n.type===live.window.WrWireHuntDesk),'front page is driven by the common editorial ranking');
    overview.find(n=>n.type==='button' && text(n).trim()==='Playoffs').props.onClick();
    const race = () => nodes(live.render()).find(n => n.type === live.window.WrWireHuntDesk).props.race;
    const withheld = () => {
        const current = race();
        assert(current.forecastHold); assert(!current.calendar); assert(!current.seedReport); assert(!current.seedingRule);
        assert.equal(current.rows.length, 2); assert(current.rows.every(r => r.status === 'Record range'));
    };
    withheld(); // The new document read has not started yet.
    live.effects(); await settle();
    assert.equal(race().calendar.firstKickoff, 5000); assert(race().supported);
    assert(race().rows.some(r => r.status === 'Clinched'));
    live.window.App.Commish.Bylaws.loadDocuments = async () => { throw Error('Document outage'); };
    live.tick();
    live.calendar.at(-1).resolve({ ...verified, checkedAt: 3000 });
    live.history.at(-1).resolve({ priorWeeks: weeks.slice(0, 2), updatedAt: 3000 }); await settle();
    withheld(); live.effects(); await settle(); withheld();
    live.window.App.Commish.Bylaws.loadDocuments = async () => [];
    live.tick();
    live.calendar.at(-1).resolve({ ...verified, checkedAt: 3500 });
    live.history.at(-1).resolve({ priorWeeks: weeks.slice(0, 2), updatedAt: 3500 }); await settle();
    withheld(); live.effects(); await settle(); assert(race().supported);
    live.tick(); live.calendar.at(-1).reject(Error('Calendar outage')); live.history.at(-1).reject(Error('Score outage'));
    await settle(); withheld(); live.effects(); await settle(); withheld();
    live.unmount();
    console.log('PASS single Wire rollover: early results, independent previews, retained editions, corrections, visibility polling, account isolation and cancellation');

    const editor = harness(false, true);
    let rejectUpload = false;
    const submissions = [];
    editor.window.WrWireBylaws.save = async (league, title, body, category, submission) => {
        submissions.push({ title, body, category, submission });
        if (rejectUpload) throw Error('The rules could not be saved. Your draft is ready to retry.');
    };
    const render = () => editor.renderEditor({ status: 'error', docs: [], error: 'League documents could not load.' });
    const control = type => nodes(render()).find(n => n.type === type);
    const edit = (type, value) => control(type).props.onChange({ target: { value } });
    const save = async () => { control('form').props.onSubmit({ preventDefault() {} }); await settle(); };
    edit('textarea', 'The first document.'); await save();
    assert.match(text(render()), /Source imported/);
    edit('select', 'general');
    assert.doesNotMatch(text(render()), /Source imported/);
    assert.match(text(render()), /latest edition/);
    edit('textarea', 'First note.'); await save();
    assert.match(text(render()), /Source imported/);
    edit('input', 'Next note');
    assert.doesNotMatch(text(render()), /Source imported/);
    edit('textarea', 'Second note.'); await save();
    assert.match(text(render()), /Source imported/);
    edit('textarea', 'A final ruling.');
    assert.doesNotMatch(text(render()), /Source imported/);
    edit('select', 'playoff_ruling');
    rejectUpload = true; await save();
    assert.match(text(render()), /draft is ready to retry/);
    edit('input', 'Provisional');
    assert.doesNotMatch(text(render()), /draft is ready to retry/);
    assert.equal(control('textarea').props.value, 'A final ruling.');
    assert.match(text(render()), /takes precedence/);
    assert.match(text(render()), /League documents could not load/);
    edit('input', ''); rejectUpload = false; await save();
    assert.equal(submissions.at(-1).submission, submissions.at(-2).submission, 'returning to a failed draft preserves its retry identity');
    assert.equal(submissions.at(-1).category, 'playoff_ruling');
    assert.match(text(render()), /Source imported/);
    editor.unmount();
    console.log('PASS Wire editing clears superseded import notices while keeping warnings and failed draft retry identity');
})().catch(error => { console.error(error); process.exitCode = 1; });
