// The standalone research tools use the shared player profile. Its data, charts
// and contextual actions stay with the shared client. The host owns modal focus.
(() => {
    const openProfile = window.openFWPlayerModal;
    const closeProfile = window.closeFWPlayerModal;
    if (typeof openProfile !== 'function' || typeof closeProfile !== 'function') return;
    let opener, activePanel;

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
        const result = openProfile.apply(this, args);
        const overlay = document.getElementById('fw-player-modal');
        if (!overlay?.getClientRects().length) return result;
        const panel = overlay.firstElementChild;
        if (!activePanel) opener = trigger;
        activePanel = panel;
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
