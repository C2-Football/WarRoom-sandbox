'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/security-ts-loader.cjs');
require('../js/shared/league-live-scores.js');
require('../js/shared/league-wire-journal.js');
require('../js/shared/league-wire-updates.js');
const {statusStories,attach}=globalThis.WrWireUpdates;
const {meetings}=globalThis.WrWireStories;
const now=Date.parse('2026-12-14T15:51:00Z');
const at=now-120*60000;
function fixture(score=-0.2) {
    const rosters=['a','b'].map((owner_id,i)=>({owner_id,roster_id:i+1,league_id:'123',players:[String(i+1)]}));
    const rows=rosters.map(({roster_id,players},i)=>({roster_id,players,matchup_id:1,points:i?1:score,
        starters:players,starters_points:[i?1:score],players_points:{[players[0]]:i?1:score}}));
    return {now,league:{league_id:'123',season:'2026',users:[{user_id:'a',display_name:'Owls'}],rosters:structuredClone(rosters),
        settings:{playoff_week_start:15,last_scored_leg:1}},rosters,throughWeek:1,weeks:[{week:1,rows}],
        players:{1:{full_name:'A One',player_id:'1',espn_id:105,team:'WAS',injury_status:'Out'}},
        feed:{phase:2,asOf:now,season:2026,source:'ESPN',rows:[{id:'105',name:'A One',team:'WSH',status:'Out',at}]}};
}
test('The relay projects only dated attributable facts and revokes cleared, stale or conflicting reports',async()=>{
    const {injuryFeed}=await import('../supabase/functions/_shared/wire-status.mjs');
    const item={id:'17',date:new Date(at).toISOString(),status:'Out',type:{name:'INJURY_STATUS_OUT'},longComment:'Exclude this',
        athlete:{displayName:'A One',team:{id:'28',abbreviation:'WSH'},
            links:[{rel:['playercard'],href:'https://www.espn.com/nfl/player/_/id/105/a-one'}]}};
    const raw=(...injuries)=>({timestamp:new Date(now).toISOString(),status:'success',season:{year:2026,type:2},injuries:[{id:'28',injuries}]});
    assert.deepEqual(injuryFeed(raw(item)),fixture().feed);
    assert.throws(()=>injuryFeed({...raw(item),timestamp:'yesterday'}));
    const active={...item,status:'Active',type:{name:'INJURY_STATUS_ACTIVE'}};
    for (const invalid of [raw(active,item),raw(item,{...active,date:new Date(now).toISOString()}),
        raw({...item,date:new Date(now-49*3600000).toISOString()}),raw({...item,date:'invalid'}),
        raw({...item,athlete:{...item.athlete,links:[{rel:['playercard'],href:'https://wrong.example/id/105'}]}}),
        raw({...item,status:'Doubtful'}),raw({...item,date:new Date(now+1).toISOString()})])
        assert.deepEqual(injuryFeed(invalid).rows,[]);
    let down=false;
    const {handler}=load('supabase/functions/nfl-scoreboard/index.ts',{readInjuries:async()=>{if(down) throw Error();return injuryFeed(raw(item));}});
    const url='https://local.invalid/nfl-scoreboard?feed=injuries';
    assert.deepEqual(await (await handler(new Request(url))).json(),fixture().feed);
    assert.equal((await handler(new Request(url,{method:'POST'}))).status,405);
    down=true;
    assert.equal((await handler(new Request(url))).status,502);
});
test('The sandbox status reader shares one public request without credentials, referrers or league IDs',async t=>{
    const {readInjuries}=await import('../supabase/functions/_shared/wire-status.mjs');
    const request=t.mock.method(globalThis,'fetch',async()=>({
        ok:true, json:async()=>({timestamp:new Date(now).toISOString(),status:'success',
            season:{year:2026,type:2},injuries:[{id:'28',injuries:[]}]})
    }));
    const [one,two]=await Promise.all([readInjuries(),readInjuries()]);
    assert.deepEqual(one.rows,[]);
    assert.equal(one,two);
    assert.equal(request.mock.callCount(),1);
    const [url,options]=request.mock.calls[0].arguments;
    assert.equal(url,'https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.redirect,'error');
    assert.deepEqual(options.headers,{Accept:'application/json'});
});
test('A report links a dated status to a current holder and a recorded start, retaining zero and negative scores',()=>{
    for (const score of [-0.2,0,5.5]) {
        const [s]=statusStories(fixture(score));
        assert.equal(s.text,'Owls · A One listed out');
        assert.equal(s.body,'Week 1 starter · '+score.toFixed(2)+' points');
        assert.match(s.label,/ESPN.*Dec 14/);
        assert.equal(s.sources.length,4);
        assert.equal(s.participants[0].ownerId,'a');
        assert.equal(attach([], [s],now).length,1);
        assert.equal(attach([], [s],s.expiresAt).length,0);
    }
});
test('An injury report disappears on conflicting evidence, stale reports or ambiguous ownership',()=>{
    for (const change of [
        x=>x.feed.season--, x=>x.feed.phase=3, x=>x.feed.asOf++, x=>x.feed.asOf-=1800000,
        x=>x.feed.rows[0].at=now-48*3600000,x=>x.feed.rows[0].at=now+1,x=>x.feed.source='unknown',
        x=>x.feed.rows.push(x.feed.rows[0]), x=>x.feed.rows[0].team='NYJ', x=>x.feed.rows[0].name='Other',
        x=>x.players[1].injury_status='Doubtful',x=>x.players[2]={...x.players[1]},x=>x.players[1].espn_id=null,
        x=>x.rosters[1].players.push('1'),x=>x.rosters[0].league_id='another',x=>x.rosters[0].owner_id='new',
        x=>x.rosters[1].owner_id='a',x=>x.league.rosters[0].players=[],x=>x.league.settings.last_scored_leg=0,
        x=>x.weeks[0].rows[0].starters_points[0]=20,x=>x.weeks[0].rows[0].players_points[1]=null,
        x=>x.weeks[0].rows[0].starters=[],x=>x.weeks[0].rows[1].starters=['1'],x=>x.weeks[0].rows.pop(),
        x=>x.weeks[0].rows[0].owner_id=null,x=>x.weeks.push(x.weeks[0]),x=>x.league.provider='other']) {
        const x=fixture();
        change(x);
        assert.deepEqual(statusStories(x),[],String(change));
    }
});
test('Draft context enriches only the matching game and keeps its identity and unique sources',()=>{
    const s={eventId:'game:123',kind:'recap',week:1,season:'2026',sources:[{url:'box'}]};
    const follow={...s,kind:'story',draftFollowup:true,featureType:'starter',body:'Pick 8',sources:[{url:'box'},{url:'draft'}]};
    const [story]=attach([s],[follow,follow,{...follow,eventId:'game:other',body:'Other'},{...follow,week:2,body:'Another'}]);
    assert.equal(story.eventId,s.eventId);
    assert.deepEqual(story.related,[{label:'Draft follow-up',text:'Pick 8'}]);
    assert.equal(story.sources.length,2);
    assert.equal(s.related,undefined);
});
test('Rivalry ledger rejects an unlinked year, reused slot, duplicate manager or week and conflicting attribution',()=>{
    const {league,weeks}=fixture();
    const current={...league,league_id:'456',previous_league_id:'123',rosters:league.rosters.map(r=>({...r,league_id:'456'}))};
    const history={league:{...league,season:'2025'},weeks};
    const ledger=h=>meetings(current,[],0,[h]);
    assert.equal(ledger(history).length,1);
    assert.deepEqual(meetings(current,[],0,[history,history]),[]);
    for (const change of [
        x=>x.league.league_id='other',x=>x.league.season='2026',x=>x.league.rosters[0].owner_id='old',
        x=>x.league.rosters[0].owner_id='b',x=>x.weeks[0].rows[0].owner_id='former',x=>x.weeks.push(x.weeks[0]),
        x=>x.weeks[0].rows[1].league_id='another',x=>x.weeks[0].rows[1].points=null,x=>x.weeks[0].week=15]) {
        const x=structuredClone(history);change(x);assert.deepEqual(ledger(x),[],String(change));
    }
});
