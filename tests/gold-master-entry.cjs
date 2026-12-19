'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = path => fs.readFileSync(path, 'utf8');
function fixture(path = 'index.html', values = {}, host = 'https://sandbox.invalid/') {
    const url = new URL(path, host);
    const redirects = [];
    const context = vm.createContext({
        location: { hostname: url.hostname, pathname: url.pathname, search: url.search, hash: url.hash, replace: to => redirects.push(to) },
        URLSearchParams, URL, App: {}, localStorage: { getItem: name => values[name] || null },
    });
    context.window = context;
    vm.runInContext(source('js/shared/entry-intent.js'), context);
    return { context, entry:context.WR.EntryIntent, redirects };
}
const tools = [
    ['free-agency.html', 'waivers', 'fa'], ['trade-calculator.html', 'trade', 'trades'],
    ['draft-warroom.html', 'draft', 'draft'], ['draft-war-room/index.html', 'scouting', 'draft'],
    ['team-comps/index.html', 'comparison', 'compare']
];
for (const [address, tool, owner] of tools) {
    test(address + ' opens the owning view, never substitutes a saved or example league', () => {
        const prefix = address.includes('/') ? '../' : '';
        const old = fixture(address+'?username=legacy&season=2025&leagueId=1234567891011121314');
        const script = source(address).match(/<script>(window.dhqForwarding = .*?)<\/script>/)[1];
        vm.runInContext(script, old.context);
        const expected = 'index.html#league=1234567891011121314&season=2025&tab=' + owner + (owner === 'compare' ? '&view=teams' : '');
        assert.deepEqual(old.redirects, [prefix + expected]);
        const chooser = fixture(address + '?user=another&season=2024&dev');
        vm.runInContext(script, chooser.context);
        assert.match(chooser.redirects[0], new RegExp('index.html[?]entry='+owner+'&season=2024'));
        assert(!chooser.redirects[0].includes('another'));
        const specialist = old.entry.toolUrl(tool, '1234567891011121314', 2025, 2023);
        const pages = fixture(specialist, {od_auth_v1: JSON.stringify({sleeperUsername:'connected',username:'old'})});
        vm.runInContext(script, pages.context);
        const planner = tool === 'waivers';
        assert.deepEqual(pages.redirects, planner ? [expected + '&view=planner'] : []);
        const route = pages.entry.read();
        assert.equal(pages.entry.username(),'connected');
        assert.equal(route.stats,'2023');
        assert.equal(pages.entry.back(tool, route.league, route.season), expected);
        assert.equal(pages.entry.matchLeague([{league_id:'different'}],route.league), undefined);
        assert.equal(pages.entry.matchLeague([{league_id:'different'},{league_id:route.league}],route.league).league_id,route.league);
        const missing = fixture(specialist);
        vm.runInContext(script, missing.context);
        assert.deepEqual(missing.redirects, [prefix + expected + (planner ? '&view=planner' : '')]);
        if (planner) {
            assert(source('js/free-agency.js').includes("setFaSection('planner')"));
            assert(!source('free-agency.html').includes('text/babel'));
        } else assert(source('js/league-detail.js').includes("['"+tool+"',"));
    });
}
test('Return addresses are rebuilt from navigation fields and remain local across account screens', () => {
    const cases = [
        'index.html#league=123&season=2026&tab=league-team&roster=2&year=2023',
        'index.html#league=123&season=2026&tab=wire&week=5&year=2024&topic=stories',
        'index.html#league=123&season=2026&tab=stats&week=12&player=90&scope=week',
        'index.html#league=123&season=2026&tab=lineup&view=matchup&week=9&pair=2%2C4',
        'index.html#league=123&season=2026&tab=compare&view=players',
        'index.html#wire=all&topic=playoffs', 'index.html#commissioner', 'index.html#empire',
        'index.html?entry=fa&season=2026',
        'index.html#league=123&season=2026&tab=fa&view=planner',
    ];
    for (const address of cases) {
        const {entry} = fixture(address);
        const login = fixture(entry.withReturn('login.html?reauth=1')).entry;
        assert.equal(login.destination(),address);
        assert.equal(fixture(login.withReturn('onboarding.html')).entry.destination(),address);
    }
    const local = fixture().entry;
    for (const unsafe of ['https://other.invalid/', '//other.invalid/', 'index.html/other', 'login.html', 'index.html%3Freturn=other', 'index.html\\@other.invalid/']) {
        assert.equal(local.destination(new URLSearchParams({return:unsafe})),'');
    }
    assert.equal(local.destination(new URLSearchParams({return:'index.html?token=private&email=name#league=1&tab=targets&username=old&key=abc'})),'index.html#league=1&tab=targets');
});
test('Only supported connections are selectable and unsupported providers cannot persist', () => {
    for (const [host,sandbox] of [['https://prod.invalid/',false],['https://sandbox.invalid/',true],['https://local.invalid/WarRoom-sandbox/',true],['http://localhost:3000/',true]]) {
        const {entry} = fixture('onboarding.html',{},host);
        assert.equal(entry.connectorAllowed('mfl'),sandbox);
        assert.equal(entry.connectorAllowed('sleeper'),true);
        for (const provider of [null,'','espn','yahoo','unsupported']) assert.equal(entry.connectorAllowed(provider),false);
    }
    const setup = source('onboarding.html');
    assert(!/Step \d of 4|Coming soon/i.test(setup));
    assert.deepEqual([...setup.matchAll(/id="plat-([a-z]+)"/g)].map(match=>match[1]), ['sleeper','mfl']);
    assert(setup.includes('MFL · Beta'));
});
test('Plan navigation distinguishes guest, expired, trial, subscribed and unverified roles from feature flags', () => {
    for (const [tier,who,label,path] of [
        ['standard',null,'Sign in','login.html'], ['standard','expired','Sign in','login.html'],
        ['free','account','Upgrade','upgrade.html'],['trial','account','Upgrade','upgrade.html'],
        ['standard','account','Manage plan','onboarding.html?manage=true'], ['pro','account','View plans','upgrade.html'],
        [null,'account','View plans','upgrade.html']
    ]) {
        const {context,entry} = fixture('index.html', {od_profile_v1:JSON.stringify({tier})});
        context.wrIsPro=()=>true;
        context.App.AccountSession={identity:()=>who, isCurrent:()=>who!=='expired'};
        assert.equal(entry.plan().label,label); assert.equal(entry.plan().path,path);
    }
    assert(!source('js/settings.js').includes('>Change Plan</button>'));
});
test('The comparison tool uses league scoring and the selected stat year separately from weekly projections', () => {
    const {context,entry} = fixture();
    vm.runInContext(source('reconai-shared/sleeper-api.js'),context);
    const file = source('team-comps/script.js');
    vm.runInContext(file.slice(file.indexOf('function observed('),file.indexOf('\n}',file.indexOf('function observed('))+2), context);
    context.state = { scoring: { rec:1, rec_yd:0.1, bonus_rec_te:.5 }, season: '2026', statsSeason:'2025', week:9 };
    const stats = { rec:4, rec_yd:30, gp:2, season:2025 };
    const te={ position:'TE' };
    assert.equal(context.observed(stats,te).points,9);
    assert.equal(context.observed(stats,te).ppg,4.5);
    assert.equal(context.observed(stats,te,'week').points,null);
    assert.equal(context.observed({...stats,season:2026,week:9,gp:1},te,'week').points,9);
    assert.equal(context.observed(null,te).points,null);
    context.state.scoring={idp_sack:3};
    assert.equal(context.observed({gp:1,idp_sack:2},{position:'LB'}).points,6);
    context.state.scoring={pass_yd:.04};
    assert.equal(context.observed({gp:1,pass_yd:100},{position:'QB'}).points,4);
    assert(entry.seasons(2025).includes('2026'));
    assert(file.includes('fantasyProsUrl(p)') && file.includes('function buildPicksByOwner()'));
    assert(source('draft-war-room/index.html').includes('loadPlayersFromCSV({ force: prospectAttempt > 0 })'));
});

