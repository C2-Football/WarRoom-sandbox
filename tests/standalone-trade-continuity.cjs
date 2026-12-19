'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const source = file => readFileSync(resolve(__dirname, '..', file), 'utf8');
const jsx = code => babel.transform(code, { presets:['react'] }).code;
const page = source('trade-calculator.html');
const head = [...page.split('</head>')[0].matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const body = new vm.Script(jsx(page.split('<script type="text/babel">')[1].split('</script>')[0]));
const id = '1234567891011121314';
const other = '1234567891011121315';
const calc = 'trade-calculator.html?tool=trade&league=' + id + '&season=2026';
const base = 'https://sandbox.invalid/WarRoom-sandbox/';
const createElement = (type, props, ...children) => ({ type, props:props || {}, children:children.flat(Infinity) });
function setup(path = calc, { username = 'test', denied = false } = {}) {
    const redirects = [], replaced = [];
    const url = new URL(path, base);
    const ctx = vm.createContext({
        App:{}, URL, URLSearchParams, React:{ createElement },
        location:{ hostname:url.hostname, pathname:url.pathname, search:url.search, hash:url.hash,
            replace:target => redirects.push(target) },
        history:{ state:{tradeView:'analyzer'}, replaceState(state, _, path) { this.state = state; replaced.push(path); } },
        localStorage:{getItem(key) {
            if (denied) throw Error('Storage blocked');
            return key === 'od_auth_v1' ? JSON.stringify({ sleeperUsername:username }) : null;
        }},
    });
    ctx.window = ctx;
    for (const file of ['js/shared/entry-intent.js','js/shared/journey.js']) vm.runInContext(source(file), ctx);
    for (const code of head) vm.runInContext(code, ctx);
    const route = path => {
        const parsed = new URL(path, base);
        assert.equal(parsed.href.split(/[?#]/)[0], base + 'index.html');
        return JSON.parse(JSON.stringify(ctx.WR.Journey.parse(parsed.hash, parsed.search, 'dashboard')));
    };
    return { ctx, redirects, replaced, route };
}

test('Every calculator entry opens the scoped HQ workspace before any roster read or independent score', () => {
    for (const [query, view] of [
        ['', 'builder'], ['&view=builder', 'builder'], ['&view=desk', 'desk'],
        ['&view=analyzer&give=4150&receive=0', 'builder'], ['&view=unknown&return=https://bad.invalid', 'builder'],
        ['&view=AI%2Fother&player=private&stats=2024', 'builder'],
    ]) {
        const { ctx, redirects, route } = setup(calc + query);
        assert.equal(ctx.dhqForwarding, true);
        assert.equal(redirects.length, 1);
        assert.deepEqual(route(redirects[0]), {leagueId:id, tab:'trades', season:'2026', useStartView:false, context:{view}});
        assert.equal(redirects[0], 'index.html#league=' + id + '&season=2026&tab=trades&view=' + view);
        // No React, account client, model or fetch dependency may be touched.
        body.runInContext(ctx);
    }
    assert.doesNotMatch(page, /calcAcceptanceLikelihood|buyerTarget|renderTradeAnalyzer|calcPsychTaxes|tradeIds|BUYER_TARGET_LIKELIHOOD/);
});

test('Sign-in, invalid scope, chooser and provider-specific IDs remain under EntryIntent', () => {
    for (const opts of [{username:''},{denied:true}]) {
        const result = setup(calc + '&view=audit', opts);
        assert.deepEqual(result.redirects, ['index.html#league=' + id + '&season=2026&tab=trades']);
    }
    assert.deepEqual(setup('trade-calculator.html?tool=trade&league=../x&season=2026&view=dna').redirects,
        ['index.html?entry=trades&season=2026']);
    assert.deepEqual(setup('trade-calculator.html?leagueId=' + id + '&season=2025&username=other').redirects,
        ['index.html#league=' + id + '&season=2025&tab=trades']);
    assert.deepEqual(setup(calc.replace(id, 'mfl_108-22')).redirects,
        ['index.html#league=mfl_108-22&season=2026&tab=trades&view=builder']);
});

test('Explicit research round-trips without redirect loops or passing a private offer', () => {
    for (const view of ['audit', 'dna', 'ai', 'guide']) {
        const { ctx, redirects, route } = setup(calc + '&view=' + view + '&stats=2024&give=private');
        assert.deepEqual(redirects, []);
        const research = ctx.WR.TradeResearch;
        const link = research.link(other, '2025', view);
        assert.equal(link, 'trade-calculator.html?tool=trade&league=' + other + '&season=2025&stats=2024&view=' + view);
        assert.deepEqual(setup(link).redirects, []);
        assert.equal(route(research.workspace(other,'2025')).context.view, 'builder');
        assert.equal(route(research.workspace(other,'2025','desk')).context.view, 'desk');
    }
});

test('Research opens separately from the in-progress Builder, for supported Sleeper workspaces only', () => {
    const { ctx } = setup();
    const detail = source('js/league-detail.js');
    const start = detail.indexOf('{standardLeague && !loading && !workspaceOptions.spectator && !retainTeamSource');
    const snippet = detail.slice(start, detail.indexOf('{retainTeamSource && <div',start));
    const render = new vm.Script(jsx('<main>' + snippet + '</main>'));
    const links = changes => {
        Object.assign(ctx, { standardLeague:true, loading:false, workspaceOptions:{}, retainTeamSource:false,
            isSleeper:true, currentLeague:{league_id:id,season:'2026'}, viewTab:'trades', ...changes });
        return render.runInContext(ctx).children[0]?.children || [];
    };
    const draft = {local:{trades:{scope:'account',value:{give:['private'],receive:['1']}}}};
    ctx.history.state = draft;
    const [link] = links();
    assert.equal(link.props.href, calc + '&view=audit');
    assert.equal(link.props.target, '_blank');
    assert.equal(link.props.rel, 'noopener');
    assert.match(link.props['aria-label'], /Trade research.*new tab/);
    assert.equal(ctx.history.state, draft);
    ctx.location.pathname = '/dist-preview/index.html';
    assert.equal(links()[0].props.href, '../' + calc + '&view=audit');
    for (const changes of [{isSleeper:false},{standardLeague:false},{workspaceOptions:{spectator:true}},
        {loading:true},{retainTeamSource:true},{currentLeague:{league_id:id}}]) assert.equal(links(changes).length,0);
});

// Render the actual JSX and run each effect on dependency changes. The only
// network and account objects in this VM are these deterministic local fixtures.
async function mount(view, options = {}) {
    const run = setup(calc + '&view=' + view);
    const {ctx} = run;
    const rosters = [1,2].map(n => ({ roster_id:n, owner_id:'owner'+n, players:['qb'+n], starters:['qb'+n],
        settings:{wins:n,losses:0,fpts:150}, co_owners:n === 1 ? ['viewer'] : [] }));
    const league = {league_id:id, name:'Test League', season:'2026', status:'in_season',total_rosters:2,
        settings:{type:2,draft_rounds:3}, roster_positions:['QB','BN'], scoring_settings:{pass_td:4}};
    options.edit?.(league,rosters);
    const second = {...league, league_id:other, name:'Second League'};
    const players = Object.fromEntries([1,2].map(n => ['qb'+n,{ first_name:'QB',last_name:String(n),team:'BUF',position:'QB'}]));
    const users = rosters.map(r => ({user_id:r.owner_id, display_name:'Manager', metadata:{team_name:'Team '+r.roster_id}}));
    const requests = [], saved = [], asked = [], notes = [], history = options.history || [];
    let account = 'acct', pro = options.pro !== false;
    Object.assign(ctx, {
        console:{error(e){throw e;},warn(){},log(){}},
        document:{ getElementById:() => ({}) },
        fetch: async url => {
            const target = new URL(url);
            assert.equal(target.origin,'https://api.sleeper.app');
            const path = target.pathname.replace('/v1/','');
            requests.push(path);
            const json = {
                'user/test':{user_id:'viewer'},
                'user/viewer/leagues/nfl/2026':options.missing ? [second] : [second,league],
                'user/viewer/leagues/nfl/2025':[{...second,season:'2025'}],
                'players/nfl':players, 'stats/nfl/regular/2026':{qb1:{points:119,ppg:17}},
                ['league/'+id]:options.mismatch ? second : league, ['league/'+other]:second,
            };
            let response = json[path];
            if (path.endsWith('/rosters')) response = rosters;
            if (path.endsWith('/users')) response = users;
            if (path.endsWith('/traded_picks')) response = options.noPicks ? null : [];
            if (response === undefined) throw Error('Unmocked fixture '+path);
            return { ok:true, json:async () => structuredClone(response) };
        },
        OD:{
            getCurrentUserId:() => account, loadDNA:async () => ({owner2:'STALWART'}),
            leagueNoteKey: options.noteKey, saveDNA:(...args) => notes.push(args),
            callAI:async request => { asked.push(request); return options.respond ? options.respond() : {analysis:'**Scouted**'}; },
            loadAIHistory:async key => key === id ? history.slice() : [],
            saveAIAnalysis:async (...row) => { saved.push(row); return options.noSave ? null : 1; },
        },
        DraftHistory:options.drafts, wrIsPro:() => pro, Sleeper:{fetchNflState:async () => ({week:12,season:'2026'})},
        calcFantasyPts:{observed:data => data},
    });
    if (options.readKey) ctx.localStorage.getItem = options.readKey;
    for (const file of ['reconai-shared/trade-engine.js','reconai-shared/team-assess.js','js/utils/team-comparison.js',
        'js/league-skin.js','js/shared/waiver-roster-read.js','js/shared/league-live-scores.js','js/shared/faab-policy.js','js/shared/chopped.js','js/shared/owner-scouting.js','js/shared/wr-ai-context.js']) {
        vm.runInContext(source(file), ctx, {filename:file});
    }
    ctx.App.TeamComparison.readDraftProgress = async () => ({inventory:{draftId:'d',season:2026,rounds:3,phase:'complete',consumed:[]},status:'ready'});
    ctx.App.PlayerValue = { hydrateStandalone:async () => {}, quote:pid => ({value:pid === 'qb1' ? 4150 : null}) };
    ctx.App.StartSit = { optimalLineupWeekly:pool => ({ complete:!!pool[0]?.pts,total:pool[0]?.pts }) };
    let component, cursor, dirty = true, tree;
    const hooks = [], effects = [];
    Object.assign(ctx.React, {
        Fragment:'fragment',
        useState(initial) {
            const i = cursor++;
            if (!(i in hooks)) hooks[i] = initial;
            return [hooks[i], next => {
                const value = typeof next === 'function' ? next(hooks[i]) : next;
                if (!Object.is(hooks[i],value)) { hooks[i] = value; dirty = true; }
            }];
        },
        useMemo:fn => fn(),
        useRef:initial => hooks[cursor++] ||= {current:initial},
        useEffect(fn,deps) {
            const i = cursor++, prev = hooks[i];
            if (!prev || deps.some((x,n) => x !== prev.deps[n])) {
                effects.push(() => { prev?.cleanup?.(); hooks[i] = {deps,cleanup:fn()}; });
            }
        },
    });
    ctx.ReactDOM = {createRoot:() => ({ render(node) { component = node.type; } })};
    body.runInContext(ctx);
    const flatten = node => {
        if (!node || typeof node !== 'object') return [];
        if (typeof node.type === 'function') return flatten(node.type(node.props));
        return [node,...node.children.flatMap(flatten)];
    };
    async function flush() {
        for (let n=0; n<20; ++n) {
            await new Promise(setImmediate);
            if (!dirty) return;
            cursor = 0;
            dirty = false;
            tree = flatten(component());
            effects.splice(0).forEach(run => run());
        }
        assert.fail('Render did not settle');
    }
    await flush();
    const find = label => tree.find(node => node.props['aria-label'] === label || node.children.includes(label));
    const action = async (label, value) => {
        const node = find(label);
        assert.ok(node, 'Missing control '+label);
        assert.ok(!node.props.disabled);
        if (value == null) await node.props.onClick({currentTarget:{focus() {}}});
        else node.props.onChange({target:{value}});
        await flush();
    };
    return { ...run, find, action, flush, asked, saved, requests, tree:() => tree,
        notes, account:value => {account=value;}, pro:value => {pro=value;} };
}

test('Roster audit uses active league scoring, incomplete samples and scoped Builder and Finder links', async () => {
    const page = await mount('audit',{noPicks:true});
    assert.equal(page.ctx.S.currentLeagueId,id);
    assert.equal(page.ctx.S.myRosterId,1);
    assert.ok(page.find('Draft picks unavailable'));
    assert.ok(page.find(17));
    assert.equal(page.tree().filter(node => node.type === 'a').length,3);
    for (const [label, view] of [['Trade Builder','builder'],['Trade Finder','desk']]) {
        assert.equal(page.route(page.find(label).props.href).context.view,view);
        assert.equal(page.route(page.find(label).props.href).leagueId,id);
    }
    await page.action('Metrics');
    assert.ok(page.find('Tier by health'));
    assert.ok(page.replaced.at(-1).endsWith('&view=guide'));
    await page.action('Owner DNA');
    assert.ok(page.find('The Stalwart'));
    await page.action('League',other);
    assert.equal(page.ctx.S.currentLeagueId,other);
    assert.equal(page.route(page.find('Trade Builder').props.href).leagueId,other);
    assert.equal(page.replaced.at(-1),calc.replace(id,other)+'&view=dna');
    await page.action('Season','2025');
    assert.ok(page.find('Choose league'));
    assert.equal(page.find('Trade Builder'),undefined);
    assert.equal(page.requests.at(-1),'user/viewer/leagues/nfl/2025');
});

test('Unknown and mismatched leagues go back to HQ instead of silently loading the first team', async () => {
    for (const options of [{missing:true},{mismatch:true}]) {
        const page = await mount('audit',options);
        assert.deepEqual(page.redirects,['index.html#league='+id+'&season=2026&tab=trades&view=builder']);
        assert.equal(page.ctx.S,undefined);
        assert.equal(page.find('Trade Builder'),undefined);
        if (options.missing) assert.equal(page.requests.length,2);
    }
});

test('Scout carries the same transaction constraints as the Builder for each roster', async () => {
    for (const [reason, edit, mine, theirs] of [
        ['open', () => {}, true,true],
        ['deadline', l => l.settings.trade_deadline = 11, false,false],
        ['deadline week', l => l.settings.trade_deadline = 12, true,true],
        ['season complete', l => l.status = 'complete',false,false],
        ['disabled', l => l.settings.trades_enabled = 'false',false,false],
        ['own lock', (_,r) => r[0].locked = 1,false,false],
        ['other lock', (_,r) => r[1].settings.locked = 'true',true,false],
    ]) {
        const page = await mount('ai',{edit});
        await page.action('Analyze league');
        const [{context}] = page.asked;
        assert.equal(context.leagueId,id,reason);
        assert.equal(context.decisionContext.canTrade,mine,reason);
        assert.equal(context.teams[0].canTrade,mine,reason);
        assert.equal(context.teams[1].canTrade,theirs,reason);
        assert.equal(context.teams[0].isMyTeam,true,reason);
        assert.equal(context.teams[1].weeklyPts,null,reason);
        if (!theirs) assert.equal(context.teams[1].posture,null,reason);
        assert.equal(context.researchOnly,true);
        assert.ok(!page.find('Trade Partners'));
        await page.action('Team');
        await page.action('Scouting team','2');
        await page.action('Analyze team');
        const detail = page.asked.at(-1);
        assert.equal(detail.type,'chat');
        assert.equal(detail.context.team.canTrade,theirs,reason);
        assert.equal(detail.context.team.rosterId,2,reason);
        assert.match(detail.context.question,/Do not recommend trades/);
        assert.ok(page.tree().some(n => n.props.dangerouslySetInnerHTML?.__html.includes('Scouted')));
        assert.equal(page.saved.at(-1)[0],id);
    }
});

test('Stale analyses and private errors never leak into the next account or league', async () => {
    for (const scope of ['league','account','tier']) {
        let finish;
        const page = await mount('ai', {respond:() => new Promise(resolve => { finish = resolve; })});
        const pending = page.find('Analyze league').props.onClick();
        await page.flush();
        assert.ok(page.find('Analyzing…'));
        if (scope === 'league') await page.action('League',other);
        if (scope === 'account') page.account('next');
        if (scope === 'tier') page.pro(false);
        finish({analysis:'Stale'});
        await pending;
        await page.flush();
        assert.equal(page.saved.length,0);
        assert.ok(!page.tree().some(n => n.props.dangerouslySetInnerHTML));
    }
    const failed = await mount('ai',{respond:async () => { throw Error('PRIVATE'); }});
    await failed.action('Analyze league');
    assert.ok(failed.find('Analysis unavailable. Try again.'));
    assert.equal(failed.saved.length,0);
});

test('A dated historical report remains readable, escaped and distinct from live advice', async () => {
    const history = [{id:4,type:'partners',created_at:'2025-12-12',context_summary:'Prior season',analysis:'<img src=bad>'}];
    const page = await mount('ai',{history});
    const item = page.tree().find(n => n.props.className === 'ai-history-item');
    item.props.onClick();
    await page.flush();
    assert.ok(page.tree().some(n => n.children.some(c => typeof c === 'string' && /^Saved .*Prior season/.test(c))));
    assert.ok(page.tree().some(n => n.props.dangerouslySetInnerHTML?.__html === '&lt;img src=bad&gt;'));
    assert.equal(page.asked.length,0);
    await page.action('League',other);
    assert.ok(!page.find('Prior season'));
    const locked = await mount('ai',{history,pro:false});
    assert.ok(locked.find('Unlock with Pro'));
    assert.ok(!locked.find('Prior season') && !locked.find('Analyze league'));
    assert.ok(locked.find('Trade Builder'));
});

test('Roster details expose keyboard dismissal and a verified $0 FAAB balance', async () => {
    const page = await mount('audit',{edit(league,rosters) {
        league.settings.waiver_budget = 100;
        rosters[0].settings.waiver_budget_used = 100;
    }});
    assert.ok(page.find('$0 of $100 left'));
    const control = 'Roster details for Team 2';
    assert.equal(page.find(control).type,'button');
    await page.action(control);
    assert.equal(page.find(control).props['aria-expanded'],true);
    const detail = page.tree().find(n => n.props.id === 'audit-detail');
    detail.props.onKeyDown({key:'Escape'});
    await page.flush();
    assert.equal(page.find(control).props['aria-expanded'],false);
    await page.tree().find(n => n.props['aria-haspopup'] === 'dialog').props.onClick();
    await page.flush();
    assert.ok(page.tree().find(n => n.type === 'dialog'));
    await page.action('Close elite players');
    assert.ok(!page.tree().find(n => n.type === 'dialog'));
});

test('Owner profiles never read unscoped logs or save into a changed account', async () => {
    for (const scoped of [true,false]) {
        const keys = [];
        const page = await mount('dna',{
            noteKey:scoped ? (kind,lid) => ['acct',kind,lid].join(':') : undefined,
            readKey(key) {
                if (key === 'od_auth_v1') return JSON.stringify({sleeperUsername:'test'});
                keys.push(key);
                return JSON.stringify(Array(4).fill({theirOwnerId:'owner2',type:'REJECTED'}));
            },
        });
        assert.deepEqual(keys, scoped ? ['acct:grudges:'+id] : []);
        const selector = page.find('Owner DNA for Team 2');
        assert.ok(selector);
        await page.action('Owner DNA for Team 2','ACCEPTOR');
        assert.equal(page.notes[0][0],id);
        assert.equal(page.notes[0][1].owner2,'ACCEPTOR');
        page.account('different');
        selector.props.onChange({target:{value:'NONE'}});
        assert.equal(page.notes.length,1);
    }
});

test('A previous draft sync cannot populate the newly selected league', async () => {
    let finish;
    const page = await mount('dna',{drafts:{loadDraftDNA:() => ({}), syncDraftDNA:async () => ({})}});
    page.ctx.DraftHistory.syncDraftDNA = key => key === id ? new Promise(r => {finish=r;}) : Promise.resolve({});
    const pending = page.find('Sync draft history (3 seasons)').props.onClick();
    await page.action('League',other);
    finish({owner2:{label:'Stale draft'}});
    await pending;
    await page.flush();
    assert.ok(!page.find('Stale draft') && !page.find('✓ 1 profiles updated'));
});

test('A completed AI read survives a failed save without claiming success', async () => {
    const page = await mount('ai',{noSave:true});
    await page.action('Analyze league');
    assert.ok(page.find('Analysis could not be saved.'));
    assert.ok(page.tree().find(n => n.props.dangerouslySetInnerHTML?.__html.includes('Scouted')));
});

test('Chopped stays in its own competition workspace', async () => {
    const page = await mount('audit',{edit:league => {league.settings.type=3;}});
    assert.ok(!page.find('Trade Builder') && !page.find('Trade Finder'));
    const link = page.tree().find(n => n.type === 'a');
    assert.equal(page.route(link.props.href).tab,'central');
});

test('Unverified league snapshots never produce rankings, quoted deals or Scout requests', async () => {
    for (const [edit,reason] of [
        [l=>{l.total_rosters=3;},'Complete league rosters and team count are required to verify ownership.'],
        [(_,r)=>{r[1].players.push('qb1');},'Player ownership conflicts across league rosters.'],
        [(_,r)=>{r[0].league_id='unrelated';},'Cannot verify league rosters.'],
        [(_,r)=>{r[0].season='2024';},'Cannot verify league rosters.'],
        [(_,r)=>{r[0].players.push('qb1');},'Cannot verify league rosters.'],
    ]) {
        const page=await mount('audit',{edit});
        assert.ok(page.find(reason),reason);
        assert.ok(!page.find('Roster details for Team 2') && !page.find('Analyze league'));
        assert.equal(page.asked.length,0);
    }
});

test('Research keeps ungraded teams neutral in the audit, DNA and Scout',async()=>{
    const audit=await mount('audit');
    assert.ok(audit.find('Scoring only'));
    assert.ok(audit.find('Ungraded'));
    assert.ok(!audit.tree().some(n=>n.props.className==='panic-row'));
    assert.ok(!audit.tree().some(n=>n.props.className==='score-bar-fill'));
    const dna=await mount('dna');
    assert.ok(dna.find('Ungraded'));
    assert.ok(!dna.tree().some(n=>n.props.className==='posture-badge'));
    const scout=await mount('ai');
    await scout.action('Analyze league');
    const teams=scout.asked[0].context.teams;
    assert.equal(teams[0].healthBasis,'scoring-only');
    assert.equal(teams[1].healthBasis,'unavailable');
    for (const t of teams) for (const key of ['healthScore','tier','window','panic','posture']) assert.equal(t[key],null,key);
});

test('Depth dots agree with qualifying counts and elite rows retain both owners of a single player ID',()=>{
    const ctx=vm.createContext({React:{createElement},TC_POS_ORDER:{QB:0},normPos:pos=>pos});
    vm.runInContext(jsx(page.slice(page.indexOf('function posColor('),page.indexOf('function PanicMeter('))),ctx);
    const ids=['one','two','three','four','five','six'];
    const players=Object.fromEntries(ids.map(id=>[id,{position:'QB',full_name:id}]));
    const stats=Object.fromEntries(ids.map((id,index)=>[id,{seasonTotal:100-index}]));
    const elite=ctx.elitePlayers([{rosterId:1,ownerName:'A',posGroups:{QB:ids}},{rosterId:2,ownerName:'B',posGroups:{QB:['one']}}],stats,players);
    assert.deepEqual(Array.from(elite,p=>p.id),ids.slice(0,5));
    assert.deepEqual(Array.from(elite[0].owners.values()),['A','B']);
    const data={status:'thin',measured:true,nflStarters:2,minQuality:3,required:2,dedicated:1,sortedIds:ids,nflStarterIds:ids.slice(0,2)};
    for (const detail of [null,players]) {
        const row=ctx.DepthRow({pos:'QB',assessment:data,players:detail}).children[0];
        assert.equal(row.children[2].children[0],'2/3');
        assert.match(row.props.title,/1 fixed \+ 1 flex.*depth target 3/);
        assert.deepEqual(row.children[1].children.map(dot=>dot.props.className),['dot dot-filled','dot dot-filled','dot dot-deficit']);
    }
    assert.equal(ctx.DepthRow({pos:'QB',assessment:{...data,minQuality:0}}),null);
});
