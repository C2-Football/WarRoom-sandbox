// Public NFL reporting: preserve the provider's player columns and original
// scores. Summary requests are explicit; no news text or inferred injuries.
(function (root) {
    'use strict';
    const caches = new WeakMap();
    const num = value => value == null || typeof value === 'boolean' || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    const text = value => typeof value === 'string' ? value.trim() : '';
    const abbr = value => ({ WSH: 'WAS', JAC: 'JAX', LA: 'LAR' }[String(value || '').toUpperCase()] || String(value || '').toUpperCase());
    const aborted = signal => { if (signal?.aborted) { const error = Error('Request canceled.'); error.name = 'AbortError'; throw error; } };
    const categories = { passing: 'Passing', rushing: 'Rushing', receiving: 'Receiving', fumbles: 'Fumbles', defensive: 'Defense', interceptions: 'Interceptions', kickReturns: 'Kick returns', puntReturns: 'Punt returns', kicking: 'Kicking', punting: 'Punting' };
    const endpoint = () => root.App?.NflContext?.endpoint?.() || '/api/nfl-scoreboard';
    async function request(query, { signal, force = false, fetcher = root.fetch, now = Date.now } = {}) {
        aborted(signal);
        if (typeof fetcher !== 'function') throw Error('NFL coverage is unavailable.');
        const url = query.startsWith('https://api.sleeper.com/stats/nfl/') ? query : endpoint() + (endpoint().includes('?') ? '&' : '?') + query;
        if (!caches.has(fetcher)) caches.set(fetcher, new Map());
        const cache = caches.get(fetcher), saved = cache.get(url);
        if (saved) {
            const age = now() - saved.checkedAt;
            if (!force && age >= 0 && age < 60000) return saved;
            cache.delete(url);
        }
        const controller = new root.AbortController();
        let timeout = false;
        const cancel = () => controller.abort();
        signal?.addEventListener('abort', cancel, { once: true });
        const timer = setTimeout(() => { timeout = true; controller.abort(); }, 18000);
        try {
            const response = await fetcher(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
            aborted(signal);
            if (!response.ok) throw Error(response.status === 429 ? 'NFL coverage is busy. Try again shortly.' : 'The latest NFL data could not load.');
            const data = await response.json();
            aborted(signal);
            if (timeout) throw Error('NFL coverage took too long to load.');
            if (!data || data.error) throw Error('The latest NFL data could not load.');
            const checkedAt = now(), reported = Date.parse(data._wire?.fetchedAt || '');
            const result = { data, checkedAt, updatedAt: Number.isFinite(reported) && reported <= checkedAt ? reported : null };
            cache.set(url, result);
            while (cache.size > 40) cache.delete(cache.keys().next().value);
            return result;
        } catch (error) {
            aborted(signal);
            if (timeout) throw Error('NFL coverage took too long to load.');
            throw error;
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
    // All 272 regular-season fixtures, checked 2026-12-13 against the NFL
    // schedule (away@home) and ESPN's scoped scoreboard (event and team IDs).
    // https://media.nfl.com/content/dam/communications/football-communications/2026/news/05%2014%2026%20-%202026%20NFL%20Schedule%20-%20By%20Week.pdf
    // https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=2026&seasontype=2&week=1
    // Unknown seasons, changes and missing fixtures defer to the provider.
    const regular2026 = {
        1: '401872656:NE@SEA 401872657:SF@LAR 401872658:ATL@PIT 401872659:BAL@IND 401872660:BUF@HOU 401872661:CHI@CAR 401872922:CLE@JAX 401872923:NO@DET 401872924:NYJ@TEN 401872925:TB@CIN 401872926:ARI@LAC 401872927:GB@MIN 401872928:MIA@LV 401872929:WAS@PHI 401872930:DAL@NYG 401872931:DEN@KC',
        2: '401872932:DET@BUF 401872933:CAR@ATL 401872934:CIN@HOU 401872935:CLE@TB 401872936:GB@NYJ 401872937:MIN@CHI 401872938:NO@BAL 401872939:PHI@TEN 401872940:JAX@DEN 401872941:LV@LAC 401872942:MIA@SF 401872943:SEA@ARI 401872944:WAS@DAL 401872945:IND@KC 401872946:PIT@NE 401872947:NYG@LAR',
        3: '401872948:ATL@GB 401872949:CAR@CLE 401872950:CIN@PIT 401872951:HOU@IND 401872952:KC@MIA 401872953:LAC@BUF 401872954:NYJ@DET 401872955:SEA@WAS 401872956:TEN@NYG 401872957:NE@JAX 401872958:ARI@SF 401872959:MIN@TB 401872960:BAL@DAL 401872961:LV@NO 401872962:LAR@DEN 401872963:PHI@CHI',
        4: '401872964:PIT@CLE 401872965:IND@WAS 401872966:ARI@NYG 401872967:DAL@HOU 401872968:GB@TB 401872969:JAX@CIN 401872970:LAR@PHI 401872971:NE@BUF 401872972:NYJ@CHI 401872973:TEN@BAL 401872974:MIA@MIN 401872975:DEN@SF 401872976:KC@LV 401872977:LAC@SEA 401872978:DET@CAR 401872979:ATL@NO',
        5: '401872980:TB@DAL 401872981:PHI@JAX 401872982:CIN@MIA 401872983:CLE@NYJ 401872984:HOU@TEN 401872985:IND@PIT 401872986:LV@NE 401872987:MIN@NO 401872988:NYG@WAS 401872989:DEN@LAC 401872990:CHI@GB 401872991:DET@ARI 401872992:SF@SEA 401872993:BAL@ATL 401872994:BUF@LAR',
        6: '401872995:SEA@DEN 401872996:HOU@JAX 401872997:BAL@CLE 401872998:CAR@PHI 401872999:CHI@ATL 401873000:NO@NYG 401873001:NYJ@NE 401873002:PIT@TB 401873003:TEN@IND 401873004:ARI@LAR 401873005:BUF@LV 401873006:LAC@KC 401873007:DAL@GB 401873008:WAS@SF',
        7: '401873009:DAL@PHI 401873010:NE@CHI 401873011:PIT@NO 401873012:CIN@BAL 401873013:CLE@TEN 401873014:IND@MIN 401873015:MIA@NYJ 401873016:NYG@HOU 401873017:SF@ATL 401873018:TB@CAR 401873019:DEN@ARI 401873020:GB@DET 401873021:LAR@LV 401873022:KC@SEA',
        8: '401873023:CAR@GB 401873024:ARI@DAL 401873025:ATL@TB 401873026:BAL@BUF 401873027:CLE@PIT 401873028:IND@JAX 401873029:LV@NYJ 401873030:MIN@DET 401873031:TEN@CIN 401873032:LAC@LAR 401873033:KC@DEN 401873034:NE@MIA 401873035:PHI@WAS 401873036:CHI@SEA',
        9: '401873037:JAX@BAL 401873038:CIN@ATL 401873039:CLE@NO 401873040:DAL@IND 401873041:DEN@CAR 401873042:DET@MIA 401873043:LAR@WAS 401873044:NYG@PHI 401873045:NYJ@KC 401873046:HOU@LAC 401873047:LV@SF 401873048:ARI@SEA 401873049:GB@NE 401873050:TB@CHI 401873051:BUF@MIN',
        10: '401873052:WAS@NYG 401873053:NE@DET 401873054:BUF@NYJ 401873055:CAR@NO 401873056:HOU@CLE 401873057:JAX@TEN 401873058:KC@ATL 401873059:MIA@IND 401873060:MIN@GB 401873061:LAR@ARI 401873062:SEA@LV 401873063:SF@DAL 401873064:PIT@CIN 401873065:LAC@BAL',
        11: '401873066:IND@HOU 401873067:ARI@KC 401873068:BAL@CAR 401873069:JAX@NYG 401873070:MIA@BUF 401873071:NO@CHI 401873072:TB@DET 401873073:TEN@DAL 401873074:NYJ@LAC 401873075:LV@DEN 401873076:PIT@PHI 401873077:MIN@SF 401873078:CIN@WAS',
        12: '401873079:GB@LAR 401873080:PHI@DAL 401873081:CHI@DET 401873082:KC@BUF 401873083:DEN@PIT 401873084:ATL@MIN 401873085:BAL@HOU 401873086:LV@CLE 401873087:NO@CIN 401873088:NYG@IND 401873089:NYJ@MIA 401873090:TEN@JAX 401873091:SEA@SF 401873092:WAS@ARI 401873093:NE@LAC 401873094:CAR@TB',
        13: '401873095:SF@NYG 401873096:KC@LAR 401873097:CIN@CLE 401873098:DET@ATL 401873099:GB@NO 401873100:JAX@CHI 401873101:LAC@TB 401873102:WAS@TEN 401873103:MIA@DEN 401873104:PHI@ARI 401873105:BUF@NE 401873106:CAR@MIN 401873107:HOU@PIT 401873108:DAL@SEA',
        14: '401873109:MIN@NE 401873110:ATL@CLE 401873111:CHI@MIA 401873112:DEN@NYJ 401873113:HOU@WAS 401873114:IND@PHI 401873115:NO@CAR 401873116:TB@BAL 401873117:TEN@DET 401873118:LAC@LV 401873119:KC@CIN 401873120:LAR@SF 401873121:NYG@SEA 401873122:BUF@GB 401873123:PIT@JAX',
        15: '401873124:SF@LAC 401873125:SEA@PHI 401873126:CHI@BUF 401873127:ATL@WAS 401873128:BAL@PIT 401873129:CIN@CAR 401873130:CLE@NYG 401873131:IND@TEN 401873132:JAX@HOU 401873133:MIA@GB 401873134:NO@TB 401873135:NYJ@ARI 401873136:DAL@LAR 401873137:DEN@LV 401873138:DET@MIN 401873139:NE@KC',
        16: '401873140:HOU@PHI 401873141:GB@CHI 401873142:BUF@DEN 401873143:LAR@SEA 401873144:CAR@PIT 401873145:CIN@IND 401873146:TB@ATL 401873147:WAS@MIN 401873148:ARI@NO 401873149:CLE@BAL 401873150:LAC@MIA 401873151:NE@NYJ 401873152:TEN@LV 401873153:SF@KC 401873154:JAX@DAL 401873155:NYG@DET',
        17: '401873156:BAL@CIN 401873157:DEN@NE 401873158:KC@LAC 401873159:LAR@TB 401873160:WAS@JAX 401873161:BUF@MIA 401873162:IND@CLE 401873163:MIN@NYJ 401873164:NO@ATL 401873165:NYG@DAL 401873166:PIT@TEN 401873167:SEA@CAR 401873168:LV@ARI 401873169:DET@CHI 401873170:PHI@SF 401873171:HOU@GB',
        18: '401873172:ATL@CAR 401873173:CHI@MIN 401873174:CLE@CIN 401873175:DAL@WAS 401873176:DET@GB 401873177:JAX@IND 401873178:LV@KC 401873179:LAC@DEN 401873180:MIA@NE 401873181:NYJ@BUF 401873182:PHI@NYG 401873183:PIT@BAL 401873184:SF@ARI 401873185:SEA@LAR 401873186:TB@NO 401873187:TEN@HOU',
    };
    const teamIds2026 = { ARI: '22', ATL: '1', BAL: '33', BUF: '2', CAR: '29', CHI: '3', CIN: '4', CLE: '5', DAL: '6', DEN: '7', DET: '8', GB: '9', HOU: '34', IND: '11', JAX: '30', KC: '12', LAC: '24', LAR: '14', LV: '13', MIA: '15', MIN: '16', NE: '17', NO: '18', NYG: '19', NYJ: '20', PHI: '21', PIT: '23', SEA: '26', SF: '25', TB: '27', TEN: '10', WAS: '28' };

    // Display parsing drops malformed games. Neither a partial feed nor a
    // changed pairing can advance an edition or date an archived forecast.
    function verifySchedule(result, phase, games, now) {
        const { data, updatedAt, checkedAt } = result;
        const unavailable = { fixturesVerified: false, firstKickoff: null, completionVerified: false, historicalFinalVerified:false };
        const manifest = Number(phase.season) === 2026 && Number(phase.seasontype) === 2 && regular2026[Number(phase.week)];
        if (!manifest || !Array.isArray(data.events) || !data.events.length || games.length !== data.events.length) return unavailable;
        const expected = new Set(manifest.split(' '));
        if (expected.size !== data.events.length || (data._wire && updatedAt == null)) return unavailable;
        const age = now - (updatedAt ?? checkedAt);
        // The relay caches upcoming games for three hours, active games for one minute.
        if (!Number.isFinite(age) || age < 0 || age > 3 * 3600000 + 60000) return unavailable;
        const scalar = value => typeof value === 'string' || typeof value === 'number';
        const number = value => scalar(value) ? num(value) : null;
        const scoped = value => number(value?.season?.year) === Number(phase.season) && number(value?.season?.type) === Number(phase.seasontype) && number(value?.week?.number) === Number(phase.week);
        if (!scoped(data)) return unavailable;
        const final = status => status?.type?.completed === true && status.type.state === 'post' && /^STATUS_FINAL(?:_|$)/.test(status.type.name || '');
        const scheduled = status => status?.type?.completed === false && status.type.state === 'pre' && status.type.name === 'STATUS_SCHEDULED';
        // The released regular season begins Wednesday, September 9. A
        // postponement into another NFL week requires a fresh verification.
        const weekStart = Date.UTC(2026, 8, 9 + (Number(phase.week) - 1) * 7);
        let completed = true, upcoming = true, first = Infinity, last = 0;
        for (const [index, event] of data.events.entries()) {
            const eventId = String(event?.id || ''), game = games[index];
            if (!scoped(event) || !scalar(event.id) || String(game?.id) !== eventId || !expected.delete(eventId + ':' + game.away + '@' + game.home)) return unavailable;
            if (!Array.isArray(event.competitions) || event.competitions.length !== 1) return unavailable;
            const competition = event.competitions[0], competitors = competition?.competitors;
            if (!scalar(competition?.id) || String(competition.id) !== eventId || !Array.isArray(competitors) || competitors.length !== 2) return unavailable;
            const kickoff = Date.parse(game.kickoff || '');
            if (!Number.isFinite(kickoff) || kickoff < weekStart || kickoff >= weekStart + 7 * 86400000 || (event.date && Date.parse(event.date) !== kickoff)) return unavailable;
            const statuses = [competition.status, event.status].filter(Boolean);
            if (!statuses.length || !statuses.every(scheduled) || kickoff <= now || competition.timeValid === false) upcoming = false;
            if (!statuses.length || !statuses.every(final) || !game.completed || game.state !== 'post' || kickoff > (updatedAt ?? checkedAt)) completed = false;
            first = Math.min(first, kickoff);
            last = Math.max(last, kickoff);
            for (const side of ['home', 'away']) {
                const team = competitors.find(t => t?.homeAway === side), teamId = team?.team?.id;
                if (!scalar(teamId) || !scalar(team.id) || String(teamId) !== String(team.id) || String(teamId) !== teamIds2026[game[side]]
                    || typeof team.team.abbreviation !== 'string' || abbr(team.team.abbreviation) !== game[side]) return unavailable;
                const score = number(team.score);
                if (!Number.isInteger(score) || score < 0 || score !== game[side + 'Score']) completed = false;
                if (team.score != null && score !== 0) upcoming = false;
            }
        }
        // The relay keeps a three-hour cache outside its 48-hour live window.
        // Only scorecard checks of posted weeks use that historical evidence.
        // Advancing the current edition still requires a fresh final feed.
        return { fixturesVerified: true, firstKickoff: upcoming ? first : null,
            completionVerified: completed && age<=3*60000,
            historicalFinalVerified: completed && (updatedAt??checkedAt)-last>48*3600000 };
    }
    async function loadWeek({ phase, ...options }) {
        const season = String(phase?.season || ''), week = Number(phase?.week), type = Number(phase?.seasontype);
        if (!/^\d{4}$/.test(season) || !Number.isInteger(week) || week < 1 || week > 22 || ![1, 2, 3].includes(type)) throw Error('The current NFL week could not be verified.');
        const result = await request(`season=${season}&week=${week}&seasontype=${type}`, options);
        if (!Array.isArray(result.data.events)) throw Error('The NFL scoreboard could not be verified.');
        const games = root.App.NflContext.parseScores(result.data);
        return { status: 'ready', games, ...verifySchedule(result, phase, games, (options.now || Date.now)()), checkedAt: result.checkedAt, updatedAt: result.updatedAt };
    }
    function parseSummary(data, game) {
        const event = String(game?.id || ''), competition = data?.header?.competitions?.[0];
        if (!/^\d{6,12}$/.test(event) || String(data?.header?.id) !== event || !competition) throw Error('Full player stats are unavailable from this feed. The scoring summary remains available.');
        const competitors = competition.competitors || [];
        const home = competitors.find(t => t.homeAway === 'home'), away = competitors.find(t => t.homeAway === 'away');
        if (!home || !away || abbr(home.team?.abbreviation) !== abbr(game.home) || abbr(away.team?.abbreviation) !== abbr(game.away)) throw Error('The returned box score does not match this game.');
        const validTeams = new Map(competitors.map(t => [String(t.team?.id || t.id), t]));
        const seenTeams = new Set();
        const teams = (data.boxscore?.players || []).filter(t => validTeams.has(String(t.team?.id))).map(t => {
            const id = String(t.team.id);
            if (seenTeams.has(id)) throw Error('The player box score contains duplicate teams.');
            seenTeams.add(id);
            const original = validTeams.get(id);
            const groups = (t.statistics || []).filter(s => categories[s.name] && Array.isArray(s.keys) && s.keys.length && new Set(s.keys).size === s.keys.length).map(s => ({
                id: s.name, label: categories[s.name], columns: s.keys.map((key, i) => ({ key, label: text(s.labels?.[i]) || key, description: text(s.descriptions?.[i]) || text(s.labels?.[i]) || key })),
                players: (s.athletes || []).filter(a => text(a.athlete?.displayName) && Array.isArray(a.stats)).map(a => ({ id: String(a.athlete.id || a.athlete.displayName), name: a.athlete.displayName,
                    values: s.keys.map((key, i) => a.stats[i] == null || String(a.stats[i]).trim() === '' ? null : String(a.stats[i])),
                    stats: Object.fromEntries(s.keys.map((key, i) => [key, a.stats[i] == null ? null : String(a.stats[i])])) })),
            }));
            return { id, name: original.team.displayName || original.team.abbreviation, abbr: abbr(original.team.abbreviation), groups };
        }).sort((a, b) => (a.abbr === abbr(game.away) ? -1 : b.abbr === abbr(game.away) ? 1 : 0));
        const status = competition.status?.type || {};
        const summaryGame = { id: event, home: abbr(home.team.abbreviation), away: abbr(away.team.abbreviation), homeName: home.team.displayName, awayName: away.team.displayName,
            homeScore: num(home.score), awayScore: num(away.score), completed: !!status.completed, state: status.state, shortDetail: status.shortDetail };
        const statNames = ['firstDowns', 'totalYards', 'netPassingYards', 'rushingYards', 'turnovers', 'thirdDownEff', 'fourthDownEff', 'possessionTime'];
        const teamStats = (data.boxscore?.teams || []).filter(t => validTeams.has(String(t.team?.id))).map(t => ({ abbr: abbr(validTeams.get(String(t.team.id)).team.abbreviation), stats: (t.statistics || []).filter(s => statNames.includes(s.name)).map(s => ({ key: s.name, label: text(s.label) || s.name, value: s.displayValue == null ? null : String(s.displayValue) })) }));
        return { eventId: event, game: summaryGame, teams, teamStats, statsSource: 'ESPN', status: teams.some(t => t.groups.some(g => g.players.length)) ? 'ready' : 'empty', source: `https://www.espn.com/nfl/boxscore/_/gameId/${event}` };
    }
    const sleeperColumns = {
        passing: [['pass_cmp', 'CMP', 'Completions'], ['pass_att', 'ATT', 'Pass attempts'], ['pass_yd', 'YDS', 'Passing yards', 'passingYards'], ['pass_td', 'TD', 'Passing touchdowns', 'passingTouchdowns'], ['pass_int', 'INT', 'Interceptions'], ['pass_sack', 'SACK', 'Times sacked']],
        rushing: [['rush_att', 'CAR', 'Carries', 'rushingAttempts'], ['rush_yd', 'YDS', 'Rushing yards', 'rushingYards'], ['rush_td', 'TD', 'Rushing touchdowns', 'rushingTouchdowns'], ['rush_lng', 'LONG', 'Longest rush']],
        receiving: [['rec', 'REC', 'Receptions', 'receptions'], ['rec_tgt', 'TGTS', 'Receiving targets', 'receivingTargets'], ['rec_yd', 'YDS', 'Receiving yards', 'receivingYards'], ['rec_td', 'TD', 'Receiving touchdowns', 'receivingTouchdowns'], ['rec_lng', 'LONG', 'Longest reception']],
        fumbles: [['fum', 'FUM', 'Fumbles'], ['fum_lost', 'LOST', 'Fumbles lost']],
        defensive: [['idp_tkl_solo', 'SOLO', 'Solo tackles'], ['idp_tkl_ast', 'AST', 'Assisted tackles'], ['idp_sack', 'SACK', 'Sacks'], ['idp_int', 'INT', 'Interceptions'], ['idp_pass_def', 'PD', 'Passes defended'], ['idp_def_td', 'TD', 'Defensive touchdowns']],
        kicking: [['fgm', 'FGM', 'Field goals made'], ['fga', 'FGA', 'Field goals attempted'], ['fgm_lng', 'LONG', 'Longest field goal'], ['xpm', 'XPM', 'Extra points made'], ['xpa', 'XPA', 'Extra points attempted']],
    };
    function parseSleeper(rows, game) {
        const year = String(game.season || ''), week = Number(game.week), phase = ({ 1: 'pre', 2: 'regular', 3: 'post' })[game.seasontype];
        if (!Array.isArray(rows) || !/^\d{4}$/.test(year) || !Number.isInteger(week) || !phase || !Number.isFinite(Date.parse(game.kickoff || ''))) throw Error('This game’s player-stat edition could not be verified.');
        const kickoff = new Date(game.kickoff), dates = new Set([kickoff.toISOString().slice(0, 10), new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(kickoff)]);
        const home = abbr(game.home), away = abbr(game.away);
        const matching = rows.filter(r => String(r.season) === year && Number(r.week) === week && r.season_type === phase && r.category === 'stat' && dates.has(r.date)
            && ((abbr(r.team) === home && abbr(r.opponent) === away) || (abbr(r.team) === away && abbr(r.opponent) === home)));
        const gameIds = new Set(matching.map(r => String(r.game_id || '')).filter(Boolean));
        if (gameIds.size !== 1 || matching.some(r => !r.game_id) || ![home, away].every(team => matching.some(r => abbr(r.team) === team))) throw Error('The player stats could not be matched to both teams and this game date.');
        const teams = [{ id: away, abbr: away, name: game.awayName || away }, { id: home, abbr: home, name: game.homeName || home }].map(team => {
            const unique = new Map();
            matching.filter(r => abbr(r.team) === team.abbr && /^\d+$/.test(String(r.player_id || '')) && r.player?.position !== 'DEF' && r.stats && (r.player?.first_name || r.player?.last_name)).forEach(r => {
                if (unique.has(String(r.player_id)) && JSON.stringify(unique.get(String(r.player_id)).stats) !== JSON.stringify(r.stats)) throw Error('Conflicting player stat rows could not be verified.');
                unique.set(String(r.player_id), r);
            });
            const groups = Object.entries(sleeperColumns).map(([id, columns]) => ({ id, label: categories[id], columns: columns.map(([key, label, description, canonical]) => ({ key: canonical || key, label, description })),
                players: [...unique.values()].filter(r => columns.some(([key]) => num(r.stats[key]) != null)).map(r => ({ id: String(r.player_id), name: [r.player.first_name, r.player.last_name].filter(Boolean).join(' '),
                    values: columns.map(([key]) => num(r.stats[key]) == null ? null : String(r.stats[key])), stats: Object.fromEntries(columns.map(([key, , , canonical]) => [canonical || key, num(r.stats[key]) == null ? null : String(r.stats[key])])) })).sort((a, b) => {
                        const rankKey = ({ passing: 'passingYards', rushing: 'rushingYards', receiving: 'receivingYards', fumbles: 'fum', defensive: 'idp_tkl_solo', kicking: 'fgm' })[id];
                        return (num(b.stats[rankKey]) || 0) - (num(a.stats[rankKey]) || 0) || a.name.localeCompare(b.name);
                    }),
            }));
            return { ...team, groups };
        });
        return { eventId: String(game.id), providerGameId: [...gameIds][0], game: { ...game }, teams, teamStats: [], statsSource: 'Sleeper',
            status: teams.some(t => t.groups.some(g => g.players.length)) ? 'ready' : 'empty', source: `https://api.sleeper.com/stats/nfl/${year}/${week}?season_type=${phase}` };
    }
    async function loadBoxScore({ game, ...options }) {
        if (!/^\d{6,12}$/.test(String(game?.id || ''))) throw Error('A verified game ID is needed to open player stats.');
        const phase = ({ 1: 'pre', 2: 'regular', 3: 'post' })[game.seasontype];
        if (/^\d{4}$/.test(String(game.season)) && Number.isInteger(Number(game.week)) && Number(game.week) > 0 && Number(game.week) <= 22 && phase) {
            try {
                const result = await request(`https://api.sleeper.com/stats/nfl/${game.season}/${Number(game.week)}?season_type=${phase}`, options);
                return { ...parseSleeper(result.data, game), checkedAt: result.checkedAt, updatedAt: null };
            } catch (error) { aborted(options.signal); /* A verified ESPN summary is the alternate source. */ }
        }
        const result = await request('event=' + game.id, options);
        return { ...parseSummary(result.data, game), checkedAt: result.checkedAt, updatedAt: result.updatedAt };
    }
    function quarterContext(game) {
        const home = game.homePeriods || [], away = game.awayPeriods || [];
        if (!game.completed || home.length < 4 || home.length !== away.length) return '';
        const valid = rows => rows.every((p, i) => p.period === i + 1 && num(p.value) != null && num(p.value) >= 0);
        if (!valid(home) || !valid(away) || home.reduce((n, p) => n + Number(p.value), 0) !== num(game.homeScore) || away.reduce((n, p) => n + Number(p.value), 0) !== num(game.awayScore) || game.homeScore === game.awayScore) return '';
        const winnerHome = Number(game.homeScore) > Number(game.awayScore), w = winnerHome ? home : away, l = winnerHome ? away : home;
        const name = winnerHome ? game.homeName || game.home : game.awayName || game.away;
        const opponent = winnerHome ? game.awayName || game.away : game.homeName || game.home;
        const sum = (rows, end) => rows.slice(0, end).reduce((n, p) => n + Number(p.value), 0);
        if (sum(w, 3) < sum(l, 3)) return `${name} erased a ${sum(l, 3) - sum(w, 3)}-point deficit after three quarters.`;
        if (sum(w, 2) < sum(l, 2)) return `${name} trailed ${sum(l, 2)}–${sum(w, 2)} at halftime, then outscored ${opponent} ${sum(w, w.length) - sum(w, 2)}–${sum(l, l.length) - sum(l, 2)} the rest of the way.`;
        const secondW = sum(w, w.length) - sum(w, 2), secondL = sum(l, l.length) - sum(l, 2);
        if (secondW - secondL >= 10) return `${name} outscored ${opponent} ${secondW}–${secondL} after halftime.`;
        const decisive = w.map((p, i) => ({ period: i + 1, own: Number(p.value), opp: Number(l[i].value) })).filter(p => p.period <= 4 && p.own >= 14 && p.own - p.opp >= 10).sort((a, b) => (b.own - b.opp) - (a.own - a.opp))[0];
        return decisive ? `${name} outscored ${opponent} ${decisive.own}–${decisive.opp} in the ${['first', 'second', 'third', 'fourth'][decisive.period - 1]} quarter.` : '';
    }
    function performances(box) {
        const out = [];
        (box?.teams || []).forEach(team => team.groups.filter(g => ['passing', 'rushing', 'receiving'].includes(g.id)).forEach(group => group.players.forEach(player => {
            const s = player.stats, passing = group.id === 'passing', rushing = group.id === 'rushing';
            const yards = num(s[passing ? 'passingYards' : rushing ? 'rushingYards' : 'receivingYards']);
            if (yards == null) return;
            const touchdowns = num(s[passing ? 'passingTouchdowns' : rushing ? 'rushingTouchdowns' : 'receivingTouchdowns']);
            const catches = num(s.receptions), attempts = num(s.rushingAttempts), targets = num(s.receivingTargets);
            let line = passing ? `${player.name} threw for ${yards} yards` : rushing ? `${player.name} ran for ${yards} yards` : catches != null ? `${player.name} caught ${catches} pass${catches === 1 ? '' : 'es'} for ${yards} yards` : `${player.name} had ${yards} receiving yards`;
            if (touchdowns > 0) line += ` and ${touchdowns} touchdown${touchdowns === 1 ? '' : 's'}`;
            if (rushing && attempts != null) line += ` on ${attempts} carr${attempts === 1 ? 'y' : 'ies'}`;
            if (!passing && !rushing && targets != null) line += ` on ${targets} target${targets === 1 ? '' : 's'}`;
            out.push({ id: player.id, team: team.abbr, text: line + '.', weight: (touchdowns || 0) * 80 + yards / (passing ? 3 : 1) });
        })));
        return out.sort((a, b) => b.weight - a.weight);
    }
    function recap(game, box) {
        const h = num(game.homeScore), a = num(game.awayScore), final = game.completed && h != null && a != null;
        if (!final) return { headline: game.state === 'in' ? 'In progress' : '', body: '', spotlight: [] };
        const winnerHome = h > a, winner = winnerHome ? game.homeName || game.home : game.awayName || game.away, loser = winnerHome ? game.awayName || game.away : game.homeName || game.home;
        const headline = h === a ? `${game.away} and ${game.home} finish in a ${h}–${a} tie` : `${winner} ${Math.abs(h - a) <= 3 ? 'edge' : 'beat'} ${loser}, ${Math.max(h, a)}–${Math.min(h, a)}${/OT/i.test(game.shortDetail || '') ? ' in overtime' : ''}`;
        const compatible = box?.game?.completed && box.game.homeScore === h && box.game.awayScore === a;
        const candidates = compatible ? performances(box) : [];
        const seen = new Set();
        const spotlight = candidates.filter(p => { if (seen.has(p.id)) return false; seen.add(p.id); return true; }).slice(0, 2).map(p => p.text);
        if (!spotlight.length) {
            const leader = (game.leaders || []).find(l => l.name && l.stats && l.category === 'Receiving') || (game.leaders || []).find(l => l.name && l.stats);
            if (leader) spotlight.push(`${leader.name}: ${leader.stats}${leader.team ? ` (${leader.team})` : ''}.`);
        }
        return { headline, body: quarterContext(game), spotlight };
    }
    root.WrWireNfl = { loadWeek, loadBoxScore, parseSummary, parseSleeper, recap };
})(typeof window !== 'undefined' ? window : globalThis);
