'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const read = path => fs.readFileSync(path,'utf8');
const segment = (source, start, stop) => {
    const a=source.indexOf(start), b=source.indexOf(stop,a+start.length);
    assert(a>=0 && b>a, start);
    return source.slice(a,b);
};

test('Plan selection works by keyboard and does not submit or advance', () => {
    const html=read('onboarding.html');
    let result, prevented=0;
    const cards=['free','standard'].map(plan=>{
        assert.match(html,new RegExp('role="button" tabindex="0" aria-pressed="false" id="plan-'+plan+'"'));
        return {
            id:'plan-'+plan, classList:{toggle(){}}, addEventListener(k,f){this[k]=f;},
            setAttribute(key,value){this[key]=value;}, click(){result.selectPlan(plan);},
        };
    });
    const next={disabled:true};
    result=vm.createContext({selectedPlan:null,document:{
        querySelectorAll:q=>q==='.plan-card'?cards:[],
        getElementById:id=>id==='step1Btn'?next:null,
    }});
    vm.runInContext(segment(html,"document.querySelectorAll('.plan-card').forEach(card => card.addEventListener", 'function goStep2()'),result);
    const press=(n,key,repeat=false)=>cards[n].keydown({key,repeat,preventDefault(){prevented++;}});
    press(1,'ArrowDown'); assert.equal(next.disabled,true);
    press(0,' '); assert.equal(result.selectedPlan,'free');assert.equal(next.disabled,false);
    assert.deepEqual(cards.map(card=>card['aria-pressed']),['true','false']);
    press(1,'Enter');press(0,'Enter',true);
    assert.equal(result.selectedPlan,'standard');assert.equal(prevented,3);
    assert.deepEqual(cards.map(card=>card['aria-pressed']),['false','true']);
    for(const id of ['plat-mfl','plat-sleeper','sleeperUsernameInput','alertSleeper'])assert(html.includes('id="'+id+'"'));
});

test('Empire retains authoritative roster zeros, ties, and Unicode league initials', () => {
    const context=vm.createContext({window:{App:{}},console});
    for(const f of ['js/components/sports-score.js','js/utils/team-comparison.js','reconai-shared/pick-value-model.js','js/league-skin.js'])
        vm.runInContext(read(f),context);
    for(const f of ['js/components/empire-lens-board.js','js/tabs/global-view.js'])
        vm.runInContext(babel.transform(read(f),{presets:['react']}).code,context);
    assert.equal(vm.runInContext("empireLensInitials('🪓 CTB Shootout League')",context),'CS');
    assert.equal(vm.runInContext("empireLensInitials('🪓')",context),'★');
    const league={id:'L',name:'Fixture',season:'2026',status:'in_season',wins:7,losses:13,
        settings:{type:2,draft_rounds:3},rosters:[{roster_id:1,owner_id:'me',players:['p'],settings:{wins:0,losses:3,ties:1}},{roster_id:2,owner_id:'them',players:[]}],tradedPicks:[]};
    const result=context.buildEmpirePortfolioModel({allLeagues:[league],sleeperUserId:'me',playersData:{p:{full_name:'Player',position:'WR'}}});
    const row=result.provinces[0];
    assert.equal(row.recordLabel,'0–3–1');assert.equal(row.recordLabel,context.window.App.SportsScore.record(league.rosters[0].settings));
});

test('Help uses one glossary, labels heuristic scores honestly and keeps navigation context', () => {
    const help=read('js/league-detail.js');
    assert.equal((help.match(/term: 'Health Score'/g)||[]).length,1);
    assert.match(help,/quickItems = fullItems\.flatMap/);
    assert.match(help,/term: 'FAAB'/);assert.match(help,/Negotiation score.*probability of acceptance/);
    assert.doesNotMatch(help,/Predicted chance the other owner accepts|Flash Brief', def:/);
    assert.match(help,/Back to \{helpContext\.label\}/);assert.match(help,/length === 1 \? ' topic' : ' topics'/);
});

test('Arrival preserves disclosures and recovery without duplicate instructions', () => {
    const landing=read('landing.html');
    assert.match(landing,/Demo player set · Not live projections/);
    assert.doesNotMatch(landing,/ENGINE LIVE|Generic advice: stop here|class="mcta"/);
    assert.doesNotMatch(read('login.html'),/Secure account access powered/);
    assert.match(read('reset-password.html'),/id="alert" role="alert"/);
    assert.match(read('ai-settings.html'),/may incur charges/);
    assert.match(read('reminder-unsubscribe.html'),/role="status" aria-live="polite"/);
});

test('GM plan and demo share negotiation thresholds and keep score units distinct from odds', () => {
    const context = { window: {}, document: { readyState: 'loading', addEventListener() {} } };
    vm.runInNewContext(read('js/shared/gm-mode.js'), context);
    const gm = context.window.WR.GmMode;
    for (const [mode, expected] of [['rebuild',87],['compete',75],['win_now',55]]) {
        const level = gm.getPreset(mode).config.aggression;
        assert.equal(gm.acceptanceFloorFor(level, mode), expected);
    }
    const demo = segment(read('landing.html'), '/* GM Strategy:', '})();');
    assert.match(demo, /gm.acceptanceFloorFor\(level,id\)/);
    assert.match(demo, /if\(key==='custom'\)return/);
    assert.match(read('js/tabs/strategy-editor.js'),/aria-label="Minimum negotiation score"/);
    for (const name of ['js/draft/command-center.js','js/draft/trade-proposer.js','js/components/roster-lenses.js','js/shared/roster-trade-lens.js']) {
        assert.doesNotMatch(read(name), /\{[\w.]+\.likelihood\}%|% acceptance vs |% acceptance floor,/);
    }
});
