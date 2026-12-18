'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const h = (type, props, ...children) => typeof type === 'function' ? type(props || {}) : ({ type, props: props || {}, children: children.flat(Infinity).filter(x => x != null && x !== false) });
const nodes = n => n && typeof n === 'object' ? [n, ...(n.children || []).flatMap(nodes)] : [];
const text = n => n == null ? '' : typeof n === 'object' ? (n.children || []).map(text).join(' ').trim() : String(n);
const source = fs.readFileSync('js/free-agency.js', 'utf8');
const panel = source.slice(source.indexOf('        function renderMissionWaiverBoard()'),source.indexOf('        function renderMissionCoverageDetails()'));
const wire = {pid:'add',pos:'QB',p:{full_name:'Available Player',team:'BUF'},fit:{weeklyGain:3,dropPid:'drop',dropName:'Bench Player'}};
let claim;
const ctx = vm.createContext({React:{createElement:h,Fragment:'fragment'},isPro:true,marketWeek:3,_faPhone:true,
    acquisitionLeagueId:'league-123',playerName:p=>p.full_name,window:{WR:{openAcquisition:c=>claim=c}},
    streamHorizon:'week',setStreamHorizon:()=>{},streamCandidates:[],actionBoardPlayers:[wire],
    resolvedLeagueSkin:{type:'redraft'},rosterRead:{known:true},activeVotes:{},missionNotice:'',
    recommendationBasis:()=>'',waiverBidEvidence:()=>({}),byeRead:()=>'',bidHistory:null,currentLeague:{},myRoster:{},
    playersData:{},hasFAAB:false,renderActionHqTeaser:()=>h('aside',{},'Pro')});
vm.runInContext(babel.transform(panel, {presets:['react']}).code, ctx);
let out = ctx.renderMissionWaiverBoard();
assert.match(text(out),/Available Player.*3.*lineup points this week.*Possible drop: *Bench Player/);
nodes(out).find(n=>n.type==='button' && text(n)==='Plan add').props.onClick();
assert.equal(claim.pid,'add'); assert.equal(claim.dropPid,'drop'); assert.equal(claim.leagueId,'league-123');
assert.match(text(out),/Season outlook/);
ctx.resolvedLeagueSkin.type='chopped';assert(!text(ctx.renderMissionWaiverBoard()).includes('Season outlook'));
ctx.actionBoardPlayers=[];assert.match(text(ctx.renderMissionWaiverBoard()),/No confirmed upgrade/);
ctx.rosterRead={known:false,reason:'Forecasts unavailable'};
assert.match(text(ctx.renderMissionWaiverBoard()),/Forecasts unavailable/);
ctx.isPro=false;assert.equal(text(ctx.renderMissionWaiverBoard()),'Pro');
const leagueSource = fs.readFileSync('js/league-detail.js', 'utf8');
const commandGroups = leagueSource.slice(leagueSource.indexOf('    function buildLeagueCommandGroups('), leagueSource.indexOf('    function DesktopCommandNav('));
const dock = commandGroups + leagueSource.slice(leagueSource.indexOf('    function PhoneDockInner('), leagueSource.indexOf('    // League Detail Component'));
ctx.window.WR.LeagueWorkspaces = require('../js/shared/league-workspaces.js');
const navItems = ctx.window.WR.LeagueWorkspaces.navigation();
let selected;
Object.assign(ctx, {useState: init => [typeof init === 'function' ? init() : init, () => {}], useEffect: () => {}, NAV_ICON_PATHS: {home: []}, navItemIsActive: (item, tab) => item.tab === tab});
vm.runInContext(babel.transform(dock, {presets:['react']}).code, ctx);
for (const leagueType of ['redraft', 'chopped']) {
 out = ctx.PhoneDockInner({activeTab:'fa', navItems, onSelectTab:t=>selected=t, workspaceOptions:{leagueType}});
 const buttons = nodes(out).filter(n => n.type === 'button');
 assert.deepEqual(buttons.map(text), ['Overview','Roster','League','Game Day']);
 assert(!buttons.some(button => button.props['aria-current'] === 'page'), 'An unpinned waiver screen does not mark a different destination active');
 buttons[3].props.onClick(); assert.equal(selected,'lineup');
}
out = ctx.PhoneDockInner({activeTab:'dashboard',navItems,onSelectTab:()=>{},workspaceOptions:{leagueType:'dynasty'}});
assert.deepEqual(nodes(out).filter(n=>n.type==='button').map(text),['Overview','Roster','League','Game Day']);
console.log('PASS weekly waiver navigation, market claims, outlooks, unavailable data, and format/access boundaries');
if (process.env.WAIVER_PREVIEW) {
    ctx.isPro=true;ctx.resolvedLeagueSkin.type='redraft';ctx.actionBoardPlayers=[wire];
    const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
    function html(n) {
        if (typeof n !== 'object') return esc(n);
        if (n.type === 'fragment') return n.children.map(html).join('');
        const attrs = Object.entries(n.props).filter(([k,v]) => !k.startsWith('on') && k !== 'key' && k !== 'style' && v != null).map(([k,v]) => `${k === 'className' ? 'class' : k}="${esc(v)}"`).join(' ');
        const style = n.props.style ? ' style="'+Object.entries(n.props.style).map(([k,v])=>k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+':'+v).join(';')+'"' : '';
        return `<${n.type} ${attrs}${style}>${n.children.map(html).join('')}</${n.type}>`;
    }
    const dockOut = ctx.PhoneDockInner({activeTab:'fa',navItems,onSelectTab:()=>{},workspaceOptions:{leagueType:'redraft'}});
    fs.mkdirSync('output/playwright', {recursive:true});
    fs.writeFileSync('output/playwright/weekly-waivers.html', '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/league-workspaces.css"><link rel="stylesheet" href="/mission-market.css"><style>:root{--white:#eee;--silver:#aaa;--gold:#d4af37;--panel:#15151b;--ov-5:#333;--acc-line2:#665621}*{box-sizing:border-box}body{background:#111;color:#eee;font-family:Arial;margin:12px;padding-bottom:90px}h1{font-size:26px}.wr-phone-dock{position:fixed;bottom:0;left:0;right:0;background:#15151b}.wr-dock-chip{display:flex;flex-direction:column;align-items:center;background:transparent;color:#eee;border:0;min-height:64px}.wr-dock-chip.is-active{color:#d4af37}.wr-dock-strip{display:grid}</style><h1>Waivers</h1><p>Sample data · layout preview</p>'+html(ctx.renderMissionWaiverBoard())+html(dockOut));
}
