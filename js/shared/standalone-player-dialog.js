// The standalone research tools use the shared player profile. Its data, charts
// and contextual actions stay with the shared client. The host owns modal focus.
(() => {
    const openProfile = window.openFWPlayerModal;
    const closeProfile = window.closeFWPlayerModal;
    if (typeof openProfile !== 'function' || typeof closeProfile !== 'function') return;
    let opener, activePanel, stopCareer;

    function followCareer(args, panel) {
        const career = panel.querySelector('#fwpm-career');
        const input = args[0];
        const pid = String(typeof input === 'object' ? input.player_id || input.id || '' : input);
        const player = typeof input === 'object' ? input : (window.S?.players || args[1])?.[pid];
        if (!career || !player || !window.fwFetchCareerStats || !window.WR?.enhanceCareerStats) return;
        const pos = ({ DE:'DL', DT:'DL', NT:'DL', IDL:'DL', EDGE:'DL', CB:'DB', S:'DB', SS:'DB', FS:'DB', OLB:'LB', ILB:'LB', MLB:'LB' })[player.position] || player.position;
        const scoring = args[3] || window.S?.leagues?.find(league => league.league_id === window.S?.currentLeagueId)?.scoring_settings;
        let revision = 0, cleanup;
        async function apply() {
            const current = ++revision;
            if (!career.querySelector('.fwpm-career-row')) return;
            try {
                const seasons = await window.fwFetchCareerStats(pid, Number(window.S?.season) || new Date().getFullYear(), player.years_exp || 0);
                if (revision !== current) return;
                cleanup?.();
                cleanup = window.WR.enhanceCareerStats(career, { pid, pos, player, seasons, scoring });
            } catch (_) { /* The shared profile retains its own unavailable state. */ }
        }
        const observer = new MutationObserver(mutations => {
            if (mutations.some(mutation => [...mutation.addedNodes].some(node => node.matches?.('.fwpm-career-row')))) apply();
        });
        observer.observe(career, { childList: true });
        apply();
        return () => { revision++; observer.disconnect(); cleanup?.(); };
    }

    function keepFocus(event) {
        if (!activePanel || event.key !== 'Tab') return;
        const controls = [...activePanel.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),[tabindex="0"]')]
            .filter(control => control.getClientRects().length);
        if (!controls.length) { event.preventDefault(); activePanel.focus(); return; }
        const first = controls[0], last = controls[controls.length - 1];
        if (!activePanel.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
        }
    }
    window.openFWPlayerModal = function (...args) {
        const trigger = document.activeElement;
        stopCareer?.();
        stopCareer = null;
        const result = openProfile.apply(this, args);
        const overlay = document.getElementById('fw-player-modal');
        if (!overlay?.getClientRects().length) return result;
        const panel = overlay.firstElementChild;
        if (!activePanel) opener = trigger;
        activePanel = panel;
        stopCareer = followCareer(args, panel);
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-labelledby', 'fwpm-name');
        panel.tabIndex = -1;
        const close = panel.querySelector('#fwpm-banner button');
        close?.setAttribute('aria-label', 'Close player profile');
        (close || panel).focus({preventScroll:true});
        document.addEventListener('keydown', keepFocus);
        return result;
    };
    window.closeFWPlayerModal = function (...args) {
        stopCareer?.();
        stopCareer = null;
        const result = closeProfile.apply(this, args);
        if (activePanel) {
            document.removeEventListener('keydown', keepFocus);
            activePanel = null;
            if (opener?.isConnected) opener.focus({preventScroll:true});
            opener = null;
        }
        return result;
    };
})();
