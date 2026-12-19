'use strict';
// All situations use synthetic managers, visible scores and synthetic player names.
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
global.App = {};
for (const moduleName of ['roster','rules','draft-room','era-rules','season','helmet','engine','strategy','rivals','ai']) {
    require(`../js/shared/time-league-${moduleName}.js`);
}
const { TimeLeagueEngine:E, TimeLeagueRivals:R } = App;
const stamp = '2026-09-06T13:00:00Z';
const fixture = persona => {
    const league = E.createTimeLeague({
        name:'Crossroads', seed:'rival-conversations', createdAt:stamp,
        seats:[{name:'You',manager:'human'}, {name:'Kade',manager:'ai',aiPersona:persona},
            {name:'Friend',manager:'human'}, {name:'Nova',manager:'ai',aiPersona:'showman'}],
        settings:{rosterSlots:{RB:1,WR:1,BN:1}, eraRules:{mode:'any-era'}, regularSeasonWeeks:12, playoffTeams:4,
            scoring:{passTd:4,reception:.5,rushRecYd:.1,passingYd:.04,turnover:-2},
            tradesEnabled:true, waiversEnabled:true, waiverMode:'faab', faabBudget:100, maxQuarterbacks:2},
    });
    const player = (entryId,name,position='RB',slot=position) => ({
        entryId,identity:'key_'+entryId,name,position,slot,acquiredVia:'draft',acquiredWeek:1,drawnSeason:2002,
    });
    const rosters = [
        [player('asset_r','Riley Martin'),player('asset_qu','Quinn Green','WR'),player('asset_ja','Jesse Wilde','RB','BN')],
        [player('asset_a','Avery Hill'),player('asset_ky','Kyle Lane','WR'),player('asset_jo','Jo Reed','RB','BN')],
        [player('asset_c','Casey Ryan')], [player('asset_b','Brook Ford')],
    ];
    return {...league, phase:'season', weekStage:'claims', currentWeek:4,
        teams:league.teams.map((team,i)=>({...team,roster:rosters[i]}))};
};
const matchup = (week,homePoints=76.27,awayPoints=76.51,winner=homePoints===awayPoints?null:homePoints>awayPoints?'t1':'t2') => ({
    week,headlines:[],matchups:[{home:'t1',away:'t2',homePoints,awayPoints,winner}],
    results:[{teamId:'t1',total:homePoints,starters:[{entryId:'asset_r',identity:'key_asset_r',name:'Riley Martin',position:'RB',factor:1,drawnSeason:2002,points:19.88}]},
        {teamId:'t2',total:awayPoints,starters:[{entryId:'asset_a',identity:'key_asset_a',name:'Avery Hill',position:'RB',factor:1,drawnSeason:2002,points:22.01}]}],
});
const claim = (winnerTeamId='t1',week=3) => ({
    week,identity:'wire_sig',name:'Morgan Snow',contenderTeamIds:['t1','t2'],winnerTeamId,
});
const offer = (league,fromUs=false) => E.proposeTrade(league, {
    fromTeamId:fromUs?'t1':'t2', toTeamId:fromUs?'t2':'t1',
    giveEntryIds:fromUs?['asset_r']:['asset_a'], receiveEntryIds:fromUs?['asset_a']:['asset_r'],
    note:'Do not repeat this note.',
},stamp);
const send = (league, text, options={}) => R.sendMessage(league, {
    teamId:'t1',toTeamId:'t2',tone:'neutral',messageId:'message_abc1',text,...options,
},stamp);
const reply = (league, text, options) => send(league,text,options).rivalMessages.at(-1).text;
const assertClean = text => {
    assert(text.length > 0 && text.length <= 190, text);
    assert.doesNotMatch(text, /(?:NaN|undefined|null|[{}]|asset_|wire_sig|key_|2002|secret raven|repeat this note)/i);
};
const lock = obj => {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        for (const key of Object.keys(obj)) lock(obj[key]);
        Object.freeze(obj);
    }
    return obj;
};

