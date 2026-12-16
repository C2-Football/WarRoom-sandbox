'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),Babel=require('@babel/standalone');
const Engine=require('../js/duat/dynasty.js'),Weekly=require('../js/duat/weekly-flow.js'),Progress=require('../js/duat/weekly-progress.js');
const Home=require('../js/duat/season-home.js');
const World=require('../js/duat/world.js'),Season=globalThis.App.TimeLeagueSeason;
const clone=value=>JSON.parse(JSON.stringify(value));
const cards=JSON.parse(fs.readFileSync('data/duat/player-cards.json','utf8')),csv=fs.readFileSync('data/duat/nflverse-game-logs.csv','utf8'),manifest=JSON.parse(fs.readFileSync('data/duat/manifest.json','utf8'));
const data={cards,manifest,logIndex:Season.buildGameLogIndex(Season.parseGameLogCsv(csv).logs)};
const fixtures=new Map();
function ready(settings={}){
    const key=JSON.stringify(settings);if(fixtures.has(key))return clone(fixtures.get(key));
    let state=Engine.createCampaign({version:4,id:'guided-ui',name:'Guided Fixture',seed:'guided-ui',createdAt:'2026-09-08T12:00:00Z',hostFactionId:'egypt',seasons:[2025],settings:{leagueSize:8,mummyCount:1,bench:1,playoffTeams:4,conquest:false,favors:false,...settings}},data);
    state=Engine.applyAction(state,{type:'start-draft'},data);
    while(state.phase==='draft'){const turn=Engine.draftTurn(state),player=Engine.draftCandidates(state,data)[0];state=Engine.applyAction(state,{type:'draft-pick',factionId:turn.factionId,playerId:player.id},data);}
    while(state.phase==='reveal')state=Engine.applyAction(state,{type:'reveal-next'},data);
    fixtures.set(key,clone(state));return state;
}
const source=Babel.transform(fs.readFileSync('js/tabs/duat.js','utf8'),{presets:['react']}).code;
const uiSource=Babel.transform(fs.readFileSync('js/components/duat-weekly-flow.js','utf8'),{presets:['react']}).code;
function nodes(tree){if(Array.isArray(tree))return tree.flatMap(nodes);if(!tree||typeof tree!=='object')return [];return [tree,...nodes(tree.children)];}
function text(tree){if(Array.isArray(tree))return tree.map(text).join(' ');if(tree==null||typeof tree==='boolean')return '';return typeof tree==='object'?text(tree.children):String(tree);}
function button(tree,label){const found=nodes(tree).find(node=>node.type==='button'&&text(node).includes(label));assert(found,'Missing button: '+label);return found;}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function harness({initial=ready(),online=false,host=true,storage=new Map(),storageFails=false,phone=false,signedOut=false,guest=false}={}){
    let saved=clone(initial),changed=false,cursor=0,effectCursor=0,effects=[],tree;
    const states=[],deps=[],intervals=[],actions=[],closed=[],requests=[],subscribers=[];let failure=null;
    let actor=online&&!signedOut?{userId:guest?'guest-viewer':'viewer',token:'session',kind:guest?'guest':'account',...(guest?{roomId:'guided-room',displayName:'Guest Friend'}:{})}:null;
    if(online&&saved.phase==='complete')saved.nextSeasonYears=Engine.nextSeasonYears(saved,data);
    const room={id:'guided-room',revision:0,self:{factionId:'egypt',role:host?'host':'member'},campaign:saved,seats:[{factionId:'egypt',controller:'human',joined:true,ready:false},{factionId:'rome',controller:'human',joined:true,ready:false}],canAdvance:false};
    const React={Fragment:'fragment',createElement:(type,props,...children)=>{assert(type,'The mounted tab must not contain an unloaded component');return {type,props:props||{},children};},useMemo:fn=>fn(),useRef(initial){const i=cursor++;if(!(i in states))states[i]={current:initial};return states[i];},useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],value=>{const next=typeof value==='function'?value(states[i]):value;if(next!==states[i]){states[i]=next;changed=true;}}];},useEffect(callback,dependencies){const i=effectCursor++;if(!deps[i]||dependencies.some((v,n)=>v!==deps[i][n]))effects.push(callback);deps[i]=dependencies;}};
    const location=new URL('https://example.test/WarRoom/index.html?duat=1'+(online?'&duat_invite=test':''));
    const store={getItem:key=>storage.get(key)||null,setItem(key,value){if(storageFails)throw Error('Quota exceeded');storage.set(key,value);},removeItem:key=>storage.delete(key)};
    const Empty=()=>null;
    const App={...globalThis.App,DuatCampaign:{...Engine,applyAction(state,action,archive){actions.push(clone(action));return Engine.applyAction(state,action,archive);}},DuatWeeklyProgress:Progress,DuatWeeklyFlow:Weekly,DuatSeasonHome:Home,DuatSeasonHomeView:function HomeView(){},DuatPhoneIcon:function PhoneIcon(){},DuatWorld:World,
        DuatStorage:{list:()=>[{id:saved.id,name:saved.name,factionId:'egypt',week:saved.week,phase:saved.phase}],read:()=>clone(saved),write:value=>{saved=clone(value);}},
        DuatPresentation:{nameOf:id=>World.factionById(id)?.name||id,identity:id=>World.factionById(id),art:id=>id+'.webp',Sigil(){},World(){},Tournaments(){},Land(){},Pantheon(){},Draft(){},Archaeology(){}},
        DuatHeptadUI:{RulesControls:Empty,AllianceIntro:Empty,WeeklyRecap:Empty,Games:Empty},DuatRitualsView(){},DuatLibrary(){},DuatCouncil(){},
        OD:{getCurrentUserId:()=>actor?.kind==='account'?actor.userId:null,getSessionToken:()=>actor?.kind==='account'?actor.token:null},
        GameGuest:{getActor:()=>actor,getSession:()=>actor?.kind==='guest'?actor:null,subscribe(fn){subscribers.push(fn);return()=>{};}},GameGuestPanel:function GuestPanel(){},GameRoomStatus:function RoomStatus(){},
        TimeLeaguePlayerCards:{buildPlayerCardIndex:value=>value},
        DuatRemote:{async request(request){
            requests.push(clone(request));if(failure&&failure.op===request.op)return clone(failure.result);
            if(request.op==='claim')return {ok:true,roomId:room.id};
            if(request.op==='list')return {ok:true,rooms:[{id:room.id,name:'Online Fixture',phase:saved.phase,week:saved.week}]};
            if(request.op==='load')return {ok:true,room:clone(room)};
            if(request.op==='action'){
                actions.push(clone(request.action));
                if(request.action.type==='set-ready')room.seats[0].ready=request.action.ready;
                else {room.campaign=Engine.applyAction(room.campaign,request.action,data);room.seats.forEach(seat=>seat.ready=false);}
                room.canAdvance=host&&room.seats.every(seat=>seat.ready);room.revision++;saved=clone(room.campaign);
                return {ok:true,room:clone(room)};
            }
            throw Error('Unexpected remote operation');
        }}
    };
    const WR={useViewport:()=>({isPhone:phone}),Sheet:function Sheet(){}};
    const browser={App,WR,location,localStorage:store,sessionStorage:store,addEventListener(){},removeEventListener(){}};
    const sandbox={window:browser,location,sessionStorage:store,React,URLSearchParams,URL,history:{replaceState(state,unused,url){location.href=String(url);}},crypto:{randomUUID:()=>String(Math.random())},console,
        fetch:async url=>({ok:true,json:async()=>url.includes('manifest')?manifest:cards,text:async()=>csv}),setInterval:fn=>{intervals.push(fn);return intervals.length;},clearInterval(){},setTimeout:()=>0,clearTimeout(){}};
    vm.runInNewContext(uiSource,sandbox);vm.runInNewContext(source,sandbox);
    function draw(){for(let pass=0;pass<10;pass++){cursor=effectCursor=0;effects=[];changed=false;tree=browser.DuatGame({onClose(){closed.push('close');}});effects.forEach(fn=>fn());if(!changed)return tree;}throw Error('The tab did not settle');}
    draw();await settle();await settle();draw();
    async function open(resume=true){await button(draw(),online?'Online Fixture':'Guided Fixture').props.onClick();draw();if(resume){const home=nodes(draw()).find(node=>node.type===App.DuatSeasonHomeView);assert(home,'A campaign opens its Season Home first');home.props.onResume();draw();}}
    function frame(){return nodes(draw()).find(node=>node.type===App.DuatWeeklyUI.Frame)?.props;}
    async function primary(){const control=frame().primary;assert(!control.disabled,control.label+' is disabled');await control.onClick();return draw();}
    return {App,WR,draw,open,frame,primary,actions,storage,room,closed,requests,location,async settle(){await settle();await settle();return draw();},setFailure(op,result){failure={op,result};},setActor(value){actor=value;subscribers.forEach(fn=>fn());},saved:()=>saved,setPhone(value){phone=value;return draw();},async poll(){for(const fn of intervals)await fn();return draw();},component(type){return nodes(draw()).find(node=>node.type===type)?.props;}};
}

