'use strict';
// Compare supported layouts against full reconstruction and exact scored
// membership. A different tie assignment is fine if the score is identical.
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const window={App:{}}, context=vm.createContext({window,console});
const load=path=>vm.runInContext(fs.readFileSync(path,'utf8'),context);
load('js/shared/startsit-engine.js');
const SS=window.App.StartSit;
let seed=1234;
const integer=n=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)>>>4)%n;
const sets=[
    ['QB','RB','RB','WR','WR','TE','FLEX','SUPER_FLEX','K','DEF'],
    ['QB','QB','RB','WR','WR','WR','TE','WRRB_FLEX','REC_FLEX','OP','PK','DST'],
    ['DE','DL','LB','DB','IDP_FLEX','IDP_FLEX'],
    ['RB','WR','TE','FLEX','W/T','W/R','OP'],
    ['QB','K','K','D/ST'],
];
let calls=0;
for(const slots of sets) for(let run=0;run<30;run++) {
    const defense=slots.includes('DB'), group=defense?['DL','DE','LB','CB','S','DB']:['QB','RB','WR','TE','K','DEF'];
    const seat=i=>({pid:String(i),position:group[integer(group.length)],available:integer(9)!==1,
        fantasy_positions:integer(4)?[]:[group[integer(group.length)]],pts:integer(13)?(integer(310)-45)/10:0});
    const roster=Array.from({length:slots.length+4},(_,i)=>seat(i+1));
    const compiled=SS.lineupComparisons(roster,slots);
    for(const outgoing of [null,...roster]) for(let candidate=0;candidate<8;candidate++){
        const incoming=seat(100+candidate);
        const fresh=SS.optimalLineupWeekly([...roster.filter(p=>p!==outgoing),incoming],slots);
        const change=compiled.after(outgoing?.pid,incoming);
        assert.equal(change.count,fresh.starters.length);
        assert(Math.abs(change.total-fresh.total)<1e-7);
        assert.equal(new Set(change.pids).size,change.count);
        if(outgoing) assert(!change.pids.includes(outgoing.pid));
        calls++;
    }
}
const uncovered=SS.lineupComparisons([{pid:'r',position:'RB',pts:null}],['RB','FLEX'],true);
assert.equal(uncovered.before.unscored.join(''),'r');
assert.equal(uncovered.after(null,{pid:'low',position:'WR',pts:-1}).total,-1);
assert.equal(uncovered.after('r',{pid:'high',position:'RB',pts:6}).unscored.length,0);
console.log('PASS',calls,'waiver substitutions match exact full weekly recomputation, including FLEX, IDP and multiple eligibility.');
let trades=0;
for(const slots of sets) for (let i=0;i<60;i++){
    const roles=slots.includes('DB')?['DE','DL','DB','LB','S','CB']:['QB','RB','WR','TE','PK','K','DEF','D/ST'];
    const make=(pid)=>({pid:String(pid),position:roles[integer(roles.length)],available:integer(11)!==1,
        fantasy_positions:integer(3)?[]:[roles[integer(roles.length)]],pts:integer(10)?(integer(2512)-412)/100:0});
    const active=Array.from({length:slots.length+7},(_,i)=>make(i+1)), extras=Array.from({length:9},(_,i)=>make(i+100));
    const scenario=SS.swapTotals(active,slots);
    for(let n=0;n<64;n++){
        const drop=[...new Set(Array.from({length:integer(4)},()=>active[integer(active.length)].pid))];
        const add=[...new Set(Array.from({length:integer(4)},()=>extras[integer(extras.length)]))];
        const expected=SS.optimalLineupWeekly([...active.filter(p=>!drop.includes(p.pid)),...add],slots);
        const actual=scenario(drop,add);
        assert.equal(actual.total,expected.total);
        assert.equal(actual.count,expected.starters.length);
        trades++;
    }
}
console.log('PASS',trades,'multi-player exchanges match complete weekly lineup reconstruction');
