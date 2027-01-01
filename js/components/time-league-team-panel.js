// ══════════════════════════════════════════════════════════════════
// js/components/time-league-team-panel.js — window.WrTimeLeagueTeamPanel
// Personal roster/lineup, waivers, and trades sections. Ported from
// The Duat's app/TimeLeagueTeamCenter.tsx.
// ══════════════════════════════════════════════════════════════════
(function () {
    'use strict';
    const { useMemo, useState } = React;
    const useCommit = React.useLayoutEffect || React.useEffect;
    const h = React.createElement;

    const Roster = window.App.TimeLeagueRoster;
    const AI = window.App.TimeLeagueAI;
    const Engine = window.App.TimeLeagueEngine;
    const Season = window.App.TimeLeagueSeason;
    const UI = window.App.TimeLeagueUI;

    const STARTER_SLOTS = Roster.ROSTER_SLOT_IDS.filter((slot) => Season.isStarterSlot(slot));
    const RESERVE_SLOTS = ['IR'];
    const POSITION_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
    const WIRE_ROW_CAP = 60;

    const fmt1 = (value) => value.toFixed(1);
    const nowIso = () => new Date().toISOString();
    const cardSeasonPoints = (cards, entry) => cards.get(entry.identity)?.seasons.find((s) => s.season === entry.drawnSeason)?.points ?? 0;

    // Identification uses the same public, viewer-capped candidate list as the
    // research drawer. Missing records cannot eliminate candidates; an empty
    // match never falls back to the original pool, even if that pool was singular.
    const identifiedYearFromRead = (league, read) => league?.settings?.hiddenYears && league.seasonsRevealed && !league.yearsRevealed
        && read?.candidateYears?.length === 1 && Number.isInteger(read.candidateYears[0]) ? read.candidateYears[0] : null;
    function identifiedYear(league, entry, cards, logIndex, eraFactors, throughWeek) {
        if (!league?.settings?.hiddenYears || !league.seasonsRevealed || league.yearsRevealed || !entry?.identity) return null;
        return identifiedYearFromRead(league, window.App.TimeLeagueHiddenYears?.read(league, entry, cards, logIndex, throughWeek, eraFactors));
    }
    function yearLabel(league, entry, cards, logIndex, eraFactors, throughWeek) {
        const year = identifiedYear(league, entry, cards, logIndex, eraFactors, throughWeek);
        return year == null ? window.App.TimeLeagueHiddenYears?.label(league, entry, cards) ?? 'Hidden year' : String(year);
    }
    window.WrTimeLeagueIdentifiedYear = identifiedYear;
    window.WrTimeLeagueYearLabel = yearLabel;

    const editionSummary = (league, entry, cards, read) => {
        if (!league.seasonsRevealed) return 'Sealed';
        if (!league.settings.hiddenYears || league.yearsRevealed) return entry.drawnSeason ?? '—';
        if (Number.isInteger(read?.identifiedYear)) return String(read.identifiedYear);
        const decade = window.App.TimeLeagueHiddenYears?.decadeFor(league, entry, cards) || 'Unknown decade';
        return Number.isInteger(read?.candidateCount) && read.candidateCount > 1
            ? `${decade} · ${read.candidateCount} possible years` : `${decade} · hidden year`;
    };
    const scoutingRead = (league, entry, cards, logIndex, eraFactors, throughWeek) =>
        window.App.TimeLeaguePlayerStats?.scouting?.(league, entry, cards, logIndex, eraFactors, throughWeek)
        || window.App.TimeLeaguePlayerStats?.signals?.(league, entry, logIndex, eraFactors, throughWeek)
        || { average: null, games: null, currentStars: null, currentAvailable: null, status: league.seasonsRevealed ? 'unavailable' : 'sealed' };
    const remainingLabel = read => read.playableRemainingEstimated ? 'Est. pts left' : 'Pts left';
    const remainingTitle = read => read.playableRemainingEstimated
        ? 'Estimated points over the remaining Vault weeks using available game records and this week’s availability. Later draws stay sealed.'
        : 'Points available through the final Vault week under league scoring.';
    const unusedPool = read => read.remainingEstimated === false && Number.isFinite(read.remainingPoints)
        && (!Number.isFinite(read.playableRemaining) || fmt1(read.remainingPoints) !== fmt1(read.playableRemaining))
        && h('span', { className: 'tl-player-remaining tl-archive-balance', title: 'Unused historical games can outnumber the weeks left in this season.' },
            h('small', null, 'Unused archive pts'), h('strong', null, fmt1(read.remainingPoints)));

    function averageRead(league, entry, cards, logIndex, eraFactors, throughWeek, read) {
        const research = league.settings.hiddenYears && !league.yearsRevealed ? window.App.TimeLeagueHiddenYears?.read(league, entry, cards, logIndex, throughWeek, eraFactors) : null;
        const year = identifiedYearFromRead(league, research);
        const estimated = read.average == null && Number.isFinite(research?.estimatedAverage);
        const average = Number.isFinite(read.average) ? fmt1(read.average) : estimated ? fmt1(research.estimatedAverage) : '—';
        const averageLabel = estimated ? year == null ? 'Across possible years' : `${year} archive` : read.status === 'sealed' ? 'Sealed edition' : read.games === 0 ? 'No games yet' : read.games == null ? 'Stats unavailable' : `${read.games} game${read.games === 1 ? '' : 's'}`;
        const averageTitle = estimated
            ? `Archive estimate ${year == null ? 'across the possible years' : `for the identified ${year} season`}. ${research.candidates.every(row => row.basis === 'league scoring') ? 'Your league scoring' : 'Reference scoring'}; no completed Vault games yet.`
            : `Average points per recorded completed Vault game in your league scoring, including bench games and observed games before acquisition. ${averageLabel}.`;
        const basis = estimated && !research.candidates.every(row => row.basis === 'league scoring')
            ? research.candidates.every(row => row.basis === 'reference scoring') ? 'Reference scoring' : 'Mixed scoring' : null;
        const averageBasis = basis ? `Archive estimate · ${basis}` : null;
        return { estimated, average, averageLabel, averageTitle, averageBasis, basis };
    }
    function RatingKey() {
        return h('details', { className: 'tl-rating-key' }, h('summary', null, 'Star ratings'),
            h('p', null, 'Stars rank a game within that player’s season. PPG uses completed Vault games in league scoring. An estimate uses possible historical seasons.'));
    }

    // The same completed-game denominator and current-week clue travel with a
    // player through the roster, replacement chooser, and free-agent wire.
    function PlayerSignals({ league, entry, cards, logIndex, eraFactors, throughWeek, className = '', read: suppliedRead, averageView, omitRemaining = false }) {
        const read = suppliedRead || scoutingRead(league, entry, cards, logIndex, eraFactors, throughWeek);
        const { estimated, average, averageLabel, averageTitle, averageBasis } = averageView || averageRead(league, entry, cards, logIndex, eraFactors, throughWeek, read);
        let outlook = 'Unavailable', outlookLabel = `W${league.currentWeek} game rating`, outlookTitle = 'The current game report is unavailable.';
        if (read.status === 'sealed') { outlook = 'Sealed'; outlookTitle = 'Game ratings open after the season reveal.'; }
        else if (read.status === 'complete') { outlook = 'Complete'; outlookLabel = 'Vault season'; outlookTitle = 'This Vault season is complete.'; }
        else if (read.status === 'awaiting-week') { outlook = 'Awaiting next week'; outlookTitle = 'Advance the week to reveal its availability and game rating.'; }
        else if (read.currentAvailable === false) { outlook = 'No recorded game'; outlookLabel = `W${league.currentWeek} · 0 pts`; outlookTitle = 'No recorded game this Vault week: zero points. Later weeks remain sealed.'; }
        else if (read.currentStars != null) {
            outlook = '★'.repeat(read.currentStars) + '☆'.repeat(5 - read.currentStars);
            outlookTitle = `${read.currentStars} of 5 stars this week. Stars rank this game within the player’s historical season; they are not a probability.`;
        } else if (read.currentAvailable === true) { outlook = 'Game available'; outlookTitle = 'A recorded game is available this week; its rating is unavailable.'; }
        return h('span', { className: `tl-player-signals ${className}`.trim(), 'data-signal-kind': estimated ? 'estimate' : 'observed' },
            h('span', { className: 'tl-player-average', title: averageTitle },
                h('small', { className: 'tl-signal-label-full' }, estimated ? 'Archive est. / game' : 'Avg pts / game'),
                h('strong', { className: 'tabular' }, average),
                h('small', { className: 'tl-signal-label-compact' }, estimated ? 'Est. PPG' : 'PPG'),
                !estimated && read.average == null && h('small', { className: 'tl-player-signal-context' }, averageLabel),
                averageBasis && h('small', { className: 'tl-decision-basis' }, averageBasis)),
            h('span', { className: `tl-player-outlook${read.currentAvailable === false ? ' no-game' : ''}`, title: outlookTitle },
                h('small', { className: 'tl-outlook-label', 'aria-label': outlookLabel }, read.currentAvailable === false || read.status === 'complete' ? outlookLabel : `W${league.currentWeek}`),
                h('strong', { className: 'tl-week-stars', 'aria-label': outlookTitle }, outlook)),
            !omitRemaining && h('span', { className: 'tl-player-remaining', title: remainingTitle(read) },
                h('small', { className: 'tl-metric-label' }, remainingLabel(read)),
                h('strong', { className: 'tabular' }, Number.isFinite(read.playableRemaining) ? fmt1(read.playableRemaining) : '—')));
    }

    function SeasonGameTable({ entry, rows, label = 'Historical season games', historical = true }) {
        const keys = entry.position === 'QB' ? [['passYd','Pass yd'],['passTd','Pass TD'],['passInt','INT'],['rushYd','Rush yd'],['rushTd','Rush TD']]
            : entry.position === 'RB' ? [['rushYd','Rush yd'],['rushTd','Rush TD'],['rec','Rec'],['recYd','Rec yd'],['recTd','Rec TD']]
                : entry.position === 'K' ? [['fgm','FG made'],['fgmiss','FG missed'],['xpm','XP made'],['xpmiss','XP missed']]
                    : ['DEF', 'DST'].includes(entry.position) ? [['sack','Sacks'],['int','INT'],['fr','Fum rec'],['def_td','Def TD'],['def_st_td','ST TD'],['safe','Safety']]
                : [['rec','Rec'],['recYd','Rec yd'],['recTd','Rec TD'],['rushYd','Rush yd'],['rushTd','Rush TD']];
        const opponents = rows.some(row => row.opponent);
        return h('div', { className: 'tl-season-game-scroll', role: 'region', tabIndex: 0, 'aria-label': label },
            h('table', { className: 'tl-season-game-table' },
                h('caption', null, label),
                h('thead', null, h('tr', null, [historical ? 'NFL Wk' : 'Vault Wk','Points',...(opponents ? ['Opp'] : []),...keys.map(([, title]) => title)].map(title => h('th', { key: title, scope: 'col' }, title)))),
                h('tbody', null, rows.map((row, i) => {
                    const stats = { ...row.stats, ...row.stats?.extra };
                    return h('tr', { key: row.historicalWeek ?? row.week ?? i, className: row.observed ? 'is-observed' : '' },
                        h('th', { scope: 'row' }, `W${row.historicalWeek ?? row.week}`, row.observed && h('small', null, 'Matched')),
                        h('td', { className: 'tl-season-game-points' }, Number.isFinite(row.points) ? fmt1(row.points) : '—'),
                        opponents && h('td', null, row.opponent || '—'),
                        keys.map(([key]) => h('td', { key }, Number.isFinite(stats[key]) ? stats[key] : '—')));
                }))));
    }

    function HiddenYearResearch({ league, entry, cards, logIndex, eraFactors, throughWeek }) {
        const H = window.App.TimeLeagueHiddenYears;
        if (!H) return null;
        const read = H.read(league, entry, cards, logIndex, throughWeek, eraFactors);
        const year = identifiedYearFromRead(league, read);
        const fields = entry.position === 'QB' ? [['passYd', 'Pass yd'], ['passTd', 'Pass TD'], ['passInt', 'INT'], ['rushYd', 'Rush yd']]
            : [['rushYd', 'Rush yd'], ['rushTd', 'Rush TD'], ['rec', 'Rec'], ['recYd', 'Rec yd'], ['recTd', 'Rec TD']];
        const statGrid = stats => h('div', { className: 'tl-archive-stats' },
            Object.entries({ ...stats, ...stats?.extra }).filter(([key, value]) => key !== 'extra' && typeof value === 'number').map(([key, value]) =>
                h('div', { className: 'tl-archive-stat', key }, h('small', null, fields.find(([id]) => id === key)?.[1] || key), h('strong', null, value))));
        return h('section', { className: 'tl-hidden-year-research', 'aria-label': `${entry.name || 'Player'} hidden-year research` },
            h('h3', null, year == null ? `${read.decade || 'Eligible'} archive · ${read.candidateYears.length} possible year${read.candidateYears.length === 1 ? '' : 's'}` : String(year)),
            !read.evidenceComplete && h('p', { className: 'tl-hint' }, 'Complete game records are not available for every candidate. Missing records never rule a year out.'),
            !read.candidates.length && h('p', { role: 'status', className: 'tl-hint' }, 'No year matches all recorded games. The archive may be incomplete.'),
            h('div', { className: 'tl-hidden-year-candidates' }, read.candidates.map(row => {
                const archive = logIndex ? Season.sourceGames({ identity: entry.identity, drawnSeason: row.season }, Season.dataIndexFor(league, logIndex)) : [];
                return h('details', { key: row.season },
                h('summary', null, `${row.season} · ${row.average == null ? '—' : fmt1(row.average)} PPG · ${row.games ?? '—'} ${row.games === 1 ? 'game' : 'games'}`),
                h('p', { className: 'tl-hint' }, `${Number.isFinite(row.points) ? fmt1(row.points) : '—'} season points · ${row.basis}`),
                h('div', { className: 'tl-archive-stats' }, fields.filter(([key]) => row[key] != null).map(([key, label]) => h('div', { className: 'tl-archive-stat', key }, h('small', null, label), h('strong', null, row[key])))),
                archive.length > 0 && h('details', { className: 'tl-candidate-game-archive', open: year === row.season }, h('summary', null, `${row.season} game archive · ${archive.length} records`),
                    h(SeasonGameTable, { entry, label: `${row.season} NFL game log`, rows: archive.map(game => ({ ...game, points: row.basis === 'league scoring' ? Math.round(Season.scoreStatLine(game.stats, league.settings.scoring, Season.REFERENCE_EXTENDED_SCORING) * (league.settings.eraAdjusted ? Season.eraFactorFor(eraFactors, row.season, entry.position) : 1) * 100) / 100 : null })) })));
            })),
            read.observed.length > 0 && h('h3', null, 'Completed game log'),
            read.observed.length > 0 &&
                h('div', { className: 'tl-hidden-year-game-log' }, read.observed.map(row => h('details', { key: row.week },
                    h('summary', null, `Vault W${row.week} · ${Number.isFinite(row.points) ? fmt1(row.points) : '—'} pts${row.available ? '' : ' · No recorded game'}`),
                    row.available ? statGrid(row.stats)
                        : h('p', { className: 'tl-hint' }, 'Zero points. The reason for the absence is unknown.')))));
    }
    window.WrTimeLeagueHiddenYearResearch = HiddenYearResearch;

    function PlayerScoutingCard({ league, entry, cards, archiveCards, logIndex, eraFactors, throughWeek, onClose, onMove }) {
        const [chosenTab, setChosenTab] = useState(null);
        const read = scoutingRead(league, entry, cards, logIndex, eraFactors, throughWeek);
        const missingGame = read.status === 'ready' && read.currentAvailable === false;
        const compareOptions = onMove && read.status === 'ready' && (missingGame || (read.currentStars != null && read.currentStars <= 2));
        const concealed = league.settings.hiddenYears && !league.yearsRevealed;
        const year = league.seasonsRevealed ? concealed ? read.identifiedYear ?? identifiedYear(league, entry, cards, logIndex, eraFactors, throughWeek) : entry.drawnSeason : null;
        const reports = [...(year == null ? [] : [['season', 'Season games']]), ['vault', 'Vault games'], ...(concealed ? [['research', 'Year clues']] : [])];
        const tab = reports.some(([id]) => id === chosenTab) ? chosenTab : year == null && concealed ? 'research' : reports[0][0];
        const card = (archiveCards || cards)?.get(entry.identity);
        const selectedSeason = year != null ? card?.seasons.find(row => row.season === year) : null;
        const legacyReference = league.settings.gameDeckVersion !== 1 && selectedSeason?.sourceWeekKind;
        const archive = legacyReference && logIndex ? Season.sourceGames({ identity: entry.identity, drawnSeason: year }, logIndex).map(game => ({ ...game,
            points: league.settings.eraAdjusted && !eraFactors?.size ? null : Math.round(Season.scoreStatLine(game.stats, league.settings.scoring, Season.REFERENCE_EXTENDED_SCORING) * (league.settings.eraAdjusted ? Season.eraFactorFor(eraFactors, year, entry.position) : 1) * 100) / 100 })) : read.archive || [];
        const rating = !concealed && year != null && read.status === 'ready' ? Season.weeklyStarOutlook(entry, league.currentWeek, Engine.seasonEndWeek(league), logIndex, league.settings.scoring, league.settings.eraAdjusted ? eraFactors : null, league) : null;
        const stat = (label, value) => h('div', { className: 'tl-archive-stat', key: label }, h('small', null, label), h('strong', null, value));
        const completed = concealed ? window.App.TimeLeagueHiddenYears?.observationRows(league, entry, throughWeek) || []
            : (window.App.TimeLeaguePlayerStats?.completedWeeks(league, throughWeek) || []).filter(week => week < league.currentWeek).map(week => {
                const saved = Season.completedProduction(league, entry, week);
                const game = (!saved || !Object.hasOwn(saved, 'stats')) && logIndex ? Season.resolveGameLog(league, entry, week, logIndex, Engine.seasonEndWeek(league)) : null;
                return { week, stats: saved?.stats ?? game?.stats, points: saved ? Number.isFinite(saved.points) ? saved.points : null : game ? Season.gamePoints(league, entry, game, league.settings.scoring, league.settings.eraAdjusted ? eraFactors : null) : null };
            });
        const history = Number.isInteger(year) && card ? window.App.TimeLeaguePlayerCards?.beforeSeason(card, year) : null;
        const fields = [['College', card?.bio?.college], ['Born', card?.bio?.birthDate], ['Size', [card?.bio?.height, card?.bio?.weight].filter(Boolean).join(' · ')], ['NFL draft', [card?.bio?.draftYear, card?.bio?.draftTeam].filter(Boolean).join(' · ')]].filter(([, value]) => value);
        return h(React.Fragment, null,
            h('div', { className: 'tl-dossier-title' }, h('span', { className: `tl-pos-badge tl-pos-${entry.position}` }, entry.position),
                h('div', null, h('h2', null, entry.name), h('strong', { className: `tl-scouting-year${year != null ? ' is-known' : ''}` }, year ?? (league.seasonsRevealed ? yearLabel(league, entry, cards, logIndex, eraFactors, throughWeek) : 'Sealed edition'))),
                h('button', { type: 'button', className: 'tl-btn', onClick: onClose, 'aria-label': 'Close player history' }, 'Close')),
            h(PlayerSignals, { league, entry, cards, logIndex, eraFactors, throughWeek, className: 'tl-dossier-signals' }),
            (missingGame || compareOptions) && h('section', { className: 'tl-lineup-guidance', 'aria-label': 'Start or bench guidance' },
                missingGame && h('span', null, 'Bench this week. A player without a game will score zero.'),
                compareOptions && h('button', {
                    type: 'button', className: 'tl-btn', 'aria-label': `Review lineup options for ${entry.name}`, onClick: onMove,
                }, 'Compare replacements')),
            h('div', { className: 'tl-scouting-season-meta' },
                h('span', null, `${Number.isFinite(read.points) ? fmt1(read.points) : '—'} YTD pts`),
                h('span', null, `${Math.max(0, Engine.seasonEndWeek(league) - league.currentWeek + 1)} Vault weeks left`),
                Number.isFinite(read.remainingGames) && h('span', null, `${read.remainingGames} archive games left`), unusedPool(read)),
            league.seasonsRevealed && h('nav', { className: 'tl-player-card-tabs', 'aria-label': 'Player report views' },
                reports.map(([id, label]) => h('button', { key: id, type: 'button', disabled: !league.seasonsRevealed, 'aria-pressed': tab === id, onClick: () => setChosenTab(id) }, label))),
            !league.seasonsRevealed && h('p', { className: 'tl-hint' }, 'Your edition is sealed. Season-specific history unlocks at the reveal.'),
            league.seasonsRevealed && tab === 'season' && h('section', { className: 'tl-player-card-section', 'aria-label': 'Season games' },
                archive.length ? h(SeasonGameTable, { entry, rows: archive, label: `${year} NFL weeks · league scoring` })
                    : h('p', { role: 'status', className: 'tl-hint' }, 'Season game records unavailable.')),
            league.seasonsRevealed && tab === 'vault' && h('section', { className: 'tl-player-card-section', 'aria-label': 'Completed Vault games' },
                completed.length ? h(SeasonGameTable, { entry, rows: completed, historical: false, label: 'Completed Vault game log · Future weeks stay sealed' }) : h('p', { className: 'tl-hint' }, 'No completed games yet.')),
            league.seasonsRevealed && tab === 'research' && h(HiddenYearResearch, { league, entry, cards, logIndex, eraFactors, throughWeek }),
            read.currentStars != null && h(RatingKey),
            (fields.length > 0 || history?.seasons.length > 0 || selectedSeason) && h('details', { className: 'tl-player-background' }, h('summary', null, 'Player background & earlier seasons'),
                selectedSeason && h('div', { className: 'tl-archive-stats tl-archive-season-scope' },
                    stat(selectedSeason.sourceWeekKind ? 'Recorded GP' : 'Archive GP · W1–14', selectedSeason.recordedGames ?? selectedSeason.games),
                    Number.isFinite(selectedSeason.scheduledGames) && stat('NFL schedule', `${selectedSeason.scheduledGames} games`),
                    legacyReference && stat('Full NFL season', `${fmt1(selectedSeason.points)} pts`),
                    legacyReference && stat('Legacy Vault · W1–14', Number.isFinite(cards.get(entry.identity)?.seasons.find(row => row.season === year)?.points) ? `${fmt1(cards.get(entry.identity).seasons.find(row => row.season === year).points)} pts` : 'Unavailable'),
                    stat('Vault season', `${Engine.seasonEndWeek(league)} weeks`)),
                rating?.maxRemainingStars != null && h('p', { className: 'tl-hint' }, `Archive ceiling: ${rating.maxRemainingStars} stars. Best unused archived game; it may fall outside this Vault season.`),
                fields.length > 0 && h('dl', { className: 'tl-player-bio-list' }, fields.map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value)))),
                history?.seasons.length > 0 && h('div', { className: 'tl-season-game-scroll', role: 'region', tabIndex: 0, 'aria-label': 'Earlier seasons' },
                    h('table', { className: 'tl-season-game-table' }, h('caption', null, 'Earlier seasons · reference scoring'),
                        h('thead', null, h('tr', null, ['Year', 'Games', 'Points', 'PPG'].map(label => h('th', { key: label, scope: 'col' }, label)))),
                        h('tbody', null, history.seasons.slice().reverse().map(row => h('tr', { key: row.season }, h('th', { scope: 'row' }, row.season), h('td', null, row.games ?? '—'), h('td', null, Number.isFinite(row.points) ? fmt1(row.points) : '—'), h('td', null, row.games > 0 && Number.isFinite(row.points) ? fmt1(row.points / row.games) : '—'))))))));
    }

    /** Mirrors War Room's real trade-engine.js fairnessGrade thresholds (reconai-shared/trade-engine.js:171-181). */
    function fairnessGrade(giveValue, receiveValue) {
        // Relative grades have no useful denominator across two non-positive totals.
        if (giveValue <= 0 && receiveValue <= 0) return giveValue === receiveValue
            ? { grade: 'B', label: 'Fair', tone: 'gold' }
            : receiveValue > giveValue ? { grade: '—', label: 'More points', tone: 'good' } : { grade: '—', label: 'Fewer points', tone: 'warn' };
        if (giveValue <= 0) return { grade: 'A+', label: 'Steal', tone: 'good' };
        const ratio = receiveValue / giveValue;
        if (ratio >= 1.30) return { grade: 'A+', label: 'Steal', tone: 'good' };
        if (ratio >= 1.15) return { grade: 'A', label: 'Clear Win', tone: 'good' };
        if (ratio >= 1.05) return { grade: 'B+', label: 'Slight Win', tone: 'gold' };
        if (ratio >= 0.95) return { grade: 'B', label: 'Fair', tone: 'gold' };
        if (ratio >= 0.85) return { grade: 'C', label: 'Slight Loss', tone: 'warn' };
        if (ratio >= 0.75) return { grade: 'D', label: 'Overpay', tone: 'warn' };
        return { grade: 'F', label: 'Bad Trade', tone: 'bad' };
    }

    function GmProfile({ team }) {
        const persona = team.aiPersona ? AI.AI_PERSONAS[team.aiPersona] : undefined;
        if (!persona) return null;
        const meters = [['Aggression', persona.aggression], ['Patience', persona.patience], ['Risk', persona.riskTolerance]];
        return h('section', { className: 'tl-gm-profile', 'aria-label': team.name + ' GM profile' },
            h('strong', null, persona.label),
            h('p', null, persona.tell),
            meters.map(([label, value]) => h('div', { key: label },
                h('span', null, label),
                h('meter', { value, min: 0, max: 100, 'aria-label': label }),
                h('span', { className: 'tabular' }, value))));
    }

    const slotName = slot => ({ BN: 'Bench', SUPER_FLEX: 'Super flex', FLEX: 'Flex', DEF: 'D/ST' }[slot] || slot);

    function WaiverBatchReceipt({ league, team, onNavigate, compact = false }) {
        const currentRecovery = league.planningRecoveryWeek === league.currentWeek;
        const week = (currentRecovery || league.inPlayback) ? league.currentWeek : ['claims', 'postgame'].includes(league.weekStage) ? league.currentWeek - 1 : league.currentWeek;
        const recoveryWeek = league.planningRecoveryWeek === week;
        const label = recoveryWeek ? `Week ${week} waiver results` : 'Latest waiver batch';
        const awards = (league.waiverResults || []).filter(row => row.week === week);
        const ownAwards = awards.filter(row => row.winnerTeamId === team.teamId);
        const contested = awards.filter(row => row.winnerTeamId !== team.teamId && row.contenderTeamIds.includes(team.teamId));
        const record = Engine.activityForDisplay(league).filter(event => event.kind === 'waiver' && event.week === week);
        if (week < 1 || (!awards.length && !record.length) || (compact && !ownAwards.length && !contested.length)) return null;
        return h('section', { className: `tl-card tl-waiver-receipt${compact ? ' is-compact' : ''}`, 'aria-label': label },
            h('div', { className: 'tl-card-title' }, h('span', null, label), h('small', null, `W${week}`)),
            ownAwards.map(row => h('div', { key: row.identity, className: 'tl-waiver-award' },
                h('strong', null, `Added ${row.name}`),
                Number.isInteger(row.winningBid) && h('b', null, `$${row.winningBid}`),
                row.dropName && h('span', null, `Dropped ${row.dropName}`))),
            !ownAwards.length && !contested.length && h('p', { className: 'tl-acq-help' }, 'No additions for your team.'),
            ownAwards.length > 0 && league.settings.waiverMode === 'faab' && Number.isInteger(team.faabRemaining)
                && h('p', { className: 'tl-acq-help' }, `FAAB balance $${team.faabRemaining}`),
            contested.map(row => h('p', { key: row.identity, className: 'tl-acq-help' }, `${row.name} went to ${league.teams.find(item => item.teamId === row.winnerTeamId)?.name || 'another manager'}.`)),
            !compact && record.length > 0 && h('details', null, h('summary', null, 'Recorded league waiver activity'),
                h('ul', { className: 'tl-waiver-record', tabIndex: 0, 'aria-label': 'Recorded waiver activity' }, record.map(event => h('li', { key: event.id }, event.message)))),
            onNavigate && h('button', { type: 'button', className: 'tl-btn', onClick: () => onNavigate(compact ? 'waivers' : 'roster') }, compact ? 'View waiver activity' : 'View lineup'));
    }

    function RosterPlanningRecovery({ league, team, onlineMeta, onReopenPlanning }) {
        const [working, setWorking] = useState(false);
        const [notice, setNotice] = useState('');
        const inFlight = React.useRef(false);
        const recovery = Engine.planningRecovery(league);
        const need = recovery.teams.find(row => row.teamId === team.teamId);
        if (!need || !['lineup', 'ready'].includes(league.weekStage) || league.phase !== 'season') return null;
        const host = !onlineMeta || onlineMeta.role === 'commissioner';
        const close = event => { const details = event.currentTarget.closest('details'); details.open = false; details.querySelector('summary')?.focus(); };
        const reopen = async () => {
            if (inFlight.current || !host || !recovery.available || !onReopenPlanning) return;
            inFlight.current = true; setWorking(true); setNotice('');
            try {
                const saved = await onReopenPlanning(team.teamId);
                if (saved === false) setNotice('Planning was not reopened. Resolve the save or review the current room, then try again.');
            } catch (_error) { setNotice('Planning could not be reopened. Review the current room and try again.'); }
            finally { inFlight.current = false; setWorking(false); }
        };
        return h('section', { className: 'tl-card tl-roster-recovery', 'aria-label': 'Roster recovery required', tabIndex: -1 },
            h('h3', null, 'Roster changes needed'),
            h('p', null, `${team.name} cannot fill every required slot with this roster. Moving the current players cannot solve these needs:`),
            h('ul', null, need.problems.map(problem => h('li', { key: problem }, problem))),
            !recovery.available ? h('p', { className: 'tl-acq-help' }, recovery.reason)
                : !host ? h('p', { className: 'tl-acq-help' }, `Ask your commissioner to reopen planning for Week ${league.currentWeek}. Only the commissioner can open this recovery window.`)
                    : onReopenPlanning && h('details', { className: 'tl-roster-recovery-confirm', onKeyDown: event => { if (event.key === 'Escape' && event.currentTarget.open && !working) { event.preventDefault(); event.stopPropagation(); close(event); } } },
                        h('summary', null, 'Reopen planning'),
                        h('div', { className: 'tl-planning-confirm-body' },
                            h('p', null, `Reopen Week ${league.currentWeek} for human managers to ${league.settings.waiversEnabled ? 'file new waiver claims' : 'propose compatible trades'}. Existing waiver awards, settled trades, spent FAAB and completed games stay saved.`),
                            h('p', null, 'This returns the league to planning. Computer managers will not file another automatic waiver batch; existing trade offers can still receive answers.'),
                            h('div', { className: 'tl-planning-confirm-actions' },
                                h('button', { type: 'button', className: 'tl-btn', disabled: working, onClick: close }, 'Keep current stage'),
                                h('button', { type: 'button', className: 'tl-btn primary', disabled: working, onClick: reopen }, working ? 'Reopening…' : 'Confirm reopen planning')))),
            notice && h('p', { className: 'tl-acq-notice', role: 'status', 'aria-atomic': true }, notice));
    }

    const LINEUP_VIEWS = [
        ['list', 'List', 'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12'],
        ['boxes', 'Boxes', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
        ['field', 'Depth chart', 'M2 4h5v5H2zM17 4h5v5h-5zM9.5 9.5h5v5h-5zM2 16h5v5H2zM17 16h5v5h-5z'],
    ];
    const LINEUP_VIEW_KEY = 'vault-lineup-view-v1';
    function readLineupView() {
        try {
            const view = window.localStorage.getItem(LINEUP_VIEW_KEY);
            if (LINEUP_VIEWS.some(([id]) => id === view)) return view;
        } catch { /* A local preference is optional. */ }
        return 'list';
    }
    // Place the outside receivers and backs on either side of the inside
    // positions. Flex and special teams share the last line. Extra starters
    // wrap, so custom counts never collide or discard an open position.
    function lineupFormation(slots) {
        const group = ids => slots.filter(item => ids.includes(item.slot));
        const flank = (outside, inside) => {
            const mid = Math.ceil(outside.length / 2);
            return [...outside.slice(0, mid), ...inside, ...outside.slice(mid)];
        };
        const lines = [
            ['receivers', flank(group(['WR']), group(['TE']))],
            ['backs', flank(group(['RB']), group(['QB']))],
            ['special', [...group(['K']), ...group(['FLEX', 'REC_FLEX', 'SUPER_FLEX']), ...group(['DEF'])]],
        ];
        const assigned = new Set(lines.flatMap(([, line]) => line));
        lines.push(['other', slots.filter(item => !assigned.has(item))]);
        return h('div', { className: 'tl-field-board' },
            h('svg', { className: 'tl-field-routes', viewBox: '0 0 600 118', preserveAspectRatio: 'none', fill: 'none',
                stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
                h('path', { d: 'M95 110 V52 L174 13 M158 13h16l-5 13 M300 110V17m-9 10 9-11 9 11 M505 110V47Q505 24 468 24h-41m12-9-13 9 13 9' })),
            lines.map(([name, line]) => line.length > 0 && h('div', { key: name, className: 'tl-formation-line tl-formation-' + name },
                line.map(item => item.node))));
    }

    function RosterSection({ league, cards, archiveCards, team, apply, logIndex, eraFactors, onBrowseWaivers, throughWeek, onStats, onNavigate, onlineMeta, onReopenPlanning }) {
        const viewport = window.WR?.useViewport?.();
        const phone = viewport?.isPhone || false;
        const modalReport = phone || viewport?.width < 1200 || viewport?.height < 550;
        const [selectedId, setSelectedId] = useState(null);
        const selected = team.roster.find(entry => entry.entryId === selectedId);
        const [draggedId, setDraggedId] = useState(null);
        const [moveNotice, setMoveNotice] = useState('');
        const [moveChoice, setMoveChoice] = useState(null);
        const [moving, setMoving] = useState(false);
        const [comparisonOpen, setComparisonOpen] = useState(false);
        const [lineupView, setLineupView] = useState(readLineupView);
        const listView = lineupView === 'list';
        const changeView = view => {
            setLineupView(view);
            try { window.localStorage.setItem(LINEUP_VIEW_KEY, view); } catch { /* Keep this session's choice. */ }
        };
        const [undoMove, setUndoMove] = useState(null);
        const fillInFlightRef = React.useRef(false);
        const moveInFlightRef = React.useRef(false);
        const undoPlanRef = React.useRef(null);
        const moveRef = React.useRef(null);
        const moveTrigger = React.useRef(null);
        const dossierRef = React.useRef(null);
        const dossierTrigger = React.useRef(null);
        const openDossier = (id, event) => {
            dossierTrigger.current = event?.currentTarget;
            setSelectedId(id);
            if (id === selectedId) dossierRef.current?.focus();
        };
        React.useEffect(() => {
            if (!selected && selectedId) { setSelectedId(null); return; }
            if (!selectedId && dossierTrigger.current) {
                dossierTrigger.current.focus?.({ preventScroll: true });
                dossierTrigger.current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
                dossierTrigger.current = null;
                return;
            }
            const panel = dossierRef.current;
            if (!selectedId || !panel || moveChoice) return;
            if (!modalReport) {
                panel.scrollTop = 0;
                panel.focus({ preventScroll: true });
                panel.scrollIntoView?.({ block: 'start', behavior: 'auto' });
                return;
            }
            if (!panel.open) panel.showModal?.();
            const overflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
            return () => {
                if (panel.open) panel.close();
                document.body.style.overflow = overflow;
            };
        }, [selectedId, Boolean(selected), modalReport, Boolean(moveChoice)]);
        const concealed = league.settings.hiddenYears && !league.yearsRevealed;
        const revealed = league.seasonsRevealed && !concealed;
        const editable = team.manager === 'human' && league.phase === 'season' && ['claims', 'lineup'].includes(league.weekStage);
        const participation = Engine.weekParticipation(league, team.teamId);
        const recoveryNeed = Engine.planningRecovery(league).teams.find(row => row.teamId === team.teamId);
        const emptyStarterSlots = currentTeam => STARTER_SLOTS.reduce((total, slot) => total + Math.max(0,
            (league.settings.rosterSlots[slot] || 0) - currentTeam.roster.filter(entry => entry.slot === slot).length), 0);
        const emptyCount = emptyStarterSlots(team);
        const fillPlan = useMemo(() => {
            if (!editable || !emptyCount) return null;
            const next = Engine.autoFillLineup(league, team.teamId, cards);
            if (next === league) return null;
            const before = new Map(team.roster.map(entry => [entry.entryId, entry.slot]));
            const nextTeam = next.teams.find(candidate => candidate.teamId === team.teamId);
            const moved = nextTeam.roster.filter(entry => before.get(entry.entryId) !== entry.slot);
            return moved.length ? { next, moved, remaining: emptyStarterSlots(nextTeam) } : null;
        }, [league, team, cards, editable, emptyCount]);
        const fillHelpId = `vault-fill-help-${league.leagueId}-${team.teamId}`;
        const fillHelp = league.phase === 'complete' ? 'Season complete.'
            : participation.kind === 'observer' ? 'No lineup required this round.'
            : recoveryNeed && ['lineup', 'ready'].includes(league.weekStage) && !fillPlan ? `${!editable ? 'Lineups are locked. This roster needs changes before kickoff.' : emptyCount ? `No eligible bench player can fill ${emptyCount === 1 ? 'the empty starting slot' : `these ${emptyCount} empty starting slots`}.` : 'This roster needs changes before kickoff.'} Review the roster recovery notice above; moving the current players cannot fill every required slot.`
            : !editable ? 'Lineups are locked. Empty slots can be filled during the next planning gate.'
                : !fillPlan ? `No eligible bench player can fill ${emptyCount === 1 ? 'the empty starting slot' : `these ${emptyCount} empty starting slots`}. Select + Add player in an empty slot to review your roster options.`
                    : `Fill ${fillPlan.moved.length} empty starting slot${fillPlan.moved.length === 1 ? '' : 's'} from your bench. Existing starters stay in place.${fillPlan.remaining ? ` ${fillPlan.remaining} other slot${fillPlan.remaining === 1 ? ' needs' : 's need'} an eligible player.` : ''}`;
        const fillEmptySlots = async () => {
            if (!editable || moving || fillInFlightRef.current || moveInFlightRef.current) return;
            if (!fillPlan) { setMoveNotice(fillHelp); return; }
            fillInFlightRef.current = true;
            setMoving(true);
            setMoveNotice('');
            try {
                const saved = await apply(fillPlan.next, { type: 'auto-lineup', teamId: team.teamId });
                if (saved !== false) setUndoMove(null);
                const moves = fillPlan.moved.slice(0, 3).map(entry => `${entry.name} → ${slotName(entry.slot)}`).join('; ');
                const more = fillPlan.moved.length > 3 ? `; ${fillPlan.moved.length - 3} more` : '';
                setMoveNotice(saved === false ? 'The filled lineup was not saved. Review your current lineup and try again.'
                    : `Filled ${fillPlan.moved.length} empty starting slot${fillPlan.moved.length === 1 ? '' : 's'}: ${moves}${more}. Existing starters stayed in place.${fillPlan.remaining ? ` ${fillPlan.remaining} starting slot${fillPlan.remaining === 1 ? ' remains' : 's remain'} open.` : ''}`);
            } catch { setMoveNotice('The filled lineup could not be saved. Review your current lineup and try again.'); }
            finally { fillInFlightRef.current = false; setMoving(false); }
        };
        React.useEffect(() => {
            if (moveChoice?.entryId && !team.roster.some(entry => entry.entryId === moveChoice.entryId)) setMoveChoice(null);
        }, [team.roster, moveChoice?.entryId]);
        React.useEffect(() => {
            if (!moveChoice || typeof document === 'undefined') return undefined;
            const previous = document.activeElement;
            const oldOverflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
            moveRef.current?.focus({ preventScroll: true });
            return () => {
                document.body.style.overflow = oldOverflow;
                (moveTrigger.current?.isConnected ? moveTrigger.current : previous)?.focus?.({ preventScroll: true });
            };
        }, [Boolean(moveChoice)]);
        const openMove = (choice, event) => {
            if (!editable || moving) return;
            moveTrigger.current = event?.currentTarget || null;
            setMoveNotice('');
            setMoveChoice(choice);
        };
        const closeMove = () => { if (!moving) setMoveChoice(null); };
        const onMoveKeys = event => {
            if (event.key === 'Escape') { event.preventDefault(); closeMove(); }
            if (event.key !== 'Tab') return;
            const controls = [...(moveRef.current?.querySelectorAll('button:not(:disabled), a[href], [tabindex="0"]') || [])];
            if (!controls.length) { event.preventDefault(); return; }
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === moveRef.current)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === moveRef.current)) { event.preventDefault(); first.focus(); }
        };
        const ytd = useMemo(() => {
            const Stats = window.App.TimeLeaguePlayerStats;
            return new Map(team.roster.map(entry => [entry.entryId, league.seasonsRevealed && Stats ? Stats.totals(league, entry, logIndex, eraFactors, Stats.completedWeeks(league, throughWeek)).points : null]));
        }, [team.roster, revealed, league, throughWeek, logIndex, eraFactors]);
        // All three views, comparisons and moves read the same public numbers.
        const playerInfo = useMemo(() => new Map(team.roster.map(entry => {
            const read = scoutingRead(league, entry, cards, logIndex, eraFactors, throughWeek);
            const average = averageRead(league, entry, cards, logIndex, eraFactors, throughWeek, read);
            return [entry, { read, average }];
        })), [league, team.roster, cards, logIndex, eraFactors, throughWeek]);
        const estimateNotes = new Set();
        const decisionRead = entry => playerInfo.get(entry).read;
        const PlayerComparison = window.App.GamePlayerComparison;
        const comparisonRows = comparisonOpen ? team.roster.map(entry => {
            const { read, average } = playerInfo.get(entry);
            const outlook = read.status === 'ready' ? read.currentAvailable === false ? 'No game · 0 pts'
                : read.currentAvailable ? read.currentStars == null ? 'Game available' : `${read.currentStars}/5 stars` : 'Unavailable'
                : read.status === 'sealed' ? 'Sealed' : read.status === 'complete' ? 'Season complete' : 'Awaiting report';
            return { id: entry.entryId, name: entry.name, position: entry.position, slot: entry.slot, read, outlook, average };
        }) : [];
        const comparisonScouting = ({ position, slot, read, outlook, average }) => {
            const eligible = STARTER_SLOTS.filter(id => Number(league.settings.rosterSlots[id]) > 0 && Roster.SLOT_ELIGIBILITY[id]?.includes(position)).map(slotName);
            return { publicRows: [
                [`W${league.currentWeek}`, outlook],
                ['PPG', Number.isFinite(read.average) ? average.average : '—'],
                ['Games', read.games ?? '—'],
                ['Pts left', Number.isFinite(read.playableRemaining) ? `${read.playableRemainingEstimated ? 'Est. ' : ''}${fmt1(read.playableRemaining)}` : '—'],
                ['Lineup', slot === position ? 'Starter' : slotName(slot)],
                ['Eligible', eligible.join(', ') || '—'],
                ...(average.estimated ? [['Est. PPG', average.basis ? `${average.average} · ${average.basis}` : average.average]] : []),
            ] };
        };
        const problems = Engine.lineupProblems(league, team.teamId);
        const noGameStarters = useMemo(() => {
            if (!participation.requiresLineup || !['claims', 'lineup', 'ready'].includes(league.weekStage)) return [];
            return team.roster.filter(entry => {
                if (!Season.isStarterSlot(entry.slot)) return false;
                const read = decisionRead(entry);
                return read.status === 'ready' && read.currentAvailable === false;
            });
        }, [league.weekStage, team.roster, playerInfo, participation.requiresLineup]);
        const slotMap = roster => new Map(roster.map(entry => [entry.entryId, entry.slot]));
        const matchesSlots = (roster, slots) => roster.length === slots.size && roster.every(entry => slots.get(entry.entryId) === entry.slot);
        const rosterIn = state => state.teams.find(item => item.teamId === team.teamId).roster;
        const undoPlan = editable && undoMove?.leagueId === league.leagueId && undoMove.week === league.currentWeek
            && undoMove.stage === league.weekStage && matchesSlots(team.roster, undoMove.expectedSlots)
            ? Engine.setEntrySlot(league, team.teamId, undoMove.entryId, undoMove.slot, undoMove.partnerId) : null;
        const canUndo = Boolean(undoPlan && undoPlan !== league && matchesSlots(rosterIn(undoPlan), undoMove.originalSlots));
        useCommit(() => {
            undoPlanRef.current = canUndo ? undoPlan : null;
            return () => { undoPlanRef.current = null; };
        });
        const applyUndo = async () => {
            if (!canUndo || undoPlanRef.current !== undoPlan || moving || fillInFlightRef.current || moveInFlightRef.current) return;
            const { entryId, slot, partnerId } = undoMove;
            moveInFlightRef.current = true;
            setMoving(true);
            try {
                const saved = await apply(undoPlan, { type: 'lineup', teamId: team.teamId, entryId, slot, targetEntryId: partnerId });
                if (saved !== false) setUndoMove(null);
                setMoveNotice(saved === false ? 'Undo was not saved. Review your lineup and try again.' : 'Lineup move undone.');
            } catch { setMoveNotice('Undo could not be saved. Review your lineup and try again.'); }
            finally { moveInFlightRef.current = false; setMoving(false); }
        };
        const moveEntry = async (entryId, slot, targetEntryId) => {
            if (moveInFlightRef.current || fillInFlightRef.current) return;
            if (!editable || moving) { setMoveNotice('Lineups open during the waiver and roster gates.'); return; }
            const next = Engine.setEntrySlot(league, team.teamId, entryId, slot, targetEntryId);
            if (next === league) { setMoveNotice('That player cannot move into this slot. Choose a compatible position.'); return; }
            const player = team.roster.find(entry => entry.entryId === entryId);
            const target = team.roster.find(entry => entry.entryId === targetEntryId);
            const originalSlots = slotMap(team.roster);
            const nextRoster = rosterIn(next);
            const partnerId = nextRoster.find(entry => entry.entryId !== entryId && entry.slot === player.slot && originalSlots.get(entry.entryId) !== entry.slot)?.entryId;
            moveInFlightRef.current = true;
            setMoving(true);
            try {
                const saved = await apply(next, { type: 'lineup', teamId: team.teamId, entryId, slot, targetEntryId });
                setMoveNotice(saved === false ? 'Move was not saved. Review the current lineup and try again.' : target ? `${player.name} and ${target.name} swapped places.` : `${player.name} moved to ${slotName(slot)}.`);
                if (saved !== false) {
                    setMoveChoice(null);
                    if (modalReport) setSelectedId(null);
                    setUndoMove({ leagueId: league.leagueId, week: league.currentWeek, stage: league.weekStage,
                        entryId, slot: player.slot, partnerId, originalSlots, expectedSlots: slotMap(nextRoster) });
                }
            } catch { setMoveNotice('Move could not be saved. Please try again.'); }
            finally { moveInFlightRef.current = false; setMoving(false); }
        };
        const dropProps = (slot, targetEntryId) => ({
            onDragOver: (event) => { if (editable && draggedId) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } },
            onDrop: (event) => { event.preventDefault(); const id = draggedId; setDraggedId(null); if (id) moveEntry(id, slot, targetEntryId); },
        });
        const entryRow = (entry, slotLabel) => {
            const { read: scouting, average } = playerInfo.get(entry);
            const onField = lineupView === 'field' && Season.isStarterSlot(slotLabel);
            if (average.averageBasis && !onField) estimateNotes.add(average.averageBasis);
            const knownYear = concealed ? scouting.identifiedYear ?? identifiedYear(league, entry, cards, logIndex, eraFactors, throughWeek) : revealed ? entry.drawnSeason : null;
            const unresolved = concealed && knownYear == null;
            const fullEdition = knownYear ?? yearLabel(league, entry, cards, logIndex, eraFactors, throughWeek);
            const edition = unresolved ? window.App.TimeLeagueHiddenYears?.decadeFor(league, entry, cards) || 'Unknown decade' : fullEdition;
            const editionId = `vault-roster-edition-${league.leagueId}-${team.teamId}-${entry.entryId}`;
            const rating = scouting.status === 'awaiting-week' ? null : scouting.currentAvailable === false
                ? 'No game' : Number.isInteger(scouting.currentStars) ? `★ ${scouting.currentStars}/5` : null;
            const weekRating = rating && (scouting.currentAvailable === false
                ? `W${league.currentWeek} · No recorded game this week, 0 pts`
                : `W${league.currentWeek} game rating · ${scouting.currentStars} of 5 stars this week`);
            const ppgLabel = (average.estimated ? 'Archive est. / game' : 'Avg pts / game') + ' · ' + average.average;
            const editionDescription = `${fullEdition}${unresolved && Number.isInteger(scouting.candidateCount) ? ` · ${scouting.candidateCount} possible years` : ''}${weekRating ? ` · ${weekRating}` : ''}`;
            const drag = {
                draggable: editable, onDragStart: event => {
                    setDraggedId(entry.entryId);
                    event.dataTransfer.setData('text/plain', entry.entryId);
                    event.dataTransfer.effectAllowed = 'move';
                },
                onDragEnd: () => setDraggedId(null), ...dropProps(entry.slot, entry.entryId),
            };
            const dragClass = draggedId === entry.entryId ? ' is-dragging' : '';
            const moveProps = { type: 'button', 'aria-label': 'Move ' + entry.name, 'aria-describedby': league.seasonsRevealed ? editionId : undefined, disabled: !editable || moving,
                onClick: event => openMove({ entryId: entry.entryId }, event) };
            const historyProps = { type: 'button', onClick: event => openDossier(entry.entryId, event),
                'aria-label': "Explore " + entry.name + "'s history", 'aria-describedby': league.seasonsRevealed ? editionId : undefined,
                'aria-pressed': selectedId === entry.entryId };
            if (!listView) {
                const slot = slotLabel === 'SUPER_FLEX' ? 'SFLX' : slotLabel === 'DEF' ? 'D/ST' : slotLabel;
                return h('div', { key: entry.entryId, className: 'tl-lineup-tile' + dragClass,
                    'data-slot': slotLabel, 'data-out': scouting.currentAvailable === false, ...drag },
                    h('button', { ...moveProps, className: 'tl-tile-slot', title: slotName(slotLabel) + (editable ? ' · Move ' + entry.name : ' · Locked') },
                        h('span', null, slot),
                        editable && !onField && h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': true, stroke: 'currentColor',
                            fill: 'none', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }, h('path', { d: 'M4 8h16l-4-4M20 16H4l4 4' }))),
                    h('button', { ...historyProps, className: 'tl-tile-player' },
                        h('strong', null, entry.name),
                        h('span', { id: editionId, 'aria-label': [slotName(slotLabel), entry.position, editionDescription].filter(Boolean).join(' · ') },
                            slotLabel !== entry.position && h('b', null, entry.position),
                            !onField && (league.seasonsRevealed ? edition : 'Sealed'),
                            rating && h('em', { title: weekRating, 'aria-label': weekRating }, rating))),
                    !onField && h('span', { className: 'tl-tile-average', title: average.averageTitle, 'aria-label': ppgLabel }, average.average, average.basis === 'Reference scoring' ? ' ref. est. PPG' : average.basis ? ' mixed est. PPG' : average.estimated ? ' est. PPG' : ' PPG'));
            }
            return h('div', { key: entry.entryId, className: 'tl-lineup-row tl-decision-row' + dragClass, 'data-slot': slotLabel, 'data-out': scouting.currentAvailable === false, ...drag },
                h('span', { className: 'tl-lineup-slot', title: slotName(slotLabel) }, slotLabel === 'SUPER_FLEX' ? 'SFLX' : slotLabel),
                h('button', { ...historyProps, className: 'tl-lineup-player tl-roster-player-link' },
                    h('span', { className: 'name' }, entry.name),
                    h('span', { className: `tl-pos-badge tl-pos-${entry.position}${slotLabel === entry.position ? ' is-slot-position' : ''}`, style: { marginLeft: 6 } }, entry.position),
                    league.seasonsRevealed
                        ? h('span', { className: `meta tl-roster-edition${knownYear != null ? ' is-known' : ''}`, id: editionId, title: editionDescription, 'aria-label': editionDescription }, edition,
                            knownYear == null && Number.isInteger(scouting.candidateCount) && h('span', { className: 'tl-roster-clue-count' }, ` · ${scouting.candidateCount} possible years`),
                            rating && h('span', { className: 'tl-roster-week-rating', title: weekRating, 'aria-label': weekRating }, ` · ${rating}`))
                        : h('span', { className: 'tl-pill warn', style: { marginLeft: 6 } }, 'SEALED')),
                h('span', { className: 'tl-lineup-pts tl-lineup-remaining tabular', title: remainingTitle(scouting) },
                    Number.isFinite(scouting.playableRemaining) ? fmt1(scouting.playableRemaining) : '—', h('small', null, remainingLabel(scouting))),
                h('span', { className: 'tl-lineup-pts tl-lineup-ppg tabular', title: average.averageTitle, 'aria-label': ppgLabel },
                    average.average, average.estimated && h('small', { className: 'tl-ppg-estimate' }, average.basis === 'Reference scoring' ? 'Ref. est.' : average.basis ? 'Mixed est.' : 'Est.')),
                h('span', { className: 'tl-lineup-pts tl-lineup-ytd tabular', title: 'Player points through completed Vault weeks, including bench games' }, ytd.get(entry.entryId) == null ? '—' : fmt1(ytd.get(entry.entryId)), h('small', null, 'YTD PTS')),
                h('button', { ...moveProps, className: 'tl-btn tl-roster-move' }, 'Move'));
        };
        const openRow = (slotLabel, key) => h('div', { key, className: listView ? 'tl-lineup-row open-slot' : 'tl-lineup-tile is-empty', 'data-slot': slotLabel, ...dropProps(slotLabel) },
            h('span', { className: 'tl-lineup-slot', title: slotName(slotLabel) }, slotLabel === 'SUPER_FLEX' ? 'SFLX' : slotLabel),
            h('button', { type: 'button', className: 'tl-roster-open-slot', disabled: !editable || moving, 'aria-label': `Fill open ${slotName(slotLabel)} slot`, onClick: event => openMove({ slot: slotLabel }, event) },
                h('span', null, '+ Add player'), h('small', null, Roster.SLOT_ELIGIBILITY[slotLabel].join(' · '))));

        const starterRows = [];
        for (const slot of STARTER_SLOTS) {
            const count = league.settings.rosterSlots[slot] ?? 0;
            if (count <= 0) continue;
            const occupants = team.roster.filter((e) => e.slot === slot);
            occupants.forEach((entry) => starterRows.push({ slot, node: entryRow(entry, slot) }));
            for (let i = occupants.length; i < count; i += 1) starterRows.push({ slot, node: openRow(slot, `${slot}-open-${i}`) });
        }
        const bench = team.roster.filter((e) => e.slot === 'BN').sort((l, r) => (revealed ? cardSeasonPoints(cards, r) - cardSeasonPoints(cards, l) || l.entryId.localeCompare(r.entryId) : l.entryId.localeCompare(r.entryId)));
        const reserves = RESERVE_SLOTS.filter((slot) => (league.settings.rosterSlots[slot] ?? 0) > 0);

        const optimal = league.phase !== 'draft' && problems.length === 0;
        const headline = league.phase === 'draft' ? 'DRAFT IN PROGRESS' : participation.kind === 'observer' ? 'ROSTER DETAILS · NOT REQUIRED THIS ROUND' : optimal ? 'LINEUP IS VALID' : `${problems.length} ISSUE${problems.length === 1 ? '' : 'S'} TO FIX`;
        const lineupHead = () => listView && h('div', { className: 'tl-lineup-head' },
            h('span', null, 'Slot'), h('span', null, 'Player'), h('span', { style: { textAlign: 'right' } }, 'PPG'), h('span', { style: { textAlign: 'right' } }, 'Left'), h('span', { style: { textAlign: 'right' } }, 'YTD'), h('span', null));

        const report = selected && h(PlayerScoutingCard, { key: selected.entryId, league, entry: selected, cards, archiveCards, logIndex, eraFactors, throughWeek,
            onClose: () => setSelectedId(null), onMove: editable ? event => openMove({ entryId: selected.entryId }, event) : null });
        const dossier = selected && (modalReport
            ? h('dialog', { className: 'tl-roster-dossier tl-scouting-card tl-wire-scout tl-action-dialog', ref: dossierRef,
                'aria-label': 'Historical player dossier', onCancel: event => { event.preventDefault(); setSelectedId(null); } },
                h('div', { className: 'tl-wire-report' }, report))
            : h('aside', { className: 'tl-roster-dossier tl-scouting-card', ref: dossierRef, tabIndex: -1, 'aria-label': 'Historical player dossier' }, report));
        const movingEntry = team.roster.find(entry => entry.entryId === moveChoice?.entryId);
        const inactive = entry => decisionRead(entry).currentAvailable === false ? 2 : decisionRead(entry).currentAvailable === true ? 0 : 1;
        const sortCandidates = (a, b) => inactive(a) - inactive(b) || Number(b.slot === 'BN') - Number(a.slot === 'BN') || a.name.localeCompare(b.name);
        // Exact target IDs make swaps atomic even with a full bench or several occupants in one slot.
        const replacements = movingEntry ? team.roster.filter(candidate => candidate.entryId !== movingEntry.entryId &&
            Engine.setEntrySlot(league, team.teamId, movingEntry.entryId, candidate.slot, candidate.entryId) !== league).sort(sortCandidates) : [];
        const openCandidates = moveChoice?.slot ? team.roster.filter(candidate =>
            Roster.SLOT_ELIGIBILITY[moveChoice.slot]?.includes(candidate.position) &&
            Engine.setEntrySlot(league, team.teamId, candidate.entryId, moveChoice.slot) !== league).sort(sortCandidates) : [];
        const emptyTargets = movingEntry ? Roster.ROSTER_SLOT_IDS.filter(slot => slot !== movingEntry.slot &&
            (league.settings.rosterSlots[slot] ?? 0) > team.roster.filter(entry => entry.slot === slot).length &&
            Engine.setEntrySlot(league, team.teamId, movingEntry.entryId, slot) !== league) : [];
        const candidateButton = (candidate, isSwap) => {
            const destination = isSwap ? movingEntry.slot : moveChoice.slot;
            return h('button', { type: 'button', key: candidate.entryId, className: 'tl-roster-candidate', disabled: !editable || moving,
                'aria-label': isSwap ? `Swap ${movingEntry.name} with ${candidate.name}` : `Start ${candidate.name} at ${slotName(destination)}`,
                onClick: () => isSwap ? moveEntry(movingEntry.entryId, candidate.slot, candidate.entryId) : moveEntry(candidate.entryId, destination) },
                h('span', { className: `tl-pos-badge tl-pos-${candidate.position}` }, candidate.position),
                h('span', { className: 'tl-roster-candidate-player' }, h('strong', null, candidate.name),
                    h('small', null, `${editionSummary(league, candidate, cards, decisionRead(candidate))} · ${slotName(candidate.slot)} → ${slotName(destination)}`),
                    isSwap && h('small', null, `${movingEntry.name} → ${slotName(candidate.slot)}`)),
                h('span', { className: 'tl-roster-candidate-action' }, isSwap ? 'Swap ↔' : 'Start →'),
                h(PlayerSignals, { league, cards, entry: candidate, logIndex, eraFactors, throughWeek, className: 'tl-candidate-signals', read: decisionRead(candidate) }));
        };
        const moveSheet = moveChoice && (movingEntry || moveChoice.slot) && h('div', { className: 'tl-roster-move-backdrop', onClick: event => { if (event.target === event.currentTarget) closeMove(); } },
            h('section', { className: 'tl-roster-move-sheet', role: 'dialog', 'aria-modal': true, 'aria-label': movingEntry ? `Move ${movingEntry.name}` : `Fill ${slotName(moveChoice.slot)}`, ref: moveRef, tabIndex: -1, onKeyDown: onMoveKeys },
                h('header', { className: 'tl-move-player' }, h('div', null, movingEntry && h('small', { className: 'tl-label' }, `${slotName(movingEntry.slot)} · ${editionSummary(league, movingEntry, cards, decisionRead(movingEntry))}`), h('h2', null, movingEntry ? `Move ${movingEntry.name}` : `Fill ${slotName(moveChoice.slot)}`)),
                    h('button', { type: 'button', className: 'tl-btn', onClick: closeMove, disabled: moving, 'aria-label': 'Close lineup choices' }, 'Close')),
                !editable ? h('p', { className: 'tl-hint' }, 'Lineups are locked until the next roster gate.') :
                    h(React.Fragment, null,
                        movingEntry && h('div', { className: 'tl-roster-current-player' },
                            h(PlayerSignals, { league, cards, entry: movingEntry, logIndex, eraFactors, throughWeek, read: decisionRead(movingEntry) })),
                        h('div', { className: 'tl-roster-candidates' }, (movingEntry ? replacements : openCandidates).map(candidate => candidateButton(candidate, Boolean(movingEntry)))),
                        (movingEntry ? !replacements.length : !openCandidates.length) && h('p', { className: 'tl-empty' }, movingEntry ? 'No compatible players to swap with.' : 'No eligible players on your roster for this slot.'),
                        emptyTargets.length > 0 && h('div', { className: 'tl-roster-empty-targets' }, h('h3', null, 'Move into an open slot'), emptyTargets.map(slot => h('button', {
                            type: 'button', key: slot, className: 'tl-btn', disabled: moving, onClick: () => moveEntry(movingEntry.entryId, slot),
                        }, `${slotName(slot)}${Season.isStarterSlot(movingEntry.slot) && slot === 'BN' ? ` · leaves ${slotName(movingEntry.slot)} open` : ''}`))),
                        recoveryNeed && league.weekStage !== 'claims' ? h('p', { className: 'tl-hint' }, 'Acquisitions are closed. Close these choices and review the roster recovery notice to reopen planning before finding a replacement.')
                            : onBrowseWaivers && league.settings.waiversEnabled && (moveChoice.slot || (movingEntry && Season.isStarterSlot(movingEntry.slot))) && h('button', { type: 'button', className: 'tl-btn tl-roster-find-player', disabled: moving, onClick: () => { setMoveChoice(null); onBrowseWaivers(moveChoice.slot || movingEntry.slot, movingEntry?.entryId || null); } }, `Find eligible ${slotName(moveChoice.slot || movingEntry.slot)} free agents →`)),
                moveNotice && h('p', { className: 'tl-hint', role: 'status' }, moveNotice)));
        return h('div', { className: 'tl-roster-layout'+(selected?' has-selection':''), 'data-lineup-view': lineupView },
            h('div', { className: 'tl-roster-main' },
                h(RosterPlanningRecovery, { league, team, onlineMeta, onReopenPlanning }),
                league.weekStage === 'lineup' && h(WaiverBatchReceipt, { league, team, onNavigate, compact: true }),
                h('div', { className: 'tl-roster-toolbar' },
                    h('div', { role: 'group', 'aria-label': 'Lineup view', className: 'tl-lineup-views' },
                        LINEUP_VIEWS.map(([id, label, path]) => h('button', { key: id, type: 'button', 'aria-pressed': lineupView === id,
                            onClick: () => changeView(id) },
                            h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', 'aria-hidden': true, fill: 'none', stroke: 'currentColor',
                                strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }, h('path', { d: path })), label))),
                    h('div', { className: 'tl-roster-toolbar-actions' },
                        PlayerComparison && h('button', { type: 'button', className: 'tl-btn', 'aria-expanded': comparisonOpen, onClick: () => setComparisonOpen(value => !value) }, comparisonOpen ? 'Hide comparison' : 'Compare players'),
                        onStats && h('button', { type: 'button', className: 'tl-btn', onClick: onStats }, 'Player stats'),
                        emptyCount > 0 && h('button', { type: 'button', className: 'tl-btn', 'aria-label': 'Fill empty slots', 'aria-describedby': fillHelpId,
                            disabled: !editable || moving || !fillPlan, onClick: fillEmptySlots }, moving && fillInFlightRef.current ? 'Filling slots…' : 'Fill empty slots'))),
                emptyCount > 0 && h('p', { className: 'tl-roster-fill-help', id: fillHelpId }, fillHelp),
                noGameStarters.length > 0 && h('section', { className: 'tl-roster-game-warning', 'aria-label': 'Current no-game starters' },
                    h('h3', null, `W${league.currentWeek} · ${noGameStarters.length} starter${noGameStarters.length === 1 ? '' : 's'} with no game · 0 pts`),
                    h('ul', null, noGameStarters.map(entry => h('li', { key: entry.entryId },
                        editable ? h('button', { type: 'button', className: 'tl-btn', disabled: moving, 'aria-label': `Compare replacements for ${entry.name}`,
                            title: 'Compare replacements', onClick: event => openMove({ entryId: entry.entryId }, event) }, entry.name, h('span', { 'aria-hidden': true }, '⇄'))
                            : h('span', null, `${entry.name} · ${slotName(entry.slot)}`))))),
                comparisonOpen && PlayerComparison && h('div', { className: 'tl-roster-comparison' }, h(PlayerComparison, {
                    emptyMessage: null, compactTools: true,
                    rows: comparisonRows, scoutingForRow: comparisonScouting,
                    workspaceKey: `vault-lineup:${league.leagueId}:${team.teamId}`, title: 'Compare lineup options',
                    onSelect: (row, event) => openDossier(row.id, event),
                }), h(RatingKey)),
                !moveChoice && (moveNotice || canUndo) && h('div', { className: 'tl-roster-move-feedback' },
                    moveNotice && h('p', { className: 'tl-roster-notice', role: 'status', 'aria-live': 'polite', 'aria-atomic': true }, moveNotice),
                    canUndo && h('button', { type: 'button', className: 'tl-btn', disabled: moving, 'aria-label': 'Undo lineup move', onClick: applyUndo }, 'Undo')),
                !optimal && problems.length > 0 && h('details', { className: 'tl-roster-help tl-roster-problems' }, h('summary', null, headline), problems.map((problem, i) => h('p', { key: i }, problem))),
                h('div', { className: 'tl-lineup-table tl-starting-lineup', role: 'region', 'aria-label': 'Starting lineup' },
                    h('div', { className: 'tl-lineup-table-title' },
                        h('span', null, 'Starters · ' + (starterRows.length - emptyCount) + '/' + starterRows.length),
                        !listView && editable && h('span', { className: 'tl-tile-hint' }, 'Tap a position to move a player or a name to scout.'),
                        h('span', { className: 'tl-roster-lineup-status ' + (optimal || participation.kind === 'observer' ? 'good' : 'warn') },
                            participation.kind === 'observer' ? 'No lineup required this round' : editable ? optimal ? 'Lineup legal' : problems.length + ' lineup issue' + (problems.length === 1 ? '' : 's') : league.phase === 'complete' ? 'Season complete' : 'Lineup locked')),
                    lineupHead(),
                    lineupView === 'field' ? lineupFormation(starterRows) : h('div', { className: 'tl-lineup-entries' }, starterRows.map(item => item.node))),
                league.settings.rosterSlots.BN > 0 && h('details', { className: 'tl-lineup-table tl-reserve-lineup', open: !phone || !listView },
                    h('summary', { className: 'tl-lineup-table-title', ...dropProps('BN') }, `Bench · ${bench.length}/${league.settings.rosterSlots.BN}`),
                    phone && bench.length > 0 && lineupHead(),
                    bench.length
                        ? h('div', { className: 'tl-lineup-entries' }, bench.map((entry) => entryRow(entry, 'BN')))
                        : h('p', { className: 'tl-empty', style: { padding: '10px 14px' } }, 'Bench is empty.')),
                reserves.map((slot) => {
                    const occupants = team.roster.filter((e) => e.slot === slot);
                    const label = slot === 'IR' ? 'Injured Reserve' : 'Taxi Squad';
                    return h('details', { key: slot, className: 'tl-lineup-table tl-reserve-lineup', open: !phone || !listView },
                        h('summary', { className: 'tl-lineup-table-title' }, phone ? `${label} · ${occupants.length}` : label),
                        phone && occupants.length > 0 && lineupHead(),
                        occupants.length ? h('div', { className: 'tl-lineup-entries' }, occupants.map((entry) => entryRow(entry, slot))) : h('p', { className: 'tl-empty', style: { padding: '10px 14px' } }, `No entries stashed at ${slot}.`));
                }),
                [...estimateNotes].map(note => h('p', { key: note, className: 'tl-hint' }, note))),
            dossier,
            moveSheet);
    }

    function WaiversSection({ league, cards, archiveCards, team, standings, apply, waiverSlot, waiverContext, onClearWaiverContext, logIndex, eraFactors, throughWeek, onNavigate }) {
        const concealed = league.settings.hiddenYears && !league.yearsRevealed;
        const phone = window.WR?.useViewport ? window.WR.useViewport().isPhone : false;
        const rowCap = phone ? 20 : WIRE_ROW_CAP;
        const [clearedContext, setClearedContext] = useState('');
        const contextKey = waiverContext ? JSON.stringify([waiverContext.leagueId, waiverContext.teamId, waiverContext.week, waiverContext.slot, waiverContext.replacementEntryId, waiverContext.requestId]) : '';
        const context = waiverContext && clearedContext !== contextKey ? waiverContext : null;
        const contextProblem = !context ? null : context.leagueId !== league.leagueId ? 'This replacement context belongs to another Vault. Choose your current roster need.'
            : context.teamId !== team.teamId ? 'This replacement context belongs to another team. Choose your current roster need.'
                : context.week !== league.currentWeek ? 'This replacement context has expired. Choose your current roster need.'
                    : !Roster.SLOT_ELIGIBILITY[context.slot] || !(league.settings.rosterSlots[context.slot] > 0) ? 'That lineup slot is not configured in this Vault. Choose your current roster need.' : null;
        const validContext = context && !contextProblem ? context : null;
        const contextDrop = validContext?.replacementEntryId ? team.roster.find(entry => entry.entryId === validContext.replacementEntryId) : null;
        const requestedSlot = waiverContext ? validContext?.slot : waiverSlot;
        const [query, setQuery] = useState('');
        const [thisWeekOnly, setThisWeekOnly] = useState(false);
        const [scoutChoice, setScoutChoice] = useState(null);
        const scoutDialog = React.useRef(null);
        const scoutTrigger = React.useRef(null);
        const [pos, setPos] = useState(requestedSlot && Roster.SLOT_ELIGIBILITY[requestedSlot] ? requestedSlot : 'ALL');
        const [visibleCount, setVisibleCount] = useState(rowCap);
        const [targetIdentity, setTargetIdentity] = useState('');
        const [dropEntryId, setDropEntryId] = useState('');
        const [bidAmount, setBidAmount] = useState(0);
        const [filing, setFiling] = useState(false);
        const [claimMessage, setClaimMessage] = useState('');
        const [claimOpen, setClaimOpen] = useState(false);
        const [cancelling, setCancelling] = useState('');
        const claimBusy = React.useRef(false);
        const lastFiled = React.useRef('');
        const pendingRef = React.useRef(null);
        const returnToPending = React.useRef(false);
        const claimDialog = React.useRef(null);
        const claimTrigger = React.useRef(null);
        const searchInput = React.useRef(null);
        const selectionScope = React.useRef('');
        const automaticDrop = React.useRef(null);
        const latestClaimForm = React.useRef(null);
        const currentClaimScope = `${league.leagueId}:${team.teamId}:${league.currentWeek}`;
        const claimForm = { league, team, targetIdentity, dropEntryId, bidAmount };
        // A render discarded after tapping the same choice twice must not invalidate the visible button.
        useCommit(() => {
            latestClaimForm.current = claimForm;
            if (automaticDrop.current && automaticDrop.current.scope !== currentClaimScope) automaticDrop.current.invalid = true;
            return () => { latestClaimForm.current = null; };
        });
        React.useEffect(() => {
            const dialog = claimDialog.current;
            if (claimOpen && dialog && !dialog.open) dialog.showModal?.();
            if (!claimOpen && dialog?.open) dialog.close?.();
            if (!claimOpen || !document.body) return;
            const overflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
            return () => { document.body.style.overflow = overflow; };
        }, [claimOpen]);
        const focusClosedClaim = () => {
            const target = returnToPending.current ? pendingRef.current : claimTrigger.current;
            if (returnToPending.current) target?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
            target?.focus?.({ preventScroll: true });
        };
        const closeClaim = () => {
            if (claimBusy.current) return;
            setClaimOpen(false); claimDialog.current?.close?.(); focusClosedClaim();
        };

        const pool = useMemo(() => Engine.freeAgents(league, cards), [league, cards]);
        const previews = useMemo(() => new Map(pool.map(card => [card.identity, Engine.waiverPreview(league, card, logIndex, eraFactors, league.currentWeek, throughWeek)])), [pool, league, logIndex, eraFactors, throughWeek]);
        const scout = !claimOpen && scoutChoice?.scope === currentClaimScope && pool.find(card => card.identity === scoutChoice.identity);
        const closeScout = () => {
            scoutDialog.current?.close?.();
            setScoutChoice(null);
            scoutTrigger.current?.focus?.({ preventScroll: true });
        };
        React.useEffect(() => {
            const dialog = scoutDialog.current;
            if (!scout || !dialog) return;
            if (!dialog.open) dialog.showModal?.();
            const previous = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
            return () => { document.body.style.overflow = previous; };
        }, [scout]);
        const estimatedPreviews = league.settings.gameDeckVersion === 1;
        React.useEffect(() => {
            if (requestedSlot && Roster.SLOT_ELIGIBILITY[requestedSlot]) { setPos(requestedSlot); setVisibleCount(rowCap); }
        }, [requestedSlot, contextKey]);
        const faab = league.settings.waiverMode === 'faab';
        const arrival = (position, drop) => Engine.waiverDropProblem(league, team, position, drop)
            ? null : Engine.waiverLandingSlot(league, team, position, drop);
        const suggestsContext = card => contextDrop && card
            && Roster.waiverReplacementAllowed(card.position, contextDrop, arrival(card.position, ''))
            && arrival(card.position, contextDrop.entryId);
        const chooseTarget = (identity, event) => {
            if (claimBusy.current) return;
            returnToPending.current = false;
            if (event?.currentTarget) claimTrigger.current = event.currentTarget;
            const pending = league.pendingClaims.find(claim => claim.teamId === team.teamId && claim.addIdentity === identity);
            const scope = currentClaimScope;
            const newTarget = identity !== targetIdentity || selectionScope.current !== scope;
            const card = pool.find(candidate => candidate.identity === identity);
            const suggestedDrop = suggestsContext(card) ? contextDrop.entryId : '';
            if (pending || newTarget) {
                setDropEntryId(pending?.dropEntryId || (pending ? '' : suggestedDrop)); setBidAmount(pending?.bidAmount || 0);
                automaticDrop.current = !pending && suggestedDrop ? { identity, entryId: suggestedDrop, scope } : null;
            }
            selectionScope.current = scope;
            setTargetIdentity(identity);
            setClaimMessage('');
            setClaimOpen(Boolean(identity));
        };
        const chooseDrop = entryId => { automaticDrop.current = null; setDropEntryId(entryId); };
        const clearContext = () => {
            const preset = automaticDrop.current;
            const pending = league.pendingClaims.some(claim => claim.teamId === team.teamId && claim.addIdentity === targetIdentity);
            if (!pending && preset?.identity === targetIdentity && preset.entryId === dropEntryId) setDropEntryId('');
            automaticDrop.current = null;
            setClearedContext(contextKey); onClearWaiverContext?.();
            searchInput.current?.focus?.({ preventScroll: true });
        };

        if (!league.settings.waiversEnabled) {
            return h('p', { className: 'tl-empty' }, 'Waivers are off for this league.');
        }
        const wireOpen = league.phase === 'season' && league.weekStage === 'claims';
        const positions = [...POSITION_ORDER.filter((p) => pool.some((c) => c.position === p)), ...['FLEX', 'SUPER_FLEX'].filter(slot => league.settings.rosterSlots[slot] > 0)];
        const showAvailability = wireOpen && pool.some(card => typeof previews.get(card.identity)?.currentAvailable === 'boolean');
        const filtered = pool.filter((c) => (!showAvailability || !thisWeekOnly || previews.get(c.identity)?.currentAvailable === true)
            && (pos === 'ALL' || Roster.SLOT_ELIGIBILITY[pos]?.includes(c.position)) && (!query.trim() || c.name.toLowerCase().includes(query.trim().toLowerCase())))
            .sort((a, b) => (previews.get(b.identity)?.remainingPoints ?? -Infinity) - (previews.get(a.identity)?.remainingPoints ?? -Infinity) || a.name.localeCompare(b.name));
        const shown = filtered.slice(0, visibleCount);
        const target = targetIdentity ? cards.get(targetIdentity) : undefined;
        const targetPreview = previews.get(targetIdentity);
        const waiverEntry = card => ({ identity: card.identity, name: card.name, position: card.position, drawnSeason: previews.get(card.identity)?.drawnSeason,
            ...(concealed ? { editionId: previews.get(card.identity)?.editionId || `mystery:${card.identity}`, hiddenDecade: previews.get(card.identity)?.hiddenDecade } : {}) });
        const previewPoints = value => value == null ? '—' : fmt1(value);
        const pendingTarget = league.pendingClaims.find(claim => claim.teamId === team.teamId && claim.addIdentity === targetIdentity);
        const alreadyClaimed = Boolean(pendingTarget);
        const staleAutomaticDrop = !alreadyClaimed && automaticDrop.current?.identity === targetIdentity
            && automaticDrop.current.entryId === dropEntryId && (automaticDrop.current.scope !== currentClaimScope || automaticDrop.current.invalid || !suggestsContext(target));
        const currentDropEntryId = staleAutomaticDrop ? '' : dropEntryId;
        const contextMessage = contextProblem || (validContext?.replacementEntryId && !contextDrop ? 'This player is no longer on this roster. Choose another drop.' : '');
        const claimContextMessage = !validContext || !target ? contextMessage : alreadyClaimed ? 'Filed claim · replacement context does not edit it.'
            : validContext.replacementEntryId && !contextDrop ? contextMessage
                : contextDrop && !currentDropEntryId && !Roster.waiverReplacementAllowed(target.position, contextDrop, arrival(target.position, '')) ? ''
                : contextDrop && !arrival(target.position, contextDrop.entryId) ? `${contextDrop.name} cannot be the drop for this player. ${Engine.waiverDropProblem(league, team, target.position, contextDrop.entryId) || 'No matching slot.'}`
                    : contextDrop && currentDropEntryId !== contextDrop.entryId ? `Your current drop choice is kept. Original replacement · ${contextDrop.name}.` : '';
        const mustDrop = Boolean(target) && !arrival(target.position, '');
        const dropEntry = team.roster.find(e => e.entryId === currentDropEntryId);
        const landingSlot = target ? arrival(target.position, currentDropEntryId) : null;
        const dropBlocks = Boolean(target) && !landingSlot;
        const dropOptions = target && claimOpen ? team.roster.map(entry => {
            const slot = arrival(target.position, entry.entryId);
            const read = scoutingRead(league, entry, cards, logIndex, eraFactors, throughWeek);
            return { entry, slot, read };
        }).sort((l, r) => Number(!!r.slot) - Number(!!l.slot) || Number(r.entry.slot === 'BN') - Number(l.entry.slot === 'BN')
            || (l.read.playableRemaining ?? Infinity) - (r.read.playableRemaining ?? Infinity) || l.entry.name.localeCompare(r.entry.name)) : [];
        const targetRead = target && scoutingRead(league, waiverEntry(target), cards, logIndex, eraFactors, throughWeek);
        const matchup = Engine.weekParticipation(league, team.teamId);
        const opponent = matchup.pair && league.teams.find(item => item.teamId !== team.teamId && matchup.pair.includes(item.teamId));
        const matchupLabel = opponent ? `Vault W${league.currentWeek} vs ${opponent.name}` : matchup.kind === 'bye' ? `Vault W${league.currentWeek} · Bye` : null;

        const mine = league.pendingClaims.filter((c) => c.teamId === team.teamId).slice().sort((a, b) =>
            (faab ? (b.bidAmount ?? 0) - (a.bidAmount ?? 0) : 0) || Number(a.claimId.replace(/^w/, '')) - Number(b.claimId.replace(/^w/, '')));
        const sharedDrops = new Set(mine.filter((claim, index) => claim.dropEntryId
            && mine.slice(0, index).some(other => other.dropEntryId === claim.dropEntryId)).map(claim => claim.dropEntryId));
        const priority = standings.map((s) => s.teamId).reverse();
        const myPriority = priority.indexOf(team.teamId) + 1;
        const budgetRemaining = team.faabRemaining ?? 0;
        const budgetReserved = mine.reduce((sum, c) => sum + (c.bidAmount ?? 0), 0);
        const budgetAvailable = Math.max(0, budgetRemaining - budgetReserved);
        const claimInput = { teamId: team.teamId, addIdentity: targetIdentity, addPosition: target?.position, dropEntryId: currentDropEntryId, bidAmount };
        const invalidBid = faab && !alreadyClaimed && (!Number.isInteger(bidAmount) || bidAmount < 0);
        const overBudget = faab && !alreadyClaimed && !invalidBid && bidAmount > budgetAvailable;
        const claimProblem = target ? staleAutomaticDrop ? 'The suggested drop was for another Vault, manager, or week. Review a current drop before filing.'
            : !pool.some(card => card.identity === targetIdentity) ? 'This player is no longer a free agent.'
            : invalidBid ? 'Enter a whole-dollar bid of $0 or more.'
            : Engine.waiverClaimProblem(league, claimInput) || (dropBlocks && (!mustDrop || currentDropEntryId) ? 'Choose a drop that opens an eligible slot for this player.' : null) : null;
        const chooseFirstDrop = mustDrop && !currentDropEntryId && !claimProblem;
        const filedKey = `${league.currentWeek}:${targetIdentity}`;
        const canFile = !filing && !cancelling && wireOpen && Boolean(target) && !dropBlocks && !claimProblem && lastFiled.current !== filedKey;
        const reviewPending = () => {
            if (claimBusy.current) return;
            returnToPending.current = true;
            if (lastFiled.current) setClaimMessage('');
            closeClaim();
        };
        const cancelClaim = async claim => {
            if (claimBusy.current) return;
            const next = Engine.cancelWaiverClaim(league, claim.claimId);
            if (next === league) { setClaimMessage('This claim is no longer pending. Review the updated list.'); return; }
            claimBusy.current = true; setCancelling(claim.claimId); setClaimMessage('');
            try {
                const saved = await apply(next, { type: 'cancel-claim', claimId: claim.claimId });
                if (saved) { lastFiled.current = ''; setClaimMessage(`Cancelled the claim for ${claim.addName}. No player moved${faab ? '; its reserved bid is available again' : ''}.`); }
                else setClaimMessage('Cancellation was not saved. Your claim remains on file; try again after resolving the save.');
            } catch (_error) { setClaimMessage('Cancellation could not be saved. Your claim remains on file; please try again.'); }
            finally { claimBusy.current = false; setCancelling(''); }
        };
        const fileClaim = async () => {
            if (latestClaimForm.current !== claimForm || claimBusy.current || !canFile || staleAutomaticDrop) return;
            const currentTarget = Engine.freeAgents(league, cards).find(card => card.identity === targetIdentity);
            const problem = !currentTarget ? 'This player is no longer a free agent.' : Engine.waiverClaimProblem(league, { ...claimInput, addPosition: currentTarget.position })
                || (!arrival(currentTarget.position, currentDropEntryId) ? 'Choose a drop that opens an eligible slot for this player.' : null);
            if (problem) { setClaimMessage(problem); return; }
            claimBusy.current = true; setFiling(true); setClaimMessage('');
            try {
                const next = Engine.submitWaiverClaim(league, {
                    teamId: team.teamId, addIdentity: currentTarget.identity, addName: currentTarget.name, addPosition: currentTarget.position,
                    dropEntryId: dropEntry ? dropEntry.entryId : '', ...(faab ? { bidAmount } : {}),
                }, nowIso());
                if (next === league) { setClaimMessage(Engine.waiverClaimProblem(league, claimInput) || 'This claim is no longer available. Review the player and roster before trying again.'); return; }
                const saved = await apply(next, { type: 'claim', teamId: team.teamId, identity: target.identity, dropEntryId: dropEntry?.entryId || '', bidAmount });
                if (saved) {
                    lastFiled.current = filedKey;
                    setClaimMessage(`Claim filed for ${target.name}${faab ? ` at $${bidAmount}` : ''}. ${dropEntry ? `${dropEntry.name} stays on your roster unless this claim wins.` : 'Your roster is unchanged until the batch runs.'}`);
                } else setClaimMessage('Claim was not saved. Review your selection and try again.');
            } catch (_error) { setClaimMessage('Claim could not be saved. Please try again.'); }
            finally { claimBusy.current = false; setFiling(false); }
        };

        return h('div', { className: 'tl-waiver-desk' },
            scout && h('dialog', { className: 'tl-action-dialog tl-wire-scout tl-scouting-card', ref: scoutDialog,
                'aria-label': `Player history · ${scout.name}`, onCancel: event => { event.preventDefault(); closeScout(); } },
                h('div', { className: 'tl-wire-report' },
                    h(PlayerScoutingCard, { key: scout.identity, league, entry: waiverEntry(scout), cards, archiveCards, logIndex, eraFactors, throughWeek, onClose: closeScout })),
                wireOpen && h('div', { className: 'tl-wire-offer' }, h('button', { type: 'button', className: 'tl-btn primary', disabled: filing || Boolean(cancelling),
                    onClick: () => { closeScout(); chooseTarget(scout.identity, { currentTarget: scoutTrigger.current }); } },
                    mine.some(claim => claim.addIdentity === scout.identity) ? 'Review pending claim' : `Claim ${scout.name}`))),
            !wireOpen && h('div', { className: 'tl-waiver-heading' }, league.phase === 'draft' ? 'Claims open after the draft' : league.phase === 'season' ? `W${league.currentWeek} · Claims closed` : 'Season complete'),
            context && h('aside', { className: 'tl-waiver-context', 'aria-label': 'Replacement context' },
                h('div', null, h('strong', null, contextDrop ? `Replacing ${contextDrop.name} · ${slotName(validContext.slot)}` : validContext ? `Finding ${slotName(validContext.slot)}-eligible free agents` : 'Replacement unavailable'), contextMessage && h('p', null, contextMessage)),
                h('button', { type: 'button', className: 'tl-btn', onClick: clearContext, 'aria-label': 'Clear replacement context' }, 'Clear')),
            h('div', { className: 'tl-waiver-summary', 'aria-label': 'Waiver desk status' },
                h('div', { className: 'tl-waiver-summary-item' }, h('span', { className: 'tl-label' }, 'Priority'), h('strong', null, myPriority ? `#${myPriority}` : '—')),
                h(mine.length ? 'button' : 'div', { className: 'tl-waiver-summary-item', ...(mine.length ? { type: 'button', onClick: reviewPending, 'aria-label': `Pending claims · ${mine.length}` } : {}) }, h('span', { className: 'tl-label' }, 'Pending'), h('strong', null, mine.length)),
                faab && h('div', { className: 'tl-waiver-summary-item' }, h('span', { className: 'tl-label', title: 'FAAB available after reserved bids' }, 'FAAB'), h('strong', { className: 'tabular' }, `$${budgetAvailable}`))),
            h('div', { className: 'tl-waiver-layout' },
            h('section', { className: 'tl-card tl-waiver-market' },
                h('div', { className: 'tl-waiver-tools' },
                    h('div', { className: 'tl-waiver-search' },
                        h('input', { ref: searchInput, type: 'text', inputMode: 'search', enterKeyHint: 'search', className: 'tl-input', placeholder: 'Search players', 'aria-label': 'Search free agents', value: query, onChange: e => { setQuery(e.target.value); setVisibleCount(rowCap); } }),
                        showAvailability && h('button', { type: 'button', className: `tl-btn${thisWeekOnly ? ' primary' : ''}`, 'aria-pressed': thisWeekOnly, 'aria-label': `Plays W${league.currentWeek} · Recorded game this week`,
                            onClick: () => { setThisWeekOnly(value => !value); setVisibleCount(rowCap); } }, `Plays W${league.currentWeek}`)),
                    h('nav', { className: 'tl-waiver-filters', 'aria-label': 'Free agent positions' },
                        ['ALL', ...positions].map(position => h('button', { key: position, className: `tl-btn${pos === position ? ' primary' : ''}`, 'aria-pressed': pos === position, onClick: () => { setPos(position); setVisibleCount(rowCap); } }, slotName(position)))),
                    h('p', { className: 'tl-waiver-list-count', role: 'status' }, `${filtered.length.toLocaleString('en-US')} ${filtered.length === 1 ? 'player' : 'players'} · ${estimatedPreviews ? 'Est. points left' : 'Points left'} ↓`)),
                (!logIndex || (league.settings.eraAdjusted && !eraFactors?.size)) && h('p', { className: 'tl-hint', role: 'status' }, 'Scoring data is unavailable. Point totals will appear when it loads.'),
                shown.length === 0 ? h('p', { className: 'tl-empty' }, 'No players match these filters.') :
                    h('div', { className: 'tl-waiver-table-scroll' }, h('table', { className: 'tl-waiver-table' },
                        h('thead', null, h('tr', null, [
                            ['#', 'tl-waiver-rank'], ['PLAYER', 'tl-waiver-player'], ['POS', 'tl-waiver-position'],
                            ['PTS', 'tl-waiver-points'], [estimatedPreviews ? 'EST. PTS LEFT' : 'PTS LEFT', 'tl-waiver-score'], ['', 'tl-waiver-action'],
                        ].map(([label, className]) => h('th', { key: className, scope: 'col', className, title: className === 'tl-waiver-points' ? 'Points scored through visible completed Vault weeks, using league scoring; includes bench games and games before acquisition' : undefined }, label)))),
                        h('tbody', null, shown.map((card, index) => {
                            const preview = previews.get(card.identity);
                            const selected = card.identity === targetIdentity;
                            const entry = waiverEntry(card);
                            const read = scoutingRead(league, entry, cards, logIndex, eraFactors, throughWeek);
                            return h('tr', { key: card.identity, className: `tl-decision-row${selected ? ' is-selected' : ''}` },
                                h('td', { className: 'tl-waiver-rank' }, index + 1),
                                h('td', { className: 'tl-waiver-player' },
                                    h('div', { className: 'tl-wire-read' },
                                        h('button', { type: 'button', className: 'tl-wire-name', 'aria-label': `Explore ${card.name}'s history`, onClick: event => {
                                            scoutTrigger.current = event.currentTarget;
                                            setScoutChoice({ scope: currentClaimScope, identity: card.identity });
                                        } }, h('strong', null, card.name), h('small', { className: 'tl-waiver-edition' }, `${card.position} · ${editionSummary(league, entry, cards, read)}${!concealed && preview?.drawnSeason ? ' season' : ''}`)),
                                        h(PlayerSignals, { league, cards, entry, logIndex, eraFactors, throughWeek, read, omitRemaining: true })),
                                    h('div', { className: 'tl-waiver-mobile-totals' },
                                        h('span', { className: 'tl-waiver-mobile-scored', title: 'Visible completed Vault points · league scoring' }, h('b', null, previewPoints(read.points)), h('small', null, 'PTS')),
                                        h('small', { className: 'tl-waiver-mobile-points' }, previewPoints(preview?.remainingPoints) + (preview?.estimated ? ' est. pts left' : ' pts left')))),
                                h('td', { className: 'tl-waiver-position' }, h('span', { className: `tl-pos-badge tl-pos-${card.position}` }, card.position)),
                                h('td', { className: 'tl-waiver-points tabular', title: 'Visible completed Vault points · league scoring' }, previewPoints(read.points)),
                                h('td', { className: 'tl-waiver-score tabular' }, previewPoints(preview?.remainingPoints), !concealed && h('small', null, `${previewPoints(preview?.totalPoints)} total`)),
                                h('td', { className: 'tl-waiver-action' }, h('button', { className: `tl-btn${selected ? ' primary' : ''}`, disabled: !wireOpen || filing || Boolean(cancelling), 'aria-label': `${mine.some(claim => claim.addIdentity === card.identity) ? 'Review pending claim for' : 'Claim'} ${card.name}`, 'aria-pressed': selected, onClick: event => chooseTarget(card.identity, event) }, mine.some(claim => claim.addIdentity === card.identity) ? 'Pending' : 'Claim')));
                        })))),
                h('div', { className: 'tl-waiver-market-foot' }, h('span', null, `${shown.length} of ${filtered.length} shown`),
                    filtered.length > shown.length && h('button', { className: 'tl-btn', onClick: () => setVisibleCount(count => count + rowCap) }, 'Show more')),
                h('details', { className: 'tl-waiver-scoring-help' }, h('summary', null, 'Scoring & claim rules'),
                    h('p', null, 'PPG counts completed games, including bench games and games before acquisition. Est. PPG uses the eligible archive until a game is recorded.'),
                    h('p', null, estimatedPreviews ? 'Estimates use the unused games, this week’s availability and the Vault weeks left. Some games stay undrawn.'
                        : `Points left cover weeks ${league.currentWeek}–${Engine.seasonEndWeek(league)} under league scoring.`),
                    h('p', null, concealed ? 'A winning claim locks one year from the displayed decade. If only one year remains, it is identified.' : 'The displayed year locks on award. Unclaimed players refresh each week.'),
                    h('p', null, faab ? 'Highest blind bid wins. Ties go to the lower-ranked team. Your equal bids run in filing order.' : 'Lower-ranked teams pick first.'))),
            h('aside', { className: 'tl-waiver-command' },
                h('dialog', { ref: claimDialog, className: 'tl-action-dialog tl-waiver-claim', 'aria-label': 'Waiver claim', onCancel: event => { event.preventDefault(); closeClaim(); }, onClose: () => { setClaimOpen(false); focusClosedClaim(); } },
                    h('header', { className: 'tl-action-dialog-head' },
                        h('div', { id: 'vault-claim-add' },
                            h('h2', null, target ? `Add ${target.name}${landingSlot ? ' → ' + slotName(landingSlot) : ''}` : 'Waiver claim'),
                            target && h('small', null, [target.position, editionSummary(league, waiverEntry(target), cards, targetRead), matchupLabel].filter(Boolean).join(' · '))),
                        h('button', { type: 'button', className: 'tl-btn', disabled: filing, onClick: closeClaim }, 'Close')),
                    target && h(React.Fragment, null,
                        h('div', { className: 'tl-claim-body', key: target.identity },
                            h('div', { className: 'tl-waiver-preview' },
                                h(PlayerSignals, { league, cards, entry: waiverEntry(target), logIndex, eraFactors, throughWeek, read: targetRead, className: 'tl-waiver-target-signals' }),
                                h('details', { className: 'tl-waiver-research' }, h('summary', null, concealed ? 'Year clues & game log' : 'Season totals'),
                                    h('div', { className: 'tl-waiver-season-totals' },
                                        h('span', null, `Vault weeks left · ${Math.max(0, Engine.seasonEndWeek(league) - league.currentWeek + 1)}`),
                                        !concealed && h('span', null, `${estimatedPreviews ? 'Recorded season total' : 'Vault season total'} · ${previewPoints(targetPreview?.totalPoints)}`),
                                        unusedPool(targetRead)),
                                    concealed && h(HiddenYearResearch, { league, entry: waiverEntry(target), cards, logIndex, eraFactors, throughWeek }))),
                            h('div', { className: 'tl-waiver-choices' },
                                context && claimContextMessage && h('p', { className: 'tl-waiver-claim-context', role: 'status' }, claimContextMessage),
                                !wireOpen && h('p', { className: 'tl-acq-problem' }, 'Claims are closed.'),
                                alreadyClaimed && h('div', { className: 'tl-acq-problem' }, h('p', null, 'To change a filed claim, cancel and refile. The new claim gets a new filing position.'),
                                    h('button', { type: 'button', className: 'tl-btn', disabled: filing || Boolean(cancelling), onClick: () => cancelClaim(pendingTarget) }, cancelling === pendingTarget.claimId ? 'Cancelling…' : 'Cancel pending claim')),
                                h('fieldset', { className: 'tl-waiver-drop-list', disabled: filing || Boolean(cancelling) || alreadyClaimed },
                                    h('legend', { id: 'vault-claim-choices' }, alreadyClaimed ? 'Filed drop' : mustDrop ? 'Drop a player' : 'Optional drop'),
                                    !mustDrop && !alreadyClaimed && h('button', { type: 'button', className: 'tl-waiver-drop-option', 'aria-pressed': !currentDropEntryId, onClick: () => chooseDrop('') }, 'Keep everyone'),
                                    dropOptions.filter(({ entry }) => !alreadyClaimed || entry.entryId === currentDropEntryId).map(({ entry, read, slot }) =>
                                        h('button', { key: entry.entryId, type: 'button', className: 'tl-waiver-drop-option' + (entry.entryId === currentDropEntryId ? ' is-selected' : ''),
                                            'aria-label': 'Drop ' + entry.name, 'aria-pressed': entry.entryId === currentDropEntryId, disabled: !slot, onClick: () => chooseDrop(entry.entryId) },
                                            h('span', { className: 'tl-drop-player' }, h('strong', null, entry.name),
                                                h('small', null, [entry.position, editionSummary(league, entry, cards, read), entry.position !== entry.slot ? slotName(entry.slot) : null].filter(Boolean).join(' · '))),
                                            h(PlayerSignals, { league, cards, entry, logIndex, eraFactors, throughWeek, read }),
                                            !slot && h('small', { className: 'tl-waiver-drop-ineligible' }, Engine.waiverDropProblem(league, team, target.position, entry.entryId) ? 'Quarterback limit' : 'No matching slot')))))),
                        h('div', { className: 'tl-waiver-submit' },
                            claimMessage && h('p', { className: 'tl-acq-notice', role: 'status', 'aria-atomic': true }, claimMessage),
                            !alreadyClaimed && !chooseFirstDrop && claimProblem && h('p', { className: 'tl-acq-problem tl-claim-submit-problem', id: 'vault-claim-problem', role: 'status' }, claimProblem),
                            h('div', { className: 'tl-claim-effect', id: 'vault-claim-effect', role: 'status' },
                                dropEntry ? `Drop ${dropEntry.name}` : mustDrop ? null : 'Keep everyone',
                                faab && h('span', null, alreadyClaimed ? `$${budgetAvailable} available` : invalidBid || overBudget ? `$${budgetAvailable} max` : `$${budgetAvailable - bidAmount} left`)),
                            h('div', { className: 'tl-claim-actions' },
                                faab && h('label', { className: 'tl-waiver-bid' }, alreadyClaimed ? 'Held $' : 'Bid $',
                                    h('input', { className: 'tl-input', type: 'number', inputMode: 'numeric', 'aria-label': 'FAAB bid', min: 0, step: 1,
                                        max: alreadyClaimed ? undefined : budgetAvailable, value: bidAmount, disabled: filing || Boolean(cancelling) || alreadyClaimed,
                                        'aria-invalid': invalidBid || overBudget, 'aria-describedby': invalidBid || overBudget ? 'vault-claim-problem' : 'vault-claim-effect',
                                        onChange: e => setBidAmount(e.target.value === '' ? '' : Number(e.target.value)) })),
                                lastFiled.current === filedKey || alreadyClaimed
                                    ? h('button', { type: 'button', className: 'tl-btn primary', disabled: filing || Boolean(cancelling), onClick: reviewPending }, 'Review pending claims')
                                    : h('button', { type: 'button', className: 'tl-btn primary', disabled: !canFile, 'aria-describedby': chooseFirstDrop ? 'vault-claim-choices' : claimProblem ? 'vault-claim-problem' : 'vault-claim-add vault-claim-effect', onClick: fileClaim }, filing ? 'Filing…' : 'File claim'))))),
                (mine.length > 0 || claimMessage) && h('section', { className: 'tl-card tl-pending-claims', ref: pendingRef, tabIndex: -1, 'aria-label': 'Your pending claims' },
                    h('div', { className: 'tl-card-title' }, h('span', null, `Your claims · ${mine.length}`)),
                    !claimOpen && claimMessage && h('p', { className: 'tl-acq-notice', role: 'status', 'aria-atomic': true }, claimMessage),
                    mine.length ? h(React.Fragment, null,
                        h('p', { className: 'tl-acq-help' }, faab ? `$${budgetReserved} reserved · $${budgetAvailable} available` : 'Filing order'),
                        [...sharedDrops].map(id => h('p', { key: id, className: 'tl-acq-help' },
                            `${team.roster.find(e => e.entryId === id)?.name || 'This player'} can be dropped once. The first successful claim wins.`)),
                        h('ol', { className: 'tl-pending-claim-list' }, mine.map((claim, index) => {
                            const drop = team.roster.find((e) => e.entryId === claim.dropEntryId);
                            const destination = arrival(claim.addPosition, claim.dropEntryId);
                            return h('li', { key: claim.claimId, className: 'tl-pending-claim' },
                                h('div', null, h('small', null, `${index + 1} · W${claim.week}${faab ? ` · $${claim.bidAmount ?? 0} reserved` : ''}`), h('strong', null, `Add ${claim.addName} · ${claim.addPosition}`),
                                    h('span', null, claim.dropEntryId ? `Drop ${drop?.name || 'player no longer on roster'}` : 'Keep everyone'),
                                    destination && h('span', null, `Enters ${slotName(destination)}`)),
                                h('div', { className: 'tl-pending-claim-actions' },
                                    h('button', { type: 'button', className: 'tl-btn', disabled: filing || Boolean(cancelling), 'aria-label': `Review claim for ${claim.addName}`, onClick: event => chooseTarget(claim.addIdentity, event) }, 'Review'),
                                    h('button', { type: 'button', className: 'tl-btn', disabled: filing || Boolean(cancelling), 'aria-label': `Cancel claim for ${claim.addName}`, onClick: () => cancelClaim(claim) }, cancelling === claim.claimId ? 'Cancelling…' : 'Cancel')));
                        })))
                        : h('p', { className: 'tl-empty' }, 'No pending claims.')),
                h(WaiverBatchReceipt, { league, team, onNavigate }),
                team.manager === 'ai' && h(GmProfile, { team }))));
    }

    function TradesSection({ league, cards, team, apply, logIndex, eraFactors, throughWeek, onNavigate, tradeRequest, onlineMeta, onOpenMail }) {
        const viewport = window.WR?.useViewport ? window.WR.useViewport() : null;
        const phone = viewport?.isPhone || false;
        const inlineAssessment = phone || (Number.isFinite(viewport?.width) && viewport.width < 1100);
        const others = league.teams.filter((t) => t.teamId !== team.teamId);
        const requestOwned = tradeRequest?.leagueId === league.leagueId && tradeRequest?.teamId === team.teamId && team.manager === 'human'
            && (typeof tradeRequest.requestId === 'string' || Number.isFinite(tradeRequest.requestId));
        const fromChat = requestOwned && !tradeRequest.tradeId && tradeRequest.week === league.currentWeek
            && league.phase === 'season' && league.settings.tradesEnabled && league.weekStage === 'claims' && throughWeek == null
            && others.find(owner => owner.teamId === tradeRequest.partnerId);
        const [chosenPartner, setCounterpartyId] = useState(fromChat?.teamId || '');
        const [giveIds, setGiveIds] = useState([]);
        const [receiveIds, setReceiveIds] = useState([]);
        const [note, setNote] = useState('');
        const [deskView, setDeskView] = useState(() => !fromChat && league.phase === 'season' && league.trades.some(trade =>
            trade.status === 'pending' && trade.toTeamId === team.teamId && !(trade.deferredUntilWeek > league.currentWeek)) ? 'inbox' : 'builder');
        const [search, setSearch] = useState('');
        const [position, setPosition] = useState('ALL');
        const [sending, setSending] = useState(false);
        const [message, setMessage] = useState('');
        const [receiptId, setReceiptId] = useState('');
        const tradeBusy = React.useRef(false);
        const requestedTradeRef = React.useRef(null);
        const handledTradeRequest = React.useRef('');
        const [originalTerms, setOriginalTerms] = useState(null);
        const summaryRef = React.useRef(null);
        const [reviewedSwap, setReviewedSwap] = useState(null);
        const [highlight, setHighlight] = useState(null);
        const highlightedId = highlight?.leagueId === league.leagueId && highlight.teamId === team.teamId
            && highlight.requestId === tradeRequest?.requestId && highlight.week === league.currentWeek ? highlight.tradeId : '';
        const justSent = highlight?.sent && highlightedId;
        const requestedId = highlightedId || (requestOwned && tradeRequest.tradeId);
        const showTrade = (tradeId, sent) => {
            handledTradeRequest.current = '';
            setHighlight({ tradeId, sent, leagueId:league.leagueId, teamId:team.teamId,
                week:league.currentWeek, requestId:tradeRequest?.requestId });
            setDeskView('inbox');
        };
        const requestedTrade = requestedId && league.trades.find(trade => trade.tradeId === requestedId && [trade.fromTeamId, trade.toTeamId].includes(team.teamId));
        const tradeRequestKey = requestedTrade ? JSON.stringify([league.leagueId, team.teamId, requestedId, tradeRequest?.requestId]) : '';
        React.useEffect(() => {
            if (!requestedTrade || handledTradeRequest.current === tradeRequestKey) return;
            const nextView = requestedTrade.status === 'pending' ? 'inbox' : 'history';
            if (deskView !== nextView) { setDeskView(nextView); return; }
            const row = requestedTradeRef.current;
            if (!row) return;
            handledTradeRequest.current = tradeRequestKey;
            const focus = () => {
                row.focus?.({ preventScroll: true });
                row.scrollIntoView?.({ block: row.offsetHeight > window.innerHeight * .5 ? 'start' : 'center', behavior: 'instant' });
            };
            if (typeof window.requestAnimationFrame !== 'function') { focus(); return; }
            let second;
            const first = window.requestAnimationFrame(() => { second = window.requestAnimationFrame(focus); });
            return () => { window.cancelAnimationFrame?.(first); if (second != null) window.cancelAnimationFrame?.(second); };
        }, [tradeRequestKey, requestedTrade, deskView]);
        const entryById = useMemo(() => {
            const map = new Map();
            for (const item of league.teams) for (const entry of item.roster) map.set(entry.entryId, entry);
            return map;
        }, [league.teams]);
        const recordedNames = useMemo(() => {
            const names = new Map();
            const record = entry => { if (entry?.entryId && typeof entry.name === 'string' && entry.name) names.set(entry.entryId, entry.name); };
            (league.draftPicks || []).forEach(record);
            for (const week of league.finalizedWeeks || []) {
                for (const result of week.results || []) for (const entry of [...(result.starters || []), ...(result.bench || [])]) record(entry);
                (week.playerProduction || []).forEach(record);
            }
            return names;
        }, [league.draftPicks, league.finalizedWeeks]);

        const emptyDesk = !giveIds.length && !receiveIds.length && !note && !search && position === 'ALL';
        const scouting = !onlineMeta && deskView === 'builder' && (emptyDesk || !!reviewedSwap);
        const suggested = useMemo(() => scouting ? AI.reviewSwap?.(league, team.teamId, cards, { logIndex, throughWeek, eraFactors }, chosenPartner) : null,
            [scouting, league, team.teamId, cards, logIndex, throughWeek, eraFactors, chosenPartner]);
        // A fit can select the initial rival. A manager selected in chat,
        // via the picker or while editing stays put on every later render.
        const counterpartyId = chosenPartner || suggested?.terms.toTeamId || others[0]?.teamId || '';
        if (!league.settings.tradesEnabled) return h('p', { className: 'tl-empty' }, 'Trades are disabled for this league.');
        const revealed = league.seasonsRevealed;
        const concealed = league.settings.hiddenYears && !league.yearsRevealed;
        const deskOpen = league.phase === 'season' && league.weekStage === 'claims';
        const responseOpen = league.phase === 'season' && league.weekStage === 'lineup';
        const lineupOpen = league.phase === 'season' && ['claims', 'lineup'].includes(league.weekStage);
        const counterparty = league.teams.find((t) => t.teamId === counterpartyId);
        const perGame = concealed || (revealed && league.settings.gameDeckVersion === 1);
        const tradeData = { logIndex, throughWeek, eraFactors };
        const publicValues = new Map();
        const valueRead = entry => {
            if (!publicValues.has(entry.entryId)) publicValues.set(entry.entryId, AI.tradeRead(league, entry, cards, tradeData));
            return publicValues.get(entry.entryId);
        };
        const valueOf = entry => perGame ? valueRead(entry).average : valueRead(entry).value;
        const points = value => Number.isFinite(value) ? value.toFixed(perGame ? 2 : 1) : '—';
        const signed = value => (value > 0 ? '+' : '') + value.toFixed(2);
        const give = giveIds.filter((id) => team.roster.some((e) => e.entryId === id));
        const receive = counterparty ? receiveIds.filter((id) => counterparty.roster.some((e) => e.entryId === id)) : [];
        const packageValue = ids => ids.every(id => entryById.has(id) && Number.isFinite(valueOf(entryById.get(id)))) ? ids.reduce((sum, id) => sum + valueOf(entryById.get(id)), 0) : null;
        const giveValue = packageValue(give), receiveValue = packageValue(receive);
        const balanced = give.length > 0 && give.length === receive.length;
        const bases = new Set([...give, ...receive].map(id => valueRead(entryById.get(id)).basis));
        const comparable = Number.isFinite(giveValue) && Number.isFinite(receiveValue) && bases.size <= 1 && !bases.has('Mixed scoring');
        const grade = comparable ? fairnessGrade(giveValue, receiveValue) : null;
        const offer = { fromTeamId: team.teamId, toTeamId: counterpartyId, giveEntryIds: give, receiveEntryIds: receive };
        const acceptanceProblem = balanced ? Engine.tradeProblem(league, offer) : null;
        const duplicate = balanced && Engine.pendingTrade(league, offer);
        const sameSwap = fresh => fresh && fresh.week === reviewedSwap.week && fresh.basis === reviewedSwap.basis
            && fresh.gain === reviewedSwap.gain && fresh.rivalGain === reviewedSwap.rivalGain
            && Engine.sameTradeTerms(fresh.terms, offer);
        const expired = reviewedSwap && !sameSwap(suggested);
        const aiPreview = !duplicate && !expired && counterparty?.manager === 'ai' && balanced && typeof AI.previewTrade === 'function' ? AI.previewTrade(league, offer, cards, tradeData) : null;
        const acceptancePercent = aiPreview && [0, 100].includes(aiPreview.percent) ? aiPreview.percent : null;
        const impact = balanced && comparable && !duplicate && !expired && !acceptanceProblem && AI.tradeImpact?.(league, offer, cards, tradeData);
        const counter = deskOpen && !onlineMeta && comparable && acceptancePercent === 0 && AI.counterOffer?.(league, offer, cards, tradeData);
        const canUndo = originalTerms && originalTerms.league === league && originalTerms.offer.toTeamId === counterpartyId;
        const focusSummary = () => {
            summaryRef.current?.focus({ preventScroll: true });
            summaryRef.current?.scrollIntoView({ block: 'start' });
        };
        const review = terms => {
            if (tradeBusy.current || !deskOpen) return;
            setOriginalTerms(terms === counter?.terms ? { league, offer } : null);
            setReviewedSwap(terms === suggested?.terms ? suggested : null);
            setCounterpartyId(terms.toTeamId);
            setGiveIds(terms.giveEntryIds); setReceiveIds(terms.receiveEntryIds);
            setPosition('ALL'); setSearch(''); setMessage('');
            window.requestAnimationFrame?.(focusSummary);
        };
        const toggle = (ids, id) => {
            setCounterpartyId(counterpartyId); setReviewedSwap(null);
            setOriginalTerms(null);
            return ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
        };
        const sortByValue = (roster) => [...roster].sort((l, r) => {
            const left = valueOf(l), right = valueOf(r);
            return (left == null || right == null ? left == null && right == null ? 0 : left == null ? 1 : -1 : right - left) || l.entryId.localeCompare(r.entryId);
        });
        const visibleRoster = roster => sortByValue(roster).filter(entry =>
            (position === 'ALL' || entry.position === position) && entry.name.toLowerCase().includes(search.trim().toLowerCase()));
        const pickRow = (entry, checked, onToggle) => h('label', { key: entry.entryId, className: `tl-trade-player tl-decision-row${checked ? ' is-selected' : ''}` },
            h('input', { type: 'checkbox', checked, onChange: onToggle, disabled: !deskOpen || sending, 'aria-label': `Select ${entry.name}` }),
            h('span', { className: `tl-pos ${entry.position}` }, entry.position),
            h('span', { className: 'tl-trade-player-name' }, h('strong', null, entry.name),
                h('small', null, [concealed ? yearLabel(league, entry, cards, logIndex, eraFactors, throughWeek) : revealed ? entry.drawnSeason : 'Sealed season',
                    entry.slot !== entry.position ? slotName(entry.slot) : null, concealed && (valueRead(entry).evidence === 'Completed Vault games' ? 'Played' : 'Archive'),
                    concealed && valueRead(entry).basis !== 'League scoring' && valueRead(entry).basis].filter(Boolean).join(' · '))),
            h('span', { className: 'tabular' }, points(valueOf(entry))));
        const teamById = (id) => league.teams.find((t) => t.teamId === id);
        const names = (ids) => ids.map((id) => entryById.get(id)?.name || recordedNames.get(id) || 'Unavailable player').join(', ') || '—';
        const pending = league.trades.filter((t) => t.status === 'pending' && (t.fromTeamId === team.teamId || t.toTeamId === team.teamId));
        const settled = league.trades.filter((t) => t.status !== 'pending').slice().reverse();
        const receipt = league.trades.find(trade => trade.tradeId === receiptId) || (!pending.length && settled.find(trade => trade.fromTeamId === team.teamId || trade.toTeamId === team.teamId));
        const receivedNames = receipt ? names(receipt.toTeamId === team.teamId ? receipt.giveEntryIds : receipt.receiveEntryIds) : '';
        const sentNames = receipt ? names(receipt.toTeamId === team.teamId ? receipt.receiveEntryIds : receipt.giveEntryIds) : '';
        const response = async (trade, decision) => {
            if (tradeBusy.current || !responseOpen || trade.deferredUntilWeek > league.currentWeek) return;
            const current = league.trades.find(row => row.tradeId === trade.tradeId && row.status === 'pending');
            if (!current) { setMessage('This offer is no longer pending. Review the trade log for its saved outcome.'); return; }
            const problem = decision === 'accept' ? Engine.tradeProblem(league, current) : null;
            if (problem) { setMessage(`Cannot accept this offer: ${problem}`); return; }
            tradeBusy.current = true; setSending(true); setMessage('');
            try {
                const next = decision === 'delay' ? Engine.deferTrade(league, trade.tradeId)
                    : decision === 'ping' ? AI.aiRespondToTrades(league, cards, nowIso(), tradeData)
                        : Engine.respondToTrade(league, trade.tradeId, decision === 'accept', '', nowIso());
                if (next === league) { setMessage(decision === 'ping' ? 'The GM has not changed this offer. Its current status is still shown in the inbox.' : 'This offer could not be changed. Review its current ownership and status.'); return; }
                const saved = await apply(next, decision === 'ping' ? { type: 'ping-ai' } : { type: 'respond-trade', tradeId: trade.tradeId, ...(decision === 'delay' ? { decision: 'delay' } : { accept: decision === 'accept' }) });
                if (saved) setReceiptId(trade.tradeId);
                else setMessage('Your response was not saved. The offer remains available; resolve the save and try again.');
            } catch (_error) { setMessage('Your response could not be saved. Review the current offer and try again.'); }
            finally { tradeBusy.current = false; setSending(false); }
        };
        const send = async () => {
            if (!counterparty || !balanced || tradeBusy.current || !deskOpen) return;
            const pendingOffer = Engine.pendingTrade(league, offer);
            if (pendingOffer) { showTrade(pendingOffer.tradeId, false); return; }
            if (reviewedSwap && (onlineMeta || !sameSwap(AI.reviewSwap(league, team.teamId, cards, tradeData, counterpartyId)))) {
                setMessage('Swap changed. Review the current rosters.');
                return;
            }
            tradeBusy.current = true; setSending(true); setMessage('');
            try {
                const next = Engine.proposeTrade(league, { ...offer, note }, nowIso());
                if (next === league) { setMessage('This offer cannot be submitted. Check that both teams still own their selected players.'); return; }
                const saved = await apply(next, { type: 'trade', teamId: team.teamId, toTeamId: counterparty.teamId, giveEntryIds: give, receiveEntryIds: receive, note });
                if (saved) {
                    showTrade(next.trades.at(-1).tradeId, true);
                    setOriginalTerms(null); setReviewedSwap(null); setGiveIds([]); setReceiveIds([]); setNote(''); setReceiptId('');
                }
                else setMessage('Offer was not saved. Your selections are still here to try again.');
            } catch (_error) { setMessage('Offer could not be saved. Please try again.'); }
            finally { tradeBusy.current = false; setSending(false); }
        };
        const tradePackage = (label, owner, ids, total, onToggle, direction) => {
            const scoringBases = new Set(ids.map(id => valueRead(entryById.get(id)).basis));
            const basis = scoringBases.size > 1 ? 'Mixed scoring' : [...scoringBases][0] || (concealed ? 'Public averages' : 'Reference scoring');
            return h('section', { className: 'tl-trade-package', 'aria-label': `Selected ${direction} package` },
            h('header', { 'aria-label': owner?.name }, h('div', null, h('strong', null, label)),
                ids.length > 0 && h('div', { className: 'tl-trade-package-total' },
                    h('strong', { className: 'tabular' }, points(total)),
                    h('small', null, concealed ? basis : perGame ? 'Ref. pts/game' : 'Reference points'))),
            ids.length ? ids.map(id => h('button', { key: id, type: 'button', className: 'tl-trade-chip tl-trade-package-player', disabled: sending,
                onClick: () => onToggle(id), 'aria-label': `Remove ${entryById.get(id)?.name} from ${direction} package` },
                h('span', null, entryById.get(id)?.name), h('small', null, entryById.get(id)?.position), h('span', { 'aria-hidden': true }, '×')))
                : null);
        };
        const comparisonLabel = balanced ? comparable ? grade.label : 'Comparison unavailable' : 'Build both sides';
        const pointDelta = balanced && comparable ? Number(points(receiveValue - giveValue)) : null;
        const deltaLabel = pointDelta == null ? '—' : (pointDelta >= 0 ? '+' : '') + points(pointDelta);
        const comparisonBasis = concealed ? 'Completed games take priority over candidate averages. Different scoring systems cannot be graded together.'
            : (perGame ? 'Season averages' : 'Archived season totals') + ' use reference scoring, which can differ from your league.';
        const hasSelections = give.length > 0 || receive.length > 0;
        const counts = `${give.length} for ${receive.length}`;
        const starterDelta = (mine, rival, week) => h('div', { className: 'tl-starter-change' },
            (week ? 'W' + week + ' · ' : '') + 'Est. starter pts/game',
            h('b', { className: 'tabular' }, h('span', { className:mine < 0 ? 'is-cost' : '' }, 'You ' + signed(mine)),
                ' · ', h('span', { className:rival < 0 ? 'is-cost' : '' }, 'Rival ' + signed(rival))));
        const starterName = (side, label) => h('div', { key:label, className:'tl-impact-team' },
            h('strong', null, label), side.in.length || side.out.length ? h('span', null,
                [side.out.join(', ') || 'Open', side.in.join(', ') || 'Open'].join(' → ')) : h('span', null, 'No change'));
        const impactDetails = (result, incoming = false, week) => {
            if (!result) return null;
            const you = incoming ? result.rival : result.owner;
            const rival = incoming ? result.owner : result.rival;
            return h('details', { className:'tl-trade-impact' },
                h('summary', null, starterDelta(you.gain, rival.gain, week)),
                starterName(you, 'You'), starterName(rival, 'Rival'),
                h('small', null, [...result.evidence, result.basis].join(' · ')));
        };
        const swap = suggested && emptyDesk && h('section', { className:'tl-ready-swap', 'aria-label':'Suggested swap with ' + counterparty.name },
            h('dl', { className:'tl-offer-terms' },
                h('dt', null, 'Send'), h('dd', null, names(suggested.terms.giveEntryIds)),
                h('dt', null, 'Get'), h('dd', null, names(suggested.terms.receiveEntryIds))),
            starterDelta(suggested.gain, suggested.rivalGain),
            h('button', { type:'button', className:'tl-btn', disabled:sending, onClick:() => review(suggested.terms) }, 'Review swap'));
        const assessment = hasSelections && h('section', { className: 'tl-trade-brief', tabIndex: -1, ref: summaryRef,
            'aria-label': 'Trade summary', 'aria-live': 'polite', 'aria-atomic': true },
            balanced && h('div', { className: 'tl-trade-brief-metrics' },
                h('div', { className: `tl-trade-value-grade${grade?.tone ? ` is-${grade.tone}` : ''}`, title: comparisonBasis },
                    h('small', null, 'Value grade'), h('strong', null, comparable ? grade.grade : '—'), h('span', null, comparisonLabel)),
                h('div', { className: `tl-trade-point-delta${pointDelta > 0 ? ' is-positive' : pointDelta < 0 ? ' is-negative' : ''}` },
                    h('small', null, 'Net player pts'), h('strong', { className: 'tabular' }, deltaLabel),
                    h('span', null, concealed ? 'est. pts/game' : perGame ? 'ref. pts/game' : 'reference pts'))),
            impactDetails(impact),
            !balanced && h('div', { className:'tl-trade-incomplete' }, h('strong', null, counts),
                h('span', null, give.length > receive.length ? `Select ${give.length - receive.length} more to receive` : `Select ${receive.length - give.length} more to send`)),
            duplicate ? h('button', { type:'button', className:'tl-btn tl-counter-undo', onClick:() => showTrade(duplicate.tradeId, false) }, 'View pending offer')
                : expired ? h('p', { className:'tl-acq-problem' }, 'Swap changed. Clear or edit these terms.')
                : acceptanceProblem ? h('p', { className: 'tl-acq-problem' }, `Cannot accept this package with the current rosters. ${acceptanceProblem} You can still propose it. Both rosters are checked again after waivers.`)
                : aiPreview && h('div', { className: 'tl-trade-ruling' + (acceptancePercent === 0 ? ' is-decline' : acceptancePercent === 100 ? ' is-accept' : ''),
                    'aria-label': 'Rival response to current terms' },
                    h('strong', null, aiPreview.label),
                    (aiPreview.reply || acceptancePercent == null) && !(impact && acceptancePercent === 100 && aiPreview.starterChange === impact.rival.gain)
                        && h('span', null, aiPreview.reply || aiPreview.reason)),
            counter && h('section', { className: 'tl-counteroffer', 'aria-label': 'Counteroffer from ' + counterparty.name },
                h('strong', null, counterparty.name + ' counters'),
                h('div', null, 'Send ', h('b', null, names(counter.terms.giveEntryIds))),
                h('div', null, 'Get ', h('b', null, names(counter.terms.receiveEntryIds))),
                starterDelta(counter.gain, counter.rivalGain),
                h('button', { type:'button', className:'tl-btn', disabled:sending, onClick:() => review(counter.terms) }, 'Review counter')),
            canUndo && h('button', { type: 'button', className:'tl-btn tl-counter-undo', disabled:sending, onClick:() => review(originalTerms.offer) }, 'Undo counter'));
        const side = (label, owner, ids, onToggle) => {
            const players = owner ? visibleRoster(owner.roster) : [];
            const sources = new Set(players.map(entry => {
                const read = valueRead(entry);
                return [read.evidence, read.basis].filter(Boolean).join(' · ');
            }));
            return h('section', { className: 'tl-trade-side', 'aria-label': label + ' · ' + owner?.name },
                h('div', { className: 'tl-trade-side-head' },
                    h('h3', null, label),
                    inlineAssessment && hasSelections && h('button', { type:'button', className:'tl-back-to-terms', onClick:focusSummary,
                        'aria-label':'Review trade · ' + counts }, 'Review ↑'),
                    h('span', null, concealed ? 'Est. pts/game' : perGame ? 'Ref. pts/game' : 'Reference pts')),
                h('div', { className: 'tl-trade-player-list', role:'group', 'aria-label': owner?.name + ' roster' },
                    players.map(entry => pickRow(entry, ids.includes(entry.entryId), () => onToggle(entry.entryId))),
                    !players.length && h('p', { className: 'tl-empty' }, 'No matches')),
                concealed && players.length > 0 && h('small', { className:'tl-trade-sources' }, [...sources].join(' • ')));
        };

        return h('div', { className: 'tl-trade-desk' },
            h('div', { className: 'tl-trade-toolbar' },
                h('nav', { className: 'tl-trade-tabs', 'aria-label': 'Trade center views' },
                    [['builder', 'Trade builder'], ['inbox', `Inbox · ${pending.length}`], ['history', 'Trade log']].map(([id, label]) => h('button', { key: id, className: `tl-btn${deskView === id ? ' primary' : ''}`, 'aria-pressed': deskView === id, onClick: () => setDeskView(id) }, label)))),
            message && h('p', { className: 'tl-trade-notice', role: 'status' }, message),
            receipt && (deskView !== 'builder' || !deskOpen) && h('section', { className: 'tl-acq-notice tl-trade-receipt', role: 'status', 'aria-label': 'Saved trade outcome', 'aria-atomic': true },
                h('small', { className: 'tl-label' }, `SAVED · W${receipt.respondedWeek || receipt.week} · ${teamById(receipt.fromTeamId)?.name || 'Manager'} ↔ ${teamById(receipt.toTeamId)?.name || 'Manager'}`),
                h('strong', null, receipt.status === 'accepted' ? 'Trade accepted' : receipt.status === 'rejected' ? 'Offer rejected' : receipt.status === 'withdrawn' ? 'Offer withdrawn' : receipt.deferredUntilWeek > league.currentWeek ? `Offer delayed until Week ${receipt.deferredUntilWeek}` : 'Response saved · updating offer'),
                receipt.status === 'accepted' ? h('p', null, `You received ${receivedNames} and sent ${sentNames}. ${lineupOpen ? 'Received players enter the bench; set your starting lineup before locking it.' : 'Received players entered the bench when this trade settled.'}`)
                    : h('p', null, receipt.status === 'pending' && !(receipt.deferredUntilWeek > league.currentWeek) ? 'The latest saved status will appear here when the room updates.' : 'No players moved.'),
                receipt.note && ['rejected', 'withdrawn'].includes(receipt.status) && h('p', null, receipt.note),
                receipt.status === 'accepted' && onNavigate && h('button', { type: 'button', className: 'tl-btn', onClick: () => onNavigate('roster') }, lineupOpen ? 'Set lineup' : 'View lineup')),
            deskView === 'builder' && h('div', { className: `tl-trade-builder-layout${counterparty?.manager === 'ai' || hasSelections ? ' has-rail' : ''}` },
            h('div', { className: 'tl-card tl-trade-builder' },
                !deskOpen && h('p', { className:'tl-trade-closed' }, responseOpen ? 'Offers closed · Responses open' : 'Trading closed'),
                h('div', { className: 'tl-trade-controls' },
                    h('div', { className:'tl-trade-partner' },
                        h('select', { className: 'tl-select', 'aria-label':'Trade partner', value: counterpartyId, disabled: sending, onChange: e => {
                            setCounterpartyId(e.target.value); setReceiveIds([]); setOriginalTerms(null); setReviewedSwap(null);
                            setNote(''); setMessage(''); setSearch(''); setPosition('ALL');
                        } }, others.map(item => h('option', { key: item.teamId, value: item.teamId }, item.name))),
                        onOpenMail && !hasSelections && !note && counterparty && h('button', { type:'button', className:'tl-btn tl-deal-chat',
                            'aria-label':'Message ' + counterparty.name, onClick:() => onOpenMail(counterpartyId) }, 'Chat')),
                    h('input', { className: 'tl-input', placeholder: 'Search players', 'aria-label': 'Search trade players', value: search, onChange: e => { setCounterpartyId(counterpartyId); setSearch(e.target.value); } }),
                    h('select', { className: 'tl-select', 'aria-label': 'Filter trade position', value: position, onChange: e => { setCounterpartyId(counterpartyId); setPosition(e.target.value); } },
                        ['ALL', ...POSITION_ORDER.filter(pos => [...team.roster, ...(counterparty?.roster || [])].some(entry => entry.position === pos))].map(pos => h('option', { key: pos, value: pos }, pos === 'ALL' ? 'All positions' : pos)))),
                swap, inlineAssessment && assessment,
                hasSelections && h('div', { className: 'tl-trade-packages', 'aria-label': 'Selected trade packages' },
                    tradePackage('Send', team, give, giveValue, id => setGiveIds(toggle(giveIds, id)), 'send'),
                    tradePackage('Receive', counterparty, receive, receiveValue, id => setReceiveIds(toggle(receiveIds, id)), 'receive')),
                hasSelections && h('div', { className: 'tl-trade-submit' },
                    h('input', { className: 'tl-input', 'aria-label': 'Trade offer note', placeholder: 'Note', value: note, disabled: sending, onChange: e => setNote(e.target.value) }),
                    h('button', { type: 'button', className: 'tl-btn', disabled: sending, onClick: () => {
                        setGiveIds([]); setReceiveIds([]); setOriginalTerms(null); setReviewedSwap(null); setNote(''); setMessage('');
                    } }, 'Clear'),
                    h('button', { type: 'button', className: 'tl-btn primary', disabled: sending || !deskOpen || !balanced || !counterparty || !!duplicate || !!expired, onClick: send }, sending ? 'Sending…' : 'Send offer')),
                h('div', { className: 'tl-trade-sides' },
                    side('You send', team, give, id => setGiveIds(toggle(giveIds, id))),
                    side('You receive', counterparty, receive, id => setReceiveIds(toggle(receiveIds, id)))),
                hasSelections && h('details', { className: 'tl-trade-comparison-details' }, h('summary', null, 'Comparison details'),
                    h('div', { className: 'tl-trade-verdict' },
                        h('small', null, comparisonBasis),
                        aiPreview && acceptancePercent != null && h('p', null, 'Roster changes before settlement can change the decision.')))),
                ((!inlineAssessment && hasSelections) || counterparty?.manager === 'ai') && h('aside', { className: 'tl-trade-decision-rail', 'aria-label': 'Trade assessment and owner' },
                    !inlineAssessment && assessment,
                    counterparty?.manager === 'ai' && h('section', { className: 'tl-trade-owner-panel', 'aria-label': 'Owner DNA' },
                        h('details', { className: 'tl-trade-gm', open: !inlineAssessment }, h('summary', null, `Scout ${counterparty.name}`), h(GmProfile, { team: counterparty }))))),
            h('div', { className: 'tl-trade-records', hidden: deskView === 'builder',
                onFocusCapture(event) {
                    // The lineup warning can occupy half a landscape phone. Use
                    // its actual bounds after the browser's native Tab scroll.
                    const control=event.target;
                    if (!control.matches?.('summary,button')) return;
                    window.requestAnimationFrame(()=>{
                        if (control!==document.activeElement || !control.matches(':focus-visible')) return;
                        const bar=control.closest('.tl-root')?.querySelector('.tl-week-action-row');
                        if (!bar?.getClientRects().length) return;
                        const bottom=bar.getBoundingClientRect().top;
                        const rect=control.getBoundingClientRect();
                        if (bottom>rect.height && rect.bottom>bottom-6)
                            window.scrollBy({top:rect.top+(rect.height-bottom)/2,behavior:'instant'});
                    });
                } },
                h('div', { className: 'tl-card', hidden: deskView !== 'inbox' },
                    deskOpen && pending.some(trade => !(trade.deferredUntilWeek > league.currentWeek))
                        && h('p', { className:'tl-trade-stage' }, 'Responses open after waivers settle.'),
                    pending.map((trade) => {
                        const from = teamById(trade.fromTeamId); const to = teamById(trade.toTeamId);
                        const incoming = trade.toTeamId === team.teamId;
                        const toAi = to?.manager === 'ai';
                        const deferred = trade.deferredUntilWeek > league.currentWeek;
                        const canRespond = responseOpen && !deferred;
                        const problem = Engine.tradeProblem(league, trade);
                        const currentImpact = deskView === 'inbox' && lineupOpen && !deferred && !problem
                            && AI.tradeImpact?.(league, trade, cards, tradeData);
                        return h('div', { key: trade.tradeId, 'data-trade-id': trade.tradeId, tabIndex: -1, ref: requestedTrade?.tradeId === trade.tradeId ? requestedTradeRef : null, style: { padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' } },
                            h('header', { className: 'tl-offer-title' },
                                h('strong', null, (incoming ? 'From ' : 'To ') + (incoming ? from?.name ?? trade.fromTeamId : to?.name ?? trade.toTeamId)),
                                h('time', { role: trade.tradeId === justSent ? 'status' : undefined },
                                    (trade.tradeId === justSent ? 'Sent · Week ' : 'Week ') + trade.week)),
                            h('dl', { className: 'tl-offer-terms' },
                                h('dt', null, 'You get'), h('dd', null, names(incoming ? trade.giveEntryIds : trade.receiveEntryIds)),
                                h('dt', null, 'You send'), h('dd', null, names(incoming ? trade.receiveEntryIds : trade.giveEntryIds))),
                            trade.deferredUntilWeek > league.currentWeek && h('p', { className: 'tl-hint' }, `Delayed until Week ${trade.deferredUntilWeek}`),
                            impactDetails(currentImpact, incoming, league.currentWeek),
                            trade.note && (from?.manager === 'ai'
                                ? h('details', { className:'tl-offer-quote' }, h('summary', { 'aria-label':'Week ' + trade.week + ' quote' }, 'Original quote'),
                                    h('p', { className:'tl-trade-offer-reason' }, trade.note))
                                : h('p', { className:'tl-trade-offer-reason' }, trade.note)),
                            problem && h('p', { className: 'tl-acq-problem' }, `Cannot accept now: ${problem}`),
                            !deskOpen && !responseOpen && !deferred && h('p', { className: 'tl-hint' }, 'Responses closed.'),
                            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                                incoming && !toAi && h(React.Fragment, null,
                                    h('button', { className: 'tl-btn', disabled: sending || !canRespond || Boolean(problem), onClick: () => response(trade, 'accept') }, '✓ ACCEPT'),
                                    h('button', { className: 'tl-btn', disabled: sending || !canRespond, onClick: () => response(trade, 'reject') }, '✕ REJECT'),
                                    h('button', { className: 'tl-btn', disabled: sending || !canRespond, onClick: () => response(trade, 'delay') }, 'DELAY TO NEXT WEEK')),
                                toAi && canRespond && h('button', { className: 'tl-btn', disabled: sending, onClick: () => response(trade, 'ping') }, 'Ask for a decision'),
                                !incoming && !toAi && canRespond && h('span', { className: 'tl-pill info' }, 'Awaiting response')));
                    }),
                    !pending.length && !receipt && h('p', { className: 'tl-empty' }, 'No pending offers')),
                h('div', { className: 'tl-card', hidden: deskView !== 'history' },
                    settled.map((trade) => {
                        const from = teamById(trade.fromTeamId); const to = teamById(trade.toTeamId);
                        const accepted = trade.status === 'accepted';
                        return h('div', { key: trade.tradeId, className: `tl-feedrow${accepted ? '' : ' caution'}`, 'data-trade-id': trade.tradeId, tabIndex: -1, ref: requestedTrade?.tradeId === trade.tradeId ? requestedTradeRef : null },
                            h('time', null, `W${trade.week}`),
                            h('div', null, h('p', { style: { margin: 0 } },
                                h('span', { className: `tl-pill ${accepted ? 'good' : trade.status === 'rejected' ? 'bad' : 'warn'}` }, trade.status.toUpperCase()),
                                ` ${from?.name ?? trade.fromTeamId} ${accepted ? 'sent' : 'offered'} ${names(trade.giveEntryIds)} for ${names(trade.receiveEntryIds)} from ${to?.name ?? trade.toTeamId}`),
                                trade.note && h('p', { style: { fontSize: 11, fontStyle: 'italic', color: 'var(--text-faint, rgba(189,184,173,0.6))', margin: '4px 0 0' } }, `"${trade.note}"`)));
                    }),
                    !settled.length && h('p', { className:'tl-empty' }, 'No settled trades'))));
    }

    const BADGE_TIERS = ['season', 'performance', 'roster', 'desk'];

    /** Mirrors War Room's real achievements.js chip grid (js/tabs/trophy-room.js
     * renderAchievementsCard) — tier-tinted, earned/unearned styling handled by
     * .tl-badge-chip.earned in CSS, grouped by tier with a progress bar for what's
     * still open. See js/shared/time-league-achievements.js for the catalog. */
    function AchievementsSection({ league, team }) {
        const Achievements = window.App.TimeLeagueAchievements;
        const stats = useMemo(() => Achievements.computeStats(league, team.teamId), [league, team.teamId]);
        const { earned, unearned } = useMemo(() => Achievements.evaluate(stats), [stats]);
        const all = [...earned, ...unearned];
        const badgeChip = (badge) => {
            const isEarned = badge.progress >= 1;
            return h('div', { key: badge.id, className: `tl-badge-chip${isEarned ? ' earned' : ''}`, style: { '--tier-color': Achievements.tierColor(badge.tier) } },
                h('span', { className: 'tl-badge-icon' }, badge.icon),
                h('div', { className: 'tl-badge-body' },
                    h('div', { className: 'tl-badge-label' }, badge.label, isEarned && h('span', { className: 'tl-pill gold' }, 'EARNED')),
                    h('div', { className: 'tl-badge-desc' }, badge.description),
                    !isEarned && h('div', { className: 'tl-badge-progress' }, h('div', { className: 'tl-badge-progress-fill', style: { width: `${Math.round(badge.progress * 100)}%` } })),
                    !isEarned && h('div', { className: 'tl-badge-desc' }, `${Math.round(badge.value * 10) / 10} / ${badge.target}`)));
        };
        return h('div', { className: 'tl-card' },
            h('div', { className: 'tl-card-title' }, h('span', null, 'Trophy Case'), h('small', null, `${earned.length}/${all.length} earned — ${team.name}`)),
            BADGE_TIERS.map((tierId) => {
                const tierBadges = all.filter((b) => b.tier === tierId).sort((a, b) => b.progress - a.progress);
                if (!tierBadges.length) return null;
                return h(React.Fragment, { key: tierId },
                    h('div', { className: 'tl-badge-tier-label' }, Achievements.tierLabel(tierId)),
                    h('div', { className: 'tl-badge-grid' }, tierBadges.map(badgeChip)));
            }));
    }

    function WrTimeLeagueTeamPanel({ league: savedLeague, cards, section, activeTeamId, onSelectTeam, onUpdate, onlineMeta, logIndex, eraFactors, onBrowseWaivers, waiverSlot, waiverContext, onClearWaiverContext, throughWeek, onStats, onNavigate, onReopenPlanning, tradeRequest, onOpenMail }) {
        const league = useMemo(() => {
            const visible = Engine.visibleSeason(savedLeague, throughWeek);
            // Keep the lineup and future clues closed while this game is in progress.
            return visible === savedLeague ? savedLeague : { ...visible, weekStage: 'postgame', inPlayback: true };
        }, [savedLeague, throughWeek]);
        const archiveCards = cards;
        cards = Engine.cardsFor(league, cards);
        const standings = useMemo(() => Engine.computeStandings(league), [league]);
        const humanTeams = league.teams.filter(item => item.manager === 'human');
        const requestedTeam = league.teams.find(item => item.teamId === (onlineMeta?.seatTeamId || activeTeamId));
        const team = onlineMeta ? requestedTeam : requestedTeam?.manager === 'human' ? requestedTeam : humanTeams[0];
        const recovery = Engine.planningRecovery(league);
        const apply = (next, action) => {
            if (league !== savedLeague || next === league || !team || team.manager !== 'human' || (onlineMeta && team.teamId !== onlineMeta.seatTeamId)) return false;
            return onUpdate(next, action);
        };
        return h('div', { className: 'tl-team-workspace' },
            recovery.active && ['roster', 'waivers', 'trades'].includes(section) && h('section', { className: 'tl-card tl-planning-recovery-window', 'aria-label': 'Reopened planning window' },
                h('h3', null, `Planning reopened · Week ${league.currentWeek}`),
                h('p', null, 'Extra planning for human managers. Earlier waiver awards, settled trades and spent FAAB stay final. Computer managers will not file another automatic waiver batch; existing trade offers can still receive answers.'),
                onNavigate && (league.settings.waiversEnabled && section !== 'waivers' ? h('button', { type: 'button', className: 'tl-btn', onClick: () => onNavigate('waivers') }, 'Open free agents')
                    : !league.settings.waiversEnabled && league.settings.tradesEnabled && section !== 'trades' ? h('button', { type: 'button', className: 'tl-btn', onClick: () => onNavigate('trades') }, 'Open trades') : null)),
            !onlineMeta && humanTeams.length > 1 && h('label', { className: 'tl-hotseat-manager' }, 'Managing',
                h('select', { className: 'tl-select', value: team?.teamId || '', 'aria-label': 'Hotseat manager', onChange: event => onSelectTeam(event.target.value) },
                    humanTeams.map(item => h('option', { key: item.teamId, value: item.teamId }, item.name)))),
            !team
                ? h('div', { className: 'tl-card' }, h('p', { className: 'tl-empty' }, 'Join a manager seat to open your roster.'))
                : section === 'roster' ? h(RosterSection, { key: team.teamId, league, cards, archiveCards, team, apply, logIndex, eraFactors, onBrowseWaivers, throughWeek, onStats, onNavigate, onlineMeta, onReopenPlanning })
                    : section === 'waivers' ? h(WaiversSection, { key: team.teamId, league, cards, archiveCards, team, standings, apply, waiverSlot, waiverContext, onClearWaiverContext, logIndex, eraFactors, throughWeek, onNavigate })
                        : section === 'trades' ? h(TradesSection, { key: league.leagueId + ':' + team.teamId, league, cards, team, apply, logIndex, eraFactors, throughWeek, onNavigate, tradeRequest, onlineMeta, onOpenMail })
                            : h(AchievementsSection, { key: team.teamId, league, team }));
    }

    window.WrTimeLeagueTeamPanel = WrTimeLeagueTeamPanel;
})();