test('the mounted solo tab guides alliance, valid lineup, games, recap and next preparation with one engine advance',async()=>{
    const page=await harness();assert.match(text(page.draw()),/New campaign/);await page.open();
    assert.equal(page.frame().stage,'alliance');await page.primary();assert.equal(page.frame().stage,'lineup');
    const prep=page.component(page.App.DuatWeeklyUI.Preparation),original=prep.lineup;
    prep.onChange(original.slice(1));assert(page.frame().primary.disabled,'An incomplete lineup cannot be confirmed');
    page.component(page.App.DuatWeeklyUI.Preparation).onChange(original);await page.primary();assert.equal(page.frame().stage,'kickoff');
    await page.primary();assert.equal(page.saved().week,2);assert.equal(page.frame().stage,'games');assert.equal(page.frame().week,1);
    assert(!text(page.draw()).includes('Explore the realm'),'No standings or Heptad spoilers during the replay');
    await page.primary();assert.equal(page.frame().stage,'recap');
    const recap=page.component(page.App.DuatWeeklyUI.Recap);assert.equal(recap.week,1);assert.equal(recap.result.allPlay.fieldSize,8);
    await page.primary();assert.equal(page.frame().stage,'lineup');assert.equal(page.frame().week,2);
    assert.equal(page.actions.filter(action=>action.type==='advance-week').length,1);
    const reopened=await harness({initial:page.saved(),storage:page.storage});await reopened.open();assert.equal(reopened.frame().stage,'lineup');assert.equal(reopened.frame().week,2);
});