test('Every manager speaks distinctly about both sides of a trade, three outcomes, two contested claims and a series',()=>{
    assert.equal(E.AI_PERSONA_IDS.length,12);
    const cases = [
        [s=>offer(s), 'What are your terms?', /Avery Hill/, /Riley Martin/],
        [s=>offer(s,true), 'Are you taking my offer?', /Avery Hill/, /Riley Martin/],
        [s=>({...s,finalizedWeeks:[matchup(3)]}), 'Our game?', /Week 3/, /0\.24/],
        [s=>({...s,finalizedWeeks:[matchup(3)]}), 'Who stood out?', /Avery Hill.*22\.01 for me in Week 3/],
        [s=>({...s,finalizedWeeks:[matchup(3,87,44)]}), 'Who was the MVP?', /Riley Martin.*19\.88 for you in Week 3/],
        [s=>({...s,finalizedWeeks:[matchup(3,95,81.8)]}), 'Last game?', /Week 3/, /13\.20/],
        [s=>({...s,finalizedWeeks:[matchup(3,0,0)]}), 'Last game?', /Week 3/, /(?:draw|tie|level|even|balance|split|push|held|broke even|refund)/i],
        [s=>({...s,waiverResults:[claim()]}), 'That waiver claim?', /Morgan Snow/],
        [s=>({...s,waiverResults:[claim('t2')]}), 'That pickup?', /Morgan Snow/],
        [s=>({...s,finalizedWeeks:[matchup(3),matchup(2,90,90),matchup(1,81,44)]}), 'Our record?', /1–1/, /1 tie/],
    ];
    for (const [make,ask,...checks] of cases) {
        const lines = new Set();
        for (const persona of E.AI_PERSONA_IDS) {
            const s=lock(make(fixture(persona))), first=send(s,ask), answer=first.rivalMessages.at(-1);
            assert.equal(answer.replyToId,'chat:message_abc1');
            assert.equal(answer.fromTeamId,'t2');
            assert.equal(answer.toTeamId,'t1');
            assert.equal(answer.week,4);
            assert.equal(answer.sequence,2);
            assert.equal(first.teams,s.teams);
            assert.equal(first.trades,s.trades);
            assert.equal(first.waiverResults,s.waiverResults);
            assert.equal(first.finalizedWeeks,s.finalizedWeeks);
            assert.equal(reply(s, ask),answer.text);
            assert.equal(send(first,ask),first);
            assertClean(answer.text);
            for (const check of checks) assert.match(answer.text,check);
            lines.add(answer.text);
        }
        assert.equal(lines.size,12,ask);
    }
});

