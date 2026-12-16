// Existing upgrade overlay. Use the same offer and return path as account settings.
(function () {
  'use strict';

  const INTEREST_KEY = 'dhq_pro_interest';

  // The capability shim may unlock features without an active subscription.
  const accountTier = () => window.WR?.EntryIntent?.plan().tier || 'unknown';
  const TIERS = [
    { name: 'Free', price: '$0', period: '', features: ['One Sleeper league', 'League-specific DHQ values', 'Player cards with age curves'], accent: '#fff' },
    { name: 'Dynasty HQ Pro', get price() { return window.WR?.EntryIntent?.offer('monthly')?.amount || '—'; }, period: '/mo', features: ['Everything in Free', 'Multi-league support', 'Owner DNA and trade estimates', 'Trade finder + trade memory', 'Draft boards and league pick values', 'Alex Ingram', 'Trophy Room and league history'], accent: '#D4AF37', recommended: true },
  ];

  const FAQ_ITEMS = [
    {
      q: 'Can I cancel anytime?',
      a: 'Manage cancellation in your account settings.',
    },
    {
      q: 'What happens to my data if I downgrade?',
      a: 'Your data stays — Field Log notes, Owner DNA profiles, and league history are retained. You just lose access to premium features until you resubscribe.',
    },
  ];

  // ── Trial recap ────────────────────────────────────────────────
  function _getTrialRecap() {
    try {
      const raw = localStorage.getItem('dhq_trial_usage');
      if (!raw) return [];
      const u = JSON.parse(raw);
      return [
        u.trade_scenarios_explored > 0 && `${u.trade_scenarios_explored} trade scenario${u.trade_scenarios_explored !== 1 ? 's' : ''} explored`,
        u.briefings_received > 0       && `${u.briefings_received} daily briefing${u.briefings_received !== 1 ? 's' : ''} received`,
        u.draft_targets_flagged > 0    && `${u.draft_targets_flagged} draft target${u.draft_targets_flagged !== 1 ? 's' : ''} flagged`,
        u.ai_chats_sent > 0            && `${u.ai_chats_sent} Scout message${u.ai_chats_sent !== 1 ? 's' : ''} sent`,
        u.owner_dna_views > 0          && `${u.owner_dna_views} owner profile${u.owner_dna_views !== 1 ? 's' : ''} viewed`,
        u.waiver_bids_placed > 0       && `${u.waiver_bids_placed} waiver recommendation${u.waiver_bids_placed !== 1 ? 's' : ''} used`,
      ].filter(Boolean);
    } catch { return []; }
  }

  // ── Stripe / subscribe handler ─────────────────────────────────
  function handleSubscribe() {
    if (accountTier() === 'standard') {
      window.location.assign(window.WR.EntryIntent.plan().path);
      return;
    }
    // Record conversion intent so we can follow up
    try {
      const entry = { ts: Date.now(), tier: accountTier() };
      localStorage.setItem(INTEREST_KEY, JSON.stringify(entry));
    } catch {}
    const entry = window.WR?.EntryIntent;
    const offer = entry?.offer('monthly');
    window.location.assign(offer?.upgrade || 'upgrade.html');
  }

  // ── DOM ────────────────────────────────────────────────────────
  function _ensureDOM() {
    if (document.getElementById('pro-launch-overlay')) return;

    const el = document.createElement('div');
    el.id = 'pro-launch-overlay';
    el.style.cssText = [
      'display:none',
      'position:fixed',
      'inset:0',
      'z-index:10002',
      'background:#090909',
      'overflow-y:auto',
      '-webkit-overflow-scrolling:touch',
      'opacity:0',
      'transition:opacity .22s ease',
    ].join(';');

    el.innerHTML = `
      <div style="min-height:100vh;max-width:540px;margin:0 auto;padding:0 20px 80px">

        <!-- Sticky close bar -->
        <div style="position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;padding:14px 0 6px;background:#090909">
          <button id="pro-launch-close" aria-label="Close plans"
            style="background:rgba(255,255,255,.09);border:none;border-radius:50%;width:44px;height:44px;cursor:pointer;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.7);font-size:20px;line-height:1;font-family:inherit;flex-shrink:0;transition:background .15s"
            onmouseover="this.style.background='rgba(255,255,255,.16)'"
            onmouseout="this.style.background='rgba(255,255,255,.09)'">&#x2715;</button>
        </div>

        <h1 id="pro-launch-hero-heading" style="font-size:24px;text-align:center;margin:0 0 20px">Plans</h1>

        <!-- Tier comparison cards -->
        <div id="pro-launch-tiers" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,148px),1fr));gap:8px;margin-bottom:32px"></div>

        <!-- Trial recap (shown only if usage data exists) -->
        <div id="pro-launch-recap" style="display:none;background:rgba(212,175,55,.06);border:1px solid rgba(212,175,55,.16);border-radius:var(--card-radius-lg, 14px);padding:16px 20px;margin-bottom:32px">
          <div style="font-size:11px;font-weight:700;letter-spacing:0;text-transform:uppercase;color:rgba(212,175,55,.9);margin-bottom:10px">Your trial activity</div>
          <div id="pro-launch-recap-list"></div>
        </div>

        <!-- Primary CTA -->
        <button id="pro-launch-cta"
          style="width:100%;padding:18px;background:linear-gradient(135deg,#d4af37,#b8941f);color:#1a1000;border:none;border-radius:var(--card-radius-lg, 14px);font-size:16px;font-weight:800;cursor:pointer;letter-spacing:0;box-shadow:0 8px 32px rgba(212,175,55,.32);margin-bottom:12px;font-family:inherit;transition:transform .15s,box-shadow .15s"
          onmouseover="this.style.transform='translateY(-2px)';this.style.boxShadow='0 14px 48px rgba(212,175,55,.45)'"
          onmouseout="this.style.transform='';this.style.boxShadow='0 8px 32px rgba(212,175,55,.32)'">
          Choose billing period
        </button>

        <!-- Secondary: continue with free -->
        <div style="text-align:center;margin-bottom:36px">
          <button id="pro-launch-skip"
            style="background:none;border:none;cursor:pointer;min-height:44px;font-size:14px;color:rgba(255,255,255,.75);font-family:inherit;padding:10px;transition:color .15s"
            onmouseover="this.style.color='rgba(255,255,255,.95)'"
            onmouseout="this.style.color='rgba(255,255,255,.75)'">
            Continue with Free
          </button>
        </div>

        <!-- FAQ -->
        <div style="border-top:1px solid rgba(255,255,255,.07);padding-top:28px;margin-bottom:24px">
          <div style="font-size:11px;font-weight:700;letter-spacing:0;text-transform:uppercase;color:rgba(255,255,255,.75);margin-bottom:16px">Common questions</div>
          <div id="pro-launch-faq"></div>
        </div>

        <!-- Manage subscription link (paid users only) -->
        <div id="pro-launch-manage" style="display:none;text-align:center;padding-bottom:8px">
          <button
            onclick="window.location.assign(window.WR?.EntryIntent?.withReturn('onboarding.html?manage=true') || 'onboarding.html?manage=true')"
            style="background:none;border:none;cursor:pointer;min-height:44px;font-size:14px;color:rgba(255,255,255,.75);text-decoration:underline;font-family:inherit;padding:8px">
            Manage Subscription
          </button>
        </div>

      </div>`;

    document.body.appendChild(el);
    document.getElementById('pro-launch-close').addEventListener('click', hideProLaunchPage);
    document.getElementById('pro-launch-skip').addEventListener('click', hideProLaunchPage);
  }

  // ── Render helpers ─────────────────────────────────────────────
  function _renderTiers() {
    const container = document.getElementById('pro-launch-tiers');
    if (!container) return;
    const currentTier = accountTier();
    container.innerHTML = TIERS.map(t => {
      const isCurrent = (currentTier === 'standard' && t.name === 'Dynasty HQ Pro') || (currentTier === 'free' && t.name === 'Free');
      return `
      <div style="background:${t.recommended ? 'rgba(212,175,55,.06)' : 'rgba(255,255,255,.03)'};border:${t.recommended ? '2px solid rgba(212,175,55,.35)' : '1px solid rgba(255,255,255,.08)'};border-radius:var(--card-radius-lg, 14px);padding:14px;position:relative;${isCurrent ? 'outline:2px solid rgba(46,204,113,.4);outline-offset:2px' : ''}">
        <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:4px;margin-bottom:8px">
          <span style="font-size:22px;font-weight:800;color:${t.accent};letter-spacing:0">${t.price}</span>
          <span style="font-size:12px;color:rgba(255,255,255,.75)">${t.period}</span>
        </div>
        <div style="font-size:13px;font-weight:700;color:#fff;margin-bottom:8px">${t.name}</div>
        <div style="display:flex;flex-direction:column;gap:4px">
          ${t.features.map(f => `<div style="font-size:13px;color:rgba(255,255,255,.75);display:flex;align-items:center;gap:5px"><span style="color:${t.accent};font-size:11px;flex-shrink:0">✓</span>${f}</div>`).join('')}
        </div>
        ${isCurrent ? '<div style="margin-top:8px;font-size:11px;font-weight:700;color:#2ECC71;text-transform:uppercase;letter-spacing:0">CURRENT PLAN</div>' : ''}
      </div>`;
    }).join('');
  }

  function _renderRecap() {
    const wrap = document.getElementById('pro-launch-recap');
    const list = document.getElementById('pro-launch-recap-list');
    if (!wrap || !list) return;
    const stats = _getTrialRecap();
    if (!stats.length) { wrap.style.display = 'none'; return; }
    list.innerHTML = stats.map(s => `
      <div style="display:flex;align-items:center;gap:8px;font-size:13px;color:rgba(255,255,255,.75);padding:3px 0">
        <span style="color:#d4af37;font-size:11px;font-weight:700;flex-shrink:0">✓</span>${s}
      </div>`).join('');
    wrap.style.display = 'block';
  }

  function _renderFAQ() {
    const container = document.getElementById('pro-launch-faq');
    if (!container) return;
    container.innerHTML = FAQ_ITEMS.map(item => `
      <div style="border-bottom:1px solid rgba(255,255,255,.06)">
        <button onclick="(function(b){var a=b.nextElementSibling,o=a.style.maxHeight==='0px'||!a.style.maxHeight;a.style.maxHeight=o?(a.scrollHeight+'px'):'0px';a.style.opacity=o?'1':'0';b.querySelector('.faq-ch').style.transform=o?'rotate(180deg)':'rotate(0)'})(this)"
          style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 0;background:none;border:none;cursor:pointer;font-family:inherit;text-align:left">
          <span style="font-size:14px;font-weight:600;color:rgba(255,255,255,.65);line-height:1.35">${item.q}</span>
          <svg class="faq-ch" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="2.5" style="flex-shrink:0;transition:transform .22s"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        <div style="max-height:0;overflow:hidden;opacity:0;transition:max-height .28s ease,opacity .22s ease">
          <div style="padding:0 0 15px;font-size:13px;color:rgba(255,255,255,.75);line-height:1.68">${item.a}</div>
        </div>
      </div>`).join('');
  }

  // ── ESC key ────────────────────────────────────────────────────
  let _escBound = false;
  function _bindEsc() {
    if (_escBound) return;
    _escBound = true;
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hideProLaunchPage(); });
  }

  // ── Public API ─────────────────────────────────────────────────
  function showProLaunchPage() {
    _ensureDOM();
    _bindEsc();

    const overlay = document.getElementById('pro-launch-overlay');
    if (!overlay) return;

    // Manage subscription section — only for paid users
    const tier = accountTier();
    const manageEl = document.getElementById('pro-launch-manage');
    const managed = tier === 'standard';
    if (manageEl) manageEl.style.display = managed ? '' : 'none';

    // Populate content
    _renderTiers();
    _renderFAQ();
    _renderRecap();

    // Show with fade-in
    overlay.scrollTop = 0;
    overlay.style.display = 'block';
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => { overlay.style.opacity = '1'; });

    // Wire CTA
    const cta = document.getElementById('pro-launch-cta');
    if (cta) {
      cta.hidden = managed;
      cta.onclick = handleSubscribe;
    }
    document.getElementById('pro-launch-skip').textContent = managed ? 'Close' : 'Continue with Free';
  }

  function hideProLaunchPage() {
    const overlay = document.getElementById('pro-launch-overlay');
    if (!overlay) return;
    overlay.style.opacity = '0';
    setTimeout(() => {
      overlay.style.display = 'none';
      document.body.style.overflow = '';
    }, 220);
  }

  window.showProLaunchPage  = showProLaunchPage;
  window.hideProLaunchPage  = hideProLaunchPage;
  window.handleSubscribe    = handleSubscribe;
  window.App = window.App || {};
  window.App.showProLaunchPage = showProLaunchPage;
  window.App.hideProLaunchPage = hideProLaunchPage;
  window.App.handleSubscribe   = handleSubscribe;
})();
