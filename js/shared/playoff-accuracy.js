// Grade only forecasts actually saved before kickoff. Recompute from the
// latest posted scores each time so corrections never count as another game.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const leagueKey = league => String(league?.league_id || league?.id || '');
    const pct = n => Number.isFinite(n) && n >= 0 && n <= 100;
    const empty = () => ({available:false, groups:[], baselines:0, tiesExcluded:0});
    const members = (ids, set) => ids.length === set.size && new Set(ids).size === ids.length && ids.every(id=>set.has(id));
    const totals = (values, expected) => Math.abs(values.reduce((n,p)=>n+p,0)-expected)<1e-6;

    function latest(entries, week, model, ids, slots, now) {
        if (!Array.isArray(entries)) return null;
        let best = null;
        for (const e of entries) {
            if (!e?.version || e.modelVersion !== model || e.week !== week || (e.picks && Object.keys(e.picks).length) ||
                !Number.isFinite(e.recordedAt) || !Number.isFinite(e.firstKickoff) ||
                e.recordedAt <= 0 || e.recordedAt >= e.firstKickoff || e.firstKickoff > now ||
                !Array.isArray(e.games) || !Array.isArray(e.rows) ||
                !members(e.games.flatMap(g=>[String(g?.a),String(g?.b)]),ids) ||
                !members(e.rows.map(r=>String(r?.id)),ids) || !e.games.every(g=>pct(g.winPctA)) ||
                !e.rows.every(r=>pct(r.playoffPct) && (r.byePct===null || pct(r.byePct)) && (r.titlePct===null || pct(r.titlePct)) &&
                    Array.isArray(r.seedPcts) && r.seedPcts.length===slots && r.seedPcts.every(pct) &&
                    totals(r.seedPcts,r.playoffPct)) ||
                !e.rows[0].seedPcts.every((_,i)=>totals(e.rows.map(r=>r.seedPcts[i]),100))) continue;
            if (!best || e.recordedAt >= best.recordedAt) best=e;
        }
        return best;
    }

    // Only the verified first round and its explicit byes establish the field.
    // Sleeper game order, roster numbers and the simulator cannot establish seeds.
    function outcomes(league, bracket, ids, slots, end) {
        const rounds=bracket?.rounds, first=rounds?.[0];
        if (bracket?.status!=='ready' || bracket.provisional!==false || leagueKey(bracket.league)!==leagueKey(league) ||
            String(bracket.season)!==String(league.season) || String(bracket.league.season)!==String(league.season) ||
            !Array.isArray(rounds) || rounds.length!==Math.ceil(Math.log2(slots)) ||
            !Array.isArray(first?.byes) || !Array.isArray(first?.games) ||
            first.byes.length!==2**rounds.length-slots || first.games.some(g=>!Array.isArray(g?.teams) || g.teams.length!==2)) return null;
        const byes=new Set(first.byes.map(t=>String(t?.id)));
        const opening=first.games.flatMap(g=>g.teams.map(t=>String(t?.id)));
        const field=new Set([...byes,...opening]);
        if (field.size!==slots || opening.length+first.byes.length!==slots || ![...field].every(id=>ids.has(id))) return null;
        const result={field,byes};
        const seeds=bracket.seedsVerified===true && Array.isArray(bracket.seeds) && bracket.seeds.map(String);
        if (seeds && members(seeds,field) && members(seeds.slice(0,byes.size),byes)) result.seeds=seeds;

        // A completed final also requires a consistent path through every round.
        const dates=App.PlayoffSeeding?.roundWeeks?.(bracket.league.settings);
        if (dates?.length!==rounds.length || dates[0][0]!==end+1) return result;
        let playing=new Set(opening);
        for (const [i,r] of rounds.entries()) {
            if (!Array.isArray(r?.games) || !Array.isArray(r.weeks) || r.weeks.length!==dates[i].length ||
                dates[i].some((week,j)=>week!==r.weeks[j]) ||
                !r.games.every(g=>g?.status==='final' && Array.isArray(g.teams) && g.teams.length===2 &&
                    g.teams.some(t=>String(t?.id)===String(g.winnerId))) ||
                !members(r.games.flatMap(g=>g.teams.map(t=>String(t?.id))),playing)) return result;
            playing=new Set(r.games.map(g=>String(g.winnerId)));
            if (i===0) byes.forEach(id=>playing.add(id));
        }
        if (playing.size===1) {
            result.champion=[...playing][0];
            result.finalWeek=rounds.at(-1).weeks.at(-1);
        }
        return result;
    }

    function evaluate({league, ledger, throughWeek, bracket, modelVersions=[App.PlayoffOdds?.VERSION]}={}) {
        const storage=App.AccountStorage, owner=storage?.owner?.(), settings=league?.settings || {};
        const leagueId=leagueKey(league), season=String(league?.season), provider=league?.platform || league?.provider || 'sleeper';
        const start=Number(settings.start_week ?? 1), end=Number(settings.playoff_week_start)-1;
        const slots=Number(settings.playoff_teams), posted=settings.last_scored_leg;
        if (!owner || !storage.get || !App.LeagueLiveScores?.supported?.(league) || !/^\d{4}$/.test(season) ||
            !Array.isArray(league?.rosters) || league.rosters.some(r=>!r || (r.league_id!=null && String(r.league_id)!==leagueId)) ||
            [league.platform,league.provider].some(p=>p && String(p).toLowerCase()!=='sleeper') ||
            (ledger?.leagueId!=null && String(ledger.leagueId)!==leagueId) ||
            (ledger?.season!=null && String(ledger.season)!==season) ||
            !Number.isInteger(throughWeek) || !Number.isInteger(posted) || posted<throughWeek || posted>18 ||
            !Number.isInteger(end) || end>18 || throughWeek>end || !Number.isInteger(slots) || slots<2 ||
            ledger?.complete===false || !Array.isArray(ledger?.rows) || ledger.rows.some(r=>!r) || !Array.isArray(modelVersions)) return empty();
        const rows=App.PlayoffOdds?.standings?.(league,ledger,throughWeek);
        if (!rows || rows.length<=slots) return empty();
        const byId=new Map(rows.map(r=>[r.id,r])), ids=new Set(byId.keys());
        const actual=throughWeek===end ? outcomes(league,bracket,ids,slots,end) : null;
        const groups=new Map(), now=Date.now();
        let baselines=0, tiesExcluded=0;
        for (const modelVersion of new Set(modelVersions)) {
            if (typeof modelVersion!=='string' || !modelVersion) continue;
            // Horizon is the number of weeks from the forecast cutoff to the target.
            const grade=(target,horizon,probability,won,seed)=>{
                if (!pct(probability)) return;
                const key=JSON.stringify([modelVersion,target,horizon,seed]);
                if (!groups.has(key)) groups.set(key,{provider,leagueId,season,modelVersion,target,horizon,
                    ...(seed ? {seed} : {}),count:0,brier:0});
                const group=groups.get(key);
                group.count++;
                group.brier+=((probability/100)-Number(won))**2;
            };
            for (let week=start; week<=throughWeek; week++) {
                const key=['playoff-forecast',provider,leagueId,season,week,modelVersion].join(':');
                let entries;
                try { entries=storage.get(key,[]); } catch { return empty(); }
                if (storage.owner()!==owner) return empty();
                const entry=latest(entries,week,modelVersion,ids,slots,now);
                if (!entry) continue;
                baselines++;
                for (const {a,b,winPctA} of entry.games) {
                    const game=byId.get(String(a)).weekly[week-start];
                    if (game.opponentId!==String(b)) continue;
                    if (game.pts===game.opponentPoints) { tiesExcluded++; continue; }
                    grade('matchup',1,winPctA,game.pts>game.opponentPoints);
                }
                if (!actual) continue;
                const horizon=end-week+1;
                for (const r of entry.rows) {
                    const id=String(r.id);
                    grade('qualification',horizon,r.playoffPct,actual.field.has(id));
                    grade('bye',horizon,r.byePct,actual.byes.has(id));
                    actual.seeds?.forEach((winner,i)=>grade('seed',horizon,r.seedPcts[i],winner===id,i+1));
                    if (actual.champion) grade('title',actual.finalWeek-week+1,r.titlePct,actual.champion===id);
                }
            }
        }
        for (const g of groups.values()) g.brier/=g.count;
        return {diagnosticOnly:true,available:groups.size>0, groups:[...groups.values()], baselines, tiesExcluded};
    }
    // Local grades above are useful for diagnostics only. A published pair
    // needs TWO independent server receipts. No foreground render uploads
    // anything. The only write paths are saveForecast and saveOutcome.
    const stream='playoff-probabilities-v1';
    const limits={count:30,clusters:8,binCount:10,binClusters:4,seasons:12};
    const canonical=value=>App.ForecastLedger.canonical(value);
    const stamp=async body=>{
        const bytes=new TextEncoder().encode(canonical(body));
        const digest=await root.crypto.subtle.digest('SHA-256',bytes);
        return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
    };
    const envelope=(league,kind)=>({schemaVersion:1,mode:'shadow',stream,kind,provider:'sleeper',
        leagueId:leagueKey(league),season:String(league.season),slots:league.settings.playoff_teams,
        end:league.settings.playoff_week_start-1});
    const received=(receipt,id)=>{
        const time=Date.parse(receipt?.receivedAt);
        return receipt?.id===id && typeof receipt.receivedAt==='string' &&
            /T.*(?:Z|[+-]\d\d:\d\d)$/.test(receipt.receivedAt) && time>0 && time<=Date.now() ? time : null;
    };
    class Hold extends Error {}
    const check=(ok,message)=>{if (!ok) throw new Hold(message);};
    const reason=error=>error instanceof Hold ? error.message : 'The private forecast archive or its source data is unavailable.';
    const missing='League results could not be verified.';
    function context(league,signal) {
        const account=App.AccountStorage?.owner?.(), session=root.OD?.getSessionToken?.();
        check(account && session,'Sign in to use the private forecast archive.');
        check(App.ForecastLedger?.canonical && root.crypto?.subtle && App.ForecastArchive?.read,
            'The private forecast archive is unavailable.');
        check(App.LeagueLiveScores?.supported?.(league) && /^\d+$/.test(leagueKey(league)) &&
            /^\d{4}$/.test(String(league.season)) && ![league.provider,league.platform].some(x=>x && x!=='sleeper'),
        'A verified Sleeper league is required.');
        const active=()=>check(!signal?.aborted && account===App.AccountStorage.owner() &&
            session===root.OD?.getSessionToken?.(),'Account or league changed. Reopen the scorecard.');
        active();
        const json=async path=>{
            active();
            const r=await root.fetch('https://api.sleeper.app/v1/league/'+path,{signal,cache:'no-store',credentials:'omit'});
            check(r.ok,missing);
            const data=await r.json();
            active();
            return data;
        };
        return {active,json,signal};
    }
    async function source(ctx,id,year) {
        const info=await ctx.json(id), s=info?.settings;
        check(info?.league_id===id && String(info.season)===String(year) && info.sport==='nfl' &&
            Number.isInteger(s?.playoff_week_start) && s.playoff_week_start>1 && s.playoff_week_start<=19 &&
            Number.isInteger(s.playoff_teams) && s.playoff_teams>=2 && [0,1].includes(s.league_average_match??0) &&
            Number.isInteger(s.last_scored_leg) && s.last_scored_leg>=0 && s.last_scored_leg<=18,missing);
        return info;
    }
    async function roster(ctx,info) {
        const rosters=await ctx.json(info.league_id+'/rosters');
        check(Array.isArray(rosters) && rosters.length>info.settings.playoff_teams &&
            rosters.every(r=>Number.isInteger(r?.roster_id) && r.roster_id>0 &&
                (r.league_id==null || r.league_id===info.league_id)) &&
            new Set(rosters.map(r=>r.roster_id)).size===rosters.length,missing);
        return {...info,rosters,weeklyScores:undefined};
    }

    // Resolve the account on either side of every RPC. The server owns the
    // receipt time and the immutable ID. Never accept a receipt from localStorage,
    // a pasted timestamp, a caller-provided array or a different forecast stream.
    async function recover(ctx,info) {
        ctx.active();
        const entries=await App.ForecastArchive.read(info.league_id);
        ctx.active();
        check(Array.isArray(entries),'The forecast archive could not be read.');
        const records=[];
        for (const entry of entries) {
            if (entry?.record?.stream!==stream) continue;
            const {id,...body}=entry.record, time=received(entry.receipt,id);
            const expected=envelope(info,body.kind);
            if (!time || !['forecast','outcome'].includes(body.kind) ||
                !Object.keys(expected).every(k=>expected[k]===body[k]) ||
                !Array.isArray(body.rows) || await stamp(body)!==id) continue;
            records.push({...body,id,time});
        }
        return records.sort((a,b)=>b.time-a.time || b.id.localeCompare(a.id));
    }
    async function submit(ctx,body,after=0) {
        const id=await stamp(body);
        ctx.active();
        const receipt=await App.ForecastArchive.save({...body,id});
        ctx.active();
        const time=received(receipt,id);
        check(time>after,'No valid archive receipt was returned.');
        check(body.kind!=='forecast' || time<body.firstKickoff,'The archive received this forecast too late to grade.');
        return {saved:true,reason:'',receivedAt:receipt.receivedAt,week:body.week};
    }
    const failed=error=>({saved:false,reason:reason(error),receivedAt:null,week:null});
    const unchanged=(prior,reason)=>({saved:false,reason,week:prior.week,receivedAt:new Date(prior.time).toISOString()});
    async function saveForecast({league,sim,signal}={}) {
        try {
            const ctx=context(league,signal);
            const info=await roster(ctx,await source(ctx,leagueKey(league),league.season));
            const [current,calendar]=await Promise.all([App.PlayoffOdds.load({league:info,signal,force:true}),
                root.WrWireCalendar.load({signal,force:true})]);
            ctx.active();
            const result=current?.sim, s=result?.snapshot, week=s?.throughWeek+1;
            check(result?.available && !result.skipped && s && s.phase==='regular' && s.picks &&
                !Object.keys(s.picks).length && (!sim || sim.snapshot?.version===s.version) &&
                s.leagueId===info.league_id && s.season===String(info.season) && s.provider==='sleeper' &&
                s.modelVersion===App.PlayoffOdds.VERSION && s.sims===App.PlayoffOdds.TRIALS && s.seed===42 &&
                s.sims===result.simCount && s.throughWeek===info.settings.last_scored_leg,
            'Refresh the unpicked forecast before saving.');
            const now=Date.now();
            check(calendar?.fixturesVerified===true && !calendar.provisional && calendar.nfl?.season_type==='regular' &&
                String(calendar.nfl.season)===s.season && Number(calendar.nfl.display_week||calendar.nfl.week)===week &&
                Number.isFinite(calendar.firstKickoff) && calendar.firstKickoff>now &&
                calendar.checkedAt<=now && now-calendar.checkedAt<=120000,
            'A verified pre-kickoff window is required.');
            const body={...envelope(info,'forecast'),week,firstKickoff:calendar.firstKickoff,
                modelVersion:s.modelVersion,version:s.version,seed:s.seed,sims:s.sims,throughWeek:s.throughWeek,
                ruleRevision:s.ruleRevision,scoringRevision:s.scoringRevision,ownershipRevision:s.ownershipRevision,
                rows:result.rows.map(({id,playoffPct,byePct,titlePct,seedPcts})=>({id,playoffPct,byePct,titlePct,seedPcts})),
                games:result.games.map(({week,a,b,winPctA})=>({week,a,b,winPctA}))};
            check(validForecast(body,info),'The schedule or probabilities are incomplete.');
            const prior=(await recover(ctx,info)).find(r=>r.week===week && r.modelVersion===s.modelVersion && validForecast(r,info));
            if (prior) {
                if (prior.version===s.version && prior.firstKickoff===body.firstKickoff) {
                    return unchanged(prior,'This forecast is already saved.');
                }
                body.replaces=prior.id;
            }
            check(Date.now()<body.firstKickoff,'Kickoff has passed.');
            return await submit(ctx,body);
        } catch (error) { return failed(error); }
    }
    function validForecast(r,info) {
        const ids=new Set(info.rosters.map(t=>String(t.roster_id)));
        if (r.kind!=='forecast' || !r.version || typeof r.modelVersion!=='string' || !r.modelVersion ||
            'picks' in r || !Number.isInteger(r.week) || r.week!==r.throughWeek+1 ||
            r.week<(info.settings.start_week??1)+2 || r.week>r.end ||
            !Number.isInteger(r.firstKickoff) || !(r.firstKickoff>(r.time??0)) ||
            !Array.isArray(r.games) || r.games.length*2!==ids.size*(r.end-r.week+1) ||
            !r.games.every(g=>g && pct(g.winPctA) && ids.has(g.a) && ids.has(g.b)) ||
            !r.rows.every(t=>t && ids.has(t.id)) || !members(r.rows.map(t=>t.id),ids)) return false;
        for (let i=r.week;i<=r.end;i++) {
            if (!members(r.games.filter(g=>g.week===i).flatMap(g=>[g.a,g.b]),ids)) return false;
        }
        if (!r.rows.every(t=>pct(t.playoffPct) && Array.isArray(t.seedPcts) && t.seedPcts.length===r.slots &&
            t.seedPcts.every(pct) && totals(t.seedPcts,t.playoffPct))) return false;
        if (!r.rows[0].seedPcts.every((_,i)=>totals(r.rows.map(t=>t.seedPcts[i]),100))) return false;
        const valid=(k,n)=>r.rows.every(t=>t[k]===null) ||
            (r.rows.every(t=>pct(t[k]) && t[k]<=t.playoffPct+1e-6) && totals(r.rows.map(t=>t[k]),n*100));
        return valid('titlePct',1) && valid('byePct',2**Math.ceil(Math.log2(r.slots))-r.slots);
    }
    // Re-fetch the actual first kickoff independently of archived claims.
    // Every relevant week must have a complete, finalized fixture manifest.
    function clockFor(info,ctx) {
        const checks=new Map();
        return async week=>{
            if (!checks.has(week)) {
                checks.set(week,(async()=>{
                    const result=await root.WrWireNfl.loadWeek({phase:{season:info.season,week,seasontype:2},
                        signal:ctx.signal,force:true});
                    if (result?.fixturesVerified!==true ||
                        !(result.completionVerified===true || result.historicalFinalVerified===true) ||
                        !Array.isArray(result.games) || !result.games.length ||
                        !result.games.every(g=>g.completed===true && g.state==='post')) return null;
                    const kickoffs=result.games.map(g=>Date.parse(g.kickoff));
                    return kickoffs.every(t=>Number.isFinite(t) && t>0 && t<Date.now()) ?
                        {first:Math.min(...kickoffs),last:Math.max(...kickoffs)} : null;
                })().catch(()=>null));
            }
            const value=await checks.get(week);
            ctx.active();
            return value;
        };
    }
    async function posted(ctx,info) {
        const s=info.settings, start=s.start_week??1, end=s.playoff_week_start-1;
        const week=Math.min(s.last_scored_leg,end);
        check(week>=start,'No completed week is available.');
        const ledger=await App.Luck.build({league:info,throughWeek:week,signal:ctx.signal,force:true});
        ctx.active();
        const teams=ledger.complete && App.PlayoffOdds.standings(info,ledger,week);
        check(teams && teams.length===info.rosters.length,missing);
        const rows=Array.from({length:week-start+1},(_,i)=>({week:i+start,
            games:teams.flatMap(t=>{
                const g=t.weekly[i];
                return t.id<g.opponentId ? [{a:t.id,b:g.opponentId,scoreA:g.pts,scoreB:g.opponentPoints}] : [];
            })}));
        let field=null;
        if (week===end && root.WrWirePlayoffs?.load) {
            const bracket=await root.WrWirePlayoffs.load({league:info,signal:ctx.signal,force:true}).catch(()=>null);
            ctx.active();
            const actual=outcomes(info,bracket,new Set(teams.map(t=>t.id)),s.playoff_teams,end);
            if (actual) field={qualified:[...actual.field].sort(),byes:[...actual.byes].sort(),
                seeds:actual.seeds??null,champion:actual.champion??null,finalWeek:actual.finalWeek??null};
        }
        return {...envelope(info,'outcome'),week,rows,field};
    }
    async function saveOutcome({league,signal}={}) {
        try {
            const ctx=context(league,signal), id=leagueKey(league);
            const info=await roster(ctx,await source(ctx,id,league.season));
            const archive=await recover(ctx,info), clock=clockFor(info,ctx);
            const week=Math.min(info.settings.last_scored_leg,info.settings.playoff_week_start-1);
            const candidates=archive.filter(r=>validForecast(r,info) && r.week<=week);
            check(candidates.length,'No eligible pregame forecast for the posted weeks.');
            const closed=await clock(week);
            check(closed,'Waiting for verified final results.');
            let matched=false;
            for (const r of candidates) {
                if ((await clock(r.week))?.first===r.firstKickoff) { matched=true; break; }
            }
            check(matched,'No forecast receipt matched the verified kickoff.');
            const body=await posted(ctx,info);
            const final=body.field?.champion && await clock(body.field.finalWeek);
            if (body.field?.champion) check(final,'Waiting for a verified championship result.');
            const prior=archive.find(r=>r.kind==='outcome');
            if (prior) {
                check(prior.week<=week,'The available results are older than the last save.');
                if (canonical(prior.rows)===canonical(body.rows) && canonical(prior.field)===canonical(body.field)) {
                    return unchanged(prior,'These results are already saved.');
                }
                // An A → B → A correction needs a new receipt even when the
                // scores exactly match an older snapshot.
                body.replaces=prior.id;
            }
            return await submit(ctx,body,final?.last??closed.last);
        } catch (error) { return failed(error); }
    }

    // Delete the whole league-week (or season) in each replicate. Rival
    // rosters, byes and mutually exclusive seed awards never act as separate
    // independent trials. Intervals describe this sample, not future accuracy.
    const mean=values=>values.reduce((sum,x)=>sum+x,0)/values.length;
    const t975=[0,12.7062,4.30265,3.18245,2.77645,2.57058,2.44691,2.364624252,2.30601,2.26216,2.22814,
        2.20099,2.17881,2.16037,2.14479,2.13145,2.11991,2.10982,2.10093,2.09302,2.08596,2.07961,2.07387,
        2.06866,2.0639,2.05954,2.05553,2.05183,2.04841,2.04523,2.04228];
    function interval(rows,metric,low=0) {
        const cohorts=new Map();
        let sum=0;
        for (const row of rows) {
            const cluster=cohorts.get(row.cluster) || {n:0,value:0};
            sum+=row[metric]; cluster.value+=row[metric]; cluster.n++;
            cohorts.set(row.cluster,cluster);
        }
        const n=cohorts.size, avg=sum/rows.length;
        const deleted=Array.from(cohorts.values(),c=>(sum-c.value)/(rows.length-c.n));
        const center=mean(deleted);
        const se=Math.sqrt((n-1)*mean(deleted.map(x=>(x-center)**2)));
        // Identical cluster means give no usable estimate of dispersion.
        if (!(se>1e-12)) return [low,1];
        const radius=se*t975[Math.min(n-1,30)];
        return [Math.max(low,avg-radius),Math.min(1,avg+radius)];
    }
    function summarize({rows,...meta}) {
        const size=sample=>({count:sample.length,clusters:new Set(sample.map(r=>r.cluster)).size});
        const {count,clusters}=size(rows);
        const published=count>=limits.count && clusters>=limits.clusters;
        const stats={...meta,seasons:[...new Set(rows.map(r=>r.season))].sort(),count,clusters,published,
            brier:null,baselineBrier:null,difference:null,interval:null,comparisonInterval:null,
            referenceForecast:null,observed:null,observedInterval:null,reliability:[]};
        if (!published) return stats;
        for (let i=0;i<5;i++) {
            const sample=rows.filter(r=>Math.min(4,Math.floor(r.p*5))===i);
            const coverage=size(sample);
            if (coverage.count<limits.binCount || coverage.clusters<limits.binClusters) continue;
            stats.reliability.push({...coverage,lower:i/5,upper:(i+1)/5,forecast:mean(sample.map(r=>r.p)),
                referenceForecast:mean(sample.map(r=>r.reference)),observed:mean(sample.map(r=>r.y)),interval:interval(sample,'y')});
        }
        return {...stats,brier:mean(rows.map(r=>r.loss)),baselineBrier:mean(rows.map(r=>r.baseline)),
            difference:mean(rows.map(r=>r.difference)),interval:interval(rows,'loss'),
            comparisonInterval:interval(rows,'difference',-1),
            referenceForecast:mean(rows.map(r=>r.reference)),observed:mean(rows.map(r=>r.y)),observedInterval:interval(rows,'y')};
    }
    async function scorecard({league,signal}={}) {
        const blank={available:false,groups:[],modelVersions:[],verified:0,eligible:0,tiesExcluded:0};
        try {
            const ctx=context(league,signal), leagueId=leagueKey(league), season=String(league.season);
            const groups=new Map(), models=new Set(), seen=new Set();
            let eligible=0, verified=0, tiesExcluded=0, correction=false, incomplete=false;
            let id=leagueId, year=Number(season);
            for (let depth=0;depth<limits.seasons;depth++) {
                if (!id || id==='0') break;
                if (!/^\d+$/.test(id) || seen.has(id)) { incomplete=true; break; }
                seen.add(id);
                let info;
                try { info=await source(ctx,id,year); }
                catch (e) { if (!depth) throw e; incomplete=true; break; }
                // No name-based or account-based cross-league pooling.
                const archive=await recover(ctx,info);
                id=String(info.previous_league_id||''); year--;
                if (!archive.length) continue;
                info=await roster(ctx,info);
                const selected=new Map();
                for (const r of archive) {
                    if (!validForecast(r,info)) continue;
                    const key=JSON.stringify([r.modelVersion,r.week]);
                    if (!selected.has(key)) selected.set(key,r);
                    models.add(r.modelVersion);
                }
                eligible+=selected.size;
                const result=archive.find(r=>r.kind==='outcome');
                if (!selected.size || !result) continue;
                const actual=await posted(ctx,info), clock=clockFor(info,ctx);
                if (!Number.isInteger(result.week) || result.week>actual.week) { incomplete=true; continue; }
                const close=await clock(result.week);
                if (!close || result.time<=close.last) { incomplete=true; continue; }
                const same=(a,b)=>canonical(a)===canonical(b);
                const weeks=new Map(actual.rows.filter(r=>r.week<=result.week).map(r=>[r.week,r]));
                for (const [week,row] of weeks) {
                    const signed=result.rows.filter(t=>t?.week===week);
                    if (signed.length!==1 || !same(signed[0],row)) { correction=true; weeks.delete(week); }
                }
                // The champion can post weeks after the official first round.
                // Keep already corroborated qualifications while later targets
                // wait for a new receipt, and never carry a corrected seed over.
                let field=null;
                if (result.week===actual.end && weeks.size===actual.rows.length) {
                    if (!same(result.field,actual.field)) correction=true;
                    if (actual.field && result.field && same(result.field.qualified,actual.field.qualified) &&
                        same(result.field.byes,actual.field.byes)) {
                        field={...actual.field};
                        if (!same(result.field.seeds,field.seeds)) field.seeds=null;
                        if (result.field.champion!==field.champion || result.field.finalWeek!==field.finalWeek) field.champion=null;
                    }
                }
                for (const r of selected.values()) {
                    if (r.week>result.week || result.time<=r.time) continue;
                    const observed=await clock(r.week);
                    if (!observed || observed.first!==r.firstKickoff) { incomplete=true; continue; }
                    const grade=(target,week,probability,won,reference,seed)=>{
                        if (!pct(probability)) return;
                        const horizon=week-r.throughWeek, modelVersion=r.modelVersion;
                        const key=JSON.stringify([modelVersion,target,horizon,seed]);
                        const unit=target==='matchup'?'week':'season';
                        if (!groups.has(key)) groups.set(key,{provider:'sleeper',leagueId,season,modelVersion,target,horizon,
                            ...(seed ? {seed} : {}),unit,rows:[]});
                        const p=probability/100, y=Number(won), loss=(p-y)**2, baseline=(reference-y)**2;
                        const cluster=unit==='week' ? r.season+'-'+week : r.season;
                        groups.get(key).rows.push({p,y,loss,baseline,reference,difference:loss-baseline,cluster,season:r.season});
                    };
                    let matched=false;
                    for (const [week,row] of weeks) {
                        if (week<r.week) continue;
                        const cut=await clock(week);
                        if (!cut || result.time<=cut.last) { incomplete=true; continue; }
                        const games=r.games.filter(g=>g.week===week);
                        const lookup=g=>row.games.find(t=>g.a===t.a && g.b===t.b);
                        if (!games.every(lookup)) { incomplete=true; continue; }
                        matched=true;
                        for (const game of games) {
                            const {scoreA,scoreB}=lookup(game);
                            if (scoreA===scoreB) { tiesExcluded++; continue; }
                            grade('matchup',week,game.winPctA,scoreA>scoreB,.5);
                        }
                    }
                    if (!matched) continue;
                    verified++;
                    if (!field) continue;
                    const final=field.champion && await clock(field.finalWeek);
                    const n=r.rows.length;
                    for (const t of r.rows) {
                        grade('qualification',r.end,t.playoffPct,field.qualified.includes(t.id),r.slots/n);
                        if (field.byes.length) grade('bye',r.end,t.byePct,field.byes.includes(t.id),field.byes.length/n);
                        field.seeds?.forEach((winner,i)=>grade('seed',r.end,t.seedPcts[i],winner===t.id,1/n,i+1));
                        if (final && result.time>final.last) grade('title',field.finalWeek,t.titlePct,field.champion===t.id,1/n);
                    }
                }
            }
            ctx.active();
            const output=[...groups.values()].map(summarize);
            const available=output.some(g=>g.published);
            return {available,groups:output,modelVersions:[...models],verified,eligible,tiesExcluded,
                reason:correction?'Posted results changed. Save the corrected results to restore affected grades.' :
                    incomplete?'Some league history or kickoff times could not be verified.' :
                    available?'':!eligible?'No verified pregame receipts.':
                    !verified?'Waiting for verified result receipts.':'More verified results are needed.'};
        } catch (error) { return {...blank,reason:reason(error)}; }
    }
    App.PlayoffAccuracy={evaluate,scorecard,saveForecast,saveOutcome,limits:Object.freeze(limits)};
})(typeof window!=='undefined'?window:globalThis);
