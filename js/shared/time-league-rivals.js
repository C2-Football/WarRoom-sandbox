/* global module, require */
// Conversations combine completed events with authored replies. Hidden bids and future scores never enter the chat.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    if (typeof module !== 'undefined' && module.exports && !App.TimeLeagueStrategy) require('./time-league-strategy.js');
    const voices = {
        warlord: { label: 'The Warlord', win: ['That is how you take a week.', 'I came for the win. I got it.'], loss: ['You took this round. Enjoy the quiet while it lasts.', 'That one stings. I am coming back with a better lineup.'], tie: ['A draw settles nothing. We finish this next time.'], eliminated: ['Your playoff run ends here. I am not stopping yet.'], knockedOut: ['You ended my run. Make that win count.'], offer: ['I see a deal. Bring your best answer.', 'Your roster has something I want. Here is my opening offer.'], accepted: ['Deal done. Now let us see who made the better move.'], rejected: ['No deal. I will find another way to win.'], delayed: ['Next week, then. This offer cannot wait forever.'], waiverWin: ['I got {player}. You will need a second option.'], waiverLoss: ['You beat me to {player}. I had plans for that player.'] },
        archivist: { label: 'The Archivist', win: ['Another result for the ledger. Preparation paid off.', 'The result is in. I will keep the same discipline.'], loss: ['The ledger records a loss. Time to review my assumptions.', 'You earned the result. I have some notes to revisit.'], tie: ['Precisely level. An unusually inconclusive entry.'], eliminated: ['Your season closes here. My next chapter is still unwritten.'], knockedOut: ['You closed the book on my season. A well-earned result.'], offer: ['I think this exchange improves both rosters. Have a look.', 'I have reviewed our rosters. This is the deal I can justify.'], accepted: ['Terms agreed. The ledger is updated.'], rejected: ['No agreement. I will revisit the market.'], delayed: ['Filed for next week. We can revisit the terms then.'], waiverWin: ['{player} joins my roster. Our competing claims are settled.'], waiverLoss: ['Your claim secured {player}. I will revise my shortlist.'] },
        gambler: { label: 'The Gambler', win: ['The cards came up my way. What a week!', 'That is the kind of payoff I play for.'], loss: ['Well, that bet missed. I still like my next hand.', 'You cashed in this week. I am not leaving the table.'], tie: ['A push! All that drama and we split it.'], eliminated: ['That is the knockout! I am still playing for the jackpot.'], knockedOut: ['You called my bluff and ended my run. Go win the whole thing.'], offer: ['Want to shake things up? Take a look at this deal.', 'I have a swing in mind. You in?'], accepted: ['We have a deal. Let the next hand begin!'], rejected: ['No takers. Back to the table I go.'], delayed: ['Holding the cards until next week. Do not forget this hand.'], waiverWin: ['{player} is mine! That was a claim worth playing.'], waiverLoss: ['You snagged {player}! There goes my next big swing.'] },
        steward: { label: 'The Steward', win: ['A good team effort this week. See you at the next one.', 'Glad we got that result. Plenty of season to manage.'], loss: ['Good win. I need to get more out of my lineup next time.', 'You had the better week. Back to work for me.'], tie: ['Nothing between us this week. Good contest.'], eliminated: ['A tough way for your run to end. Good competition this season.'], knockedOut: ['You earned your place. Good luck with the rest of the playoffs.'], offer: ['This could fill a need for each of us. What do you think?', 'I put together a balanced swap. Have a look when you can.'], accepted: ['Thanks for working out a deal. Hope it helps us both.'], rejected: ['We could not find a fit this time. We can try again.'], delayed: ['No rush. Let us revisit this next week.'], waiverWin: ['I landed {player}. I know you had a claim in too.'], waiverLoss: ['Nice pickup with {player}. I was hoping to add that depth myself.'] },
    };
    Object.assign(voices, {
        broker: {
            label: 'The Broker', win: ['Closed the week in the black. My desk is still open.', 'A win on the field and room for another deal. Good week.'], loss: ['You won this one. I am already shopping for the upgrade.', 'That loss tells me where to invest next.'], tie: ['We broke even. I prefer a clearer return.'],
            eliminated: ['My ticket to the next round is confirmed. Yours was a tough account to close.'], knockedOut: ['My season is closed. You negotiated that one on the field.'], offer: ['I have an offer with your name on it. Let us talk price.'], accepted: ['Closed. Two signatures, two rosters, one deal.'], rejected: ['We are too far apart on the price. The desk stays open.'], delayed: ['I will keep the paperwork for next week.'], waiverWin: ['{player} is off the market. I got the deal done.'], waiverLoss: ['You acquired {player} before I could. Nice business.'], titleWon: ['The biggest deal of the season is closed: the championship is mine.'], titleLost: ['You own the trophy. Nobody can negotiate that result away. Congratulations.'],
        },
        scout: {
            label: 'The Scout', win: ['That is why I keep digging through the film.', 'A few good finds made the difference this week.'], loss: ['You found the edge I missed. Back to the film.', 'I am putting that matchup under the microscope. Well played.'], tie: ['The reports did not separate us this week.'],
            eliminated: ['The scouting paid off. I am moving on, but you made me work.'], knockedOut: ['You found enough to end my run. Good luck finishing it.'], offer: ['I spotted a player on your bench who could change my lineup.'], accepted: ['That was the player circled in my notes. Deal done.'], rejected: ['My scouting report says to keep looking.'], delayed: ['One more week of scouting, then we revisit it.'], waiverWin: ['I had {player} circled before the claims opened. Glad I got there.'], waiverLoss: ['You found {player} too. I need a deeper shortlist.'], titleWon: ['Every late night with the film led here. Championship secured.'], titleLost: ['Your roster was the best find of the season. Congratulations, champion.'],
        },
        tactician: {
            label: 'The Tactician', win: ['The lineup did its job. On to the next matchup.', 'The plan held. Every starting spot mattered.'], loss: ['You broke the plan. I have adjustments to make.', 'A problem to solve before our next meeting. Good result for you.'], tie: ['Neither plan created enough separation.'],
            eliminated: ['The bracket opens up from here. Your season made this a difficult assignment.'], knockedOut: ['Your plan worked when it mattered. Mine ends here.'], offer: ['This fills a specific hole on each side. The fit is the point.'], accepted: ['That completes the next part of the plan. Agreed.'], rejected: ['That creates more holes than it fills.'], delayed: ['I will reassess the lineup before next week.'], waiverWin: ['{player} fills the spot I needed. One less weakness.'], waiverLoss: ['You secured {player}. Time for the alternate plan.'], titleWon: ['The final plan held. The championship is ours.'], titleLost: ['You executed in the final. A championship well earned.'],
        },
        grinder: {
            label: 'The Grinder', win: ['A useful week of work. Back at it tomorrow.', 'Nothing flashy. Just enough points in the right places.'], loss: ['You got me. Keep working, fix the lineup, go again.', 'No excuses. I need a better week.'], tie: ['Even after all that work. Next week, then.'],
            eliminated: ['One more week to work. You pushed me all season.'], knockedOut: ['That is my season. You put the work in and earned it.'], offer: ['A solid piece each way. No big speech from me.'], accepted: ['Reliable help. That will do.'], rejected: ['I will stick with the points I can count on.'], delayed: ['Fine by me. Plenty to work on until then.'], waiverWin: ['{player} gives me another dependable option.'], waiverLoss: ['You got {player}. I will keep working down the list.'], titleWon: ['Week after week, the work added up. We are champions.'], titleLost: ['You finished the job. Respect, champion.'],
        },
        showman: {
            label: 'The Showman', win: ['Someone save that scoreboard. It belongs on a poster.', 'Now THAT was an entrance. What a week!'], loss: ['The scoreboard needs a rewrite. I will be back for the sequel.', 'You stole my spotlight this week. Enjoy the encore.'], tie: ['A cliffhanger? The crowd deserves a winner.'],
            eliminated: ['The show goes on for me. That was a proper playoff clash.'], knockedOut: ['You ended my season on the big stage. Make the final a good show.'], offer: ['This trade could steal the headlines. Tell me you see it.'], accepted: ['Blockbuster confirmed. Roll the announcement!'], rejected: ['That is not a headline deal. Bring me something bigger.'], delayed: ['You are making the audience wait! Next week it is.'], waiverWin: ['Welcome to the spotlight, {player}. I won that race.'], waiverLoss: ['You signed {player}? That was supposed to be MY announcement!'], titleWon: ['Cue the lights. Raise the trophy. Your champion has arrived!'], titleLost: ['The spotlight is yours, champion. That was one incredible finale.'],
        },
        contrarian: {
            label: 'The Contrarian', win: ['Funny what happens when you stop following the crowd.', 'The unfashionable lineup had a rather good week.'], loss: ['You won. I am not too stubborn to read the scoreboard.', 'My alternative theory did not survive this week.'], tie: ['The consensus can make of that what it likes.'],
            eliminated: ['An unexpected route through the bracket, perhaps. I am still here.'], knockedOut: ['You disproved my championship theory. Fair enough.'], offer: ['Forget the famous season for a moment. Look at the whole player.'], accepted: ['I like the side of this deal nobody is talking about.'], rejected: ['That price depends on a reputation I am not buying.'], delayed: ['Another week might change the popular opinion.'], waiverWin: ['{player} was the value I wanted. The crowd can keep its rankings.'], waiverLoss: ['We agreed on {player}, apparently. You got there first.'], titleWon: ['An unconventional champion is still a champion. I will take the trophy.'], titleLost: ['No contrary opinion today. You are the champion. Well done.'],
        },
        alchemist: {
            label: 'The Alchemist', win: ['The pieces finally sparked. That was the combination I wanted.', 'A little roster chemistry goes a long way.'], loss: ['That mixture needs work. I have another combination in mind.', 'You found the winning formula this week. Back to the bench for me.'], tie: ['Perfectly balanced. Not quite the reaction I was chasing.'],
            eliminated: ['The experiment survives another round. Yours was a difficult formula to crack.'], knockedOut: ['My championship experiment ends here. Yours is still alive.'], offer: ['Move these pieces around and we might both find a spark.'], accepted: ['That changes the mix. Let us see what it creates.'], rejected: ['Those ingredients do not work for my lineup.'], delayed: ['Let it sit for a week. We may see a different reaction.'], waiverWin: ['{player} is the new ingredient. Let us see what happens.'], waiverLoss: ['You took {player}. I need a different catalyst.'], titleWon: ['The final combination worked. The trophy is the result.'], titleLost: ['Your formula won the championship. A result worth admiring.'],
        },
        sentinel: {
            label: 'The Sentinel', win: ['Every position held up. That is how I like to win.', 'A complete lineup. A good result. No need to chase more.'], loss: ['You found a gap. I will close it before we meet again.', 'The lineup gave ground this week. Time to reinforce it.'], tie: ['We held each other level. Neither side gave enough away.'],
            eliminated: ['My lineup held through the playoff test. Respect for the season you built.'], knockedOut: ['You broke through when it mattered. Good luck with the next round.'], offer: ['This gives each lineup a little more protection.'], accepted: ['That strengthens a weak spot. Approved.'], rejected: ['I will not trade away my cover for that.'], delayed: ['I can hold my position until next week.'], waiverWin: ['{player} secures another spot. That was worth the claim.'], waiverLoss: ['You took {player}. I will reinforce somewhere else.'], titleWon: ['The lineup held to the last whistle. Championship secured.'], titleLost: ['You earned the title from the first slot to the last. Congratulations.'],
        },
    });
    const titleVoices = {
        warlord: { titleWon: ['The championship is mine. You made me work for it.'], titleLost: ['You took the title. I will remember this when we meet again.'] },
        archivist: { titleWon: ['The final entry is a championship. A season worth keeping in the archives.'], titleLost: ['The record is settled: you are the champion. Congratulations on the season.'] },
        gambler: { titleWon: ['Jackpot! The championship came home. What a final hand!'], titleLost: ['You won the whole pot. Enjoy that trophy — you earned it.'] },
        steward: { titleWon: ['We brought home the championship. Thank you for a hard-fought final.'], titleLost: ['Congratulations, champion. You finished the job. That was a good season.'] },
    };
    for (const [persona, lines] of Object.entries(titleVoices)) Object.assign(voices[persona], lines);
    const rows = value => Array.isArray(value) ? value : [];
    const isWeek = week => Number.isInteger(week) && week >= 1 && week <= 20;
    const pair = (a, b, x, y) => (a === x && b === y) || (a === y && b === x);
    const personaFor = team => Object.hasOwn(voices, team?.aiPersona) ? team.aiPersona : 'steward';
    // Only a published player name belongs in dialogue. Never construct one
    // from an identity, edition, roster key or sealed season.
    function playerName(entry) {
        const name = typeof entry?.name === 'string' ? entry.name.trim().replace(/\s+/g, ' ') : '';
        return name.length > 0 && name.length <= 60 && name !== entry.entryId
            && !/[:_<>{}]|\d{4}|^(?:\d+|[a-z]{1,5}\d+|undefined|null|unknown|unavailable player)$/i.test(name)
            ? name : '';
    }
    const acquiredBy = (entry, week) => entry && (entry.acquiredWeek == null || isWeek(entry.acquiredWeek) && entry.acquiredWeek <= week);
    const namedEntries = (list, entries, week) => {
        if (!Array.isArray(list) || !list.length || list.some(id => typeof id !== 'string' || !id)
            || new Set(list).size !== list.length) return [];
        const names = list.map(id => {
            const matches = entries.filter(entry => acquiredBy(entry,week) && entry.entryId === id);
            return matches.length === 1 ? playerName(matches[0]) : '';
        });
        return names.every(Boolean) ? names : [];
    };
    // Legacy saves can retain an official result alongside a different score.
    // Respect the result and only quote points that agree with it.
    const consistentScore = (m, playoff) => m.homePoints === m.awayPoints
        ? m.winner === null || playoff && m.winner === m.home
        : m.winner === (m.homePoints > m.awayPoints ? m.home : m.away);
    // A declined offer can retain its author's original note. The trade
    // engine records a separate, public activity row for a CPU decision.
    function decisionNote(state, ai, trade) {
        if (!ai || trade.toTeamId !== ai.teamId || !isWeek(trade.respondedWeek)
            || !['accepted','rejected'].includes(trade.status) || typeof trade.note !== 'string') return null;
        const persona = App.TimeLeagueEngine?.AI_PERSONAS?.[personaFor(ai)];
        if (!persona || /(?:[_{}<>]|\b(?:19|20)\d{2}\b|\b(?:undefined|null|NaN)\b)/.test(trade.note)) return null;
        const openings = trade.status === 'accepted' ? [persona.accept] : [persona.pass,persona.reject];
        const opening = openings.find(line => line && trade.note.startsWith(line));
        if (!opening) return null;
        const message = `${ai.name} — ${persona.label}: "${trade.note}"`;
        if (!rows(state.activity).some(event => event?.week === trade.respondedWeek
            && event.kind === 'trade' && event.message === message)) return null;
        return { text:trade.note, reason:trade.note.slice(opening.length).trim() };
    }
    function messagesFor(state, recipientTeamId, options = {}) {
        const teams = rows(state.teams).filter(Boolean);
        const human = teams.find(team => team.teamId === recipientTeamId && team.manager === 'human');
        const cap = options.throughWeek;
        const cutoff = Math.min(isWeek(state.currentWeek) ? state.currentWeek : 20,
            cap == null || cap === Infinity ? 20 : Number.isInteger(cap) ? cap : 0);
        const visible = week => isWeek(week) && week <= cutoff;
        if (!human) return [];
        const messages = [];
        const emit = (id, ai, kind, week, context, detail, tradeId, response) => {
            if (!ai || ai.manager !== 'ai' || !visible(week)) return;
            const voice = voices[personaFor(ai)];
            const lines = voice[kind];
            let hash = 0;
            for (const char of `${state.seed || state.leagueId}:${id}`) hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
            messages.push({ id, fromTeamId: ai.teamId, toTeamId: human.teamId, name: ai.name, persona: voice.label, kind, week, context, detail, tradeId, text: response || lines[hash % lines.length].replace('{player}', detail || 'that player') });
        };
        for (const week of rows(state.finalizedWeeks)) {
            if (!visible(week?.week)) continue;
            const match = rows(week.matchups).find(row => row?.home === human.teamId || row?.away === human.teamId);
            if (!match || match.home === match.away || ![match.home, match.away, null].includes(match.winner)
                || !Number.isFinite(match.homePoints) || !Number.isFinite(match.awayPoints)) continue;
            const ai = teams.find(team => team.teamId === (match.home === human.teamId ? match.away : match.home));
            const playoff = week.week > (state.settings?.regularSeasonWeeks ?? 12);
            const final = playoff && state.settings && week.week === App.TimeLeagueEngine?.seasonEndWeek?.(state) && match.winner && match.winner === state.championTeamId;
            const kind = final ? match.winner === human.teamId ? 'titleLost' : 'titleWon' : !match.winner ? 'tie' : match.winner === human.teamId ? playoff ? 'knockedOut' : 'loss' : playoff ? 'eliminated' : 'win';
            const score = consistentScore(match, playoff)
                ? `${teams.find(team => team.teamId === match.home)?.name}: ${match.homePoints.toFixed(2)} · ${teams.find(team => team.teamId === match.away)?.name}: ${match.awayPoints.toFixed(2)}` : '';
            emit(`game:${week.week}:${human.teamId}`, ai, kind, week.week, final ? 'Championship final' : playoff ? 'Playoff final' : 'Game final', score);
        }
        for (const trade of rows(state.trades)) {
            if (!visible(trade?.week) || !trade.tradeId) continue;
            if (trade.fromTeamId !== human.teamId && trade.toTeamId !== human.teamId) continue;
            const ai = teams.find(team => team.teamId === (trade.fromTeamId === human.teamId ? trade.toTeamId : trade.fromTeamId));
            const names = ids => namedEntries(ids, teams.flatMap(team => rows(team.roster)), cutoff);
            const receives = names(trade.fromTeamId === human.teamId ? trade.receiveEntryIds : trade.giveEntryIds);
            const sends = names(trade.fromTeamId === human.teamId ? trade.giveEntryIds : trade.receiveEntryIds);
            const assets = receives.length && sends.length ? `You receive ${receives.join(', ')}; you send ${sends.join(', ')}` : '';
            if (trade.fromTeamId === ai?.teamId) emit(`trade:${trade.tradeId}:offer`, ai, 'offer', trade.week, 'Trade request', assets, trade.tradeId);
            const kind = trade.status === 'accepted' ? 'accepted' : trade.status === 'rejected' ? 'rejected' : null;
            if (kind && visible(trade.respondedWeek ?? trade.week) && (trade.respondedWeek ?? trade.week) >= trade.week) {
                const reply = decisionNote(state, ai, trade)?.text;
                emit('trade:' + trade.tradeId + ':' + kind, ai, kind, trade.respondedWeek ?? trade.week, 'Trade ' + kind, '', trade.tradeId, reply);
            }
            const delayedWeeks = trade.delayedWeeks || (trade.deferredUntilWeek ? [trade.deferredUntilWeek - 1] : []);
            for (const week of rows(delayedWeeks)) if (week >= trade.week) emit(`trade:${trade.tradeId}:delayed:${week}`, ai, 'delayed', week, `Trade held for Week ${week + 1}`, '', trade.tradeId);
        }
        for (const award of rows(state.waiverResults)) {
            if (!visible(award?.week) || !rows(award.contenderTeamIds).includes(human.teamId)
                || !award.contenderTeamIds.includes(award.winnerTeamId) || !playerName(award)) continue;
            const rivals = award.winnerTeamId === human.teamId ? award.contenderTeamIds.filter(id => id !== human.teamId) : [award.winnerTeamId];
            for (const id of rivals) emit(`waiver:${award.week}:${award.identity}:${id}:${human.teamId}`, teams.find(team => team.teamId === id), award.winnerTeamId === human.teamId ? 'waiverLoss' : 'waiverWin', award.week, 'Contested waiver', playerName(award));
        }
        for (const message of normalizeMessages(state.rivalMessages, teams)) {
            if (message.fromTeamId !== recipientTeamId && message.toTeamId !== recipientTeamId) continue;
            // Authored chat is live correspondence. The gamecast spoiler gate only
            // applies to automatically derived events, never a manager's own words.
            const sender = teams.find(team => team.teamId === message.fromTeamId);
            messages.push({ ...message, name: sender.name, persona: sender.manager === 'ai' ? voices[personaFor(sender)].label : 'Manager', kind: 'chat', context: '' });
        }
        return [...new Map(messages.map(message => [message.id, message])).values()].sort((a, b) => b.week - a.week || (b.sequence || 0) - (a.sequence || 0) || b.id.localeCompare(a.id));
    }
    const TONES = ['neutral', 'friendly', 'competitive', 'dismissive'];
    const QUICK_REPLIES = [
        { tone: 'friendly', label: 'Friendly', text: 'Respect. Always a good battle with you.' },
        { tone: 'competitive', label: 'Talk trash', text: 'Hope your lineup can back up all that talk.' },
        { tone: 'dismissive', label: 'Dismissive', text: "Cool story. I have a lineup to set." },
    ];
    // Ordinary banter stays short enough for an inbox preview. There are six
    // independent lines per tone so a long private thread still sounds human.
    const replyVoices = {
        warlord: {
            friendly: ['Keep making me earn it.', 'You play to win. I like that.', 'I’d take you in a draft room any day.', 'You’re a tough out. Respect.', 'We can shake hands and fight for every yard.', 'A good rival keeps me sharp.'],
            competitive: ['Put that on the locker room wall.', 'Fourth and one. I’m going for it.', 'I’ll take the points. You keep the speech.', 'Bring your starters. Bring the bench too.', 'Save that prediction. I will.', 'You’ve got my full attention now.'],
            dismissive: ['Fine. I’ll send the scoreboard.', 'Keep sleeping on me.', 'Save your breath for the fourth quarter.', 'We’re done talking. Good.', 'Short meeting. More time for film.', 'I’ll take the last drive over the last word.'],
            neutral: ['Which starter would you build around?', 'I’m listening. Name your best piece.', 'I want the first touch and the last one.', 'What’s your call on fourth and short?', 'If it helps my starters, I’m in the room.', 'Give me one more yard. Always.'],
        },
        archivist: {
            friendly: ['You’re worth a full page in the ledger.', 'I’d happily compare notes with you.', 'You make an excellent case for keeping records.', 'I’ll file that one under sportsmanship.', 'I appreciate a manager who checks the footnotes.', 'I’ll keep the pencil sharp for us both.'],
            competitive: ['Filed under bold predictions.', 'You’re writing the headline before the box score.', 'I’m saving a blank column for the actual result.', 'Historical sample size for that claim?', 'I’ll need a source for that confidence.', 'The ledger has heard that one before.'],
            dismissive: ['A remarkably short deposition.', 'I’ll close the file.', 'One line. Hardly worth a bookmark.', 'I’ll spare you the appendix.', 'No rebuttal required.', 'Archived without comment. Almost.'],
            neutral: ['Which season would you rerun?', 'I track the games everyone leaves off the highlight reel.', 'I prefer a median to a miracle.', 'Bring three box scores. One can fool us both.', 'Which result would you double-check?', 'Let’s put the numbers side by side.'],
        },
        gambler: {
            friendly: ['You’re good company at a crowded table.', 'I’d split a lucky break with you.', 'I’ll save you a seat for the next draw.', 'May your long shot land. Pick someone else to play first.', 'You make the close calls fun.', 'A friendly wager suits me.'],
            competitive: ['All that talk. Are you in or out?', 'That’s a big bet on a short stack.', 'I’m calling that bluff.', 'I play the hand you’d throw away.', 'I like my chances even more now.', 'You just made this table interesting.'],
            dismissive: ['Folding already?', 'I’ll keep my cards to myself.', 'Quiet table. Good for thinking.', 'You can pass. I’ll play.', 'I know a poker face when I see one.', 'I’ll take that as a check.'],
            neutral: ['What’s your longest shot?', 'I’ll take a swing if the upside is real.', 'I like a wild card at the end of my bench.', 'How much uncertainty can you live with?', 'I’m weighing the ceiling against the price.', 'Let’s see what you’re holding.'],
        },
        steward: {
            friendly: ['I’d trust you to call a fair game.', 'Good company makes a long season fly.', 'Let’s keep looking out for each other on bye weeks.', 'I like how you look after your team.', 'Always happy to talk shop with you.', 'I’ll root for you on my day off.'],
            competitive: ['Don’t forget the bottom of my depth chart.', 'I’d like to see that confidence survive a bye week.', 'I’ll bring my whole roster to that argument.', 'Your best against my best. Fair enough.', 'I can be patient and still make this hard for you.', 'You just made the team meeting easy.'],
            dismissive: ['I’ll give you some room.', 'We can pick this up another day.', 'Your call. I’ll leave it there.', 'Let’s both get back to our teams.', 'I’ll let you set the pace.', 'I can take a hint.'],
            neutral: ['Who’s your first player off the bench?', 'I like a backup who could start tomorrow.', 'I’d rather fill a hole than collect another star.', 'What would make your whole team better?', 'I try to leave room for one more move.', 'Who covers your hardest bye week?'],
        },
        broker: {
            friendly: ['You’d make a fine business partner.', 'I like a deal we can both brag about.', 'I’ll always take your call.', 'Good faith makes the paperwork easy.', 'Let’s leave each other a little room to win.', 'That’s how you earn a second meeting.'],
            competitive: ['Confidence is expensive around here.', 'Try selling that to the rest of the league.', 'I charge extra for speeches.', 'My favorite part is when the other side blinks.', 'Let’s see the offer behind that swagger.', 'I’m happy to let the market judge us.'],
            dismissive: ['I’ll shorten the pitch.', 'I’ll put the pen away.', 'Next caller, please.', 'We can skip the paperwork.', 'Fine. I bill by the minute anyway.', 'I’ll cross this meeting off the calendar.'],
            neutral: ['Who’s available at the right price?', 'I like a counteroffer with a name attached.', 'What would make you hesitate?', 'I’m looking for a player you can spare.', 'Which side needs the sweetener?', 'Let’s start with the piece you value most.'],
        },
        scout: {
            friendly: ['I’d share a film room with you.', 'You notice the little things too.', 'I’d read your scouting report.', 'I like comparing shortlists after the draft.', 'You keep me looking one game deeper.', 'You have an eye for this.'],
            competitive: ['I added that quote to your scouting report.', 'Your tape had better be as good as your trailer.', 'I’ll be watching every snap now.', 'You talk like a first-round pick.', 'I’ll mark that down as a bold projection.', 'Tell me what you saw. I’ll find the blind spot.'],
            dismissive: ['I’ll skip the film session.', 'More time to watch tape.', 'I’ll keep my notes to myself.', 'I’ll leave the projector off.', 'One less report to write.', 'Back to slow motion for me.'],
            neutral: ['Which player looks different on a second watch?', 'I look for the second big game.', 'Who did you almost draft?', 'I like to watch the games with the sound off.', 'Which backup has your eye?', 'Show me the play that changed your mind.'],
        },
        tactician: {
            friendly: ['I’d like to see your lineup notes sometime.', 'You make me work through every slot.', 'A good opponent makes a better game plan.', 'Always happy to talk matchups.', 'You give me a reason to run the numbers twice.', 'I like the way you set up a team.'],
            competitive: ['I’ll take that challenge one slot at a time.', 'Show me the matchup you think you own.', 'Your plan needs a fourth quarter.', 'I hope there’s a second option behind that.', 'You’re giving away the game plan early.', 'I’m already drawing up the counter.'],
            dismissive: ['We can skip the chalk talk.', 'I’ll wipe the board.', 'No huddle, then.', 'Back to the play sheet.', 'I’ll take the timeout.', 'You can keep the marker.'],
            neutral: ['Which slot would you upgrade first?', 'I count starts before I count names.', 'Who’s sitting behind your strongest starter?', 'I like a player with two ways into the lineup.', 'Show me where the points change.', 'What’s the one matchup you’d avoid?'],
        },
        grinder: {
            friendly: ['You put the work in. I respect it.', 'I’d take you on my crew.', 'Good to see someone else working the wire.', 'You make the extra film worth it.', 'Keep grinding. I will too.', 'Hard work recognizes hard work.'],
            competitive: ['I can do this all four quarters.', 'One yard at a time suits me fine.', 'Keep talking. I’ll keep moving the chains.', 'I hope you like long drives.', 'You’ll have to earn every first down.', 'I’ll fight you for the last tenth.'],
            dismissive: ['Back to work.', 'I’ve got reps to finish.', 'Short meeting. Good.', 'I’ll save my breath.', 'We can leave it on the field.', 'I’ll take another lap.'],
            neutral: ['I like the eight points I can count on.', 'Who gets the tough yards for you?', 'I shop for steady work.', 'I’ll take another first down.', 'What’s your floor on a bad day?', 'I start with the weeks nobody talks about.'],
        },
        showman: {
            friendly: ['Take a bow. You’ve earned one.', 'I’d give you top billing. Once.', 'We’d sell out a rematch.', 'You make a fine co-star.', 'Save a seat for me at your parade.', 'I’ll even applaud from the visitors’ section.'],
            competitive: ['Say that again. I need it for the trailer!', 'I hope you rehearsed the postgame interview.', 'That’s a lot of swagger for a supporting role.', 'Do I hear a crowd warming up?', 'I brought a second microphone for this.', 'Keep that energy for the final act.'],
            dismissive: ['Tough crowd.', 'I’ll skip the encore.', 'That’s my cue to leave.', 'Cut to commercial!', 'I’ll take my bow in the dark.', 'Fine. You can have the cheap seats.'],
            neutral: ['Who gets top billing on your roster?', 'I like a little suspense at kickoff.', 'Give me a fourth-quarter plot twist.', 'Who’s your surprise headliner?', 'I keep a victory speech in my pocket.', 'I’m taking requests for the next highlight reel.'],
        },
        contrarian: {
            friendly: ['I hate to admit it, but we agree.', 'You’re unusually reasonable for a rival.', 'I might even ask your opinion twice.', 'That deserves a rare nod of approval.', 'I’ll put my objections on hold.', 'I could get used to this truce.'],
            competitive: ['The confidence is impressive. The evidence is pending.', 'I’d take the other side of that bet.', 'Tell me how the popular pick usually ends.', 'That prediction sounds expensive.', 'I’ll be delighted to disappoint you.', 'Is there a second opinion?'],
            dismissive: ['We finally agree on when to stop.', 'A convincing case for silence.', 'I withdraw my imaginary objection.', 'I’ll save us both a rebuttal.', 'I’ll take the hint under advisement.', 'Fine. I prefer the minority view anyway.'],
            neutral: ['Which big name would you sell first?', 'I like a player with bad publicity and good numbers.', 'What’s everyone else missing?', 'I start where the rankings disagree.', 'Who looks worse in the headlines than on the field?', 'I want to hear the unpopular pick.'],
        },
        alchemist: {
            friendly: ['We’d make a good experiment.', 'I like this mix of rivals.', 'You’re welcome in my lab.', 'Let’s compare recipes sometime.', 'You make a good case for collaboration.', 'I’ll share the formula if it works.'],
            competitive: ['That adds some heat to the experiment.', 'I’ve got a few combinations you haven’t seen.', 'Let’s test that theory.', 'You’re about to meet the control group.', 'I’ll risk a little volatility for this.', 'I hope you brought safety glasses.'],
            dismissive: ['I’ll let the mixture settle.', 'Experiment paused.', 'I’ll put the lid back on.', 'Enough heat for one day.', 'I’ll spare you the lab notes.', 'Back to the drawing board.'],
            neutral: ['Which two players work best together?', 'I like swapping one piece at a time.', 'I’m testing a different mix of starters.', 'Sometimes a new slot changes everything.', 'Who would you pair with your best player?', 'Show me a combination nobody else has tried.'],
        },
        sentinel: {
            friendly: ['I’d trust you on the last drive.', 'I respect a manager who plans ahead.', 'You keep a good watch.', 'I’ll lower my guard for a minute.', 'I like a rival who keeps their word.', 'We can shake hands before the whistle.'],
            competitive: ['Find the gap if you can.', 'I’ll check every slot twice for you.', 'I’m ready for the last drive.', 'I can wait for you to blink.', 'You’ll have to go the long way around.', 'I’ll hold the line.'],
            dismissive: ['I’ll keep watch.', 'You can have the last word.', 'I’ll leave you to it.', 'I’ll close the gate.', 'Back to the depth chart.', 'No need to press it.'],
            neutral: ['Who covers your thinnest position?', 'I protect the starters first.', 'I like a reserve who can play two roles.', 'Where would one absence hurt most?', 'I’m checking the back of the bench.', 'I’d rather have one backup too many.'],
        },
    };
    // Every manager has a different reason to care about a score or a swap.
    // The placeholders take only evidence already available to both owners.
    const callbacks = {
        warlord: {
            standout: '{name} posted {points} for {owner} in Week {week}. That’s a starter.',
            win: 'Week {week} was mine{by}. You can keep the projections.',
            loss: 'You took Week {week}{by}. That matchup is still on my mind.',
            tie: 'Even in Week {week}. I wanted the whole win.',
            offer: 'I’ll move {give} for {get}. What would close it?',
            ask: '{get} for my {give}? I need points in the starting lineup.',
            claimed: 'I got {name}. You were chasing the same edge.',
            missed: 'You got {name} past me. Once.',
            alternate: 'Show me who starts after the swap.',
            rivalry: 'I circle our games. {series}',
        },
        archivist: {
            standout: 'I underlined {name}. That’s {points} for {owner} in Week {week}.',
            win: 'I won Week {week}{by}. One data point in my favor.',
            loss: 'Week {week} goes in your column{by}. I keep the losses too.',
            tie: 'I had to add a tie column for Week {week}.',
            offer: 'I have {give} for {get} in my notes. Where do our numbers differ?',
            ask: '{get} for {give}, you say. How many starts are you counting on?',
            claimed: 'I landed {name}. Our shortlists overlapped.',
            missed: 'You landed {name}. I’ve left a blank beside my second choice.',
            alternate: 'I’d compare the last few starts first.',
            rivalry: 'I kept the receipts. {series}',
        },
        gambler: {
            standout: '{name} paid out {points} for {owner} in Week {week}.',
            win: 'I cashed in on Week {week}{by}. I’m keeping that ticket.',
            loss: 'You won the Week {week} pot{by}. Deal me back in.',
            tie: 'Week {week} was a push. All that sweat for a refund.',
            offer: 'I’ll stake {give} on {get}. Are you in?',
            ask: 'You’d put up {get} for {give}? That’s a hand worth a second look.',
            claimed: 'I landed {name}. Bet we both held our breath.',
            missed: 'You hit on {name}. I had that very ticket.',
            alternate: 'Now that’s a different bet.',
            rivalry: 'Here’s how the cards fell. {series}',
        },
        steward: {
            standout: '{name} came through with {points} for {owner} in Week {week}.',
            win: 'I’ll take the Week {week} win{by}. Thanks for the game.',
            loss: 'You won Week {week}{by}. I owe my bench another look.',
            tie: 'Level in Week {week}. I’d call that a fair split.',
            offer: 'I can send {give} for {get}. Would that leave you enough depth?',
            ask: '{get} for {give}? I’m checking who would cover those starts.',
            claimed: 'I picked up {name}. Looks like we both wanted cover.',
            missed: 'Good pickup with {name}. I’d made room on my list too.',
            alternate: 'I’d check the depth on both sides.',
            rivalry: 'We’ve both put in the work. {series}',
        },
        broker: {
            standout: '{name} returned {points} for {owner} in Week {week}. Good business.',
            win: 'Week {week} closed in my favor{by}. No refunds.',
            loss: 'You took Week {week}{by}. What’s the going rate for a rematch?',
            tie: 'Week {week} closed at break-even. I’ll waive my fee.',
            offer: '{give} {verb} on the table for {get}. Which side needs work?',
            ask: 'You’re offering {get} for {give}. Where’s the room to negotiate?',
            claimed: 'I got {name}. The market just closed.',
            missed: 'You signed {name} ahead of me. Is there a resale price?',
            alternate: 'That’s a new price. I’d want to see the full offer.',
            rivalry: 'Time to settle accounts. {series}',
        },
        scout: {
            standout: 'I’d replay the tape on {name}. That’s {points} for {owner} in Week {week}.',
            win: 'I won Week {week}{by}. I’m still watching the tape twice.',
            loss: 'You beat me in Week {week}{by}. Which start were you least sure of?',
            tie: 'Week {week} was level. I’m starting the tape with our benches.',
            offer: 'I put {give} up for {get}. What do you see in that matchup?',
            ask: 'You’d send {get} for {give}? What did you spot on film?',
            claimed: 'I got {name}. So you noticed too.',
            missed: 'You spotted {name} in time. I’ll keep watching from here.',
            alternate: 'I’d want a second look at the film.',
            rivalry: 'I pulled our game film. {series}',
        },
        tactician: {
            standout: '{name} in the lineup meant {points} for {owner} in Week {week}.',
            win: 'I took Week {week}{by}. Which slot would you replay?',
            loss: 'Week {week} was yours{by}. I’ve got a lineup to reconstruct.',
            tie: 'Week {week} finished even. Which slot would you revisit?',
            offer: 'I’m offering {give} for {get}. Where would you use the return?',
            ask: '{get} for {give}? I’m comparing the two starting lineups.',
            claimed: 'I secured {name}. We saw the same opening.',
            missed: 'You got {name}. Time for a different formation.',
            alternate: 'Which starting slot does that free up?',
            rivalry: 'Here’s the matchup record. {series}',
        },
        grinder: {
            standout: '{name} ground out {points} for {owner} in Week {week}.',
            win: 'I won Week {week}{by}. Every yard counts.',
            loss: 'You beat me in Week {week}{by}. Back to the drills.',
            tie: 'A tie in Week {week}. I keep thinking about one more yard.',
            offer: 'I’d send {give} for {get}. I want steady points. What do you need?',
            ask: '{get} for {give}? Tell me about an ordinary week.',
            claimed: 'I picked up {name}. Glad I worked through the wire.',
            missed: 'You beat me to {name}. Back to the list.',
            alternate: 'I’d take a look at the quiet weeks first.',
            rivalry: 'Week by week, it adds up. {series}',
        },
        showman: {
            standout: 'Give {name} the mic. That’s {points} for {owner} in Week {week}.',
            win: 'I won Week {week}{by}. You can start the parade music.',
            loss: 'You won Week {week}{by}. My victory speech is now a paper airplane.',
            tie: 'A tie in Week {week}! Who wrote that ending?',
            offer: 'Picture the headline. You land {give}, I get {get}. Do we have a show?',
            ask: 'My {give} for your {get}? You know how to get a crowd leaning in.',
            claimed: 'I got {name}! We both tried to book the same act.',
            missed: 'You got {name}. There goes my headline!',
            alternate: 'Now we’re rewriting the script.',
            rivalry: 'Roll the highlights. {series}',
        },
        contrarian: {
            standout: 'I’ll admit it. {name} put up {points} for {owner} in Week {week}.',
            win: 'I won Week {week}{by}. Convenient day to trust the scoreboard.',
            loss: 'You won Week {week}{by}. I reserve the right to dislike the evidence.',
            tie: 'A draw in Week {week}. Finally, a result neither of us can spin.',
            offer: 'My {give} for your {get}. Would you take it with the names covered?',
            ask: '{get} for {give}? Strip the names off. Who gets the better numbers?',
            claimed: 'I landed {name}. So much for having a secret shortlist.',
            missed: 'You got {name}. It seems we agree on precisely one thing.',
            alternate: 'You’re changing the most interesting variable.',
            rivalry: 'For once I’ll trust the consensus. {series}',
        },
        alchemist: {
            standout: '{name} in the mix produced {points} for {owner} in Week {week}.',
            win: 'The mix worked in Week {week}. I won{by}.',
            loss: 'You won Week {week}{by}. I want a look at that recipe.',
            tie: 'Perfect balance in Week {week}. That was an accident.',
            offer: 'I’d swap {give} for {get}. Which other piece would make it click?',
            ask: 'Your {get} for my {give}? Let me try a few combinations.',
            claimed: 'I got {name}. We were after the same ingredient.',
            missed: 'You took {name} off the wire. There goes my experiment.',
            alternate: 'That changes the recipe. Who takes the open spot?',
            rivalry: 'Here are the results so far. {series}',
        },
        sentinel: {
            standout: 'Keep an eye on {name}. That’s {points} for {owner} in Week {week}.',
            win: 'I held on to Week {week}{by}. No victory lap.',
            loss: 'You took Week {week}{by}. I’m checking where you got through.',
            tie: 'We held each other level in Week {week}.',
            offer: 'My {give} for your {get}. Which spot needs cover on your side?',
            ask: '{get} for {give}? I need to see who’s left behind the starters.',
            claimed: 'I secured {name}. We had the same position under watch.',
            missed: 'You got {name}. Good thing I keep a second list.',
            alternate: 'Who’s left to cover that position?',
            rivalry: 'I keep track of every meeting. {series}',
        },
    };
    const contextOf = message => !message || message.kind === 'chat' ? null
        : ['titleWon', 'titleLost', 'eliminated', 'knockedOut'].includes(message.kind) ? 'playoffs'
            : ['offer', 'accepted', 'rejected', 'delayed'].includes(message.kind) ? 'trade'
                : ['waiverWin', 'waiverLoss'].includes(message.kind) ? 'waiver'
                    : ['win', 'loss', 'tie'].includes(message.kind) ? 'game' : null;
    const hashOf = key => {
        let value = 0;
        for (const char of key) value = ((value * 31) + char.charCodeAt(0)) >>> 0;
        return value;
    };
    const quickPools = {
        friendly: ['Respect. Always a good battle with you.', 'Good competition makes this league better. Keep bringing it.', 'I like a rivalry where we can still make a fair deal.', 'Good luck with your next move. See you at kickoff.', 'All respect from my side. Let’s keep the conversation open.', 'You keep me paying attention. That is a good thing.'],
        competitive: ['Hope your lineup can back up all that talk.', 'Save this conversation. One of us is going to enjoy it later.', 'Your bench better have a backup plan for all that confidence.', 'Keep talking. I am giving our next matchup some extra attention.', 'I am coming for the win, the pickup, and the bragging rights.', 'Let’s settle this on the scoreboard. I like my chances.'],
        dismissive: ['Cool story. I have a lineup to set.', 'Noted. Back to my roster.', 'I will save the conversation for after the next result.', 'You can have the last word. I have other moves to make.', 'I hear you. That is about all the attention this gets today.', 'Message received. I am moving on.'],
    };
    const quickContexts = {
        game: { friendly: 'Good game. Who stood out?', competitive: 'Check our head-to-head. Who’s ahead?', dismissive: 'Just give me the final score.' },
        trade: { friendly: 'What do you like about that deal?', competitive: 'Name your price. Make it good.', dismissive: 'About that trade. Keep it short.' },
        waiver: { friendly: 'We both liked that pickup. Who got there first?', competitive: 'You saw my waiver target too?', dismissive: 'One claim. Who got it?' },
        playoffs: { friendly: 'Good game. What a playoff run.', competitive: 'Check our series. How did we finish?', dismissive: 'The playoff score says enough.' },
    };
    function quickRepliesFor(state, teamId, otherTeamId, options = {}) {
        const thread = messagesFor(state, teamId, options).filter(row => row.fromTeamId === otherTeamId || row.toTeamId === otherTeamId);
        const latest = thread.find(row => row.toTeamId === teamId);
        const context = contextOf(latest);
        const sent = thread.filter(row => row.kind === 'chat' && row.fromTeamId === teamId);
        return QUICK_REPLIES.map(reply => {
            const pool = [...(quickContexts[context]?.[reply.tone] ? [quickContexts[context][reply.tone]] : []), ...quickPools[reply.tone]];
            const recent = new Set(sent.filter(row => row.tone === reply.tone).slice(0, pool.length - 1).map(row => row.text));
            const fresh = pool.filter(line => !recent.has(line));
            const choices = fresh.length ? fresh : pool;
            const offset = Math.max(0, Number.isInteger(options.variant) ? options.variant : 0);
            const first = choices[0] === quickContexts[context]?.[reply.tone] ? 0
                : hashOf(`${state.seed || state.leagueId}:${teamId}:${otherTeamId}:${reply.tone}:${latest?.id || ''}`);
            return { ...reply, text: choices[(first + offset) % choices.length] };
        });
    }
    const clampHeat = value => Math.max(-6, Math.min(6, value));
    function normalizeMessages(raw, teams) {
        if (!Array.isArray(raw)) return [];
        const ids = new Set();
        return raw.slice(0, 5000).filter(item => {
            if (!item || typeof item.id !== 'string' || !/^(chat|reply):[A-Za-z0-9_-]{8,80}$/.test(item.id) || ids.has(item.id)
                || !teams.some(t => t.teamId === item.fromTeamId) || !teams.some(t => t.teamId === item.toTeamId)
                || (item.id.startsWith('chat:') && !teams.some(t => t.teamId === item.fromTeamId && t.manager === 'human'))
                || (item.id.startsWith('reply:') && (!teams.some(t => t.teamId === item.fromTeamId && t.manager === 'ai') || !teams.some(t => t.teamId === item.toTeamId && t.manager === 'human')))
                || item.fromTeamId === item.toTeamId || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 500
                || !TONES.includes(item.tone) || !Number.isInteger(item.week) || item.week < 1 || item.week > 20
                || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) return false;
            ids.add(item.id); return true;
        }).map((item, index) => ({ id: item.id, fromTeamId: item.fromTeamId, toTeamId: item.toTeamId,
            text: item.text, tone: item.tone, week: item.week, createdAt: item.createdAt, sequence: index + 1,
            ...(typeof item.replyToId === 'string' && item.replyToId.length <= 160 ? { replyToId: item.replyToId } : {}) }));
    }
    function normalizeRelationships(raw, teams) {
        if (!Array.isArray(raw)) return [];
        const ids = new Set();
        return raw.filter(item => {
            const key = `${item?.ownerTeamId}:${item?.otherTeamId}`;
            if (!item || ids.has(key) || !teams.some(t => t.teamId === item.ownerTeamId && t.manager === 'ai')
                || !teams.some(t => t.teamId === item.otherTeamId && t.manager === 'human')
                || !Number.isInteger(item.heat) || !Number.isInteger(item.updatedWeek) || item.updatedWeek < 1 || item.updatedWeek > 20) return false;
            ids.add(key); return true;
        }).map(item => ({ ownerTeamId: item.ownerTeamId, otherTeamId: item.otherTeamId, heat: clampHeat(item.heat), updatedWeek: item.updatedWeek }));
    }
    function relationshipFor(state, ownerTeamId, otherTeamId) {
        const saved = normalizeRelationships(state.rivalRelationships, state.teams || []).find(row => row.ownerTeamId === ownerTeamId && row.otherTeamId === otherTeamId);
        const old = saved?.heat || 0;
        const elapsed = Math.max(0, (state.currentWeek || 1) - (saved?.updatedWeek || 1));
        const heat = Math.sign(old) * Math.max(0, Math.abs(old) - elapsed);
        return { heat, label: heat <= -5 ? 'Friend' : heat <= -2 ? 'Friendly' : heat < 0 ? 'Warming up' : heat === 0 ? 'Neutral' : heat < 3 ? 'Competitive' : heat < 5 ? 'Fired up' : 'Hot rival',
            aggressionDelta: Math.max(0, heat) * 3, tradePremium: heat > 0 ? heat * 0.01 : heat / 300 };
    }
    function hottestRelationship(state, ownerTeamId) {
        return (state.teams || []).filter(team => team.manager === 'human').map(team => ({ ...relationshipFor(state, ownerTeamId, team.teamId), otherTeamId: team.teamId }))
            .sort((a, b) => b.heat - a.heat)[0] || { heat: 0, aggressionDelta: 0, tradePremium: 0, label: 'Neutral' };
    }
    // Read through the final the owner has seen. The roster decisions for
    // the next kickoff are already public to the two managers involved.
    function matchHistory(state, manager, human, through) {
        const games = [];
        const played = rows(state.finalizedWeeks).filter(w => isWeek(w?.week) && w.week <= through);
        for (const week of played) {
            if (played.filter(other => other.week === week.week).length !== 1) continue;
            const ourGames = rows(week.matchups).filter(m => m && pair(m.home, m.away, manager, human));
            if (ourGames.length !== 1) continue;
            const m = ourGames[0];
            if (![manager, human, null].includes(m.winner)) continue;
            const me = m.home === manager ? m.homePoints : m.awayPoints;
            const you = m.home === manager ? m.awayPoints : m.homePoints;
            if (![me, you].every(Number.isFinite)) continue;
            const kind = m.winner === manager ? 'win' : m.winner === human ? 'loss' : 'tie';
            const playoff = week.week > (state.settings?.regularSeasonWeeks ?? 12);
            const decider = playoff && me === you && m.winner === m.home;
            const consistent = consistentScore(m, playoff);
            const gap = Math.abs(Math.round(me * 100) - Math.round(you * 100));
            const by = consistent && gap > 0 ? ` by ${(gap / 100).toFixed(2)}` : '';
            const final = playoff && state.settings && week.week === App.TimeLeagueEngine?.seasonEndWeek?.(state)
                && m.winner && m.winner === state.championTeamId;
            const results = rows(week.results).filter(t => t?.teamId === m.winner);
            const result = results.length === 1 && results[0];
            const top = consistent && m.winner && result?.total === Math.max(me, you)
                ? rows(result.starters).filter(p => playerName(p) && p.availability !== 'no-record' && Number.isFinite(p.points) && p.points > 0)
                    .sort((a,b) => b.points - a.points)[0] : null;
            games.push({ week: week.week, kind, me, you, by, playoff, decider, consistent, final, top });
        }
        return games.sort((a,b) => b.week - a.week);
    }

    function seriesLine(games) {
        const us = games.filter(g => g.kind === 'win').length;
        const them = games.filter(g => g.kind === 'loss').length;
        const ties = games.length - us - them;
        const draw = ties ? ` with ${ties} ${ties === 1 ? 'tie' : 'ties'}` : '';
        if (!us && !them) return ties === 1 ? 'Our only game was a tie.' : `All ${ties} games ended level.`;
        if (us === them) return `We’re even at ${us}–${them}${draw}.`;
        return `${us > them ? 'I lead' : 'You lead'} ${Math.max(us, them)}–${Math.min(us, them)}${draw}.`;
    }

    function gameLines(voice, game, games, tone, text) {
        const { week, kind, by, me, you, top, consistent, final, playoff, decider } = game;
        const won = kind === 'win', tied = kind === 'tie';
        const result = won ? 'I won' : 'You won';
        const headline = voice[kind].replace('{week}', week).replace('{by}', by);
        const lines = [];
        const star = top && {name:playerName(top), points:top.points.toFixed(2), owner:won ? 'me' : 'you', week};
        const standout = star && voice.standout.replace(/\{(name|points|owner|week)\}/g, (_,field) => star[field]);
        const score = `${Math.max(me,you).toFixed(2)}–${Math.min(me,you).toFixed(2)}`;
        if (standout && /\b(stood out|standout|top scor(?:er|ing)|best start(?:er)?|mvp)\b/i.test(text)) return [standout];
        if (consistent && !decider && /\b(scores?|scoreline|final tally)\b/i.test(text)) {
            return [tied ? `We tied ${score} in Week ${week}.` : `${result} ${score} in Week ${week}.`];
        }
        if (!decider && !final) lines.push(headline);
        if (decider) lines.push(`Level at ${me.toFixed(2)}. ${result} ${final ? 'the title' : 'Week ' + week} on the tiebreak.`);
        if (final) lines.push(won ? `Week ${week}. I got the trophy${by}.` : `You took the title${by} in Week ${week}. Congratulations.`);
        else if (playoff && !tied) lines.push(won ? `I knocked you out in Week ${week}${by}.` : `You ended my run in Week ${week}${by}.`);
        if (decider || final) lines.push(headline);
        // One fact per reply. A recorded winner can outlive a corrected score
        // in an old save. Never invent a margin or a decisive player then.
        if (standout) lines.push(standout);
        if (games.length > 1) lines.push(voice.rivalry.replace('{series}', seriesLine(games)));
        if (consistent) {
            if (me === you) lines.push(`We both put up ${me.toFixed(2)} in Week ${week}.`);
            else {
                lines.push(`${result} ${score} in Week ${week}. Which start would you change?`);
                lines.push(`${me.toFixed(2)} for me, ${you.toFixed(2)} for you. I remember Week ${week}.`);
            }
        }
        const subject = tied ? `Our Week ${week} tie` : `${won ? 'My' : 'Your'} Week ${week} win`;
        lines.push(
            `${subject} is still on the board. ${tone === 'competitive' ? 'Keep talking.' : 'What did you learn from it?'}`,
            `I’d love to see your bench notes from Week ${week}.`,
            `What was your toughest call in Week ${week}?`,
            `I’m keeping a copy of that Week ${week} scorecard.`,
            `Week ${week} made me rethink my first pick.`
        );
        return lines;
    }

    // A typed alternative is a question, never a submitted counter. Resolve
    // one unambiguous public name on these two rosters and let the normal
    // trade rules check the substitution. No player values or hidden draws.
    const alternative = /\b(instead|replace|swap in|how about|what about|would you take)\b/i;
    function swapQuestion(state, ai, human, ids, names, voice, text, horizon) {
        if (ids.give.length !== 1 || !alternative.test(text)) return null;
        const wordKey = value => ' ' + value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
        const query = wordKey(text);
        const available = [];
        for (const [side,team] of [['give',ai],['get',human]]) {
            for (const entry of rows(team.roster)) {
                if (!acquiredBy(entry,horizon) || !playerName(entry)) continue;
                const full = wordKey(playerName(entry));
                const last = full.trim().split(' ').at(-1);
                if (query.includes(full) || (last.length >= 4 && query.includes(` ${last} `))) {
                    available.push({ side, entry, full:query.includes(full) });
                }
            }
        }
        const matches = available.filter(item => !ids[item.side].includes(item.entry.entryId));
        const exact = matches.filter(item => item.full);
        const candidates = exact.length ? exact : matches;
        if (candidates.length !== 1) return null;
        const {side,entry} = candidates[0];
        const name = playerName(entry);
        const candidate = {fromTeamId:ai.teamId,toTeamId:human.teamId,
            giveEntryIds:side === 'give' ? [entry.entryId] : ids.give,
            receiveEntryIds:side === 'get' ? [entry.entryId] : ids.get};
        if (['IR','TAXI'].includes(entry.slot) || !state.settings?.rosterSlots || !App.TimeLeagueEngine?.tradeProblem
            || App.TimeLeagueEngine.tradeProblem(state, candidate)) return null;
        return `${name} instead of ${names[side]}? ${voice.alternate}`;
    }

    // An exchanged player can be benched, traded again or missing a game.
    // Quote only a shared week with a recorded start for both new teams.
    function tradedStarts(state, ai, human, trade, visible) {
        if (rows(trade.giveEntryIds).length !== 1 || rows(trade.receiveEntryIds).length !== 1) return null;
        const mine = trade.fromTeamId === ai.teamId;
        const [sent,received] = mine ? [trade.giveEntryIds[0],trade.receiveEntryIds[0]]
            : [trade.receiveEntryIds[0],trade.giveEntryIds[0]];
        if (!sent || !received || sent === received) return null;
        const weeks = rows(state.finalizedWeeks).filter(w => isWeek(w?.week)
            && w.week <= visible && w.week >= (trade.respondedWeek ?? trade.week)).sort((a,b) => b.week - a.week);
        for (const w of weeks) {
            if (weeks.filter(other => other.week === w.week).length !== 1) continue;
            const start = (team, id) => {
                const found = rows(w.results).filter(r => r?.teamId === team.teamId);
                if (found.length !== 1) return null;
                const entries = rows(found[0].starters).filter(p => p?.entryId === id);
                const row = entries[0];
                return entries.length === 1 && row.availability !== 'no-record' && Number.isFinite(row.points)
                    && playerName(row) ? row : null;
            };
            const yours = start(human,sent), ours = start(ai,received);
            if (yours && ours) return `In Week ${w.week}, ${playerName(yours)} put up ${yours.points.toFixed(2)} for you. ${playerName(ours)} had ${ours.points.toFixed(2)} for me.`;
        }
        return null;
    }

    function tradeLines(state, ai, human, trade, options, voice) {
        const {actionWeek:horizon, visible, text} = options;
        const week = trade.respondedWeek ?? trade.week;
        const mine = trade.fromTeamId === ai.teamId;
        if (/\b(why|reason|explain)\b/i.test(text)) {
            const decision = decisionNote(state, ai, trade);
            if (decision?.reason && decision.reason.length <= 190) return [decision.reason];
        }
        if (trade.status === 'withdrawn') return [`That Week ${trade.week} offer was withdrawn.`];
        if (trade.status === 'accepted') return [tradedStarts(state, ai, human, trade, visible),
            `We closed that deal in Week ${week}. Who did better?`];
        if (trade.status === 'rejected') return [mine ? `You passed in Week ${week}. Which piece lost you?`
            : `I passed in Week ${week}. I’d look at different terms.`];
        // A current proposal must still belong to these two rosters. Chat can
        // discuss terms but never binds a manager, reprices a deal or sends one.
        const giveIds = mine ? trade.giveEntryIds : trade.receiveEntryIds;
        const getIds = mine ? trade.receiveEntryIds : trade.giveEntryIds;
        const give = namedEntries(giveIds, rows(ai.roster), horizon);
        const get = namedEntries(getIds, rows(human.roster), horizon);
        if (!give.length || give.length !== get.length
            || [ai,human].some(team => team.roster.some(entry => !entry?.entryId))
            || new Set([...giveIds,...getIds]).size !== give.length * 2
            || state.settings?.tradesEnabled === false || state.phase && state.phase !== 'season'
            || (state.settings?.rosterSlots && App.TimeLeagueEngine?.tradeProblem?.(state, trade))) {
            return [`I’d double-check the Week ${trade.week} offer before going any further.`];
        }
        const fields = { give: give.join(' + '), get: get.join(' + '), verb: give.length === 1 ? 'is' : 'are' };
        const delays = rows(trade.delayedWeeks).filter(w => isWeek(w) && w >= trade.week && w <= horizon);
        const due = delays.length ? Math.max(...delays) + 1 : trade.deferredUntilWeek;
        const terms=`${mine ? 'My' : 'Your'} ${give.length}-for-${get.length} offer`;
        if (isWeek(due) && due === horizon + 1) {
            const full=`We put ${fields.give} for ${fields.get} on hold until Week ${due}.`;
            return [full.length<=190 ? full : `${terms} is on hold until Week ${due}.`];
        }
        const change = swapQuestion(state,ai,human,{give:giveIds,get:getIds},fields,voice,text,horizon);
        if (change) return [change.length<=190 ? change : 'That substitution would need a new offer. This one still stands.'];
        const ask = (mine ? voice.offer : voice.ask).replace(/\{(give|get|verb)\}/g, (_,field) => fields[field]);
        const lines = [
            ask,
            mine ? `My offer is ${fields.give} for ${fields.get}. What would you change?`
                : `You offered ${fields.get} for ${fields.give}. I haven’t signed off.`,
            `Which part of ${fields.give} for ${fields.get} would you revisit first?`,
        ];
        return lines.some(line=>line.length<=190) ? lines : [`${terms} is still pending. Which piece would you change?`];
    }

    // Identify the subject of a direct question only. Words in a freeform
    // message never change the selected tone or the rival's decisions.
    function topicFor(text) {
        if (/\b(trad(?:e|es|ing)|swap|deals?|counter(?:offer)?|offers?|proposals?|price|terms|what do you want|why did you (?:pass|decline|reject|accept))\b/i.test(text)) return 'trade';
        if (/\b(claim|wire|waivers?|pickup|bid|faab)\b/i.test(text)) return 'waiver';
        if (/\b(head.to.head|record|series|rivalry|who(?:’s|'s| is) ahead)\b/i.test(text)) return 'series';
        if (/\b(next move|strategy|playoff chances|playoff push|game plan|what(?:’s|'s| is) next)\b/i.test(text)) return 'plan';
        if (/\b(our game|last game|scores?|scoreline|final tally|stood out|standout|top scor(?:er|ing)|best start(?:er)?|mvp|good game|rematch|matchup|playoffs?|championship|who won)\b/i.test(text)) return 'game';
        return null;
    }
    function answerPlan(state, ai, through) {
        const strategy = App.TimeLeagueStrategy;
        if (!strategy?.forTeam || !App.TimeLeagueEngine?.computeStandings || through < 3) return [];
        // Project the public table only. In particular, never use the actual
        // season status to describe a playoff round still behind playback.
        const weeks = rows(state.finalizedWeeks).filter(w => isWeek(w?.week) && w.week <= through);
        const safe = {
            teams: state.teams.map(team => ({ teamId: team.teamId })), settings: state.settings || {},
            currentWeek: through + 1, phase: 'season',
            finalizedWeeks: weeks.map(w => ({ week: w.week,
                results: rows(w.results).filter(r => r && Number.isFinite(r.total)).map(r => ({ teamId:r.teamId, total:r.total })),
                matchups: rows(w.matchups).filter(m => m && [m.home, m.away, null].includes(m.winner))
                    .map(m => ({ home:m.home, away:m.away, winner:m.winner })),
            })),
        };
        if (new Set(weeks.map(w => w.week)).size !== through || weeks.length !== through) return [];
        const last = App.TimeLeagueEngine.seasonEndWeek?.(safe);
        if (through >= last && state.phase === 'complete') {
            safe.phase = 'complete';
            safe.championTeamId = state.championTeamId;
        }
        const stance = strategy.forTeam(safe, ai, through);
        if (stance.completedWeeks < 3) return [];
        return [`After Week ${through}? ${strategy.stanceLine(safe, ai, through)}`];
    }

    // The composer may attach yesterday's inbound message to a brand-new
    // question. Scope the list to this pair and visible week before choosing
    // terms. A bare "Why?" can still refer to an explicitly quoted decision.
    const pendingQuestion=/\b(pending|outstanding|open|unanswered|current|still on the table|still waiting|awaiting (?:an? |your )?(?:answer|response))\b/i;
    function proposalSender(text) {
        const reference=text.match(/\b(my|your)\s+(?:(?:open|outstanding|unanswered|pending|new|latest|current|newest|previous|earlier|old|rejected|accepted|week\s*\d{1,2})\s+){0,3}(?:offers?|proposals?|trades?|deals?)\b/i);
        if (reference) return reference[1].toLowerCase();
        const sent=text.match(/\b(I|you)\s+(?:sent|offered|proposed)\b/i)?.[1];
        return sent ? sent.toLowerCase()==='i' ? 'my' : 'your' : null;
    }
    function referencedTrade(trades, prior, text, human, ai) {
        const linked=trades.find(t=>t.tradeId && t.tradeId===prior?.tradeId);
        const week=Number(text.match(/\bweek\s*(\d{1,2})\b/i)?.[1]);
        const sender=proposalSender(text);
        const decision=/\b(rejected|declined|turned down|passed on|why did (?:you|I) (?:pass|decline|reject))\b/i.test(text) ? 'rejected'
            : /\b(accepted|completed|closed|went through|why did (?:you|I) accept)\b/i.test(text) ? 'accepted'
            : /\b(withdrawn|withdrew|pulled back)\b/i.test(text) ? 'withdrawn' : null;
        const pending=!decision && pendingQuestion.test(text);
        const latest=/\b(new|latest|current|newest|right now|this week)\b/i.test(text);
        let candidates=trades;
        if (week) candidates=candidates.filter(t=>t.week===week || t.respondedWeek===week);
        if (decision || pending) candidates=candidates.filter(t=>t.status===(decision || 'pending'));
        const from=sender ? (sender==='my' ? human : ai).teamId : null;
        if (from) candidates=candidates.filter(t=>t.fromTeamId===from);
        if (decision && /\bwhy did you\b/i.test(text)) candidates=candidates.filter(t=>t.toTeamId===ai.teamId);
        const liveQuestion=latest || pending || from || !decision && !week && (/\b(terms|price|counteroffer|what do you want)\b/i.test(text)
            || alternative.test(text) && !/\b(that|old|last|previous|earlier)\b/i.test(text));
        if (!liveQuestion && candidates.includes(linked)) return linked;
        return candidates.find(t=>t.status==='pending') || candidates[0];
    }
    function replyFor(state, human, ai, options) {
        const { prior, text, tone, history, visible, actionWeek, messageId, heat } = options;
        const persona = personaFor(ai), voice = callbacks[persona];
        const betweenUs = (a,b) => pair(a,b,ai.teamId,human.teamId);
        const games = matchHistory(state, ai.teamId, human.teamId, visible);
        const trades = rows(state.trades).filter(t => isWeek(t?.week) && t.week <= actionWeek
            && betweenUs(t.fromTeamId, t.toTeamId) && ['pending','accepted','rejected','withdrawn'].includes(t.status)
            && (t.respondedWeek == null || isWeek(t.respondedWeek) && t.respondedWeek >= t.week && t.respondedWeek <= actionWeek))
            .reverse().sort((a,b) => (b.respondedWeek ?? b.week) - (a.respondedWeek ?? a.week));
        const claims = rows(state.waiverResults).filter(row => isWeek(row?.week) && row.week <= options.transactionLimit
            && [ai.teamId,human.teamId].includes(row.winnerTeamId)
            && rows(row.contenderTeamIds).includes(human.teamId) && row.contenderTeamIds.includes(ai.teamId)
            && playerName(row)).reverse().sort((a,b) => b.week - a.week);
        const game = games.find(row => prior?.id === `game:${row.week}:${human.teamId}`) || games[0];
        const trade = referencedTrade(trades,prior,text,human,ai);
        const claim = claims.find(row => prior?.id === `waiver:${row.week}:${row.identity}:${ai.teamId}:${human.teamId}`) || claims[0];
        const context = contextOf(prior);
        // The composer attaches the last inbound row automatically. A direct
        // question can still change the subject without switching conversations.
        const asked = topicFor(text) || (trade?.status === 'pending' && alternative.test(text) ? 'trade' : null);
        const topic = asked || (context === 'playoffs' ? 'game' : context)
            || (trade?.status === 'pending' ? 'trade' : null)
            || [
                { type:'game', when:game?.week },
                { type:'trade', when:trade?.respondedWeek ?? trade?.week },
                { type:'waiver', when:claim?.week },
            ].filter(item => item.when).sort((a,b) => b.when - a.when)[0]?.type;
        const facts = [];
        if (topic === 'plan') facts.push(...answerPlan(state, ai, visible));
        if (topic === 'series' && games.length) facts.push(voice.rivalry.replace('{series}', seriesLine(games)));
        if (game && topic === 'game') facts.push(...gameLines(voice, game, games, tone, text));
        if (topic === 'trade' && trade) facts.push(...tradeLines(state, ai, human, trade, options, voice));
        else if (topic === 'trade' && pendingQuestion.test(text)) {
            const sender=proposalSender(text);
            facts.push(sender==='my' ? 'I don’t see an open offer from you.'
                : sender==='your' ? 'I don’t have an open offer out to you.' : 'I don’t see an open offer between us.');
        }
        else if (topic === 'trade' && /\bwhy did you (?:pass|reject|decline)\b/i.test(text))
            facts.push('I don’t see an offer from you that I turned down.');
        if (topic === 'waiver' && claim) {
            const won = claim.winnerTeamId === ai.teamId;
            const name = playerName(claim);
            facts.push(voice[won ? 'claimed' : 'missed'].replace('{name}', () => name),
                `${won ? 'I' : 'You'} won the Week ${claim.week} claim for ${name}. Where would you start that player?`);
        }
        // The relationship affects banter only here. Heat, bids and trade
        // decisions remain governed by their own engines and explicit tones.
        const pairHistory = history.filter(row => row.fromTeamId === ai.teamId && row.toTeamId === human.teamId);
        if (!asked && pairHistory.length && Math.abs(heat) >= 4 && games.length > 1) facts.push(voice.rivalry.replace('{series}', seriesLine(games)));
        const recent = new Set(pairHistory.slice(-11).map(row => row.text));
        const fresh = facts.find(line => line && line.length <= 190 && !recent.has(line));
        if (fresh) return fresh;
        // Repeated questions still deserve the correct answer, even when
        // we have exhausted the different ways to phrase the same fact.
        const known = asked && facts.find(line => line && line.length <= 190);
        if (known) return known;
        if (asked && text.includes('?')) {
            if (asked === 'game' || asked === 'series') return 'I don’t have a final between us yet.';
            if (asked === 'waiver') return 'Which pickup? I don’t see one we both claimed.';
            if (asked === 'trade') return 'Who would you send, and who do you want back?';
        }
        const lines = replyVoices[persona][tone];
        const used = new Set(pairHistory.slice(1-lines.length).map(row => row.text));
        const choices = lines.filter(line => !used.has(line));
        const seed = `${state.seed || state.leagueId}:${human.teamId}:${ai.teamId}:${tone}:${messageId}`;
        return choices[hashOf(seed) % choices.length];
    }

    function sendMessage(state, input, stamp) {
        const { teamId, toTeamId, tone = 'neutral', messageId, replyToId } = input;
        const sender = state.teams.find(team => team.teamId === teamId && team.manager === 'human');
        const recipient = state.teams.find(team => team.teamId === toTeamId);
        if (!sender || !recipient || sender.teamId === recipient.teamId) throw new Error('Choose another manager in your league.');
        if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 500) throw new Error('Write a message between 1 and 500 characters.');
        if (!TONES.includes(tone)) throw new Error('Choose a valid message tone.');
        if (typeof messageId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(messageId)) throw new Error('This message needs a valid send identifier.');
        if (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp))) throw new Error('This message needs a valid timestamp.');
        const text = input.text.trim();
        const history = normalizeMessages(state.rivalMessages, state.teams);
        const existing = history.find(message => message.id === `chat:${messageId}`);
        if (existing) {
            if (existing.fromTeamId === teamId && existing.toTeamId === toTeamId && existing.text === text && existing.tone === tone && (existing.replyToId || '') === (replyToId || '')) return state;
            throw new Error('That message identifier was already used.');
        }
        if (history.length > 4998) throw new Error('This league has reached its conversation history limit.');
        const progressionWeek = Number.isInteger(state.currentWeek) ? Math.max(1, Math.min(20, state.currentWeek)) : 1;
        // Scoring saves advance the internal week before the owner advances the
        // postgame gate. Keep the conversation with the final being discussed.
        const week = Math.max(1, progressionWeek - (state.weekStage === 'postgame' ? 1 : 0));
        const explicit = input.seenThroughWeek != null;
        const observed = Number.isInteger(input.seenThroughWeek) ? input.seenThroughWeek : 0;
        const visible = explicit ? Math.min(Math.max(0, observed), progressionWeek - 1)
            : Math.max(0, progressionWeek - (state.weekStage === 'postgame' ? 2 : 1));
        const actionWeek = Math.min(week, visible + 1);
        let prior = null;
        if (replyToId) {
            const inbox = /^(chat|reply):/.test(replyToId) ? history
                : messagesFor(state, teamId, { throughWeek: explicit ? visible : week });
            prior = inbox.find(row => row.id === replyToId && pair(row.fromTeamId, row.toTeamId, teamId, toTeamId));
        }
        if (replyToId && !prior) throw new Error('That message is not part of this conversation.');
        const message = { id: `chat:${messageId}`, fromTeamId: teamId, toTeamId, text, tone, week, createdAt: stamp, sequence: history.length + 1, ...(replyToId ? { replyToId } : {}) };
        let next = { ...state, rivalMessages: [...history, message] };
        if (recipient.manager !== 'ai') return next;
        const previous = relationshipFor(state, toTeamId, teamId);
        const heat = clampHeat(previous.heat + ({ friendly: -2, competitive: 2, dismissive: 1, neutral: 0 })[tone]);
        const relations = normalizeRelationships(state.rivalRelationships, state.teams).filter(row => row.ownerTeamId !== toTeamId || row.otherTeamId !== teamId);
        next = { ...next, rivalRelationships: [...relations, { ownerTeamId: toTeamId, otherTeamId: teamId, heat, updatedWeek: progressionWeek }] };
        const response = replyFor(state, sender, recipient, { prior, text, tone, history, visible, actionWeek,
            transactionLimit:explicit ? visible : actionWeek, messageId, heat:previous.heat });
        const reply = { id: `reply:${messageId}`, fromTeamId: toTeamId, toTeamId: teamId, text: response, tone: 'neutral', week, createdAt: stamp, sequence: history.length + 2, replyToId: message.id };
        return { ...next, rivalMessages: [...next.rivalMessages, reply] };
    }
    function threadsFor(state, teamId, options = {}) {
        const messages = messagesFor(state, teamId, options);
        return (state.teams || []).filter(team => team.teamId !== teamId).map(team => {
            const thread = messages.filter(message => message.fromTeamId === team.teamId || message.toTeamId === team.teamId);
            return { team, messages: thread, latest: thread[0] || null, relationship: team.manager === 'ai' ? relationshipFor(state, team.teamId, teamId) : null,
                profile: team.manager === 'ai' ? App.TimeLeagueStrategy?.profileFor(team) : null,
                scout: team.manager === 'ai' ? App.TimeLeagueStrategy?.scoutReport?.(state, team.teamId, teamId, options.throughWeek) : null,
                strategy: team.manager === 'ai' ? App.TimeLeagueStrategy?.forTeam(state, team, options.throughWeek) : null };
        }).sort((a, b) => (b.latest?.week || 0) - (a.latest?.week || 0) || (b.latest?.sequence || 0) - (a.latest?.sequence || 0) || a.team.name.localeCompare(b.team.name));
    }
    App.TimeLeagueRivals = { messagesFor, threadsFor, sendMessage, normalizeMessages, normalizeRelationships, relationshipFor, hottestRelationship, voices, QUICK_REPLIES, quickRepliesFor, TONES };
    if (typeof module !== 'undefined') module.exports = App.TimeLeagueRivals;
})(typeof window !== 'undefined' ? window : globalThis);
