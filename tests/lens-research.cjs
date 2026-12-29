'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const directory = path.resolve(__dirname, '..');
const clean = value => JSON.parse(JSON.stringify(value));
const stamp = '2026-10-23T22:00:00.000Z';
const league = { league_id: '1234567890123456789', season: '2026' };
const field = (id, type = 'number') => ({ id, label: id, type });
const fields = [field('name', 'string'), field('position', 'string'), field('teamName', 'string'), field('teamRecord', 'string'), field('teamWinPct'), field('ppg'), field('value'), field('positionRank')];
const evidence = {
    datasets: [{ id: 'targets', source: 'tradeTargets', fields, rows: [{ name: 'Real Player', position: 'WR', teamName: 'Losing Team', teamRecord: '2–5', teamWinPct: 28.57, ppg: 18.3, value: null, positionRank: 7 }], status: 'partial', note: 'Dynasty values unavailable; ranking uses reported PPG.', asOf: stamp, sourceIds: ['league_records'] }],
    sources: [{ id: 'league_records', title: 'Connected league records and scoring', url: 'https://api.sleeper.app/v1/league/1234567890123456789/rosters', asOf: stamp }], warnings: ['Dynasty values unavailable.'],
};
const plan = { version: 1, needs: [{ id: 'targets', source: 'tradeTargets', columns: fields.map(item => item.id), filters: [{ field: 'teamWinPct', op: 'lt', value: 50 }], sort: { field: 'ppg', direction: 'desc' }, limit: 60 }], researchQuestion: null, assumptions: ['Bad teams means losing fantasy teams.'], reuseEvidence: false };
const design = () => ({ version: 1, reply: 'I ranked players on losing fantasy teams using reported PPG.', composition: { version: 1, title: 'Players worth a conversation', subtitle: 'Losing fantasy teams; reported PPG ranking', theme: { accent: '#62c7b4', style: 'analytic' }, blocks: [
    { id: 'targets_chart', kind: 'chart', title: 'Production on losing fantasy teams', datasetId: 'targets', sourceIds: ['league_records'], span: 8, tabletSpan: 12, visual: { mark: 'point', encoding: { x: { field: 'teamWinPct', type: 'quantitative' }, y: { field: 'ppg', type: 'quantitative' }, color: { field: 'position', type: 'nominal' }, tooltip: [{ field: 'name', type: 'nominal' }, { field: 'ppg', type: 'quantitative' }] } }, mobileVisual: { mark: 'bar', encoding: { x: { field: 'ppg', type: 'quantitative' }, y: { field: 'name', type: 'nominal' } } } },
    { id: 'ranked_players', kind: 'table', title: 'Player evidence', datasetId: 'targets', columns: ['name', 'position', 'teamName', 'teamRecord', 'ppg', 'value'], sourceIds: ['league_records'], span: 12, tabletSpan: 12 },
    { id: 'scope_note', kind: 'text', title: 'What this means', body: 'The listed player has reported production on a losing fantasy team. Owner willingness to trade is unknown.', sourceIds: ['league_records'], span: 4, tabletSpan: 12 },
] } });
const response = value => ({ analysis: JSON.stringify(value) });
function setup() {
    const storage = new Map(), calls = [], reads = [], progress = [];
    let account = 'one';
    const window = { WR: {}, S: { currentLeague: league }, atob: value => Buffer.from(value, 'base64').toString('utf8'), localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } };
    const context = vm.createContext({ window, URL, console, Date });
    for (const file of ['js/shared/lens-composition.js', 'js/shared/dashboard-builder.js', 'js/shared/lens-research.js']) vm.runInContext(fs.readFileSync(path.join(directory, file), 'utf8'), context);
    window.WR.LensData = { catalog: () => [{ id: 'tradeTargets', fields }], resolve: async needs => { reads.push(clean(needs)); return clean(evidence); } };
    window.OD = { getSessionToken: () => 'header.' + Buffer.from(JSON.stringify({ sub: account, exp: Date.now() / 1000 + 60 })).toString('base64url') + '.signature', callAI: async args => { calls.push(clean({ ...args, signal: undefined })); return response(args.context.callType === 'lens-plan' ? plan : design()); } };
    const builder = window.WR.DashboardBuilder;
    const catalog = builder.catalog({ old: { label: 'Old section', sizes: ['md'], metrics: [] } });
    const options = { prompt: 'Find the best players on bad teams to trade for', layout: [], catalog, league, dataContext: { currentLeague: league, secret: 'never send this context field to AI' }, onProgress: message => progress.push(message) };
    return { window, builder, catalog, options, calls, reads, progress, storage, account: next => { account = next; } };
}
async function main() {
    let tests = 0;
    const test = async (name, run) => { await run(); tests++; console.log('PASS ' + name); };
    await test('plans and resolves actual scoped evidence before composing a unique responsive lens', async () => {
        const s = setup(), result = await s.builder.request(s.options);
        assert.deepEqual(s.calls.map(call => call.context.callType), ['lens-plan', 'lens-compose']);
        assert(s.calls.every(call => call.inlineGrounding === true && call.context.maxTokens === 4000 && call.context.useWebSearch === false));
        assert.equal(s.reads[0][0].source, 'tradeTargets');
        const comp = result.layout[0].composition;
        assert.equal(comp.datasets[0].rows[0].ppg, 18.3);
        assert.equal(comp.datasets[0].rows[0].value, null);
        assert.equal(comp.blocks[0].visual.mark, 'point');
        assert.equal(comp.blocks[0].mobileVisual.mark, 'bar');
        assert(comp.blocks.every(block => ['chart', 'table', 'metric'].includes(block.kind)));
        assert.equal(comp.subtitle, undefined);
        assert.match(comp.research.notes, /losing fantasy teams/);
        assert(!JSON.stringify(s.calls).includes('never send this context field'));
        assert(!JSON.stringify(s.calls).includes('.signature'));
        assert(s.progress.length >= 3);
        assert.equal(s.storage.size, 0, 'research only creates a preview');
    });
    await test('only verified reporting is retained in research disclosure, outside the visual canvas', async () => {
        const s = setup();
        s.window.OD.callAI = async args => {
            s.calls.push(args);
            if (args.context.callType === 'lens-plan') return response({ ...plan, researchQuestion: 'Current public reporting on Real Player' });
            if (args.context.callType === 'lens-sources') return { ...response({ facts: [{ text: 'The team reported a practice update.', sourceUrls: ['https://www.nfl.com/news/real-update'] }, { text: 'Invented claim', sourceUrls: ['https://fake.example/no-evidence'] }], note: '' }), grounding: { sources: [{ title: 'Team practice report', url: 'https://www.nfl.com/news/real-update' }, { title: 'Unsafe', url: 'javascript:alert(1)' }] } };
            const answer = design(); answer.composition.blocks.push({ id: 'reporting', kind: 'text', title: 'Reported update', body: 'The team reported a practice update.', sourceIds: ['web_1'], span: 12, tabletSpan: 12 }); return response(answer);
        };
        const result = await s.builder.request(s.options), compose = JSON.parse(s.calls.at(-1).context.messages[0].content);
        assert.equal(s.calls[1].context.useWebSearch, true);
        assert.equal(compose.verifiedWebFacts.length, 1);
        assert.equal(result.layout[0].composition.sources.length, 2);
        assert.match(result.layout[0].composition.research.notes, /The team reported a practice update\. Sources: Team practice report\./);
        assert(result.layout[0].composition.blocks.every(block => block.kind !== 'text'));
        assert(!JSON.stringify(result).includes('fake.example'));
        assert(!JSON.stringify(compose).includes('Invented claim'));
    });
    await test('unverified web output remains unavailable while connected data still produces a useful preview', async () => {
        const s = setup();
        s.window.OD.callAI = async args => args.context.callType === 'lens-plan' ? response({ ...plan, researchQuestion: 'Current reporting' }) : args.context.callType === 'lens-sources' ? response({ facts: [{ text: 'Unsourced claim', sourceUrls: ['https://invented.example'] }] }) : response(design());
        const result = await s.builder.request(s.options);
        assert.equal(result.layout[0].composition.sources.length, 1);
        assert.match(result.layout[0].composition.research.notes, /No verifiable linked reporting/);
    });
    await test('visual edits preserve complete long reporting and its source links within the disclosure limit', async () => {
        const s = setup();
        const facts = Array.from({ length: 6 }, (_, index) => ({ text: 'Verified public report ' + index + '. ' + 'Season context. '.repeat(34) + 'Return date remains unconfirmed.', sourceUrls: ['https://www.nfl.com/news/report-' + index] }));
        const sources = facts.map((fact, index) => ({ title: 'Official report ' + index, url: fact.sourceUrls[0] }));
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ ...plan, researchQuestion: 'Current public reporting' });
            if (args.context.callType === 'lens-sources') return { ...response({ facts, note: '' }), grounding: { sources } };
            return response(design());
        };
        const first = await s.builder.request(s.options), original = clean(first.layout);
        const originalNotes = first.layout[0].composition.research.notes;
        assert(originalNotes.length > 3000 && originalNotes.length <= 4000);
        assert(originalNotes.includes(facts.at(-1).text), 'complete facts retain their final uncertainty qualifier');
        assert(originalNotes.endsWith('Sources: Official report 5.'));
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ version: 1, needs: [], researchQuestion: null, reuseEvidence: true, assumptions: [] });
            const supplied = JSON.parse(args.context.messages[0].content);
            assert.equal(supplied.notes[0], originalNotes, 'the composer also receives the preserved reporting');
            return response(design());
        };
        let edited = first;
        for (let index = 0; index < 2; index++) edited = await s.builder.request({ ...s.options, prompt: 'Make the chart blue', layout: edited.layout });
        assert.equal(edited.layout[0].composition.research.notes, originalNotes);
        assert.deepEqual(clean(edited.layout[0].composition.sources), original[0].composition.sources);
        assert.deepEqual(clean(first.layout), original, 'edits do not mutate the saved snapshot');
        // An already full valid disclosure must survive without partial entries.
        edited.layout[0].composition.research.notes = originalNotes.padEnd(4000, '.');
        const fullNotes = edited.layout[0].composition.research.notes;
        s.window.OD.callAI = async args => args.context.callType === 'lens-plan' ? response({ version: 1, needs: [], reuseEvidence: true, assumptions: ['Another assumption.'] }) : response(design());
        const full = await s.builder.request({ ...s.options, prompt: 'Make it purple', layout: edited.layout });
        assert.equal(full.layout[0].composition.research.notes, fullNotes);
        assert.deepEqual(clean(full.layout[0].composition.sources), original[0].composition.sources);
    });
    await test('cosmetic edit reuses evidence and preserves section IDs, old sections and save undo', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        const original = [{ id: 'old_section', key: 'old', size: 'md' }, ...clean(first.layout)];
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ version: 1, needs: [], researchQuestion: null, reuseEvidence: true, assumptions: [] });
            const answer = design(); answer.composition.theme.accent = '#d987ff'; return response(answer);
        };
        const result = await s.builder.request({ ...s.options, prompt: 'Make it purple', layout: original, focusId: first.layout[0].id });
        assert.equal(s.reads.length, 1, 'visual edits make no data reload');
        assert.equal(result.layout[1].id, first.layout[0].id);
        assert.deepEqual(clean(result.layout[0]), original[0]);
        assert.equal(result.layout[1].composition.theme.accent, '#d987ff');
        assert.match(result.layout[1].composition.research.notes, /losing fantasy teams/);
        s.builder.save('one:league', result.layout, s.catalog, original);
        assert.equal(s.builder.readSaved('one:league').layout[1].composition.theme.accent, '#d987ff');
        assert.deepEqual(clean(s.builder.undoSaved('one:league', s.catalog)), original);
    });
    await test('adding a comparison preserves old datasets and remaps conflicting source IDs', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        s.window.WR.LensData.resolve = async () => {
            const next = clean(evidence); next.datasets[0].id = 'comparison'; next.sources[0].title = 'A different verified snapshot'; next.sources[0].asOf = '2026-10-24T12:00:00.000Z'; return next;
        };
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ ...plan, needs: [{ ...plan.needs[0], id: 'comparison' }] });
            const supplied = JSON.parse(args.context.messages[0].content), answer = design();
            const added = supplied.datasets.find(dataset => dataset.id === 'comparison');
            answer.composition.blocks.push({ id: 'added_comparison', kind: 'table', title: 'Added comparison', datasetId: 'comparison', columns: ['name', 'ppg'], sourceIds: added.sourceIds, span: 12, tabletSpan: 12 });
            return response(answer);
        };
        const result = await s.builder.request({ ...s.options, layout: first.layout, prompt: 'Add another comparison' });
        assert.equal(result.layout[0].id, first.layout[0].id);
        assert.equal(result.layout[0].composition.datasets.length, 2);
        assert.equal(result.layout[0].composition.sources.length, 2);
        assert.notEqual(result.layout[0].composition.datasets[0].sourceIds[0], result.layout[0].composition.datasets[1].sourceIds[0]);
    });
    await test('model-supplied rows, unsafe visuals and invented sources fail after one bounded repair', async () => {
        for (const mutate of [answer => { answer.composition.datasets = [{ rows: [{ ppg: 999 }] }]; }, answer => { answer.composition.blocks[0].visual.data = { url: 'https://bad.example' }; }, answer => { answer.composition.blocks[0].sourceIds = ['invented_source']; }]) {
            const s = setup(); let compositions = 0;
            s.window.OD.callAI = async args => { if (args.context.callType === 'lens-plan') return response(plan); compositions++; const answer = design(); mutate(answer); return response(answer); };
            await assert.rejects(s.builder.request(s.options));
            assert.equal(compositions, 2); assert.equal(s.storage.size, 0);
        }
    });
    await test('legacy response parser cannot introduce model-authored research data', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        s.window.OD.callAI = async () => response(first);
        await assert.rejects(s.builder.request({ ...s.options, dataContext: null }), /connected research tools/);
        s.window.OD.callAI = async () => response({ version: 1, reply: 'Kept the lens.', layout: first.layout });
        const unchanged = await s.builder.request({ ...s.options, layout: first.layout, dataContext: null });
        assert.deepEqual(clean(unchanged.layout), clean(first.layout));
    });
    await test('new outputs remove caption prose while old stored text remains valid and untouched', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        const legacy = clean(first.layout);
        legacy[0].composition.subtitle = 'An old explanatory caption';
        legacy[0].composition.blocks.push(clean(design().composition.blocks[2]));
        assert.equal(s.builder.validateLayout(legacy, s.catalog)[0].composition.blocks.at(-1).kind, 'text');
        const before = JSON.stringify(legacy);
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ version: 1, needs: [], researchQuestion: null, reuseEvidence: true, assumptions: [] });
            const answer = design();
            Object.assign(answer.composition.blocks[0], { subtitle: 'Caption', caption: 'Another caption', description: 'Explaining the chart', body: 'Commentary that is not data' });
            return response(answer);
        };
        const result = await s.builder.request({ ...s.options, layout: legacy, prompt: 'Just visuals' });
        assert.equal(JSON.stringify(legacy), before);
        assert.equal(result.layout[0].composition.subtitle, undefined);
        assert(result.layout[0].composition.blocks.every(block => !block.subtitle && !block.caption && !block.description && !block.body && block.kind !== 'text'));
    });
    await test('narrative-only model output must repair to a real visual or fail explicitly', async () => {
        const s = setup(); let compositions = 0;
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response(plan);
            compositions++; const answer = design(); answer.composition.blocks = [answer.composition.blocks[2]]; return response(answer);
        };
        await assert.rejects(s.builder.request(s.options), /at least one chart, table, or metric/);
        assert.equal(compositions, 2);
    });
    await test('malformed bad-team plan falls back to a real typed trade-target query with explicit scope', async () => {
        const s = setup();
        s.window.WR.LensData.resolve = async needs => { s.reads.push(clean(needs)); const result = clean(evidence); result.datasets[0].id = 'trade_targets'; return result; };
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return { analysis: 'not JSON' };
            const answer = design(); answer.composition.blocks.forEach(block => { if (block.datasetId) block.datasetId = 'trade_targets'; }); return response(answer);
        };
        const result = await s.builder.request(s.options);
        assert.equal(s.reads[0][0].filters[0].field, 'teamWinPct');
        assert.equal(s.reads[0][0].sort.field, 'ppg');
        assert.match(result.layout[0].composition.research.notes, /losing fantasy teams/);
    });
    await test('unknown data sources and unbounded plans cannot invoke arbitrary data retrieval', async () => {
        const s = setup();
        for (const bad of [{ ...plan, needs: [{ id: 'secret', source: 'credentials' }] }, { ...plan, needs: Array(7).fill(plan.needs[0]) }]) {
            s.window.OD.callAI = async () => response(bad);
            await assert.rejects(s.builder.request({ ...s.options, prompt: 'Show my roster ages' }));
        }
        assert.equal(s.reads.length, 0);
    });
    await test('one bounded planner correction can recover a source typo before any data load', async () => {
        const s = setup(); let planning = 0;
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response(++planning === 1 ? { ...plan, needs: [{ ...plan.needs[0], source: 'rosters_typo' }] } : plan);
            return response(design());
        };
        const result = await s.builder.request({ ...s.options, prompt: 'Compare player production' });
        assert.equal(planning, 2); assert.equal(s.reads.length, 1); assert.equal(result.layout[0].composition.datasets[0].rows[0].ppg, 18.3);
    });
    await test('ambiguous surnames and punctuated initials reach the planner beyond the roster sample; a short answer resumes the question', async () => {
        const s = setup(), roster = Array.from({ length: 110 }, (_, i) => 'r' + i);
        const playersData = Object.fromEntries(roster.map(id => [id, { full_name: 'Roster ' + id }]));
        Object.assign(playersData, { a: { full_name: 'A.J. Brown' }, b: { full_name: 'Marquise Brown' }, c: { full_name: 'Ja’Marr Chase Jr.' }, d: { full_name: 'Justin Jefferson' }, e: { full_name: 'Ryan Jeff' } });
        const dataContext = { ...s.options.dataContext, playersData, myRoster: { players: roster } };
        const prompt = 'Compare '.padEnd(3950, ' ') + 'Brown vs Jamarr Chase and Jefferson?', clarification = 'Which Brown do you mean, A.J. or Marquise?';
        const turns = [];
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-compose') return response(design());
            turns.push(JSON.parse(args.context.messages[0].content));
            return response(turns.length === 1 ? { version: 1, clarification } : plan);
        };
        const first = await s.builder.request({ ...s.options, dataContext, prompt });
        const ids = turns[0].knownPlayers.map(player => player.id);
        assert(ids.length <= 100 && ['a','b','c','d'].every(id => ids.includes(id)) && !ids.includes('e'));
        assert.equal(first.reply, clarification);
        assert.equal(first.conversationOnly, true);
        assert.equal(s.reads.length, 0);
        const messages = [{ role: 'user', content: prompt }, { role: 'assistant', content: first.reply }];
        const second = await s.builder.request({ ...s.options, dataContext, prompt: 'AJ Brown', messages });
        assert.deepEqual(turns[1].conversation, messages);
        assert.equal(turns[1].knownPlayers[0].id, 'a');
        assert.equal(s.reads.length, 1); assert.equal(second.layout.length, 1);
    });
    await test('a missing reuse flag gets one contextual repair; a saved lens retains the previous query across edits', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        let planning = 0;
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-compose') return response(design());
            const payload = JSON.parse(args.context.messages[0].content);
            assert.equal(payload.previousRequest, s.options.prompt);
            assert.deepEqual(payload.availableEvidence[0].query, plan.needs[0]);
            return response(++planning === 1 ? { version: 1, needs: [] } : { version: 1, reuseEvidence: true });
        };
        const result = await s.builder.request({ ...s.options, prompt: 'Make that a bar chart', layout: first.layout });
        assert.equal(result.layout[0].id, first.layout[0].id);
        assert.equal(planning, 2); assert.equal(s.reads.length, 1);
    });
    await test('an unusable reuse plan on a blank lens retries with the actual question and default columns', async () => {
        const s = setup(), prompt = 'Who should I look at?' + ' More detail.'.repeat(200);
        let planning = 0;
        s.window.OD.callAI = async args => {
            assert.equal(JSON.parse(args.context.messages[0].content).request, prompt);
            if (args.context.callType === 'lens-compose') return response(design());
            return response(++planning === 1 ? { version: 1, reuseEvidence: true } : { ...plan, needs: [{ ...plan.needs[0], columns: [] }] });
        };
        const result = await s.builder.request({ ...s.options, prompt });
        assert.equal(result.layout[0].composition.research.prompt, prompt);
        assert.equal(planning, 2); assert.equal(s.reads[0][0].columns, undefined);
        await assert.rejects(s.builder.request({ ...s.options, prompt: 'x'.repeat(4001) }), /4,000/);
    });
    await test('vague or qualified questions with empty plans ask for direction without overriding the request', async () => {
        for (const prompt of ['Build something', 'Which players on my team are struggling?', 'Find the best players on bad teams to trade for, only QBs under 24']) {
            const s = setup();
            s.window.OD.callAI = async args => { s.calls.push(args); return response({ version: 1, needs: [], researchQuestion: null, reuseEvidence: false }); };
            const result = await s.builder.request({ ...s.options, prompt });
            assert.equal(s.calls.length, 2); assert.equal(s.reads.length, 0);
            assert.equal(result.conversationOnly, true); assert.match(result.reply, /\?/);
            assert.equal(result.layout.length, 0);
        }
    });
    await test('empty and unavailable data never repurpose a previous visual to answer another question', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        for (const status of ['empty', 'unavailable']) {
            s.window.WR.LensData.resolve = async () => ({ datasets: [{ ...clean(evidence.datasets[0]), status, rows: [] }], sources: [] });
            const result = await s.builder.request({ ...s.options, prompt: 'Only week 7', layout: first.layout });
            assert.equal(result.conversationOnly, true); assert.match(result.reply, /\?/);
            assert.deepEqual(clean(result.layout), clean(first.layout));
        }
        assert.equal(s.calls.filter(call => call.context.callType === 'lens-compose').length, 1);
    });
    await test('a mixed refresh removes outdated rows for the failed comparison and still charts the fresh data', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        s.window.WR.LensData.resolve = async () => {
            const fresh = clean(evidence);
            fresh.datasets[0].id = 'current';
            fresh.datasets.push({ ...fresh.datasets[0], id: 'targets', rows: [], status: 'unavailable' });
            return fresh;
        };
        s.window.OD.callAI = async args => {
            if (args.context.callType === 'lens-plan') return response({ ...plan, needs: [...plan.needs, { ...plan.needs[0], id: 'current' }] });
            const payload = JSON.parse(args.context.messages[0].content);
            assert.deepEqual(payload.unavailableDatasetIds, ['targets']);
            assert.deepEqual(payload.datasets.map(item => item.id), ['current']);
            const answer = design();
            answer.composition.blocks.forEach(block => { if (block.datasetId) block.datasetId = 'current'; });
            return response(answer);
        };
        const result = await s.builder.request({ ...s.options, prompt: 'Refresh both groups', layout: first.layout });
        assert.deepEqual(clean(result.layout[0].composition.datasets).map(item => item.id), ['current']);
        assert.match(result.layout[0].composition.research.notes, /No matching data for targets/);
    });
    await test('reporting without chartable rows returns only grounded facts and links, preserving new and existing layouts', async () => {
        const s = setup(), first = await s.builder.request(s.options);
        const url = 'https://www.nfl.com/news/real-update';
        const researchQuestion = 'Latest public reporting on Real Player';
        for (const layout of [[], first.layout]) {
            s.window.OD.callAI = async args => {
                const ctx = args.context;
                if (ctx.callType === 'lens-plan') return response({ version: 1, researchQuestion });
                assert.equal(ctx.callType, 'lens-sources'); assert.equal(ctx.useWebSearch, true);
                assert(!JSON.stringify(ctx).includes(league.league_id));
                return { ...response({ facts: [
                    { text: 'Limited in practice.', sourceUrls: [url] },
                    { text: 'Unverified', sourceUrls: ['https://fake.example'] },
                    { text: 'Untrusted', sourceUrls: ['javascript:alert(1)'] },
                ] }), grounding: { sources: [{ title: 'Team report', url }, { title: 'Unsafe', url: 'javascript:alert(1)' }] } };
            };
            const result = await s.builder.request({ ...s.options, layout, prompt: 'Any news on him?' });
            assert.equal(result.reply, 'Limited in practice. [1]');
            assert.equal(result.conversationOnly, true); assert.equal(result.sources.length, 1);
            assert.equal(result.sources[0].url, url);
            assert.deepEqual(clean(result.layout), clean(layout));
        }
        assert.equal(s.reads.length, 1); assert.equal(s.storage.size, 0);
    });
    await test('failed and private web-only requests offer a next step in the conversation', async () => {
        const s = setup();
        const dataContext = { ...s.options.dataContext, currentLeague: { ...league, users: [{ username: 'jAx' }, { metadata: { team_name: 'Team 00' } }] } };
        for (const researchQuestion of ['Latest public reporting', 'Find private.owner@example.com', 'Find @jax and his records', 'Find Team 00 highlights']) {
            s.window.OD.callAI = async args => { s.calls.push(args); return args.context.callType === 'lens-plan' ? response({ version: 1, needs: [], researchQuestion }) : response({ facts: [] }); };
            const result = await s.builder.request({ ...s.options, dataContext, prompt: 'Any news?' });
            assert.equal(result.conversationOnly, true); assert.equal(result.layout.length, 0);
            assert.match(result.reply, researchQuestion.startsWith('Find') ? /private league details/ : /couldn’t verify/);
            assert(!result.reply.includes('@'));
        }
        assert.equal(s.calls.filter(args => args.context.useWebSearch).length, 1);
    });
    await test('private details in a proposed web query never reach the web-enabled call', async () => {
        const s = setup();
        s.window.OD.callAI = async args => { s.calls.push(args); return response(args.context.callType === 'lens-plan' ? { ...plan, researchQuestion: 'Find private.owner@example.com team records' } : design()); };
        const result = await s.builder.request(s.options);
        assert(s.calls.every(call => call.context.useWebSearch === false));
        assert.match(result.layout[0].composition.research.notes, /private league details/);
    });
    await test('cancel, account switch and league switch discard pending research before composition', async () => {
        const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
        for (const change of ['cancel', 'account', 'league']) {
            const s = setup(), controller = new AbortController(); let finish;
            s.window.WR.LensData.resolve = () => new Promise(resolve => { finish = resolve; });
            const pending = s.builder.request({ ...s.options, signal: controller.signal });
            await flush(); assert.equal(typeof finish, 'function');
            if (change === 'cancel') controller.abort();
            if (change === 'account') s.account('two');
            if (change === 'league') s.window.S.currentLeague = { league_id: 'different' };
            finish(clean(evidence));
            await assert.rejects(pending, change === 'cancel' ? error => error.name === 'AbortError' : /changed/);
            assert.equal(s.calls.length, 1); assert.equal(s.storage.size, 0);
        }
    });
    console.log('PASS lens research: ' + tests + ' behavior groups');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
