'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const routes = require('../js/shared/journey.js');
const id = '1312100327931019264';
const season = '2026';
const source = fs.readFileSync(require.resolve('../js/shared/journey.js'), 'utf8');
const roundTrip = (tab, context) => routes.parse(routes.hash(id, tab, season, context), '', 'dashboard');

test('public team link retains opaque IDs and date without serializing private state', () => {
    const input = { rosterId: '07', year: 2025, sourceTab: 'central', search: 'private', note: 'private', scope: 'private', token: 'private' };
    const url = routes.hash(id, 'league-team', season, input);
    assert.equal(url, '#league=' + id + '&tab=league-team&season=2026&roster=07&year=2025');
    assert.deepEqual(roundTrip('league-team', input).context, { rosterId: '07', year: 2025 });
    assert.equal(roundTrip('league-team', { rosterId: 'bad&player=other' }).context, undefined);
});
test('research shares the period and focused player, never queries or notes', () => {
    const input = { scope: 'week', week: 17, player: '1458' };
    assert.deepEqual(roundTrip('stats', { ...input, query: 'private', sort: 'private', owner: 'private' }).context, input);
    assert.equal(roundTrip('stats', { week: 19, scope: 'week' }).context, undefined);
    assert.deepEqual(roundTrip('wire', { topic: 'recaps', week: 'all', year: 2023 }).context, { topic: 'recaps', week: 'all', year: 2023 });
});
test('matchups use the selected league, season and two distinct teams', () => {
    const matchup = { leagueId: id, season, week: 1, rosterIds: ['1','4'] };
    const decode = override => roundTrip('lineup', { view: 'matchup', matchup: { ...matchup, ...override } }).context.matchup;
    assert.deepEqual(decode({}), matchup);
    for (const invalid of [{leagueId:'other'}, {season:'2025'}, {week:0}, {rosterIds:['2','2']}, {rosterIds:[]}]) {
        assert.equal(decode(invalid), undefined);
    }
});
test('Game Day remembers review weeks separately from rival pairs and lineup plans', () => {
    for (const week of [1, 13, 18]) {
        assert.deepEqual(roundTrip('lineup', { view: 'matchup', week, scope: 'private' }).context, {view: 'matchup', week});
        assert.deepEqual(roundTrip('lineup', { week }).context, { week });
    }
    assert.deepEqual(roundTrip('lineup', { view: 'matchup', week: 19 }).context, { view: 'matchup' });
    assert.equal(roundTrip('lineup', { week: 0 }).context, undefined);
    assert.deepEqual(roundTrip('lineup', { view: 'odds' }).context, { view:'odds' });
});
test('legacy destinations and supported subviews round-trip across shell and bookmarks', () => {
    assert.equal(routes.parse('', '?leagueId=' + id + '&tab=brief', 'lenses').tab, 'dashboard');
    assert.equal(routes.parse('#league=' + id + '&tab=watchlist', '?league=other', 'lenses').tab, 'targets');
    assert.equal(routes.parse('#league=' + id, '', 'lenses').useStartView, true);
    for (const [tab, names] of Object.entries({ compare: ['teams','players','group','division','league'], trades: ['desk','builder','log','dna'], fa: ['claims','market','coverage','planner'] })) {
        for (const view of names) assert.deepEqual(roundTrip(tab, { view }).context, { view });
        assert.equal(roundTrip(tab, { view: 'other' }).context, undefined);
    }
});
function fixture() {
    const location = new URL('https://local.invalid/index.html?dev=true');
    const entries = [{ state: { view: 'hub' }, url: location.href }];
    let position = 0;
    function go(step) { position += step; location.href = entries[position].url; }
    const history = {
        get state() { return entries[position].state; },
        back() { go(-1); }, forward() { go(1); },
        pushState(state, unused, url) { entries.splice(++position); this.replaceState(state, unused, url); },
        replaceState(state, unused, url) {
            if (url != null) location.href = new URL(url, location.href).href;
            entries[position] = { state: structuredClone(state), url: location.href };
        },
    };
    const window = { history, location, scrollX: 0, scrollY: 388, document: { addEventListener() {} } };
    vm.runInNewContext(source, { window, URLSearchParams, URL });
    return { nav: window.WR.Journey, history, location, entries, window };
}
test('two taps, a card and a trade retain one filtered entry and one draft on Forward', () => {
    const { nav, history, location, entries } = fixture();
    const open = (tab, context) => nav.push({view:'league', leagueId:id, tab, season, context}, nav.hash(id, tab, season, context));
    open('stats'); open('stats');
    const scope = 'owner|provider|' + id + '|2026';
    nav.save('research', scope, { search: 'private', page: 4 }, { scope:'week', week: 13 });
    nav.detail('176'); nav.detail('176', true);
    assert.equal(entries.length, 3);
    assert.equal(history.state.card, true);
    assert(!location.href.includes('private'));
    open('trades', {view:'builder'});
    nav.save('trade', scope, { player: '176' });
    assert.equal(entries.length, 3);
    history.back();
    assert.equal(history.state.anchor.y, 388);
    assert.deepEqual(nav.read('research',scope), { search: 'private', page:4 });
    assert.equal(nav.read('research','other'), undefined);
    assert.equal(nav.read('trade',scope), undefined);
    assert.match(location.hash,/week=13/);
    assert.doesNotMatch(location.hash,/player/);
    history.forward();
    assert.deepEqual(nav.read('trade',scope), {player:'176'});
});
test('game Back and Forward keep hub position and do not stack duplicates', () => {
    for (const name of ['vault','duat']) {
        const { nav, history, location, entries } = fixture();
        nav.game(name); nav.game(name);
        assert.equal(entries.length, 2);
        nav.leaveGame();
        assert.equal(location.search, '?dev=true');
        assert.equal(history.state.anchor.y, 388);
        history.forward();
        assert.equal(history.state.game, name);
        assert.equal(location.searchParams.get(name), '1');
    }
});

