'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function makeApi() {
    const root = { console }; root.window = root;
    vm.createContext(root);
    vm.runInContext(fs.readFileSync('js/shared/league-live-scores.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/league-live-standings.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/playoff-odds.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/league-wire-seventh-seed.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/wire-field-seeding.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/league-wire-playoffs.js', 'utf8'), root);
    return root.WrWirePlayoffs;
}
const plain = value => JSON.parse(JSON.stringify(value));
const fixture = (id = '123456789', season = '2025') => {
    const rosters = Array.from({ length: 6 }, (_, i) => ({ roster_id: i + 1, owner_id: 'owner-' + (i + 1) }));
    const users = rosters.map(r => ({ user_id: r.owner_id, display_name: 'account-' + r.roster_id, metadata: { team_name: 'Team ' + r.roster_id } }));
    const info = { league_id: id, name: 'League ' + id, season, sport: 'nfl', status: 'complete', settings: { playoff_teams: 6, playoff_week_start: 15, playoff_round_type: 0 }, rosters, users };
    const bracket = [
        { m: 1, r: 1, t1: 3, t2: 6, w: 6, l: 3 }, { m: 2, r: 1, t1: 4, t2: 5, w: 4, l: 5 },
        { m: 3, r: 2, t1: 1, t2: 4, w: 1, l: 4 }, { m: 4, r: 2, t1: 2, t2: 6, w: 2, l: 6 },
        { m: 5, r: 2, p: 5, t1: 3, t2: 5, w: 3, l: 5 },
        { m: 6, r: 3, p: 1, t1: 1, t2: 2, w: 1, l: 2, t1_from: { w: 3 }, t2_from: { w: 4 } },
        { m: 7, r: 3, p: 3, t1: 4, t2: 6, w: 6, l: 4, t1_from: { l: 3 }, t2_from: { l: 4 } },
    ];
    const row = (roster_id, matchup_id, points, custom_points = null) => ({ roster_id, matchup_id, points, custom_points });
    const weeks = {
        15: [row(1, null, 172.55), row(2, null, 147.27), row(3, 1, 90), row(6, 1, 100), row(4, 2, 99), row(5, 2, 88)],
        16: [row(1, 1, 134.98), row(4, 1, 102.57), row(2, 2, 151.13), row(6, 2, 110.98), row(3, 3, 100), row(5, 3, 90)],
        17: [row(1, 1, 133.37), row(2, 1, 92.40), row(4, 2, 90), row(6, 2, 100)],
    };
    const calls = [], calendar = { season: '2026', season_type: 'regular', week: 3 };
    const fetcher = async (url, options) => {
        calls.push({ url, options });
        if (url.endsWith('/state/nfl')) return { ok: true, json: async () => plain(calendar) };
        const path = url.slice(`https://api.sleeper.app/v1/league/${id}`.length);
        const value = path === '' ? info : path === '/rosters' ? rosters : path === '/users' ? users : path === '/winners_bracket' ? bracket : weeks[Number(path.split('/').at(-1))];
        return { ok: value != null, json: async () => plain(value) };
    };
    return { info, rosters, users, bracket, weeks, calls, calendar, fetcher, league: { league_id: id, season } };
};
(async () => {
    const api = makeApi(), f = fixture();
    const result = await api.load({ league: f.league, fetcher: f.fetcher, now: () => 1000 });
    assert.equal(result.status, 'ready'); assert.equal(result.checkedAt, 1000);
    assert.deepEqual(plain(result.rounds.map(r => [r.label, r.weeks])), [['First round', [15]], ['Semifinals', [16]], ['Championship', [17]]]);
    assert.equal(result.rounds.flatMap(r => r.games).length, 5, 'placement and consolation games cannot enter a title bracket');
    assert.deepEqual(plain(result.rounds[0].byes.map(t => t.id).sort()), ['1', '2']);
    const posted = plain(result);
    posted.league.settings.last_scored_leg=14;
    const current = plain(posted.league);
    const raceEnd = {throughWeek:14,remainingWeeks:0,slots:6};
    const qualified = data=>api.qualifiers(current,data,raceEnd);
    assert.deepEqual([...qualified(posted)].sort(),['1','2','3','4','5','6']);
    for (const edit of [
        x=>x.provisional=true,
        x=>x.league.season='2024',
        x=>x.rounds[0].byes[0].ownerId='different',
        x=>x.rounds[0].byes.pop(),
        x=>x.rounds[0].games[0].teams[0]=x.rounds[0].byes[0],
        x=>x.rounds[0].games[0]=null,
        x=>x.status='partial'
    ]){
        const copy=plain(posted);
        edit(copy);
        assert.equal(qualified(copy),null,String(edit));
    }
    assert.equal(api.qualifiers(current,posted,{...raceEnd,throughWeek:13}),null);
    const opening = data => api.openingField(current, data);
    assert.deepEqual([...opening({...posted, status:'partial'})].sort(), ['1','2','3','4','5','6']);
    for (const edit of [
        x=>x.status='error', x=>x.provisional=true, x=>x.league.league_id='other',
        x=>x.league.season='2023', x=>x.league._portfolioStale=true,
        x=>x.rounds[0].games[0].teams[0].ownerId=null,
        x=>x.rounds[0].games[0].teams[1]=x.rounds[0].byes[0],
        x=>x.rounds[0].games[1]=null, x=>x.rounds[0].games.push({teams:x.rounds[0].byes.splice(0)}),
        x=>x.rounds[0].byes.pop(), x=>x.league.rosters[0]=null,
    ]) {
        const copy=plain(posted);
        edit(copy);
        assert.equal(opening(copy),null,String(edit));
    }
    // Roster 2 finished first. The commissioner can reverse the order of
    // games and the sides of a pairing without changing the playoff seeds.
    const seeded = fixture('312345');
    seeded.rosters.push({roster_id:7,owner_id:'owner-7'}, {roster_id:8,owner_id:'owner-8'});
    const order = [2,1,4,3,6,5,7,8];
    order.forEach((id,i) => {
        const wins = [12,10,9,8,6,5,4,2][i];
        seeded.rosters[id-1].settings={wins, losses:14-wins, ties:0, fpts:1370-i};
    });
    Object.assign(seeded.info.settings, {playoff_seed_type:1, last_scored_leg:17});
    const draw = await api.load(seeded), callCount = seeded.calls.length;
    const expectedSeeds = order.slice(0,6).map((id,i)=>[String(id),i+1]);
    const snapshot = plain(draw);
    assert.deepEqual(plain([...api.seedMap(draw)]),expectedSeeds);
    assert.deepEqual(plain(draw),snapshot,'annotation may not mutate the shared bracket');
    assert.equal(seeded.calls.length,callCount,'no extra network reads');
    for (const week of [14,15,16,17]) {
        const edition = plain(draw);
        edition.league.status = 'post_season';
        edition.league.settings.last_scored_leg = week;
        assert.deepEqual(plain([...api.seedMap(edition)]),expectedSeeds);
    }
    for (const edit of [
        x=>x.status='partial', x=>x.provisional=true, x=>x.league.platform='mfl',
        x=>x.league.bracket_overrides_id='99', x=>x.league.settings.last_scored_leg=13,
        x=>x.league.settings.league_average_match=1, x=>x.league.settings.playoff_seed_type=9,
        x=>x.league.rosters[0].settings.wins--, x=>x.league.rosters[0].settings.fpts_decimal=101,
        x=>x.league.rosters[0].settings=plain(x.league.rosters[1].settings),
        x=>x.rounds[0].byes[0].ownerId='changed',
        x=>{ const [a,b]=x.rounds[0].games; [a.teams[1], b.teams[1]]=[b.teams[1],a.teams[1]]; },
        x=>{ const r=x.rounds[0]; [r.byes[0],r.games[0].teams[0]]=[r.games[0].teams[0],r.byes[0]]; },
    ]) {
        const copy=plain(draw);
        edit(copy);
        assert.equal(api.seedMap(copy).size,0,String(edit));
    }
    const medianDraw = plain(draw);
    medianDraw.league.settings.league_average_match=1;
    medianDraw.league.rosters.forEach(({settings:s})=>{s.wins*=2; s.losses*=2;});
    assert.deepEqual(plain([...api.seedMap(medianDraw)]),expectedSeeds);
    assert.equal(api.seedMap(draw,{scope:{season:'2024'},rows:[]}).size,0,'other-season history cannot determine seeds');
    const champion = result.paths[0];
    assert.equal(champion.team.id, '1'); assert.equal(champion.team.ownerId, 'owner-1'); assert.equal(champion.champion, true);
    assert.equal(champion.rounds[0].bye, true); assert.deepEqual(plain(champion.rounds[0].points), [null, null], 'a bye cannot invent a score or victory');
    assert.deepEqual(plain(champion.rounds[1].points), [134.98, 102.57]); assert.deepEqual(plain(champion.rounds[2].points), [133.37, 92.4]);
    assert(!JSON.stringify(result).includes('"seed"'), 'roster IDs are never published as seeds');
    assert(result.sources.some(s => s.url.endsWith('/matchups/17')));
    assert(f.calls.every(c => c.options.cache === 'no-store'), 'a checked timestamp must not be refreshed by browser cache hits');
    const count = f.calls.length;
    result.paths[0].team.name = 'Consumer mutation';
    const cached = await api.load({ league: f.league, fetcher: f.fetcher, now: () => 2000 });
    assert.equal(f.calls.length, count); assert.equal(cached.checkedAt, 1000); assert.equal(cached.paths[0].team.name, 'Team 1', 'consumers cannot mutate cached editions');
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(api.load({ league: f.league, signal: aborted.signal, fetcher: f.fetcher }), { name: 'AbortError' });
    assert.equal(f.calls.length, count, 'an aborted caller cannot even reuse a warm result');
    await api.load({ league: f.league, fetcher: f.fetcher, force: true, now: () => 3000 });
    assert(f.calls.length > count, 'manual refresh bypasses the complete-season cache');
    const other = fixture('987654321');
    other.users[0].metadata.team_name = 'Other league champion';
    const scoped = await api.load({ league: other.league, fetcher: other.fetcher, now: () => 4000 });
    assert.equal(scoped.paths[0].team.name, 'Other league champion', 'roster slots cannot leak across leagues');
    const wrongSeason = await api.load({ league: { ...f.league, season: '2026' }, fetcher: f.fetcher });
    assert.equal(wrongSeason.status, 'error'); assert.equal(wrongSeason.paths.length, 0, 'a different requested season cannot reuse historical scores');
    const overridden = fixture(); overridden.weeks[17][0].points = 50; overridden.weeks[17][0].custom_points = 150.25;
    const corrected = await makeApi().load({ league: overridden.league, fetcher: overridden.fetcher });
    assert.equal(corrected.rounds[2].games[0].teams[0].points, 150.25, 'official commissioner-adjusted points take priority without recalculation');
    const tied = fixture(); tied.weeks[17][0].points = 92.4;
    const tie = await makeApi().load({ league: tied.league, fetcher: tied.fetcher });
    assert.equal(tie.rounds[2].games[0].status, 'final'); assert.equal(tie.rounds[2].games[0].winnerId, '1');
    assert(tie.rounds[2].games[0].note.includes('Level on points')); assert(tie.paths[0].rounds.at(-1).caption.includes('No tiebreak rule is inferred'));
    const missing = fixture(); missing.weeks[17].splice(1, 1);
    const partial = await makeApi().load({ league: missing.league, fetcher: missing.fetcher });
    const partialFinal = partial.rounds[2].games[0];
    assert.equal(partial.status, 'partial'); assert.equal(partialFinal.status, 'pending'); assert.equal(partialFinal.winnerId, '1');
    assert(partialFinal.teams.every(t => t.points === null), 'official advancement alone cannot invent a full final score');
    const mismatch = fixture(); mismatch.weeks[17][0].points = 10;
    const disagreement = await makeApi().load({ league: mismatch.league, fetcher: mismatch.fetcher });
    assert.equal(disagreement.rounds[2].games[0].status, 'pending'); assert(disagreement.rounds[2].games[0].note.includes('disagree'));
    for (const kind of ['missing openers', 'loser in semifinal', 'loser in final', 'reused winner']) {
        const invalid = fixture();
        const semi = invalid.bracket[2], title = invalid.bracket.find(n => n.p === 1);
        if (kind === 'missing openers') invalid.bracket.splice(0,2);
        if (kind === 'loser in semifinal') semi.t2 = 3;
        if (kind === 'loser in final') { delete title.t1_from; title.t1 = title.w = 3; }
        if (kind === 'reused winner') semi.t2 = 6;
        const rejected = await makeApi().load(invalid);
        assert.equal(rejected.status,'unsupported',kind);
        assert(!rejected.paths.some(p => p.champion));
    }
    for (const [id,loser] of [[6,1],[1,6],[1,1]]) {
        const broken = fixture();
        broken.bracket.find(g => g.m===id).l=loser;
        const rejected = await makeApi().load(broken);
        assert.equal(rejected.status,'unsupported');
        assert(!rejected.paths.some(p=>p.champion));
        assert(!broken.calls.some(c=>c.url.includes('/matchups/')));
    }
    const placementOnly=fixture();
    placementOnly.bracket.find(g=>g.p===3).l=6;
    assert.equal((await makeApi().load(placementOnly)).status,'ready');
    const conflicting = fixture();
    conflicting.bracket.find(n => n.p === 1).t1 = 4;
    conflicting.bracket.find(n => n.p === 1).w = 4;
    conflicting.weeks[17] = [{ roster_id: 4, matchup_id: 1, points: 150 }, { roster_id: 2, matchup_id: 1, points: 100 }];
    const conflict = await makeApi().load({ league: conflicting.league, fetcher: conflicting.fetcher });
    assert.equal(conflict.status, 'partial'); assert.equal(conflict.rounds[2].games[0].status, 'pending');
    assert.equal(conflict.rounds[2].games[0].winnerId, null); assert(!conflict.paths.some(p => p.champion), 'a direct entrant cannot contradict the previous-round winner and still become champion');
    assert(conflict.rounds[2].games[0].note.includes('conflicts'));
    const invalidSource = fixture(); invalidSource.bracket.find(n => n.m === 3).w = 5;
    invalidSource.bracket.find(n => n.p === 1).t1 = 5; invalidSource.bracket.find(n => n.p === 1).w = 5;
    invalidSource.weeks[17] = [{ roster_id: 5, matchup_id: 1, points: 150 }, { roster_id: 2, matchup_id: 1, points: 100 }];
    const invalidAdvancement = await makeApi().load({ league: invalidSource.league, fetcher: invalidSource.fetcher });
    assert.equal(invalidAdvancement.rounds[2].games[0].winnerId, null, 'a referenced winner must be a verified participant in its own source game');
    assert(!invalidAdvancement.paths.some(p => p.champion));
    const multileg = fixture(); multileg.info.settings.playoff_round_type = 9;
    const unknownFormat = await makeApi().load({ league: multileg.league, fetcher: multileg.fetcher });
    assert.equal(unknownFormat.status, 'partial'); assert(unknownFormat.rounds.every(r => r.weeks.length === 0));
    assert(unknownFormat.rounds.flatMap(r => r.games).every(g => g.status !== 'final' && g.teams.every(t => t.points === null)), 'unverified multiweek rounds cannot become single-week final scores');
    assert(!multileg.calls.some(c => c.url.includes('/matchups/')), 'unknown duration never guesses a week mapping');
    const extended = () => {
        const data = fixture();
        data.info.settings.playoff_round_type = 1;
        data.weeks[18] = plain(data.weeks[17]);
        data.weeks[17][0].custom_points = 0;
        data.weeks[18][0].custom_points = 185.45;
        data.weeks[18][0].matchup_id = data.weeks[18][1].matchup_id = 4;
        return data;
    };
    const twoWeek = await makeApi().load(extended());
    assert.equal(twoWeek.status, 'ready');
    assert.deepEqual(plain(twoWeek.rounds.map(r=>r.weeks)), [[15],[16],[17,18]]);
    const final = twoWeek.rounds[2].games[0];
    assert.deepEqual(plain(final.legs), [{week:17,points:[0,92.4]},{week:18,points:[185.45,92.4]}]);
    assert.deepEqual(plain(final.teams.map(t=>t.points)), [185.45,184.8]);
    assert.equal(final.winnerId, '1');
    const early = extended();
    early.calendar.season = '2025';
    early.calendar.week = 17;
    early.info.status = 'in_season';
    const underway = await makeApi().load(early);
    assert.equal(underway.rounds[2].games[0].winnerId,null);
    assert(!underway.paths.some(p=>p.champion));
    assert(!early.calls.some(c=>c.url.includes('/matchups/18')));
    for (const corrupt of [
        weeks=>{ delete weeks[18]; },
        weeks=>{ weeks[18][0].custom_points = 184.79; },
        weeks=>{ weeks[18][1].matchup_id = 3; },
        weeks=>{ weeks[18].push({roster_id:5,matchup_id:4,points:10}); },
        weeks=>{ weeks[17].push(weeks[17][0]); },
    ]) {
        const bad = extended(); corrupt(bad.weeks);
        const result = await makeApi().load(bad);
        assert.equal(result.status, 'partial');
        const game = result.rounds[2].games[0];
        assert(game.status!=='final' && game.legs.length===0 && game.teams.every(t=>t.points===null));
    }
    const allTwo = fixture();
    Object.assign(allTwo.info.settings,{playoff_round_type:2,playoff_week_start:13});
    const originals = plain(allTwo.weeks);
    for (let i=0;i<6;i++) allTwo.weeks[13+i]=originals[15+Math.floor(i/2)];
    const pairs = await makeApi().load(allTwo);
    assert.equal(pairs.status, 'ready');
    assert.deepEqual(plain(pairs.rounds.map(r=>r.weeks)), [[13,14],[15,16],[17,18]]);
    assert.equal(pairs.rounds[1].games[0].teams[0].points,269.96);
    assert.equal(pairs.rounds[2].games[0].teams[0].points,266.74);
    allTwo.info.settings.playoff_week_start=14;
    assert.equal((await makeApi().load(allTwo)).status,'partial','a season cannot extend into Week 19');
    const future = fixture(); future.bracket.forEach(node => { node.w = null; node.l = null; if (node.r > 1) { if (node.r === 2 && node.p == null) { node.t2 = null; node.t2_from = { w: node.m === 3 ? 2 : 1 }; } else { node.t1 = null; node.t2 = null; } } });
    const scheduled = await makeApi().load({ league: future.league, fetcher: future.fetcher });
    assert.equal(scheduled.status, 'ready'); assert.equal(scheduled.rounds[0].games[0].status, 'scheduled'); assert.equal(scheduled.rounds[1].games[0].status, 'pending');
    assert(!scheduled.paths.some(p => p.champion)); assert(!future.calls.some(c => c.url.includes('/matchups/')), 'upcoming rounds do not fetch arbitrary zero-score snapshots');
    assert.deepEqual(plain(scheduled.rounds[0].byes.map(t => t.id).sort()), ['1', '2']);
    const currentField = fixture('123450026', '2026'); currentField.info.status = 'in_season';
    const projected = await makeApi().load({ league: currentField.league, fetcher: currentField.fetcher });
    assert.equal(projected.provisional, true); assert(projected.message.includes('If the season ended today'));
    assert(projected.rounds.flatMap(r => r.games).every(g => g.winnerId === null && g.status !== 'final' && g.teams.every(t => t.points === null)), 'a pre-playoff field cannot claim wins or completed scores even if provider rows include them');
    assert(!projected.paths.some(p => p.champion));
    assert(projected.paths.flatMap(p => p.rounds).filter(r => r.bye).every(r => r.status === 'scheduled' && r.caption.includes('not clinched')), 'pre-playoff byes are only current field positions');
    assert(!currentField.calls.some(c => c.url.includes('/matchups/')), 'provisional fields never retrieve arbitrary future scores');
    currentField.calendar.week = 15;
    const started = await makeApi().load({ league: currentField.league, fetcher: currentField.fetcher });
    assert.equal(started.provisional, false, 'current NFL week, rather than projected display week, identifies playoff start');
    currentField.calendar.week = 14; currentField.calendar.display_week = 15;
    const earlyDisplay = await makeApi().load({ league: currentField.league, fetcher: currentField.fetcher });
    assert.equal(earlyDisplay.provisional, true, 'an advanced display week cannot finalize next week’s playoff field');
    const noCalendar = await makeApi().load({ league: currentField.league, fetcher: async (...args) => args[0].endsWith('/state/nfl') ? { ok: false } : currentField.fetcher(...args) });
    assert.equal(noCalendar.status, 'partial'); assert.equal(noCalendar.provisional, true); assert(!noCalendar.paths.some(p => p.champion));
    assert(noCalendar.message.includes('calendar could not be verified'));
    const historicalWithoutCalendar = await makeApi().load({ league: f.league, fetcher: async (...args) => args[0].endsWith('/state/nfl') ? { ok: false } : f.fetcher(...args) });
    assert.equal(historicalWithoutCalendar.provisional, false); assert.equal(historicalWithoutCalendar.status, 'ready');
    assert(historicalWithoutCalendar.paths.some(p => p.champion), 'a verified completed season survives an unrelated live-calendar outage');
    assert(historicalWithoutCalendar.notes.some(note => note.includes('marks this season complete')));
    const titleOnly = fixture(); titleOnly.info.settings.playoff_teams = 2; titleOnly.info.settings.playoff_week_start = 17;
    titleOnly.bracket.splice(0, titleOnly.bracket.length, { m: 1, r: 1, p: 1, t1: 1, t2: 2, w: 1, l: 2 });
    const twoTeam = await makeApi().load({ league: titleOnly.league, fetcher: titleOnly.fetcher });
    assert.equal(twoTeam.status, 'ready'); assert.equal(twoTeam.rounds.length, 1); assert.equal(twoTeam.rounds[0].label, 'Championship');
    assert.equal(twoTeam.rounds[0].games[0].teams[0].points, 133.37, 'a two-team title bracket uses its explicit final and configured week');
    for (const slots of [4,8]) {
        const direct = fixture();
        Object.assign(direct.info.settings,{playoff_teams:slots, playoff_week_start:slots===4 ? 16 : 15});
        if (slots===4) {
            direct.bracket.splice(0,2);
            direct.bracket.forEach(g=>g.r--);
        } else for (const [winner,loser] of [[1,8],[2,7]]) {
            direct.rosters.push({roster_id:loser,owner_id:'owner-'+loser});
            direct.bracket.push({r:1,m:loser+10,t1:winner,t2:loser,w:winner,l:loser});
            direct.weeks[15].find(r=>r.roster_id===winner).matchup_id=loser;
            direct.weeks[15].push({roster_id:loser,matchup_id:loser,points:80});
        }
        const title=direct.bracket.find(g=>g.p===1);
        delete title.t1_from; delete title.t2_from;
        const valid=await makeApi().load(direct);
        assert.equal(valid.status,'ready');
        assert.equal(valid.paths.find(p=>p.champion).team.id,'1');
        title.t1 = title.w = 4;
        const invalid=await makeApi().load(direct);
        assert.equal(invalid.status,'unsupported','a semifinal loser cannot return in a directly assigned final');
        assert(!invalid.paths.some(p=>p.champion));
    }
    const five = fixture();
    five.info.settings.playoff_teams = 5;
    five.bracket.shift(); // The first semifinalists enter on three documented byes.
    const fiveTeam = await makeApi().load(five);
    assert.equal(fiveTeam.status,'ready');
    assert.deepEqual(plain(fiveTeam.rounds[0].byes.map(t=>t.id)),['1','2','6']);
    assert.equal(fiveTeam.paths.length,5);
    // Synthetic roster IDs and scores follow the seven-team topology returned
    // by Sleeper for Psycho in 2025 and 2026. Game 6 feeds fifth place only.
    const seven = () => {
        const data = fixture();
        data.info.settings.playoff_teams = 7;
        data.rosters.push({ roster_id: 7, owner_id: 'owner-7' });
        data.bracket.splice(0, data.bracket.length,
            { r: 1, m: 1, t1: 3, t2: 6, w: 6, l: 3 },
            { r: 1, m: 2, t1: 4, t2: 5, w: 4, l: 5 },
            { r: 1, m: 3, t1: 1, t2: 2, w: 2, l: 1 },
            { r: 2, m: 4, t1: 7, t2: 4, w: 7, l: 4 },
            { r: 2, m: 5, t1: 2, t2: 6, w: 2, l: 6 },
            { r: 2, m: 6, t1: 3, t2: 5, w: 3, l: 5 },
            { r: 3, m: 7, p: 1, t1: 7, t2: 2, t1_from: { w: 4 }, t2_from: { w: 5 }, w: 7, l: 2 },
            { r: 3, m: 8, p: 3, t1_from: { l: 4 }, t2_from: { l: 5 } },
            { r: 3, m: 9, p: 5, t1: 1, t2: 3, t2_from: { w: 6 } });
        data.weeks[15][0].matchup_id = data.weeks[15][1].matchup_id = 3;
        data.weeks[15][1].custom_points = 175.75;
        data.weeks[16][0].roster_id = data.weeks[17][0].roster_id = 7;
        return data;
    };
    const sevenResult = await makeApi().load(seven());
    assert.equal(sevenResult.status, 'ready');
    assert.deepEqual(plain(sevenResult.rounds.map(r => r.games.map(g => g.id))), [['1','2','3'],['4','5'],['7']]);
    assert.deepEqual(plain(sevenResult.rounds[0].byes.map(t => t.id)), ['7']);
    assert.equal(sevenResult.paths.length, 7);
    assert.equal(sevenResult.paths[0].team.id, '7');
    assert(sevenResult.paths[0].champion && sevenResult.paths[0].rounds[0].bye);
    assert.equal(sevenResult.rounds[0].games[2].teams[1].points, 175.75);
    assert.deepEqual(plain(sevenResult.rounds[1].games[0].fromGames.map(g => g.id)), ['2']);
    const psycho = plain(sevenResult);
    const scope = {league_id:'1312100327931019264',season:'2026'};
    Object.assign(psycho.league,scope);
    psycho.season=scope.season;
    Object.assign(psycho.league.settings,{divisions:4, start_week:13, last_scored_leg:17, playoff_seed_type:1});
    const ranked = [7,3,4,1,2,5,6,8];
    psycho.league.rosters = ranked.map((id,i)=>({roster_id:id, owner_id:'owner-'+id,
        settings:{division:i%4+1,wins:i<4?2:0,losses:i<4?0:2,ties:0,fpts:220-2*i}}));
    const ledger = {scope, throughWeek:14, complete:true, rows:ranked.map((rosterId,i)=>{
        const other = (i+4)%8;
        return {rosterId, weekly:[13,14].map(week=>({week,opponentId:ranked[other],pts:110-i,opponentPoints:110-other}))};
    })};
    assert.equal(api.seedMap(psycho).size,0,'head-to-head rules require the actual schedule');
    assert.deepEqual(plain([...api.seedMap(psycho,ledger)]),ranked.slice(0,7).map((id,i)=>[String(id),i+1]));
    ledger.rows[0].weekly[0].pts++;
    assert.equal(api.seedMap(psycho,ledger).size,0,'unpaired scores cannot determine a tiebreak');
    const open = seven();
    for (const game of open.bracket) {
        game.w = game.l = null;
        if (game.r > 1) { game.t2 = null; if (game.m !== 4) game.t1 = null; }
    }
    const unsettled = await makeApi().load(open);
    assert.equal(unsettled.status, 'ready');
    assert.equal(unsettled.rounds[0].byes[0].id, '7');
    assert(unsettled.rounds[0].games.every(g => !g.nextGames.length));
    assert(unsettled.rounds[1].games.flatMap(g => g.teams).every(t => t.id === '7' || t.id === null));
    assert(!unsettled.paths.some(p => p.champion));
    assert(!open.calls.some(c => c.url.includes('/matchups/')));
    for (const corrupt of [
        games => { games[6].t1_from.w = 6; }, // Fifth-place feeder
        games => { games[6].t1_from.w = 5; }, // Duplicated semifinal
        games => { games[0].t1 = 1; },        // Duplicate first-round entrant
        games => { games[3].t1 = 5; },        // Loser cannot return on a bye
        games => { games[4].t1 = 4; },        // Duplicate participant in semifinals
        games => { games[6].w = 6; },         // Winner absent from final
        games => { games[6].l = 7; },         // Winner also listed as loser
        games => { games[6].t1 = 2; },        // Entrant contradicts reference
        games => { games.splice(0, 1); },
    ]) {
        const invalid = seven(); corrupt(invalid.bracket);
        const withheld = await makeApi().load(invalid);
        assert.equal(withheld.status, 'unsupported'); assert(!withheld.rounds.length && !withheld.paths.length);
        assert(!invalid.calls.some(c => c.url.includes('/matchups/')));
    }
    const empty = fixture(); empty.bracket.length = 0;
    const noBracket = await makeApi().load({ league: empty.league, fetcher: empty.fetcher });
    assert.equal(noBracket.status, 'empty'); assert.equal(noBracket.rounds.length, 0);
    const interrupted = fixture(), controller = new AbortController(), cancellationApi = makeApi();
    const cancelFetcher = async (...args) => { const response = await interrupted.fetcher(...args); if (args[0].endsWith('/matchups/17')) controller.abort(); return response; };
    await assert.rejects(cancellationApi.load({ league: interrupted.league, fetcher: cancelFetcher, signal: controller.signal }), { name: 'AbortError' });
    const afterAbort = interrupted.calls.length;
    const retry = await cancellationApi.load({ league: interrupted.league, fetcher: interrupted.fetcher });
    assert.equal(retry.status, 'ready'); assert(interrupted.calls.length > afterAbort, 'aborted work cannot populate a reusable edition');
    const failed = await makeApi().load({ league: f.league, fetcher: async () => ({ ok: false }) });
    assert.equal(failed.status, 'error'); assert.equal(failed.checkedAt, null); assert(failed.message.includes('could not load'));

    const raceLeague = { ...f.info, settings: { start_week: 1, playoff_week_start: 15, playoff_teams: 2, playoff_seed_type: 0, divisions: 0, league_average_match: 0 } };
    const table = [[12, 0], [9, 3], [8, 4], [5, 7], [2, 10], [0, 12]].map(([wins, losses], i) => ({ rid: i + 1, wins, losses, ties: 0 }));
    const edition = { completedThrough: 12, expectedThrough: 12, table };
    const race = api.race({ league: raceLeague, edition });
    assert.equal(race.supported, true); assert.equal(race.remainingWeeks, 2);
    assert.equal(race.rows[0].status, 'Clinched'); assert.equal(race.rows.at(-1).status, 'Eliminated');
    assert.deepEqual([race.rows[1].minWins, race.rows[1].maxWins], [9, 11]);
    assert(race.rows[1].needed.includes('2 more wins guarantee'), 'race offers a sufficient scenario without claiming a minimal route');
    assert(race.rows[2].needed.includes('Winning out reaches 10 wins'), 'a team without an independent guarantee gets a ceiling and dependency explanation');
    const tiedTable = [[8, 3, 1], [8, 3, 1], [8, 3, 1], [5, 7, 0], [3, 9, 0], [2, 10, 0]].map(([wins, losses, ties], i) => ({ rid: i + 1, wins, losses, ties }));
    const tiedRace = api.race({ league: { ...raceLeague, settings: { ...raceLeague.settings, playoff_week_start: 13 } }, edition: { completedThrough: 12, table: tiedTable } });
    assert(tiedRace.rows.slice(0, 3).every(t => t.status === 'In the race'), 'record ties at the final cutoff never assume a points tiebreak');
    assert(tiedRace.rows[0].needed.includes('official tiebreak'));
    const medianLeague = { ...raceLeague, settings: { ...raceLeague.settings, league_average_match: 1 } };
    const medianEdition = { ...edition, table: table.map(t => ({ ...t, wins: t.wins * 2, losses: t.losses * 2 })) };
    const median = api.race({ league: medianLeague, edition: medianEdition });
    assert.equal(median.supported, true); assert.equal(median.rows[1].maxWins - median.rows[1].minWins, 4);
    assert(median.rows[1].needed.includes('head-to-head or median wins')); assert(median.notes[0].includes('median decision'));
    const divided = api.race({ league: { ...medianLeague, settings: { ...medianLeague.settings, divisions: 3 } }, edition: medianEdition });
    assert.equal(divided.supported, false); assert(divided.rows.every(t => t.status === 'Record range')); assert(divided.reason.includes('Division'));
    const custom = api.race({ league: { ...raceLeague, settings: { ...raceLeague.settings, playoff_seed_type: 9 } }, edition });
    assert.equal(custom.supported, false); assert(custom.rows.every(t => !['Clinched', 'Eliminated'].includes(t.status)));
    const manual = api.race({ league: { ...raceLeague, bracket_overrides_id: '123' }, edition });
    assert.equal(manual.supported, false);
    assert.equal(api.race({ league: raceLeague, edition: { ...edition, expectedThrough: 13 } }).rows.length, 0, 'missing requested results suppress race conclusions');
    assert.equal(api.race({ league: raceLeague, edition: { ...edition, table: table.slice(1) } }).rows.length, 0, 'missing teams suppress race conclusions');
    for (const absent of [null, '', false]) {
        assert.equal(api.race({ league: raceLeague, edition: { ...edition, table: [{ ...table[0], losses: absent }, ...table.slice(1)] } }).rows.length, 0, 'missing record fields cannot be silently converted to zero');
    }
    assert.equal(api.race({ league: medianLeague, edition }).rows.length, 0, 'median records must include both weekly decisions');
    assert.equal(api.race({ league: raceLeague, edition, remainingWeeks: 1 }).rows.length, 0, 'remaining schedule cannot be shortened to invent a clinch');
    assert.equal(api.race({ league: { ...raceLeague, type: 'chopped' }, edition }).supported, false);
    assert.deepEqual(plain(result.rounds[0].games[0].nextGames), [{ id: '4', label: 'Semifinals' }], 'a unique verified first-round winner connects to the next round');
    assert.deepEqual(plain(result.rounds[2].games[0].fromGames.map(g => g.id)), ['3', '4'], 'explicit title-game references preserve bracket topology');
    const pendingFixture = fixture('456789123', '2026'); pendingFixture.info.status = 'in_season'; pendingFixture.calendar.week = 15;
    pendingFixture.bracket.forEach(node => { delete node.w; delete node.l; });
    const semi3 = pendingFixture.bracket.find(node => node.m === 3), semi4 = pendingFixture.bracket.find(node => node.m === 4), final6 = pendingFixture.bracket.find(node => node.m === 6);
    semi3.t2_from = { w: 2 }; delete semi3.t2; semi4.t2_from = { w: 1 }; delete semi4.t2; delete final6.t1; delete final6.t2;
    const pendingBracket = await makeApi().load({ league: pendingFixture.league, fetcher: pendingFixture.fetcher });
    const pendingPath = pendingBracket.paths.find(p => p.team.id === '3');
    assert.equal(pendingPath.rounds.length, 3, 'a documented winner route can show the rounds beyond an unfinished game');
    assert(pendingPath.rounds.slice(1).every(step => step.conditional && step.opponent === null && step.points.every(point => point === null)), 'future path steps never assign an opponent, score or victory');
    assert.equal(pendingPath.champion, false);
    assert(result.paths.find(p => p.team.id === '3').rounds.length === 1, 'an eliminated team gets no conditional route onward');

    const secured = api.scenario({ race, teamId: '2', wins: 2 });
    assert.equal(secured.finalRecord, '11–3'); assert.equal(secured.standing, 'Top record secured');
    assert.equal(secured.bestBound, 2); assert.equal(secured.worstBound, 2);
    const dependent = api.scenario({ race, teamId: '3', wins: 2 });
    assert.equal(dependent.finalRecord, '10–4'); assert.equal(dependent.standing, 'Still depends on the field');
    const tiedScenario = api.scenario({ race: tiedRace, teamId: '1', wins: 0 });
    assert.equal(tiedScenario.finalRecord, '8–3–1'); assert.equal(tiedScenario.bestBound, 1); assert.equal(tiedScenario.worstBound, 3);
    assert.equal(tiedScenario.standing, 'Still depends on the field', 'level cutoff records cannot become a scenario clinch');
    const medianScenario = api.scenario({ race: median, teamId: '2', wins: 4 });
    assert.equal(medianScenario.finalRecord, '22–6'); assert.match(medianScenario.notes[0], /4 head-to-head and median decisions/);
    for (const unsupported of [divided, custom, manual]) {
        const projected = api.scenario({ race: unsupported, teamId: '2', wins: 1 });
        assert(projected.finalRecord); assert.equal(projected.bestBound, null); assert.equal(projected.worstBound, null); assert.equal(projected.standing, 'Record only');
    }
    for (const bad of [-1, 3, 1.5, null, '', false]) assert.equal(api.scenario({ race, teamId: '2', wins: bad }), null);
    const stringRace = { ...race, futureDecisions: '2', rows: race.rows.map(row => ({ ...row, wins: String(row.wins), losses: String(row.losses), ties: String(row.ties) })) };
    assert.equal(api.scenario({ race: stringRace, teamId: '2', wins: '2' }).finalRecord, '11–3', 'numeric strings are normalized before scenario arithmetic');
    // Exercise an actual two-week schedule rather than assuming every rival can win out together.
    const remainingSchedule = [[1,2],[3,4],[5,6],[1,3],[2,5],[4,6]];
    for (let outcomes = 0; outcomes < 64; outcomes++) {
        const added = new Map(table.map(row => [row.rid, 0]));
        remainingSchedule.forEach((pair, i) => { const winner = pair[(outcomes >> i) & 1]; added.set(winner, added.get(winner) + 1); });
        const finalWins = table.map(row => row.wins + added.get(row.rid));
        table.forEach((row, i) => {
            const envelope = api.scenario({ race, teamId: String(row.rid), wins: added.get(row.rid) });
            const best = 1 + finalWins.filter((wins, j) => j !== i && wins > finalWins[i]).length;
            const worst = 1 + finalWins.filter((wins, j) => j !== i && wins >= finalWins[i]).length;
            assert(envelope.bestBound <= best && envelope.worstBound >= worst, 'scenario bounds contain every schedule-consistent finish including unresolved tiebreaks');
            if (envelope.standing === 'Top record secured') assert(worst <= race.slots);
            if (envelope.standing === 'Outside by record') assert(best > race.slots);
        });
    }
    console.log('PASS Studio playoff models: documented bracket links, conditional paths, median decisions, custom rules and schedule-checked scenario bounds');
    console.log('PASS Wire playoffs: verified bracket, explicit byes, original scores, safe ties and multiweek fallback, abort-safe scoped cache, conservative race and scenarios');
})().catch(error => { console.error(error); process.exitCode = 1; });
