'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync('js/components/mission-alex.js', 'utf8');
function harness(overrides = {}) {
    const stored = new Map(), calls = [], events = new Map();
    let account = 'account-a', props = { currentLeague: { league_id: 'league-a', name: 'Alpha', season: 2026, scoring_settings: { rec: 1 }, roster_positions: ['QB', 'WR', 'BN'] }, sleeperUserId: 'sleeper-a', activeTab: 'roster',
        myRoster: { players: ['a', 'b', 'missing'], starters: ['a'], reserve: ['b'], settings: { wins: 0, losses: 1 } }, playersData: { a: { full_name: 'Starter', position: 'WR', team: 'KC', age: 25 }, b: { full_name: 'Reserve', position: 'QB' } }, statsData: { a: { gp: 2, points: -4 } } };
    const root = { localStorage: { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) },
        OD: { getCurrentUserId: () => account }, WR: {}, App: { calcRawPts: stats => stats.points }, S: { currentLeagueId: 'another-league', nflState: { week: 7 } }, wrIsPro: () => true,
        dhqAI: async (...args) => { calls.push(args); return 'Consider our roster before making a move.'; },
        addEventListener: (type, fn) => events.set(type, fn), removeEventListener: (type, fn) => { if (events.get(type) === fn) events.delete(type); }, ...overrides };
    vm.runInNewContext(source, { window: root, console });
    const api = root.WR.MissionAlex;
    function conversation() { const scope = api.scopeFor(props); return api.createConversation({ scope, isCurrent: () => api.scopeFor(props).key === scope.key, currentDecision: decision=>api.currentDecision(decision,props), context: feedback => api.buildContext(props, feedback), onChange() {} }); }
    return { root, api, stored, calls, events, conversation, props: () => props, setProps: p => { props = { ...props, ...p }; }, setAccount: id => { account = id; } };
}

test('open/prefill is manual and the supported AI action receives full conversation turns', async () => {
    const h = harness(), chat = h.conversation();
    chat.open({ title: 'Waiver plan', prompt: 'Should I add this player?' });
    assert.equal(chat.state.title, 'Waiver plan'); assert.equal(h.calls.length, 0);
    await chat.send();
    assert.equal(h.calls[0][0], 'strategy-analysis'); assert.equal(h.calls[0][1], 'Should I add this player?');
    assert.match(h.calls[0][2], /"name":"Starter"/); assert.equal(chat.state.messages.length, 2);
    chat.setDraft('How does that affect my bench?'); await chat.send();
    assert.deepEqual(Array.from(h.calls[1][3].messages, m => m.role), ['user', 'assistant', 'user']);
    assert.equal(h.calls[1][3].messages[1].content, 'Consider our roster before making a move.');
    chat.close(); chat.open(); assert.equal(chat.state.messages.length, 4, 'Reopening retains this visit’s conversation');
});

test('context preserves negative and zero evidence, missingness, reserve status and league format', () => {
    const h = harness(), context = h.api.buildContext(h.props(), []);
    assert.match(context, /"loadedStatsPPG":-2/); assert.match(context, /"wins":0/);
    assert.match(context, /"rosterStatus":"reserve"/); assert.match(context, /"name":"Unknown player"/);
    assert.match(context, /"week":null/, 'Another league’s global week is not reused');
    assert.match(context, /"loadedStatsGames":null/); assert.match(context, /never claim to have submitted/);
    assert.match(context, /Missing|unknown/);
});

test('conversation context applies current global topics without treating them as league capabilities', async () => {
    let preferences = { focus: { cups: false, performance: false, trades: true }, channel: { inApp: false } };
    const h = harness({ WR: { AlexSettings: { get: () => preferences } } });
    const chat = h.conversation();
    chat.setDraft('What should I focus on this week?'); await chat.send();
    const context = h.calls[0][2];
    const topicLine = context.split('\n').find(line => line.startsWith('Global Alex topic preferences: '));
    const topics = JSON.parse(topicLine.slice('Global Alex topic preferences: '.length));
    assert(topics.muted.includes('cups'));
    assert(topics.muted.includes('performance'));
    assert(topics.enabled.includes('trades'));
    assert.equal(topics.inAppCards, false);
    assert.match(context, /Do not volunteer muted topics/);
    assert.match(context, /direct user question about a muted topic overrides/);
    assert.match(context, /inAppCards preference never blocks a direct reply/);
    assert.match(context, /never infer a competition from fantasy format alone/);
    assert.match(context, /A topic being enabled is not evidence/);
    preferences = { ...preferences, focus: { ...preferences.focus, cups: true } };
    chat.setDraft('Does this league have a Cup?'); await chat.send();
    const updated = JSON.parse(h.calls[1][2].split('\n').find(line => line.startsWith('Global Alex topic preferences: ')).slice('Global Alex topic preferences: '.length));
    assert(updated.enabled.includes('cups'), 'Each reply reads current settings rather than a stale chat-open snapshot');
    assert.match(h.calls[1][2], /requested competition is unconfirmed, say what is unknown/);
});