test('Pending terms keep both owners, the full package, a deferral, the actual response and no implicit acceptance',()=>{
    const s=offer(fixture('broker'));
    const id=s.trades[0].tradeId;
    const answer=reply(s,'You still in?',{replyToId:`trade:${id}:offer`});
    assert.match(answer,/Avery Hill is on the table for Riley Martin/);
    assert.match(reply(offer(fixture('broker'),true),'Your price?'),/You’re offering Riley Martin for Avery Hill/);
    assert.equal(s.trades[0].status,'pending');
    const two=E.proposeTrade(fixture('broker'),{
        fromTeamId:'t2',toTeamId:'t1',giveEntryIds:['asset_a','asset_ky'],receiveEntryIds:['asset_r','asset_qu'],
    },stamp);
    assert.match(reply(two,'Your offer?'),/Avery Hill \+ Kyle Lane are on the table for Riley Martin \+ Quinn Green/);
    assert.match(reply(E.deferTrade(s,id),'About that swap…'),/on hold until Week 5/);
    const settled=E.respondToTrade({...s,currentWeek:5},id,true,'private human note',stamp);
    assert.match(reply(settled,'Deal?'),/closed that deal in Week 5/);
    assert.doesNotMatch(reply(settled,'Deal?',{seenThroughWeek:2}),/Avery|Martin|Week 5|closed|agreed/i);
    for (const accepted of [true,false]) {
        const result=E.respondToTrade(s,id,accepted,'private human note',stamp);
        const humanOffer=offer(fixture('broker'),true);
        const inherited=E.respondToTrade(humanOffer,id,accepted,null,stamp);
        assert.equal(inherited.trades[0].note,'Do not repeat this note.');
        const response=R.messagesFor(inherited,'t1').find(m=>m.kind===(accepted?'accepted':'rejected'));
        assertClean(response.text);
        const message=R.messagesFor(result,'t1').find(m=>m.kind===(accepted?'accepted':'rejected'));
        assert.doesNotMatch(message.text,/private human/);
        assert.doesNotMatch(reply(result,'Trade?',{replyToId:message.id}),/table|private human|asset_/i);
    }
    for (const broken of [[],['gone'],['asset_a','gone'],['asset_a','asset_a']]) {
        const bad={...s,trades:[{...s.trades[0],giveEntryIds:broken}]};
        assert.doesNotMatch(reply(bad,'Deal?'),/Avery|Martin|gone|asset_|on the table/i);
    }
    for (const entry of [null,{...s.teams[1].roster[0],acquiredWeek:9}]) {
        const bad=structuredClone(s);
        if (entry) bad.teams[1].roster[0]=entry;
        else bad.teams[1].roster.push(entry);
        assert.doesNotMatch(reply(bad,'Offer?'),/Avery|Martin|on the table/i);
    }
    const detached=structuredClone(s);
    detached.teams[1].roster.shift();
    assert.doesNotMatch(reply(detached,'Trade?'),/Avery|Martin|on the table/i);
    const hidden=structuredClone(s);
    hidden.teams[1].roster[0].name='asset_a';
    assert.doesNotMatch(reply(hidden,'Offer?'),/asset_|Riley/i);
    const withdrawn={...s,trades:[{...s.trades[0],respondedWeek:4,status:'withdrawn'}]};
    assert.match(reply(withdrawn,'That offer?'),/withdrawn/);
});

test('A reason for a decision comes from the actual CPU response, never a recycled proposal note',()=>{
    const s=offer(fixture('broker'),true);
    const cards=new Map(s.teams.flatMap(t=>t.roster).map((p,i)=>[p.identity,{
        identity:p.identity,name:p.name,position:p.position,peak:(i+1)*40,
        seasons:[{season:2002,points:(i+1)*40,games:16}],
    }]));
    const decided=App.TimeLeagueAI.aiRespondToTrades(s,cards,stamp);
    const decision=decided.trades[0];
    assert.equal(decision.status,'rejected');
    const reason=reply(decided,'Why did you pass?');
    assert.match(reason,/Avery Hill/);
    assert(decision.note.endsWith(reason));
    assert.equal(R.messagesFor(decided,'t1').find(m=>m.kind==='rejected').text,decision.note);
    const note=E.AI_PERSONAS.broker.pass+' Secret Raven from 2002.';
    const inherited={...s,trades:[{...decision,note}]};
    assertClean(reply(inherited,'Why did you pass?'));
    assertClean(R.messagesFor(inherited,'t1').find(m=>m.kind==='rejected').text);
    const missing={...decided,activity:[]};
    assert.notEqual(reply(missing,'Why did you pass?'),reason);
    assert.notEqual(R.messagesFor(missing,'t1').find(m=>m.kind==='rejected').text,decision.note);
});