test('host and friend preparation respects shared readiness without allowing a friend to advance',async()=>{
    for(const host of [true,false]){
        const page=await harness({online:true,host});await page.open();await page.primary();await page.primary();
        assert.match(page.frame().primary.label,/Mark ready/);await page.primary();
        assert(page.frame().primary.disabled);assert.equal(page.actions.filter(action=>action.type==='advance-week').length,0);
        page.room.seats[1].ready=true;page.room.canAdvance=host;page.room.revision++;await page.poll();
        if(host){assert.match(page.frame().primary.label,/Start Week 1/);await page.primary();assert.equal(page.frame().stage,'games');}
        else {assert.match(page.frame().primary.label,/Waiting for the host/);assert(page.frame().primary.disabled);}
    }
});

test('a remote result stays on its viewed week through polling, and refreshed progress resumes the same playback',async()=>{
    const page=await harness({online:true,host:false});await page.open();await page.primary();await page.primary();await page.primary();
    page.room.campaign=Engine.applyAction(page.room.campaign,{type:'advance-week'},data);page.room.seats.forEach(seat=>seat.ready=false);page.room.revision++;
    await page.poll();assert.equal(page.frame().stage,'games');assert.equal(page.frame().week,1);
    const game=nodes(page.draw()).find(node=>node.type?.name==='GameDay');game.props.onProgress(27);
    page.room.revision++;await page.poll();assert.equal(page.frame().week,1);
    const reopened=await harness({initial:page.room.campaign,online:true,host:false,storage:page.storage});await reopened.open();
    assert.equal(reopened.frame().stage,'games');assert.equal(reopened.frame().week,1);
    assert.equal(nodes(reopened.draw()).find(node=>node.type?.name==='GameDay').props.initialClock,27);
});

test('presentation storage failure keeps the mounted weekly sequence usable in memory',async()=>{
    const page=await harness({storageFails:true});await page.open();await page.primary();await page.primary();
    assert.equal(page.frame().stage,'kickoff');await page.primary();await page.primary();assert.equal(page.frame().stage,'recap');
    await page.primary();assert.equal(page.frame().stage,'lineup');assert.equal(page.frame().week,2);
});

test('a changed legal lineup is saved before kickoff and a preseason recruit cannot be skipped',async()=>{
    const page=await harness({initial:ready({favors:true,bench:3})});await page.open();await page.primary();
    const prep=page.component(page.App.DuatWeeklyUI.Preparation),faction=page.saved().factions.find(f=>f.id==='egypt'),army=Engine.activeArmy(faction);
    const bench=army.players.find(p=>!prep.lineup.includes(p.id)&&p.position!=='QB'),out=army.players.find(p=>prep.lineup.includes(p.id)&&p.position!=='QB');
    const changed=prep.lineup.filter(id=>id!==out.id).concat(bench.id);prep.onChange(changed);assert.match(page.frame().primary.label,/Save and confirm/);
    await page.primary();assert.equal(page.actions.at(-1).type,'set-lineup');assert.deepEqual([...page.saved().factions.find(f=>f.id==='egypt').lineup].sort(),[...changed].sort());
    assert.equal(page.frame().stage,'favors');
    const temple=page.component(page.App.DuatRitualsView);assert(temple.guided);assert(temple.eligibleIds.includes('summon-mahdi'));
    await temple.onAction({type:'ritual',ritualId:'summon-mahdi',position:'WR'});
    assert.equal(page.frame().stage,'favors');assert(page.frame().primary.disabled,'A waiting recruit cannot be skipped');
    await page.component(page.App.DuatRitualsView).onAction({type:'ritual',ritualId:'mahdi-decline'});
    if(page.frame().stage==='favors')await page.primary();assert.equal(page.frame().stage,'kickoff');
});

test('the war council holds an earned claim, then next preparation performs no second kickoff',async()=>{
    let state=ready({conquest:true});for(let guard=0;guard<5&&!Engine.unresolvedClaims(state).includes('egypt');guard++)state=Engine.applyAction(state,{type:'advance-week'},data);
    assert(Engine.unresolvedClaims(state).includes('egypt'),'Actual weekly scores must earn a human claim in this fixture');
    const page=await harness({initial:state});await page.open();await page.primary();assert.equal(page.frame().stage,'recap');await page.primary();
    assert.equal(page.frame().stage,'conquest');assert(page.frame().primary.disabled);
    const map=page.component(page.App.DuatPresentation.World);assert(map.guided);
    const territoryId=globalThis.App.DuatConquest.eligibleTerritories(state.conquest,'egypt')[0];assert(territoryId);
    await map.onAction({type:'claim',territoryId});
    while(Engine.unresolvedClaims(page.saved()).includes('egypt')){const target=globalThis.App.DuatConquest.eligibleTerritories(page.saved().conquest,'egypt')[0];assert(target);await page.component(page.App.DuatPresentation.World).onAction({type:'claim',territoryId:target});}
    assert(!page.frame().primary.disabled);await page.primary();assert.equal(page.frame().stage,'lineup');assert.equal(page.frame().week,state.week);
    assert.equal(page.actions.filter(action=>action.type==='advance-week').length,0);
    const restored=await harness({initial:state,storage:page.storage});await restored.open();await restored.primary();
    assert.equal(restored.frame().stage,'kickoff');assert(restored.frame().primary.disabled);
    assert.equal(restored.frame().secondary.label,'Return to your war council');await restored.frame().secondary.onClick();
    assert.equal(restored.frame().stage,'conquest','Restoring unspent claims cannot leave kickoff at a dead end.');
});