test('ratings persist by authenticated account, league and season and inform subsequent prompts', async () => {
    const h = harness(), chat = h.conversation();
    chat.setDraft('What is my priority?'); await chat.send(); const id = chat.state.messages[1].id;
    chat.vote(id, 'up'); assert.match(chat.state.notice, /Preference saved/);
    chat.setDraft('Give me another suggestion.'); await chat.send();
    assert.match(h.calls[1][2], /"rating":"helpful"/); assert.match(h.calls[1][2], /What is my priority/);
    assert.equal(h.conversation().state.feedback.length, 1);
    h.setAccount('account-b'); assert.equal(h.conversation().state.feedback.length, 0);
    h.setAccount('account-a'); h.setProps({ currentLeague: { ...h.props().currentLeague, league_id: 'league-b' } });
    assert.equal(h.conversation().state.feedback.length, 0);
    h.setProps({ currentLeague: { ...h.props().currentLeague, league_id: 'league-a', season: 2027 } });
    assert.equal(h.conversation().state.feedback.length, 0);
});

test('negative feedback can be changed, removed and cleared without a league mutation', async () => {
    const h = harness(), before = JSON.stringify(h.props()), chat = h.conversation();
    chat.setDraft('Read my roster'); await chat.send(); const id = chat.state.messages[1].id;
    chat.vote(id, 'down'); assert.equal(chat.state.feedback[0].vote, 'down');
    chat.vote(id, 'up'); assert.equal(chat.state.feedback.length, 1); assert.equal(chat.state.feedback[0].vote, 'up');
    chat.vote(id, 'up'); assert.equal(chat.state.feedback.length, 0);
    assert.match(chat.state.notice, /Preference removed/);
    chat.setDraft('Next question'); await chat.send();
    assert.equal(chat.state.notice, '');
    chat.vote(id, 'down'); chat.forget(); assert.equal(h.conversation().state.feedback.length, 0);
    chat.clear(); assert.equal(chat.state.notice, '');
    assert.equal(JSON.stringify(h.props()), before);
});

test('storage failure and provider-local identity use session feedback truthfully', async () => {
    const h = harness(); h.setAccount(null); h.setProps({ currentLeague: { ...h.props().currentLeague, _mfl: true } });
    assert.equal(h.api.scopeFor(h.props()).storageKey, null);
    const chat = h.conversation(); chat.setDraft('Help'); await chat.send(); chat.vote(chat.state.messages[1].id, 'up');
    assert.match(chat.state.notice, /for this visit/); assert.equal(h.stored.size, 0);
    h.root.localStorage.setItem = () => { throw new Error('blocked'); }; h.setAccount('account-a');
    const signed = h.conversation(); signed.setDraft('Help'); await signed.send(); signed.vote(signed.state.messages[1].id, 'up');
    assert.equal(signed.state.feedback.length, 1); assert.match(signed.state.notice, /for this visit/);
    signed.vote(signed.state.messages[1].id, 'up');
    assert.match(signed.state.notice, /removed for this visit/);
});

test('late replies cannot cross an account or league change or component disposal', async () => {
    for (const change of ['account', 'league', 'dispose', 'clear']) {
        let resolve;
        const h = harness({ dhqAI: () => new Promise(r => { resolve = r; }) }), chat = h.conversation();
        chat.setDraft('Private question'); const sending = chat.send();
        if (change === 'account') h.setAccount('account-b');
        if (change === 'league') h.setProps({ currentLeague: { league_id: 'league-b' } });
        if (change === 'dispose') chat.dispose();
        if (change === 'clear') chat.clear();
        resolve('Private answer'); await sending;
        assert.equal(chat.state.messages.some(x => x.content === 'Private answer'), false, change);
        if (change === 'clear') assert.equal(chat.state.pending, false);
    }
});

