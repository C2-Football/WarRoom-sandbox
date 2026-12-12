# Dynasty HQ standard league design

## Observed in Apple’s screenshots

The App Store’s second screenshot groups score rows first by favorite teams and then by league. A club mark and name anchor each side, the score has the strongest type, and time or game status occupies the center. Thin dividers allow several matchups to share one surface. The Home control and Yesterday, Today, Upcoming selector give the whole list context. The first screenshot shows separate Lock Screen Live Activities, each with a short event update. The third shows a single-game sheet with team records, quarter-by-quarter scores and parallel team statistics. Stats, Play-by-Play and Standings remain visible as named destinations. These are visual observations of published stills. [Apple Sports App Store screenshots](https://apps.apple.com/us/app/apple-sports/id6446788829)

Apple’s May image shows three distinct compositions. The scoreboard places matches above compact group tables with aligned numbers and flags. A starting lineup arranges player portraits, names and shirt numbers on a pitch, followed by a bench list. A bracket arranges groups next to knockout rounds with a small stage selector. Each screen uses its data’s natural structure. [Apple Newsroom photograph](https://www.apple.com/newsroom/images/2026/05/apple-sports-expands-to-more-than-90-new-countries-and-regions/article/Apple-Sports-updates_big.jpg.large.jpg)

## Documented by Apple

Apple describes a personalized scoreboard, game pages with box scores, Live Activities, and widgets. The Newsroom article documents following a team or tournament, scrollable brackets, visual formations, and a direct route to editorial coverage. Apple presents these screens as an iPhone experience. [App Store listing](https://apps.apple.com/us/app/apple-sports/id6446788829) · [Apple Newsroom, May 19, 2026](https://www.apple.com/newsroom/2026/05/apple-sports-expands-to-more-than-90-new-countries-and-regions/)

## Dynasty HQ interaction specification

- **Identity and hierarchy.** Give team/player names and the decisive score, standing or metric the first visual read. Keep position, club, opponent and week close to the number they qualify. Pair a team mark or player image with text and tolerate unavailable imagery.
- **Typography and color.** Preserve the product type stack and rounded radius tokens. Use semibold names, larger score figures and tabular numerals in comparison columns. Keep metric labels readable, use the standard blue accent for interactive or selected items, and reinforce color with text, weight or a visible state.
- **Spacing and surfaces.** Group comparable rows under one heading with narrow dividers, common gutters and consistent number alignment. Let sections size to their content. Reserve prominent surfaces for team identity, a decision or the selected player. Keep metadata near its subject. Permit local table overflow for user-selected columns.
- **Navigation.** Start standard leagues on Overview unless a saved preference specifies a different entry. Use named destinations consistently at each width, including Saved views, which hosts saved lenses. Keep route-specific filters, configurations and actionable context attached to their current destination.
- **Phone.** Start with one focused view, a compact grouped roster and an explicit control to select metrics, sort and switch to a full table. Player detail opens in context. Keep editing and advanced options available through named controls.
- **iPad and desktop.** Use width for comparisons, a selected-player pane where room permits, or configurable table columns. Retain touch-friendly buttons, visible keyboard focus and persistent selection. Let narrow split windows return to a single column with the same controls and labels. These arrangements are Dynasty HQ designs.
- **Detail and return.** Keep the roster available while viewing a player; preserve the relevant team, filters, sort, scroll and focus on return. Label comparisons, historical statistics and actions by name. Retain provider, season and permission explanations where they affect a decision.
- **Scope.** Apply the new visual treatment inside the standard league only. Keep specialized league modes in their existing design and validate the shared entry points independently.
