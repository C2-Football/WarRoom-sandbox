/* global atob */
/* Free product access and request-scoped personal AI credentials.
 * Loaded after shared AI dispatch so every surface uses the same server adapter.
 */
(function () {
  'use strict';
  var storageKey = 'dhq_personal_ai_v1';
  var legacyKeys = ['dynastyhq_ai_provider', 'dynastyhq_ai_key', 'dynastyhq_ai_model', 'dynastyhq_xai_key', 'dynastyhq_provider', 'dynastyhq_gemini_key', 'dynastyhq_anthropic_key'];
  var providers = ['gemini', 'openai', 'anthropic'];
  function token() {
    if (window.OD && window.OD.getSessionToken) return window.OD.getSessionToken();
    for (var name of ['fw_session_v1', 'od_session_v1']) {
      try { var s = JSON.parse(localStorage.getItem(name) || 'null'); if (s && s.token) return s.token; } catch (_) {}
    }
    return null;
  }
  function owner() {
    try {
      var part = token().split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      var p = JSON.parse(atob(part));
      if (p.exp && Number(p.exp) * 1000 <= Date.now()) return '';
      return String(p.app_metadata && (p.app_metadata.user_id || p.app_metadata.sleeper_username) || p.sub || '');
    } catch (_) { return ''; }
  }
  function clear() {
    sessionStorage.removeItem(storageKey);
    legacyKeys.forEach(function (key) { localStorage.removeItem(key); sessionStorage.removeItem(key); });
    if (window.S) { window.S.apiKey = ''; window.S.aiProvider = 'gemini'; }
  }
  function get() {
    try {
      var config = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (!config) return null;
      if (!owner() || config.owner !== owner()) { clear(); return null; }
      return config;
    } catch (_) { return null; }
  }
  function save(provider, key, model) {
    if (!owner()) throw new Error('Sign in before adding a personal key.');
    key = String(key || '').trim(); model = String(model || '').trim();
    if (!providers.includes(provider) || key.length < 10 || key.length > 1024 || /[\s\x00-\x1f]/.test(key)) throw new Error('Choose your provider and enter a valid API key.');
    if (model && !/^[a-zA-Z0-9._-]{1,100}$/.test(model)) throw new Error('Enter a valid model name or leave it blank.');
    clear();
    sessionStorage.setItem(storageKey, JSON.stringify({ owner: owner(), provider: provider, key: key, model: model }));
  }
  // Discard unscoped legacy credentials instead of transferring another account's key.
  legacyKeys.forEach(function (key) { try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch (_) {} });
  window.DHQAI = { get: get, save: save, clear: clear, isSignedIn: function () { return !!owner(); } };
  window.OD = window.OD || {};
  // The standalone panel and replies with their own citations share a single
  // source policy. Provider markup only belongs inside a restricted frame.
  function attribution(grounding) {
    var sources = [], seen = new Set();
    (Array.isArray(grounding?.sources) ? grounding.sources : []).slice(0, 12).forEach(function (source) {
      if (typeof source?.url !== 'string') return;
      try {
        var url = new URL(source.url);
        if (url.protocol !== 'https:' || url.username || url.password || seen.has(url.href)) return;
        seen.add(url.href);
        sources.push({ url: url.href, title: typeof source.title === 'string' && source.title.trim() || url.hostname });
      } catch (_) { /* Ignore malformed provider URLs. */ }
    });
    var html = typeof grounding?.searchSuggestions === 'string' && grounding.searchSuggestions.trim();
    var suggestions = html ? {
      title: 'Google Search suggestions', sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerPolicy: 'no-referrer',
      srcDoc: '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src https: data:; base-uri \'none\'; form-action \'none\'">' + html.slice(0, 50000),
    } : null;
    return sources.length || suggestions ? { sources: sources, suggestions: suggestions } : null;
  }
  function showSources(grounding) {
    if (!window.document?.body) return;
    var document = window.document;
    var panel = document.getElementById('dhq-ai-sources');
    if (panel) panel.remove();
    var content = attribution(grounding);
    if (!content) return;
    panel = document.createElement('aside'); panel.id = 'dhq-ai-sources';
    panel.setAttribute('aria-label', 'Sources for latest AI response');
    panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:10050;width:min(380px,calc(100vw - 24px));max-height:35vh;overflow:auto;background:#191b24;color:#e6e9ed;border:1px solid #505360;border-radius:var(--card-radius-sm, 8px);padding:12px;font:14px system-ui';
    var heading = document.createElement('strong'); heading.textContent = 'Sources for latest AI response'; panel.appendChild(heading);
    var close = document.createElement('button'); close.textContent = 'Close'; close.type = 'button'; close.style.cssText = 'float:right;min-height:32px;cursor:pointer'; close.onclick = function () { panel.remove(); }; panel.appendChild(close);
    var list = document.createElement('ul');
    content.sources.forEach(function (source) {
      var li = document.createElement('li'), link = document.createElement('a');
      link.href = source.url; link.textContent = source.title;
      link.target = '_blank'; link.rel = 'noopener noreferrer'; link.style.color = '#dfbd61';
      li.appendChild(link); list.appendChild(li);
    });
    if (content.sources.length) panel.appendChild(list);
    if (content.suggestions) {
      var frame = document.createElement('iframe'); frame.title = content.suggestions.title;
      frame.setAttribute('sandbox', content.suggestions.sandbox);
      frame.referrerPolicy = content.suggestions.referrerPolicy; frame.style.cssText = 'width:100%;height:110px;border:0;background:white';
      frame.srcdoc = content.suggestions.srcDoc;
      panel.appendChild(frame);
    }
    document.body.appendChild(panel);
  }
  window.OD.callAI = async function (args) {
    var jwt = token();
    if (!jwt) { clear(); throw new Error('Sign in to use AI.'); }
    var config = get();
    var headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + jwt };
    if (config) {
      headers['X-AI-Provider'] = config.provider; headers['X-AI-Key'] = config.key;
      if (config.model) headers['X-AI-Model'] = config.model;
    }
    var context = args.context;
    if (typeof context === 'string') {
      try { JSON.parse(context); } catch (_) { context = { callType: args.type || 'recon-chat', userMessage: context, messages: [{ role: 'user', content: context }] }; }
    }
    // Resolve once at request time; never attach the open league to a portfolio
    // or an explicitly different league's request.
    if (typeof context === 'string') { try { context = JSON.parse(context); } catch (_) {} }
    var league = window.S?.currentLeague;
    var contextId = context?.leagueId || context?.currentLeagueId || context?.decisionContext?.leagueId;
    var leagueId = league?.league_id || league?.id;
    var portfolio = args.type === 'dashboard_digest' || Array.isArray(context?.leagues);
    if (context && typeof context === 'object' && !Array.isArray(context) && !portfolio && leagueId && (!contextId || String(contextId) === String(leagueId)) && window.WR?.AIContext) {
      context = { ...context, decisionContext: context.decisionContext || window.WR.AIContext.decisionContext(league) };
    }
    var appConfig = window.App && window.App.CONFIG || window.OD.CONFIG || {};
    var base = appConfig.supabaseUrl || 'https://sxshiqyxhhifvtfqawbq.supabase.co';
    // Personal keys are sent only to our authenticated AI function, never arbitrary model URLs.
    var response = await fetch(base + '/functions/v1/ai-analyze', {
      method: 'POST', headers: headers, body: JSON.stringify({ type: args.type || 'recon-chat', context: context }),
      ...(args.signal ? { signal: args.signal } : {}),
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      if (response.status === 401 && !args.signal?.aborted && token() === jwt) clear();
      var error = new Error(data.error || 'AI request could not be completed.'); error.status = response.status; throw error;
    }
    if (!args.inlineGrounding) showSources(data.grounding);
    return data;
  };
  window.hasServerAI = window.hasAnyAI = function () { return !!token(); };
  window.callClaude = async function (messages, useWebSearch, retries, maxTokens, callType, request) {
    var inline = typeof request?.onGrounding === 'function';
    var data = await window.OD.callAI({ type: callType || 'recon-chat', signal: request?.signal, inlineGrounding: inline, context: {
      messages: messages, useWebSearch: !!useWebSearch, maxTokens: maxTokens || 600,
      callType: callType || 'recon-chat', system: typeof window.DHQ_IDENTITY === 'string' ? window.DHQ_IDENTITY : undefined,
    } });
    if (inline) request.onGrounding(attribution(data?.grounding));
    return data?.analysis;
  };
  window.App = window.App || {};
  window.App.callClaude = window.callClaude;
  window.App.hasAnyAI = window.hasAnyAI;
  window.App.hasServerAI = window.hasServerAI;
  var signOut = window.OD.signOut;
  if (signOut) window.OD.signOut = function () { clear(); return signOut.apply(this, arguments); };
  window.addEventListener('storage', function (e) { if (['fw_session_v1', 'od_session_v1'].includes(e.key)) get(); });
})();