test('failed/empty AI replies restore the editable question and retry does not duplicate history', async () => {
    const h = harness({ dhqAI: async () => { throw new Error('network'); } }), chat = h.conversation();
    chat.setDraft('What next?'); await chat.send();
    assert.equal(chat.state.pending, false); assert.equal(chat.state.draft, 'What next?'); assert.equal(chat.state.messages.length, 0);
    assert.match(chat.state.error, /ready to retry/);
    h.root.dhqAI = async () => ''; await chat.send(); assert.equal(chat.state.messages.length, 0);
    h.root.dhqAI = async () => ({ text: 'A useful answer' }); await chat.send(); assert.equal(chat.state.messages.length, 2);
});

test('a pending request cannot be doubled and a newly typed draft survives a failed request', async () => {
    let reject, requests = 0;
    const h = harness({ dhqAI: () => { requests++; return new Promise((_, r) => { reject = r; }); } }), chat = h.conversation();
    chat.setDraft('First'); const pending = chat.send(); chat.setDraft('Second'); await chat.send(); assert.equal(requests, 1);
    reject(new Error('network')); await pending; assert.equal(chat.state.draft, 'Second'); assert.equal(chat.state.pending, false);
});

test('access and unavailable transport are checked at Send, including prefills', async () => {
    const h = harness({ wrIsPro: () => false }), chat = h.conversation(); chat.open({ prompt: 'Help' }); await chat.send();
    assert.equal(h.calls.length, 0); assert.match(chat.state.error, /access/);
    h.root.wrIsPro = () => true; h.root.dhqAI = undefined; await chat.send();
    assert.match(chat.state.error, /not available/); assert.equal(chat.state.draft, 'Help');
});

test('malformed stored ratings are ignored and stored examples are bounded', () => {
    const h = harness(), scope = h.api.scopeFor(h.props());
    h.stored.set(scope.storageKey, '{broken'); assert.equal(h.api.readFeedback(scope.storageKey).length, 0);
    h.stored.set(scope.storageKey, JSON.stringify([{id:'x',vote:'up',question:'a'.repeat(2000),answer:'b'.repeat(3000)},{id:'bad',vote:'other'}]));
    const feedback = h.api.readFeedback(scope.storageKey); assert.equal(feedback.length, 1); assert.equal(feedback[0].question.length, 500); assert.equal(feedback[0].answer.length, 700);
});

function component(h) {
    const refs = [], states = [], effects = [];
    let cursor = 0;
    h.root.React = {
        createElement: (type, props, ...children) => ({type,props:props || {},children}),
        useState: initial => { const i = cursor++; if (!(i in states)) states[i] = initial; return [states[i], value => {states[i] = typeof value === 'function' ? value(states[i]) : value;}]; },
        useRef: initial => {const i = cursor++; return refs[i] || (refs[i] = {current:initial});},
        useEffect: fn => {effects.push(fn);},
    };
    const render = () => { cursor = 0; return h.root.WrMissionAlex(h.props()); };
    assert.equal(render(), null); const cleanup = effects[0]();
    const walk = node => node && typeof node === 'object' ? [node,...(node.children || []).flat(Infinity).flatMap(walk)] : [];
    return { render, cleanup, nodes: () => walk(render()) };
}