test('final shared report reaches an explicit readiness gate and only then continues the dynasty',async()=>{
    let state=ready();while(state.phase==='season')state=Engine.applyAction(state,{type:'advance-week'},data);
    const page=await harness({initial:state,online:true});await page.open();assert.equal(page.frame().week,17);assert.equal(page.frame().stage,'games');
    assert(!text(page.draw()).includes('LORD OF THE DUAT'),'The completion banner cannot spoil the final replay');
    await page.primary();await page.primary();assert.equal(page.frame(),undefined);assert(text(page.draw()).includes('LORD OF THE DUAT'));
    await button(page.draw(),'Mark ready for the next dynasty').props.onClick();assert(button(page.draw(),'Waiting for the other factions').props.disabled);
    page.room.seats[1].ready=true;page.room.canAdvance=true;page.room.revision++;await page.poll();
    assert(!button(page.draw(),'Continue dynasty · Season 2').props.disabled);await button(page.draw(),'Continue dynasty · Season 2').props.onClick();assert.equal(page.saved().dynastySeason,2);assert.equal(page.saved().phase,'draft');
});

test('existing v1, v2 and v3 saves enter the guided week and preserve their original scored rules',async()=>{
    const Legacy=require('../js/duat/campaign.js');
    for(const version of [1,2,3]){
        let state=Legacy.createCampaign({version,id:'guided-legacy-'+version,name:'Guided Fixture',seed:'legacy-flow-'+version,createdAt:'2026-09-08T12:00:00Z',hostFactionId:'egypt',seasons:version===3?[2025]:[2025,2024,2023,2022],settings:{leagueSize:8,mummyCount:1,bench:1,playoffTeams:4,conquest:false,favors:false}},data);
        if(state.phase==='preseason')state=Legacy.applyAction(state,{type:'reveal-rulers'},data);
        else {
            state=Legacy.applyAction(state,{type:'start-draft'},data);
            while(state.phase==='draft'){const turn=Legacy.draftTurn(state),player=Legacy.draftCandidates(state,data)[0];state=Legacy.applyAction(state,{type:'draft-pick',factionId:turn.factionId,playerId:player.id},data);}
            while(state.phase==='reveal')state=Legacy.applyAction(state,{type:'reveal-next'},data);
        }
        const baseline=Legacy.applyAction(state,{type:'advance-week'},data),page=await harness({initial:state});
        await page.open();assert.equal(page.frame().stage,'alliance');await page.primary();await page.primary();
        if(page.frame().stage==='favors')await page.primary();assert.equal(page.frame().stage,'kickoff');
        await page.primary();assert.equal(page.frame().stage,'games');assert.equal(page.frame().week,1);assert.equal(page.saved().version,version);
        assert.deepEqual(page.saved().completedWeeks,baseline.completedWeeks,'The presentation must not modify legacy scoring or outcomes.');
        await page.primary();assert.equal(page.frame().stage,'recap');assert.equal(page.component(page.App.DuatWeeklyUI.Recap).result.week,1);
    }
});


test('Season Home opens without advancing and Resume returns to the exact paused Game Day',async()=>{
    const page=await harness();await page.open(false);let home=page.component(page.App.DuatSeasonHomeView);assert(home.model.tournament.locked);assert.equal(home.model.visibleThroughWeek,0);assert.equal(page.frame(),undefined);assert.equal(page.actions.length,0);
    home.onResume();assert.equal(page.frame().stage,'alliance');await page.primary();await page.primary();await page.primary();assert.equal(page.frame().stage,'games');
    const game=nodes(page.draw()).find(node=>node.type?.name==='GameDay');game.props.onProgress(27);
    button(page.draw(),'Season Home').props.onClick();home=page.component(page.App.DuatSeasonHomeView);const saved=JSON.stringify(page.saved()),presentation=JSON.stringify([...page.storage]);assert.equal(home.model.visibleThroughWeek,0);assert.equal(home.model.currentWeek,1);assert.equal(home.model.resume.stage,'games');assert(!nodes(page.draw()).some(node=>node.type?.name==='GameDay'));assert.equal(page.frame(),undefined);
    await page.poll();assert(page.component(page.App.DuatSeasonHomeView));assert.equal(JSON.stringify(page.saved()),saved);assert.equal(JSON.stringify([...page.storage]),presentation);home.onResume();assert.equal(page.frame().stage,'games');assert.equal(nodes(page.draw()).find(node=>node.type?.name==='GameDay').props.initialClock,27);assert.equal(page.actions.filter(a=>a.type==='advance-week').length,1);
});

