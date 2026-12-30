(() => {
  'use strict';

  const root = document.getElementById('rankings');
  if (!root) return;

  // Sample projections and seeded depth players from the original landing demo.
  const Pl = (name, pos, age, tag, vr, s) => ({
    name,
    pos,
    age,
    tag,
    vr,
    hero: true,
    paYd: s.paYd || 0,
    paTD: s.paTD || 0,
    paINT: s.paINT || 0,
    ruYd: s.ruYd || 0,
    ruTD: s.ruTD || 0,
    rec: s.rec || 0,
    reYd: s.reYd || 0,
    reTD: s.reTD || 0,
    fumL: s.fumL || 0,
    tkl: s.tkl || 0,
    ast: s.ast || 0,
    sack: s.sack || 0,
    iINT: s.iINT || 0,
    ff: s.ff || 0,
    fr: s.fr || 0,
    iTD: s.iTD || 0,
    pd: s.pd || 0,
    fgm: s.fgm || 0,
    fg50: s.fg50 || 0,
    xpm: s.xpm || 0
  });
  const HERO = [
    Pl("Josh Allen", "QB", 29, "prime", "low", { paYd: 4200, paTD: 35, paINT: 8, ruYd: 530, ruTD: 9 }),
    Pl("Jayden Daniels", "QB", 25, "rising", "med", { paYd: 3950, paTD: 28, paINT: 9, ruYd: 850, ruTD: 6 }),
    Pl("Jalen Hurts", "QB", 27, "prime", "low", { paYd: 3700, paTD: 26, paINT: 8, ruYd: 600, ruTD: 13 }),
    Pl("Lamar Jackson", "QB", 29, "prime", "med", { paYd: 4e3, paTD: 33, paINT: 7, ruYd: 780, ruTD: 5 }),
    Pl("Joe Burrow", "QB", 29, "prime", "med", { paYd: 4600, paTD: 40, paINT: 9, ruYd: 180, ruTD: 2 }),
    Pl("Patrick Mahomes", "QB", 30, "vet", "low", { paYd: 4300, paTD: 30, paINT: 9, ruYd: 350, ruTD: 3 }),
    Pl("Caleb Williams", "QB", 24, "rising", "high", { paYd: 3800, paTD: 26, paINT: 12, ruYd: 470, ruTD: 5 }),
    Pl("Drake Maye", "QB", 23, "rising", "high", { paYd: 3700, paTD: 24, paINT: 11, ruYd: 520, ruTD: 6 }),
    Pl("C.J. Stroud", "QB", 24, "rising", "med", { paYd: 4e3, paTD: 27, paINT: 10, ruYd: 220, ruTD: 2 }),
    Pl("Bo Nix", "QB", 26, "prime", "med", { paYd: 3850, paTD: 29, paINT: 9, ruYd: 430, ruTD: 4 }),
    Pl("Bijan Robinson", "RB", 24, "rising", "low", { ruYd: 1450, ruTD: 12, rec: 60, reYd: 450, reTD: 3, fumL: 1 }),
    Pl("Jahmyr Gibbs", "RB", 24, "rising", "med", { ruYd: 1300, ruTD: 11, rec: 55, reYd: 420, reTD: 3, fumL: 1 }),
    Pl("De'Von Achane", "RB", 24, "rising", "high", { ruYd: 1050, ruTD: 8, rec: 78, reYd: 600, reTD: 4, fumL: 1 }),
    Pl("Saquon Barkley", "RB", 29, "vet", "low", { ruYd: 1500, ruTD: 13, rec: 40, reYd: 300, reTD: 2, fumL: 1 }),
    Pl("Ashton Jeanty", "RB", 22, "rookie", "high", { ruYd: 1200, ruTD: 10, rec: 42, reYd: 320, reTD: 2, fumL: 1 }),
    Pl("Jonathan Taylor", "RB", 27, "prime", "med", { ruYd: 1350, ruTD: 12, rec: 35, reYd: 250, reTD: 1, fumL: 1 }),
    Pl("Bucky Irving", "RB", 24, "rising", "med", { ruYd: 1080, ruTD: 8, rec: 52, reYd: 420, reTD: 2, fumL: 1 }),
    Pl("Breece Hall", "RB", 25, "prime", "med", { ruYd: 1100, ruTD: 8, rec: 55, reYd: 450, reTD: 3, fumL: 2 }),
    Pl("Kyren Williams", "RB", 26, "prime", "med", { ruYd: 1250, ruTD: 12, rec: 35, reYd: 220, reTD: 1, fumL: 2 }),
    Pl("Omarion Hampton", "RB", 22, "rookie", "high", { ruYd: 1e3, ruTD: 7, rec: 38, reYd: 300, reTD: 2, fumL: 1 }),
    Pl("Ja'Marr Chase", "WR", 26, "prime", "low", { rec: 105, reYd: 1500, reTD: 12 }),
    Pl("Justin Jefferson", "WR", 27, "prime", "low", { rec: 100, reYd: 1450, reTD: 10 }),
    Pl("Malik Nabers", "WR", 23, "rising", "med", { rec: 98, reYd: 1320, reTD: 9, fumL: 1 }),
    Pl("CeeDee Lamb", "WR", 27, "prime", "low", { rec: 98, reYd: 1380, reTD: 9 }),
    Pl("Puka Nacua", "WR", 25, "rising", "med", { rec: 100, reYd: 1340, reTD: 8 }),
    Pl("Amon-Ra St. Brown", "WR", 27, "prime", "low", { rec: 108, reYd: 1250, reTD: 8 }),
    Pl("Brian Thomas Jr.", "WR", 24, "rising", "high", { rec: 82, reYd: 1300, reTD: 10 }),
    Pl("Marvin Harrison Jr.", "WR", 24, "rising", "high", { rec: 85, reYd: 1250, reTD: 9 }),
    Pl("Jaxon Smith-Njigba", "WR", 24, "rising", "med", { rec: 92, reYd: 1280, reTD: 8 }),
    Pl("Nico Collins", "WR", 27, "prime", "med", { rec: 80, reYd: 1200, reTD: 8 }),
    Pl("Drake London", "WR", 25, "prime", "med", { rec: 95, reYd: 1220, reTD: 7, fumL: 1 }),
    Pl("Garrett Wilson", "WR", 26, "prime", "med", { rec: 88, reYd: 1150, reTD: 7 }),
    Pl("Rome Odunze", "WR", 24, "rising", "high", { rec: 78, reYd: 1080, reTD: 7 }),
    Pl("Ladd McConkey", "WR", 24, "rising", "med", { rec: 88, reYd: 1100, reTD: 6, fumL: 1 }),
    Pl("A.J. Brown", "WR", 29, "vet", "low", { rec: 85, reYd: 1250, reTD: 8 }),
    Pl("Tyreek Hill", "WR", 32, "aging", "med", { rec: 80, reYd: 1050, reTD: 6 }),
    Pl("Brock Bowers", "TE", 23, "rising", "low", { rec: 90, reYd: 1050, reTD: 8 }),
    Pl("Trey McBride", "TE", 26, "prime", "low", { rec: 95, reYd: 1e3, reTD: 6 }),
    Pl("Sam LaPorta", "TE", 25, "rising", "med", { rec: 75, reYd: 850, reTD: 7 }),
    Pl("Tucker Kraft", "TE", 25, "rising", "high", { rec: 62, reYd: 760, reTD: 6 }),
    Pl("Travis Kelce", "TE", 36, "aging", "low", { rec: 60, reYd: 650, reTD: 4 }),
    Pl("Mark Andrews", "TE", 30, "vet", "med", { rec: 60, reYd: 700, reTD: 6 }),
    Pl("Fred Warner", "LB", 30, "vet", "low", { tkl: 112, ast: 48, sack: 3, iINT: 1, ff: 3, fr: 1, pd: 5 }),
    Pl("Jihaad Campbell", "LB", 22, "rising", "med", { tkl: 104, ast: 42, sack: 5, iINT: 2, ff: 2, fr: 1, iTD: 1, pd: 6 }),
    Pl("Myles Garrett", "DL", 30, "vet", "low", { tkl: 38, ast: 22, sack: 14, ff: 5, fr: 2, pd: 3 }),
    Pl("Abdul Carter", "DL", 22, "rising", "high", { tkl: 30, ast: 18, sack: 12, ff: 4, fr: 1, iTD: 1, pd: 2 }),
    Pl("Kyle Hamilton", "DB", 25, "prime", "med", { tkl: 74, ast: 28, sack: 1, iINT: 5, ff: 2, fr: 1, iTD: 1, pd: 16 }),
    Pl("Brian Branch", "DB", 24, "rising", "high", { tkl: 66, ast: 24, iINT: 6, ff: 1, iTD: 1, pd: 18 }),
    Pl("Brandon Aubrey", "K", 31, "prime", "low", { fgm: 35, fg50: 8, xpm: 42 }),
    Pl("Cameron Dicker", "K", 26, "rising", "med", { fgm: 32, fg50: 6, xpm: 45 }),
    Pl("Jake Bates", "K", 26, "prime", "low", { fgm: 30, fg50: 5, xpm: 38 }),
    Pl("Cam Little", "K", 23, "rookie", "high", { fgm: 28, fg50: 7, xpm: 36 }),
    Pl("Chris Boswell", "K", 34, "vet", "low", { fgm: 33, fg50: 7, xpm: 34 }),
    Pl("Harrison Butker", "K", 31, "prime", "low", { fgm: 31, fg50: 5, xpm: 44 }),
    Pl("Jake Elliott", "K", 31, "prime", "med", { fgm: 29, fg50: 5, xpm: 40 }),
    Pl("Younghoe Koo", "K", 32, "vet", "med", { fgm: 28, fg50: 6, xpm: 38 }),
    Pl("Tyler Bass", "K", 29, "prime", "med", { fgm: 30, fg50: 6, xpm: 42 }),
    Pl("Ka'imi Fairbairn", "K", 32, "vet", "low", { fgm: 32, fg50: 5, xpm: 40 }),
    Pl("Evan McPherson", "K", 26, "rising", "med", { fgm: 29, fg50: 7, xpm: 36 }),
    Pl("Wil Lutz", "K", 31, "prime", "low", { fgm: 30, fg50: 4, xpm: 41 }),
    Pl("Micah Parsons", "DL", 27, "prime", "low", { tkl: 40, ast: 24, sack: 13, ff: 4, fr: 1, pd: 4 }),
    Pl("T.J. Watt", "DL", 31, "vet", "low", { tkl: 36, ast: 20, sack: 12, ff: 5, fr: 2, pd: 6 }),
    Pl("Aidan Hutchinson", "DL", 26, "rising", "med", { tkl: 34, ast: 22, sack: 11, ff: 3, fr: 1, pd: 3 }),
    Pl("Trey Hendrickson", "DL", 31, "vet", "med", { tkl: 30, ast: 16, sack: 14, ff: 3, fr: 1, pd: 2 }),
    Pl("Roquan Smith", "LB", 28, "prime", "low", { tkl: 120, ast: 50, sack: 3, iINT: 2, ff: 2, fr: 1, pd: 6 }),
    Pl("Zaire Franklin", "LB", 29, "prime", "med", { tkl: 118, ast: 46, sack: 2, iINT: 1, ff: 2, fr: 1, pd: 5 }),
    Pl("Foyesade Oluokun", "LB", 30, "vet", "med", { tkl: 122, ast: 52, sack: 1, iINT: 2, ff: 1, fr: 1, pd: 7 }),
    Pl("Bobby Wagner", "LB", 35, "aging", "low", { tkl: 110, ast: 44, sack: 3, iINT: 1, ff: 2, fr: 1, pd: 5 }),
    Pl("Antoine Winfield Jr.", "DB", 27, "prime", "med", { tkl: 80, ast: 30, sack: 3, iINT: 3, ff: 3, fr: 1, pd: 12 }),
    Pl("Budda Baker", "DB", 30, "vet", "med", { tkl: 95, ast: 34, sack: 1, iINT: 2, ff: 1, fr: 1, pd: 8 }),
    Pl("Derwin James", "DB", 29, "prime", "low", { tkl: 88, ast: 32, sack: 3, iINT: 2, ff: 2, fr: 1, pd: 11 }),
    Pl("Xavier McKinney", "DB", 26, "rising", "high", { tkl: 78, ast: 28, iINT: 6, ff: 1, fr: 1, pd: 15 })
  ];
  function mulberry(s) {
    return function() {
      s |= 0;
      s = s + 1831565813 | 0;
      let t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const _r = mulberry(20260614);
  function fillers(pos, n, b) {
    const o = [];
    let f = 1;
    for (let i = 0; i < n; i++) {
      f *= 0.972 + _r() * 0.012;
      const j = (k) => Math.round((b[k] || 0) * f);
      o.push({ name: pos + " Depth " + (i + 1), pos, age: 23 + Math.floor(_r() * 8), tag: "prime", vr: "med", hero: false, paYd: j("paYd"), paTD: j("paTD"), paINT: 0, ruYd: j("ruYd"), ruTD: j("ruTD"), rec: j("rec"), reYd: j("reYd"), reTD: j("reTD"), fumL: 0, tkl: j("tkl"), ast: j("ast"), sack: j("sack"), iINT: j("iINT"), ff: j("ff"), fr: j("fr"), iTD: 0, pd: j("pd"), fgm: j("fgm"), fg50: j("fg50"), xpm: j("xpm") });
    }
    return o;
  }
  const PLAYERS = HERO.concat(
    fillers("QB", 40, { paYd: 3100, paTD: 18, ruYd: 220, ruTD: 2 }),
    fillers("RB", 64, { ruYd: 620, ruTD: 4, rec: 30, reYd: 230, reTD: 1 }),
    fillers("WR", 68, { rec: 54, reYd: 680, reTD: 4 }),
    fillers("TE", 40, { rec: 40, reYd: 420, reTD: 2 }),
    fillers("LB", 40, { tkl: 74, ast: 30, sack: 2, iINT: 1, ff: 1, fr: 1, pd: 3 }),
    fillers("DL", 32, { tkl: 26, ast: 16, sack: 6, ff: 2, fr: 1, pd: 2 }),
    fillers("DB", 40, { tkl: 58, ast: 22, iINT: 3, ff: 1, pd: 9 }),
    fillers("K", 40, { fgm: 22, fg50: 3, xpm: 30 })
  );
  function scoringFrom(c) {
    const idp = {
      off: { tkl: 0, ast: 0, sack: 0, iINT: 0, ff: 0, fr: 0, iTD: 0, pd: 0 },
      bal: { tkl: 1, ast: 0.5, sack: 2, iINT: 3, ff: 3, fr: 3, iTD: 6, pd: 1 },
      big: { tkl: 0.5, ast: 0.25, sack: 6, iINT: 7, ff: 5, fr: 4, iTD: 6, pd: 2 }
    }[c.idp];
    const kick = { off: { kFG: 0, k50: 0, kXP: 0 }, std: { kFG: 3, k50: 2, kXP: 1 }, wild: { kFG: 100, k50: 0, kXP: 1 } }[c.kick || "off"];
    return { paYd: 0.04, paTD: c.paTD, paINT: -2, ruYd: 0.1, ruTD: 6, reYd: 0.1, reTD: 6, rec: c.ppr, tePrem: c.tePrem, fumL: -2, ...idp, ...kick };
  }
  function projPoints(p, s) {
    let v = p.paYd * s.paYd + p.paTD * s.paTD + p.paINT * s.paINT + p.ruYd * s.ruYd + p.ruTD * s.ruTD + p.reYd * s.reYd + p.reTD * s.reTD + p.rec * s.rec + p.fumL * s.fumL + p.tkl * s.tkl + p.ast * s.ast + p.sack * s.sack + p.iINT * s.iINT + p.ff * s.ff + p.fr * s.fr + p.iTD * s.iTD + p.pd * s.pd + p.fgm * s.kFG + p.fg50 * s.k50 + p.xpm * s.kXP;
    if (p.pos === "TE") v += p.rec * s.tePrem;
    return v;
  }
  function effStarters(r) {
    const fx = r.flex || 0;
    return { QB: (r.qb || 0) + (r.sf ? 1 : 0), RB: (r.rb || 0) + fx * 0.45, WR: (r.wr || 0) + fx * 0.45, TE: (r.te || 0) + fx * 0.1, K: r.k || 0, DL: r.idpOn ? r.dl : 0, LB: r.idpOn ? r.lb : 0, DB: r.idpOn ? r.db : 0 };
  }
  const PEAK = { QB: 28, RB: 25, WR: 26, TE: 27, K: 28, DL: 27, LB: 27, DB: 27 };
  const SLOPE = { QB: 0.03, RB: 0.06, WR: 0.04, TE: 0.035, K: 0.015, DL: 0.035, LB: 0.035, DB: 0.035 };
  const FLOOR = { QB: 0.7, RB: 0.45, WR: 0.55, TE: 0.55, K: 0.8, DL: 0.55, LB: 0.55, DB: 0.55 };
  const CEIL = { QB: 1.3, RB: 1.4, WR: 1.35, TE: 1.3, K: 1.1, DL: 1.25, LB: 1.25, DB: 1.25 };
  /* dynasty longevity tilt: RBs carry the most career risk (discount), WR/TE hold value longest,
     QB is deep so it sits a hair under par. Keeps elite young WRs & QBs atop an SF board instead of
     letting full-PPR pass-catching RBs float to #1. (K/IDP default to 1 so those toggles are untouched.) */
  const POSMULT = { QB: 0.97, RB: 0.86, WR: 1.09, TE: 1.05 };
  function dynMult(p) {
    return Math.max(FLOOR[p.pos], Math.min(CEIL[p.pos], 1 + SLOPE[p.pos] * (PEAK[p.pos] - p.age)));
  }
  function replacement(r, sc) {
    const eff = effStarters(r), bp = {}, rp = {};
    for (const pos of ["QB", "RB", "WR", "TE", "K", "DL", "LB", "DB"]) bp[pos] = PLAYERS.filter((x) => x.pos === pos).map((p) => projPoints(p, sc)).sort((a, b) => b - a);
    for (const pos in bp) {
      if (!(eff[pos] > 0)) {
        rp[pos] = Infinity;
        continue;
      }
      const n = Math.max(1, Math.round(r.teams * eff[pos]));
      rp[pos] = bp[pos][Math.min(bp[pos].length - 1, n - 1)];
    }
    return rp;
  }
  /* dynasty youth-floor: a below-replacement young player keeps some asset value (decays with age). */
  function youthFloor(p, pts) {
    const y = Math.max(0, (PEAK[p.pos] - p.age + 4) / 12);
    return pts * y * 0.16;
  }
  /* per-player raw value. redraft = pure VOR; dynasty = age-curved, position-tilted, with youth floor. */
  function baseVal(p, vor, pts, mode) {
    if (mode === "redraft") return vor;
    const dyn = vor * dynMult(p) * (POSMULT[p.pos] || 1);
    return Math.max(dyn, youthFloor(p, pts) * (POSMULT[p.pos] || 1));
  }
  /* dynamic scaling: recompute the constant each call so the top HERO player maps to 9800 — every
     board (including 100/FG kickers) fills the full 0–10,000 range instead of tying at the cap. */
  function valuate(r, sc, mode) {
    const rp = replacement(r, sc);
    // A position with no eligible lineup slot has no replacement player.
    const raw = PLAYERS.filter(p => Number.isFinite(rp[p.pos])).map((p) => {
      const pts = projPoints(p, sc);
      const vor = Math.max(0, pts - rp[p.pos]);
      return { p, pts, vor, base: baseVal(p, vor, pts, mode) };
    });
    let mx = 0;
    for (const x of raw) {
      if (x.p.hero && x.base > mx) mx = x.base;
    }
    const K = 9800 / (mx || 1);
    return raw.map((x) => ({ p: x.p, pts: x.pts, vor: x.vor, dhq: Math.round(Math.min(1e4, x.base * K)) }));
  }

  function append(parent, tag, text) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  }

  function controls(parent) {
    const group = append(parent, 'div');
    group.className = 'controls';
    return group;
  }

  function disclosure(parent, title) {
    const section = append(parent, 'details');
    append(section, 'summary', title);
    return section;
  }

  function field(group, name, title, choices, initial) {
    const label = append(group, 'label', title);
    const select = append(label, 'select');
    select.name = name;
    for (const [value, caption] of choices) {
      append(select, 'option', caption).value = value;
    }
    select.value = initial;
    return select;
  }

  const main = controls(root);
  const format = field(main, 'sf', 'Format', [['1qb', '1 QB'], ['sf', 'Superflex']], 'sf');
  const scoring = field(main, 'ppr', 'Scoring', [[0, 'Standard'], [0.5, 'Half PPR'], [1, 'PPR']], 1);

  const settings = disclosure(root, 'League settings');
  const extra = controls(settings);
  const teams = field(extra, 'teams', 'Teams', [8, 10, 12, 14, 16].map(n => [n, n]), 12);
  const passTD = field(extra, 'paTD', 'Passing TD', [[4, '4 points'], [6, '6 points']], 4);
  const premium = field(extra, 'tePrem', 'TE premium', [[0, 'Off'], [0.5, '+0.5 PPR']], 0);
  const kick = field(extra, 'kick', 'Kickers', [['off', 'Off'], ['std', 'Standard'], ['wild', '100 per FG']], 'off');
  const idp = field(extra, 'idp', 'IDP', [['off', 'Off'], ['bal', 'Balanced'], ['big', 'Big play']], 'off');
  const position = field(extra, 'position', 'Position', [
    ['ALL', 'All'], ['QB', 'QB'], ['RB', 'RB'], ['WR', 'WR'], ['TE', 'TE'], ['K', 'K'], ['IDP', 'IDP']
  ], 'ALL');

  const lineup = controls(disclosure(settings, 'Starting lineup'));
  const slots = {};
  const defenders = ['DL', 'LB', 'DB'];
  for (const [pos, initial, max] of [
    ['QB', 1, 2], ['RB', 2, 4], ['WR', 2, 4], ['TE', 1, 3], ['Flex', 1, 3],
    ['K', 0, 3], ['DL', 2, 4], ['LB', 2, 4], ['DB', 2, 4]
  ]) {
    const key = pos.toLowerCase();
    const options = Array.from({ length: max + 1 }, (_, n) => [n, n]);
    slots[key] = field(lineup, key, pos, options, initial);
  }

  const table = append(root, 'table');
  table.setAttribute('aria-label', 'Sample dynasty rankings');
  const header = table.createTHead().insertRow();
  for (const title of ['#', 'Player', 'Pos', 'Value']) {
    append(header, 'th', title).scope = 'col';
  }
  const body = table.createTBody();
  body.setAttribute('aria-live', 'polite');

  function render() {
    const roster = { teams: Number(teams.value), sf: format.value === 'sf', idpOn: idp.value !== 'off' };
    for (const [key, select] of Object.entries(slots)) roster[key] = Number(select.value);
    for (const pos of defenders) slots[pos.toLowerCase()].parentElement.hidden = !roster.idpOn;
    position.querySelector('[value="IDP"]').disabled = !roster.idpOn;
    position.querySelector('[value="K"]').disabled = kick.value === 'off';

    const rules = scoringFrom({
      paTD: Number(passTD.value), ppr: Number(scoring.value), tePrem: Number(premium.value),
      kick: kick.value, idp: idp.value
    });
    const ranked = valuate(roster, rules, 'dynasty')
      .filter(entry => entry.p.hero)
      .sort((a, b) => b.dhq - a.dhq);

    // A position filter keeps each player's overall rank.
    const rows = document.createDocumentFragment();
    for (const [index, { p, dhq }] of ranked.entries()) {
      if (position.value === 'IDP' && !defenders.includes(p.pos)) continue;
      if (!['ALL', 'IDP', p.pos].includes(position.value)) continue;
      const row = append(rows, 'tr');
      for (const value of [index + 1, p.name, p.pos, dhq.toLocaleString('en-US')]) {
        append(row, 'td', value);
      }
      if (rows.childElementCount === 6) break;
    }
    if (!rows.childElementCount) {
      const message = append(append(rows, 'tr'), 'td', 'Add a starter for this position in League settings.');
      message.colSpan = 4;
    }
    body.replaceChildren(rows);
  }

  // Surface special positions immediately, even when they rank below the top six.
  root.addEventListener('change', ({ target }) => {
    if (target === slots.k) {
      if (slots.k.value === '0') {
        kick.value = 'off';
        if (position.value === 'K') position.value = 'ALL';
      } else if (kick.value === 'off') {
        kick.value = 'std';
        position.value = 'K';
      }
    } else if (target === kick) {
      if (kick.value !== 'off') {
        if (slots.k.value === '0') slots.k.value = '1';
        position.value = 'K';
      } else {
        slots.k.value = '0';
        if (position.value === 'K') position.value = 'ALL';
      }
    } else if (target === idp) {
      if (idp.value !== 'off') position.value = 'IDP';
      else if (position.value === 'IDP') position.value = 'ALL';
    }
    render();
  });
  render();
})();
