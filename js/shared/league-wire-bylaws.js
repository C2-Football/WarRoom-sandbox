// The Wire and the commissioner read the same account-owned league_docs.
(function (root) {
    'use strict';
    const MAX_TEXT = 64000;
    const leagueId = league => String(league?.league_id || league?.id || '');
    const account = () => root.App?.AccountStorage?.owner?.();
    const revisionKey = league => 'wire_bylaws_revision:' + leagueId(league);
    const sessionRevisions = new Map();
    const scope = league => JSON.stringify([account(), leagueId(league), league?.season]);
    const revision = league => JSON.stringify([leagueId(league), league?.season, sessionRevisions.get(scope(league)), root.App?.AccountStorage?.get?.(revisionKey(league), '')]);
    const parser = () => root.App.Commish.Bylaws;
    const validText = text => typeof text === 'string' && !!text.trim() && text.length <= MAX_TEXT && !/[\u0000-\u0008\u000e-\u001f\ufffd]/.test(text);

    const load = (league, signal) => parser().loadDocuments(leagueId(league), signal);

    // Only a successful, scoped read can establish that no ruling exists.
    // The underlying commissioner reader also returns [] after an account
    // switch, when signed out, or on cancellation.
    async function loadState(league, signal) {
        const stamp = revision(league), owner = account();
        const failed = error => ({ status: 'error', docs: [], revision: stamp, error });
        if (!account() || !leagueId(league)) return failed('Sign in and choose a league to verify its rules.');
        try {
            const docs = await load(league, signal);
            if (signal?.aborted || account() !== owner || stamp !== revision(league)) return failed('League rules changed. Verification pending.');
            if (!Array.isArray(docs) || docs.some(d => !d?.name || !d?.text?.trim() || !Array.isArray(d.clauses) || !d.clauses.length))
                return failed('League documents are incomplete.');
            return { status: 'ready', docs, revision: stamp, owner };
        } catch (_) { return failed('League documents could not load.'); }
    }
    function forecastHold(league, state) {
        if (!state || state.status === 'loading') return 'Checking league rules…';
        if (state.status !== 'ready' || !account() || !leagueId(league) || !Array.isArray(state.docs)) return 'League rules could not be verified.';
        if (state.owner !== account() || state.revision !== revision(league)) return 'League rules changed. Verification pending.';
        if (state.docs.some(doc => doc.category === 'playoff_ruling') || playoffClause(clausesOf(state.docs)))
            return 'Forecast unavailable for the saved playoff rule.';
        return '';
    }

    function changed(league) {
        const stamp = root.crypto.randomUUID();
        sessionRevisions.set(scope(league), stamp);
        try { root.App.AccountStorage.set(revisionKey(league), stamp); } catch { /* The server write already succeeded. */ }
        root.dispatchEvent(new root.CustomEvent('wr:wire-bylaws-changed', { detail: leagueId(league) }));
    }
    async function save(league, title, body, category = 'bylaws', submission = {}) {
        const id = leagueId(league), owner = account(), text = body.trim();
        if (!id || !owner) throw Error('Sign in and choose a league to import its rules.');
        if (!validText(text)) throw Error('Use readable text up to 64,000 characters.');
        const name = title.trim().replace(/\s+/g, ' ').slice(0, 100) || 'League note';
        // The existing importer replaces a document by name. Give each import
        // its own key so a failed or concurrent import cannot erase a source.
        // A response can be lost after the server commits. A retry of the same
        // draft checks its original key before submitting another document.
        if (submission.key) {
            const saved = (await load(league)).find(doc => doc.key === submission.key);
            if (owner !== account()) throw Error('The active account changed. Reopen league rules to continue.');
            if (saved) { changed(league); return; }
        }
        const key = submission.key || (name + ' · Wire ' + root.crypto.randomUUID());
        submission.key = key;
        const kind = ['general', 'playoff_ruling'].includes(category) ? category : 'bylaws';
        if (!await root.OD?.uploadLeagueDoc?.(id, key, text, kind)) throw Error('The rules could not be saved. Your draft is ready to retry.');
        if (owner === account()) changed(league);
    }
    async function remove(league, key) {
        const id = leagueId(league), owner = account();
        if (!id || !owner || !parser().isWireImport(key) || !await root.OD?.deleteLeagueDoc?.(id, key)) throw Error('The source could not be removed.');
        if (owner === account()) changed(league);
    }

    const playoffTerms = 'playoff postseason seed seeding wildcard wild-card tiebreak tiebreaker tie-break cutline berth bracket reseed bye';
    const topicTerms = [
        [/trade/i, 'trade trading veto deadline'],
        [/waiver|faab/i, 'waiver waivers FAAB bidding free agency'],
        [/playoff|cutline|wildcard/i, playoffTerms],
        [/scor|recap|matchup/i, 'scoring matchup median bonus lineup'],
        [/record|award/i, 'record award prize'],
        [/rival/i, 'rival rivalry'],
        [/draft/i, 'draft pick lottery'],
    ];
    function clausesOf(docs) {
        return docs.flatMap(doc => doc.clauses.map(clause => ({ ...clause, source: doc.name, reference: !doc.imported || doc.category === 'bylaws' })));
    }
    function quote(clauses, query) {
        if (!clauses.length || !query) return null;
        const hit = parser().searchClauses(clauses, query)[0];
        if (!hit) return null;
        const { clause, snippet } = hit;
        return { label: clause.source + (clause.id === 'doc' ? '' : ' · ' + clause.heading), text: snippet };
    }
    function annotate(story, clauses) {
        if (!clauses.length || story.documentary || story.bylawReport) return story;
        const terms = topicTerms.filter(([pattern]) => pattern.test(story.category || story.kind)).map(([, words]) => words);
        const subjects = (story.participants || []).flatMap(p => [p.ownerName, p.teamName])
            .filter(Boolean).join(' ').split(/[^a-zA-Z0-9]+/)
            .filter(word => word.length > 2 && !/^(the|and|team|manager|owner|unknown)$/i.test(word));
        const bylaw = quote(clauses, [...terms, ...subjects].join(' '));
        return bylaw ? { ...story, related: [...(story.related || []), { label: 'League rules · ' + bylaw.label, text: bylaw.text }] } : story;
    }
    function playoffClause(clauses) {
        const matches = clauses.filter(c => {
            if (!c.reference) return false;
            const text = c.heading + ' ' + c.body;
            const playoff = /\b(?:playoffs?|postseason)\b/i.test(text);
            const seeding = /\b(?:seeds?|seeding|seeded|wild[\s-]?cards?|tie[\s-]?break(?:er)?s?|cutline)\b/i.test(text);
            if (/\b(?:berths?|re[\s-]?seed(?:s|ed|ing)?|championship bracket|first[\s-]round byes?)\b/i.test(text)) return true;
            if (/\b(?:divisions?|conference|regular[\s-]season)\b/i.test(text) && /\b(?:qualif\w*|byes?|advance\w*)\b/i.test(text)) return true;
            if (seeding && (playoff || !/\b(?:draft|lottery|waivers?)\b/i.test(text))) return true;
            return playoff && /\b(?:qualif\w*|field|spots?|bracket|byes?|teams?|make|reach|advance|top)\b/i.test(text);
        });
        return quote(matches, playoffTerms + ' qualify qualification advance');
    }
    root.WrWireBylaws = { load, loadState, forecastHold, save, remove, revision, clausesOf, annotate, playoffClause, validText, MAX_TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
