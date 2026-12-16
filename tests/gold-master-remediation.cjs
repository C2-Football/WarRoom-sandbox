'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const read=p=>fs.readFileSync(p,'utf8');
const root={App:{},S:{nflState:{week:14,season:'2026'}},location:new URL('https://local.invalid/index.html#league=987&tab=central&season=2026')};
root.window=root;
const ctx=vm.createContext({...root,window:root,console,URL,URLSearchParams,Promise});
for (const f of ['js/shared/entry-intent.js','js/shared/startsit-engine.js','reconai-shared/nfl-fit.js'])vm.runInContext(read(f),ctx,{filename:f});
const entry=root.WR.EntryIntent;
for (const billing of ['monthly','annual']){
 const offer=entry.offer(billing);
 assert.equal(offer.productSlug,'dhq');
 for (const key of ['upgrade','login','reauth','checkout','success','cancel']){
  const url=new URL(offer[key],root.location);
  assert.equal(url.searchParams.get('billing'),billing);
  assert.match(url.searchParams.get('return'),/league=987.*season=2026/);
 }
}
assert.equal(entry.offer('annually'),null);
assert.equal(entry.offer('monthly').amount,'$9.99');
assert.equal(entry.offer('annual').amount,'$99.99');
const App=root.App;
const player={full_name:'Example Back',team:'DET',position:'RB',status:'Active'};
const fit=(role,injury,ppg)=>App.computeNFLFit(1,{player:{...player,injury_status:injury},meta:{roleLabel:role,trend:45,ppg,statusCode:'active'}});
for (const role of ['RB1','RB3',null])for(const health of ['Out','IR','Questionable','Healthy',null])for(const points of [30.5,1.5,0]){
 const data=fit(role,health,points);
 assert.equal(data.signals.injury,health||'');
 assert.doesNotMatch(data.narrative,/starter|hold|bench|sit |arrow points|clear path/i);
 if(role)assert(data.narrative.includes(role));
 if(health==='Out'||health==='IR')assert.equal(data.fitTier,'Unavailable');
 if(health==='Questionable')assert.equal(data.fitTier,'Unsettled');
}
assert.equal(App.computeNFLFit(1,{player,profile:true,meta:{roleLabel:'RB3',trend:45}}).narrative,'');
assert.match(App.computeNFLFit(1,{player,capital:{round:1}}).narrative,/R1/);
(async()=>{
 const report={event:'full-practice',date:new Date().toISOString().slice(0,10),source:'https://www.nfl.com/news/practice-report'};
 let calls=0;
 root.dhqAI=async()=>{calls++;return JSON.stringify(report);};
 const opts={player,leagueId:'league1',fit:fit('RB3',null,1.5)};
 assert.equal(await App.fetchNFLFitNews(1,{...opts,fit:fit('RB3','Out',1.5)}),null);
 assert.equal(calls,0);
 assert.match(await App.fetchNFLFitNews(1,opts),/^Full practice/);
 await App.fetchNFLFitNews(1,opts);
 assert.equal(calls,1);
 await App.fetchNFLFitNews(1,{...opts,leagueId:'league2'});
 await App.fetchNFLFitNews(1,{...opts,fit:fit('RB1',null,30.5)});
 root.S.nflState.week++;
 await App.fetchNFLFitNews(1,opts);
 assert.equal(calls,4);
 for (const value of ['Fire him up.', 'Lock him in', 'Start him', {...report,source:'https://example.org'}, {...report,event:'Play'},
  {...report,tip:'Must play'}, {...report,date:'2021-02-29'}]){
  root.dhqAI=async()=>JSON.stringify(value);
  assert.equal(await App.fetchNFLFitNews(2,opts),null);
 }
 assert.doesNotMatch(read('js/pro-launch.js'),/getTier\b|MOST POPULAR/);
 console.log('PASS plan routing, 45 role and health variants, draft capital, news scope and advice suppression');
})().catch(e=>{console.error(e);process.exitCode=1;});
