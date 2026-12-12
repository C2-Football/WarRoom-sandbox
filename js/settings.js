// ══════════════════════════════════════════════════════════════════
// settings.js — SettingsModal component
// ══════════════════════════════════════════════════════════════════

    // ── Sub-components (hooks require stable component boundaries) ──

    function AlexTab({ sectionStyle, sectionTitle }) {
        // One canonical Alex voice (owner ruling 2026-07-08): the coaching-style
        // picker (ALEX_STYLES / wr_alex_style) is retired. Any stored
        // wr_alex_style value is ignored by readers — tolerated, never migrated.
        // Avatar vocabulary is unified on components.js ALEX_AVATARS (photo ids:
        // badge/exec/analyst/coach/scout) — the set the chat/GMMessage renderer
        // (AlexAvatar) actually displays. Legacy emoji ids (brain/target/chart/…)
        // stored on wr_alex_avatar normalize to 'badge' (no broken images).
        // Alex is always the "AI" badge now (photos retired) — the user picks its
        // COLOR (owner ask). Stored via components.js window.setAlexBadgeColor.
        // 'Custom' (owner ask 2026-08-09) is a synthetic entry appended to the
        // preset list — picking it reveals two <input type="color"> pickers
        // (text + background) whose values persist via components.js
        // window.setAlexBadgeCustomColors, read back by window.getAlexBadgeColor
        // whenever the stored badge id is 'custom'.
        const presetColors = window.ALEX_BADGE_COLORS || [{ id: 'gold', label: 'Gold', from: '#d4af37', to: '#b8941e', text: '#0a0a0a' }];
        const [currentBadge, setCurrentBadge] = React.useState(() => (window.getAlexBadgeColor && window.getAlexBadgeColor().id) || 'gold');
        const [customColors, setCustomColors] = React.useState(() => (window.getAlexBadgeCustomColors && window.getAlexBadgeCustomColors()) || { text: '#0a0a0a', bg: '#d4af37' });
        const badgeColors = [...presetColors, { id: 'custom', label: 'Custom', from: customColors.bg, to: customColors.bg, text: customColors.text }];
        function selectBadge(id) {
            if (window.setAlexBadgeColor) window.setAlexBadgeColor(id);
            setCurrentBadge(id);
            window.dispatchEvent(new CustomEvent('wr:alex-badge-changed'));
        }
        function updateCustomColor(field, value) {
            const next = { ...customColors, [field]: value };
            setCustomColors(next);
            if (window.setAlexBadgeCustomColors) window.setAlexBadgeCustomColors(next);
            if (currentBadge !== 'custom') selectBadge('custom');
            else window.dispatchEvent(new CustomEvent('wr:alex-badge-changed'));
        }
        return (<>
        <div style={sectionStyle}>
            <div style={sectionTitle}>ALEX BADGE</div>
            <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginBottom: '0.75rem' }}>Pick the color of Alex's badge. Shown in briefings and chat.</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '8px' }}>
                {badgeColors.map(bc => {
                    const isActive = currentBadge === bc.id;
                    return <button key={bc.id} aria-pressed={isActive} onClick={() => selectBadge(bc.id)}
                        style={{
                            padding: '12px 8px', textAlign: 'center',
                            background: isActive ? 'var(--acc-fill2, rgba(212,175,55,0.08))' : 'var(--ov-1, rgba(255,255,255,0.02))',
                            border: isActive ? '2px solid var(--gold)' : '1px solid var(--ov-5, rgba(255,255,255,0.08))',
                            borderRadius: 'var(--card-radius, 10px)', cursor: 'pointer',
                        }}>
                        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '6px' }}>
                            <div style={{ width: '44px', height: '44px', borderRadius: 'var(--card-radius-sm, 8px)', background: 'linear-gradient(135deg, ' + bc.from + ', ' + bc.to + ')', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, color: bc.text, fontFamily: 'Rajdhani, sans-serif', boxShadow: isActive ? '0 0 0 2px var(--acc-line3, rgba(212,175,55,0.4))' : 'none' }}>AI</div>
                        </div>
                        <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: isActive ? 'var(--gold)' : 'var(--silver)' }}>{bc.label}</div>
                    </button>;
                })}
            </div>
            {currentBadge === 'custom' && (
                <div style={{ display: 'flex', gap: '1.25rem', marginTop: '0.85rem', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)' }}>
                        Text color
                        <input type="color" value={customColors.text} onChange={e => updateCustomColor('text', e.target.value)} style={{ width: '36px', height: '36px', padding: 0, border: '1px solid var(--ov-5, rgba(255,255,255,0.08))', borderRadius: 'var(--card-radius-sm, 8px)', background: 'none', cursor: 'pointer' }} />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)' }}>
                        Background color
                        <input type="color" value={customColors.bg} onChange={e => updateCustomColor('bg', e.target.value)} style={{ width: '36px', height: '36px', padding: 0, border: '1px solid var(--ov-5, rgba(255,255,255,0.08))', borderRadius: 'var(--card-radius-sm, 8px)', background: 'none', cursor: 'pointer' }} />
                    </label>
                </div>
            )}
        </div>
        <div style={sectionStyle}>
            <div style={sectionTitle}>GM BRIEFING</div>
            <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginBottom: '0.75rem', lineHeight: 1.45 }}>Replay the welcome tour any time you want to re-orient the room.</div>
            <button onClick={() => window.replayWRTutorial?.()} style={{ width: '100%', padding: '0.65rem 0.85rem', background: 'var(--acc-fill2, rgba(212,175,55,0.1))', border: '1px solid var(--acc-line2, rgba(212,175,55,0.35))', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--gold)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' }}>Replay GM Briefing</button>
        </div>
        </>);
    }

    // LEAGUE DOCUMENTS section removed (owner ask 2026-08-09) — it was this
    // tab's sole content (docs state, handleFileUpload, handleDelete all
    // lived only here and were removed with it), so the "Commish" tab entry
    // and its dedicated single-tab render below are removed too rather than
    // leaving a nav item that opens to a blank screen.

    function SettingsContent({ onClose, initDisplayName, onDisplayNameSave, leagueMates, mode = 'modal', accountOnly = false, phoneSheet = false }) {
        const [settingsTab, setSettingsTab] = React.useState('account');
        const [showPw, setShowPw] = React.useState(false);
        const [pwMsg, setPwMsg] = React.useState('');
        const [pwPending, setPwPending] = React.useState(false);
        const passwordRequestRef = React.useRef(false);
        const [currentPw, setCurrentPw] = React.useState('');
        const [newPw, setNewPw] = React.useState('');
        const [confirmPw, setConfirmPw] = React.useState('');
        const [displayName, setDisplayName] = React.useState(initDisplayName || '');
        const [matesAccess, setMatesAccess] = React.useState(null); // Set of usernames with accounts
        const [giftLinks, setGiftLinks] = React.useState({}); // { username: { url, password } }
        const [giftingFor, setGiftingFor] = React.useState(null);

        // ── Phone tier (<768, iPhone program Phase 4) ──
        // WR.useViewport (js/shared/viewport.js) precedes the babel chain,
        // so its presence is page-constant — the hook call is order-safe.
        // `_phone` only ever swaps in phone-scoped styling below; when it
        // is false every desktop/tablet branch renders byte-identical.
        const _vpUse = window.WR && window.WR.useViewport;
        const _vp = _vpUse ? _vpUse() : { isPhone: false };
        const _phone = !!_vp.isPhone;

        const isGiftedAccount = React.useMemo(() => {
            try {
                const auth = JSON.parse(localStorage.getItem('od_auth_v1') || '{}');
                return !!auth.isGifted;
            } catch { return false; }
        }, []);

        const currentTier = React.useMemo(() => {
            try {
                const p = JSON.parse(localStorage.getItem('od_profile_v1') || '{}');
                return p.tier || 'free';
            } catch { return 'free'; }
        }, []);

        const tierLabel = { free: 'Dynasty HQ Free', trial: 'Dynasty HQ Trial', scout: 'Scout', warroom: 'Dynasty HQ', pro: 'Dynasty HQ Pro', power: 'Dynasty HQ Power', paid: 'Paid' };
        const tierColor = { free: 'var(--silver)', trial: 'var(--silver)', scout: 'var(--silver)', warroom: 'var(--gold)', pro: 'var(--gold)', power: 'var(--k-a855f7, #a855f7)', paid: 'var(--gold)' };
        const tierBg    = { free: 'rgba(192,192,192,0.12)', trial: 'rgba(192,192,192,0.12)', scout: 'rgba(192,192,192,0.12)', warroom: 'var(--acc-fill2, rgba(212,175,55,0.12))', pro: 'var(--acc-fill2, rgba(212,175,55,0.12))', power: 'rgba(168,85,247,0.12)', paid: 'var(--acc-fill2, rgba(212,175,55,0.12))' };

        function goToManagePlan() {
            window.location.href = (typeof window.wrIsPro === 'function' && !window.wrIsPro()) ? 'upgrade.html' : 'onboarding.html?manage=true';
        }
        // No Stripe customer portal exists yet — onboarding.html?manage=true is the
        // plan wizard, so nothing here may claim to be a cancellation ('Cancel'
        // affordances were merged into the honest 'Change Plan' button, 2026-07-06).

        function handleDisplayNameSave() {
            if (typeof onDisplayNameSave === 'function') onDisplayNameSave(displayName);
            else localStorage.setItem('od_display_name', displayName);
        }

        async function handleChangePassword() {
            if (passwordRequestRef.current) return;
            setPwMsg('');
            if (!currentPw || !newPw || !confirmPw) { setPwMsg('x Fill in all fields'); return; }
            if (newPw !== confirmPw) { setPwMsg('x New passwords do not match'); return; }
            if (newPw.length < 8 || newPw.length > 1024) { setPwMsg('x Password must be between 8 and 1024 characters'); return; }
            passwordRequestRef.current = true;
            setPwPending(true);
            try {
                if (!window.App?.AccountPassword?.change) throw new Error('Account services are still loading. Please try again.');
                await window.App.AccountPassword.change(currentPw, newPw);
            } catch (error) {
                setPwMsg('x ' + (error?.message || 'The password change could not be confirmed. Try signing in with your new password before retrying.'));
            } finally {
                passwordRequestRef.current = false;
                setPwPending(false);
            }
        }

        // Load leaguemate access status when modal opens
        React.useEffect(() => {
            if (!leagueMates || leagueMates.length === 0) return;
            const usernames = leagueMates.map(m => m.username).filter(Boolean);
            window.OD.checkUsersAccess(usernames).then(setMatesAccess).catch(() => setMatesAccess(new Set()));
        }, []);

        async function handleGiftAccess(mate) {
            const username = mate.username;
            if (!username) return;
            setGiftingFor(username);
            try {
                // Generate a random 8-char initial password
                const pw = Array.from(crypto.getRandomValues(new Uint8Array(4)))
                    .map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
                await window.OD.createGiftUser({
                    sleeperUsername: username,
                    password: pw,
                    displayName: mate.display_name || null,
                });
                const base = window.location.href.replace(/\/[^/]*$/, '/');
                const url = `${base}login.html?for=${encodeURIComponent(username)}`;
                setGiftLinks(prev => ({ ...prev, [username]: { url, password: pw } }));
                setMatesAccess(prev => new Set([...(prev || []), username]));
            } catch (e) {
                console.error('Gift failed:', e);
            }
            setGiftingFor(null);
        }

        const sectionStyle = { marginBottom: 'var(--space-xl)', padding: 'var(--card-pad)', background: 'var(--acc-fill1, rgba(212,175,55,0.07))', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius)' };
        const sectionTitle = { fontFamily: 'var(--font-title)', fontSize: 'var(--text-title, 1.125rem)', color: 'var(--gold)', letterSpacing: '0.12em', marginBottom: '0.75rem' };
        const inputStyle = { width: '100%', padding: '0.55rem 0.75rem', background: 'var(--black)', border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--white)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', marginBottom: '0.5rem' };
        const btnPrimary = { flex: 1, padding: '0.6rem', minHeight: '44px', background: 'var(--gold)', border: 'none', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--black)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' };
        const btnOutline = { flex: 1, padding: '0.6rem', minHeight: '44px', background: 'transparent', border: '1px solid var(--gold)', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--gold)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' };
        const isModule = mode === 'module';
        // phoneSheet (≤767 via WR.Sheet in SettingsModal): the sheet owns the
        // border/radius/scroll/safe-area chrome, so the content shell goes flat
        // and full-width. Desktop/tablet keep the centered 720px dialog untouched.
        const shellStyle = isModule
            ? { background: 'var(--dhq-surface, var(--off-black))', border: '1px solid var(--acc-line1, rgba(212,175,55,0.24))', borderRadius: 'var(--card-radius, 10px)', padding: '1.1rem', width: '100%', boxSizing: 'border-box', boxShadow: '0 12px 28px rgba(0,0,0,0.22)' }
            : phoneSheet
                // Bottom pad clears --wr-bottom-inset so the Logout/Close
                // stack stays tappable above the home indicator + dock zone.
                ? { background: 'transparent', padding: '0.25rem 1rem calc(1rem + var(--wr-bottom-inset, 0px))', width: '100%', boxSizing: 'border-box' }
                : { background: 'var(--dhq-surface, var(--off-black))', border: '1px solid var(--dhq-line)', borderRadius: 'var(--card-radius-lg, 14px)', padding: '1.5rem', maxWidth: 'min(720px, calc(100vw - 48px))', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.8)', maxHeight: '90vh', overflowY: 'auto' };

        if (isModule) {
            const moduleSectionStyle = { ...sectionStyle, marginBottom: '0.7rem', background: 'var(--ov-2, rgba(255,255,255,0.025))' };
            const moduleGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '12px', alignItems: 'start' };
            const moduleColumnStyle = { minWidth: 0 };
            return (
                <div className="wr-settings-module-screen" style={{ width: '100%' }}>
                    {isGiftedAccount && (
                        <div style={{ marginBottom: '12px', fontSize: 'var(--text-label, 0.75rem)', color: 'var(--gold)', background: 'var(--acc-fill2, rgba(212,175,55,0.12))', border: '1px solid var(--acc-line1, rgba(212,175,55,0.22))', padding: '0.55rem 0.75rem', borderRadius: 'var(--card-radius-sm, 8px)' }}>
                            Gifted account - change your password below.
                        </div>
                    )}
                    <div className="wr-settings-module-grid" style={moduleGridStyle}>
                        <div style={moduleColumnStyle}>
                            <window.WR.MobileSection title="Profile" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>ACCOUNT</div>
                                <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginBottom: '0.5rem' }}>Display name</div>
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <input
                                        aria-label="Display name" autoComplete="nickname" style={{ ...inputStyle, marginBottom: 0, flex: 1 }}
                                        placeholder={sleeperUsername}
                                        value={displayName}
                                        onChange={e => setDisplayName(e.target.value)}
                                    />
                                    <button onClick={handleDisplayNameSave} style={{ ...btnPrimary, flex: 'none', padding: '0.55rem 0.85rem' }}>Save</button>
                                </div>
                            </div></window.WR.MobileSection>
                            <window.WR.MobileSection title="Password" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>PASSWORD</div>
                                <input style={inputStyle} type="password" aria-label="Current password" autoComplete="current-password" placeholder="Current password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} />
                                <input style={inputStyle} type="password" aria-label="New password" autoComplete="new-password" placeholder="New password" value={newPw} onChange={e => setNewPw(e.target.value)} />
                                <input style={{ ...inputStyle, marginBottom: '0.75rem' }} type="password" aria-label="Confirm new password" autoComplete="new-password" placeholder="Confirm new password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} />
                                <button onClick={handleChangePassword} disabled={pwPending} style={{ ...btnPrimary, width: '100%', flex: 'none' }}>{pwPending ? 'Updating…' : 'Update password'}</button>
                                {pwMsg && <div role="status" aria-live="polite" style={{ marginTop: '0.5rem', fontSize: 'var(--text-label, 0.75rem)', color: pwMsg.startsWith('ok') ? 'var(--win-green)' : 'var(--k-e74c3c, #e74c3c)' }}>{pwMsg}</div>}
                            </div></window.WR.MobileSection>
                            <window.WR.MobileSection title="Sign out" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>ACCOUNT ACTIONS</div>
                                <button onClick={handleLogout} style={{ width: '100%', padding: '0.7rem', background: 'rgba(231,76,60,0.18)', border: '1px solid rgba(231,76,60,0.45)', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--k-fca5a5, #fca5a5)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' }}>
                                    Logout
                                </button>
                            </div></window.WR.MobileSection>
                        </div>

                        <div style={moduleColumnStyle}>
                            <window.WR.MobileSection title="Alex badge & briefing" defaultOpen={false}><AlexTab sectionStyle={moduleSectionStyle} sectionTitle={sectionTitle} /></window.WR.MobileSection>
                        </div>

                        <div style={moduleColumnStyle}>
                            <window.WR.MobileSection className="wr-settings-display" title="Display" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>DISPLAY</div>
                                <div style={{ fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', marginBottom: '0.75rem', lineHeight: 1.5 }}>
                                    Change the visual style of your dashboard widgets.
                                </div>
                                <div style={_phone ? { display: 'grid', gridTemplateColumns: '1fr', gap: '10px' } : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                    {(window.WrTheme ? window.WrTheme.list() : ['default']).map(themeId => {
                                        const t = window.WrTheme?.themes?.[themeId] || {};
                                        const isActive = (window.WrTheme?.current || 'default') === themeId;
                                        return (
                                            <button key={themeId} aria-pressed={isActive} onClick={() => {
                                                if (window.WrTheme) window.WrTheme.set(themeId);
                                                setSettingsTab('display');
                                            }} style={{
                                                padding: '16px 14px',
                                                background: isActive ? 'var(--acc-fill2, rgba(212,175,55,0.12))' : 'var(--ov-2, rgba(255,255,255,0.03))',
                                                border: isActive ? '2px solid var(--gold)' : '1px solid var(--ov-6, rgba(255,255,255,0.1))',
                                                borderRadius: t.card?.radius || '8px',
                                                cursor: 'pointer',
                                                textAlign: 'center',
                                                transition: '0.15s',
                                            }}>
                                                <div style={{ fontSize: '1.6rem', marginBottom: '6px' }}>{t.preview || '\uD83C\uDFA8'}</div>
                                                <div style={{
                                                    fontFamily: 'var(--font-title)',
                                                    fontSize: 'var(--text-body, 1rem)',
                                                    fontWeight: 700,
                                                    color: isActive ? 'var(--gold)' : 'var(--white)',
                                                    letterSpacing: '0.06em',
                                                }}>{t.name || themeId}</div>
                                                {isActive && (
                                                    <div style={{
                                                        marginTop: '8px',
                                                        fontSize: 'var(--text-label, 0.75rem)',
                                                        fontWeight: 700,
                                                        color: 'var(--gold)',
                                                        textTransform: 'uppercase',
                                                        letterSpacing: '0.08em',
                                                    }}>ACTIVE</div>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div></window.WR.MobileSection>
                        </div>

                        <div style={moduleColumnStyle}>
                            <window.WR.MobileSection title="Plan" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>PLAN</div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
                                    <span style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)' }}>Current plan:</span>
                                    <span style={{ fontSize: 'var(--text-body, 1rem)', fontWeight: 700, color: tierColor[currentTier] || 'var(--silver)', background: tierBg[currentTier] || 'rgba(192,192,192,0.12)', padding: '0.15rem 0.55rem', borderRadius: 'var(--card-radius-xs, 5px)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                                        {tierLabel[currentTier] || 'Dynasty HQ Free'}
                                    </span>
                                </div>
                                <div style={_phone ? { display: 'grid', gridTemplateColumns: '1fr', gap: '0.5rem' } : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                    <button onClick={goToManagePlan} style={{ ...btnPrimary, fontSize: 'var(--text-label, 0.75rem)' }}>Upgrade</button>
                                    <button onClick={goToManagePlan} style={{ ...btnOutline, fontSize: 'var(--text-label, 0.75rem)' }}>Change Plan</button>
                                </div>
                            </div></window.WR.MobileSection>
                            <window.WR.MobileSection title="AI preferences" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>AI SETTINGS</div>
                                <p style={{ color: 'var(--silver)', lineHeight: 1.5 }}>All app features are unlocked. Use shared Gemini or your own AI key.</p>
                                <button onClick={() => { window.location.href = 'ai-settings.html'; }} style={btnOutline}>Manage AI key</button>
                            </div></window.WR.MobileSection>
                            <window.WR.MobileSection title="Data and refresh" defaultOpen={false}><div style={moduleSectionStyle}>
                                <div style={sectionTitle}>DATA</div>
                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                    <button onClick={() => {
                                        Object.keys(localStorage).filter(k => k.startsWith('dhq_leagueintel_') || k.startsWith('dhq_hist_')).forEach(k => localStorage.removeItem(k));
                                        if (window.App) { window.App.LI = {}; window.App.LI_LOADED = false; }
                                        alert('DHQ cache cleared. Reload to rebuild.');
                                    }} style={{ padding: '6px 12px', minHeight: '44px', fontSize: 'var(--text-body, 1rem)', fontFamily: 'var(--font-body)', background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.3)', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--k-e74c3c, #e74c3c)', cursor: 'pointer' }}>
                                        Clear DHQ Cache
                                    </button>
                                    <button onClick={() => { sessionStorage.clear(); alert('Session cache cleared.'); }}
                                        style={{ padding: '6px 12px', minHeight: '44px', fontSize: 'var(--text-body, 1rem)', fontFamily: 'var(--font-body)', background: 'var(--ov-3, rgba(255,255,255,0.04))', border: '1px solid var(--ov-6, rgba(255,255,255,0.1))', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--silver)', cursor: 'pointer' }}>
                                        Clear Session Cache
                                    </button>
                                </div>
                            </div></window.WR.MobileSection>
                            {/* ABOUT section removed (owner ask). */}
                        </div>
                    </div>
                </div>
            );
        }

        // Focused account-only panel — used by the hub gear (Alex / theme / commissioner /
        // AI / data stay in the full in-league settings, not here).
        if (accountOnly) {
            const uname = (typeof window !== 'undefined' && window.OD && window.OD.getCurrentUsername && window.OD.getCurrentUsername()) || '';
            const ini = String(displayName || uname || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '★';
            const labelStyle = { fontFamily: 'var(--font-title)', fontSize: 'var(--text-label, 0.8rem)', letterSpacing: '0.1em', color: 'var(--silver)', textTransform: 'uppercase', marginBottom: '8px' };
            return (
                <div className="wr-settings-modal wr-account-modal" style={phoneSheet
                    ? { background: 'transparent', width: '100%', boxSizing: 'border-box', paddingBottom: 'calc(0.5rem + var(--wr-bottom-inset, 0px))' }
                    : { background: 'var(--dhq-surface, var(--off-black))', border: '1px solid var(--gold)', borderRadius: 'var(--card-radius-lg, 14px)', maxWidth: 'min(440px, calc(100vw - 40px))', width: '100%', boxShadow: '0 16px 48px rgba(0,0,0,0.7)', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '18px 18px 14px', borderBottom: '1px solid var(--acc-line1, rgba(212,175,55,0.18))' }}>
                        <div style={{ width: '44px', height: '44px', borderRadius: '50%', border: '1.5px solid var(--gold)', background: 'var(--black)', color: 'var(--gold)', fontFamily: 'var(--font-title)', fontWeight: 700, fontSize: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{ini}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.15rem', letterSpacing: '0.1em', color: 'var(--gold)' }}>ACCOUNT</div>
                            <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Signed in as {uname || '—'}{isGiftedAccount ? ' · gifted' : ''}</div>
                        </div>
                        <button onClick={onClose} aria-label="Close" style={{ flexShrink: 0, width: phoneSheet ? '44px' : '32px', height: phoneSheet ? '44px' : '32px', borderRadius: 'var(--card-radius-sm, 8px)', background: 'transparent', border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', color: 'var(--silver)', fontSize: '1.2rem', cursor: 'pointer', lineHeight: 1 }}>×</button>
                    </div>
                    <div style={{ padding: '16px 18px 18px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
                        <div>
                            <div style={labelStyle}>Display name</div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <input aria-label="Display name" autoComplete="nickname" style={{ ...inputStyle, marginBottom: 0, flex: 1 }} placeholder={uname} value={displayName} onChange={e => setDisplayName(e.target.value)} />
                                <button onClick={handleDisplayNameSave} style={{ ...btnPrimary, flex: 'none', padding: '0.55rem 0.95rem' }}>Save</button>
                            </div>
                        </div>
                        <div>
                            {!showPw ? (
                                <button onClick={() => setShowPw(true)} style={{ ...btnOutline, width: '100%', flex: 'none' }}>Change password</button>
                            ) : (<>
                                <div style={labelStyle}>Change password</div>
                                <input style={inputStyle} type="password" aria-label="Current password" autoComplete="current-password" placeholder="Current password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} />
                                <input style={inputStyle} type="password" aria-label="New password" autoComplete="new-password" placeholder="New password" value={newPw} onChange={e => setNewPw(e.target.value)} />
                                <input style={{ ...inputStyle, marginBottom: '0.75rem' }} type="password" aria-label="Confirm new password" autoComplete="new-password" placeholder="Confirm new password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} />
                                <button onClick={handleChangePassword} disabled={pwPending} style={{ ...btnPrimary, width: '100%', flex: 'none' }}>{pwPending ? 'Updating…' : 'Update password'}</button>
                                {pwMsg && <div role="status" aria-live="polite" style={{ marginTop: '0.5rem', fontSize: 'var(--text-label, 0.75rem)', color: pwMsg.startsWith('ok') ? 'var(--win-green)' : 'var(--k-e74c3c, #e74c3c)' }}>{pwMsg.replace(/^ok /, '').replace(/^x /, '')}</div>}
                            </>)}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '12px 14px', background: 'var(--ov-1, rgba(255,255,255,0.02))', border: '1px solid var(--acc-line1, rgba(212,175,55,0.18))', borderRadius: 'var(--card-radius, 10px)' }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={labelStyle} >Plan</div>
                                <div style={{ marginTop: '2px', fontSize: 'var(--text-body, 1rem)', fontWeight: 700, color: tierColor[currentTier] || 'var(--silver)' }}>{tierLabel[currentTier] || 'Dynasty HQ Free'}</div>
                            </div>
                            <button onClick={goToManagePlan} style={{ ...btnOutline, flex: 'none', padding: '0.5rem 0.9rem' }}>Manage</button>
                        </div>
                        <button onClick={() => { window.location.href = 'ai-settings.html'; }} style={{ ...btnOutline, width: '100%', marginBottom: '0.75rem' }}>AI settings</button>
                        <button onClick={handleLogout} style={{ padding: '0.8rem', background: 'rgba(231,76,60,0.14)', border: '1px solid rgba(231,76,60,0.4)', borderRadius: 'var(--card-radius, 10px)', color: 'var(--k-fca5a5, #fca5a5)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' }}>Sign out</button>
                    </div>
                </div>
            );
        }

        return (
                <div className={isModule ? 'wr-settings-module' : 'wr-settings-modal'} style={shellStyle} onClick={isModule ? undefined : (e) => e.stopPropagation()}>
                    <h2 style={{ fontFamily: 'var(--font-title)', fontSize: 'var(--text-title)', color: 'var(--gold)', marginBottom: '0.55rem', textAlign: isModule ? 'left' : 'center', letterSpacing: '0.12em' }}>SETTINGS</h2>

                    <div style={{ fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', marginBottom: '1rem' }}>
                        Logged in as: <strong style={{ color: 'var(--white)' }}>{sleeperUsername}</strong>
                        {isGiftedAccount && <span style={{ marginLeft: '0.5rem', fontSize: 'var(--text-label, 0.75rem)', color: 'var(--gold)', background: 'var(--acc-fill3, rgba(212,175,55,0.15))', padding: '0.1rem 0.4rem', borderRadius: 'var(--card-radius-xs, 5px)' }}>GIFTED — change your password below</span>}
                    </div>

                    {/* Tab bar — phone re-pours the same six sections as P2
                        .wr-seg chips (44px, horizontal scroll); desktop keeps
                        the .wr-module-nav row byte-identical. */}
                    {_phone ? (
                        <div className="wr-seg" style={{ marginBottom: '1rem' }}>
                            {[
                                { id: 'account', label: 'Account' },
                                { id: 'alex', label: 'Alex' },
                                { id: 'display', label: 'Display' },
                                { id: 'subscription', label: 'Plan' },
                                { id: 'data', label: 'Data' },
                            ].map(tab => (
                                <button key={tab.id} aria-current={settingsTab === tab.id ? 'page' : undefined} className={settingsTab === tab.id ? 'is-on' : ''} style={{ minHeight: '44px' }} onClick={() => setSettingsTab(tab.id)}>{tab.label}</button>
                            ))}
                        </div>
                    ) : (
                    <div className="wr-module-nav" style={{ marginBottom: '1.25rem' }}>
                        {[
                            { id: 'account', label: 'Account' },
                            { id: 'alex', label: 'Alex' },
                            { id: 'display', label: 'Display' },
                            { id: 'subscription', label: 'Plan' },
                            { id: 'data', label: 'Data' },
                        ].map(tab => (
                            <button key={tab.id} aria-current={settingsTab === tab.id ? 'page' : undefined} className={settingsTab === tab.id ? 'is-active' : ''} onClick={() => setSettingsTab(tab.id)}>{tab.label}</button>
                        ))}
                    </div>
                    )}

                    {/* ══ ACCOUNT TAB ══ */}
                    {settingsTab === 'account' && (<>
                    {/* ── DISPLAY NAME ── */}
                    <div style={sectionStyle}>
                        <div style={sectionTitle}>DISPLAY NAME</div>
                        <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginBottom: '0.5rem' }}>Custom name (optional)</div>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <input
                                aria-label="Display name" autoComplete="nickname" style={{ ...inputStyle, marginBottom: 0, flex: 1 }}
                                placeholder={sleeperUsername}
                                value={displayName}
                                onChange={e => setDisplayName(e.target.value)}
                            />
                            <button onClick={handleDisplayNameSave} style={{ ...btnPrimary, flex: 'none', padding: '0.55rem 0.85rem' }}>Save</button>
                        </div>
                    </div>

                    {/* ── CHANGE PASSWORD ── */}
                    <div style={sectionStyle}>
                        <div style={sectionTitle}>CHANGE PASSWORD</div>
                        <input style={inputStyle} type="password" aria-label="Current password" autoComplete="current-password" placeholder="Current password" value={currentPw} onChange={e => setCurrentPw(e.target.value)} />
                        <input style={inputStyle} type="password" aria-label="New password" autoComplete="new-password" placeholder="New password" value={newPw} onChange={e => setNewPw(e.target.value)} />
                        <input style={{ ...inputStyle, marginBottom: '0.75rem' }} type="password" aria-label="Confirm new password" autoComplete="new-password" placeholder="Confirm new password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} />
                        <button onClick={handleChangePassword} disabled={pwPending} style={{ ...btnPrimary, width: '100%', flex: 'none' }}>{pwPending ? 'Updating…' : 'Update password'}</button>
                        {pwMsg && <div role="status" aria-live="polite" style={{ marginTop: '0.5rem', fontSize: 'var(--text-label, 0.75rem)', color: pwMsg.startsWith('ok') ? 'var(--win-green)' : 'var(--k-e74c3c, #e74c3c)' }}>{pwMsg}</div>}
                    </div>

                    {/* Phase 10: Leaguemate Access card removed per user feedback (2026-04-18) */}
                    </>)}

                    {/* ══ ALEX TAB — Avatar + GM Briefing replay ══ */}
                    {settingsTab === 'alex' && <AlexTab sectionStyle={sectionStyle} sectionTitle={sectionTitle} />}

                    {/* ══ DISPLAY TAB ══ */}
                    {settingsTab === 'display' && (<>
                        <div style={sectionStyle}>
                            <div style={sectionTitle}>DASHBOARD THEME</div>
                            <div style={{ fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', marginBottom: '0.75rem', lineHeight: 1.5 }}>
                                Change the visual style of your dashboard widgets.
                            </div>
                            <div style={_phone ? { display: 'grid', gridTemplateColumns: '1fr', gap: '10px' } : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                {(window.WrTheme ? window.WrTheme.list() : ['default']).map(themeId => {
                                    const t = window.WrTheme?.themes?.[themeId] || {};
                                    const isActive = (window.WrTheme?.current || 'default') === themeId;
                                    return (
                                        <button key={themeId} aria-pressed={isActive} onClick={() => {
                                            if (window.WrTheme) window.WrTheme.set(themeId);
                                            // Force re-render by updating a dummy state
                                            setSettingsTab('display');
                                        }} style={{
                                            padding: '16px 14px',
                                            background: isActive ? 'var(--acc-fill2, rgba(212,175,55,0.12))' : 'var(--ov-2, rgba(255,255,255,0.03))',
                                            border: isActive ? '2px solid var(--gold)' : '1px solid var(--ov-6, rgba(255,255,255,0.1))',
                                            borderRadius: t.card?.radius || '8px',
                                            cursor: 'pointer',
                                            textAlign: 'center',
                                            transition: '0.15s',
                                        }}>
                                            <div style={{ fontSize: '1.6rem', marginBottom: '6px' }}>{t.preview || '🎨'}</div>
                                            <div style={{
                                                fontFamily: 'var(--font-title)',
                                                fontSize: 'var(--text-body, 1rem)',
                                                fontWeight: 700,
                                                color: isActive ? 'var(--gold)' : 'var(--white)',
                                                letterSpacing: '0.06em',
                                            }}>{t.name || themeId}</div>
                                            <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', opacity: 0.6, marginTop: '4px' }}>
                                                {themeId === 'default' ? 'Dark mode · blue accent' : themeId === 'light' ? 'Light mode · clean & bright' : 'Custom theme'}
                                            </div>
                                            {isActive && (
                                                <div style={{
                                                    marginTop: '8px',
                                                    fontSize: 'var(--text-label, 0.75rem)',
                                                    fontWeight: 700,
                                                    color: 'var(--gold)',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '0.08em',
                                                }}>ACTIVE</div>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </>)}

                    {/* ══ SUBSCRIPTION TAB ══ */}
                    {settingsTab === 'subscription' && (<>
                    <div style={sectionStyle}>
                        <div style={sectionTitle}>CURRENT PLAN</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
                            <span style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)' }}>Current plan:</span>
                            <span style={{ fontSize: 'var(--text-body, 1rem)', fontWeight: 700, color: tierColor[currentTier] || 'var(--silver)', background: tierBg[currentTier] || 'rgba(192,192,192,0.12)', padding: '0.15rem 0.55rem', borderRadius: 'var(--card-radius-xs, 5px)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                                {tierLabel[currentTier] || 'Dynasty HQ Free'}
                            </span>
                        </div>
                        <div style={_phone ? { display: 'grid', gridTemplateColumns: '1fr', gap: '0.5rem' } : { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                            <button onClick={goToManagePlan} style={{ ...btnPrimary, fontSize: 'var(--text-label, 0.75rem)' }}>Upgrade</button>
                            <button onClick={goToManagePlan} style={{ ...btnOutline, fontSize: 'var(--text-label, 0.75rem)' }}>Change Plan</button>
                        </div>
                        <div style={{ marginTop: '0.6rem', fontSize: 'var(--text-label, 0.75rem)', color: 'var(--ov-8, rgba(255,255,255,0.3))', textAlign: 'center' }}>Manage your Dynasty HQ subscription</div>
                    </div>

                    <div style={sectionStyle}>
                        <div style={sectionTitle}>BYO AI KEY</div>
                        <div style={{ fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', lineHeight: 1.55, marginBottom: '0.75rem' }}>
                            All app features are unlocked. Use shared Gemini or add your own Gemini, OpenAI, or Anthropic key for this browser session.
                        </div>
                        <button onClick={() => { window.location.href = 'ai-settings.html'; }} style={{ ...btnOutline, width: '100%', flex: 'none', fontSize: 'var(--text-body, 1rem)' }}>Review AI Setup</button>
                    </div>
                    </>)}

                    {/* ══ DATA TAB ══ */}
                    {settingsTab === 'data' && (<>
                    <div style={sectionStyle}>
                        <div style={sectionTitle}>CACHE MANAGEMENT</div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button onClick={() => {
                                Object.keys(localStorage).filter(k => k.startsWith('dhq_leagueintel_') || k.startsWith('dhq_hist_')).forEach(k => localStorage.removeItem(k));
                                if (window.App) { window.App.LI = {}; window.App.LI_LOADED = false; }
                                alert('DHQ cache cleared. Reload to rebuild.');
                            }} style={{ padding: '6px 12px', minHeight: '44px', fontSize: 'var(--text-body, 1rem)', fontFamily: 'var(--font-body)', background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.3)', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--k-e74c3c, #e74c3c)', cursor: 'pointer' }}>
                                Clear DHQ Cache
                            </button>
                            <button onClick={() => { sessionStorage.clear(); alert('Session cache cleared.'); }}
                                style={{ padding: '6px 12px', minHeight: '44px', fontSize: 'var(--text-body, 1rem)', fontFamily: 'var(--font-body)', background: 'var(--ov-3, rgba(255,255,255,0.04))', border: '1px solid var(--ov-6, rgba(255,255,255,0.1))', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--silver)', cursor: 'pointer' }}>
                                Clear Session Cache
                            </button>
                        </div>
                    </div>

                    {/* ── ABOUT ── */}
                    <div style={sectionStyle}>
                        <div style={sectionTitle}>ABOUT</div>
                        <div style={{ fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', opacity: 0.65 }}>
                            Dynasty HQ v2.0 &middot; Powered by DHQ Engine
                        </div>
                    </div>
                    </>)}

                    <div style={{ display: 'flex', gap: '0.75rem', flexDirection: 'column', marginTop: '1.5rem' }}>
                        <button onClick={handleLogout} style={{ padding: '0.75rem', background: 'linear-gradient(135deg, var(--k-e74c3c, #e74c3c) 0%, var(--k-c0392b, #c0392b) 100%)', border: 'none', borderRadius: 'var(--card-radius-sm, 8px)', color: 'white', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' }}>
                            Logout
                        </button>
                        {!isModule && <button onClick={onClose} style={{ padding: '0.75rem', background: 'var(--black)', border: '2px solid var(--gold)', borderRadius: 'var(--card-radius-sm, 8px)', color: 'var(--gold)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-body, 1rem)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', cursor: 'pointer' }}>
                            Close
                        </button>}
                    </div>
                </div>
        );
    }

    function SettingsDesktopDialog(props) {
        const dialogRef = React.useRef(null);
        React.useEffect(() => {
            const dialog = dialogRef.current;
            const opener = document.activeElement;
            dialog.showModal();
            return () => {
                dialog.close();
                if (opener?.isConnected) opener.focus({preventScroll:true});
            };
        }, []);
        return (
            <dialog className="dhq-settings-dialog" ref={dialogRef} aria-label={props.accountOnly ? 'Account settings' : 'Settings'}
                onCancel={event => { event.preventDefault(); props.onClose(); }}
                onClick={event => {
                    if (event.target !== event.currentTarget) return;
                    const box = event.currentTarget.getBoundingClientRect();
                    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) props.onClose();
                }}>
                <SettingsContent {...props} mode="modal" />
            </dialog>
        );
    }

    function SettingsModal(props) {
        const desktop = <SettingsDesktopDialog {...props} />;
        const Sheet = window.WR && window.WR.Sheet;
        if (!Sheet) return desktop;
        return (
            <Sheet open={true} onClose={props.onClose} ariaLabel={props.accountOnly ? 'Account settings' : 'Settings'} showClose={false} height="92dvh" desktop={desktop}>
                <SettingsContent {...props} mode="modal" phoneSheet={true} />
            </Sheet>
        );
    }

    function SettingsModule(props) {
        return (
            <div style={{ padding: '10px 16px 16px', maxWidth: '1380px', margin: '0 auto' }}>
                <SettingsContent {...props} mode="module" />
            </div>
        );
    }

    window.SettingsModal = SettingsModal;
    window.SettingsModule = SettingsModule;