test('Named alternatives stay hypothetical, legal and limited to the two visible rosters',()=>{
    const lines=new Set();
    for (const persona of E.AI_PERSONA_IDS) {
        const s=lock({...offer(fixture(persona)),finalizedWeeks:[matchup(3)]});
        const counter=send(s,'How about Jesse Wilde instead?',{replyToId:'game:3:t1'});
        const answer=counter.rivalMessages.at(-1).text;
        assertClean(answer);
        assert.match(answer,/Jesse Wilde instead of Riley Martin\?/);
        assert.match(reply(s,'Jo Reed instead of Avery Hill?'),/Jo Reed instead of Avery Hill\?/);
        assert.match(reply(offer(fixture(persona),true),'Would you take Wilde?'),/Jesse Wilde instead of Riley Martin\?/);
        assert.equal(counter.trades,s.trades);
        assert.equal(counter.teams,s.teams);
        assert.equal(counter.trades[0].status,'pending');
        lines.add(answer);
    }
    assert.equal(lines.size,12);
    const s=offer(fixture('sentinel'));
    for (const name of ['Casey Ryan','Brook Ford','Quinn Green','Kyle Lane','Jesse Wilde or Jo Reed','asset_ja']) {
        assert.doesNotMatch(reply(s,`How about ${name} instead?`),/instead|Wilde|Reed|Ryan|Ford|Green|Lane|asset_/i);
    }
    const ambiguous=structuredClone(s);
    ambiguous.teams[1].roster[2].name='Jo Wilde';
    assert.doesNotMatch(reply(ambiguous,'How about Wilde?'),/Wilde/);
    assert.match(reply(ambiguous,'How about Jo Wilde?'),/Jo Wilde instead of Avery Hill/);
    for (const props of [{slot:'TAXI'},{slot:'IR'},{acquiredWeek:5},{name:'key_asset_ja'}]) {
        const excluded=structuredClone(s);
        Object.assign(excluded.teams[0].roster[2],props);
        assert.doesNotMatch(reply(excluded,'How about Jesse Wilde instead?'),/Wilde|asset_/);
    }
});

test('Settled deals compare actual starts in a shared public week, including a real zero',()=>{
    for (const fromUs of [false,true]) {
        const s=offer(fixture('scout'),fromUs);
        const settled=E.respondToTrade(s,s.trades[0].tradeId,true,null,stamp);
        const result={week:5,matchups:[],results:[
            {teamId:'t1',starters:[{entryId:'asset_a',name:'Avery Hill',points:0}]},
            {teamId:'t2',starters:[{entryId:'asset_r',name:'Riley Martin',points:12.31}]},
        ]};
        const scored={...settled,currentWeek:6,finalizedWeeks:[result]};
        const question='Who won the trade?';
        assert.match(reply(scored,question),/Week 5.*Avery Hill.*0\.00 for you.*Riley Martin.*12\.31 for me/);
        assert.doesNotMatch(reply(scored,question,{seenThroughWeek:4}),/Avery|Riley|Week 5|12\.31/);
        for (const changed of [
            [{...result,week:3}],[result,result],[{...result,results:[result.results[0]]}],
            [{...result,results:[...result.results,result.results[0]]}],
        ]) assert.doesNotMatch(reply({...scored,finalizedWeeks:changed},question),/Avery|Riley|12\.31/);
        for (const props of [{availability:'no-record'},{entryId:'other'},{points:null},{name:'key_asset_a'}]) {
            const invalid=structuredClone(scored);
            Object.assign(invalid.finalizedWeeks[0].results[0].starters[0],props);
            assert.doesNotMatch(reply(invalid,question),/Avery|Riley|12\.31|asset_/);
        }
    }
});

test('Suggested questions deliver a starter, the series and a literal score even in a busy thread',()=>{
    const s={...fixture('showman'),finalizedWeeks:[matchup(3),matchup(2,87.05,44.5)]};
    const prompts=R.quickRepliesFor(s,'t1','t2');
    const firstScore=send(s,'What was the score?');
    const again=reply(firstScore,'What was the score?',{messageId:'next_score'});
    assert.match(again,/I won 76\.51–76\.27 in Week 3/);
    const [friendly,competitive,dismissive]=prompts.map(({tone,text})=>reply(offer(s),text,{tone,replyToId:'game:3:t1'}));
    assert.match(friendly,/Avery Hill.*22\.01.*Week 3/);
    assert.match(competitive,/1–1/);
    assert.match(dismissive,/I won 76\.51–76\.27 in Week 3/);
    assert.match(reply(s,'What was the score?',{replyToId:'game:2:t1'}),/You won 87\.05–44\.50 in Week 2/);
    assert.match(reply({...s,finalizedWeeks:[matchup(3,0,0)]},'Score?'),/tied 0\.00–0\.00/);
    s.finalizedWeeks[0].results[1].starters[0].availability='no-record';
    assert.doesNotMatch(reply(s,'Who stood out?'),/Avery Hill|22\.01/);
});

