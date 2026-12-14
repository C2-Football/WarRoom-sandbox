'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const context = { AbortController, Date, Intl, setTimeout, clearTimeout, App: { NflContext: { endpoint: () => '/api/nfl-scoreboard', parseScores: d => d.events } } };
vm.createContext(context); vm.runInContext(fs.readFileSync('js/shared/league-wire-nfl.js', 'utf8'), context);
const api = context.WrWireNfl;
const game = { id: '401772510', season: '2025', week: 1, seasontype: 2, kickoff: '2025-09-05T00:20Z', home: 'PHI', away: 'DAL', homeName: 'Philadelphia Eagles', awayName: 'Dallas Cowboys', homeScore: 24, awayScore: 20, completed: true, state: 'post', shortDetail: 'Final', homePeriods: [7, 14, 3, 0].map((value, i) => ({ period: i + 1, value })), awayPeriods: [7, 13, 0, 0].map((value, i) => ({ period: i + 1, value })) };
// Fields and nonzero lines independently checked against public ESPN/Sleeper
// game 401772510 (2025 opener). Missing keys remain missing in the fixture.
const athlete = (id, displayName, stats) => ({ athlete: { id, displayName }, stats });
const summary = { header: { id: game.id, competitions: [{ status: { type: { completed: true, state: 'post', shortDetail: 'Final' } }, competitors: [{ id: '21', homeAway: 'home', score: '24', team: { id: '21', abbreviation: 'PHI', displayName: game.homeName } }, { id: '6', homeAway: 'away', score: '20', team: { id: '6', abbreviation: 'DAL', displayName: game.awayName } }] }] }, boxscore: { players: [
    { team: { id: '21' }, statistics: [{ name: 'rushing', keys: ['rushingAttempts', 'rushingYards', 'rushingTouchdowns'], labels: ['CAR', 'YDS', 'TD'], descriptions: ['Carries', 'Rushing yards', 'Touchdowns'], athletes: [athlete('4040715', 'Jalen Hurts', ['14', '62', '2'])] }] },
    { team: { id: '6' }, statistics: [{ name: 'receiving', keys: ['receptions', 'receivingYards', 'receivingTouchdowns', 'receivingTargets'], labels: ['REC', 'YDS', 'TD', 'TGTS'], athletes: [athlete('4241389', 'CeeDee Lamb', ['7', '110', '0', '13'])] }] },
] } };
const player = (id, first, last, team, opponent, stats) => ({ category: 'stat', date: '2025-09-04', week: 1, season: '2025', season_type: 'regular', team, opponent, game_id: '202510126', player_id: id, player: { first_name: first, last_name: last, position: 'QB', team: 'NYJ' }, stats });
const rows = [player('6904', 'Jalen', 'Hurts', 'PHI', 'DAL', { pass_att: 23, pass_cmp: 19, pass_yd: 152, rush_att: 14, rush_yd: 62, rush_td: 2 }), player('6786', 'CeeDee', 'Lamb', 'DAL', 'PHI', { rec: 7, rec_tgt: 13, rec_yd: 110 })];
const clone = value => JSON.parse(JSON.stringify(value));
const box = api.parseSummary(summary, game);
assert.equal(box.teams[0].abbr, 'DAL');
assert.equal(box.teams[0].groups[0].players[0].stats.receivingTouchdowns, '0');
assert.match(api.recap(game, box).spotlight.join(' '), /Jalen Hurts ran for 62 yards and 2 touchdowns on 14 carries/);
assert.match(api.recap(game, box).spotlight.join(' '), /7 passes for 110 yards on 13 targets/);
const missing = clone(summary); missing.boxscore.players[0].statistics[0].athletes[0].stats = ['14', '62'];
assert.equal(api.parseSummary(missing, game).teams[1].groups[0].players[0].values[2], null);
assert.throws(() => api.parseSummary(summary, { ...game, id: '401772511' }), /unavailable/);
assert.throws(() => api.parseSummary(summary, { ...game, away: 'NYG' }), /does not match/);
const duplicate = clone(summary); duplicate.boxscore.players.push(duplicate.boxscore.players[0]);
assert.throws(() => api.parseSummary(duplicate, game), /duplicate teams/);
const sleeper = api.parseSleeper(rows, game);
assert.equal(sleeper.statsSource, 'Sleeper');
assert.equal(sleeper.teams[1].abbr, 'PHI', 'original game team overrides current player team');
assert.equal(sleeper.teams[0].groups.find(g => g.id === 'receiving').players[0].stats.receivingTouchdowns, null, 'omitted zero values are unavailable, never invented');
assert.equal(sleeper.teams[0].groups.find(g => g.id === 'passing').players.length, 0);
assert.throws(() => api.parseSleeper(rows, { ...game, week: 2 }), /matched/);
assert.throws(() => api.parseSleeper(rows, { ...game, season: '2026' }), /matched/);
assert.throws(() => api.parseSleeper(rows, { ...game, seasontype: 3 }), /matched/);
assert.throws(() => api.parseSleeper(rows, { ...game, kickoff: '2025-09-12T00:20Z' }), /matched/);
assert.throws(() => api.parseSleeper(rows.slice(0, 1), game), /both teams/);
assert.throws(() => api.parseSleeper([...rows, { ...rows[0], game_id: 'other' }], game), /matched/);
assert.throws(() => api.parseSleeper([...rows, { ...rows[0], stats: { pass_yd: 900 } }], game), /Conflicting/);
assert.equal(api.recap({ ...game, completed: false }).headline, '');
assert.equal(api.recap({ ...game, homeScore: null }).headline, '');
assert.match(api.recap({ ...game, homeScore: 20 }).headline, /20–20 tie/);
assert.equal(api.recap({ ...game, homeScore: 20 }).body, '');
const comeback = { ...game, homeScore: 24, awayScore: 17, homePeriods: [0, 0, 7, 17].map((value, i) => ({ value, period: i + 1 })), awayPeriods: [7, 3, 7, 0].map((value, i) => ({ value, period: i + 1 })) };
assert.match(api.recap(comeback).body, /10-point deficit after three quarters/);
assert.equal(api.recap({ ...comeback, homeScore: 25 }).body, '', 'incomplete or inconsistent quarter totals cannot support a swing');
assert.equal(api.recap({ ...comeback, homePeriods: comeback.homePeriods.slice(1) }).body, '');
assert.equal(api.recap({ ...game, homeScore: 25 }, box).spotlight.length, 0, 'mismatched score snapshots never enrich the result');