test('shared polling keeps Home selected, conceals a newly scored week and preserves readiness when resumed',async()=>{
    const page=await harness({online:true,host:false});await page.open();await page.primary();await page.primary();await page.primary();button(page.draw(),'Season Home').props.onClick();let home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.model.resume.stage,'kickoff');
    page.room.campaign=Engine.applyAction(page.room.campaign,{type:'advance-week'},data);page.room.seats.forEach(s=>s.ready=false);page.room.revision++;await page.poll();home=page.component(page.App.DuatSeasonHomeView);assert(home);assert.equal(home.model.visibleThroughWeek,0);assert.equal(home.model.resume.stage,'games');assert.equal(home.model.resume.week,1);assert.equal(page.frame(),undefined);assert(!home.onExplore);assert(home.model.standings.every(s=>s.points===0));home.onResume();assert.equal(page.frame().week,1);assert.equal(page.frame().stage,'games');assert.equal(page.actions.filter(a=>a.type==='advance-week').length,0);
});

test('Home Resume cannot skip a pending Mahdi draw or an unresolved war council',async()=>{
    const page=await harness({initial:ready({favors:true,bench:3})});await page.open();await page.primary();await page.primary();await page.component(page.App.DuatRitualsView).onAction({type:'ritual',ritualId:'summon-mahdi',position:'WR'});assert(page.frame().primary.disabled);button(page.draw(),'Season Home').props.onClick();const home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.model.resume.stage,'favors');const before=JSON.stringify(page.saved());home.onResume();assert.equal(page.frame().stage,'favors');assert(page.frame().primary.disabled);assert.equal(JSON.stringify(page.saved()),before);
    let state=ready({conquest:true});for(let n=0;n<5&&!Engine.unresolvedClaims(state).includes('egypt');n++)state=Engine.applyAction(state,{type:'advance-week'},data);const war=await harness({initial:state});await war.open();await war.primary();await war.primary();assert.equal(war.frame().stage,'conquest');assert(war.frame().primary.disabled);button(war.draw(),'Season Home').props.onClick();const warHome=war.component(war.App.DuatSeasonHomeView);assert.equal(warHome.model.resume.stage,'conquest');warHome.onResume();assert(war.frame().primary.disabled);assert.equal(war.actions.filter(a=>a.type==='advance-week').length,0);
});


test('the mounted library receives explicit local alliance acknowledgement and keeps draft pairings sealed',async()=>{
    for(const online of [false,true]){
        const page=await harness({online});await page.open();assert.equal(page.frame().stage,'alliance');assert.equal(page.component(page.App.DuatLibrary),undefined);await page.primary();button(page.draw(),'Royal Library').props.onClick();assert.equal(page.component(page.App.DuatLibrary).allianceVisible,true);assert.equal(page.actions.length,0);
    }
    const state=Engine.createCampaign({version:4,id:'library-sealed',name:'Guided Fixture',seed:'names-draft',createdAt:'2026-09-08T12:00:00Z',hostFactionId:'egypt',seasons:[2025],settings:{leagueSize:8,mummyCount:1,conquest:false,favors:false}},data),draft=await harness({initial:state});await draft.open(false);assert.equal(draft.component(draft.App.DuatLibrary).allianceVisible,false);assert.equal(draft.actions.length,0);
});

test('failed guided actions stay beside the current move, can be dismissed, and recover without advancing a week',async()=>{
    const page=await harness({initial:ready({favors:true,bench:3})});await page.open();await page.primary();await page.primary();assert.equal(page.frame().stage,'favors');const before=JSON.stringify(page.saved());
    const result=await page.component(page.App.DuatRitualsView).onAction({type:'ritual',ritualId:'not-a-god'});assert.equal(result,false);assert(page.frame().actionError);assert.equal(nodes(page.draw()).filter(node=>node.props.role==='alert').length,0,'The main alert must not duplicate the dock alert.');assert.equal(JSON.stringify(page.saved()),before);
    page.frame().onDismissError();assert.equal(page.frame().actionError,'');await page.primary();assert.equal(page.frame().stage,'kickoff');assert.equal(JSON.stringify(page.saved()),before);assert.equal(page.actions.filter(action=>action.type==='advance-week').length,0);
});


test('returning campaigns precede setup in DOM and focus order without opening or changing the saved game',async()=>{
    const page=await harness(),tree=page.draw(),all=nodes(tree),shelf=all.findIndex(node=>node.props.className==='duat-panel duat-campaign-shelf'),form=all.findIndex(node=>node.type==='form');assert(shelf>0&&shelf<form);assert.equal(page.actions.length,0);assert.equal(page.frame(),undefined);assert.equal(page.component(page.App.DuatSeasonHomeView),undefined);
});

test('first expedition reduces new-campaign draft work and preserves the saved campaign',async()=>{
    const page=await harness(),before=JSON.stringify(page.saved());
    await button(page.draw(),'Use first-expedition rules').props.onClick();
    const tree=page.draw(),settings=nodes(tree).find(node=>typeof node.type==='function'&&node.type.name==='CampaignSettings').props;
    assert.equal(settings.settings.leagueSize,8);assert.equal(settings.settings.mummyCount,1);
    assert.equal(settings.settings.playoffTeams,4);assert.equal(settings.settings.favors,true);assert.equal(settings.settings.conquest,true);
    assert.equal(settings.scoring.reception,.5);assert.equal(settings.expansionSettings.conquestMode,'original');
    assert.match(text(nodes(tree).find(n=>n.props.className==='duat-setup-commitment')), /8\s+picks.*5\s+weekly starters.*4\s+reach the playoffs.*lock/);
    assert.equal(button(tree,'Found a dynasty').props.disabled,false);
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(page.actions.length,0);
});

