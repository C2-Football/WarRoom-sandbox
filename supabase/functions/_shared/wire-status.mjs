// Only public status facts leave the relay. Never proxy blurbs, media, or
// links supplied by third parties. Resolve athletes by ESPN's player-card ID.
const statuses = { Active:'ACTIVE', Out:'OUT', Questionable:'QUESTIONABLE', Doubtful:'DOUBTFUL', 'Injured Reserve':'IR' };
const timestamp = value => typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z$/.test(value)
    ? Date.parse(value) : NaN;
export function injuryFeed(data) {
    const asOf=timestamp(data?.timestamp);
    if (!Number.isFinite(asOf) || data.status!=='success' || !Number.isInteger(data.season?.year) ||
        ![1,2,3].includes(data.season.type) || !Array.isArray(data.injuries) || !data.injuries.length)
        throw Error('Missing ESPN status feed');
    const latest=new Map(), invalid=new Set();
    for (const club of data.injuries) {
        if (!club?.id || !Array.isArray(club.injuries)) throw Error('Incomplete ESPN team data');
        for (const item of club.injuries) {
            const player=item?.athlete;
            if (!Array.isArray(player?.links)) continue;
            const ids=new Set(player.links.filter(link=>Array.isArray(link?.rel) && link.rel.includes('playercard'))
                .map(link=>/^https:\/\/www\.espn\.com\/nfl\/player\/_\/id\/(\d+)(?:\/|$)/.exec(link.href)?.[1]).filter(Boolean));
            if (ids.size!==1) { for (const id of ids) invalid.add(id); continue; }
            const [id]=ids, at=timestamp(item.date), team=player.team?.abbreviation;
            if (!Number.isFinite(at) || at>asOf || !item.id || String(player.team?.id)!==String(club.id) ||
                !/^[A-Z]{2,3}$/.test(team) || typeof player.displayName!=='string' ||
                !Object.hasOwn(statuses,item.status) || item.type?.name!=='INJURY_STATUS_'+statuses[item.status]) {
                invalid.add(id); continue;
            }
            const prev=latest.get(id);
            const row={id,team,name:player.displayName,status:item.status,at};
            if (prev?.at===at && (prev.status!==row.status || prev.team!==team || prev.name!==row.name)) invalid.add(id);
            if (!prev || at>prev.at) latest.set(id,row);
        }
    }
    const rows=[...latest.values()].filter(r=>!invalid.has(r.id) && r.status!=='Active' && asOf-r.at<=48*3600000);
    return {source:'ESPN',season:data.season.year,phase:data.season.type,asOf,rows};
}

// Share a short, in-process cache between readers. A failed refresh never
// extends a cached report. There is no league or account information here.
let pending, saved, expires=0;
export async function readInjuries() {
    if (saved && Date.now()<expires) return saved;
    if (pending) return pending;
    pending=(async()=>{
        const res=await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries',
            {signal:AbortSignal.timeout(12000),headers:{Accept:'application/json'},
                credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
        if (!res.ok) throw Error('ESPN status unavailable');
        saved=injuryFeed(await res.json());
        expires=Date.now()+120000;
        return saved;
    })();
    try { return await pending; } finally { pending=null; }
}