test('Each manager has six fresh replies per tone without inventing an event or altering heat rules',()=>{
    const everyLine=new Set();
    for (const persona of E.AI_PERSONA_IDS) {
        const all=new Set();
        for (const tone of R.TONES) {
            let s=fixture(persona);
            for (let n=0;n<6;n++) {
                s=send(s,'Any thoughts?',{tone,messageId:`non_event_${n}`});
                const answer=s.rivalMessages.at(-1).text;
                assertClean(answer);
                assert.doesNotMatch(answer,/Week \d|we traded|we tied|I won|you won/i);
                all.add(answer);
                everyLine.add(answer);
            }
            assert.equal(R.relationshipFor(s,'t2','t1').heat,{friendly:-6,competitive:6,dismissive:6,neutral:0}[tone]);
        }
        assert.equal(all.size,24,persona);
    }
    assert.equal(everyLine.size,288);
});

test('Conversation follows a visible question or targeted older result without changing scores, the bid, the offer or the selected tone',()=>{
    const s={...offer(fixture('showman')),finalizedWeeks:[matchup(3,88,78),matchup(1)],waiverResults:[claim()]};
    const replyToId=`trade:${s.trades[0].tradeId}:offer`;
    assert.match(reply(s,'Our last game?',{replyToId}),/Week 3.*10\.00/);
    assert.match(reply(s,'That waiver claim?',{replyToId}),/Morgan Snow/);
    assert.match(reply(s,'I remember.',{replyToId:'game:1:t1'}),/Week 1.*0\.24/);
    const changed=send(s,'Keep talking about that offer!',{tone:'competitive',replyToId});
    assert.equal(R.relationshipFor(changed,'t2','t1').heat,2);
    assert.equal(changed.rivalMessages.at(-1).tone,'neutral');
    assert.equal(changed.trades[0].status,'pending');
    const ordinary=send(s,'That offer is awful. You stink.',{tone:'neutral',replyToId});
    assert.equal(R.relationshipFor(ordinary,'t2','t1').heat,0);
    const privateChat=send(s,'A private human message',{toTeamId:'t3'});
    assert.equal(privateChat.rivalMessages.length,1);
    assert.equal(R.messagesFor(privateChat,'t2').length,0);
    const elsewhere=send(s,'Private strategy',{teamId:'t3',messageId:'separate_abc'});
    assert.equal(reply(elsewhere,'Last game?'),reply(s,'Last game?'));
    assert.throws(()=>reply(s,'Same offer?',{toTeamId:'t4',replyToId}),/not part/);
});