test('Overview opens the current round in Studio and keeps Back, Forward and scoped focus', () => {
    const { window, nav, history, location, entries } = fixture();
    const url = nav.hash(id,'dashboard',season);
    nav.push({view:'league',leagueId:id,season,tab:'dashboard'},url);
    const opener = {
        getAttribute: name => name==='id' ? 'sports-postseason-full' : null,
        focus() { window.document.activeElement=this; },
    };
    window.CSS = {escape: x=>x};
    window.document.querySelectorAll = () => [opener];
    window.WrWireStudio = () => {};
    // Re-read the hook initializer at each step, including a fresh shell mount.
    window.React = {useState: init=>[init(),()=>{}],useEffect:()=>{}};
    const shell = fs.readFileSync('js/league-detail.js','utf8');
    const begin = shell.indexOf('const bracketScope =');
    const end = shell.indexOf('const workspace =',begin);
    assert(begin > 0 && end > begin);
    const render = (override={}) => vm.runInNewContext(shell.slice(begin,end)+
        '({ openOverviewBracket, canOpenBracket, bracketStudio })', {
        window, widgetAccountScope:'owner-a', sleeperUserId:'viewer-a', gameDayScope:id+'|'+season+'|5',
        standardLeague:true, isCurrentYear:true, viewTab:'dashboard', ...override,
    });
    assert.equal(render().canOpenBracket,true);
    assert.equal(render({viewTab:'wire'}).canOpenBracket,false);
    assert.equal(render({isCurrentYear:false}).canOpenBracket,false);
    render().openOverviewBracket({currentTarget:opener},'2');
    assert.equal(entries.length,3);
    assert.equal(location.hash,url);
    assert.equal(render().bracketStudio.roundId,'2');
    assert.doesNotMatch(JSON.stringify(history.state),/owner-a|viewer-a|roundId|opener/);
    for(const changed of [{widgetAccountScope:'owner-b'},{sleeperUserId:'viewer-b'},{gameDayScope:id+'|2025|5'},{gameDayScope:'other|2026|5'}]) {
        assert.equal(render(changed).bracketStudio,null);
    }
    history.back();
    assert.equal(render().bracketStudio,null);
    assert.equal(history.state.anchor.y,388);
    assert.equal(history.state.anchor.target,'[id="sports-postseason-full"]');
    history.forward();
    assert.equal(render().bracketStudio.opener,opener);
    assert.equal(render().bracketStudio.roundId,'2');
});