test('recap rivalry uses only supplied revealed standings and distinguishes chasing, ties and a lead',async()=>{
    const page=await harness(),render=rows=>text(page.App.DuatWeeklyUI.RivalMoment({rows,factionId:'egypt'}));
    const rows=[{factionId:'egypt',name:'Egypt',points:100},{factionId:'rome',name:'Rome',points:103.25},{factionId:'greece',name:'Greece',points:150}];
    const before=JSON.stringify(rows);assert.match(render(rows),/3.25 points behind Rome/);assert.equal(JSON.stringify(rows),before);
    assert.match(render([{...rows[0]}, {...rows[1],points:100}]),/Level with Rome/);
    assert.match(render([{...rows[0]}, {...rows[1],points:97}]),/3.00 points clear of Rome/);
    assert.equal(render([]),'');assert.equal(render([rows[1]]),'');
});

test('Resurrection setup persists its era through the actual create handler without changing existing saves',async()=>{
    const page=await harness(),before=JSON.stringify(page.saved());
    button(page.draw(),'Original Duat · Resurrection').props.onClick();
    assert.match(text(page.draw()),/Draft and excavation preview/);assert.equal(JSON.stringify(page.saved()),before);
    const form=nodes(page.draw()).find(node=>node.type==='form');
    await form.props.onSubmit({preventDefault(){}});page.draw();
    assert.equal(page.saved().era.mode,'resurrection');assert.equal(page.saved().era.scoringSeason,new Date().getUTCFullYear());
    assert.equal(page.saved().phase,'draft');assert.equal(page.saved().completedWeeks.length,0);
    assert.match(text(page.draw()),/NFL roster and scoring feed is not connected/);
});

function phoneDock(page){
    const dock=nodes(page.draw()).find(node=>node.props['aria-label']==='Duat navigation');assert(dock,'A phone campaign has a labeled navigation dock');return dock;
}
function phoneDestination(page,label){
    const control=nodes(phoneDock(page)).find(node=>node.type==='button'&&text(node).trim().replace(/\s+/g,' ')===label);assert(control,'Missing phone destination: '+label);return control;
}

test('phone Home opens with four destinations and keeps campaign recovery accessible before the alliance reveal',async()=>{
    const page=await harness({phone:true});await page.open(false);const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]);
    assert.deepEqual(nodes(phoneDock(page)).filter(node=>node.type==='button').map(node=>text(node).trim().replace(/\s+/g,' ')),['This week','Army','Realm','More']);
    assert(page.component(page.App.DuatSeasonHomeView));assert.equal(page.frame(),undefined);
    const all=nodes(page.draw());assert(!all.some(node=>node.props['aria-label']==='Season navigation'));
    assert(!all.some(node=>node.props.className==='duat-weekly-explore'||node.props.className==='duat-campaign-footer'||node.props.className==='duat-home-rules'));
    assert.equal(phoneDestination(page,'Army').props.disabled,true);assert.equal(phoneDestination(page,'Realm').props.disabled,true);
    assert(!phoneDestination(page,'More').props.disabled);assert.equal(page.component(page.WR.Sheet),undefined);
    phoneDestination(page,'More').props.onClick();let sheet=page.component(page.WR.Sheet);assert(sheet);assert.equal(sheet.title,'Your campaign');
    const sheetNode=nodes(page.draw()).find(node=>node.type===page.WR.Sheet);
    button(sheetNode,'Campaign shelf');button(sheetNode,'Export campaign backup');button(sheetNode,'Return to Dynasty HQ');
    assert(nodes(sheetNode).some(node=>typeof node.type==='function'&&node.type.name==='RulesSummary'),'The recovery sheet retains campaign rules');
    sheet.onClose();assert.equal(page.component(page.WR.Sheet),undefined);
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);assert.deepEqual(page.actions,[]);
    phoneDestination(page,'More').props.onClick();button(nodes(page.draw()).find(node=>node.type===page.WR.Sheet),'Return to Dynasty HQ').props.onClick();assert.deepEqual(page.closed,['close']);assert.equal(page.component(page.WR.Sheet),undefined);assert.equal(JSON.stringify(page.saved()),before);
});

test('phone More remains reachable during paused games and never acknowledges results or advances the campaign',async()=>{
    const page=await harness({phone:true});await page.open();await page.primary();await page.primary();await page.primary();assert.equal(page.frame().stage,'games');
    nodes(page.draw()).find(node=>node.type?.name==='GameDay').props.onProgress(27);
    const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]),actions=JSON.stringify(page.actions);
    assert.equal(phoneDestination(page,'Army').props.disabled,true);assert.equal(phoneDestination(page,'Realm').props.disabled,true);
    phoneDestination(page,'More').props.onClick();assert.equal(page.component(page.WR.Sheet).title,'Your campaign');assert.equal(page.frame().stage,'games');
    page.component(page.WR.Sheet).onClose();assert.equal(page.component(page.WR.Sheet),undefined);
    phoneDestination(page,'This week').props.onClick();const home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.model.visibleThroughWeek,0);assert.equal(home.model.resume.stage,'games');home.onResume();
    assert.equal(nodes(page.draw()).find(node=>node.type?.name==='GameDay').props.initialClock,27);
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);assert.equal(JSON.stringify(page.actions),actions);
});