(async () => {
    let calls = 0, time = 100000;
    const fetcher = async (url, options) => { calls++; assert.equal(options.credentials, 'omit'); return { ok: true, json: async () => url.includes('api.sleeper.com') ? rows : summary }; };
    const a = await api.loadBoxScore({ game, fetcher, now: () => time });
    assert.equal(a.statsSource, 'Sleeper'); assert.equal(calls, 1);
    time += 10; const b = await api.loadBoxScore({ game, fetcher, now: () => time });
    assert.equal(calls, 1); assert.equal(b.checkedAt, a.checkedAt, 'cached reads retain actual request timestamp');
    await api.loadBoxScore({ game, fetcher, force: true, now: () => time }); assert.equal(calls, 2);
    const fallback = await api.loadBoxScore({ game, fetcher: async url => ({ ok: true, json: async () => url.includes('api.sleeper.com') ? [] : summary }) });
    assert.equal(fallback.statsSource, 'ESPN');
    await assert.rejects(api.loadBoxScore({ game, fetcher: async () => ({ ok: true, json: async () => ({ events: [] }) }) }), /unavailable/);
    await assert.rejects(api.loadBoxScore({ game: { ...game, id: 'bad' }, fetcher }), /verified game ID/);
    let finish, abortCalls = 0; const controller = new AbortController();
    const slow = () => { abortCalls++; return new Promise(resolve => { finish = () => resolve({ ok: true, json: async () => rows }); }); };
    const pending = api.loadBoxScore({ game, fetcher: slow, signal: controller.signal }); controller.abort(); finish();
    await assert.rejects(pending, { name: 'AbortError' });
    const next = api.loadBoxScore({ game, fetcher: slow }); finish(); await next;
    assert.equal(abortCalls, 2, 'aborted response did not poison cache');
    const week = await api.loadWeek({ phase: { season: '2025', week: 1, seasontype: 2 }, now: () => time, fetcher: async () => ({ ok: true, json: async () => ({ events: [game] }) }) });
    assert.equal(week.updatedAt, null, 'checking an old relay does not imply upstream scores just updated');
    assert.equal(week.checkedAt, time);
    assert.equal(week.completionVerified, false, 'displayable games without raw schedule scope cannot advance an edition');
    await assert.rejects(api.loadWeek({ phase: { season: '2025', week: 0, seasontype: 2 }, fetcher }), /week could not be verified/);

    const evidence = { AbortController, Date, setTimeout, clearTimeout, App: {} };
    vm.createContext(evidence);
    for (const file of ['nfl-context', 'league-wire-nfl']) vm.runInContext(fs.readFileSync(`js/shared/${file}.js`, 'utf8'), evidence);
    const phase = { season: '2026', week: 3, seasontype: 2 };
    const finalStatus = { type: { completed: true, state: 'post', name: 'STATUS_FINAL' } };
    const event = (id, teams, date) => ({ id, date, season: { year: 2026, type: 2 }, week: { number: 3 }, status: clone(finalStatus), competitions: [{ id, date, status: clone(finalStatus), competitors: teams.map(([teamId, abbreviation], i) => ({ id: teamId, homeAway: i ? 'away' : 'home', score: i ? '0' : '21', team: { id: teamId, abbreviation } })) }] });
    // Public Week 3 event IDs and opponents, synthetic times and scores.
    const fixtures = '401872948:1-ATL@9-GB 401872949:29-CAR@5-CLE 401872950:4-CIN@23-PIT 401872951:34-HOU@11-IND 401872952:12-KC@15-MIA 401872953:24-LAC@2-BUF 401872954:20-NYJ@8-DET 401872955:26-SEA@28-WAS 401872956:10-TEN@19-NYG 401872957:17-NE@30-JAX 401872958:22-ARI@25-SF 401872959:16-MIN@27-TB 401872960:33-BAL@6-DAL 401872961:13-LV@18-NO 401872962:14-LAR@7-DEN 401872963:21-PHI@3-CHI';
    const schedule = { season: { year: 2026, type: 2 }, week: { number: 3 }, events: fixtures.split(' ').map((row, i) => {
        const [id, away, home] = row.split(/[:@]/);
        return event(id, [home.split('-'), away.split('-')], i === 0 ? '2026-09-25T00:15Z' : '2026-09-29T00:30Z');
    }) };
    const after = Date.parse('2026-09-29T06:00Z'), before = Date.parse('2026-09-23T09:00Z');
    const check = async (data, when = after) => evidence.WrWireNfl.loadWeek({ phase, now: () => when, fetcher: async () => ({ ok: true, json: async () => data }) });
    const verify = async data => (await check(data)).completionVerified;
    assert.equal(await verify(schedule), true, 'the complete final slate permits rollover, including zero scores');
    assert.equal(await verify({ ...schedule, events: [...schedule.events].reverse() }), true);
    assert.equal((await check(schedule, before)).completionVerified, false, 'a future kickoff cannot be final');
    const archiveTime = Date.parse('2026-10-05T06:00Z');
    const archived = await check({...schedule,_wire:{fetchedAt:'2026-10-05T04:00Z'}},archiveTime);
    assert.equal(archived.completionVerified,false,'two-hour cached evidence never advances the current edition');
    assert.equal(archived.historicalFinalVerified,true,'the same complete slate can verify kickoff for past forecasts');
    assert.equal((await check({...schedule,_wire:{fetchedAt:'2026-10-05T02:00Z'}},archiveTime)).historicalFinalVerified,false);
    assert.equal((await check({...schedule,_wire:{fetchedAt:'2026-09-29T04:00Z'}})).historicalFinalVerified,false);
    assert.equal((await check({...schedule,events:schedule.events.slice(1)},archiveTime)).historicalFinalVerified,false);
    assert.equal(week.historicalFinalVerified,false,'a prior season without a verified fixture manifest stays held');
    const future = clone(schedule), scheduledStatus = { type: { completed: false, state: 'pre', name: 'STATUS_SCHEDULED' } };
    future.events.forEach(e => {
        e.status = e.competitions[0].status = scheduledStatus;
        e.competitions[0].competitors.forEach(c => { c.score = '0'; });
    });
    assert.equal((await check(future, before)).firstKickoff, Date.parse(future.events[0].date));
    assert.equal((await check(future, after)).firstKickoff, null);
    assert.equal((await check(future,archiveTime)).historicalFinalVerified,false);
    assert.equal((await check({ ...future, events: future.events.slice(1) }, before)).firstKickoff, null);
    assert.equal((await check({ ...future, events: future.events.slice(1) }, before)).fixturesVerified, false);
    future.events[0].competitions[0].timeValid = false;
    assert.equal((await check(future, before)).firstKickoff, null);
    for (const [label, mutate] of [
        ['one omitted game', d => d.events.pop()],
        ['one final returned', d => d.events.splice(1)],
        ['different fixture ID', d => { d.events[0].id = d.events[0].competitions[0].id = '401872499'; }],
        ['same teams, changed opponents', d => { const a = d.events[0].competitions[0], b = d.events[1].competitions[0]; [a.competitors[0],b.competitors[0]] = [b.competitors[0],a.competitors[0]]; }],
        ['changed team ID', d => { const c = d.events[1].competitions[0].competitors[1]; c.id = c.team.id = '9000'; }],
        ['conflicting kickoffs', d => { d.events[0].date = '2026-09-25T00:17Z'; }],
        ['out-of-week kickoff', d => { d.events[0].date = d.events[0].competitions[0].date = '2025-09-25T00:17Z'; }],
        ['stale relay', d => { d._wire = { fetchedAt: '2026-09-28T11:00Z' }; }],
        ['future relay', d => { d._wire = { fetchedAt: '2026-10-11T11:00Z' }; }],
        ['empty schedule', d => { d.events = []; }],
        ['unfinished second game', d => { d.events[1].competitions[0].status.type = { completed: false, state: 'in', name: 'STATUS_IN_PROGRESS' }; }],
        ['future game', d => { d.events[1].competitions[0].status.type = { completed: false, state: 'pre', name: 'STATUS_SCHEDULED' }; }],
        ['postponed final flag', d => { d.events[1].competitions[0].status.type.name = 'STATUS_POSTPONED'; }],
        ['canceled final flag', d => { d.events[1].status.type.name = 'STATUS_CANCELED'; }],
        ['suspended final flag', d => { d.events[1].status.type.name = 'STATUS_SUSPENDED'; }],
        ['delayed final flag', d => { d.events[1].status.type.name = 'STATUS_DELAYED'; }],
        ['truthy nonboolean completion', d => { d.events[1].competitions[0].status.type.completed = 'true'; }],
        ['wrong response year', d => { d.season.year = 2025; }],
        ['wrong response week', d => { d.week.number = 2; }],
        ['wrong response phase', d => { d.season.type = 1; }],
        ['malformed response scope', d => { d.week.number = [3]; }],
        ['missing response scope', d => { delete d.week; }],
        ['wrong event year', d => { d.events[1].season.year = 2025; }],
        ['wrong event week', d => { d.events[1].week.number = 2; }],
        ['wrong event phase', d => { d.events[1].season.type = 3; }],
        ['duplicate event', d => { d.events[1] = clone(d.events[0]); }],
        ['malformed event ID', d => { d.events[1].id = [d.events[1].id]; }],
        ['mismatched competition', d => { d.events[1].competitions[0].id = '401879999'; }],
        ['duplicate team', d => { d.events[1].competitions[0].competitors[1] = clone(d.events[0].competitions[0].competitors[1]); }],
        ['duplicated home designation', d => { d.events[1].competitions[0].competitors[1].homeAway = 'home'; }],
        ['dropped malformed game', d => { delete d.events[1].competitions[0].competitors[1].team.abbreviation; }],
        ['unknown team', d => { d.events[1].competitions[0].competitors[1].team.abbreviation = 'BAD'; }],
        ['missing score', d => { delete d.events[1].competitions[0].competitors[1].score; }],
        ['boolean score', d => { d.events[1].competitions[0].competitors[1].score = false; }],
        ['malformed score', d => { d.events[1].competitions[0].competitors[1].score = [0]; }],
        ['negative NFL score', d => { d.events[1].competitions[0].competitors[1].score = '-1'; }],
    ]) { const data = clone(schedule); mutate(data); assert.equal(await verify(data), false, label + ' cannot advance an edition'); }
    const tie = clone(schedule); tie.events[1].competitions[0].competitors.forEach(team => { team.score = '21'; });
    assert.equal(await verify(tie), true, 'a final tied game is complete');
    let source = clone(schedule), checks = 0, clock = after;
    const reusableFetcher = async () => { checks++; return { ok: true, json: async () => clone(source) }; };
    const initial = await evidence.WrWireNfl.loadWeek({ phase, fetcher: reusableFetcher, now: () => clock });
    source.events[0].competitions[0].competitors[0].score = '24'; clock += 1000;
    const cached = await evidence.WrWireNfl.loadWeek({ phase, fetcher: reusableFetcher, now: () => clock });
    assert.equal(cached.games[0].homeScore, 21); assert.equal(cached.checkedAt, initial.checkedAt); assert.equal(checks, 1);
    const corrected = await evidence.WrWireNfl.loadWeek({ phase, fetcher: reusableFetcher, now: () => clock, force: true });
    assert.equal(corrected.games[0].homeScore, 24); assert.equal(corrected.completionVerified, true); assert.equal(checks, 2, 'refresh picks up corrections without waiting for the client cache');
    source = { error: 'Synthetic outage' };
    await assert.rejects(evidence.WrWireNfl.loadWeek({ phase, fetcher: reusableFetcher, now: () => clock, force: true }));
    source = clone(schedule); source.events.pop();
    const partial = await evidence.WrWireNfl.loadWeek({ phase, fetcher: reusableFetcher, now: () => clock });
    assert.equal(partial.completionVerified, false, 'an outage followed by a partial feed cannot resurrect a previous final');
    console.log('PASS NFL reporting: verified event/team/date/phase joins, original player teams, missing/zero stats, substantive recaps, lazy caching, cancellation, retry and source freshness');
})().catch(error => { console.error(error); process.exitCode = 1; });
