#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    process.stdout.write('.');
  } catch (err) {
    failed++;
    failures.push(`  FAIL: ${name}\n        ${err.message}`);
    process.stdout.write('F');
  }
}

function ok(value, label) {
  if (!value) throw new Error(label || 'expected truthy value');
}

function eq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label || 'mismatch'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function makeStorage() {
  const store = {};
  return {
    getItem: k => Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null,
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); },
    _store: store,
  };
}

function buildCtx() {
  const localStorage = makeStorage();
  const ctx = {
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    Date,
    JSON,
    localStorage,
    wrLog: () => {},
    window: null,
  };
  ctx.window = ctx;
  ctx.DraftCC = {};
  ctx.App = {
    LI: {
      playerScores: {
        vet1: 4321,
      },
    },
    PlayerValue: {
      DRAFT_ROUNDS: 7,
      getPickValue(_season, round, teams, slot) {
        return Number(round) * 1000 + Number(slot || Math.ceil(Number(teams || 12) / 2));
      },
    },
  };
  ctx.RookieData = {
    findProspect: name => {
      if (name === 'Fallback Rookie') return { dynastyValue: 3210, baseDynastyValue: 3100, draftCapitalValue: 2800 };
      if (name === 'Rookie Two') return { dynastyValue: 2222, baseDynastyValue: 2100, draftCapitalValue: 1900 };
      return null;
    },
  };
  ctx.WR = {
    GmMode: {
      getMode: () => 'win_now',
    },
  };
  return vm.createContext(ctx);
}

function load(ctx, relPath) {
  const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInContext(source, ctx, { filename: relPath });
}

const ctx = buildCtx();
load(ctx, 'js/draft/state.js');
const state = ctx.DraftCC.state;

console.log('\nWar Room draft strategy studio contract');

test('strategy studio exposes first-class mock presets', () => {
  const presets = state.getDraftStrategyPresets();
  const visible = presets.filter(p => !p.hidden);
  eq(visible.length, 3, 'three smart templates visible');
  ok(visible.some(p => p.id === 'front-office-blend'), 'league blend preset');
  ok(visible.some(p => p.id === 'owner-dna-mirror'), 'owner DNA preset');
  ok(visible.some(p => p.id === 'class-scout'), 'board scout preset');
  ok(presets.some(p => p.id === 'no-trades' && p.hidden), 'no trades preset stays available for saved profiles');
});

test('buildDraftStrategyProfile blends GM mode and recap learning', () => {
  const profile = state.buildDraftStrategyProfile({
    leagueId: 'L1',
    presetId: 'front-office-blend',
    gmMode: 'win_now',
    recapLearning: {
      sampleSize: 2,
      suggestedTuning: { ownerDna: 90, classValue: 80, needFit: 90, tradeActivity: 70, variance: 20 },
    },
  });
  eq(profile.schemaVersion, 'draft-strategy-profile-v1', 'schema');
  eq(profile.gmMode, 'win_now', 'gm mode');
  ok(profile.tuning.needFit > 70, 'win-now need fit lifted');
  ok(profile.tuning.tradeActivity > 55, 'trade activity lifted');
  eq(profile.aiSignals.tradeMode, 'normal', 'signal label');
});

test('no-trades preset hard-locks trade activity', () => {
  const profile = state.buildDraftStrategyProfile({
    leagueId: 'L1',
    presetId: 'no-trades',
    gmMode: 'win_now',
    recapLearning: {
      sampleSize: 1,
      suggestedTuning: { tradeActivity: 100 },
    },
    tuning: { tradeActivity: 100 },
  });
  eq(profile.tuning.tradeActivity, 0, 'trade activity locked');
  eq(profile.aiSignals.tradeMode, 'off', 'trade signal off');
});

test('saved draft strategy profile round-trips by league', () => {
  const profile = state.buildDraftStrategyProfile({
    leagueId: 'L1',
    presetId: 'custom-studio',
    tuning: { ownerDna: 81, classValue: 44, needFit: 73, tradeActivity: 12, variance: 9 },
    label: 'Custom Studio',
  });
  const saved = state.saveDraftStrategyProfile('L1', profile);
  ok(saved.saved, 'saved flag');
  const loaded = state.loadDraftStrategyProfile('L1');
  eq(loaded.leagueId, 'L1', 'league id');
  eq(loaded.presetId, 'custom-studio', 'preset id');
  eq(loaded.tuning.ownerDna, 81, 'owner DNA');
  eq(loaded.tuning.tradeActivity, 12, 'trade activity');
});

