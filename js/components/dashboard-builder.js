/* Build with Alex edits a private draft. Only Save commits to Home. */
(function () {
    'use strict';
    window.WR = window.WR || {};
    const copy = value => JSON.parse(JSON.stringify(value));
    const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
    const queryFor = view => Object.fromEntries(['source', 'columns', 'filters', 'sort', 'limit', 'groupBy', 'aggregate'].filter(key => view[key] !== undefined).map(key => [key, view[key]]));
    let nextDialogId = 0;

    function lockBackgroundScroll(dialog, overlay, opener) {
        const pagePosition = { x: window.scrollX, y: window.scrollY };
        const snapshots = new Map();
        const scrollPositions = new Map();
        const remember = element => {
            if (!element || snapshots.has(element)) return;
            snapshots.set(element, {
                attribute: element.getAttribute('style'),
                original: new Map(Array.from(element.style).map(property => [property, [element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]])),
                changed: new Map(),
            });
            scrollPositions.set(element, { x: element.scrollLeft, y: element.scrollTop });
        };
        const setStyle = (element, property, value) => {
            remember(element);
            const saved = snapshots.get(element);
            if (!saved.changed.has(property)) saved.changed.set(property, [element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
            element.style.setProperty(property, value, 'important');
        };
        const root = document.documentElement;
        const body = document.body;
        remember(root); remember(body);
        // The page normally scrolls on documentElement. Locking body overflow
        // alone does not freeze it, especially with the app's page-wheel fallback.
        const scrollbarGap = Math.max(0, window.innerWidth - root.clientWidth);
        const bodyPadding = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
        const candidates = new Set([document.scrollingElement, document.getElementById('root'), ...document.querySelectorAll('.wr-main-content,.wr-content-frame')]);
        for (let element = opener; element && element !== body; element = element.parentElement) candidates.add(element);
        for (const element of candidates) {
            if (!element || element === root || element === body || element.contains(dialog) || overlay.contains(element)) continue;
            const style = window.getComputedStyle(element);
            if (!/(auto|scroll|overlay)/.test(style.overflowX + style.overflowY)) continue;
            setStyle(element, 'overflow-x', 'hidden'); setStyle(element, 'overflow-y', 'hidden');
            setStyle(element, 'overscroll-behavior', 'none'); setStyle(element, 'scroll-behavior', 'auto');
        }
        for (const element of [root, body]) {
            setStyle(element, 'overflow-x', 'hidden'); setStyle(element, 'overflow-y', 'hidden');
            setStyle(element, 'overscroll-behavior', 'none'); setStyle(element, 'scroll-behavior', 'auto');
        }
        // Fixed positioning also contains touch scrolling in Safari, while the
        // negative offset keeps the background at exactly its opening position.
        setStyle(body, 'position', 'fixed'); setStyle(body, 'top', -pagePosition.y + 'px');
        setStyle(body, 'left', -pagePosition.x + 'px'); setStyle(body, 'width', '100%');
        setStyle(body, 'box-sizing', 'border-box');
        if (scrollbarGap) setStyle(body, 'padding-right', bodyPadding + scrollbarGap + 'px');

        const canScrollInside = (target, dx, dy) => {
            const horizontal = Math.abs(dx) > Math.abs(dy);
            const delta = horizontal ? dx : dy;
            if (!delta) return true;
            let element = target?.nodeType === 1 ? target : target?.parentElement;
            while (element && overlay.contains(element)) {
                const style = window.getComputedStyle(element);
                const overflow = horizontal ? style.overflowX : style.overflowY;
                if (/(auto|scroll|overlay)/.test(overflow)) {
                    const position = horizontal ? element.scrollLeft : element.scrollTop;
                    const extent = horizontal ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
                    if (extent > 1 && (delta < 0 ? position > 1 : position < extent - 1)) return true;
                }
                if (element === overlay) break;
                element = element.parentElement;
            }
            return false;
        };
        const onWheel = event => {
            if (event.ctrlKey || event.metaKey) return;
            const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
            const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
            if (!canScrollInside(event.target, dx, dy) && event.cancelable) event.preventDefault();
        };
        let touch = null;
        const onTouchStart = event => { touch = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; };
        const onTouchMove = event => {
            if (!touch || event.touches.length !== 1) { touch = null; return; }
            const point = event.touches[0];
            const dx = touch.x - point.clientX, dy = touch.y - point.clientY;
            touch = { x: point.clientX, y: point.clientY };
            if (!canScrollInside(event.target, dx, dy) && event.cancelable) event.preventDefault();
        };
        const onTouchEnd = () => { touch = null; };
        overlay.addEventListener('wheel', onWheel, { passive: false, capture: true });
        overlay.addEventListener('touchstart', onTouchStart, { passive: true });
        overlay.addEventListener('touchmove', onTouchMove, { passive: false });
        overlay.addEventListener('touchend', onTouchEnd, { passive: true });
        overlay.addEventListener('touchcancel', onTouchEnd, { passive: true });
        return () => {
            overlay.removeEventListener('wheel', onWheel, { capture: true });
            overlay.removeEventListener('touchstart', onTouchStart); overlay.removeEventListener('touchmove', onTouchMove);
            overlay.removeEventListener('touchend', onTouchEnd); overlay.removeEventListener('touchcancel', onTouchEnd);
            const restore = (element, property, value) => value[0] ? element.style.setProperty(property, value[0], value[1]) : element.style.removeProperty(property);
            for (const [element, saved] of snapshots) {
                for (const [property, value] of saved.changed) if (property !== 'scroll-behavior') restore(element, property, value);
            }
            // Keep smooth scrolling disabled until all previous scroll offsets
            // are back. Restore only our properties so theme updates survive.
            for (const [element, position] of scrollPositions) {
                if (element.isConnected && element !== root && element !== body) { element.scrollLeft = position.x; element.scrollTop = position.y; }
            }
            window.scrollTo(pagePosition.x, pagePosition.y);
            for (const [element, saved] of snapshots) {
                if (saved.changed.has('scroll-behavior')) restore(element, 'scroll-behavior', saved.changed.get('scroll-behavior'));
                const unchanged = element.style.length === saved.original.size && Array.from(element.style).every(property => {
                    const original = saved.original.get(property);
                    return original && element.style.getPropertyValue(property) === original[0] && element.style.getPropertyPriority(property) === original[1];
                });
                if (unchanged) {
                    if (saved.attribute === null) element.removeAttribute('style');
                    else element.setAttribute('style', saved.attribute);
                }
            }
        };
    }

    function DashboardBuilderPanel({ layout, catalog, league, dataContext, scope, focusId, lensName, creating = false, otherReminderViews = [], normalizeLayout, onSave, onClose, renderPreview }) {
        const [draft, setDraft] = React.useState(() => copy(layout || []));
        const [saved, setSaved] = React.useState(() => copy(layout || []));
        const [history, setHistory] = React.useState([]);
        const [messages, setMessages] = React.useState([]);
        const [input, setInput] = React.useState('');
        const [busy, setBusy] = React.useState(false);
        const [progress, setProgress] = React.useState('');
        const [saving, setSaving] = React.useState(false);
        const [error, setError] = React.useState('');
        const [status, setStatus] = React.useState('');
        const [tab, setTab] = React.useState('edit');
        const [discardOpen, setDiscardOpen] = React.useState(false);
        const [lastAttempt, setLastAttempt] = React.useState(null);
        const [selectedViewId, setSelectedViewId] = React.useState(focusId || '');
        const [titleText, setTitleText] = React.useState('');
        const dialogRef = React.useRef(null);
        const overlayRef = React.useRef(null);
        const inputRef = React.useRef(null);
        const logRef = React.useRef(null);
        const previewRef = React.useRef(null);
        const requestRef = React.useRef(0);
        const abortRef = React.useRef(null);
        const timeoutRef = React.useRef(null);
        const mountedRef = React.useRef(true);
        const closeRef = React.useRef(null);
        const idRef = React.useRef(null);
        if (!idRef.current) idRef.current = 'alex-builder-' + (++nextDialogId);
        const id = idRef.current;
        const compositions = draft.filter(item => item.key === 'generative-lens' && item.composition);
        const activeComposition = compositions.find(item => item.id === selectedViewId) || compositions[0];
        const customViews = draft.filter(item => item.key === 'custom-view' && item.view);
        const selectedView = customViews.find(item => item.id === selectedViewId) || customViews[0];
        const fields = selectedView ? (window.WR.DashboardViewData?.fieldsFor?.(queryFor(selectedView.view)) || []) : [];
        const numericFields = fields.filter(field => field.type === 'number');
        const canUseMetric = numericFields.length > 0 && (selectedView?.view.aggregate ? !selectedView.view.groupBy : selectedView?.view.limit === 1);
        const titleDirty = Boolean(selectedView && titleText !== selectedView.title);
        const dirty = !same(draft, saved) || titleDirty;
        const focused = (layout || []).find(item => item.id === focusId);
        const focusedLabel = focused && (focused.title || catalog.find(item => item.key === focused.key)?.label);
        const leagueName = league?.name || 'Your league';

        React.useEffect(() => { setTitleText(selectedView?.title || ''); }, [selectedView?.id, selectedView?.title]);

        function cancelRequest() {
            requestRef.current += 1;
            abortRef.current?.abort();
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
            setBusy(false);
            setLastAttempt(null);
            setMessages(current => [...current, { role: 'assistant', content: 'Cancelled that request. No changes were made to your preview.' }]);
            setStatus('Request cancelled. Your preview is unchanged.');
        }

        function close() {
            if (saving) return;
            if (dirty || busy || input.trim()) { setDiscardOpen(true); return; }
            onClose();
        }
        closeRef.current = close;

        React.useLayoutEffect(() => {
            mountedRef.current = true;
            const dialog = dialogRef.current;
            const opener = document.activeElement;
            const unlockBackground = lockBackgroundScroll(dialog, overlayRef.current, opener);
            const controls = () => Array.from(dialog.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'))
                .filter(element => !element.disabled && element.tabIndex >= 0 && element.getAttribute('aria-disabled') !== 'true' && !element.closest('[inert]') && element.getClientRects().length);
            // Focusing the title/close control avoids opening the phone keyboard on entry.
            (controls()[0] || dialog).focus({ preventScroll: true });
            const onKey = event => {
                const childDialog = event.target.closest?.('[role="dialog"], dialog[open]');
                if (childDialog && childDialog !== dialog) return;
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); }
                if (event.key !== 'Tab') return;
                const items = controls();
                if (!items.length) { event.preventDefault(); dialog.focus(); return; }
                const first = items[0], last = items[items.length - 1];
                if (!dialog.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
                else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            };
            const onFocus = event => {
                if (dialog.contains(event.target) || event.target.closest?.('[role="dialog"], dialog[open]')) return;
                (controls()[0] || dialog).focus();
            };
            const updateViewport = () => {
                const viewport = window.visualViewport;
                if (!viewport || !overlayRef.current) return;
                overlayRef.current.style.setProperty('--alex-viewport-height', viewport.height + 'px');
                overlayRef.current.style.setProperty('--alex-viewport-top', viewport.offsetTop + 'px');
                overlayRef.current.classList.toggle('alex-builder-compact', viewport.height <= 520);
                overlayRef.current.classList.toggle('alex-builder-tight', viewport.height <= 360);
            };
            updateViewport();
            window.visualViewport?.addEventListener('resize', updateViewport);
            window.visualViewport?.addEventListener('scroll', updateViewport);
            document.addEventListener('keydown', onKey, true);
            document.addEventListener('focusin', onFocus);
            return () => {
                mountedRef.current = false;
                requestRef.current += 1;
                abortRef.current?.abort();
                clearTimeout(timeoutRef.current);
                window.visualViewport?.removeEventListener('resize', updateViewport);
                window.visualViewport?.removeEventListener('scroll', updateViewport);
                document.removeEventListener('keydown', onKey, true);
                document.removeEventListener('focusin', onFocus);
                unlockBackground();
                const restoreFocus = () => {
                    // Saving can replace the original section/launcher node.
                    // Wait until the portal has left the DOM before restoring.
                    if (document.querySelector('.alex-builder-overlay')) return;
                    const target = opener?.isConnected && opener !== document.body && !dialog.contains(opener)
                        ? opener
                        : Array.from(document.querySelectorAll('.dhq-builder-launch')).find(element => element.getClientRects().length);
                    target?.focus({ preventScroll: true });
                };
                restoreFocus();
                requestAnimationFrame(restoreFocus);
            };
        }, [scope]);

        React.useEffect(() => {
            if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
        }, [messages, busy, error]);

        React.useEffect(() => {
            // Keep preview data in the accessibility tree while removing actions
            // from the tab order. Async widget content follows the same rule.
            const preview = previewRef.current;
            if (!preview) return undefined;
            const disableActions = () => {
                preview.querySelectorAll('button, a[href], input, select, textarea, [tabindex]').forEach(element => {
                    if (element.hasAttribute('data-alex-scroll') || element.closest('[data-lens-source], [data-lens-interactive]')) return;
                    element.setAttribute('tabindex', '-1');
                    element.setAttribute('aria-disabled', 'true');
                });
            };
            disableActions();
            const observer = new MutationObserver(disableActions);
            observer.observe(preview, { childList: true, subtree: true });
            return () => observer.disconnect();
        }, []);

        async function runRequest(attempt, retry = false) {
            if (busy || saving) return;
            const sequence = ++requestRef.current;
            const requestScope = scope;
            abortRef.current?.abort();
            const controller = new window.AbortController();
            abortRef.current = controller;
            setProgress('Planning your lens…');
            setError(''); setStatus(''); setBusy(true); setLastAttempt(attempt);
            setDiscardOpen(false);
            if (!retry) setMessages([...attempt.messages, { role: 'user', content: attempt.prompt }]);
            setInput('');
            try {
                const result = await Promise.race([
                    window.WR.DashboardBuilder.request({
                        prompt: attempt.prompt, messages: attempt.messages,
                        layout: attempt.layout, catalog, league, lensName, focusId: attempt.focusId,
                        dataContext, signal: controller.signal,
                        onProgress: value => { if (mountedRef.current && sequence === requestRef.current) setProgress(typeof value === 'string' ? value : value?.message || 'Building your lens…'); },
                    }),
                    new Promise((_, reject) => {
                        timeoutRef.current = setTimeout(() => { reject(new Error('Alex is taking longer than expected. Try your request again.')); controller.abort(); }, 180000);
                    }),
                ]);
                if (!mountedRef.current || sequence !== requestRef.current || requestScope !== scope) return;
                const nextLayout = normalizeLayout ? normalizeLayout(result.layout) : result.layout;
                if (!same(attempt.layout, nextLayout)) {
                    setHistory(previous => [...previous.slice(-19), copy(attempt.layout)]);
                    setDraft(copy(nextLayout));
                }
                setMessages([...attempt.messages, { role: 'user', content: attempt.prompt }, { role: 'assistant', content: result.reply }]);
                setStatus(same(attempt.layout, nextLayout) ? 'Alex replied. Your preview is unchanged.' : 'Preview updated. Save when you’re ready.');
                setLastAttempt(null);
            } catch (failure) {
                if (!mountedRef.current || sequence !== requestRef.current) return;
                const requestError = failure?.message || 'Alex could not update your preview. Please try again.';
                setError(failure?.status === 429 || /\b429\b|rate.?limit/i.test(requestError)
                    ? 'Alex has reached a request limit. Your preview is safe. Try again later.'
                    : requestError);
                setMessages([...attempt.messages, { role: 'user', content: attempt.prompt }, { role: 'assistant', content: 'That request was not applied. Your dashboard preview is unchanged.' }]);
                setInput(attempt.prompt);
            } finally {
                if (sequence === requestRef.current) {
                    clearTimeout(timeoutRef.current); timeoutRef.current = null;
                    if (mountedRef.current) { setBusy(false); setProgress(''); }
                }
            }
        }

        function submit(event) {
            event?.preventDefault();
            const prompt = input.trim();
            if (!prompt || busy || saving) return;
            runRequest({ prompt, layout: copy(draft), messages: messages.slice(-12), focusId: selectedViewId || focusId || activeComposition?.id });
        }

        function replaceView(nextSlot, message) {
            if (!selectedView || busy || saving) return false;
            try {
                const next = window.WR.DashboardBuilder.validateLayout(draft.map(item => item.id === selectedView.id ? nextSlot : item), catalog);
                if (same(next, draft)) return true;
                setHistory(previous => [...previous.slice(-19), copy(draft)]);
                setDraft(next);
                setError(''); setLastAttempt(null); setStatus(message || 'Visual updated. Save when you’re ready.');
                return true;
            } catch (failure) {
                setError(failure?.message || 'That change could not be applied.');
                setStatus('That change could not be applied. Your preview is unchanged.');
                return false;
            }
        }

        function updateComposition(patch) {
            if (!activeComposition || busy || saving) return;
            try {
                const next = window.WR.DashboardBuilder.validateLayout(draft.map(item => item.id === activeComposition.id
                    ? { ...item, composition: { ...item.composition, ...patch } } : item), catalog);
                if (same(next, draft)) return;
                setHistory(previous => [...previous.slice(-19), copy(draft)]);
                setDraft(next); setError(''); setStatus('Appearance updated. Save when you’re ready.');
            } catch (failure) { setError(failure.message); }
        }

        function updateView(patch) {
            if (selectedView) replaceView({ ...selectedView, view: { ...selectedView.view, ...patch } });
        }

        function commitTitle() {
            if (!selectedView || !titleDirty) return true;
            const title = titleText.trim();
            if (!title) { setTitleText(selectedView.title); return false; }
            return replaceView({ ...selectedView, title }, 'View renamed. Save when you’re ready.');
        }

        function changeDisplay(display) {
            const view = selectedView?.view;
            if (!view) return;
            const patch = { display };
            if (display === 'bar') {
                patch.x = fields.some(field => field.id === view.x) ? view.x : (fields.find(field => field.type !== 'number') || fields[0])?.id;
                patch.y = numericFields.some(field => field.id === view.y) ? view.y : numericFields[0]?.id;
            }
            if (display === 'metric') patch.y = numericFields.some(field => field.id === view.y) ? view.y : numericFields[0]?.id;
            updateView(patch);
        }

        function undo() {
            if (titleDirty && !busy && !saving) { setTitleText(selectedView.title); setStatus('Title change undone.'); return; }
            if (!history.length || busy || saving) return;
            const previous = history[history.length - 1];
            setDraft(copy(previous));
            setHistory(history.slice(0, -1));
            setMessages(current => [...current, { role: 'assistant', content: 'Undid the last preview change.' }]);
            setError(''); setStatus('Last preview change undone.'); setLastAttempt(null);
        }

        async function save() {
            if (!dirty || busy || saving) return;
            setSaving(true); setError(''); setStatus('');
            try {
                let next = draft;
                if (titleDirty) {
                    if (!titleText.trim()) throw new Error('Give this view a title before saving.');
                    next = window.WR.DashboardBuilder.validateLayout(draft.map(item => item.id === selectedView.id ? { ...item, title: titleText.trim() } : item), catalog);
                }
                const persisted = await onSave(copy(next));
                if (Array.isArray(persisted)) next = window.WR.DashboardBuilder.validateLayout(persisted, catalog);
                if (!mountedRef.current) return;
                setDraft(copy(next)); setSaved(copy(next)); setHistory([]); setDiscardOpen(false);
                setStatus('Saved on this device.');
            } catch (failure) {
                if (mountedRef.current) {
                    setError(failure?.message || 'Your dashboard could not be saved. Your preview is still here.');
                    setTab('edit');
                }
            } finally { if (mountedRef.current) setSaving(false); }
        }

        const suggestions = focusedLabel
            ? ['Move this section to the top', 'Show more detail in this section', 'Remove this section']
            : ['Find the best players on struggling teams I could target in a trade', 'Explore how player production has changed week by week', 'Build a visual report of my league’s strengths and weaknesses'];
        const chooseSuggestion = prompt => { setInput(prompt); setTab('edit'); inputRef.current?.focus(); };
        const changeTab = next => { if (next === 'preview') inputRef.current?.blur(); setTab(next); setDiscardOpen(false); };
        const tabKeyDown = event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 'edit' : event.key === 'End' ? 'preview' : tab === 'edit' ? 'preview' : 'edit';
            changeTab(next);
            document.getElementById(id + '-' + next + '-tab')?.focus();
        };
        const panel = (
            <div className="alex-builder-overlay" ref={overlayRef}>
                <section className="alex-builder" role="dialog" aria-modal="true" aria-labelledby={id + '-title'} aria-describedby={id + '-description'} ref={dialogRef} tabIndex={-1}>
                    <header className="alex-builder-header">
                        <div>
                            <span className="alex-builder-eyebrow">{lensName ? lensName + ' · ' : 'YOUR HOME · '}{leagueName}</span>
                            <h2 id={id + '-title'}>Build with Alex</h2>
                            <p id={id + '-description'}>{lensName ? 'Describe what this lens should show. Preview it here, then save.' : 'Describe what matters. Preview it here, then save to Home.'}</p>
                        </div>
                        <button type="button" className="alex-builder-button alex-builder-close" aria-label="Close builder" onClick={close} disabled={saving}>Close</button>
                    </header>
                    {discardOpen && (
                        <div className="alex-builder-discard" role="alert">
                            <p>Leave without saving your changes?</p>
                            <div className="alex-builder-inline-actions">
                                <button type="button" className="alex-builder-button" onClick={() => setDiscardOpen(false)}>Keep editing</button>
                                <button type="button" className="alex-builder-button" onClick={() => { requestRef.current += 1; abortRef.current?.abort(); onClose(); }}>Discard changes</button>
                            </div>
                        </div>
                    )}
                    <div className="alex-builder-tabs" role="tablist" aria-label="Dashboard builder">
                        <button type="button" role="tab" id={id + '-edit-tab'} aria-controls={id + '-edit'} aria-selected={tab === 'edit'} tabIndex={tab === 'edit' ? 0 : -1} className="alex-builder-button" onKeyDown={tabKeyDown} onClick={() => changeTab('edit')}>Edit</button>
                        <button type="button" role="tab" id={id + '-preview-tab'} aria-controls={id + '-preview'} aria-selected={tab === 'preview'} tabIndex={tab === 'preview' ? 0 : -1} className="alex-builder-button" onKeyDown={tabKeyDown} onClick={() => changeTab('preview')}>Preview</button>
                    </div>
                    <div className={'alex-builder-body alex-builder-show-' + tab}>
                        <div className="alex-builder-editor" id={id + '-edit'} role="tabpanel" aria-labelledby={id + '-edit-tab'}>
                            <div className="alex-builder-conversation" ref={logRef}>
                                {focusedLabel && <p className="alex-builder-focus">Editing: <strong>{focusedLabel}</strong></p>}
                                {!messages.length && <div className="alex-builder-welcome">
                                    <h3>{lensName ? 'What should this lens help you see?' : 'What should Home help you do?'}</h3>
                                    <p>Tell Alex what you want to understand. Alex gathers relevant league data and research, then creates visuals around your question. Ask follow-up questions to reshape the result.</p>
                                    <div className="alex-builder-suggestions">
                                        {suggestions.map(prompt => <button type="button" key={prompt} className="alex-builder-button" onClick={() => chooseSuggestion(prompt)}>{prompt}</button>)}
                                    </div>
                                </div>}
                                <div className="alex-builder-log" role="log" aria-label="Conversation with Alex" aria-live="polite" aria-relevant="additions text">
                                    {messages.map((message, index) => <div key={index} className={'alex-builder-message alex-builder-message-' + message.role}>
                                        <strong>{message.role === 'user' ? 'You' : 'Alex'}</strong>
                                        <p>{message.content}</p>
                                    </div>)}
                                </div>
                                {busy && <div className="alex-builder-working" aria-hidden="true">{progress || 'Building your lens…'}</div>}
                            </div>
                            <form className="alex-builder-composer" onSubmit={submit}>
                                {error && <div className="alex-builder-error" role="alert"><p>{error}</p>{lastAttempt && !busy && <button type="button" className="alex-builder-button" onClick={() => runRequest(lastAttempt, true)}>Retry request</button>}</div>}
                                <label htmlFor={id + '-prompt'}>{lensName ? 'Describe your lens' : 'Describe your dashboard'}</label>
                                <textarea ref={inputRef} id={id + '-prompt'} value={input} onChange={event => setInput(event.target.value)} maxLength={2000} rows={2} placeholder={focusedLabel ? 'Show this as a chart, or change what it compares…' : 'Find strong players on struggling teams I could trade for…'} disabled={busy || saving} onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event); }} />
                                {busy
                                    ? <button type="button" className="alex-builder-button" onClick={cancelRequest}>Cancel request</button>
                                    : <button type="submit" className="alex-builder-button alex-builder-primary" disabled={!input.trim() || saving}>Update preview</button>}
                            </form>
                        </div>
                        <div className="alex-builder-preview" id={id + '-preview'} role="tabpanel" aria-labelledby={id + '-preview-tab'}>
                            <div className="alex-builder-preview-heading"><h3>{lensName ? lensName + ' preview' : 'Home preview'}</h3><span>{draft.length} {draft.length === 1 ? 'section' : 'sections'} · {dirty ? 'Unsaved changes' : 'Saved layout'}</span></div>
                            {activeComposition && <details className="alex-builder-visual-options">
                                <summary><span>Appearance<small>Refine the design, or ask Alex for a different visual</small></span></summary>
                                <div className="alex-builder-visual-fields">
                                    {compositions.length > 1 && <div className="alex-builder-field alex-builder-field-wide"><label htmlFor={id + '-composition'}>Composition</label><select id={id + '-composition'} value={activeComposition.id} onChange={event => setSelectedViewId(event.target.value)} disabled={busy || saving}>{compositions.map(item => <option key={item.id} value={item.id}>{item.title || item.composition.title}</option>)}</select></div>}
                                    <div className="alex-builder-field"><label htmlFor={id + '-style'}>Style</label><select id={id + '-style'} value={activeComposition.composition.theme?.style || 'analytic'} onChange={event => updateComposition({ theme: { ...activeComposition.composition.theme, style: event.target.value } })} disabled={busy || saving}><option value="analytic">Analytic</option><option value="editorial">Editorial</option><option value="bold">Bold</option></select></div>
                                    <div className="alex-builder-field"><label htmlFor={id + '-accent'}>Accent color</label><input id={id + '-accent'} type="color" value={activeComposition.composition.theme?.accent || '#80c7ff'} onChange={event => updateComposition({ theme: { ...activeComposition.composition.theme, accent: event.target.value } })} disabled={busy || saving} /></div>
                                    <div className="alex-builder-field alex-builder-field-wide"><label htmlFor={id + '-arrangement'}>Arrangement</label><select id={id + '-arrangement'} value="" onChange={event => { if (event.target.value) updateComposition({ blocks: activeComposition.composition.blocks.map(block => ({ ...block, span: Number(event.target.value), tabletSpan: Number(event.target.value) === 12 ? 12 : 6 })) }); }} disabled={busy || saving}><option value="">Designed by Alex</option><option value="12">Full-width sections</option><option value="6">Side-by-side sections</option></select></div>
                                    <p className="alex-builder-visual-hint alex-builder-field-wide">Phone layouts stack automatically. Ask Alex to change the comparisons, labels, chart shapes, or supporting research.</p>
                                </div>
                            </details>}
                            {selectedView && <details className="alex-builder-visual-options">
                                <summary><span>Visual options</span></summary>
                                <div className="alex-builder-visual-fields">
                                    <div className="alex-builder-field alex-builder-field-wide"><label htmlFor={id + '-view'}>View</label>
                                        <select id={id + '-view'} value={selectedView.id} onChange={event => setSelectedViewId(event.target.value)} disabled={busy || saving}>
                                            {customViews.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
                                        </select>
                                    </div>
                                    <div className="alex-builder-field alex-builder-field-wide"><label htmlFor={id + '-view-title'}>Title</label>
                                        <input id={id + '-view-title'} type="text" value={titleText} maxLength={100} onChange={event => setTitleText(event.target.value)} onBlur={commitTitle} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} disabled={busy || saving} />
                                    </div>
                                    <div className="alex-builder-field"><label htmlFor={id + '-display'}>Show as</label>
                                        <select id={id + '-display'} value={selectedView.view.display} onChange={event => changeDisplay(event.target.value)} disabled={busy || saving}>
                                            <option value="table">Table</option>
                                            <option value="bar" disabled={!numericFields.length}>Bar chart{!numericFields.length ? ' (needs a number)' : ''}</option>
                                            <option value="cards">Cards</option>
                                            <option value="metric" disabled={!canUseMetric}>Single value{!canUseMetric ? ' (ask Alex for a total)' : ''}</option>
                                        </select>
                                    </div>
                                    <div className="alex-builder-field"><label htmlFor={id + '-density'}>Spacing</label>
                                        <select id={id + '-density'} value={selectedView.view.appearance?.density || 'comfortable'} onChange={event => updateView({ appearance: { ...selectedView.view.appearance, density: event.target.value } })} disabled={busy || saving}>
                                            <option value="comfortable">Comfortable</option><option value="compact">Compact</option>
                                        </select>
                                    </div>
                                    {selectedView.view.display === 'bar' && <div className="alex-builder-field"><label htmlFor={id + '-category'}>Compare by</label>
                                        <select id={id + '-category'} value={selectedView.view.x || ''} onChange={event => updateView({ x: event.target.value })} disabled={busy || saving}>
                                            {fields.map(field => <option value={field.id} key={field.id}>{field.label}</option>)}
                                        </select>
                                    </div>}
                                    {['bar', 'metric'].includes(selectedView.view.display) && <div className="alex-builder-field"><label htmlFor={id + '-value'}>Value</label>
                                        <select id={id + '-value'} value={selectedView.view.y || numericFields[0]?.id || ''} onChange={event => updateView({ y: event.target.value })} disabled={busy || saving}>
                                            {numericFields.map(field => <option value={field.id} key={field.id}>{field.label}</option>)}
                                        </select>
                                    </div>}
                                    <fieldset className="alex-builder-colors alex-builder-field-wide" disabled={busy || saving}>
                                        <legend>Accent color</legend>
                                        <div>{['gold', 'teal', 'blue', 'rose'].map(accent => <button type="button" key={accent} className={'alex-builder-button alex-builder-color alex-builder-color-' + accent} aria-label={accent[0].toUpperCase() + accent.slice(1) + ' accent'} aria-pressed={(selectedView.view.appearance?.accent || 'gold') === accent} onClick={() => updateView({ appearance: { ...selectedView.view.appearance, accent } })}><span aria-hidden="true" />{accent[0].toUpperCase() + accent.slice(1)}</button>)}</div>
                                    </fieldset>
                                    <p className="alex-builder-visual-hint alex-builder-field-wide">Changes update the preview. Ask Alex to change the data, filters, or totals.</p>
                                </div>
                            </details>}
                            {(!creating || customViews.length > 0) && window.WR.DashboardReminderPanel && <window.WR.DashboardReminderPanel scope={scope} league={league} views={[...customViews, ...otherReminderViews]} savedViews={[...saved.filter(item => item.key === 'custom-view' && item.view), ...otherReminderViews]} />}
                            <div className="alex-builder-preview-content" ref={previewRef} onClickCapture={event => { if (event.target.closest('[data-lens-source], [data-lens-interactive]')) return; event.preventDefault(); event.stopPropagation(); }} onKeyDownCapture={event => { if (event.target.closest('[data-lens-source], [data-lens-interactive]')) return; if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); } }}>{draft.length ? renderPreview(draft) : <div className="alex-builder-empty-canvas"><h3>Your blank canvas</h3><p>Describe what you want to see. Only the views you create will appear here.</p></div>}</div>
                        </div>
                    </div>
                    <footer className="alex-builder-footer">
                        <p role="status" className="alex-builder-status">{saving ? (lensName ? 'Saving your lens…' : 'Saving your dashboard…') : busy ? progress || 'Building your lens…' : status || (dirty ? (lensName ? 'Your lens stays unchanged until you save.' : 'Your Home stays unchanged until you save.') : 'Saved on this device for this account and league.')}</p>
                        <div className="alex-builder-footer-actions">
                            <button type="button" className="alex-builder-button" onClick={undo} disabled={(!history.length && !titleDirty) || busy || saving}>Undo</button>
                            <button type="button" className="alex-builder-button alex-builder-primary" onClick={save} disabled={!dirty || busy || saving}>{lensName ? 'Save lens' : 'Save dashboard'}</button>
                        </div>
                    </footer>
                </section>
            </div>
        );
        return window.ReactDOM?.createPortal ? window.ReactDOM.createPortal(panel, document.body) : panel;
    }
    window.WR.DashboardBuilderPanel = DashboardBuilderPanel;
})();