test('Replay hides current scores, subsequent transactions, private bids, secret draws and other conversations',()=>{
    const base=fixture('scout');
    const visible={...base,currentWeek:5,weekStage:'postgame',finalizedWeeks:[matchup(1)]};
    const hidden={...visible,finalizedWeeks:[...visible.finalizedWeeks,matchup(4,100,0)],
        waiverResults:[claim('t2',4),claim('t1',5)],
        pendingClaims:[{teamId:'t2',name:'Secret Raven',bidAmount:333}],
        trades:[{...offer(base).trades[0],week:4}],
    };
    for (const team of hidden.teams) for (const entry of team.roster) {
        Object.defineProperty(entry,'drawnSeason',{get(){throw new Error('inspected a sealed year');}});
    }
    Object.defineProperty(hidden,'privateDraws',{get(){throw new Error('inspected sealed draws');}});
    for (const ask of ['Last game?', 'Our series?','That claim?', 'Our deal?', 'Your next move?']) {
        const options={seenThroughWeek:1};
        assert.equal(reply(hidden,ask,options),reply(visible,ask,options));
    }
    const home=reply(hidden,'Last game?');
    assert.match(home,/Week 1/);
    assert.doesNotMatch(home,/Week 4|100\.00/);
    assert.match(reply(hidden,'Last game?',{seenThroughWeek:4}),/Week 4/);
    assert.throws(()=>reply(hidden,'Tell me',{seenThroughWeek:1,replyToId:'game:4:t1'}),/not part/);
    const irrelevant={...claim('t3',1),contenderTeamIds:['t1','t2','t3']};
    assert.equal(reply({...visible,waiverResults:[irrelevant]},'That claim?'),reply(visible,'That claim?'));
    const fresh={...visible,waiverResults:[claim('t2',1)]};
    assert.match(reply(fresh,'That claim?'),/Morgan Snow/);
    const guarded={...visible,finalizedWeeks:[...visible.finalizedWeeks,{week:4,get matchups(){throw new Error('future matchup');}}],
        trades:[{week:4,get fromTeamId(){throw new Error('future offer');}}],
        waiverResults:[{week:4,get winnerTeamId(){throw new Error('future award');}}]};
    assert.equal(reply(guarded,'Last game?',{seenThroughWeek:1}),reply(visible,'Last game?',{seenThroughWeek:1}));
});

test('Close scores, negative results, actual starters and postseason tiebreaks use only settled evidence',()=>{
    const s={...fixture('warlord'),finalizedWeeks:[matchup(3,-2.10,-2.09)]};
    assert.match(reply(s,'Last game?'),/Week 3.*0\.01/);
    const week=matchup(3);
    const read=send({...s,finalizedWeeks:[week]},'Last game?');
    assert.match(reply(read,'Last game?',{messageId:'second_abc'}),/Avery Hill.*22\.01.*Week 3/);
    const tied={...s,currentWeek:15,phase:'complete',championTeamId:'t1',finalizedWeeks:[matchup(14,90,90,'t1')]};
    assert.match(reply(tied,'What about the championship?',{seenThroughWeek:14}),/90\.00.*You won the title on the tiebreak/);
    assert.doesNotMatch(reply(tied,'The championship?',{seenThroughWeek:13}),/90|Week 14|title|champion|tiebreak/);
    const conflicting={...s,finalizedWeeks:[matchup(3,100,80,'t2')]};
    assert.doesNotMatch(reply(conflicting,'Last game?'),/by 20|80\.00|100\.00/);
    assert.equal(R.messagesFor(conflicting,'t1')[0].detail,'');
    const malformed={...s,finalizedWeeks:[null,{week:3},{week:-1,matchups:[{}]},matchup(3,NaN,42,'t1')],
        waiverResults:[null,{week:2}],trades:[null,{}]};
    assertClean(reply(malformed,'Last game?'));
    assert.equal(R.messagesFor(malformed,'t1').length,0);
});

test('Authored chat and legacy saves keep message chronology, original lines and deterministic follow-ups',()=>{
    const s={...fixture('gambler'),finalizedWeeks:[matchup(3)]};
    const prior=send(s,'Last game?');
    const stored=E.normalizeTimeLeague(JSON.parse(JSON.stringify(prior)));
    assert.deepEqual(stored.rivalMessages,prior.rivalMessages);
    const retry={messageId:'message_abc2',replyToId:stored.rivalMessages.at(-1).id};
    assert.equal(reply(prior,'Last game?',retry),reply(stored,'Last game?',retry));
    const legacy={...prior,rivalMessages:prior.rivalMessages.map((m,i)=>i?{...m,text:'A previously saved reply.'}:m)};
    const kept=send(legacy,'One more?',retry);
    assert.equal(kept.rivalMessages[1].text,'A previously saved reply.');
    assert.equal(kept.rivalMessages.length,4);
    assert.equal(kept.rivalMessages.at(-1).sequence,4);
});