test('initial draft state can carry strategy profile tuning', () => {
  const profile = state.loadDraftStrategyProfile('L1');
  const tuning = state.applyDraftStrategyProfileToTuning(profile, state.DEFAULT_DRAFT_TUNING);
  const draftState = state.initialDraftState({ leagueId: 'L1', draftTuning: tuning, strategyProfile: profile });
  eq(draftState.strategyProfile.presetId, 'custom-studio', 'profile carried');
  eq(draftState.draftTuning.needFit, 73, 'tuning applied');
});

test('mock player values resolve from existing DHQ and rookie data sources', () => {
  eq(state.resolvePlayerDhq({ pid: 'vet1', dhq: 10 }).value, 4321, 'veteran LI score wins');
  eq(state.resolvePlayerDhq({ name: 'Rookie One', csv: { dynastyValue: 2450, draftScore: 9 } }).value, 2450, 'rookie dynasty value wins');
  eq(state.resolvePlayerDhq({ name: 'Fallback Rookie', csv: { draftScore: 9 } }).value, 3210, 'rookie-data lookup fills value');
});

test('Sleeper draft variant detection respects redraft all-player drafts', () => {
  eq(
    state.detectDraftVariant({
      league: { settings: { type: 0 } },
      draft: { settings: { player_type: 0, rounds: 15 }, type: 'snake' },
    }),
    'redraft',
    'redraft all-player draft'
  );
  eq(
    state.detectDraftVariant({
      league: { settings: { type: 2 } },
      draft: { settings: { player_type: 1, rounds: 4 }, type: 'snake' },
    }),
    'rookie',
    'explicit rookie draft'
  );
  eq(
    state.detectDraftVariant({
      league: { settings: { type: 2 } },
      draft: { settings: { player_type: 0, rounds: 4 }, type: 'snake' },
    }),
    'startup',
    'explicit all-player dynasty draft is not inferred as rookie by short rounds'
  );
});

test('Draft room defaults yield to explicit dynasty player pools', () => {
  const room = settings => state.detectDraftVariant({
    currentLeague: { settings: { type: 2 } }, draft: { settings, type: 'snake' }, fallback: 'rookie',
  });
  eq(room({ player_type: 0, rounds: 4 }), 'startup', 'all players with a rookie fallback');
  eq(room({ player_type: '0' }), 'startup', 'string player type');
  eq(room({ player_type: 1 }), 'rookie', 'explicit rookie pool');
  eq(room({}), 'rookie', 'unreported player type keeps the default');
});

test('Explicit keeper player pools override a rookie room default', () => {
  const room = (type, settings) => state.detectDraftVariant({
    currentLeague: { settings: { type } }, draft: { settings, type: 'snake' }, fallback: 'rookie',
  });
  eq(room(1, { player_type: 0 }), 'startup', 'keeper all players');
  eq(room('keeper', { player_type: '0' }), 'startup', 'keeper string all players');
  eq(room('1', { player_type: 1 }), 'rookie', 'rookie-only keeper pool');
  eq(room(1, {}), 'rookie', 'keeper with no player type');
  eq(room(1, { player_type: null }), 'rookie', 'null type is not all players');
});

test('Board projections rank once per build and refresh without changing ties', () => {
  const env = buildCtx();
  load(env, 'js/draft/context.js');
  const order = env.DraftCC.context.buildAiRecommendedOrder;
  const pool = ['a', 'b', 'c', 'd'].map(pid => ({ pid, dhq: 4000, age: 25, pos: 'WR' }));
  const input = { formatAdapter: { id: 'keeper', projectionYears: 2 } };
  let snapshots = 0, calls = 0, leader = 'd';
  env.App.createElitePlayerSnapshot = () => {
    snapshots++;
    const elite = leader;
    return pid => pid === elite;
  };
  env.App.PlayerValue.projectPlayerValue = (pid, base, age, pos, years, meta) => {
    calls++;
    return base + ((meta?.elite ?? (pid === leader)) ? 100 : 0);
  };
  eq(order(pool, input).join(), 'd,a,b,c', 'stable ties');
  eq(snapshots, 1, 'one rank snapshot');
  eq(calls, 4, 'one projection per player');
  leader = 'b';
  eq(order(pool, input).join(), 'b,a,c,d', 'refresh rankings');
  eq(snapshots, 2, 'fresh snapshot');
  eq(order(pool, { formatAdapter: { id: 'redraft', projectionYears: 0 } }).join(), 'a,b,c,d', 'seasonal order');
  eq(snapshots, 2, 'no seasonal snapshot');
  eq(calls, 8, 'no seasonal projection');
  env.App.createElitePlayerSnapshot = () => { throw new Error('partial scores'); };
  eq(order(pool, input).join(), 'b,a,c,d', 'fallback to live projections');
  eq(pool.map(p => p.pid).join(), 'a,b,c,d', 'caller pool preserved');
});

