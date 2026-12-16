// ============================================================================
// js/tutorial.js - War Room optional GM briefing config.
// Shared engine lives in ReconAI shared/assistant-tutorial.js.
// ============================================================================

const WR_TUTORIAL_CONFIG = {
    productKey: 'warroom',
    version: 'gm-brief-v1',
    legacyKeys: ['wr_tutorial_done_v1'],
    accent: 'var(--k-d4af37, #d4af37)',
    title: 'GM Briefing',
    compact: true,
    alexAvatar: false,
    steps: [
        { key: 'command-center', tab: 'dashboard', title: 'Which stats do you want to track each week?' },
        { key: 'roster-room', tab: 'myteam', title: 'Which positions lack depth?' },
        { key: 'deal-room', tab: 'trades', title: 'Who needs a player you can spare?' },
        { key: 'waiver-desk', tab: 'fa', title: 'What would each claim cost?' },
        { key: 'league-ops', tab: 'draft', title: 'Who could still be available at your pick?' },
    ],
};

async function shouldShowWRTutorial() {
    if (window.App?.AssistantTutorial?.shouldShow) {
        return window.App.AssistantTutorial.shouldShow(WR_TUTORIAL_CONFIG);
    }
    return !localStorage.getItem('wr_tutorial_done_v1');
}

function startWRTutorial(options) {
    if (!window.App?.AssistantTutorial?.start) return false;
    const scope = window.WR?.briefingScope;
    if (!scope) return false;
    const steps = WR_TUTORIAL_CONFIG.steps.flatMap(step => {
        const route = scope.resolve(step.tab);
        if (route.tab !== step.tab) return [];
        return [{ ...step, link: route.label, visit() {
            const active = window.WR?.briefingScope;
            if (active?.resolve(step.tab).tab !== step.tab) return;
            options?.onLeave?.();
            active.go(step.tab);
        } }];
    });
    if (!steps.length) return false;
    return window.App.AssistantTutorial.start({ ...WR_TUTORIAL_CONFIG, steps }, { force: !!options?.force });
}

function replayWRTutorial(onLeave) {
    return startWRTutorial({ force: true, onLeave });
}

window.WR_TUTORIAL_CONFIG = WR_TUTORIAL_CONFIG;
window.startWRTutorial = startWRTutorial;
window.shouldShowWRTutorial = shouldShowWRTutorial;
window.replayWRTutorial = replayWRTutorial;