test('The trade evaluator can reach the shared scoring runtime and retain its trade window', () => {
    const file = source('trade-calculator.html');
    assert(!/\b(?:let|const|var)\s+window\b/.test(file));
    assert.match(file, /window\.App\.TeamComparison\.standardCount/);
    assert.match(file, /window: tradeWindow/);
});

test('Connecting later drops unsupported choices restored from a previous setup', () => {
    const page=source('onboarding.html');
    const {entry,context}=fixture('onboarding.html','', 'https://prod.invalid/');
    let profile={platforms:['sleeper','mfl','yahoo','espn']};
    Object.assign(context,{getProfile:()=>profile, patchProfile:p=>Object.assign(profile,p),
        platformAccessAllowed:entry.connectorAllowed,App:{AccountSession:{isCurrent:()=>true}}});
    vm.runInContext(page.slice(page.indexOf('function enterApp('),page.indexOf('// ── Helpers')),context);
    context.enterApp();
    assert.deepEqual(profile.platforms,['sleeper']);
    assert.equal(profile.onboardingComplete,true);
    assert.equal(context.location.href,'index.html');
});

test('Specialist tools follow the same provider as the active league, even without a platform string', () => {
    const file = source('js/league-detail.js');
    const provider = file.slice(file.indexOf('    function resolvePlatformProvider('), file.indexOf('\n    }', file.indexOf('    function resolvePlatformProvider(')) + 6);
    const window = Object.fromEntries(['Sleeper','MFL','ESPN','Yahoo'].map(name => [name, {provider:{id:name.toLowerCase()}}]));
    const get = vm.runInNewContext(provider + '\nresolvePlatformProvider', {window});
    for (const [league, id] of [[{},'sleeper'], [{_mfl:true},'mfl'], [{_espn:true},'espn'], [{_yahoo:true},'yahoo']]) {
        assert.equal(get(league).id, id);
    }
    assert.match(file, /!workspaceOptions\.spectator && !retainTeamSource\s*&& isSleeper && currentLeague\?\.season && window\.WR\?\.EntryIntent/);
});

test('Scouting retry refreshes the same ranking provider after a cached outage', async () => {
    const ordered = [{ name: 'A', rank: 1 }, { name: 'B', rank: 2 }];
    const attempts = [];
    let rows = [];
    const context = vm.createContext({ window: { RookieData: {
        loadRookieProspects: async ({ force }) => {
            attempts.push(force);
            if (force) rows = ordered;
        },
        getProspects: () => rows,
    } } });
    vm.runInContext(source('draft-war-room/csv-loader.js'), context);
    const load = context.window.loadPlayersFromCSV;
    assert.strictEqual(await load({ force: false }), rows);
    assert.strictEqual(await load({ force: true }), ordered);
    assert.deepEqual(attempts, [false, true]);
});
