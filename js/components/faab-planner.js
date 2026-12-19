/* global React */
// In-app FAAB planner. Prices are entered by the manager, never inferred from a player score.
(function (root) {
    'use strict';
    const { useMemo, useEffect, useState, useRef } = React;
    const board = root.WR.FaabPlanner;
    const amount = raw => root.App.FaabPolicy.amount(raw);
    const cash = n => n == null ? '—' : (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString();
    const after = n => n < 0 ? cash(-n) + ' over' : cash(n);
    function Dollars({ label, value, placeholder='—', onEdit, disabled, invalid, onInvalid, describedBy }) {
        return <span className="fb-amount">
            <input aria-label={label} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off"
                placeholder={placeholder} value={invalid ?? (value == null ? '' : String(value))} disabled={disabled}
                aria-invalid={invalid != null || undefined} aria-describedby={invalid!=null ? describedBy : undefined}
                onChange={e => {
                    const next=e.target.value;
                    if (next!=='' && (!/^\d+$/.test(next) || amount(next)==null)) { onInvalid(next); return; }
                    onInvalid(null);
                    onEdit(next === '' ? null : amount(next));
                }}
                onKeyDown={e=>{ if (e.key === 'Escape') onInvalid(null); }} />
        </span>;
    }

    function Planner({ league, roster, candidates, playerName, historyFor, historyStatus, claims, positions,
        onReview, onCard, onBack, onClaims, ownership, week, metric, loading }) {
        const key = board.scope(league);
        const ledger = root.App.FaabPolicy.read(league,roster);
        const [record,setRecord] = useState(null);
        const [notice,setNotice] = useState('');
        const [retry,setRetry] = useState(0);
        const [query,setQuery] = useState('');
        const [position,setPosition] = useState('');
        const [manual,setManual] = useState('');
        const [manualPos,setManualPos] = useState('');
        const [invalid,setInvalid] = useState(new Map());
        const invalidField = id => raw => setInvalid(old => {
            const next=new Map(old);
            if (raw==null) next.delete(id); else next.set(id,raw);
            return next;
        });
        const [expand,setExpand] = useState(false);
        const [displayCount,setDisplayCount] = useState(6);
        const current = useRef(null);
        const drag = useRef(null);
        const host = useRef(null);
        const nextFocus = useRef(null);
        React.useLayoutEffect(() => {
            const action=nextFocus.current;
            if (!action || !host.current) return;
            nextFocus.current=null;
            const row=host.current.querySelectorAll('.fb-list ol > li')[action.index];
            const control=row?.querySelector(action.control) || row?.querySelector('[data-move]:enabled')
                || row?.querySelector('input') || host.current.querySelector('input[type=search]');
            if (action.keyboard) control?.focus({preventScroll:true});
            (action.keyboard ? control : row)?.scrollIntoView({block:'nearest',inline:'nearest'});
        },[record]);
        const opening = loading || !key || !ledger.isFAAB;
        const byId = useMemo(() => new Map(candidates.map(row => [String(row.pid),row])), [candidates]);
        useEffect(() => {
            let active = true;
            setNotice('');
            current.current = null;
            setInvalid(new Map());
            setRecord(null);
            if (opening) return;
            const load = async () => {
                try {
                    const next = await board.open(league,key);
                    if (active && next.key===board.scope(league)) { current.current=next; setRecord(next); }
                } catch (_) {
                    if (active) setNotice('Saved plan unavailable. No changes made.');
                }
            };
            load();
            const refresh = e => {
                if (e.key === key || !e.key || board.scope(league) !== key) setRetry(n => n+1);
            };
            root.addEventListener('storage',refresh);
            return () => { active=false; current.current=null; root.removeEventListener('storage',refresh); };
        },[key,opening,retry]);

        function commit(plan, resolution=false, focus=null) {
            const previous = current.current;
            if (blocked || !previous || previous.key !== key || (!resolution && previous.status === 'conflict')) return;
            if (!plan) { setNotice('Duplicate target or invalid bid.'); return; }
            if (plan === previous.plan && !resolution) return;
            setNotice('');
            try {
                const {initial,done} = board.save(league,previous,plan);
                nextFocus.current=focus;
                current.current = initial; setRecord(initial);
                done.then(next => {
                    if (current.current === initial && next && key === board.scope(league)) {
                        current.current=next; setRecord(next);
                    }
                }).catch(() => { if (current.current===initial) setNotice('Sync interrupted. Review the device plan.'); });
            } catch (_) { setNotice('Change not saved. Reload the plan before editing.'); }
        }

        const blocked = ledger.disabled ? 'Waiver additions are disabled.'
            : !ownership?.ok ? ownership?.reason || 'League rosters unavailable.' : null;
        const failure = loading ? 'Loading league…' : !ledger.isFAAB
            ? ledger.budget === 0 ? 'Priority waivers' : 'FAAB rules unavailable.'
            : !key ? 'Sign in to open your plan.' : null;
        const heading = <header className="fb-head"><h2>FAAB planner</h2><button type="button" onClick={onBack}>Available players</button></header>;
        if (failure || !record || record.key !== key) return <section className="faab-board">
            {heading}<p role="status">{failure || notice || 'Loading plan…'}</p>
            {notice && <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button>}
        </section>;
        const {plan,status} = record;
        const locked = !!blocked || status==='conflict';
        const {targets,limit,total,overflow,unpriced,after:balance,actualAfter} = board.evaluate(plan,ledger);
        const ids = new Set(targets.map(row=>row.playerId));
        const claimIndex = new Map(claims.map(c=>[String(c.pid),c]));
        const saved = claims.filter(c => !ids.has(String(c.pid)) && byId.has(String(c.pid)));
        const phrase = query.trim().toLowerCase();
        const matches = candidates.filter(row => !ids.has(String(row.pid)) && (!position || row.pos===position)
            && (!phrase || [playerName(row.p,row.pid),row.p.team,row.pos].join(' ').toLowerCase().includes(phrase)));
        const toRow = (row, cost=null) => ({
            name:playerName(row.p,row.pid), playerId:String(row.pid), pos:row.pos, cost,
        });
        const focusBid = (e,index=targets.length) => ({index,control:'input',keyboard:e?.detail===0 || e?.type==='submit'});
        const add = (row,e) => commit(board.add(plan,toRow(row,claimIndex.get(String(row.pid))?.bid ?? null)),false,focusBid(e));
        const move = (e,from,to) => commit(board.move(plan,from,to),false,{
            index:to,control:to<from ? '[data-move="up"]:enabled' : '[data-move="down"]:enabled',keyboard:e.detail===0,
        });
        const update = (index,cost) => commit({...plan, targets:plan.targets.map((t,i)=>i===index ? {...t,cost} : t)});
        const range = (pos) => {
            if (historyStatus !== 'ready') return null;
            const h = historyFor(pos);
            return h?.low == null ? null : h;
        };
        const warn = unpriced ? unpriced + ' unpriced' : '';
        const invalidPlan=invalid.size>0, hasTargets=targets.length>0;
        const named = !invalidPlan && (total > 0 || targets.length > unpriced);
        const metrics = <div className="fb-budget" aria-live="polite" aria-atomic="true">
            <div><span>Available</span><strong>{cash(ledger.remaining)}</strong></div>
            <div><span>{!hasTargets ? 'Spent' : unpriced ? 'Set bids' : 'Planned'}</span><strong>{!hasTargets ? cash(ledger.spent) : named ? cash(total) : '—'}</strong></div>
            <div data-over={named && actualAfter<0}><span>{!hasTargets ? 'Budget' : unpriced ? 'After set bids' : 'If all win'}</span><strong>{!hasTargets ? cash(ledger.budget) : named ? after(actualAfter) : '—'}</strong></div>
        </div>;
        const limitBar = ledger.remaining>0 && total!=null && named ? <div className="fb-track" aria-hidden="true">
            <span data-over={actualAfter<0} style={{width:Math.min(100,total*100/ledger.remaining)+'%'}}/>
        </div> : null;
        const statuses = { saved:'Saved', device:'On this device', saving:'Saving…', pending:'On this device', offline:'Sync unavailable' };
        const notes = <div className="fb-sync">
            {blocked && <span role="status">{blocked}</span>}
            {notice && <span role="alert">{notice} <button type="button" onClick={()=>setRetry(n=>n+1)}>Reload</button></span>}
            {overflow && <span role="alert">Total exceeds supported amounts.</span>}
            {!invalidPlan && warn && <span>{warn}</span>}
            {ledger.remaining==null && <span>Balance unavailable</span>}
            {ledger.minimumSource==='invalid' && <span>Minimum unavailable</span>}
            {ledger.minBid!=null && <span>{ledger.minimumSource==='strategy' ? 'GM minimum' : 'League minimum'} {cash(ledger.minBid)}</span>}
            {!invalidPlan && <span role="status">{statuses[status]}</span>}
            {status==='offline' && <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry sync</button>}
            {status==='pending' && !invalidPlan && !blocked && <button type="button" onClick={()=>commit(plan,true)}>Sync plan</button>}
        </div>;
        const conflict = status==='conflict' && <div className="fb-conflict">
            <strong role="alert">Account plan changed</strong>
            <details><summary>Account · {record.other.plan.targets.length} {record.other.plan.targets.length===1 ? 'target':'targets'}</summary>
                {record.other.plan.targets.map(t=><div key={t.id}>{t.name} · {cash(t.cost)}</div>)}
                <div>Limit {cash(record.other.plan.startingBudget)}</div>
            </details>
            <button type="button" disabled={!!blocked} onClick={()=>commit(record.other.plan,true)}>Use account plan</button>
            <button type="button" disabled={!!blocked} onClick={()=>commit(plan,true)}>Keep device plan</button>
        </div>;
        const shownHistory = new Set();
        const targetList = <div className="fb-list">
            <div className="fb-lane">{hasTargets && <h3>Targets · {targets.length}</h3>}
                {!invalidPlan && plan.startingBudget!=null && <b data-over={balance<0}>{after(balance)} {balance>=0 && 'left under limit'}</b>}
                <button type="button" aria-expanded={expand} aria-controls="fb-cap"
                    onClick={()=>{invalidField('limit')(null);setExpand(!expand);}}>{expand ? 'Done' : plan.startingBudget == null ? 'Set limit' : 'Limit ' + cash(limit)}</button>
            </div>
            {expand && <div className="fb-limit" id="fb-cap">
                <label>Plan limit <Dollars value={plan.startingBudget} label="Plan limit" placeholder={ledger.remaining==null?'—':String(ledger.remaining)}
                    disabled={locked} onEdit={value=>commit({...plan,startingBudget:value})}
                    invalid={invalid.get('limit')} onInvalid={invalidField('limit')} describedBy="fb-limit-error" /></label>
                {plan.startingBudget!=null && <button type="button" disabled={locked} onClick={()=>{invalidField('limit')(null);commit({...plan,startingBudget:null});}}>Use balance</button>}
                {invalid.has('limit') && <span id="fb-limit-error" role="alert">Limit not saved. Enter whole dollars.</span>}
                {!invalid.has('limit') && plan.startingBudget!=null && ledger.remaining!=null && limit>ledger.remaining && <span role="status">Limit exceeds balance</span>}
            </div>}
            <ol>{targets.map((target,i) => {
                const row = byId.get(target.playerId);
                const name = row ? playerName(row.p,row.pid) : target.name;
                const pos = row?.pos || target.pos;
                const history = row && !shownHistory.has(pos) && range(pos);
                if (history) shownHistory.add(pos);
                const unavailable = !!target.playerId && !row;
                const observed = root.App.FaabPolicy.plannedBid(league,roster,target.cost);
                const field='bid:'+target.id;
                const eligible = !locked && !invalidPlan && !notice && row && !row.unconfirmed && observed.ok && ledger.bidEligible;
                const hasClaim=claimIndex.has(target.playerId);
                return <li key={target.id} draggable={!locked} onDragStart={e=>{
                    if (e.target.closest('input')) { e.preventDefault(); return; }
                    drag.current=i; e.dataTransfer.setData('text/plain',String(i)); e.dataTransfer.effectAllowed='move';
                }} onDragOver={e=>{ if (drag.current!=null) e.preventDefault(); }} onDragEnd={()=>{drag.current=null;}}
                onDrop={e=>{ if(drag.current==null) return; e.preventDefault(); commit(board.move(plan,drag.current,i)); drag.current=null; }}>
                    <div className="fb-line">
                        <span className="fb-index">{i+1}</span>
                        <div className="fb-info">
                            {row ? <button type="button" className="fb-name" onClick={()=>onCard(row.pid)}>{name}</button> : <strong>{name}</strong>}
                            <span>{[pos,row?.p.team,row?.p.injury_status, !target.playerId ? 'Manual' : null,
                                unavailable ? (ownership?.ok ? 'No longer available' : 'Availability unknown') : row?.unconfirmed ? 'Role unconfirmed' : null].filter(Boolean).join(' · ')}</span>
                        </div>
                        <label className="fb-price">$<Dollars label={'Bid for '+name} value={target.cost}
                            invalid={invalid.get(field)} onInvalid={invalidField(field)} describedBy={'fb-invalid-'+i}
                            disabled={locked} onEdit={cost=>update(i,cost)} /></label>
                    </div>
                    {invalid.has(field) && <div className="fb-limit-note" id={'fb-invalid-'+i} role="alert">Bid not saved. Enter whole dollars.</div>}
                    {history && <div className="fb-quote">{pos} · {cash(history.low)}–{cash(history.high)} · {history.sampleSize} winning bids</div>}
                    {!locked && !invalid.has(field) && !observed.ok && target.cost!=null && <span role="status" className="fb-limit-note">{observed.reason}</span>}
                    <div className="fb-actions">
                        {targets.length>1 && <>
                            <button type="button" data-move="up" aria-label={'Move '+name+' up'} disabled={locked || i===0}
                                onClick={e=>move(e,i,i-1)}>↑</button>
                            <button type="button" data-move="down" aria-label={'Move '+name+' down'} disabled={locked || i===targets.length-1}
                                onClick={e=>move(e,i,i+1)}>↓</button>
                        </>}
                        {!invalidPlan && i<targets.length-1 && target.cost!=null && target.after!=null && <span data-over={target.after<0}>{after(target.after)}{target.after>=0 && (plan.startingBudget==null ? ' left' : ' left under limit')}</span>}
                        {eligible && <button type="button" className="fb-review" onClick={()=>{
                            try { board.unchanged(league,record); }
                            catch (_) { setNotice('Plan changed. Reload before reviewing.'); return; }
                            onReview(target,row);
                        }}>
                            {hasClaim ? 'Review plan' : 'Plan claim'}</button>}
                        <button type="button" aria-label={'Remove '+name} disabled={locked}
                            onClick={e=>{invalidField(field)(null);commit({...plan, targets:plan.targets.filter((_,j)=>j!==i)},false,
                                {index:Math.min(i,targets.length-2),control:'input',keyboard:e.detail===0});}}>×</button>
                    </div>
                </li>;
            })}</ol>
            {targets.length>0 && <div className="fb-lane">
                <button type="button" onClick={onClaims}>Claim plans</button>
            </div>}
        </div>;
        const selector = !locked && <div className="fb-picker">
            <div className="fb-lane"><h3>Add target</h3>
                {saved.length>0 && <button type="button" onClick={e=>{
                    const merged = saved.reduce((result,c) => board.add(result,toRow(byId.get(String(c.pid)),c.bid)) || result,plan);
                    commit(merged,false,focusBid(e));
                }}>Import claims · {saved.length}</button>}
            </div>
            <div className="fb-filter">
                <input type="search" placeholder="Player or team" aria-label="Search available players" value={query}
                    onChange={e=>{setQuery(e.target.value); setDisplayCount(6);}} />
                <select aria-label="Position" value={position} onChange={e=>{ setPosition(e.target.value);setDisplayCount(6); }}>
                    <option value="">All</option>{positions.map(pos=><option key={pos} value={pos}>{pos}</option>)}
                </select>
            </div>
            {matches.length===0 && <p className="fb-empty">No matching players</p>}
            <ul>{matches.slice(0,displayCount).map(row=>{
                const name=playerName(row.p,row.pid);
                const claim=claimIndex.get(String(row.pid));
                return <li key={row.pid} className="fb-candidate">
                    <button type="button" className="fb-info" onClick={()=>onCard(row.pid)}>
                        <strong>{name}</strong>
                        <span>{[row.pos,row.p.team,row.p.injury_status || (row.unconfirmed ? 'Role unconfirmed' : null),
                            claim?.bid!=null ? 'Claim '+cash(claim.bid) : null].filter(Boolean).join(' · ')}</span>
                    </button>
                    <span className="fb-market">
                        {row.proj!=null && week && <b>W{week} · {row.proj.toFixed(1)}</b>}
                        {row.dhq!=null && <span>{metric} · {Math.round(row.dhq).toLocaleString()}</span>}
                    </span>
                    <button type="button" className="fb-add" aria-label={'Add '+name+' to plan'} onClick={e=>add(row,e)}>+</button>
                </li>;
            })}</ul>
            {matches.length>displayCount ? <button type="button" onClick={()=>setDisplayCount(n=>n+30)}>
                Show {Math.min(30,matches.length-displayCount)} more</button> : displayCount>6 &&
                <button type="button" onClick={()=>setDisplayCount(6)}>Show fewer</button>}
            <details><summary>Manual target</summary>
                <form className="fb-filter" onSubmit={e=>{
                    e.preventDefault();
                    const next = board.add(plan,{name:manual,pos:manualPos});
                    if (!next) { setNotice('Enter a new target name.'); return; }
                    commit(next,false,focusBid(e)); setManual(''); setManualPos('');
                }}>
                    <input type="text" placeholder="Name" aria-label="Manual target name" maxLength={100}
                        value={manual} onChange={e=>setManual(e.target.value)}/>
                    <select value={manualPos} aria-label="Manual target position" onChange={e=>setManualPos(e.target.value)}>
                        <option value="">Pos</option>{positions.map(pos=><option key={pos}>{pos}</option>)}
                    </select>
                    <button type="submit" disabled={!manual.trim()}>Add</button>
                </form>
            </details>
        </div>;
        const prices = historyStatus!=='off' && <details className="fb-evidence">
            <summary>League bid history · {league.season}</summary>
            {historyStatus==='ready' ? <table>
                <thead><tr><th scope="col">Pos</th><th scope="col">Wins</th><th scope="col">Median</th><th scope="col">Middle 50%</th></tr></thead>
                <tbody>{positions.map(pos=>{
                    const h=historyFor(pos);
                    return <tr key={pos}><th scope="row">{pos}</th><td>{h.sampleSize}</td><td>{cash(h.median)}</td>
                        <td>{h.low==null ? '—' : cash(h.low)+'–'+cash(h.high)}</td></tr>;
                })}</tbody></table>
                : <span role="status">{historyStatus==='loading' ? 'Loading bids…' : 'Complete history unavailable'}</span>}
            {historyStatus==='ready' && <p>Five completed winning bids per position required. Historical prices only.</p>}
        </details>;
        return <section className="faab-board" ref={host} aria-label="FAAB planner">
            {heading}{metrics}{limitBar}{notes}{conflict}
            <div className="fb-layout" data-empty={!hasTargets} data-locked={!!locked}>{targetList}{selector}</div>{prices}
        </section>;
    }
    root.WR.FaabPlannerView = Planner;
})(window);