test('cross-app listeners prefill without spending AI calls and leave draft events to Draft Room', () => {
    const h = harness(), { render, cleanup, nodes } = component(h);
    h.events.get('wr:ask-open')({detail:{title:'Waiver plan',prompt:'Assess this add'}});
    const tree = render(); assert(tree); assert.equal(h.calls.length, 0);
    assert.equal(nodes().find(x => x.type === 'textarea').props.value, 'Assess this add');
    h.setProps({activeTab:'draft'}); render();
    h.events.get('wr:ask-open')({detail:{prompt:'Draft-only question'}});
    assert.equal(nodes().find(x => x.type === 'textarea').props.value, 'Assess this add', 'Draft action requests remain owned by Draft Room');
    h.events.get('wr:mission-alex-open')({detail:{prompt:'How does my draft affect my roster?'}});
    assert.equal(nodes().find(x => x.type === 'textarea').props.value, 'How does my draft affect my roster?', 'The explicit global Alex button opens on Draft too');
    assert.match(h.api.buildContext(h.props(), []), /\"screen\":\"draft\"/);
    assert.equal(h.calls.length, 0);
    cleanup(); assert.equal(h.events.size, 0);
});

function transport() {
    const h = harness({ AbortController });
    const requests = [], panels = [];
    h.root.document = {
        body: { appendChild: panel => panels.push(panel) },
        getElementById: id => panels.find(panel => panel.id === id),
        createElement: tag => ({ tag, children: [], style: {}, setAttribute(key, value) { this[key] = value; },
            appendChild(child) { this.children.push(child); }, remove() { panels.splice(panels.indexOf(this), 1); } }),
    };
    h.root.OD.getSessionToken = () => 'x.' + btoa(JSON.stringify({ sub: h.root.OD.getCurrentUserId() })) + '.x';
    const sessionStorage = { getItem() {}, removeItem() {} };
    const ctx = vm.createContext({ window: h.root, localStorage: h.root.localStorage, sessionStorage, URL, atob, canAccess: () => true,
        // Deliberately ignore abort in this stub. A discarded response must be
        // harmless even if cancellation arrives after the response body.
        fetch: (url, args) => new Promise(resolve => requests.push({ context: JSON.parse(args.body).context, signal: args.signal,
            reply: data => resolve({ ok: true, json: async () => data }) })) });
    for (const file of ['reconai-shared/dhq-ai.js', 'js/shared/ai-access.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
    return { h, requests, panels };
}

const grounded = { analysis: 'Verified answer', grounding: { sources: [
    { url: 'https://fixture.invalid/table', title: 'Weekly scoring' }, { url: 'https://fixture.invalid/table', title: 'Repeated' },
    null, { url: 'javascript:void(0)' }, { url: 'http://fixture.invalid/insecure' }, { url: 'https://user:password@fixture.invalid/' },
    { url: 'https://other.invalid', title: {} },
], searchSuggestions: '<a href="https://fixture.invalid/search">Search</a>' } };

test('the actual shared transport keeps attribution with each answer and preserves other AI surfaces', async () => {
    const { h, requests, panels } = transport(), chat = h.conversation();
    chat.setDraft('Any news?');
    const sent = chat.send();
    const other = h.root.dhqAI('strategy-analysis', 'Review my new strategy', 'Separate strategy context');
    assert.equal(requests[0].context.useWebSearch, true);
    assert.doesNotMatch(requests[0].context.messages[0].content, /The user just set their team strategy/);
    assert.match(requests[1].context.messages[0].content, /The user just set their team strategy/);
    requests[1].reply(grounded);
    assert.equal(await other, grounded.analysis);
    assert.equal(panels.length, 1);
    const panel = panels[0];
    assert.equal(panel.children.find(node => node.tag === 'ul').children.length, 2);
    assert.equal(panel.children.find(node => node.tag === 'iframe').referrerPolicy, 'no-referrer');
    requests[0].reply(grounded); await sent;
    assert.deepEqual(panels, [panel], 'The chat reply cannot replace another surface’s source panel');
    const answer = chat.state.messages[1];
    assert.equal(answer.content, grounded.analysis);
    assert.deepEqual(Array.from(answer.attribution.sources, item => item.title), ['Weekly scoring', 'other.invalid']);
    const suggestions = answer.attribution.suggestions;
    assert.doesNotMatch(suggestions.sandbox, /allow-scripts|allow-same-origin|allow-forms/);
    assert.match(suggestions.srcDoc, /default-src 'none'.*fixture.invalid\/search/);
    assert.equal(suggestions.referrerPolicy, 'no-referrer');
    chat.vote(answer.id, 'up');
    assert.doesNotMatch(JSON.stringify([...h.stored]), /fixture.invalid|Weekly scoring/);
    chat.setDraft('What else?'); const follow = chat.send();
    assert.doesNotMatch(JSON.stringify(requests[2].context), /fixture.invalid|Weekly scoring/);
    requests[2].reply({ analysis: 'Next answer', grounding: { sources: [null, { url: 'invalid' }] } }); await follow;
    assert.equal(chat.state.messages[3].attribution, null);
    assert.equal(chat.state.messages[1], answer);
    chat.clear();
    assert.equal(chat.state.messages.length, 0);
});

test('empty, late, cancelled and replaced chat responses cannot mount a source panel', async () => {
    for (const change of ['empty', 'clear', 'account', 'league', 'season', 'roster', 'dispose']) {
        const { h, requests, panels } = transport(), chat = h.conversation();
        chat.setDraft('First question'); const first = chat.send();
        if (change === 'account') h.setAccount('account-b');
        if (change === 'league') h.setProps({ currentLeague: { league_id: 'league-b' } });
        if (change === 'season') h.setProps({ currentLeague: { ...h.props().currentLeague, season: 2027 } });
        if (change === 'roster') h.setProps({ myRoster: { ...h.props().myRoster, roster_id: 8 } });
        if (change === 'dispose') chat.dispose();
        if (change === 'clear') {
            chat.clear(); chat.setDraft('Next question'); const second = chat.send();
            requests[1].reply({ analysis: 'Next reply' }); await second;
        }
        if (['clear', 'dispose'].includes(change)) assert.equal(requests[0].signal.aborted, true, change);
        requests[0].reply(change === 'empty' ? { ...grounded, analysis: '  ' } : grounded);
        await first;
        assert.equal(panels.length, 0, change);
        assert(!chat.state.messages.some(message => message.attribution || message.content === grounded.analysis), change);
        if (change === 'clear') assert.equal(chat.state.messages[1].content, 'Next reply');
        if (change === 'empty') assert.equal(chat.state.draft, 'First question');
    }
});

test('the rendered thread owns HTTPS links and sandboxed suggestions until New chat', async () => {
    const { h, requests } = transport(), { nodes, cleanup } = component(h);
    h.events.get('wr:mission-alex-open')({ detail: { prompt: 'Latest updates' } });
    nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    requests[0].reply(grounded); await new Promise(resolve => setImmediate(resolve));
    const thread = nodes(), links = thread.filter(node => node.type === 'a' && node.props.target === '_blank');
    assert.equal(links.length, 2);
    assert(links.every(node => /^https:/.test(node.props.href) && node.props.rel === 'noopener noreferrer'));
    assert.equal(thread.find(node => node.type === 'iframe').props.title, 'Google Search suggestions');
    assert(thread.some(node => node.type === 'summary' && node.children[0] === '2 sources'));
    const prefs = thread.find(node => node.props.className === 'mc-alex-preferences');
    assert.match(JSON.stringify(prefs), /on this device.*this league.*this visit/);
    assert.doesNotMatch(JSON.stringify(prefs), /Alex suggests moves/);
    thread.find(node => node.type === 'button' && node.children[0] === 'New chat').props.onClick();
    assert(!nodes().some(node => node.type === 'iframe' || node.props.className === 'mc-alex-sources'));
    cleanup();
});

test('weekly starter evidence is scoped to a visible conversation and never falls back to a stale lineup', async () => {
    const h = harness(), opts = [];
    vm.runInNewContext(fs.readFileSync('js/shared/league-live-scores.js', 'utf8'), { window: h.root });
    h.root.S = { currentLeagueId: 'league-a', nflState: { season: 2026, week: 7 } };
    h.setProps({ myRoster: { ...h.props().myRoster, roster_id: 1 } });
    const row = { roster_id: 1, starters: ['replacement', '0'] };
    const board = { supported: true, status: 'ready', week: 7, rows: [row], updatedAt: Date.now() };
    h.root.App.LeagueLiveScores.useScores = o => { opts.push(o); return board; };
    const { nodes, cleanup } = component(h);
    assert.equal(opts[0].enabled, false);
    h.events.get('wr:mission-alex-open')({ detail: { prompt: 'Review my starters' } });
    nodes().find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.equal(opts.at(-1).enabled, true); assert.equal(opts.at(-1).week, 7);
    const read = prompt => JSON.parse(prompt.split('Current league evidence: ')[1].split('\n')[0]);
    const active = read(h.calls[0][2]);
    assert.equal(active.lineupKnown, true);
    assert.equal(active.roster.find(player => player.id === 'a').rosterStatus, 'bench');
    assert.equal(active.roster.find(player => player.id === 'replacement').rosterStatus, 'starter');
    assert(!active.roster.some(player => player.id === '0'));
    nodes().find(node => node.props['aria-label'] === 'Close Alex').props.onClick();
    nodes(); assert.equal(opts.at(-1).enabled, false); cleanup();
    const context = (change, league = h.props().currentLeague) => read(h.api.buildContext({ ...h.props(), currentLeague: league, scoreBoard: { ...board, ...change } }, []));
    for (const patch of [{ status: 'loading' }, { status: 'stale' }, { updatedAt: Date.now() - 180000 }, { week: 6 },
        { rows: [row, row] }, { rows: [{ ...row, starters: ['x', 'x'] }] }, { rows: [{ ...row, starters: ['x'] }] }, { rows: [] }]) {
        const uncertain = context(patch);
        assert.equal(uncertain.lineupKnown, false);
        assert.match(uncertain.limitations, /Do not infer starter counts/);
        assert.equal(uncertain.roster.find(player => player.id === 'a').rosterStatus, 'unknown');
        assert(!uncertain.roster.some(player => ['starter', 'bench'].includes(player.rosterStatus)));
    }
    const alternate = context({ status: 'unsupported' }, { ...h.props().currentLeague, _mfl: true });
    assert.equal(alternate.roster.find(player => player.id === 'a').rosterStatus, 'starter');
    assert.deepEqual(h.props().myRoster.starters, ['a']);
});
test('a scoped waiver question attaches evidence to one turn only and keeps it out of the transcript, feedback and retries after dismissal', async () => {
    const h = harness(), chat = h.conversation();
    const payload = { kind:'waiver-plan', title:'Waivers', prompt:'Should I add Cooper this week?', evidence:{
        leagueId:'league-a', season:2026, selectedPlan:{ pid:'cooper', dropPid:'kicker2', weeklyGain:6, rosGain:-8 }
    }};
    chat.open({...payload,evidence:{...payload.evidence,leagueId:'league-b'}});
    chat.open({...payload,evidence:{...payload.evidence,season:2027}});
    assert.equal(chat.state.open,false);
    chat.open(payload);
    assert.equal(chat.state.draft,payload.prompt);
    chat.setDraft(payload.prompt + ' I have $9 left.');
    payload.evidence.selectedPlan.dropPid = 'old-qb';
    await chat.send();
    const [,question,context,meta] = h.calls[0];
    assert.equal(question,payload.prompt+' I have $9 left.');
    assert.match(context,/"dropPid":"kicker2"/); assert.match(context,/"rosGain":-8/);
    assert.doesNotMatch(JSON.stringify(meta.messages), /selectedPlan|kicker2/);
    chat.vote(chat.state.messages.at(-1).id,'up');
    assert.doesNotMatch(JSON.stringify(chat.state),/selectedPlan|kicker2/);
    chat.setDraft('And my bench?'); await chat.send();
    assert.doesNotMatch(h.calls[1][2], /selectedPlan|kicker2/);
    chat.open(payload); chat.close(); chat.open();
    assert.equal(chat.state.draft,'');
    for (const reset of [()=>chat.clear(),()=>chat.setDraft(''),()=>chat.open({prompt:'Other topic'})]) {
        chat.open(payload); reset(); chat.setDraft('My lineup?'); await chat.send();
        assert.doesNotMatch(h.calls.at(-1)[2],/selectedPlan|old-qb/);
    }
});
test('a failed analysis keeps the exact question and measured terms available for retry',async () => {
    const h=harness(), chat=h.conversation(), send=h.root.dhqAI;
    h.root.dhqAI=async()=>{throw new Error('Offline');};
    chat.open({kind:'waiver-plan',prompt:'Should I hold?',evidence:{leagueId:'league-a',selectedPlan:{rosGain:0}}});
    await chat.send(); assert.equal(chat.state.draft,'Should I hold?');
    h.root.dhqAI=send; await chat.send(); assert.match(h.calls[0][2],/"rosGain":0/);
});
test('waiver evidence must still match the roster and week when sending',async()=>{
    const h=harness(), chat=h.conversation();
    h.root.App.WeeklyProj={currentWeek:()=>7};
    const evidence={leagueId:'league-a',rosterPlayerIds:['missing','a','b'],week:7,candidates:[{pid:'k',position:'K',dropPid:'a'}]};
    const open=()=>chat.open({kind:'waiver-plan',prompt:'Kicker?',evidence});
    open(); h.root.App.WeeklyProj.currentWeek=()=>8;
    await chat.send(); assert.equal(h.calls.length,0);
    h.root.App.WeeklyProj.currentWeek=()=>7; h.root.App.WaiverDropPolicy={dropRestriction:()=> 'Locked'};
    open(); await chat.send(); assert.equal(h.calls.length,0);
    delete h.root.App.WaiverDropPolicy;
    h.setProps({myRoster:{...h.props().myRoster,players:['a','b']}});
    await chat.send(); assert.equal(h.calls.length,0);
    h.setProps({myRoster:{...h.props().myRoster,players:['a','b','missing']}});
    open(); await chat.send(); assert.equal(h.calls.length,1);
});
test('taxi, ownership, bid and game changes invalidate a pending waiver explanation',async()=>{
    const h=harness(),chat=h.conversation(),app=h.root.App;
    const evidence={leagueId:'league-a',week:7,horizon:'week',taxi:[],reserve:['b'],ir:[],
        selectedPlan:{pid:'wire',position:'WR',injury:null},budget:{remaining:20,minimum:1}};
    h.props().playersData.wire={team:'CLE',position:'WR'};
    const check={ok:true,owners:{},copies:1}, budget={remaining:20,minBid:1};
    let status='upcoming',complete;
    app.WeeklyProj={currentWeek:()=>7,gameStatusFor:()=>status};
    app.RecommendationEligibility={check:()=>check};
    app.FaabPolicy={read:()=>budget};
    const open=()=>chat.open({kind:'waiver-plan',prompt:'Worth it?',evidence});
    check.owners.wire=1;open();await chat.send();assert.match(chat.state.error,/decision has changed/);
    check.owners.wire=0;budget.remaining=19;open();await chat.send();assert.match(chat.state.error,/decision has changed/);
    budget.remaining=20;status='live';open();await chat.send();assert.match(chat.state.error,/decision has changed/);
    assert.equal(h.calls.length,0);
    status='upcoming';h.root.dhqAI=()=>new Promise(resolve=>{complete=resolve;});
    open();const pending=chat.send();h.props().myRoster.taxi=['missing'];complete('Old terms');await pending;
    assert.equal(chat.state.messages.length,0);assert.match(chat.state.error,/decision has changed/);
});

test('Taxi evidence expires before sending, after a delayed answer, and on topic changes',async()=>{
    const h=harness(),chat=h.conversation(),app=h.root.App,token={internal:'taxi-secret'};
    const taxiPromotion={player:'Taxi WR',additionalPointsOverBestActive:4};
    const open=()=>chat.open({kind:'league-outlook',prompt:'What should I do next?',taxiCheck:token,
        evidence:{leagueId:'league-a',season:2026,week:7,taxiPromotion}});
    let enabled=true,live=taxiPromotion,complete;
    app.LeagueLiveScores={currentWeek:()=>7};
    h.root.WR={...h.root.WR,AlexSettings:{isTopicEnabled:t=>t!=='startSit'||enabled}};
    app.RosterLineupLens={taxiEvidence:(handle,league,roster,week)=>{
        assert.equal(handle,token);assert.equal(league.league_id,'league-a');assert.equal(roster,h.props().myRoster);assert.equal(week,7);return live;
    }};
    open();live=null;await chat.send();assert.match(chat.state.error,/decision has changed/);
    live=taxiPromotion;open();enabled=false;await chat.send();assert.match(chat.state.error,/decision has changed/);
    assert.equal(h.calls.length,0);
    enabled=true;open();await chat.send();assert.match(h.calls[0][2],/"additionalPointsOverBestActive":4/);
    assert.doesNotMatch(JSON.stringify(h.calls[0]),/taxi-secret/);
    chat.setDraft('What about tight ends?');await chat.send();
    assert.doesNotMatch(h.calls[1][2],/additionalPointsOverBestActive|taxi-secret/);
    h.root.dhqAI=()=>new Promise(resolve=>{complete=resolve;});
    chat.clear();open();const pending=chat.send();live={...taxiPromotion,additionalPointsOverBestActive:2};
    complete('Stale promotion');await pending;
    assert.equal(chat.state.messages.length,0);assert.match(chat.state.error,/decision has changed/);
});