test('Startup pools cannot borrow an unpriced veteran’s namesake rookie grade', () => {
  const env = buildCtx();
  load(env, 'js/draft/state.js');
  const draft = env.DraftCC.state;
  env.S = { currentLeagueId: 'own' };
  env.App.PlayerValue.quote = pid => ({
    leagueId: 'own', value: ({ new: 1499, zero: 0 })[pid] ?? null,
  });
  const veteran = { full_name: 'Fallback Rookie', position: 'WR', years_exp: 8 };
  const playersData = { old: veteran, new: { ...veteran, years_exp: 0 }, zero: veteran };
  eq(draft.resolvePlayerDhq({ pid: 'old', name: veteran.full_name, dhq: 902 }).value, null, 'missing quote');
  eq(draft.resolvePlayerDhq({ pid: 'zero', name: veteran.full_name }).value, 0, 'real zero');
  eq(draft.resolvePlayerDhq({ name: veteran.full_name, csv: { dynastyValue: 1499 } }).value, null, 'no id');
  const pool = draft.buildPool({ variant: 'startup', playersData });
  eq(pool.map(p => p.pid).join(), 'new', 'only quoted positive ID is ranked');
  eq(pool[0].dhq, 1499, 'canonical quote');
  env.App.PlayerValue.quote = () => null;
  eq(draft.resolvePlayerDhq({ pid: 'old', name: veteran.full_name }).value, null, 'reader pending');
});

test('redraft pool includes veterans and rookies from the all-player pool', () => {
  const pool = state.buildPool({
    variant: 'redraft',
    maxSize: 10,
    playersData: {
      vet1: { full_name: 'Veteran One', first_name: 'Veteran', last_name: 'One', position: 'RB', status: 'Active', years_exp: 5, team: 'KC' },
      rook2: { full_name: 'Rookie Two', first_name: 'Rookie', last_name: 'Two', position: 'WR', status: 'Active', years_exp: 0, team: 'NYG' },
      BAL: { first_name: 'Baltimore', last_name: 'Ravens', position: 'DEF', status: 'Active', team: 'BAL' },
    },
  });
  ok(pool.some(p => p.pid === 'vet1'), 'redraft pool includes veteran');
  ok(pool.some(p => p.pid === 'rook2'), 'redraft pool includes rookie');
  ok(pool.some(p => p.pid === 'BAL' && p.pos === 'DEF'), 'redraft pool includes D/ST baseline rows');
  eq(pool.find(p => p.pid === 'rook2').isRookie, true, 'rookie flag preserved');
});

test('mock pick order prices picks by pick-within-round, not draft column', () => {
  const order = state.buildPickOrder(2, 4, 'snake');
  eq(order[0].value, 1001, '1.01 value uses exact slot');
  eq(order[3].value, 1004, '1.04 value uses exact slot');
  // Was `2004` — the team's round-1 draft COLUMN — until eab77d6 (2026-07-06,
  // "snake-draft pickInRound" in its shared-tree batch) split the two ideas
  // apart: `slot` stayed the team column (the pickOwnership key) and a new
  // `pickInRound` became the label/value input, derived from the true overall
  // so a snake's even rounds can never mirror. The team that picked 4th in
  // round 1 opens round 2, and the pick it holds is 2.01 — it is labelled,
  // traded and priced as 2.01, so 2001 is the correct value here. Do not
  // "restore" 2004 on the strength of the old name; that reintroduces the
  // mirror bug where every even round was priced backwards.
  eq(order[4].value, 2001, 'snake round two first pick is priced as 2.01');
});

console.log('\n');
if (failures.length) {
  console.log(failures.join('\n'));
  console.log('');
}

console.log(`${failed ? 'FAIL' : 'PASS'} ${passed + failed} tests - ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
