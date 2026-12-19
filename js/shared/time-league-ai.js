// ══════════════════════════════════════════════════════════════════
// time-league-ai.js — AI managers for Time League. Every function is pure
// and deterministic: randomness flows from createSeededRandom keyed off
// `state.seed` plus a stable context (overall pick, week, trade id), so a
// league replays exactly.
//
// Ported from The Duat's app/time-league-ai.ts.
// ══════════════════════════════════════════════════════════════════
/* global module, require */
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    if (!App.TimeLeagueStrategy && typeof module !== 'undefined' && module.exports) require('./time-league-strategy.js');
    const { findOpenRosterSlot } = App.TimeLeagueDraftRoom;
    const { createSeededRandom, ROSTER_SLOT_IDS, SLOT_ELIGIBILITY } = App.TimeLeagueRoster;
    const {
        currentDraftSeat, eraEligibleCards, autoFillLineup, rosterCapacity, freeAgents,
        submitWaiverClaim, respondToTrade, proposeTrade,
    } = App.TimeLeagueEngine;

    const AI_PERSONAS = App.TimeLeagueEngine.AI_PERSONAS;

    const STARTER_SLOTS = ROSTER_SLOT_IDS.filter((slot) => slot !== "BN" && slot !== "IR" && slot !== "TAXI");

    const personaFor = (team) => AI_PERSONAS[team?.aiPersona] || AI_PERSONAS.steward;
    const strategyFor = (state, team) => App.TimeLeagueStrategy?.forTeam(state, team) || { aggressionDelta: 0, patienceDelta: 0, riskDelta: 0, spendMultiplier: 1, depthWeight: .2, tradeThresholdDelta: 0, reason: '' };
    const adaptivePersona = (state, team) => {
        const base = personaFor(team), strategy = strategyFor(state, team);
        return { ...base, aggression: Math.max(0, Math.min(100, base.aggression + strategy.aggressionDelta)),
            patience: Math.max(0, Math.min(100, base.patience + strategy.patienceDelta)),
            riskTolerance: Math.max(0, Math.min(100, base.riskTolerance + strategy.riskDelta * (.3 + base.riskTolerance / 100))) };
    };
    const hidden = state => state?.settings?.hiddenYears === true && state.yearsRevealed !== true;
    const relationshipFor = (state, owner, other) => App.TimeLeagueRivals?.relationshipFor(state, owner, other) || { heat: 0, tradePremium: 0 };
    const hottestRival = (state, owner) => App.TimeLeagueRivals?.hottestRelationship(state, owner) || { heat: 0, aggressionDelta: 0 };
    // A provoked manager spends and negotiates more assertively. These bounded
    // effects use past correspondence only, never hidden bids or future scores.
    const waiverPersona = (state, team) => {
        const base = adaptivePersona(state, team), rivalry = hottestRival(state, team.teamId);
        return { ...base, aggression: Math.min(100, base.aggression + rivalry.aggressionDelta), patience: Math.max(0, base.patience - rivalry.aggressionDelta) };
    };

    /**
     * Difficulty tunes HOW SHARP the AI's decisions are, not its rosters or
     * scoring — persona flavor (aggression/patience/risk) stays the same at
     * every difficulty. "veteran" is the baseline, and older saves retain it
     * unless their manager explicitly chooses another difficulty.
     */
    const DIFFICULTY_TUNING = {
        rookie: { noiseMult: 1.8, marginBonus: 0.12, thresholdDelta: -0.06, bidMult: 0.7 },
        veteran: { noiseMult: 1, marginBonus: 0, thresholdDelta: 0, bidMult: 1 },
        allpro: { noiseMult: 0.35, marginBonus: -0.1, thresholdDelta: 0.07, bidMult: 1.25 },
    };
    const difficultyFor = (state) => DIFFICULTY_TUNING[state.settings.aiDifficulty] ?? DIFFICULTY_TUNING.veteran;

    const AI_DIFFICULTY_LABELS = {
        rookie: { label: 'Rookie', blurb: 'Sloppier picks, easier to fleece in a trade, slower off the wire.' },
        veteran: { label: 'Veteran', blurb: "Today's baseline GM — solid value reads, fair trades, competitive claims." },
        allpro: { label: 'All-Pro', blurb: 'Sharp draft boards, demands real value in trades, wins contested waivers.' },
    };

    /** Accept when incoming covers outgoing x threshold: bold personas take thin wins (~0.95), careful ones demand a premium (~1.04). */
    const acceptThreshold = (persona, difficulty) => {
        const base = 1.08 - 0.16 * ((persona.aggression + persona.riskTolerance) / 200);
        return Math.max(0.75, Math.min(1.35, base + (difficulty ? difficulty.thresholdDelta : 0)));
    };

    /** Patient personas demand a bigger upgrade before spending a waiver claim. */
    const waiverMargin = (persona, difficulty) => {
        const base = 1.05 + (persona.patience / 100) * 0.35;
        return Math.max(1.0, base + (difficulty ? difficulty.marginBonus : 0));
    };

    const pushActivity = (state, kind, message, createdAt) => {
        const last = state.activity.reduce((max, event) => {
            const value = Number(event.id.slice(1));
            return Number.isFinite(value) ? Math.max(max, value) : max;
        }, 0);
        return { ...state, activity: [...state.activity, { id: `a${last + 1}`, week: state.currentWeek, kind, message, createdAt }] };
    };

    function entryValueFromCard(card, drawnSeason) {
        if (!card) return 0;
        if (drawnSeason !== undefined) {
            const drawn = card.seasons.find((item) => item.season === drawnSeason);
            if (drawn) return drawn.points;
        }
        return card.peak;
    }

    const observedRead = (state, cards, entry, logIndex, throughWeek, eraFactors) => {
        const visible = entry.editionId || entry.entryId ? entry : { identity: entry.identity, name: entry.name, position: entry.position, hiddenDecade: entry.hiddenDecade, editionId: `mystery:${entry.identity}` };
        const read = App.TimeLeagueHiddenYears?.read(state, visible, cards, logIndex, throughWeek, eraFactors);
        if (read) return read;
        // A missing helper cannot give an AI permission to inspect the draw.
        const seasons = App.TimeLeagueEraRules.filterSeasonsForEra(cards.get(entry.identity)?.seasons || [], state.settings.eraRules, entry.position);
        const values = seasons.map(row => row.points / Math.max(1, row.games || 16));
        return { estimatedAverage: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null, spread: values.length ? Math.max(...values) - Math.min(...values) : 0 };
    };
    const entryValue = (cards, entry, state) => hidden(state) ? Math.max(0, observedRead(state, cards, entry).estimatedAverage || 0) * 16 : entryValueFromCard(cards.get(entry.identity), entry.drawnSeason);
    const bestName = (cards, entries, fallback, state) =>
        [...entries].sort((left, right) => entryValue(cards, right, state) - entryValue(cards, left, state))[0]?.name ?? fallback;

    const starterEligible = (settings, position) =>
        STARTER_SLOTS.some((slot) => (settings.rosterSlots[slot] ?? 0) > 0 && SLOT_ELIGIBILITY[slot].includes(position));

    // A regular-season bye still earns points. Once the bracket starts, only
    // an actual entrant can improve its lineup or spend a claim.
    const competing = (state, team) => state.currentWeek <= (state.settings.regularSeasonWeeks || 12)
        || App.TimeLeagueEngine.weekParticipation(state, team.teamId).requiresLineup;

    const modern = state => state.settings.gameDeckVersion === 1;
    const clamp = (number, low, high) => Math.min(high, Math.max(low, number));
    const noiseFor = (state, team, event, identity) =>
        createSeededRandom([state.leagueId, team.teamId, team.aiPersona, event, identity].join(':'))();

    // Read one public scouting report per card for the entire round. For a
    // mystery player the reported average includes only completed Vault games
    // or the advertised years. An open edition uses the named year on the wire.
    function scoutPool(state, cards, tradeData) {
        const cache = new Map();
        return entry => {
            const key = entry.entryId || 'wire:' + entry.identity;
            if (cache.has(key)) return cache.get(key);
            let average, spread = 0, trend = 0, prior = null, played = 0, volatility = 0, basis = null;
            if (hidden(state)) {
                const analysis = tradeData ? tradeRead(state, entry, cards, tradeData) : null;
                const read = analysis ? analysis.report : observedRead(state, cards, entry);
                basis = analysis?.basis;
                const history = (read.observed || []).filter(row => row.available && Number.isFinite(row.points)).map(row => row.points);
                const archive = (read.candidates || []).map(row => row.average).filter(Number.isFinite);
                average = read.estimatedAverage;
                played = history.length;
                prior = archive.length ? archive.reduce((sum, x) => sum + x, 0) / archive.length : null;
                spread = (read.spread || 0) / Math.sqrt(1 + played);
                if (played >= 2) {
                    const recent = history.slice(-3);
                    trend = (recent[recent.length - 1] - recent[0]) / recent.length;
                    volatility = Math.sqrt(history.reduce((sum, x) => sum + (x - average) ** 2, 0) / played);
                }
            } else if (tradeData) {
                const analysis = tradeRead(state, entry, cards, tradeData);
                average = analysis.average; basis = analysis.basis;
            } else {
                const card = cards.get(entry.identity);
                const year = entry.entryId ? entry.drawnSeason : App.TimeLeagueEngine.waiverSeason(state, card, state.currentWeek);
                const season = card?.seasons.find(row => row.season === year);
                if (Number.isFinite(season?.points)) average = season.points / Math.max(1, season.games || 16);
            }
            const result = { basis, average: Number.isFinite(average) ? tradeData ? average : Math.max(0, average) : null, spread, trend, prior, played, volatility };
            cache.set(key, result);
            return result;
        };
    }

    function grade(read, team, persona) {
        if (read.average == null) return 0;
        let mean = read.average;
        if (team.aiPersona === 'archivist' && read.played && read.prior != null) {
            mean = (mean * read.played + 3 * read.prior) / (3 + read.played);
        }
        const trend = team.aiPersona === 'scout' ? clamp(read.trend * .55, -3, 3) : 0;
        const variance = read.spread + Math.min(read.volatility, 10) * .65;
        const risk = (persona.riskTolerance - 50) / (team.aiPersona === 'gambler' ? 330 : 500);
        const floor = team.aiPersona === 'grinder' ? Math.min(4, read.volatility * .24) : 0;
        return Math.max(0, mean + trend + clamp(variance * risk, -4, 4) - floor);
    }

    // A proposed move needs only identifiers and position. Do not spread a
    // roster entry here. That also evaluates the concealed year's getter.
    function incomingPlayer(state, entry) {
        return { entryId: entry.entryId, editionId: entry.editionId, identity: entry.identity,
            name: entry.name, position: entry.position, hiddenDecade: entry.hiddenDecade, slot: 'BN',
            ...(!hidden(state) ? { drawnSeason: entry.drawnSeason } : {}) };
    }

    function draftValue(state, card, persona) {
        const seasons = hidden(state) && App.TimeLeagueHiddenYears ? App.TimeLeagueHiddenYears.eligibleSeasons(state, card)
            : App.TimeLeagueEraRules.filterSeasonsForEra(card.seasons, state.settings.eraRules, card.position);
        if (!seasons.length) return 0;
        const mean = seasons.reduce((sum, season) => sum + season.points, 0) / seasons.length;
        const peak = Math.max(...seasons.map(season => season.points));
        return (mean * (1 - persona.peakWeight) + peak * persona.peakWeight) * (persona.positionBias[card.position] || 1);
    }
    const tradeValue = (cards, entries, persona, state) => entries.reduce((sum, entry) =>
        sum + entryValue(cards, entry, state) * (1 + ((persona.positionBias[entry.position] || 1) - 1) * 0.5), 0);

    function aiDraftChoice(state, cards) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        const seat = state.phase === "draft" ? currentDraftSeat(state) : null;
        const team = seat ? state.teams.find((item) => item.teamId === seat.teamId) : undefined;
        if (!seat || !team) return null;
        const assignedSlots = team.roster.map((entry) => entry.slot);
        const positions = team.roster.map((entry) => entry.position);
        const openBySlot = new Map();
        for (const slot of STARTER_SLOTS) {
            const room = (state.settings.rosterSlots[slot] ?? 0) - assignedSlots.filter((assigned) => assigned === slot).length;
            if (room > 0) openBySlot.set(slot, room);
        }
        const noise = createSeededRandom(`${state.seed}:aidraft:${seat.overall}`);
        const persona = personaFor(team);
        const amp = (0.2 + (persona.riskTolerance / 100) * 0.3) * difficultyFor(state).noiseMult;
        let best = null;
        const board = eraEligibleCards(state, cards);
        const scarcity = new Map();
        const recent = state.draftPicks.slice(-Math.max(2, state.teams.length - 1));
        if (modern(state)) for (const card of board) {
            if (!scarcity.has(card.position)) scarcity.set(card.position, { remaining: 0, run: recent.filter(pick => pick.position === card.position).length });
            scarcity.get(card.position).remaining++;
        }
        // The era-eligible board is the whole world for an AI GM: undrafted cards
        // that the league's decades can actually field.
        for (const card of board) {
            if (!findOpenRosterSlot(card.position, assignedSlots, state.settings.rosterSlots, state.settings.maxQuarterbacks, positions)) continue;
            let openStarters = 0;
            for (const [slot, room] of openBySlot) {
                if (SLOT_ELIGIBILITY[slot].includes(card.position)) openStarters += room;
            }
            const need = openStarters > 0 ? 1 + persona.needWeight * openStarters : .4;
            const supply = scarcity.get(card.position);
            // A tie on this board is independent of the source file's peak
            // ordering. A late run can matter to Hollis and deter Vale.
            const roll = supply ? noiseFor(state, team, 'pick:' + seat.overall, card.identity) : noise();
            const edge = !supply ? 0
                : team.aiPersona === 'contrarian' ? -Math.min(.23, supply.run * .08)
                : team.aiPersona === 'tactician' && openStarters ? Math.min(.3, state.teams.length / supply.remaining + supply.run * .05)
                : team.aiPersona === 'sentinel' && !positions.includes(card.position) ? .15
                : team.aiPersona === 'steward' && positions.includes(card.position) && !openStarters ? -.1 : 0;
            const score = draftValue(state, card, persona) * need * (1 + edge + (roll - .5) * amp * .18);
            if (!best || score > best.score || (supply && score === best.score && card.identity < best.card.identity)) best = { card, score };
        }
        return best?.card ?? null;
    }

    // Budget one dollar for every empty seat first. The remaining cash is
    // divided between the current lot and the rest of this specific roster.
    // Bench weights are relative to one starter. Premiums apply to the edge
    // over the alternatives rather than to a player's name or a private draw.
    const AUCTION_STYLE = {
        warlord:    { depth: .31, premium: 1.66, tell: 'Spends early on difference-makers.' },
        archivist:  { depth: .61, premium: 1.14, tell: 'Pays for a long track record.' },
        gambler:    { depth: .37, premium: 1.40, tell: 'Bids on the best possible year.' },
        steward:    { depth: .85, premium:  .92, tell: 'Saves room for a deep bench.' },
        broker:     { depth: .51, premium: 1.10, tell: 'Nominates players other teams need.' },
        scout:      { depth: .49, premium: 1.16, tell: 'Bets on rising seasons.' },
        tactician:  { depth: .46, premium: 1.56, tell: 'Pays up before a position runs dry.' },
        grinder:    { depth: .66, premium: 1.03, tell: 'Bids on the safest floor.' },
        showman:    { depth: .25, premium: 1.90, tell: 'Makes big jumps for marquee names.' },
        contrarian: { depth: .68, premium:  .95, tell: 'Looks elsewhere during a position run.' },
        alchemist:  { depth: .48, premium: 1.26, tell: 'Pays extra for FLEX options.' },
        sentinel:   { depth: .56, premium: 1.06, tell: 'Holds cash for uncovered positions.' },
    };
    const bidStyle = team => AUCTION_STYLE[team.aiPersona] || AUCTION_STYLE.steward;
    // Setup previews a new room before a league object exists.
    const auctionTell = (state, team) => team?.manager === 'ai'
        ? !state || modern(state) ? bidStyle(team).tell : personaFor(team).tell : null;

    function publicAuctionValue(state, card) {
        const years = hidden(state) && App.TimeLeagueHiddenYears ? App.TimeLeagueHiddenYears.eligibleSeasons(state, card)
            : App.TimeLeagueEraRules.filterSeasonsForEra(card.seasons, state.settings.eraRules, card.position);
        // Short historical seasons have empty draws. A two-game cameo
        // should never cost what a full season at that pace would cost.
        const end = App.TimeLeagueEngine.seasonEndWeek(state);
        let sum = 0, high = 0, low = Infinity, first, last;
        for (const row of years) {
            const rate = (Number.isFinite(row.points) ? row.points : 0) / Math.max(row.games || 0, App.TimeLeagueSeason.deckSize([row], end));
            sum += rate;
            high = Math.max(high, rate);
            low = Math.min(low, rate);
            if (!first || row.season < first.season) first = { season: row.season, rate };
            if (!last || row.season > last.season) last = { season: row.season, rate };
        }
        return { card, mean: Math.max(0, sum / Math.max(1, years.length)), high, low: years.length ? low : 0,
            trend: years.length > 1 ? last.rate - first.rate : 0, count: years.length };
    }

    function unfilled(state, team) {
        const open = App.TimeLeagueRoster.expandRosterSlots(state.settings.rosterSlots);
        for (const entry of team.roster) {
            const index = open.indexOf(entry.slot);
            if (index >= 0) open.splice(index, 1);
        }
        return open;
    }

    // Each price change reuses the visible board until an award. Roster fit,
    // remaining cash and whether another bid is legal are checked every time.
    const auctionMarkets = new WeakMap();
    function auctionMarket(state, cards) {
        const prior = auctionMarkets.get(cards);
        if (prior && prior.picks === state.draftPicks && prior.settings === state.settings && prior.candidates === state.hiddenYearCandidates
            && prior.teams === state.teams && prior.cardCount === cards.size) return prior;
        const board = eraEligibleCards(state, cards).map(card => publicAuctionValue(state, card))
            .sort((a, b) => b.mean - a.mean || a.card.identity.localeCompare(b.card.identity));
        const byId = new Map(board.map(row => [row.card.identity, row]));
        const runs = state.draftPicks.slice(-Math.max(2, state.teams.length - 1));
        const openings = new Map(state.teams.map(team => [team.teamId, unfilled(state, team)]));
        const demand = new Map(), pools = new Map();
        for (const open of openings.values()) for (const slot of open) {
            if (slot === 'BN') continue;
            const eligible = SLOT_ELIGIBILITY[slot];
            for (const position of eligible) demand.set(position, (demand.get(position) || 0) + 1 / eligible.length);
        }
        for (const slot of STARTER_SLOTS) {
            if (!state.settings.rosterSlots[slot] && !demand.has(slot)) continue;
            const eligible = SLOT_ELIGIBILITY[slot];
            if (!eligible) continue;
            const rows = board.filter(row => eligible.includes(row.card.position));
            const needed = Math.max(1, Math.ceil(eligible.reduce((sum, pos) => sum + (demand.get(pos) || 0), 0)));
            const replacement = rows[Math.min(needed, rows.length - 1)]?.mean ?? 0;
            pools.set(slot, { best: rows[0], next: rows[1], replacement, needed, supply: rows.length,
                run: runs.filter(pick => pick.position === slot).length });
        }
        const market = { byId, pools, openings, picks: state.draftPicks, settings: state.settings, candidates: state.hiddenYearCandidates,
            teams: state.teams, cardCount: cards.size };
        auctionMarkets.set(cards, market);
        return market;
    }

    function auctionFit(state, team, card, market) {
        const open = market.openings.get(team.teamId);
        const slot = App.TimeLeagueEngine.auctionLandingSlot(state, team, card.position);
        const starter = slot !== 'BN' ? slot : null;
        return { open, starter, pool: market.pools.get(starter || card.position), supply: market.pools.get(card.position) };
    }

    function auctionLimit(state, team, card, market, ceiling) {
        const player = market.byId.get(card.identity);
        if (!player || ceiling <= 1) return Math.min(ceiling, 1);
        const { open, starter, pool, supply } = auctionFit(state, team, card, market);
        const role = team.aiPersona, persona = personaFor(team), style = bidStyle(team);
        const alternative = (pool?.best === player ? pool.next : pool?.best)?.mean ?? 0;
        const replacement = pool?.replacement ?? alternative;
        const unit = Math.max(2, replacement, alternative * .65);
        const tier = clamp((player.mean - replacement) / unit, -.85, 1.15);
        const lead = clamp((player.mean - alternative) / unit, -1, .85);
        const difficulty = difficultyFor(state);
        // A rookie makes larger evaluation errors and pays a smaller
        // premium for true scarcity. No difficulty receives a cash handicap.
        const premium = style.premium * difficulty.bidMult;
        const uncertainty = (noiseFor(state, team, 'lot', card.identity) - .5) * .24 * difficulty.noiseMult ** 2;
        let value = 1 + premium * (tier * .93 + lead * .82) + uncertainty;
        if (role === 'archivist') value += clamp((player.count - 3) * .04, -.14, .21);
        if (role === 'gambler') value += clamp((player.high - player.mean) / unit, 0, .65);
        if (role === 'grinder') value -= clamp((player.mean - player.low) / unit, 0, .45);
        if (role === 'scout') value += clamp(player.trend / unit * .45, -.25, .38);
        if (role === 'tactician' && starter && supply) value += clamp(supply.needed / supply.supply + supply.run * .05, 0, .45);
        if (role === 'contrarian') value += supply?.run ? -Math.min(.38, supply.run * .15) : .08;
        if (role === 'alchemist' && starter && SLOT_ELIGIBILITY.FLEX.includes(card.position) && open.includes('FLEX')) value += .24;
        const owned = team.roster.filter(entry => entry.position === card.position).length;
        if (role === 'sentinel') value += !owned && starter ? .22 : -.2;
        // A final dollar can finish any legal slot. Reserve extra for every
        // starter still missing and spend less on a second backup at one spot.
        const weight = slot => slot === 'BN' ? style.depth : ['K', 'DEF'].includes(slot) ? .54 : 1;
        const slot = starter || 'BN';
        const future = open.reduce((sum, other) => sum + weight(other), 0) - weight(slot);
        const fit = starter ? 1 : owned > 1 ? .42 : owned ? .73 : 1;
        // A shrinking room has fewer rivals to force a second bid. Spend
        // more of a surplus on the last starters before the field disperses.
        const progress = team.roster.length / Math.max(1, team.roster.length + open.length);
        const starting = open.filter(s => s !== 'BN').length;
        const closeout = starting <= 1 && open.length > 1 ? .6 : 0;
        const pace = (.88 + persona.aggression / 300) * (1 + Math.max(0, progress - .16) * 1.12 + closeout);
        const demand = weight(slot) * fit * pace * (persona.positionBias[card.position] || 1) * clamp(value, .12, 3.5);
        const fallback = future < .01 ? Math.max(0, -lead) * .2 : 0;
        return Math.min(ceiling, 1 + Math.round((ceiling - 1) * demand / (demand + Math.max(0, future) + fallback)));
    }

    function auctionNominee(state, team, cards) {
        const E = App.TimeLeagueEngine;
        // A broker can put a coveted reserve up while several rivals still
        // have a starting vacancy. The $1 nomination is a real, legal risk.
        if (modern(state) && team.aiPersona === 'broker' && team.roster.length && E.auctionMaxBid(state, team.teamId) > 1) {
            const market = auctionMarket(state, cards);
            const open = market.openings.get(team.teamId);
            if (open.includes('BN') && open.some(slot => slot !== 'BN')) {
                const checked = new Set();
                const averageSlot = state.settings.draftAuctionBudget / Math.max(1, rosterCapacity(state.settings));
                for (const { card } of market.byId.values()) {
                    if (checked.has(card.position)) continue;
                    checked.add(card.position);
                    if (E.auctionLandingSlot(state, team, card.position) !== 'BN' || !E.auctionCanBid(state, team.teamId, card)) continue;
                    const rivals = state.teams.filter(other => other !== team && E.auctionMaxBid(state, other.teamId) > averageSlot
                        && E.auctionCanBid(state, other.teamId, card) && E.auctionLandingSlot(state, other, card.position) !== 'BN');
                    if (rivals.length >= 2) return card;
                }
            }
        }
        return aiDraftChoice(state, cards);
    }

    /** Auction rivals price only the visible, era-eligible board, never the mystery draw. */
    function aiAuctionStep(state, cards, stamp) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        const E = App.TimeLeagueEngine;
        if (state.phase !== 'draft' || state.settings.draftFormat !== 'auction' || state.draftClock?.status !== 'running') return state;
        const n = state.draftAuction?.nomination;
        if (!n) {
            const seat = currentDraftSeat(state), team = state.teams.find(t => t.teamId === seat?.teamId);
            if (team?.manager !== 'ai') return state;
            const card = team.queue.map(id => cards.get(id)).find(c => E.auctionCanBid(state, team.teamId, c)) || auctionNominee(state, team, cards);
            return card ? E.nominateAuctionPlayer(state, team.teamId, card, 1, stamp) : state;
        }
        const card = cards.get(n.identity);
        if (!card) return state;
        const market = modern(state) ? auctionMarket(state, cards) : null;
        // Preserve the original bid ceilings and one-dollar raises in legacy saves.
        const visibleValue = player => {
            const seasons = App.TimeLeagueEraRules.filterSeasonsForEra(player.seasons, state.settings.eraRules, player.position);
            return seasons.length ? seasons.reduce((sum, season) => sum + season.points, 0) / seasons.length : 0;
        };
        const peak = market ? null : Math.max(1, ...eraEligibleCards(state, cards).map(visibleValue));
        const value = market ? null : visibleValue(card);
        const contenders = state.teams.filter(t => t.manager === 'ai' && t.teamId !== n.highTeamId && E.auctionCanBid(state, t.teamId, card));
        const random = createSeededRandom(`${state.seed}:auction:${n.identity}:${n.highBid}`);
        const ranked = contenders.map(team => {
            const persona = personaFor(team);
            const max = E.auctionMaxBid(state, team.teamId);
            if (market) return { team, limit: auctionLimit(state, team, card, market, max), order: random(), persona };
            const average = (state.settings.draftAuctionBudget || 200) / Math.max(1, rosterCapacity(state.settings));
            const preference = draftValue(state, card, persona) / Math.max(1, value);
            const factor = 0.55 + (value / peak) * preference * 2.25 + persona.aggression / 200;
            const limit = Math.min(max, Math.max(1, Math.round(average * factor * difficultyFor(state).bidMult)));
            return { team, limit, order: random(), persona };
        }).filter(item => item.limit > n.highBid).sort((a, b) => a.order - b.order);
        if (!ranked.length) return state;
        const bidder = ranked[0];
        // Make one genuine bid per clock event. Bold managers set the market
        // early, everyone lets the human answer near their walk-away price.
        const room = bidder.limit - n.highBid;
        const pace = bidder.team.aiPersona === 'showman' ? .72 : .19 + bidder.persona.aggression / 260;
        const jump = !modern(state) || room <= 3 ? 1 : Math.ceil(room * pace);
        const next = E.bidAuctionPlayer(state, bidder.team.teamId, Math.min(bidder.limit, n.highBid + jump), stamp, cards);
        return next === state ? state : { ...next, draftAuction: { ...next.draftAuction, lastAiAt: stamp } };
    }

    function aiPrepareWeek(state, cards, logIndex, eraFactors) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        const scout = scoutPool(state, cards);
        return state.teams.reduce((next, team) => {
            if (team.manager !== 'ai' || !competing(state, team)) return next;
            if (modern(next)) {
                const persona = adaptivePersona(next, team);
                const values = new Map();
                const value = entry => {
                    if (!values.has(entry.entryId)) {
                        const available = App.TimeLeagueSeason.currentAvailability(next, entry, logIndex, eraFactors);
                        values.set(entry.entryId, available === false ? -1 : grade(scout(entry), team, persona));
                    }
                    return values.get(entry.entryId);
                };
                const plan = tradeLineup(team.roster, next.settings, value);
                return { ...next, teams: next.teams.map(item => item.teamId !== team.teamId ? item : applyLineup(item, plan, next.settings)) };
            }
            let prepared = autoFillLineup(next, team.teamId, cards);
            const current = prepared.teams.find(item => item.teamId === team.teamId);
            const repaired = repairAiLineup(current, prepared.settings);
            if (repaired !== current) prepared = { ...prepared, teams: prepared.teams.map(item => item.teamId === team.teamId ? repaired : item) };
            if (!logIndex || state.phase !== 'season') return prepared;
            // Availability is already visible to managers. A rival should not
            // leave a guaranteed no-game zero in while a legal substitute plays.
            // Inspect keys only: knowing the future score would give AI an edge.
            const available = entry => state.publicSnapshotVersion === 1 && state.settings.gameDeckVersion === 1
                ? state.playerReports?.[App.TimeLeagueSeason.editionKey(entry)]?.currentAvailable === true
                : Boolean(App.TimeLeagueSeason.resolveGameLog(state, entry, state.currentWeek, logIndex, App.TimeLeagueEngine.seasonEndWeek(state)));
            const starters = prepared.teams.find(item => item.teamId === team.teamId).roster
                .filter(entry => STARTER_SLOTS.includes(entry.slot) && !available(entry));
            for (const starter of starters) {
                const roster = prepared.teams.find(item => item.teamId === team.teamId).roster;
                const replacement = roster.filter(entry => entry.slot === 'BN' && available(entry) && SLOT_ELIGIBILITY[starter.slot].includes(entry.position))
                    .sort((left, right) => entryValue(cards, right) - entryValue(cards, left) || left.entryId.localeCompare(right.entryId))[0];
                if (replacement) prepared = App.TimeLeagueEngine.setEntrySlot(prepared, team.teamId, replacement.entryId, starter.slot, starter.entryId);
            }
            return prepared;
        }, state);
    }

    function depthCover(plan, roster, settings) {
        const reserves = roster.filter(entry => !plan.starterSlots.has(entry.entryId) && !plan.reserveSlots.has(entry.entryId));
        return STARTER_SLOTS.filter(slot => settings.rosterSlots[slot] &&
            reserves.some(entry => SLOT_ELIGIBILITY[slot].includes(entry.position))).length;
    }

    // Evaluate real add/drop pairs against the best available lineup. A
    // starter can move into FLEX, and a zero-bench league can swap directly.
    function waiverTarget(state, team, pool, scout, demand, persona, strategy) {
        const E = App.TimeLeagueEngine, settings = state.settings;
        const average = entry => scout(entry).average || 0;
        const roster = team.roster;
        const before = tradeLineup(roster, settings, average, strategy.depthWeight);
        const cover = depthCover(before, roster, settings);
        const budget = difficultyFor(state);
        const choices = new Map(), shortlist = new Map();
        const pressure = ['bubble', 'chasing', 'playoffs'].includes(strategy.status);
        const depth = team.aiPersona === 'sentinel' || team.aiPersona === 'steward';
        for (const item of pool) {
            const read = scout(item);
            if (read.average == null) continue;
            const roll = noiseFor(state, team, 'waiver:' + state.currentWeek, item.identity);
            const estimate = grade(read, team, persona);
            const value = estimate * (1 + (roll - .5) * budget.noiseMult * .07);
            const group = shortlist.get(item.position) || { count: 0 };
            group.count++;
            if (!group.best || value > group.best.value) group.best = { item, value };
            if (!group.straight || read.average > group.straight.average) group.straight = { item, average: read.average };
            shortlist.set(item.position, group);
        }
        const cuts = roster.filter(entry => entry.slot !== 'IR' && entry.slot !== 'TAXI' && scout(entry).average != null);
        // IR and taxi seats do not consume bench or starter space. Let the
        // engine decide whether each positional claim can land without a drop.
        cuts.unshift(null);
        const cutoff = Math.max(.2, (waiverMargin(persona, budget) - 1) * (pressure ? 2 : 3.5));
        let best = null;
        for (const [position, group] of shortlist) {
            const top = group.best;
            const openSlot = E.waiverLandingSlot(state, team, position, '');
            choices.set(top.item, top.value);
            // A different position can change the entire chain of FLEX
            // assignments. Test the best raw option too, without scoring every
            // historical player against every possible cut.
            if (group.straight.item !== top.item) choices.set(group.straight.item, grade(scout(group.straight.item), team, persona));
            for (const [item, estimate] of choices) {
                const read = scout(item);
                for (const drop of cuts) {
                    if (!drop && !openSlot) continue;
                    if (!App.TimeLeagueRoster.waiverReplacementAllowed(position, drop, openSlot)) continue;
                    const rawGain = read.average - (drop ? average(drop) : 0);
                    if (rawGain <= .05) continue;
                    const slot = drop ? E.waiverLandingSlot(state, team, position, drop.entryId) : openSlot;
                    if (!slot) continue;
                    const add = { entryId: 'pending:' + item.identity, identity: item.identity, position, slot };
                    const afterRoster = [...roster.filter(entry => entry !== drop), add];
                    const after = tradeLineup(afterRoster, settings, entry => entry === add ? read.average : average(entry), strategy.depthWeight);
                    if (!after.legal || after.filled < before.filled || after.starters + .001 < before.starters) continue;
                    const gain = Math.max(0, after.starters - before.starters);
                    const starting = after.starterSlots.has(add.entryId);
                    const safety = depthCover(after, afterRoster, settings) - cover;
                    if (depth && safety < 0 && gain < (team.aiPersona === 'sentinel' ? 2 : 1)) continue;
                    const urgency = team.aiPersona === 'warlord' ? 1.5 : pressure ? 1.25 : 1;
                    const benchWeight = strategy.status === 'playoffs' ? .06 : strategy.depthWeight;
                    const value = gain * urgency + Math.max(0, rawGain - gain) * benchWeight;
                    if (value < cutoff && after.filled <= before.filled) continue;
                    const newRoles = [...after.starterSlots].filter(([id, role]) => id !== add.entryId && before.starterSlots.get(id) !== role).length;
                    const shortage = team.aiPersona === 'tactician' && starting ? 1 + Math.min(.5, 3 / group.count) : 1;
                    const market = team.aiPersona === 'contrarian' ? 1 / (1 + (demand.get(position) || 0) * .12) : 1;
                    const fit = team.aiPersona === 'alchemist' && starting && newRoles ? .85 : 0;
                    const upgrade = value + (estimate - read.average) * (starting ? .86 : benchWeight)
                        + safety * (depth ? .9 : .1) + fit;
                    if (upgrade <= 0) continue;
                    const score = upgrade * shortage * market * (persona.positionBias[position] || 1);
                    if (!best || score > best.score) best = { item, drop, score, gain, starting };
                }
            }
            choices.clear();
        }
        return best;
    }

    function competeForWaivers(state, cards, createdAt) {
        const scout = scoutPool(state, cards);
        const pool = freeAgents(state, cards).filter(card => card.seasons.length && starterEligible(state.settings, card.position))
            .sort((a,b) => a.identity.localeCompare(b.identity));
        const demand = new Map();
        // Only settled bids are public. Do not react to this week's pending
        // claims or peek at another manager's offer.
        for (const award of state.waiverResults || []) {
            if (award.week !== state.currentWeek - 1) continue;
            const position = cards.get(award.identity)?.position;
            if (position) demand.set(position, (demand.get(position) || 0) + award.contenderTeamIds.length);
        }
        const faab = state.settings.waiverMode === 'faab';
        return state.teams.reduce((next, team) => {
            if (team.manager !== 'ai' || !competing(state, team)) return next;
            if (state.pendingClaims.some(claim => claim.teamId === team.teamId && claim.week === state.currentWeek)) return next;
            const persona = waiverPersona(state, team), strategy = strategyFor(state, team);
            const target = waiverTarget(state, team, pool, scout, demand, persona, strategy);
            if (!target) return next;
            const remaining = Math.max(0, team.faabRemaining || 0);
            const impact = target.starting ? clamp(target.gain / 12, .1, 1) : 0;
            const seasonLeft = App.TimeLeagueEngine.seasonEndWeek(state) - state.currentWeek;
            const fraction = (.045 + persona.aggression * .0014 + impact * (team.aiPersona === 'warlord' ? .29 : .17))
                * difficultyFor(state).bidMult * strategy.spendMultiplier;
            const spend = !seasonLeft && target.starting ? 1 : Math.min(.85, fraction);
            const bid = remaining ? Math.min(remaining, Math.max(1, Math.round(remaining * spend))) : 0;
            return submitWaiverClaim(next, {
                teamId: team.teamId, addIdentity: target.item.identity, addName: target.item.name,
                addPosition: target.item.position, dropEntryId: target.drop?.entryId || '',
                ...(faab ? { bidAmount: bid } : {}),
            }, createdAt);
        }, state);
    }

    function aiSubmitWaiverClaims(state, cards, createdAt) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        if (state.phase !== "season" || !state.settings.waiversEnabled) return state;
        if (modern(state)) return competeForWaivers(state, cards, createdAt);
        const capacity = rosterCapacity(state.settings);
        const faab = state.settings.waiverMode === "faab";
        const difficulty = difficultyFor(state);
        // freeAgents already drops era-ineligible cards, so the wire an AI reads
        // is exactly the wire a human sees.
        const pool = freeAgents(state, cards), mystery = hidden(state), values = new Map();
        // A waiver batch changes pending claims, not the observed games. Compute
        // each public valuation once and reuse one standings read per manager.
        const valueOf = entry => {
            const key = entry.identity;
            if (!values.has(key)) values.set(key, entryValue(cards, entry, state));
            return values.get(key);
        };
        return state.teams.reduce((next, team) => {
            if (team.manager !== "ai" || !competing(state, team)) return next;
            if (next.pendingClaims.some((claim) => claim.teamId === team.teamId && claim.week === next.currentWeek)) return next;
            if (faab && (team.faabRemaining ?? 0) <= 0) return next;
            const draftPersona = adaptivePersona(next, team);
            const weakest = team.roster.reduce((low, entry) => {
                if (!starterEligible(next.settings, entry.position)) return low;
                const value = valueOf(entry);
                return value < low ? value : low;
            }, Number.POSITIVE_INFINITY);
            const bar = (Number.isFinite(weakest) ? weakest : 0) * waiverMargin(waiverPersona(next, team), difficulty);
            // Adds always land on the bench, so a full BENCH needs a drop even when
            // the roster itself is under capacity — otherwise the claim is doomed.
            const benchFull = team.roster.filter((entry) => entry.slot === "BN").length >= (next.settings.rosterSlots.BN ?? 0);
            const needsDrop = team.roster.length >= capacity || benchFull;
            const drop = needsDrop
                ? team.roster
                    .filter((entry) => entry.slot === "BN")
                    .sort((left, right) => valueOf(left) - valueOf(right) || left.entryId.localeCompare(right.entryId))[0]
                : undefined;
            if (needsDrop && !drop) return next;
            const quarterbacks = team.roster.filter((entry) => entry.position === "QB").length;
            const target = pool.filter((card) => (
                card.seasons.length > 0
                && starterEligible(next.settings, card.position)
                && !(card.position === "QB" && quarterbacks >= next.settings.maxQuarterbacks)
                && (mystery ? valueOf(card) : card.peak) >= bar
            )).sort((left, right) => (mystery ? valueOf(right) - valueOf(left)
                : draftValue(next, right, draftPersona) - draftValue(next, left, draftPersona)) || left.identity.localeCompare(right.identity))[0];
            if (!target) return next;
            let bidAmount;
            if (faab) {
                const persona = waiverPersona(next, team);
                const remaining = team.faabRemaining ?? 0;
                const noise = createSeededRandom(`${state.seed}:aibid:${state.currentWeek}:${team.teamId}`)();
                // Aggressive personas spend a bigger slice of what's left; a touch
                // of noise keeps two same-persona teams from bidding identically.
                const aggressionFactor = (0.08 + (persona.aggression / 100) * 0.25 + noise * 0.05) * difficulty.bidMult * strategyFor(next, team).spendMultiplier;
                bidAmount = Math.max(1, Math.min(remaining, Math.round(remaining * aggressionFactor)));
            }
            return submitWaiverClaim(next, {
                teamId: team.teamId,
                addIdentity: target.identity,
                addName: target.name,
                addPosition: target.position,
                dropEntryId: drop?.entryId ?? "",
                ...(faab ? { bidAmount } : {}),
            }, createdAt);
        }, state);
    }

    function aiTradeRead(state, trade, cards, publicReads) {
        const from = state.teams.find((team) => team.teamId === trade.fromTeamId);
        const to = state.teams.find((team) => team.teamId === trade.toTeamId);
        if (!from || !to) return null;
        const persona = adaptivePersona(state, to), strategy = strategyFor(state, to);
        const incoming = trade.giveEntryIds.flatMap((id) => from.roster.find((entry) => entry.entryId === id) ?? []);
        const outgoing = trade.receiveEntryIds.flatMap((id) => to.roster.find((entry) => entry.entryId === id) ?? []);
        const complete = incoming.length === trade.giveEntryIds.length && outgoing.length === trade.receiveEntryIds.length;
        // A roster-fit read needs public identity, eligibility and observed
        // scoring only. Do not spread a canonical entry and read its sealed draw.
        const after = [...to.roster.filter(entry => !trade.receiveEntryIds.includes(entry.entryId)), ...incoming.map(entry => incomingPlayer(state, entry))];
        const threshold = acceptThreshold(persona, difficultyFor(state)) + strategy.tradeThresholdDelta
            + relationshipFor(state, to.teamId, from.teamId).tradePremium;
        if (modern(state)) {
            const scout = publicReads || scoutPool(state, cards);
            const valueOf = entry => scout(entry).average || 0;
            const cost = entries => entries.reduce((sum, entry) => sum + grade(scout(entry), to, persona)
                * (1 + ((persona.positionBias[entry.position] || 1) - 1) / 2), 0);
            const before = tradeLineup(to.roster, state.settings, valueOf, strategy.depthWeight);
            const plan = tradeLineup(after, state.settings, valueOf, strategy.depthWeight);
            const gain = Math.round((plan.starters - before.starters) * 100) / 100;
            const cover = depthCover(plan, after, state.settings) - depthCover(before, to.roster, state.settings);
            const price = cost(outgoing), offer = cost(incoming);
            // Extra depth cannot buy away a functional starter. A surplus
            // backup *can* be valuable if the offer fills an actual hole.
            const credit = Math.max(0, gain) * (.6 + persona.needWeight);
            const ready = complete && plan.legal && plan.filled >= before.filled && competing(state, from) && competing(state, to);
            const protectedDepth = cover < 0 && ((to.aiPersona === 'sentinel' && gain < 2) || (to.aiPersona === 'steward' && gain < 1));
            const bases = new Set([...outgoing, ...incoming].map(entry => scout(entry).basis));
            const priced = [...outgoing, ...incoming].every(entry => scout(entry).average != null)
                && pricedLineup(to.roster, before, scout, bases) && pricedLineup(after, plan, scout, bases);
            const accept = ready && priced && gain >= 0 && !protectedDepth && offer + credit >= price * threshold;
            const keyPlayer = [...outgoing].sort((a, b) => valueOf(b) - valueOf(a))[0];
            const outgoingName = keyPlayer?.name || 'my starter';
            const amount = Math.abs(gain).toFixed(2);
            const explanation = !ready ? 'This deal needs two active, legal rosters.'
                : !priced ? 'I need the full lineup on one scoring system.'
                : gain < 0 ? 'Moving ' + outgoingName + ' costs my starters ' + amount + ' pts/game.'
                : protectedDepth ? 'I need ' + outgoingName + ' as cover at ' + keyPlayer.position + '.'
                : !accept ? 'I need more back for ' + outgoingName + '.'
                : gain > 0 ? 'My starters gain ' + amount + ' pts/game.'
                : 'I keep my starting strength.';
            return { from, to, persona, strategy, incoming, outgoing, accept, gain, explanation, priced };
        }
        const legal = tradeLineup(after, state.settings, entry => entryValue(cards, entry, state)).legal;
        const accept = complete && legal && tradeValue(cards, incoming, persona, state) >= tradeValue(cards, outgoing, persona, state) * threshold;
        return { from, to, persona, strategy, incoming, outgoing, accept };
    }

    // One public price per player for the builder, counter terms, proposal and
    // final review. Hidden editions use the completed games or the advertised
    // pool. The archive is re-scored only where complete source logs exist.
    function tradeRead(state, entry, cards, data = {}) {
        if (hidden(state)) {
            const report = observedRead(state, cards, entry, data.logIndex, data.throughWeek, data.eraFactors);
            const observed = report.estimateBasis === 'completed Vault games';
            const bases = new Set((report.candidates || []).map(row => row.basis));
            const basis = observed || (bases.size === 1 && bases.has('league scoring')) ? 'League scoring'
                : bases.size > 1 ? 'Mixed scoring' : 'Reference scoring';
            const value = Number.isFinite(report.estimatedAverage) ? report.estimatedAverage : null;
            return { value, average: value, report, basis, evidence: observed ? 'Completed Vault games' : 'Candidate archive' };
        }
        const card = cards?.get(entry.identity);
        const season = state.seasonsRevealed && card?.seasons?.find(row => row.season === entry.drawnSeason);
        const value = state.seasonsRevealed ? season?.points : card?.peak;
        return { value: Number.isFinite(value) ? value : null, basis: 'Reference scoring',
            average: Number.isFinite(season?.points) ? season.points / Math.max(1, season.games || 16) : null };
    }

    // Acceptance is deterministic in this game. A preview therefore reports
    // the current rule's 0/100 decision, never an invented midrange probability.
    function previewTrade(state, offer, cards, data = {}) {
        const unavailable = (label, reason) => ({ percent: null, label, reason });
        if (state.phase !== 'season' || !['claims', 'lineup'].includes(state.weekStage) || !state.seasonsRevealed) return unavailable('Desk closed', 'Review acceptance during trade planning.');
        if (!offer || (offer.status && offer.status !== 'pending')) return unavailable('Offer settled', 'This offer already has a saved outcome.');
        if (offer.deferredUntilWeek > state.currentWeek) return unavailable('Deferred', `Review this offer in Week ${offer.deferredUntilWeek}.`);
        const problem = App.TimeLeagueEngine.tradeProblem(state, offer);
        if (problem) return unavailable('Roster blocked', problem);
        const recipient = state.teams.find(team => team.teamId === offer.toTeamId);
        if (recipient.manager !== 'ai') return unavailable('Human decision', 'This manager decides whether to accept.');
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        const entries = state.teams.flatMap(team => team.roster).filter(entry => [...offer.giveEntryIds, ...offer.receiveEntryIds].includes(entry.entryId));
        const bases = new Set();
        const available = entries.every(entry => {
            const card = cards?.get(entry.identity);
            // Completed games stay public even when the archive card is unavailable.
            if (!card?.seasons?.length && !(modern(state) && hidden(state))) return false;
            if (hidden(state)) {
                const read = tradeRead(state, entry, cards, modern(state) ? data : {});
                bases.add(read.evidence + ' · ' + read.basis);
                return read.value != null;
            }
            bases.add(modern(state) ? 'Revealed season averages' : 'Reference season totals');
            return Number.isFinite(card.seasons.find(season => season.season === entry.drawnSeason)?.points);
        });
        if (!available) return unavailable('Archive unavailable', 'Every selected player needs an available public value.');
        const read = aiTradeRead(state, offer, cards, modern(state) ? scoutPool(state, cards, data) : null);
        if (read.priced === false) return unavailable('Lineup unavailable', read.explanation);
        return { percent: read.accept ? 100 : 0, label: read.accept ? 'Would accept now' : 'Would decline now',
            ...(read.explanation ? { reply: read.explanation, starterChange: read.gain } : {}),
            reason: read.explanation ? read.explanation + ' · ' + [...bases].join(' + ')
                : [...bases].join(' + ') + ' · Roster fit and trade value' };
    }

    // A roster-wide change can have the opposite sign to the sum of the
    // traded players. Keep both sides on one public per-game scoring basis.
    function tradeImpact(state, offer, cards, data = {}) {
        const E = App.TimeLeagueEngine;
        if (!modern(state) || !state.seasonsRevealed || state.phase !== 'season' || data.throughWeek != null
            || !offer?.giveEntryIds?.length || offer.giveEntryIds.length !== offer.receiveEntryIds?.length
            || E.tradeProblem(state, offer)) return null;
        const from = state.teams.find(team => team.teamId === offer.fromTeamId);
        const to = state.teams.find(team => team.teamId === offer.toTeamId);
        if (!from || !to || from === to) return null;
        cards = E.cardsFor(state, cards);
        const prices = new Map(), bases = new Set(), evidence = new Set();
        const read = entry => {
            if (!prices.has(entry.entryId)) prices.set(entry.entryId, tradeRead(state, entry, cards, data));
            return prices.get(entry.entryId);
        };
        const price = entry => read(entry).average ?? 0;
        const selected = (roster, ids) => roster.filter(entry => ids.includes(entry.entryId));
        const mine = selected(from.roster, offer.giveEntryIds);
        const theirs = selected(to.roster, offer.receiveEntryIds);
        if (mine.length !== offer.giveEntryIds.length || theirs.length !== offer.receiveEntryIds.length) return null;
        const side = (roster, outgoing, incoming) => {
            const after = [...roster.filter(entry => !outgoing.includes(entry)), ...incoming.map(entry => incomingPlayer(state, entry))];
            const beforePlan = tradeLineup(roster, state.settings, price);
            const afterPlan = tradeLineup(after, state.settings, price);
            if (!beforePlan.legal || !afterPlan.legal || !pricedLineup(roster, beforePlan, read) || !pricedLineup(after, afterPlan, read)) return null;
            for (const [pool, plan] of [[roster, beforePlan], [after, afterPlan]]) {
                for (const entry of pool) {
                    if (!plan.reserveSlots.has(entry.entryId)) bases.add(read(entry).basis);
                    if (plan.starterSlots.has(entry.entryId)) evidence.add(read(entry).evidence || 'Revealed season averages');
                }
            }
            const change = (pool, a, b) => pool.filter(entry => a.starterSlots.has(entry.entryId) && !b.starterSlots.has(entry.entryId)).map(entry => entry.name);
            return {
                gain: Math.round((afterPlan.starters - beforePlan.starters) * 100) / 100,
                in: change(after, afterPlan, beforePlan),
                out: change(roster, beforePlan, afterPlan),
            };
        };
        for (const entry of [...mine, ...theirs]) {
            if (read(entry).average == null) return null;
            bases.add(read(entry).basis);
        }
        const owner = side(from.roster, mine, theirs), rival = side(to.roster, theirs, mine);
        if (!owner || !rival || bases.size !== 1 || bases.has('Mixed scoring')) return null;
        return { owner, rival, basis: [...bases][0], evidence: [...evidence].sort() };
    }

    // A one-for-one counter is an editable quote, never a submitted offer.
    // Change just one player, preferring the owner's original target. Protect
    // both starting lineups and price the reply with the recipient's own rule.
    function counterOffer(state, offer, cards, data = {}) {
        if (!modern(state) || state.publicSnapshotVersion === 1 || state.weekStage !== 'claims' || offer?.giveEntryIds?.length !== 1
            || offer.receiveEntryIds?.length !== 1 || previewTrade(state, offer, cards, data).percent !== 0) return null;
        const from = state.teams.find(team => team.teamId === offer.fromTeamId);
        const to = state.teams.find(team => team.teamId === offer.toTeamId);
        if (from.manager !== 'human' || !competing(state, from) || !competing(state, to)) return null;
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        const scout = scoutPool(state, cards, data);
        const valueOf = entry => scout(entry).average;
        const eligible = entry => !['IR', 'TAXI'].includes(entry.slot) && valueOf(entry) != null;
        const mine = from.roster.filter(eligible), theirs = to.roster.filter(eligible);
        // Missing public data is not a zero-point estimate.
        if ([...from.roster, ...to.roster].some(entry => !['IR', 'TAXI'].includes(entry.slot) && valueOf(entry) == null)) return null;
        const original = mine.find(entry => entry.entryId === offer.giveEntryIds[0]);
        const target = theirs.find(entry => entry.entryId === offer.receiveEntryIds[0]);
        if (!original || !target) return null;
        const before = tradeLineup(from.roster, state.settings, valueOf);
        if (!pricedLineup(from.roster, before, scout)) return null;
        const consider = (give, receive) => {
            const terms = { fromTeamId: from.teamId, toTeamId: to.teamId, giveEntryIds: [give.entryId], receiveEntryIds: [receive.entryId] };
            if (App.TimeLeagueEngine.tradeProblem(state, terms) || App.TimeLeagueEngine.pendingTrade(state, terms)) return null;
            const newRoster = [...from.roster.filter(entry => entry !== give), incomingPlayer(state, receive)];
            const after = tradeLineup(newRoster, state.settings, valueOf);
            if (!pricedLineup(newRoster, after, scout)) return null;
            const gain = Math.round((after.starters - before.starters) * 100) / 100;
            if (gain < 0 || after.filled < before.filled || after.total + .001 < before.total) return null;
            const reply = aiTradeRead(state, terms, cards, scout);
            if (!reply?.accept || (gain === 0 && reply.gain === 0)) return null;
            const impact = tradeImpact(state, terms, cards, data);
            return impact ? { terms, gain: impact.owner.gain, rivalGain: impact.rival.gain } : null;
        };
        const rank = row => Math.min(row.gain, row.rivalGain) + row.gain + row.rivalGain * .5;
        const best = rows => rows.filter(Boolean).sort((a, b) => rank(b) - rank(a))[0];
        return best(mine.filter(entry => entry !== original).map(entry => consider(entry, target)))
            || best(theirs.filter(entry => entry !== target).map(entry => consider(original, entry))) || null;
    }

    // Apply the same public price band to an unsolicited swap in either
    // direction. A voluntary counter can still negotiate outside this band.
    const openingPrice = (give, receive) => give > 0 && receive > 0 && Math.min(give, receive) >= .75 * Math.max(give, receive);

    // One editable suggestion for the solo desk. Compare complete lineups,
    // not player totals. An existing offer always gets priority over a new
    // approach to that rival, even if the offer was held until a later week.
    function reviewSwap(state, ownerId, cards, data = {}, partnerId) {
        const E = App.TimeLeagueEngine;
        if (!modern(state) || state.phase !== 'season' || state.weekStage !== 'claims'
            || !state.settings.tradesEnabled || !state.seasonsRevealed || state.publicSnapshotVersion === 1
            || data.throughWeek != null || state.inPlayback || state.planningRecoveryWeek === state.currentWeek
            || state.teams.filter(team => team.manager === 'human').length !== 1) return null;
        const owner = state.teams.find(team => team.teamId === ownerId && team.manager === 'human');
        cards = E.cardsFor(state, cards);
        if (!owner || !cards?.size || !competing(state, owner)) return null;
        const engaged = new Set(), locked = new Set(), recent = [];
        for (const trade of state.trades) {
            if (trade.status === 'pending') {
                engaged.add(trade.fromTeamId); engaged.add(trade.toTeamId);
                for (const id of [...trade.giveEntryIds, ...trade.receiveEntryIds]) locked.add(id);
            }
            if (trade.week === state.currentWeek || trade.respondedWeek === state.currentWeek) recent.push(trade);
        }
        // Read the viewer's queue only. The rival can change its roster at
        // waivers, so this is a current decision, never a settlement promise.
        for (const claim of state.pendingClaims || []) if (claim.teamId === ownerId && claim.dropEntryId) locked.add(claim.dropEntryId);
        const rivals = state.teams.filter(team => team.manager === 'ai' && (!partnerId || team.teamId === partnerId)
            && !engaged.has(team.teamId) && competing(state, team));
        if (!rivals.length) return null;

        const scout = scoutPool(state, cards, data);
        const value = entry => scout(entry).average;
        const reserve = entry => entry.slot === 'IR' || entry.slot === 'TAXI';
        const board = team => {
            const strategy = strategyFor(state, team);
            if (strategy.status === 'eliminated' || !team.roster.length) return null;
            const plan = tradeLineup(team.roster, state.settings, value, strategy.depthWeight);
            const bases = new Set();
            if (!plan.legal || !plan.filled || !pricedLineup(team.roster, plan, scout, bases)
                || team.roster.some(entry => reserve(entry) && !plan.reserveSlots.has(entry.entryId))) return null;
            const active = team.roster.filter(entry => !plan.reserveSlots.has(entry.entryId));
            return { team, plan, weight:strategy.depthWeight, basis:[...bases][0],
                floor:Math.min(...active.filter(entry => plan.starterSlots.has(entry.entryId)).map(value)),
                players:active.filter(entry => !locked.has(entry.entryId) && value(entry) > 0) };
        };
        const gain = (side, send, get) => {
            const roster = [...side.team.roster.filter(entry => entry !== send), incomingPlayer(state, get)];
            const next = tradeLineup(roster, state.settings, value, side.weight);
            if (!next.legal || next.filled !== side.plan.filled || next.total + .001 < side.plan.total
                || !next.starterSlots.has(get.entryId)
                || roster.some(entry => next.reserveSlots.get(entry.entryId) !== side.plan.reserveSlots.get(entry.entryId))) return 0;
            return Math.round((next.starters - side.plan.starters) * 100) / 100;
        };
        const mine = board(owner);
        if (!mine?.players.length) return null;
        const candidates = [];
        for (const rival of rivals) {
            const theirs = board(rival);
            if (!theirs || mine.basis !== theirs.basis) continue;
            for (const give of mine.players) {
                if (value(give) <= theirs.floor) continue;
                for (const receive of theirs.players) {
                    // With identical positions only one side can gain. A
                    // starter below the other lineup's floor cannot help it.
                    if (give.position === receive.position || value(receive) <= mine.floor
                        || !openingPrice(value(give), value(receive))) continue;
                    const ownGain = gain(mine, give, receive);
                    if (!(ownGain > 0)) continue;
                    const rivalGain = gain(theirs, receive, give);
                    if (!(rivalGain > 0)) continue;
                    const terms = { fromTeamId:ownerId, toTeamId:rival.teamId, giveEntryIds:[give.entryId], receiveEntryIds:[receive.entryId] };
                    if (recent.some(trade => E.sameTradeTerms(trade, terms))) continue;
                    candidates.push({ terms, ownGain, rivalGain, rank:ownGain + Math.min(ownGain, rivalGain) * .5 });
                }
            }
        }
        // Check the shortlist with the actual CPU decision and return only
        // numbers that the player can reproduce on the existing summary.
        candidates.sort((a, b) => b.rank - a.rank || b.ownGain - a.ownGain || b.rivalGain - a.rivalGain);
        for (const { terms } of candidates) {
            if (E.tradeProblem(state, terms) || !aiTradeRead(state, terms, cards, scout)?.accept) continue;
            const impact = tradeImpact(state, terms, cards, data);
            if (impact?.owner.gain > 0 && impact.rival.gain > 0) {
                return { terms, gain:impact.owner.gain, rivalGain:impact.rival.gain, basis:impact.basis, week:state.currentWeek };
            }
        }
        return null;
    }

    function resolveAiTrade(state, trade, cards, createdAt, data) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        if (trade.status !== 'pending') return state;
        const read = aiTradeRead(state, trade, cards, modern(state) ? scoutPool(state, cards, data) : null);
        if (!read) return state;
        const { to, persona, strategy, incoming, outgoing, accept } = read;
        const inName = bestName(cards, incoming, "That package", state);
        const outName = bestName(cards, outgoing, "my starter", state);
        const note = read.explanation
            ? (accept ? persona.accept : persona.pass) + ' ' + read.explanation
            : (accept ? persona.accept + ' ' + inName + ' for ' + outName + '.' : persona.reject + ' ' + outName + ' stays for now.') + (strategy.reason ? ' ' + strategy.reason : '');
        const resolved = respondToTrade(state, trade.tradeId, accept, note, createdAt);
        return resolved === state ? state : pushActivity(resolved, "trade", `${to.name} — ${persona.label}: "${note}"`, createdAt);
    }

    function aiRespondToTrades(state, cards, createdAt, data = {}) {
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        return state.trades.reduce((next, trade) => {
            if (trade.status !== "pending" || trade.deferredUntilWeek > state.currentWeek) return next;
            const to = next.teams.find((team) => team.teamId === trade.toTeamId);
            if (!to || to.manager !== "ai") return next;
            const live = next.trades.find((item) => item.tradeId === trade.tradeId);
            return live ? resolveAiTrade(next, live, cards, createdAt, data) : next;
        }, state);
    }

    // Score the best legal lineup, counting each FLEX seat once. The old
    // position-surplus test counted every FLEX against every eligible position,
    // leaving ordinary twelve-player rosters with no trade candidates at all.
    // The supported eligibility sets are nested or disjoint. Filling narrower
    // sets first, in value order, finds their best lineup without combinatorics.
    function assignSlot(entry, slot) {
        if (entry.slot === slot) return entry;
        const fields = Object.getOwnPropertyDescriptors(entry);
        fields.slot = { value: slot, enumerable: true, writable: true, configurable: true };
        return Object.defineProperties({}, fields);
    }

    function repairAiLineup(team, settings) {
        const assigned = !App.TimeLeagueEngine.lineupProblems({ settings, teams: [team] }, team.teamId).length
            && ['BN', 'IR', 'TAXI'].every(slot => team.roster.filter(entry => entry.slot === slot).length <= (settings.rosterSlots[slot] || 0));
        if (assigned) return team;
        const plan = App.TimeLeagueEngine.rosterFeasibility(team.roster, settings);
        if (!plan.legal) return team;
        const slots = new Map(plan.slots.map(row => [row.entryId, row.slot]));
        // Preserve normal persona/value decisions. Only an invalid assignment
        // uses the same public legal reserve repair available to human managers.
        return { ...team, roster: team.roster.map(entry => assignSlot(entry, slots.get(entry.entryId))) };
    }

    function applyLineup(team, plan, settings) {
        return repairAiLineup({ ...team, roster: team.roster.map(entry =>
            assignSlot(entry, plan.starterSlots.get(entry.entryId) || plan.reserveSlots.get(entry.entryId) || 'BN')) }, settings);
    }

    // A reserve needs a price if the roster now depends on that player.
    function pricedLineup(roster, lineup, scout, bases = new Set()) {
        for (const entry of roster) {
            if (lineup.reserveSlots.has(entry.entryId)) continue;
            const read = scout(entry);
            if (read.average == null || read.basis === 'Mixed scoring') return false;
            bases.add(read.basis);
            if (bases.size > 1) return false;
        }
        return true;
    }

    function tradeLineup(roster, settings, valueOf, depthWeight = .2) {
        const feasible = App.TimeLeagueEngine.rosterFeasibility(roster, settings);
        const remaining = roster.filter(entry => entry.slot !== 'IR' && entry.slot !== 'TAXI')
            .slice().sort((a, b) => valueOf(b) - valueOf(a) || a.entryId.localeCompare(b.entryId));
        // Only activate a protected reserve when the public assignment needs
        // that position. Keep the best incoming active player ahead of a
        // weaker incumbent when a trade also requires a new IR/TAXI occupant.
        const reserveSlots = new Map(), protectedPlayers = [];
        if (roster.length > remaining.length) {
            for (const entry of roster) if (entry.slot === 'IR' || entry.slot === 'TAXI') {
                reserveSlots.set(entry.entryId, entry.slot);
                protectedPlayers.push(entry);
            }
        }
        const slots = STARTER_SLOTS.slice().sort((a, b) => SLOT_ELIGIBILITY[a].length - SLOT_ELIGIBILITY[b].length);
        let starters = 0, filled = 0, required = 0;
        const starterSlots = new Map();
        for (const slot of slots) {
            required += settings.rosterSlots[slot] || 0;
            for (let n = 0; n < (settings.rosterSlots[slot] || 0); n++) {
                const index = remaining.findIndex(entry => SLOT_ELIGIBILITY[slot].includes(entry.position));
                let entry;
                if (index >= 0) entry = remaining.splice(index, 1)[0];
                else if (feasible.legal && reserveSlots.size) {
                    entry = protectedPlayers.filter(player => reserveSlots.has(player.entryId) && SLOT_ELIGIBILITY[slot].includes(player.position))
                        .sort((a, b) => valueOf(b) - valueOf(a) || a.entryId.localeCompare(b.entryId))[0];
                    if (entry) reserveSlots.delete(entry.entryId);
                }
                if (!entry) continue;
                starterSlots.set(entry.entryId, slot); starters += valueOf(entry); filled++;
            }
        }
        if (feasible.legal && remaining.length > (settings.rosterSlots.BN || 0)) {
            for (const slot of ['IR', 'TAXI']) {
                let open = (settings.rosterSlots[slot] || 0) - [...reserveSlots.values()].filter(value => value === slot).length;
                while (open-- > 0 && remaining.length > (settings.rosterSlots.BN || 0)) reserveSlots.set(remaining.pop().entryId, slot);
            }
        }
        return { starters, filled, required, starterSlots, reserveSlots,
            total: starters + remaining.reduce((sum, entry) => sum + valueOf(entry) * depthWeight, 0),
            legal: feasible.legal };
    }

    function tradeEntryAverage(cards, entry, state) {
        if (hidden(state)) return Math.max(0, observedRead(state, cards, entry).estimatedAverage || 0);
        // Only the publicly revealed edition's archive average. Never consult
        // game decks, hidden availability, unused games or future scoring.
        const season = cards.get(entry.identity)?.seasons.find(item => item.season === entry.drawnSeason);
        if (!season || !Number.isFinite(season.points)) return 0;
        return Math.max(0, season.points / Math.max(1, Number(season.games) || 16));
    }

    const sameIdSet = (left, right) => left.length === right.length && left.every(id => right.includes(id));
    const alreadyOffered = (trades, from, to, give, receive) => trades.some(trade =>
        trade.fromTeamId === from && trade.toTeamId === to
        && sameIdSet(trade.giveEntryIds, [give.entryId]) && sameIdSet(trade.receiveEntryIds, [receive.entryId]));

    function aiGenerateTrades(state, cards, createdAt, options = {}) {
        if (state.phase !== 'season' || !state.settings.tradesEnabled || state.seasonsRevealed !== true
            || !['claims', 'lineup'].includes(state.weekStage) || state.publicSnapshotVersion === 1) return state;
        cards = App.TimeLeagueEngine.cardsFor(state, cards);
        if (!cards?.size) return state;
        const publicReads = modern(state) ? scoutPool(state, cards, options) : null;
        const active = state.teams.filter(team => competing(state, team) && (!publicReads || team.roster.every(entry =>
            ['IR', 'TAXI'].includes(entry.slot) || publicReads(entry).average != null)));
        if (!active.some(team => team.manager === 'ai') || active.length < 2) return state;
        const values = new Map(active.flatMap(team => team.roster).map(entry => [entry.entryId,
            publicReads ? publicReads(entry).average : tradeEntryAverage(cards, entry, state)]));
        const valueOf = entry => values.get(entry.entryId) || 0;
        const strategies = new Map(active.map(team => [team.teamId, strategyFor(state, team)]));
        const before = new Map(active.map(team => [team.teamId, tradeLineup(team.roster, state.settings, valueOf, strategies.get(team.teamId).depthWeight)]));
        const locked = new Set(state.trades.filter(trade => trade.status === 'pending').flatMap(trade => [...trade.giveEntryIds, ...trade.receiveEntryIds]));
        // One offer per human per week, including rejected offers. An unanswered
        // or deferred offer stays in their inbox instead of spawning new mail.
        const humans = active.filter(team => team.manager === 'human' && !state.trades.some(trade =>
            trade.toTeamId === team.teamId && state.teams.some(owner => owner.teamId === trade.fromTeamId && owner.manager === 'ai')
            && (trade.status === 'pending' || trade.week === state.currentWeek)));
        const eligible = team => team.roster.filter(entry => !locked.has(entry.entryId) && entry.slot !== 'IR' && entry.slot !== 'TAXI' && valueOf(entry) > 0);
        const candidates = [];
        for (const proposer of active.filter(team => team.manager === 'ai')) {
            const persona = adaptivePersona(state, proposer);
            const partners = options.humanOnly ? humans : [...humans, ...active.filter(team => team.manager === 'ai' && team.teamId > proposer.teamId)];
            for (const partner of partners) {
                if (proposer.teamId === partner.teamId) continue;
                for (const give of eligible(proposer)) for (const receive of eligible(partner)) {
                    if (give.position === receive.position || alreadyOffered(state.trades, proposer.teamId, partner.teamId, give, receive)) continue;
                    // Fit can justify a modest value difference, never a lopsided
                    // opening bid that only improves the AI's side of the deal.
                    if (!openingPrice(valueOf(give), valueOf(receive))) continue;
                    const mine = tradeLineup([...proposer.roster.filter(entry => entry !== give), incomingPlayer(state, receive)], state.settings, valueOf, strategies.get(proposer.teamId).depthWeight);
                    const theirs = tradeLineup([...partner.roster.filter(entry => entry !== receive), incomingPlayer(state, give)], state.settings, valueOf, strategies.get(partner.teamId).depthWeight);
                    if (!mine.legal || !theirs.legal) continue;
                    if (publicReads) {
                        const bases = new Set();
                        if (!pricedLineup(proposer.roster, before.get(proposer.teamId), publicReads, bases)
                            || !pricedLineup(partner.roster, before.get(partner.teamId), publicReads, bases)
                            || !pricedLineup(proposer.roster, mine, publicReads, bases)
                            || !pricedLineup(partner.roster, theirs, publicReads, bases)) continue;
                    }
                    const myGain = mine.total - before.get(proposer.teamId).total;
                    const theirGain = theirs.total - before.get(partner.teamId).total;
                    const myStarterGain = mine.starters - before.get(proposer.teamId).starters;
                    const theirStarterGain = theirs.starters - before.get(partner.teamId).starters;
                    const premium = Math.max(0, difficultyFor(state).thresholdDelta + strategies.get(proposer.teamId).tradeThresholdDelta + relationshipFor(state, proposer.teamId, partner.teamId).tradePremium);
                    if (myGain < Math.max(0.1, valueOf(give) * premium) || theirGain < 0.1 || myStarterGain < 0 || theirStarterGain < 0) continue;
                    const tie = createSeededRandom(`${state.seed}:trade-fit:${state.currentWeek}:${give.entryId}:${receive.entryId}`)();
                    const revisit = proposer.aiPersona === 'broker' && state.trades.some(t => t.fromTeamId === proposer.teamId
                        && t.toTeamId === partner.teamId && t.status === 'rejected' && t.receiveEntryIds.includes(receive.entryId));
                    candidates.push({ proposer, partner, persona, give, receive, myStarterGain, theirStarterGain,
                        rank: Math.min(myGain, theirGain) * 2 + myGain * (1 + strategies.get(proposer.teamId).urgency * .35)
                            + theirGain + (persona.positionBias[receive.position] || 1) * .15 + (revisit ? .75 : 0) + tie * .01 });
                }
            }
        }
        candidates.sort((a, b) => Number(b.partner.manager === 'human') - Number(a.partner.manager === 'human') || b.rank - a.rank);
        let next = state, aiDeals = state.trades.filter(trade => trade.week === state.currentWeek
            && state.teams.find(team => team.teamId === trade.fromTeamId)?.manager === 'ai'
            && state.teams.find(team => team.teamId === trade.toTeamId)?.manager === 'ai').length;
        const offeredTo = new Set();
        const engagedTeams = new Set(next.trades.filter(trade => trade.status === 'pending').flatMap(trade => [trade.fromTeamId, trade.toTeamId]));
        for (const candidate of candidates) {
            const { proposer, partner, persona, give, receive, myStarterGain, theirStarterGain } = candidate;
            // Asset-level locks are insufficient: two individually legal
            // offers can promise away both players covering the same slot.
            if (engagedTeams.has(proposer.teamId) || locked.has(give.entryId) || locked.has(receive.entryId) || offeredTo.has(partner.teamId)) continue;
            if (partner.manager === 'ai' && (aiDeals >= 1 || engagedTeams.has(partner.teamId))) continue;
            const note = modern(state)
                ? persona.pitch + ' Best-lineup ' + (hidden(state) ? 'public estimate' : 'archive average')
                    + ' · +' + theirStarterGain.toFixed(2) + ' pts/game for you, +' + myStarterGain.toFixed(2) + ' for me.'
                    + (hidden(state) ? '' : ' Historical comparison only.')
                : `${persona.pitch} You get ${give.name} (${give.position}) for ${receive.name} (${receive.position}). `
                + `Best-lineup ${hidden(state) ? 'visible-evidence estimate' : 'archive average'}: +${theirStarterGain.toFixed(1)} pts/game for you, +${myStarterGain.toFixed(1)} for ${proposer.name}. `
                + `Both rosters can field a legal lineup. ${hidden(state) ? 'An estimate from observed games and possible years.' : 'Archive comparison, not a game forecast.'} `
                + strategies.get(proposer.teamId).reason;
            const offer = { fromTeamId: proposer.teamId, toTeamId: partner.teamId, giveEntryIds: [give.entryId], receiveEntryIds: [receive.entryId], note };
            if (partner.manager === 'ai' && !aiTradeRead(next, offer, cards, publicReads)?.accept) continue;
            const proposed = proposeTrade(next, offer, createdAt);
            if (proposed === next || proposed.trades.length !== next.trades.length + 1) continue;
            next = proposed;
            offeredTo.add(partner.teamId); locked.add(give.entryId); locked.add(receive.entryId);
            engagedTeams.add(proposer.teamId); engagedTeams.add(partner.teamId);
            if (partner.manager === 'ai') {
                // Same recipient decision as a previewed or human-proposed offer.
                next = respondToTrade(next, next.trades[next.trades.length - 1].tradeId, true, note, createdAt);
                next = { ...next, teams: next.teams.map(team => {
                    if (![proposer.teamId, partner.teamId].includes(team.teamId)) return team;
                    const lineup = tradeLineup(team.roster, next.settings, valueOf);
                    return applyLineup(team, lineup, next.settings);
                }) };
                aiDeals++;
            }
        }
        return next;
    }

    const api = {
        AI_PERSONAS, AI_DIFFICULTY_LABELS, entryValueFromCard, aiDraftChoice, aiAuctionStep, auctionTell, aiPrepareWeek, aiSubmitWaiverClaims,
        aiRespondToTrades, aiGenerateTrades, strategyFor, adaptivePersona, tradeRead, previewTrade, tradeImpact, counterOffer, reviewSwap,
    };
    App.TimeLeagueAI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