test('phone Realm keeps full season details and optional destinations without changing campaign or presentation progress',async()=>{
    const page=await harness({phone:true,initial:ready({favors:true,conquest:true})});await page.open();await page.primary();assert.equal(page.frame().stage,'lineup');
    const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]);assert(!phoneDestination(page,'Realm').props.disabled);
    phoneDestination(page,'Realm').props.onClick();let home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.view,'realm');assert.equal(home.model.timeline.length,17);assert.equal(home.model.standings.length,8);
    const screen=text(page.draw());for(const destination of ['Royal Council','Royal Library','Conquest'])assert(screen.includes(destination),'Realm retains '+destination);
    assert(home.onExplore,'Revealed, caught-up preparation can explore');home.onExplore('library');assert.equal(page.component(page.App.DuatLibrary).allianceVisible,true);
    phoneDestination(page,'Realm').props.onClick();home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.view,'realm');home.onExplore('council');
    const council=page.component(page.App.DuatCouncil);assert.equal(council.allianceVisible,true);assert.equal(council.visibleThroughWeek,0);
    phoneDestination(page,'This week').props.onClick();assert.equal(page.component(page.App.DuatSeasonHomeView).view||'home','home');
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);assert.deepEqual(page.actions,[]);
});

test('phone Army is read-only and a ready member only unreadies through explicit Edit army',async()=>{
    const page=await harness({phone:true,online:true,host:false});await page.open();await page.primary();await page.primary();await page.primary();assert.equal(page.room.seats[0].ready,true);
    const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]),actionCount=page.actions.length;
    phoneDestination(page,'Army').props.onClick();const army=page.component(page.App.DuatWeeklyUI.Preparation);assert(army);assert.equal(army.disabled,true);
    assert.equal(page.room.seats[0].ready,true);assert.equal(page.actions.length,actionCount);assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);
    await button(page.draw(),'Edit army').props.onClick();assert.equal(page.room.seats[0].ready,false);assert.equal(page.frame().stage,'lineup');
    assert.deepEqual(page.actions.slice(actionCount).map(action=>({type:action.type,ready:action.ready})),[{type:'set-ready',ready:false}]);
    assert.equal(page.actions.filter(action=>action.type==='advance-week'||action.type==='set-lineup').length,0);assert.equal(JSON.stringify(page.saved()),before);
});

test('phone Army and Realm stay gated while reviewing an older remotely completed week',async()=>{
    const page=await harness({phone:true,online:true,host:false});await page.open();await page.primary();await page.primary();await page.primary();
    page.room.campaign=Engine.applyAction(page.room.campaign,{type:'advance-week'},data);page.room.campaign=Engine.applyAction(page.room.campaign,{type:'advance-week'},data);page.room.seats.forEach(seat=>seat.ready=false);page.room.revision++;await page.poll();
    assert.equal(page.frame().stage,'games');assert.equal(page.frame().week,1);await page.primary();assert.equal(page.frame().stage,'recap');
    assert.equal(phoneDestination(page,'Army').props.disabled,true);assert.equal(phoneDestination(page,'Realm').props.disabled,true);assert(!phoneDestination(page,'More').props.disabled);
    phoneDestination(page,'This week').props.onClick();const home=page.component(page.App.DuatSeasonHomeView);assert.equal(home.model.visibleThroughWeek,1);assert.equal(home.model.resume.week,1);assert.equal(home.onExplore,undefined);
    assert.equal(page.actions.filter(action=>action.type==='advance-week').length,0);
});

test('phone-only Army and Realm destinations return to Home when the viewport widens without changing the saved turn',async()=>{
    const page=await harness({phone:true});await page.open();await page.primary();const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]);
    for(const destination of ['Army','Realm']){
        page.setPhone(true);phoneDestination(page,destination).props.onClick();assert.equal(page.component(page.App.DuatSeasonHomeView)?.view,destination==='Realm'?'realm':undefined);
        page.setPhone(false);assert(page.component(page.App.DuatSeasonHomeView),'Desktop retains a visible season destination');
        assert.equal(page.component(page.App.DuatSeasonHomeView).view||'home','home');assert(!nodes(page.draw()).some(node=>node.props['aria-label']==='Duat navigation'));
    }
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);assert.deepEqual(page.actions,[]);
});

test('phone Army cannot edit a week whose revealed result is still being reviewed',async()=>{
    const page=await harness({phone:true});await page.open();await page.primary();await page.primary();await page.primary();await page.primary();assert.equal(page.frame().stage,'recap');
    const before=JSON.stringify(page.saved()),progress=JSON.stringify([...page.storage]);phoneDestination(page,'Army').props.onClick();
    assert.equal(page.component(page.App.DuatWeeklyUI.Preparation).disabled,true);
    assert(!nodes(page.draw()).some(node=>node.type==='button'&&text(node).includes('Edit army')));
    assert.equal(JSON.stringify(page.saved()),before);assert.equal(JSON.stringify([...page.storage]),progress);
    phoneDestination(page,'This week').props.onClick();page.component(page.App.DuatSeasonHomeView).onResume();assert.equal(page.frame().stage,'recap');await page.primary();
    phoneDestination(page,'Army').props.onClick();assert(!button(page.draw(),'Edit army').props.disabled);
    assert.equal(page.actions.filter(action=>action.type==='advance-week').length,1);
});

