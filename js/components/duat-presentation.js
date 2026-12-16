/* global React */
(function () {
    'use strict';
    const {useState, useEffect, useMemo, useRef} = React;
    const App = window.App, Engine = App.DuatCampaign, Rules = App.DuatRules, WorldData = App.DuatWorld, Conquest = App.DuatConquest;
    const base = location.pathname.includes('/dist-preview/') ? '../' : '';
    const art = name => `${base}images/duat/${name}.webp`;
    const identity = id => WorldData.factionById(id) || Rules.FACTIONS.find(f => f.id === id);
    const nameOf = id => identity(id)?.name || id;
    const number = value => Number(value || 0).toFixed(1);
    const area = value => value >= 1000000 ? `${(value / 1000000).toFixed(2)}M km²` : `${Math.round(value).toLocaleString()} km²`;
    const atlas = campaign => Conquest.catalogFor(campaign.conquest);
    function Sigil({id}) {
        return <App.DuatFactionMark id={id} className="duat-sigil"/>;
    }
    function Land({campaign, factionId, compact = false}) {
        const source = atlas(campaign), owned = source.TERRITORIES.filter(t => campaign.conquest.owners[t.id] === factionId);
        const size = owned.reduce((sum, t) => sum + (t.areaKm2 || 0), 0), total = source.TERRITORIES.reduce((sum, t) => sum + (t.areaKm2 || 0), 0);
        const share=total>0?size/total*100:0,shareLabel=share===0?'0%':share<0.05?'<0.1%':number(share)+'%';
        const provinces=source.WORLD_ID==='earth-provinces-v1',countryCount=new Set(owned.map(t=>t.parentTerritoryId||t.countryName)).size;
        if (compact) return <span><strong>{owned.length}</strong> {provinces?'provinces':'territories'}{total > 0 && <> · {area(size)}</>}</span>;
        return <div className="duat-land-stats"><div><strong>{owned.length}{!provinces&&<small> / {source.TERRITORIES.length}</small>}</strong><span>{provinces?`Provinces in ${countryCount} ${countryCount===1?'country':'countries'}`:'Territories held'}</span></div>{total > 0 && <><div><strong>{area(size)}</strong><span>Your dominion</span></div><div><strong>{shareLabel}</strong><span>Of the playable land</span></div></>}</div>;
    }
    function World({campaign, factionId, onAction, busy, guided = false, resultWeek}) {
        const source=atlas(campaign),conquest=campaign.conquest,modern=Boolean(source.WORLD_ID),MapView=App.DuatMap;
        const provinces=source.WORLD_ID==='earth-provinces-v1',original=conquest.conquestMode==='original';
        const [selected,setSelected]=useState(''),[selectedGroup,setSelectedGroup]=useState(''),[detailGroup,setDetailGroup]=useState('');
        const [filter,setFilter]=useState('frontier'),[query,setQuery]=useState(''),[exploring,setExploring]=useState(false),[limit,setLimit]=useState(12);
        const [view,setView]=useState({...MapView.WORLD_VIEW}),[mapWidth,setMapWidth]=useState(900);
        const mapRef=useRef(null),viewRef=useRef(view),gestureRef=useRef(null),minWidthRef=useRef(60),suppressClickRef=useRef(false);
        viewRef.current=view;minWidthRef.current=provinces&&detailGroup?16:60;
        const overview=provinces&&!detailGroup,mapUnit=view.w/mapWidth;
        const byId=useMemo(()=>new Map(source.TERRITORIES.map(t=>[t.id,t])),[source]);
        const claims=Conquest.eligibleTerritories(conquest,factionId),attacks=modern?Conquest.attackableTerritories(conquest,factionId):[];
        const claimSet=new Set(claims),attackSet=new Set(attacks),forts=modern?Conquest.fortifiableTerritories(conquest,factionId):[];
        const pending=conquest.pendingClaims[factionId]||0,actions=original?pending:conquest.campaignActions?.[factionId]||0;
        const mine=source.TERRITORIES.filter(t=>conquest.owners[t.id]===factionId);
        const groups=useMemo(()=>provinces?MapView.countryOverview(source,WorldData,conquest.owners,factionId,claims,attacks):[],[source,conquest.owners,factionId,claims.join('|'),attacks.join('|')]);
        const groupById=new Map(groups.map(g=>[g.id,g]));
        const memberGroup=useMemo(()=>new Map(groups.flatMap(g=>g.members.map(t=>[t.id,g.id]))),[groups]);
        const focusedGroup=groupById.get(detailGroup),country=groupById.get(selectedGroup);
        const territory=byId.get(selected),owner=territory&&conquest.owners[selected],fort=conquest.fortifications?.[selected]||0;
        const preview=territory&&attackSet.has(selected)?Conquest.previewAttack(conquest,{factionId,territoryId:selected}):null;
        const suggestions=pending>0?MapView.suggestedClaims(source,conquest.owners,factionId,claims,3):[];
        const legalAttacks=actions>0?attacks.filter(territoryId=>Conquest.previewAttack(conquest,{factionId,territoryId}).canAttack):[];
        const passages=(conquest.routes||[]).filter(route=>route.origin==='declared-campaign-passage');
        const normalizedQuery=query.trim().toLowerCase();
        const matches=t=>!normalizedQuery||`${t.name} ${t.countryName||''} ${t.region}`.toLowerCase().includes(normalizedQuery);
        const territoryList=(focusedGroup?.members||source.TERRITORIES).filter(t=>matches(t)&&(filter==='all'||filter==='mine'&&conquest.owners[t.id]===factionId||filter==='frontier'&&(claimSet.has(t.id)||attackSet.has(t.id))));
        const groupList=groups.filter(g=>(!normalizedQuery||matches(g)||g.members.some(matches))&&(filter==='all'||filter==='mine'&&g.mine>0||filter==='frontier'&&(g.claimIds.length||g.attackIds.length)));
        const list=overview?groupList:territoryList;
        useEffect(()=>setLimit(12),[query,filter,detailGroup]);
        const applyView=next=>{viewRef.current=next;setView(next);};
        const reset=()=>{setDetailGroup('');setSelectedGroup('');setSelected('');applyView({...MapView.WORLD_VIEW});};
        const choose=id=>{if(overview&&groupById.has(id)){setSelectedGroup(id);setSelected('');}else if(byId.has(id)){setSelected(id);if(provinces)setSelectedGroup(memberGroup.get(id)||'');}};
        const showGroup=group=>{setSelectedGroup(group.id);setDetailGroup(group.id);setSelected('');setFilter('all');setQuery('');applyView(MapView.focusView(group.members,90));};
        const focus=territory=>{setSelected(territory.id);if(provinces){const groupId=memberGroup.get(territory.id);setSelectedGroup(groupId);setDetailGroup(groupId);}applyView(MapView.focusView([territory],provinces?55:250));};
        const focusMine=()=>{if(!mine.length)return;if(provinces){const group=groups.find(g=>g.members.some(t=>t.id===conquest.homes?.[factionId]))||groups.find(g=>g.mine);setSelectedGroup(group.id);setDetailGroup('');setSelected('');applyView(MapView.focusView(group.members,130));}else{choose(mine[0].id);applyView(MapView.focusView(mine,250));}};
        useEffect(()=>{
            const element=mapRef.current;if(!element)return;
            const measure=()=>setMapWidth(Math.max(1,element.getBoundingClientRect().width));measure();
            const wheel=event=>{event.preventDefault();const anchor=MapView.pointInMap(event.clientX,event.clientY,element.getBoundingClientRect());const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?300:1);applyView(MapView.zoomAt(viewRef.current,Math.exp(Math.max(-200,Math.min(200,delta))*.003),anchor,minWidthRef.current));};
            element.addEventListener('wheel',wheel,{passive:false});
            let observer;if(window.ResizeObserver){observer=new window.ResizeObserver(measure);observer.observe(element);}else window.addEventListener('resize',measure);
            return()=>{element.removeEventListener('wheel',wheel);observer?.disconnect();window.removeEventListener('resize',measure);};
        },[]);
        const pointer=event=>({...MapView.pointInMap(event.clientX,event.clientY,mapRef.current.getBoundingClientRect()),id:event.pointerId});
        const pointerDown=event=>{if(event.pointerType==='mouse'&&event.button!==0)return;if(gestureRef.current?.points.length>=2)return;
            const targetId=event.target.closest?.('[data-map-id]')?.getAttribute('data-map-id')||'';
            gestureRef.current=MapView.gestureStart(gestureRef.current,pointer(event),viewRef.current,targetId);suppressClickRef.current=false;
            event.currentTarget.setPointerCapture?.(event.pointerId);
        };
        const pointerMove=event=>{if(!gestureRef.current)return;const next=MapView.gestureMove(gestureRef.current,pointer(event),minWidthRef.current);gestureRef.current=next.gesture;if(next.view)applyView(next.view);};
        const pointerEnd=(event,cancelled=false)=>{const prior=gestureRef.current;if(!prior)return;const next=MapView.gestureEnd(prior,event.pointerId,viewRef.current,cancelled);gestureRef.current=next.gesture;suppressClickRef.current=prior.moved||cancelled;if(next.selectedId)choose(next.selectedId);if(event.currentTarget.hasPointerCapture?.(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);};
        const mapClick=(event,id)=>{if(event.detail===0&&!suppressClickRef.current)choose(id);};
        const drawing=overview?groups:focusedGroup?.members||source.TERRITORIES;
        const groupDescription=g=>`${g.mine}/${g.total} provinces yours · ${g.status==='contested'?'Contested by '+g.ownerIds.length+' factions':g.status==='partial'?'Partly held; '+g.unclaimed+' unclaimed':g.status==='owned'?nameOf(g.owner)+' holds every province':'Unclaimed'}`;
        const labelCandidates=overview?groups.filter(g=>g.id===selectedGroup||g.mine>0):drawing.filter(t=>t.id===selected||conquest.owners[t.id]===factionId);
        const labels=[];for(const item of [...labelCandidates].sort((a,b)=>Number(b.id===(overview?selectedGroup:selected))-Number(a.id===(overview?selectedGroup:selected)))){const p=MapView.pointOf(item);if(p.x<view.x||p.x>view.x+view.w||p.y<view.y||p.y>view.y+view.h)continue;if(labels.length<7&&!labels.some(other=>Math.abs(other.p.x-p.x)<85*mapUnit&&Math.abs(other.p.y-p.y)<22*mapUnit))labels.push({item,p});}
        const events=(conquest.events||[]).filter(e=>['battle','attack','fortify','claim','loss'].includes(e.type)).slice(-6).reverse();
        return <div className={'duat-conquest-scene duat-simple-conquest'+(guided?' is-guided':'')}>
            <section className="duat-panel duat-world">
                <div className="duat-panel-heading"><div><span className="duat-eyebrow">{resultWeek?'AFTER WEEK '+resultWeek:'YOUR DOMAIN'}</span><h2>{pending>0?'Choose your next land.':'World map'}</h2></div><span className="duat-pill">{pending} {original?'conquest actions':'claims'}{!original&&modern?' · '+actions+' war actions':''}</span></div>
                <Land campaign={campaign} factionId={factionId}/>
                {!!suggestions.length&&<div className="duat-map-next"><div><h3>Unclaimed land within reach</h3><p>These legal claims strengthen your connected domain. Choose one to spend one claim.</p></div><div>{suggestions.map((t,i)=><button key={t.id} className={'duat-button '+(i===0?'primary':'')} disabled={busy} onClick={()=>onAction({type:'claim',territoryId:t.id})}>Claim {t.name}{provinces?<small>{t.countryName}</small>:null}</button>)}</div></div>}
                {!suggestions.length&&legalAttacks.length>0&&<div className="duat-map-next"><div><h3>A rival stands on your frontier.</h3><p>Inspect a border before committing to battle.</p></div><button className="duat-button" onClick={()=>focus(byId.get(legalAttacks[0]))}>Inspect {byId.get(legalAttacks[0]).name}</button></div>}
                {pending===0&&(!original||!legalAttacks.length)&&<p className="duat-map-status">No territory claims to spend{!original&&actions>0?'. Attacks and fortifications are optional.':'. Your domain is ready for the next week.'}</p>}
                {provinces&&<div className="duat-map-level">{focusedGroup?<><button className="duat-button" onClick={()=>{setDetailGroup('');setSelected('');applyView({...MapView.WORLD_VIEW});}}>← Country overview</button><span>{focusedGroup.name} · {focusedGroup.total} provinces</span></>:<p><strong>Country overview</strong> · Stripes show partial or contested holdings. Your original provinces and every claim are preserved.</p>}</div>}
                <div className="duat-atlas-frame">
                    <svg ref={mapRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="img" aria-label={`Conquest map. ${overview?'Country overview; select a country to inspect its provinces.':'Select land to inspect it.'} Drag to pan; pinch or use the zoom controls.`} className="duat-map" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event=>pointerEnd(event)} onPointerCancel={event=>pointerEnd(event,true)} onLostPointerCapture={event=>{if(gestureRef.current?.points.some(p=>p.id===event.pointerId))pointerEnd(event,true);}} onDoubleClick={event=>{event.preventDefault();applyView(MapView.zoomAt(viewRef.current,.6,pointer(event),minWidthRef.current));}} onClickCapture={event=>{if(suppressClickRef.current){event.preventDefault();event.stopPropagation();}}}>
                        <defs><pattern id="duat-sea-grid" width="83.333" height="83.333" patternUnits="userSpaceOnUse"><path d="M83.333 0H0V83.333" fill="none" stroke="#426975" strokeWidth=".5" opacity=".3"/></pattern>{overview&&groups.filter(g=>['partial','contested'].includes(g.status)).map(g=>{const colors=[...g.ownerIds.map(id=>identity(id)?.color||'#ac7950'),...(g.unclaimed?['#5f6255']:[])];const stripe=7*mapUnit;return <pattern id={'duat-holding-'+g.id} key={g.id} width={stripe*colors.length} height={stripe*colors.length} patternUnits="userSpaceOnUse" patternTransform="rotate(35)">{colors.map((color,i)=><rect key={i} x={i*stripe} width={stripe} height={stripe*colors.length} fill={color}/>)}</pattern>;})}</defs>
                        <rect width="1000" height="500" fill="#102b38"/><rect width="1000" height="500" fill="url(#duat-sea-grid)"/>
                        {!modern&&<image href={base+'data/duat/land.svg'} width="1000" height="500"/>}
                        {focusedGroup&&WorldData.TERRITORIES.map(t=><path key={'context-'+t.id} d={t.path} fill="#37484a" stroke="#182f37" strokeWidth=".5" vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
                        {drawing.map(t=>{
                            const own=overview?t.owner:conquest.owners[t.id],p=MapView.pointOf(t),isMine=overview?t.mine>0:own===factionId,reachable=overview?t.claimIds.length>0:claimSet.has(t.id),enemy=overview?t.attackIds.length>0:attackSet.has(t.id),active=t.id===(overview?selectedGroup:selected);
                            const fill=overview&&['partial','contested'].includes(t.status)?`url(#duat-holding-${t.id})`:own?identity(own)?.color||'#ac7950':'#5f6255';
                            const props={fill,stroke:active?'#fff4ce':isMine?'#f6d37c':enemy?'#ed7853':reachable?'#86bebb':'#1b353b',strokeWidth:active?2:isMine||enemy?1.2:.6,onClick:event=>mapClick(event,t.id),className:'duat-country','data-map-id':t.id,vectorEffect:'non-scaling-stroke'};
                            const title=overview?t.name+' · '+groupDescription(t):t.name+' · '+(own?nameOf(own):'Unclaimed')+(enemy?' · Can attack':'');
                            return modern&&t.path?<path key={t.id} d={t.path} {...props}><title>{title}</title></path>:<circle key={t.id} cx={p.x} cy={p.y} r={(overview?3:isMine?7:5)*mapUnit} {...props}><title>{title}</title></circle>;
                        })}
                        {!overview&&passages.filter(route=>[route.from,route.to].some(id=>id===selected||focusedGroup?.members.some(t=>t.id===id)&&conquest.owners[id]===factionId)).map(route=>{const a=MapView.pointOf(byId.get(route.from)),b=MapView.pointOf(byId.get(route.to));return <line key={route.from+route.to} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#e6d397" strokeWidth="1.2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" opacity=".65" pointerEvents="none"/>;})}
                        {labels.map(({item,p})=><g key={item.id} pointerEvents="none"><circle cx={p.x} cy={p.y} r={2.5*mapUnit} fill="#ffdf98"/><text x={p.x} y={p.y-8*mapUnit} textAnchor="middle" className="duat-map-label" style={{fontSize:12*mapUnit,strokeWidth:2.5*mapUnit}}>{item.name}{overview?' · '+item.mine+'/'+item.total:''}</text></g>)}
                    </svg>
                    <span className="duat-compass" aria-hidden="true">N<br/>✧</span>
                </div>
                <div className="duat-map-controls"><div><button className="duat-button" aria-label="Zoom in" onClick={()=>applyView(MapView.zoomAt(viewRef.current,.65,undefined,minWidthRef.current))}>+</button><button className="duat-button" aria-label="Zoom out" onClick={()=>applyView(MapView.zoomAt(viewRef.current,1.5,undefined,minWidthRef.current))}>−</button><button className="duat-button" onClick={reset}>Reset map</button><button className="duat-button" disabled={!mine.length} onClick={focusMine}>My land</button></div><span>Drag to pan · Pinch to zoom</span></div>
                <div className="duat-map-key"><span><i style={{background:identity(factionId)?.color}}/>Your land{overview?' · striped if partial':''}</span><span><i style={{background:'#ed7853'}}/>Rival frontier</span><span><i style={{background:'#86bebb'}}/>Unclaimed frontier</span></div>
                {overview&&country&&<section className="duat-country-summary"><span className="duat-eyebrow">COUNTRY OVERVIEW</span><h3>{country.name}</h3><p><strong>{country.mine} of {country.total} provinces are yours.</strong> {country.status==='contested'?'Several factions hold land here.':country.status==='partial'?'This country is only partly held.':country.status==='unclaimed'?'The provinces here remain unclaimed.':nameOf(country.owner)+' holds every province.'}</p><div className="duat-holding-counts">{country.ownerIds.map(id=><span key={id}><i style={{background:identity(id)?.color}}/>{nameOf(id)} · {country.ownerCounts[id]}</span>)}{country.unclaimed>0&&<span>Unclaimed · {country.unclaimed}</span>}</div><button className="duat-button" onClick={()=>showGroup(country)}>Explore {country.name} provinces</button></section>}
                {!overview&&territory&&<aside className="duat-territory-detail"><span className="duat-eyebrow">{provinces?territory.countryName+' · ':''}{territory.region}</span><h3>{territory.name}</h3><p>{owner?nameOf(owner)+' holds this land.':'Unclaimed land on your frontier.'}</p>{modern&&<p className="duat-muted">{area(territory.areaKm2)}{!original?' · Fortification '+fort+'/3':''}{!original&&Object.values(conquest.homes||{}).includes(selected)?' · Protected homeland':''}{original&&owner&&Object.values(conquest.owners).filter(id=>id===owner).length===1?' · Last territory protected':''}</p>}{preview&&<div className="duat-battle-preview"><span className="duat-eyebrow">BATTLE FORECAST</span><p>{original?'A higher football score wins this land. Ties defend.':'Football strength and fortifications modify each side’s d20 roll. Ties defend.'}</p><div><strong>{number(original?preview.attackerScore:preview.offense)}</strong><span>{original?'Your football score':'Attack power'}</span><strong>{number(original?preview.defenderScore:preview.defense)}</strong><span>{original?'Their football score':'Defense power'}</span></div>{!original&&preview.winChancePercent!=null&&<p>{preview.winChancePercent}% chance to capture.</p>}</div>}<div className="duat-actions">{pending>0&&claimSet.has(selected)&&<button className="duat-button primary" disabled={busy} onClick={()=>onAction({type:'claim',territoryId:selected})}>Claim {territory.name} · 1 claim</button>}{actions>0&&attackSet.has(selected)&&<button className="duat-button danger" disabled={busy||!preview?.canAttack} onClick={()=>onAction({type:'attack',territoryId:selected})}>Attack {territory.name} · 1 action</button>}{!original&&actions>0&&forts.includes(selected)&&<button className="duat-button" disabled={busy} onClick={()=>onAction({type:'fortify',territoryId:selected})}>Fortify · 1 action</button>}</div>{passages.filter(route=>[route.from,route.to].includes(selected)).map(route=><p className="duat-muted" key={route.from+route.to}>Campaign passage to {byId.get(route.from===selected?route.to:route.from)?.name}.</p>)}</aside>}
                <details className="duat-map-explorer" open={exploring} onToggle={event=>setExploring(event.currentTarget.open)}><summary>Browse {overview?'countries and frontiers':focusedGroup?focusedGroup.name+' provinces':'territories'}</summary><div className="duat-filter-row">{[['frontier','Frontier'],['mine','My land'],['all','All']].map(([id,label])=><button key={id} className={filter===id?'selected':''} onClick={()=>setFilter(id)}>{label}</button>)}</div><input aria-label="Find land" placeholder={overview?'Find a country or province…':'Find a territory…'} value={query} onChange={event=>setQuery(event.target.value)}/><p className="duat-muted">{list.length} {overview?'countries and regions':'territories'}{list.length>limit?' · showing '+limit:''}</p><div className="duat-territory-list">{list.slice(0,limit).map(t=><button key={t.id} onClick={()=>overview?(setSelectedGroup(t.id),applyView(MapView.focusView(t.members,130))):focus(t)}><span>{t.name}</span><small>{overview?groupDescription(t):provinces?t.countryName+' · '+(conquest.owners[t.id]?nameOf(conquest.owners[t.id]):'Unclaimed'):conquest.owners[t.id]?nameOf(conquest.owners[t.id]):'Unclaimed'}</small></button>)}{!list.length&&<p className="duat-muted">No matches. Try My land or All.</p>}</div>{list.length>limit&&<button className="duat-button" onClick={()=>setLimit(n=>n+12)}>Show 12 more</button>}</details>
                <details className="duat-map-rules"><summary>Conquest rules and map details</summary><p>{original?'The top half earn one claim; the weekly winner earns two and can cross declared sea routes. When no unclaimed frontier remains, a higher football score can win a rival’s land. The final territory is protected.':'The top half earn one claim; the weekly winner earns two. War actions may be used to attack or fortify. Homelands are protected.'}</p><p>{provinces?'Countries group provinces without changing ownership.':'This board has '+source.TERRITORIES.length+' playable territories.'} Natural Earth provides the geographic outlines; areas are approximate.</p></details>
            </section>
            {!!events.length&&<details className="duat-panel duat-map-chronicle"><summary>Recent conquest · {events.length} dispatches</summary><div className="duat-war-log">{events.map((e,i)=><div key={i}><span>{['attack','battle'].includes(e.type)?'⚔':e.type==='fortify'?'♜':'⚑'}</span><div><strong>{e.narrative||e.narration||e.message||nameOf(e.factionId||e.attackerId)+' · '+e.type}</strong><small>Week {e.week||conquest.week||campaign.week-1}{e.territoryId?' · '+(byId.get(e.territoryId)?.name||e.territoryId):''}</small></div></div>)}</div></details>}
        </div>;
    }
    function Draft(props) {
        return <App.DuatDraftRoom {...props}/>;
    }
    function DynastyArchaeology({campaign, host, canAdvance, busy, onAction, onContinue}) {
        const latest=campaign.archaeology?.latest, revealed=campaign.archaeology?.revealedFactionIds||[];
        const order=campaign.archaeology?.order||campaign.factions.map(f=>f.id), cycle=campaign.dynastySeason||1;
        const firstId=latest?.factionId||revealed.at(-1)||order[0], nextSealed=order.find(id=>!revealed.includes(id));
        const latestKey=[campaign.id,cycle,latest?.factionId,latest?.armyId||latest?.season].join(':');
        const [view,setView]=useState(()=>({campaignId:campaign.id,cycle,id:firstId,open:revealed.includes(firstId),replay:false}));
        const [failedImage,setFailedImage]=useState(''), observed=useRef(latestKey), heading=useRef(null), moved=useRef(false), awakening=useRef(null), requested=useRef(false);
        useEffect(()=>{
            const changed=observed.current!==latestKey;observed.current=latestKey;
            setView(previous=>{
                if(previous.campaignId!==campaign.id||previous.cycle!==cycle)return {campaignId:campaign.id,cycle,id:firstId,open:revealed.includes(firstId),replay:false};
                // A shared awakening opens the current page for everyone. Readers
                // revisiting earlier discoveries keep their own place in the story.
                if(changed&&latest?.factionId===previous.id&&!previous.replay)return {...previous,open:true};
                return previous;
            });
        },[latestKey,campaign.id,cycle]);
        const id=order.includes(view.id)?view.id:firstId, index=order.indexOf(id), nextId=order[index+1];
        const faction=campaign.factions.find(f=>f.id===id);
        const recordedArmy=revealed.includes(id)&&faction?Engine.activeArmy(faction):null;
        const army=recordedArmy?.players?.length?recordedArmy:revealed.includes(id)&&latest?.factionId===id&&latest.players?.length?latest:null;
        const awake=Boolean(view.open&&army), rulerName=army?.rulerName||`The ${army?.season} ruler`;
        const journal=campaign.dynasty?.journal?.filter(e=>e.cycle===cycle&&e.factionId===id).at(-1);
        const savedVariant=journal&&App.DuatLore.nameLibrary(id).scripts.some(script=>script.id===journal.variantId)?journal.variantId:'original';
        const story={campaignId:campaign.id,cycle,variantId:journal?savedVariant:undefined};
        const generated=id?App.DuatLore.journey({...story,factionId:id,awakened:awake,rulerName,playerCount:army?.players.length,season:army?.season}):null;
        const renamed=Boolean(journal?.rulerName&&army?.rulerName&&journal.rulerName!==army.rulerName);
        const scene=generated&&journal?.paragraphs?.length>=4&&!renamed?{...generated,title:journal.title||generated.title,...(awake?{paragraphs:[journal.paragraphs[1],journal.paragraphs.at(-1).replace(/ — T\.A\.$/,'')]}:{})}:generated;
        const complete=revealed.length===order.length;
        useEffect(()=>{
            if(!nextId||!window.Image)return;
            const nextImage=new window.Image();nextImage.decoding='async';nextImage.fetchPriority='low';
            nextImage.src=base+App.DuatLore.journey({factionId:nextId}).image;
            return()=>{nextImage.onload=null;nextImage.onerror=null;};
        },[nextId]);
        useEffect(()=>{if(moved.current){moved.current=false;heading.current?.focus({preventScroll:true});heading.current?.scrollIntoView({block:'start',behavior:'auto'});}},[id]);
        useEffect(()=>{if(awake&&requested.current){requested.current=false;awakening.current?.focus({preventScroll:true});awakening.current?.scrollIntoView({block:'start',behavior:'auto'});}},[awake,id]);
        const travel=(factionId,replay=false)=>{moved.current=true;setView({campaignId:campaign.id,cycle,id:factionId,open:false,replay});};
        const awaken=()=>{requested.current=true;if(army){setView(previous=>({...previous,open:true}));return;}onAction({type:'reveal-next'});};
        if(!scene)return <section className="duat-panel"><h2>The expedition is complete.</h2><button className="duat-button primary" onClick={onContinue}>Enter the realm · Week 1</button></section>;
        const generatedArrival=App.DuatLore.journey({...story,factionId:id});
        const arrival=journal?.paragraphs?.length?{...generatedArrival,paragraphs:journal.arrivalParagraphs||[journal.paragraphs[0]]}:generatedArrival;
        const recordParagraphs=journal?.paragraphs||[...arrival.paragraphs,...(awake?scene.paragraphs:[])];
        return <section className="duat-excavation duat-story-expedition" style={{'--expedition-color':identity(id)?.color||'#cfa960'}}>
            <header className="duat-story-heading"><div><span className="duat-eyebrow">CHAPTER II · THE ARCHAEOLOGIST</span><h2 ref={heading} tabIndex="-1">A journey through the buried kingdoms.</h2></div><span className="duat-story-progress">{index+1} / {order.length}<small>{revealed.length} awakened</small></span></header>
            <article className="duat-story-page" key={id}>
                <div className="duat-story-scene">
                    <figure className="duat-story-illustration"><img src={failedImage===id?art('excavation'):base+scene.image} alt={failedImage===id?'The Archaeologist’s lantern-lit excavation. The illustration for '+nameOf(id)+' is temporarily unavailable.':scene.alt} width="1200" height="800" loading="eager" decoding="async" fetchPriority="high" onError={()=>setFailedImage(id)}/><figcaption><span>{nameOf(id)}</span><span>{scene.title}</span></figcaption></figure>
                    <div className="duat-story-prose"><span className="duat-eyebrow">FROM THE EXPEDITION JOURNAL</span><h3>{scene.title}</h3>{arrival.paragraphs.map((paragraph,i)=><p key={i}>{paragraph}</p>)}<span className="duat-story-signature">— The Archaeologist</span>
                        {!awake&&<div className="duat-story-invitation"><button className="duat-button primary" disabled={busy||!army&&(!host||!canAdvance||id!==nextSealed)} onClick={awaken}>{busy&&!army?'The seal is opening…':'Awaken the ruler'}</button>{!army&&!host?<p>The host is leading this discovery. The ruler and army will appear here when the seal opens.</p>:!army&&!canAdvance?<p>Every human faction must mark ready before the first seal opens.</p>:<p>{army?'Open this page of the expedition again.':'One seal. One returning ruler and the army at their side.'}</p>}</div>}
                    </div>
                </div>
                {awake&&<div className="duat-story-awakening" ref={awakening} tabIndex="-1" role="region" aria-label={rulerName+' and the returning army'}><div className="duat-ruler-arrival"><Sigil id={id}/><div><span className="duat-eyebrow">{nameOf(id)} · THE RETURNING RULER</span><h3 aria-live="polite">{rulerName}</h3><div className="duat-reveal-name-plate"><span>{army.rulerRealm||nameOf(id)}</span><small>{App.DuatMystery?.enabled(campaign)?'Ruler origin '+army.season+' · player years hidden':army.season+' NFL army'} · {army.players.length} players</small></div></div><div className="duat-die" aria-label={`d20 roll ${faction?.rulerRoll||army.rulerRoll}`}><span>d20</span><strong>{faction?.rulerRoll||army.rulerRoll}</strong></div></div>
                    <p className="duat-story-appearance">{scene.paragraphs[0]}</p>
                    <div className="duat-story-roster" aria-label={rulerName+' — full returning army'}>{army.players.map(p=><article key={p.id}><span className="duat-story-position">{p.position}</span><div><h4>{p.name}</h4><small>{App.DuatMystery?.enabled(campaign)?App.DuatMystery.playerLabel(p):(p.season||army.season)+' NFL season'}</small></div></article>)}</div>
                    <p className="duat-story-closing">{scene.paragraphs[1]}</p>
                    <details className="duat-story-record"><summary>{campaign.version===4?'Recorded in the Royal Library':'The Archaeologist’s record'} · {nameOf(id)}</summary>{renamed&&<p className="duat-muted">This original field record keeps the ruler’s name at the time of discovery.</p>}{recordParagraphs.map((paragraph,i)=><p key={i}>{paragraph}</p>)}<small>{journal?.attribution||scene.attribution}. The arrival passage is new writing for this illustrated expedition.</small></details>
                    <div className="duat-story-onward">{nextId?<><p>I close this page. The next mark in my notebook is <strong>{nameOf(nextId)}</strong>.</p><button className="duat-button primary" onClick={()=>travel(nextId)}>Continue to {nameOf(nextId)} <span aria-hidden="true">→</span></button></>:complete?<><p>The last seal is open. I have written every name. What happens next belongs to the rulers.</p><button className="duat-button primary" onClick={onContinue}>Enter the realm · Week 1</button></>:<p>The expedition is waiting for its final record.</p>}</div>
                </div>}
            </article>
            {!!revealed.length&&<details className="duat-story-revisit"><summary>Revisit the journey · {revealed.length} discovered {revealed.length===1?'culture':'cultures'}</summary><div className="duat-revealed-factions" aria-label="Revisit discovered factions">{order.filter(factionId=>revealed.includes(factionId)).map(factionId=><button key={factionId} className={id===factionId?'active':''} aria-pressed={id===factionId} onClick={()=>travel(factionId,true)}><Sigil id={factionId}/><span>{nameOf(factionId)}</span><small>{Engine.activeArmy(campaign.factions.find(f=>f.id===factionId))?.rulerName||'Discovered'}</small></button>)}</div></details>}
        </section>;
    }
    function Archaeology(props) {return <DynastyArchaeology {...props}/>;}
    function Pantheon({campaign, faction, run, busy, ready, dirty, actionError, notice}) {
        return <App.DuatRitualsView campaign={campaign} factionId={faction.id} onAction={run} busy={busy} ready={ready} dirty={dirty} lineup={faction.lineup} actionError={actionError} notice={notice}/>;
    }
    function Tournaments({campaign, factionId, onlyHeavenly=false}) {
        const [section, setSection] = useState(onlyHeavenly?'heavenly':'heptad'), [week, setWeek] = useState(campaign.completedWeeks.at(-1)?.week || 1);
        const alliances = campaign.alliances, heptad = campaign.heptad, allName = id => alliances.find(a => a.id === id)?.name || id;
        const my = alliances.find(a => a.teamIds.includes(factionId)), partner = my?.teamIds.find(id => id !== factionId);
        const losses = id => (heptad?.matches || []).filter(m => m.loserId === id).length;
        const next = heptad?.next, nextMine = next && [next.homeId, next.awayId].includes(my?.id);
        const snapshot = campaign.completedWeeks.find(w => w.week === week), score = snapshot?.allianceScores.find(s => s.allianceId === my?.id);
        const pool = (snapshot?.factions || []).filter(f => my?.teamIds.includes(f.factionId)).flatMap(f => f.players.filter(p => p.starter).map(p => ({...p, factionId: f.factionId})));
        const starters = Engine.bestLineup(pool, Engine.ROSTERS[Engine.settingsOf(campaign).roster].slots, p=>p.basePoints);
        const laneLabels = {top: 'Challenger path', bottom: 'Redemption path', championship: 'Championship', rematch: 'Final rematch', pinnacle: 'Pinnacle'};
        return <div><div className="duat-filter-row duat-tournament-toggle" style={onlyHeavenly?{display:'none'}:undefined}><button className={section === 'heptad' ? 'selected' : ''} onClick={() => setSection('heptad')}>{App.DuatHeptad.tournamentName(alliances)} · Alliance games</button><button className={section === 'heavenly' ? 'selected' : ''} onClick={() => setSection('heavenly')}>Heavenly Battle · Faction playoffs</button></div>{section === 'heptad' ? <>
            <section className="duat-alliance-hero"><span className="duat-eyebrow">THE {App.DuatHeptad.tournamentName(alliances).toUpperCase()} GAMES · {alliances.length} ALLIANCES</span><h2>Your ally is {nameOf(partner)}.</h2><div className="duat-alliance-banners"><Sigil id={factionId}/><span>+</span><Sigil id={partner}/><div><strong>{my?.name}</strong><span>Entry {my?.entry} · {heptad?.championId === my?.id ? 'Champion' : losses(my?.id) >= 2 ? 'Eliminated' : `${2 - losses(my?.id)} lives remaining`}</span></div></div><p>Your strongest legal lineup is chosen from both starting lineups each week. One loss sends you to redemption; a second ends your run.</p>{heptad?.championId ? <p className="duat-winner">The champions: {allName(heptad.championId)}</p> : next && <div className="duat-next-match"><span className="duat-eyebrow">{nextMine ? 'YOUR NEXT BATTLE' : 'NEXT IN THE ARENA'} · WEEK {next.week}</span><strong>{allName(next.homeId)} <em>vs</em> {allName(next.awayId)}</strong><small>{laneLabels[next.bracket]}{!nextMine ? ' · Your alliance is waiting for its place in the gauntlet.' : ''}</small></div>}</section>
            <div className="duat-heptad-lanes">{['top', 'bottom', 'final'].map(lane => {const matches = (heptad?.matches || []).filter(m => lane === 'final' ? ['championship', 'rematch', 'pinnacle'].includes(m.bracket) : m.bracket === lane);const upcoming = next && (lane === 'final' ? ['championship', 'rematch', 'pinnacle'].includes(next.bracket) : next.bracket === lane) ? next : null;return <section className="duat-panel" key={lane}><span className="duat-eyebrow">{lane === 'top' ? '01 · KEEP YOUR FIRST LIFE' : lane === 'bottom' ? '02 · FIGHT YOUR WAY BACK' : '03 · THE LAST ALLIANCE'}</span><h3>{lane === 'final' ? 'Championship' : laneLabels[lane]}</h3>{matches.map((m, i) => <div className={'duat-bracket-match ' + ([m.homeId, m.awayId].includes(my?.id) ? 'is-mine' : '')} key={i}><small>W{m.week} · {laneLabels[m.bracket]}</small>{[m.homeId, m.awayId].map((id, side) => <div className={id === m.winnerId ? 'winner' : ''} key={id}><span>{allName(id)}</span><strong>{number(side ? m.awayScore : m.homeScore)}{id === m.winnerId ? ' ✓' : ''}</strong></div>)}<small>{lane === 'top' ? `${allName(m.loserId)} drops to redemption` : lane === 'bottom' ? `${allName(m.loserId)} eliminated` : `${allName(m.winnerId)} wins`}</small></div>)}{upcoming && <div className="duat-bracket-match upcoming"><small>UP NEXT · W{upcoming.week}</small><strong>{allName(upcoming.homeId)}</strong><span>vs</span><strong>{allName(upcoming.awayId)}</strong></div>}{!matches.length && !upcoming && <p className="duat-muted">{lane === 'bottom' ? 'The first two defeated alliances enter here. The survivor meets each new challenger.' : lane === 'final' ? 'The two surviving alliances meet. The unbeaten side must be defeated twice.' : 'The winner stays; the next alliance enters.'}</p>}</section>;})}</div>
            <div className="duat-two-column"><section className="duat-panel"><div className="duat-panel-heading"><div><span className="duat-eyebrow">WHERE YOUR POINTS COME FROM</span><h2>{number(score?.total)} alliance points</h2></div>{campaign.completedWeeks.length > 0 && <select aria-label={`${App.DuatHeptad.tournamentName(alliances)} scoring week`} value={week} onChange={e => setWeek(Number(e.target.value))}>{campaign.completedWeeks.map(w => <option key={w.week} value={w.week}>Week {w.week}</option>)}</select>}</div>{starters.length ? starters.map(p => <div className="duat-heptad-starter" key={`${p.factionId}-${p.id}`}><Sigil id={p.factionId}/><span><strong>{p.name}</strong><small>{p.position} · {nameOf(p.factionId)}</small></span><strong>{number(p.basePoints)}</strong></div>) : <p className="duat-muted">After Week 1, see exactly which players carried your alliance here.</p>}<p className="duat-muted">The campaign’s starting roster rules determine which scores count. Benched players and divine favors do not contribute.</p></section><section className="duat-panel"><h2>The alliance banners</h2>{alliances.map(a => <div className={'duat-alliance ' + (a.id === my?.id ? 'is-mine' : '')} key={a.id}><span className="duat-pill">{a.entry}</span><span>{a.name}</span><span>{heptad?.championId === a.id ? 'Champion' : losses(a.id) >= 2 ? 'Eliminated' : `${2 - losses(a.id)} lives`}</span></div>)}</section></div>
        </> : <section className="duat-panel"><span className="duat-eyebrow">THE ROAD TO THE THRONE</span><h2>Heavenly Battle</h2><p>The top {Engine.settingsOf(campaign).playoffTeams} factions after Week {Engine.regularSeasonWeeks(campaign)} fight for the crown. Survivors are reseeded each round; any byes go to the highest seeds.</p>{!campaign.playoffField.length ? <p className="duat-notice">The field will be set after Week {Engine.regularSeasonWeeks(campaign)}. Check All-play to follow the race.</p> : <div className="duat-playoff-seeds">{campaign.playoffField.map((id, i) => <div key={id} className={id === factionId ? 'is-mine' : ''}><span>#{i + 1}</span><Sigil id={id}/><strong>{nameOf(id)}</strong>{Engine.settingsOf(campaign).playoffTeams>4 && i<8-Engine.settingsOf(campaign).playoffTeams && <small>First-round bye</small>}</div>)}</div>}<div className="duat-heptad-lanes">{[15, 16, 17].filter(w=>w>=18-Math.ceil(Math.log2(Engine.settingsOf(campaign).playoffTeams))).map(w => <section key={w}><h3>Week {w} · {w === 15 ? 'Quarterfinals' : w === 16 ? 'Semifinals' : 'The crown'}</h3>{(campaign.heavenly?.matches || []).filter(m => m.week === w).map((m, i) => <div className="duat-bracket-match" key={i}><small>{Rules.HEAVENLY_ROUND_LABELS[m.round]}</small>{[m.homeId, m.awayId].map((id, side) => <div key={id} className={m.winnerId === id ? 'winner' : ''}><span>{nameOf(id)}</span><strong>{number(side ? m.awayScore : m.homeScore)}</strong></div>)}</div>)}</section>)}</div>{campaign.heavenly?.championId && <p className="duat-winner">Lord of the Duat · {nameOf(campaign.heavenly.championId)}</p>}{campaign.heavenly?.thirdPlaceId && <p>The Camel · {nameOf(campaign.heavenly.thirdPlaceId)}</p>}</section>}</div>;
    }
    App.DuatPresentation = {Sigil, Land, World, Draft, Archaeology, DynastyArchaeology, Pantheon, Tournaments, art, nameOf, identity};
})();