test('A pending deal supersedes an automatic reply link while the quoted decision is still available',()=>{
    const old=offer(fixture('broker')),previous=old.trades[0].tradeId;
    const rejected=E.respondToTrade(old,previous,false,null,stamp);
    const opts={replyToId:'trade:'+previous+':rejected'};
    const terms={fromTeamId:'t1',toTeamId:'t2',giveEntryIds:['asset_qu'],receiveEntryIds:['asset_ky']};
    const pending=E.proposeTrade({...rejected,currentWeek:5},terms,stamp);
    const before=JSON.stringify(pending);
    for (const text of ['What about my pending offer?','Current terms?','What is my offer?','Latest proposal?','Any open trades?','My Week 5 trade?','Your price?']) {
        const line=reply(pending,text,opts);
        assert.match(line,/Quinn Green/);assert.match(line,/Kyle Lane/);
        assert.doesNotMatch(line,/passed|Riley Martin|Avery Hill/);
    }
    assert.match(reply(pending,'Why?',opts),/You passed in Week 4/);
    assert.match(reply(pending,'Why did you pass?',opts),/don’t see an offer from you/);
    assert.match(reply(pending,'The Week 4 trade?',opts),/You passed in Week 4/);
    assert.match(reply(rejected,'What about my pending offer?',opts),/don’t see an open offer from you/);
    assert.match(reply(old,'What about my pending offer?'),/don’t see an open offer from you/);
    assert.match(reply(pending,'Your pending offer?',opts),/don’t have an open offer out to you/);
    const lastGame={...pending,finalizedWeeks:[matchup(3)]};
    assert.match(reply(lastGame,'Latest proposal?',{replyToId:'game:3:t1'}),/Quinn Green/);
    assert.equal(JSON.stringify(pending),before);
    const both=offer(pending);
    assert.match(reply(both,'My pending offer?',opts),/Quinn Green/);
    assert.match(reply(both,'Your pending offer?',opts),/Avery Hill/);
});

test('Long legal packages acknowledge the sender, package size and any deferral within the reply limit',()=>{
    for (const fromUs of [false,true]) {
        const seed=fixture('broker');
        for (const t of seed.teams.slice(0,2)) for (const row of t.roster) row.name+=' Alexander Fitzgerald-Winterbourne';
        const [sender,receiver]=fromUs ? seed.teams : [seed.teams[1],seed.teams[0]];
        const terms={fromTeamId:sender.teamId,toTeamId:receiver.teamId,
            giveEntryIds:sender.roster.map(e=>e.entryId),receiveEntryIds:receiver.roster.map(e=>e.entryId)};
        assert.equal(E.tradeProblem(seed,terms),null);
        const pending=E.proposeTrade(seed,terms,stamp);
        const opening=fromUs?'Your':'My';
        const line=reply(pending,'What about the pending offer?');
        assertClean(line);assert(line.startsWith(opening+' 3-for-3 offer is still pending.'));
        if(!fromUs) {
            const delayed=E.deferTrade(pending,pending.trades[0].tradeId);
            const answer=reply(delayed,'Our deal?');
            assertClean(answer);assert.equal(answer,opening+' 3-for-3 offer is on hold until Week 5.');
        }
    }
});

test('Open offers use the requested sender for synonyms, week filters and opposite proposals',()=>{
    const base=fixture('gambler'),theirs=offer(base);
    const terms={fromTeamId:'t1',toTeamId:'t2',giveEntryIds:['asset_qu'],receiveEntryIds:['asset_ky']};
    const mine=E.proposeTrade(base,terms,stamp),both=E.proposeTrade(theirs,terms,stamp);
    for (const word of ['pending','current','open','outstanding','unanswered','latest','new','newest','Week 4','Week 4 pending']) {
        for (const noun of ['offer','proposals','trades']) {
            const my='What about my '+word+' '+noun+'?',your='What about your '+word+' '+noun+'?';
            assert.match(reply(both,my),/Quinn Green/);
            assert.match(reply(both,your),/Avery Hill/);
            assert.doesNotMatch(reply(theirs,my),/Avery Hill|Riley Martin/);
            assert.doesNotMatch(reply(mine,your),/Quinn Green|Kyle Lane/);
        }
    }
});
