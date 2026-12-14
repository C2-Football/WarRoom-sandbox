// Late evidence enriches a verified edition. It is never held over when
// the owner, schedule, player directory, or underlying scores change.
(function (root) {
    'use strict';
    const lid = league => String(league?.league_id || league?.id || '');
    const team = abbreviation => ({WSH:'WAS', JAC:'JAX', LA:'LAR'}[abbreviation] || abbreviation);
    const life = 30*60000;
    const recent = 48*3600000;
    const statuses = new Map([['Out','out'],['Questionable','questionable'],['Doubtful','doubtful'],['Injured Reserve','on injured reserve']]);
    const recentFeed = (feed, now) => feed?.source==='ESPN' && feed.phase===2 && Number.isFinite(feed.asOf) &&
        now>=feed.asOf && now-feed.asOf<life && Array.isArray(feed.rows);
    const base = 'https://api.sleeper.app/v1/league/';
    const sandboxStatus = root.document?.currentScript?.dataset?.wireStatus;
    const words = s => String(s || '').trim().normalize('NFKC').toLowerCase().replace(/[’']/g,"'");
    const point = n => Number(n).toFixed(2);
    const numeric = value => typeof value==='number' && Number.isFinite(value);

    function unique(rows,key,value) {
        const matches=rows.filter(r=>r && String(r[key])===String(value));
        return matches.length===1 ? matches[0] : null;
    }
    function statusStories({league,weeks,throughWeek,players,feed,rosters,now=Date.now()}) {
        const id=lid(league), original=league?.rosters;
        if (!/^[1-9]\d*$/.test(id) || (league.sport && league.sport!=='nfl') ||
            [league.provider,league.platform].some(p=>p && p!=='sleeper') || !players || !recentFeed(feed,now) || String(feed.season)!==String(league.season) ||
            !Number.isInteger(throughWeek) || throughWeek<1 || league.settings?.last_scored_leg!==throughWeek ||
            league.status==='complete' || !Number.isInteger(league.settings.playoff_week_start) ||
            throughWeek>=league.settings.playoff_week_start ||
            !Array.isArray(original) || !Array.isArray(rosters) || rosters.length!==original.length ||
            (league.total_rosters!=null && Number(league.total_rosters)!==rosters.length) ||
            !rosters.every(t=>t && String(t.league_id)===id && t.roster_id!=null && Array.isArray(t.players) &&
                unique(original,'roster_id',t.roster_id) && unique(rosters,'roster_id',t.roster_id))) return [];
        const rows=unique(weeks || [],'week',throughWeek)?.rows;
        if (!root.WrWireStories.inspect(rows,league,true,true)) return [];
        const reports=new Map();
        for (const r of feed.rows) {
            if (!r || !/^\d+$/.test(r.id)) continue;
            const key=String(r.id);
            reports.set(key,reports.has(key) ? null : r);
        }
        const byESPN=new Map();
        for (const p of Object.values(players)) {
            const key=String(p?.espn_id);
            if (reports.has(key)) byESPN.set(key,byESPN.has(key) ? null : p);
        }
        const stories=[];
        for (const [key,r] of reports) {
            const p=byESPN.get(key), pid=String(p?.player_id || '');
            if (!r || !p || !pid || players[pid]!==p || !statuses.has(r.status) || !numeric(r.at) ||
                r.at>feed.asOf || now-r.at>=recent || !p.team || team(p.team)!==team(r.team) ||
                !words(p.full_name) || words(p.full_name)!==words(r.name) ||
                (p.injury_status && p.injury_status!==r.status && !(r.status==='Injured Reserve' && p.injury_status==='IR'))) continue;
            const holders=rosters.filter(t=>t.players.includes(pid));
            const holder=holders[0], rid=holder?.roster_id, owner=holder?.owner_id;
            if (holders.length!==1 || !owner || root.WrWireStories.owner(league,rid)!==String(owner) || !unique(rosters,'owner_id',owner) ||
                unique(original,'owner_id',owner)?.roster_id!==rid || !unique(original,'roster_id',rid)?.players?.includes(pid) ||
                original.filter(t=>t.players?.includes(pid)).length!==1) continue;
            // The current holder must also have started this player in the
            // verified week. Never infer an absence or a replacement score.
            const starts=rows.filter(t=>Array.isArray(t.starters) && t.starters.includes(pid));
            const box=starts[0], contribution=box?.players_points?.[pid];
            if (starts.length!==1 || box.roster_id!==rid || box.starters.filter(n=>n===pid).length!==1 ||
                !numeric(contribution) || ('owner_id' in box && String(box.owner_id)!==String(owner)) ||
                ('league_id' in box && String(box.league_id)!==id) ||
                ('players' in box && (!Array.isArray(box.players) || !box.players.includes(pid))) ||
                (box.starters_points!=null && (!Array.isArray(box.starters_points) ||
                    box.starters_points.length!==box.starters.length || box.starters_points[box.starters.indexOf(pid)]!==contribution))) continue;
            const name=root.WrWireStories.oldName(league,rid);
            if (!name || /^Team \d+$/.test(name)) continue;
            const eventId=['sleeper',id,league.season,'injury',pid,r.at].join(':');
            const date=new Date(r.at).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Chicago',timeZoneName:'short'});
            stories.push({id:eventId,eventId,kind:'story',stage:'status',category:'Injury report',occurredAt:r.at,
                label:'ESPN · '+date,season:String(league.season),week:throughWeek,rosterIds:[rid],pid,
                weight:r.status==='Questionable'?48:62,injury:true,expiresAt:Math.min(r.at+recent,feed.asOf+life),
                text:name+' · '+p.full_name+' listed '+statuses.get(r.status),
                body:'Week '+throughWeek+' starter · '+point(contribution)+' points',
                participants:[{rosterId:rid,ownerId:String(owner),teamName:name}],
                sources:[{url:'https://www.espn.com/nfl/player/_/id/'+key,label:'ESPN · '+p.full_name},
                    {url:'https://www.espn.com/nfl/injuries',label:'ESPN injury report · '+date},
                    {url:base+id+'/rosters',label:'Sleeper rosters'},{url:base+id+'/matchups/'+throughWeek,label:'Sleeper · Week '+throughWeek}]});
        }
        return stories;
    }

    function attach(stories,extra=[],now=Date.now()) {
        const drafts=extra.filter(t=>t.draftFollowup && t.featureType==='starter');
        const enriched=stories.map(s=>{
            if (s.kind!=='recap' || !s.eventId) return s;
            const linked=drafts.filter(t=>t.eventId===s.eventId && t.week===s.week && t.season===s.season && t.body && t.sources?.length);
            if (!linked.length) return s;
            const related=[...(s.related || [])], sources=[...(s.sources || [])];
            for (const t of linked) {
                if (related.some(item=>item.text===t.body)) continue;
                related.push({label:'Draft follow-up',text:t.body});
                for (const src of t.sources) if (!sources.some(x=>x.url===src.url)) sources.push(src);
            }
            return {...s,related,sources,draftFollowup:true};
        });
        return enriched.concat(extra.filter(t=>t.injury && t.expiresAt>now));
    }

    async function read(url,signal,fetcher) {
        const response=await fetcher(url,{signal,cache:'no-store',credentials:'omit'});
        if (!response.ok || signal.aborted) return null;
        return response.json();
    }
    function useUpdates(entries,scope,players,revision) {
        const {useState,useEffect}=root.React;
        const [saved,save]=useState(null);
        const [cycle,setCycle]=useState(0);
        const contexts=entries.filter(t=>t && !t.league?._portfolioStale && t.weeks?.length && t.throughWeek>0);
        const key=JSON.stringify([scope,revision,cycle,contexts.map(({league,weeks,throughWeek,live})=>[
            lid(league),league.season,league.draft_id,league.status,live,throughWeek,league.settings?.last_scored_leg,league.settings?.playoff_week_start,
            (league.rosters || []).map(t=>[t.roster_id,t.owner_id,t.players]),
            league.users?.map(u=>[u.user_id,u.display_name,u.metadata?.team_name]),
            weeks.filter(w=>Number(w.week)===throughWeek).map(w=>w.rows.map(t=>[
                t.roster_id,t.league_id,t.owner_id,t.matchup_id,t.custom_points,t.points,t.starters,t.players,t.players_points,t.starters_points,
                (t.starters || []).map(pid=>{const p=players?.[pid];return [p?.full_name,p?.team,p?.espn_id,p?.injury_status];})
            ]))
        ])]);
        useEffect(()=>{
            if (!contexts.length) { save(null); return undefined; }
            const controller=new root.AbortController(), signal=controller.signal;
            const timer=setTimeout(()=>controller.abort(),20000);
            const refresh=()=>{if(!root.document?.hidden) setCycle(n=>n+1);};
            const tick=setInterval(refresh,5*60000);
            root.document?.addEventListener?.('visibilitychange',refresh);
            const readStatus = async () => {
                if (sandboxStatus) {
                    const {readInjuries} = await import('./wire-status.js?v=' + encodeURIComponent(sandboxStatus));
                    return signal.aborted ? null : readInjuries();
                }
                const endpoint=root.App?.NflContext?.endpoint?.() || '/api/nfl-scoreboard';
                return read(endpoint+'?feed=injuries',signal,root.fetch);
            };
            const feed=contexts.some(c=>c.live) ? readStatus().catch(()=>null) : null;
            function publish(id,stories) {
                if (signal.aborted || !stories?.length) return;
                save(prev=>{
                    const reports=prev?.key===key ? prev.reports : {};
                    return {key,reports:{...reports,[id]:[...(reports[id] || []),...stories]}};
                });
            }
            for (const ctx of contexts) {
                const id=lid(ctx.league);
                if (ctx.league.draft_id && root.WrWireDraftHistory?.loadFollowups) {
                    root.WrWireDraftHistory.loadFollowups({...ctx,signal,force:!!revision})
                        .then(result=>publish(id,result.stories?.filter(s=>s.week===ctx.throughWeek))).catch(()=>{});
                }
                if (ctx.live && feed) feed.then(async data=>{
                    if (signal.aborted || !recentFeed(data,Date.now()) || !data.rows.length) return;
                    const rosters=await read(base+encodeURIComponent(id)+'/rosters',signal,root.fetch);
                    publish(id,statusStories({...ctx,players,feed:data,rosters}));
                }).catch(()=>{});
            }
            return ()=>{ clearTimeout(timer); clearInterval(tick); root.document?.removeEventListener?.('visibilitychange',refresh); controller.abort(); };
        },[key]);
        const reports=saved?.key===key ? saved.reports : null;
        // Drop status claims as soon as either reporting window expires,
        // including when the next provider refresh is still in flight.
        useEffect(()=>{
            if (!reports) return undefined;
            const end=Math.min(...Object.values(reports).flat().filter(t=>t.injury).map(t=>t.expiresAt));
            if (!Number.isFinite(end)) return undefined;
            const expiry=setTimeout(()=>setCycle(n=>n+1),Math.max(0,end-Date.now()));
            return ()=>clearTimeout(expiry);
        },[reports]);
        return reports || {};
    }
    root.WrWireUpdates={statusStories,attach,useUpdates};
})(typeof window!=='undefined'?window:globalThis);