test('friends entry preserves a pasted invite through sign-in and offers guest access',async()=>{
    for(const storageFails of [false,true]){
        const page=await harness({online:true,signedOut:true,storageFails});
        let tree=page.draw();const input=nodes(tree).find(node=>node.type==='input'&&node.props.placeholder==='Paste your invitation code');
        input.props.onChange({target:{value:'a'.repeat(48)}});tree=page.draw();
        const link=nodes(tree).find(node=>node.type==='a'&&text(node)==='Sign in or create account');
        const target=new URL(link.props.href,page.location);assert.equal(target.searchParams.get('duat_invite'),'a'.repeat(48));assert.equal(target.searchParams.get('duat'),'1');
        if(!storageFails)assert.equal(page.storage.get('duat-pending-invite'),'a'.repeat(48));
        const guest=nodes(tree).find(node=>node.type===page.App.GameGuestPanel);assert.equal(guest.props.code,'a'.repeat(48));
        assert(button(tree,'Create friends’ campaign').props.disabled);assert(button(tree,'Join campaign').props.disabled);
    }
});

test('guest join opens its scoped room without claiming twice or creating a full account',async()=>{
    const page=await harness({online:true,signedOut:true});
    const panel=nodes(page.draw()).find(node=>node.type===page.App.GameGuestPanel);
    const guest={userId:'guest-viewer',token:'guest-token',kind:'guest',roomId:page.room.id,displayName:'My Friend'};
    page.setActor(guest);await panel.props.onJoined(guest);await page.settle();
    assert(nodes(page.draw()).some(node=>node.type===page.App.DuatSeasonHomeView),'Guest reaches campaign home');
    assert(page.requests.some(request=>request.op==='load'&&request.roomId===page.room.id));
    assert(!page.requests.some(request=>['claim','create'].includes(request.op)));
    assert.equal(page.storage.has('duat-pending-invite'),false);assert.equal(page.location.searchParams.has('duat_invite'),false);
    button(page.draw(),'Campaign shelf').props.onClick();let tree=page.draw();
    assert(button(tree,'Create friends’ campaign').props.disabled,'Guests cannot host');
    await nodes(tree).find(node=>node.type==='form'&&node.props.className.includes('duat-creation-panel')).props.onSubmit({preventDefault(){}});
    assert(!page.requests.some(request=>request.op==='create'),'Stale/programmatic submit cannot bypass the host account requirement');
});

test('401 keeps a shared campaign visible, stops polling and blocks stale action callbacks',async()=>{
    const page=await harness({online:true});await page.open();await page.primary();await page.primary();
    const callback=page.frame().primary.onClick;page.setFailure('load',{ok:false,authRequired:true,error:'Session expired'});
    await page.poll();const calls=page.requests.length;await page.poll();assert.equal(page.requests.length,calls,'Rejected-session poll loop stops');
    assert.match(text(page.draw()),/Reconnect to your campaign/);
    const link=nodes(page.draw()).find(node=>node.type==='a'&&text(node)==='Sign in again');assert.equal(new URL(link.props.href,page.location).searchParams.get('reauth'),'1');
    await callback();assert.equal(page.requests.length,calls,'Old action callbacks cannot send requests after authentication fails');
    assert(nodes(page.draw()).some(node=>node.type===page.App.DuatWeeklyUI.Frame),'Saved campaign stays visible');
});

test('guest resume on reload opens only the guest room and keeps full-account hosting disabled',async()=>{
    const page=await harness({online:true,guest:true});await page.settle();
    assert(page.requests.some(request=>request.op==='load'&&request.roomId===page.room.id));
    assert(nodes(page.draw()).some(node=>node.type===page.App.DuatSeasonHomeView));
    page.setFailure('load',{ok:false,authRequired:true,error:'Session expired'});await page.poll();
    assert.match(text(page.draw()),/Reconnect to your campaign/);
    assert(nodes(page.draw()).some(node=>node.type===page.App.GameGuestPanel),'Guest recovery remains available after rejection');
});

test('host sees the joined player name and guest marker beside the reserved faction',async()=>{
    const initial=ready();initial.phase='draft';initial.draft.status='waiting';
    const page=await harness({online:true,initial});page.room.seats[1].displayName='Friend Manager';page.room.seats[1].guest=true;
    await page.open(false);button(page.draw(),'Friends & invites').props.onClick();
    const label=text(page.draw());assert.match(label,/Friend Manager/);assert.match(label,/Guest/);assert.match(label,/Joined · preparing/);
    assert.match(label,/Send a different faction link to each friend/);
});


test('room reconnect preserves the guided stage and confirms recovery without another action',async()=>{
    const page=await harness({online:true});await page.open();await page.primary();
    const stage=page.frame().stage,actions=page.actions.length;
    page.setFailure('load',{ok:false,networkError:true,error:'Connection interrupted'});await page.poll();
    const status=page.component(page.App.GameRoomStatus);assert.equal(status.error,true);assert(status.lastSyncedAt>0);
    page.setFailure('load',{ok:true,room:clone(page.room)});await status.onRetry();await page.settle();
    assert.equal(page.component(page.App.GameRoomStatus).error,false);assert.equal(page.frame().stage,stage);assert.equal(page.actions.length,actions);
});
