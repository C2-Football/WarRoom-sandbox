// ══════════════════════════════════════════════════════════════════
// module-loader.js — generic lazy-loader for deferred module groups.
// Heavy feature modules are emitted INERT in the HTML (type="text/wr-deferred",
// data-wr-defer="<group>") by every build/serve pipeline, so the browser never
// parses or executes them at app boot. On first use (e.g. a tab open) the owning
// surface calls window.wrLoadModuleGroup('<group>'), which injects executable
// copies in DOM order. Groups: draft (~28 scripts, ~1.26MB), trade, fa,
// analysis (league-map + analytics, which embeds LeagueMapTab), alex, compare,
// trophies, empire.
//
// Execution within a group must be IN ORDER (e.g. 11 draft modules destructure
// window.DraftCC.styles at IIFE entry, so styles.js must run before them). All
// tags are injected at once with async=false — the browser fetches them in
// parallel but the in-order queue guarantees they execute in DOM order.
//
// Raw dev mode (serve-static without --compile) leaves the tags as
// type="text/babel"; Babel standalone executes them at boot, so there is
// nothing to inject and the loader resolves immediately.
// ══════════════════════════════════════════════════════════════════
(function () {
  'use strict';
  var promises = {};
  // Scripts that have already fetched AND executed, by src. A retry re-injects
  // only what's still missing — re-running an IIFE that already ran would
  // double-register its listeners and reset its module state.
  var executed = {};
  // Vault and Duat share some sheets. Activating the existing link prevents
  // duplicate requests and preserves the cascade even when both games open.
  var styleRequests = new WeakMap();
  function activateSheet(link) {
    if (styleRequests.has(link)) return styleRequests.get(link);
    var loaded = new Promise(function (resolve, reject) {
      var deadline = setTimeout(function () { finish(true); }, GROUP_TIMEOUT_MS);
      function finish(error) {
        clearTimeout(deadline);
        link.onload = link.onerror = null;
        if (error) {
          link.rel = 'wr-pending';
          styleRequests.delete(link);
          reject(new Error('Game stylesheet failed to load: ' + link.getAttribute('href')));
        } else resolve();
      }
      link.onload = function () { finish(false); };
      link.onerror = function () { finish(true); };
      link.rel = 'stylesheet';
    });
    styleRequests.set(link, loaded);
    return loaded;
  }
  // A stalled request (no load, no error) is the common mobile failure: cellular
  // drops the connection and the browser never settles the tag. Without a
  // deadline the tab sits on "Loading …" forever. 45s clears a cold 1.26MB draft
  // group on slow 3G with room to spare, and converts a hang into the retry UI.
  var GROUP_TIMEOUT_MS = 45000;

  window.__wrModuleGroupsLoaded = {};
  window.__wrDraftLoaded = false; // legacy flag, kept in sync for the draft group

  window.wrModuleGroupLoaded = function wrModuleGroupLoaded(name) {
    return !!window.__wrModuleGroupsLoaded[name];
  };

  window.wrLoadModuleGroup = function wrLoadModuleGroup(name) {
    if (promises[name]) return promises[name];
    var p = new Promise(function (resolve, reject) {
      var tags = Array.prototype.slice.call(
        document.querySelectorAll('script[data-wr-defer="' + name + '"]')
      );
      var settled = false;
      var timer = null;

      function fail(err) {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(err);
      }

      function done() {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        window.__wrModuleGroupsLoaded[name] = true;
        if (name === 'draft') window.__wrDraftLoaded = true;
        try {
          window.dispatchEvent(new CustomEvent('wr:module-group-loaded', { detail: { group: name } }));
          if (name === 'draft') window.dispatchEvent(new Event('wr:draft-loaded'));
        } catch (e) {}
        resolve();
      }

      // Only type="text/wr-deferred" tags are inert. Anything else (raw dev mode's
      // text/babel, or a pipeline that didn't defer) already executed at boot.
      var srcs = tags.filter(function (tag) {
        return (tag.getAttribute('type') || '').toLowerCase() === 'text/wr-deferred';
      }).map(function (tag) { return tag.getAttribute('src'); }).filter(Boolean);

      var sheets = Array.prototype.slice.call(
        document.querySelectorAll('link[data-wr-styles~="' + name + '"]')
      ).filter(function (link) { return link.getAttribute('data-wr-styles') && (link.rel === 'wr-pending' || styleRequests.has(link)); });
      if (!srcs.length && !sheets.length) return done();

      // Count completions instead of hanging the resolve off the last tag's
      // onload: async=false already serialises execution, and a counter still
      // settles correctly when a retry skips tags that ran on the first pass.
      // If a sheet fails while scripts are in flight, let those scripts
      // settle first. An early retry must not evaluate an IIFE twice.
      var remaining = srcs.length + sheets.length;
      var sheetError = null;
      function completeOne() {
        if (--remaining === 0) {
          if (sheetError) fail(sheetError);
          else done();
        }
      }
      sheets.forEach(function (link) {
        activateSheet(link).then(completeOne, function (err) {
          sheetError = err;
          completeOne();
        });
      });
      timer = setTimeout(function () {
        fail(new Error('Module group "' + name + '" timed out after ' + GROUP_TIMEOUT_MS + 'ms'));
      }, GROUP_TIMEOUT_MS);

      srcs.forEach(function (src) {
        if (executed[src]) { completeOne(); return; }
        var s = document.createElement('script');
        s.src = src;
        s.async = false; // parallel fetch, in-order execution
        s.onload = function () {
          executed[src] = true;
          completeOne();
        };
        s.onerror = function () {
          fail(new Error('Module group "' + name + '" failed to load: ' + src));
        };
        document.head.appendChild(s);
      });
    });
    // Never let one dropped request poison the session. The memoised promise
    // used to survive a rejection, so after a single flaky fetch every later
    // attempt on that tab returned the same failure and only a full page reload
    // recovered — the draft group (28 scripts, ~1.26MB) is by far the most
    // exposed. Dropping the cache makes a retry actually retry.
    p.catch(function () { if (promises[name] === p) delete promises[name]; });
    promises[name] = p;
    return p;
  };

  // Back-compat alias for the original draft-only loader.
  window.wrLoadDraft = function wrLoadDraft() {
    return window.wrLoadModuleGroup('draft');
  };
})();
