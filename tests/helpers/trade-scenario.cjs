// Synthetic league and deterministic provider inputs for the production trade modules.
'use strict';

const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const babel = require('@babel/standalone');
const files = ['js/league-skin.js','reconai-shared/trade-engine.js', 'reconai-shared/intelligence-context.js', 'js/shared/owner-scouting.js', 'js/shared/startsit-engine.js', 'js/shared/weekly-proj.js', 'js/shared/playoff-odds.js', 'js/shared/matchup.js', 'js/shared/trade-season-impact.js', 'js/shared/faab-policy.js', 'js/shared/gm-mode.js', 'js/shared/waiver-roster-read.js', 'js/utils/nfl-byes.js', 'js/utils/player-value.js', 'js/shared/roster-trade-lens.js', 'js/shared/empire-lenses.js'];
const calc = 'js/trade-calc.js',
  globalPath = 'js/tabs/global-view.js';
const memo = new Map();
function parse(file) {
  if (!memo.has(file)) {
    const src = read(file),
      ast = babel.packages.parser.parse(src, {
        sourceType: 'script',
        plugins: ['jsx']
      });
    const functions = new Map(),
      decls = new Map();
    babel.packages.traverse.default(ast, {
      FunctionDeclaration(p) {
        if (p.node.id) functions.set(p.node.id.name, src.slice(p.node.start, p.node.end));
      },
      VariableDeclarator(p) {
        if (p.node.id.type === 'Identifier') decls.set(p.node.id.name, src.slice(p.node.init?.start, p.node.init?.end));
      }
    });
    memo.set(file, {
      src,
      functions,
      decls,
      ast
    });
  }
  return memo.get(file);
}
const scorer = {};
require(path.join(root, 'tests/helpers/production-scorer.cjs'))(scorer);
const codes = files.map(file => new vm.Script(read(file), {
  filename: file
}));
const fnNames = ['tcOwnerBlock', 'tcOwnerRead', 'getPlayerValue', 'formatReasonsForAssets', 'formatReadoutForDeal', 'playerAsset', 'assetsForRoster', 'finderSearchGroups','resolveFinderFocus', 'pickAsset', 'pickAssetsForOwner', 'clampNum', 'getDealHqTuning', 'dealActionableAcceptanceFloor', 'isUntouchableAsset', 'scoreDealRecommendation', 'dealViability', 'sideBreakdown', 'dealWindowImpact', 'buildDeal', 'maybeBalanceFaab', 'addCandidate', 'generateDealsForPartner', 'computePartnerBoard', 'tcSeasonVerdictEvidence', 'computeManualVerdict', 'buildTradeVerdictContext'];
function install(ctx) {
  const {
    functions
  } = parse(calc);
  for (const name of fnNames) {
    const src = functions.get(name);
    if (!src) throw Error('Missing function ' + name);
    vm.runInContext(src, ctx, {
      filename: calc + '#' + name
    });
  }
  const {
    functions: globalFunctions
  } = parse(globalPath);
  for (const name of ['canOpenEmpireTradeDesk', 'empireLeagueFormat', 'buildEmpireMoves']) if (globalFunctions.has(name)) vm.runInContext(globalFunctions.get(name), ctx, {
    filename: globalPath + '#' + name
  });
}
const byFormat = {
  dynasty: 2,
  keeper: 1,
  redraft: 0,
  chopped: 3
};
function fixture({
  format = 'dynasty',
  mode = 'compete',
  floor = 75,
  mutate = () => {},
  gm = {},
  extra = [],
  week = 8,
  teams = 3
} = {}) {
  const players = {},
    values = {},
    projections = {},
    rosters = [],
    owners = [],
    assessments = [],
    stats = {},
    next = {};
  const grid = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', ...Array(6).fill('BN')];
  const positions = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'K', 'DEF', 'RB', 'WR', 'WR', 'TE', 'RB', 'WR', 'WR'];
  const defaults = [[4400, 22, 30], [6100, 15, 23], [1550, 7, 28], [7200, 17, 25], [4150, 13, 25], [3800, 12, 27], [1900, 8, 25], [450, 8, 27], [380, 7, 0], [1400, 6, 27], [3450, 11, 25], [2500, 8, 25], [1100, 4, 26], [850, 4, 24], [1500, 6, 25], [800, 3, 26]];
  const rivals = [[4700, 21, 29], [5800, 17, 24], [3800, 14, 26], [3400, 13, 25], [2400, 8, 29], [500, 3, 29], [1500, 8, 24], [300, 7, 29], [190, 6, 0], [3400, 12, 23], [1000, 5, 29], [400, 2, 27], [1400, 6, 26], [2350, 10, 22], [900, 4, 26], [600, 3, 25]];
  const set = (pid, value, pts, props = {}) => {
    const p = Object.assign(players[pid], props);
    values[pid] = value;
    const line = p.position === 'QB' ? {
      pass_yd: pts * 25
    } : p.position === 'RB' ? {
      rush_yd: pts * 10
    } : p.position === 'K' ? {
      xpm: pts
    } : p.position === 'DEF' ? {
      sack: pts
    } : p.position === 'LB' ? {
      tkl: pts
    } : {
      rec_yd: pts * 10
    };
    stats[pid] = Object.fromEntries(Object.entries(line).map(([k, n]) => [k, n * week]));
    stats[pid].gp = week;
    projections[pid] = {
      pid,
      position: p.position,
      available: true,
      injuryStatus: '',
      statLine: {
        median: line,
        floor: line,
        ceiling: line
      },
      points: {
        median: pts,
        floor: pts,
        ceiling: pts
      },
      week: week + 1,
      source: 'fixture'
    };
    next[pid] = line;
  };
  for (let id = 1; id <= teams; id++) {
    const name = id === 1 ? 'League City' : id === 2 ? 'Westside' : 'Team ' + id,
      owner = 'o' + id;
    const counts = {},
      pool = positions.map((pos, j) => {
        const pid = id + '_' + pos + (counts[pos] = (counts[pos] || 0) + 1),
          [v, pts, age] = (id === 1 ? defaults : rivals)[j];
        players[pid] = {
          position: pos,
          full_name: pid,
          age: age || null,
          team: ['KC', 'BUF', 'MIA', 'BAL', 'DET', 'GB', 'SEA', 'HOU', 'CAR', 'NYJ'][(id + j) % 10],
          depth_chart_order: 1,
          fantasy_positions: [pos]
        };
        set(pid, v, pts);
        return pid;
      });
    const starters = [0, 1, 2, 3, 4, 5, 6, id === 1 ? 10 : 9, 7, 8].map(i => pool[i]);
    const roster = {
      roster_id: id,
      owner_id: owner,
      players: pool,
      starters,
      reserve: [],
      taxi: [],
      settings: {
        wins: id === 1 ? 6 : 3,
        losses: id === 1 ? 2 : 5,
        waiver_budget_used: 0
      }
    };
    const strengths = [id === 1 ? 'WR' : 'RB'],
      needs = [{
        pos: id === 1 ? 'RB' : 'WR',
        urgency: 'deficit'
      }];
    const posAssessment = Object.fromEntries([...new Set(positions)].map(pos => [pos, {
      status: needs[0].pos === pos ? 'deficit' : strengths.includes(pos) ? 'surplus' : 'ok'
    }]));
    rosters.push(roster);
    owners.push({
      user_id: owner,
      display_name: name
    });
    assessments.push({
      ownerId: owner,
      ownerName: name,
      teamName: name,
      rosterId: id,
      tier: id === 1 ? 'CONTENDER' : 'REBUILDING',
      window: id === 1 ? 'SECOND' : 'REBUILDING',
      strengths,
      needs,
      posAssessment,
      panic: 1,
      faabDisabled: true,
      faabRemaining: 0
    });
  }
  const league = {
    league_id: 'sample',
    id: 'sample',
    season: '2026',
    name: 'Trade fixtures',
    total_rosters: rosters.length,
    status: 'in_season',
    roster_positions: grid,
    settings: {
      type: byFormat[format],
      trade_deadline: 13,
      waiver_type: 1,
      start_week: 1,
      playoff_week_start: 15,
      playoff_teams: 4
    },
    scoring_settings: {
      pass_yd: .04,
      rush_yd: .1,
      rec_yd: .1,
      rec: 1,
      xpm: 1,
      sack: 1
    },
    rosters,
    users: owners
  };
  const skin = {
    type: format,
    phase: 'in_season',
    features: {
      showTrades: true
    }
  };
  const strategy = {
    leagueId: 'sample',
    mode,
    acceptanceFloor: floor,
    ...gm
  };
  const app = {
    S: {
      currentWeek: week,
      currentLeagueId: 'sample',
      players,
      leagueUsers: owners,
      rosters,
      season: '2026',
      leagues: [league],
      nflState: {
        season: '2026',
        week
      }
    },
    App: {},
    console,
    Set,
    Map,
    Date,
    Math,
    Promise,
    JSON,
    URLSearchParams,
    document: {
      readyState: "loading",
      addEventListener() {}
    },
    addEventListener() {},
    localStorage: {
      getItem: () => null,
      setItem() {
        throw new Error('write');
      }
    },
    WR: {},
    _wrGmStrategy: strategy,
    _playerTags: {},
    wrIsPro: () => true
  };
  app.window = app;
  app.globalThis = app;
  app.calcFantasyPts = scorer.calcFantasyPts;
  app.fetch = async () => {
    throw new Error('No network');
  };
  const c = vm.createContext(app);
  for (const script of codes) script.runInContext(c);
  const {
      App: A
    } = app,
    builtAt = new Date().toISOString();
  Object.assign(A, {
    LI: {
      sourceLeagueId: 'sample',
      season: '2026',
      playerScores: values,
      builtAt
    },
    LI_LOADED: true,
    WeeklyProj: {
      ...A.WeeklyProj,
      currentWeek: () => week,
      projectPlayer: pid => projections[pid],
      ensureWeekProjections: async () => next
    },
    LeagueSkin: {
      ...A.LeagueSkin,
      build: () => skin,
      getCurrent: () => skin,
      resolve: () => skin
    },
    normPos: A.StartSit.normSlot
  });
  const f = {
    c,
    league,
    skin,
    players,
    values,
    stats,
    projections,
    rosters,
    mine: rosters[0],
    other: rosters[1],
    assessments,
    set,
    week,
    strategy,
    A
  };
  mutate(f);
  if (['keeper', 'redraft'].includes(format)) f.board = A.PlayerValue.ensureRos({
    league,
    skin,
    week,
    playersData: players,
    statsData: stats,
    priorData: {},
    noMarketFetch: true
  });
  if (A.PlayoffOdds) A.PlayoffOdds = {
    ...A.PlayoffOdds,
    fetchFuturePairs: async () => ({})
  };
  const opts = {
    league,
    rosters,
    players,
    statsData: stats,
    roster: f.mine,
    skin,
    userId: 'o1',
    accountKey: 'sleeper:o1',
    currentWeek: week,
    week: week + 1,
    projectionsByPid: projections,
    assessments
  };
  const constants = {
    tradeOwner: {
      A: 'o1',
      B: 'o2'
    },
    tradeIds: {
      A: [],
      B: []
    },
    tradePickIds: {
      A: [],
      B: []
    },
    tradeFaab: {
      A: 0,
      B: 0
    },
    assessTeamFromGlobal: id => assessments[Number(id) - 1],
    allRosters: rosters,
    currentLeague: league,
    myRosterId: 1,
    myRoster: f.mine,
    myAssessment: assessments[0],
    partner: assessments[1],
    assessments,
    ownerDna: {},
    ownerIntel: {},
    grudges: [],
    teamContextByRosterId: {},
    ownerBehaviorByRosterId: {},
    picksByOwner: {},
    FAAB_RATE: A.FaabPolicy.rate,
    normPos: A.normPos,
    DNA_TYPES: A.OwnerScouting.types,
    leagueId: league.league_id,
    leagueProfile: null,
    leagueFormatBadges: [],
    resolvedLeagueSkin: skin,
    statsData: stats,
    playersData: players,
    sleeperUserId: 'o1',
    finderQuery: {
      intent: 'best'
    },
    ...A.TradeEngine,
    seasonImpactController: {
      enabled: false
    },
    seasonalEnabled: format === 'redraft',
    leagueSkin: skin,
    currentWeek: week,
    weeklyProjections: projections,
    rosterState: {
      isUsable: true
    },
    React: {
      useMemo: f => f()
    },
    useMemo: f => f(),
    seasonal: format === 'redraft',
    legalPreview: {},
    posture: 'hold',
    canTrade: true,
    myAssess: assessments[0],
    allAssess: assessments,
    ownerProfiles: {},
    timeRecomputeTs: 1,
    gm: app.WR.GmMode.effects('sample'),
    myStrengthPositions: assessments[0].strengths,
    myNeedPositions: assessments[0].needs.map(n => n.pos),
    readOnly: false
  };
  Object.assign(c, constants);
  install(c);
  const lens = fields => A.RosterTradeLens.build({
    ...opts,
    ...fields
  });
  const scan = (mode = 'acquire', focus = null, opts = {}) => c.generateDealsForPartner(c.partner, mode, focus, opts);
  function actionable(deal) {
    const code = parse(calc).decls.get('finderActionable');
    if (!code) throw new Error('finderActionable no longer present');
    Object.assign(c, {
      finderDeals: [deal],
      finderActionFloor: c.dealActionableAcceptanceFloor(c.getDealHqTuning())
    });
    return !!vm.runInContext(code, c).length;
  }
  return Object.assign(f, {
    opts,
    lens,
    scan,
    actionable
  });
}
function exec(c, code, name = 'fixture') {
  return vm.runInContext(code, c, {
    filename: name
  });
}
function initDecl(c, file, name) {
  const s = parse(file).decls.get(name);
  if (s == null) return undefined;
  return c[name] = exec(c, s, file + '#' + name);
}
async function prepareSeason(f) {
  const {
    c,
    A,
    league,
    players,
    stats
  } = f;
  const context = await A.TradeSeasonImpact.prepare({
    league,
    playersData: players,
    statsData: stats,
    priorData: {},
    games: [],
    fromWeek: Number(f.opts.currentWeek)+1,
    horizon: 'season'
  });
  if (context.status !== 'ready' && !context.reason) throw new Error('prepare season missing result');
  Object.assign(c, {
    seasonalActive: true,
    seasonalScope: 'fixture',
    seasonalPrepared: {
      key: 'fixture',
      status: context.status,
      reason: context.reason,
      context
    },
    seasonalAnalysisCache: {
      current: {
        key: 'fixture',
        results: new Map()
      }
    }
  });
  initDecl(c, calc, 'seasonImpactController');
  return context;
}
async function empire(f, extra = {}) {
  const {
    A,
    league,
    players,
    stats,
    week,
    assessments
  } = f;
  league.empireAssessments = assessments;
  const entry = A.EmpireLenses.list([league], 'o1')[0];
  return await A.EmpireLenses.load(entry, {
    mode: 'trades',
    basis: 'projected',
    players,
    accountKey: 'sleeper:o1',
    nfl: {
      season: '2026',
      season_type: 'regular',
      week
    },
    statsData: stats,
    priorData: {},
    projectionsData: {},
    priceCache: A.EmpireLenses.createPriceCache(),
    ...extra
  });
}
function moves(f, asset = {}) {
  const {
    league,
    assessments,
    A,
    c,
    players
  } = f;
  league.empireAssessments = assessments;
  if (!c.buildEmpireMoves) return [];
  return c.buildEmpireMoves({
    model: {
      assets: [{
        pos: 'WR',
        pid: '1_WR1',
        name: 'One',
        dhq: 7200,
        value: 7200,
        exposureCount: 2,
        leagueId: 'sample',
        agePhase: 'post',
        ...asset
      }],
      provinces: [{
        id: 'sample'
      }]
    },
    leagues: [league],
    playersData: players,
    leagueIntel: {
      sample: A.LI
    },
    myUserId: 'o1'
  });
}
module.exports = {
  fixture,
  prepareSeason,
  empire,
  moves
};
