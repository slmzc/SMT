# Changelog

## [0.7.75] - 2026-12-09

Pool analysis: v3 pool value from the pool's own balances, the factory a pool reports, refused factory searches reported instead of '0 pools found', minutes instead of '0 hours' for close readings

## [0.7.74] - 2026-12-09

Pool analysis follows the cross-chain group you linked: one summary row per network (pools, value, price check, liquidity-token verdict) plus each network's full analysis; networks are read separately and never mixed

## [0.7.73] - 2026-12-09

Pool analysis on the token and Explore token pages: pools found from factory creation events (Uniswap v2/v3, PancakeSwap v2/v3), price read from the pool and compared with the market source, pool value and price gaps, liquidity-token burn/lock holders (v2), liquidity change over 24 hours and trading-health flags from stored readings. See docs/pool-analysis.md

## [0.7.72] - 2026-12-09

App-wide: ordinary internal links and GET filter/search forms no longer reload the browser page; one soft-navigation layer turns them into router moves (shell, scroll position and typed input stay, a thin bar shows while loading). Sign-in, API links, downloads, new-tab links and moves between two Explore addresses keep their full load

## [0.7.71] - 2026-12-08

Token page: price, liquidity, 24h volume and market cap are read again automatically each time the page is opened (keyless market source only, no metadata budget used, at most one reading a minute), and only the changed figures are redrawn

## [0.7.70] - 2026-12-08

Token page: removed the Other networks section and the unlabelled per-network price/liquidity lines (older snapshots from other days that disagreed with the header); price, liquidity, volume and market cap now show one reading with its source and time

## [0.7.69] - 2026-12-08

Explore: tabs (Portfolio, Recent trades, Connected addresses, Transfer history); a network card now filters the coin list to that network instantly, with an All networks card; trades and connections follow the chosen network and redraw alone

## [0.7.68] - 2026-12-08

Every EVM network scanned (41 chains) via one portfolio read; net worth shown opposite the address on wallet profile, Explore and entity pages; Explore chain switch and trade/connection reads redraw only their own section (no page reload)

## [0.7.67] - 2026-12-08

DeBank-style everywhere: one merged all-chain portfolio (Explore, entity, search, wallet profile) with a network icon on every coin; removed chain tabs, explorer/Explore duplicate buttons, name form and Add buttons on saved items; Add this wallet now takes a name

## [0.7.66] - 2026-12-08

DeBank-style portfolio view redesign — chain distribution bar, consolidated holdings table with chain icons on tokens, grand total at top

## [0.7.65] - 2026-12-08

Task #122: Universal wallet profile links — all addresses/contracts across all pages now link to wallet profile (/search or /explore). AddressLink component, updated evm-intel, verified-list, relationship-panel, token-targets-panel, radar/history, relationships, relationships/labels, trending, radar, winners pages.
Task #123: Auto-scan all chain balances on wallet profile open — EVM wallets now scan all 4 chains in parallel with MultiChainBalanceList component showing grand total. Fixed Token Intelligence add-token 'Saving...' forever bug with timeout + router.refresh().
Task #124: App-wide inline refresh — Replaced ReloadForm window.location.reload() with router.refresh() + useTransition spinner. Added LiveRefresh to tokens, wallets, relationships, radar, pools pages. Created SectionRefresh component for manual inline refresh.

## [0.7.64] - 2026-12-08

Bitcoin Entity Page Enhancement + AI Auto-Capture Infrastructure

## [0.7.63] - 2026-12-08

Chain expansion (5→42 chains across app) + Pool Monitor web3→aiohttp rewrite

### Added
- **42 chains across the app** – Token Intelligence, Explore, Cross-chain, Pool Dashboard now support all Alchemy-supported networks (Polygon, Arbitrum, Optimism, Avalanche, Linea, Scroll, zkSync, Gnosis, Mantle, Sonic, Celo, Cronos, Sei, Metis, Mode, Berachain, Ronin, Boba, opBNB, World Chain, Unichain, ApeChain, Astar, Kaia, ZetaChain, X Layer, Soneium, Abstract, BOB, Fraxtal, Flow, Hyperliquid, Lens, Monad, MegaETH, Ink, Zora + existing 5)
- **GenericChainIcon** – auto-generated colored letter badge for chains without custom SVG icons
- **Block explorer URLs** for 26 EVM chains (Etherscan/Basescan/etc families)
- **GeckoTerminal** network IDs for 22 chains, **Alchemy Prices API** network IDs for 11 chains, **GoPlus** chain IDs for 13 chains

### Changed
- **pool_monitor.py** rewritten: removed web3 dependency → pure aiohttp JSON-RPC calls; works on Python 3.12–3.15
- Record<Chain, …> types changed to Partial<Record> where not all chains need entries
- Tests updated for 42-chain CHAINS array

## [0.7.62] - 2026-12-08

Fix: restore wallet Explore page — BTC Analysis moved to /btc-analysis so profile links work again

## [0.7.61] - 2026-12-08

Pool Monitor: dark pool discovery + flash crash detection dashboard with local Python monitor script integration

## [0.7.60] - 2026-12-07

CoinGecko + Alternative.me API switch — replace geo-blocked Bybit/Binance with cloud-friendly free APIs; dashboard redesign with exchange comparison, Fear & Greed Index, volume trends

## [0.7.59] - 2026-12-07

BTC Analysis: Switch from Binance to Bybit V5 public API (fixes HTTP 451 geo-block from US Vercel servers)

## [0.7.58] - 2026-12-07

Switch BTC Analysis from Coinglass to Binance free public API; fix cross-chain occupied-chain filter and auto-remove conflicts

## [0.7.57] - 2026-12-07

BTC Price Analysis Dashboard replacing Explore page, with Coinglass API integration (OI, funding, long/short ratio, liquidations, taker volume, order book depth, composite direction signal); Token Intelligence cross-chain grouping in list view (groupId rows, multi-chain icons, correct unique count); per-network price/liquidity display in token detail page

## [0.7.56] - 2026-12-07

Dashboard modernization — animated hero section with mesh gradient + live metrics, compact status strip, modern quick-nav cards with gradient icons, activity ticker with radar sweep indicator, new CSS animations (floating orbs, border glow, metric tiles), 9 new Tamil translations (1636 total)

## [0.7.55] - 2026-12-07

Cross-chain Manual Linking — add/remove contracts from token detail page

### Added
- **Manual Cross-Chain Linking**: new `CrossChainLinkForm` on token detail page
  - Select network + enter contract address → creates token + links to same group
  - View all linked chain members with chain icons
  - Remove (✕) any sibling from the group
  - Auto-resolves identity in live mode after linking
- **Smart Suggestions**: name-symbol matches shown as 💡 suggestions (not auto-grouped)
  - User reviews and manually confirms with "Link" button or "View" to inspect
  - Warning: "may be different coins" to prevent false positives
- **`linkExistingTokenAction`**: link an already-tracked token to a group by ID
- **`unlinkFromGroupAction`**: remove a token from its cross-chain group

### Changed
- **Auto-detection now conservative**: only `verified` (known stablecoins/majors) and `same-address` (identical EVM contract) auto-group on intake
- `name-symbol` matches no longer auto-group — too unreliable (abandoned contracts, same-name different coins)
- Replaced `TokenGroupCard` with interactive `CrossChainLinkForm` on token detail page
- 10 new Tamil translations (total 1627)

## [0.7.54] - 2026-12-07

AI Feature Integration Infrastructure — provider-agnostic LLM abstraction with 4 AI features

### Added
- **AI Provider Abstraction** (`lib/ai-provider.ts`): supports OpenAI, Anthropic, Ollama, and "none" (disabled) — provider-agnostic factory pattern
- **AI Service Layer** (`lib/ai-service.ts`): feature-specific prompts with safety rails (no "profitable"/"guaranteed"), JSON-only output enforcement
- **4 AI Features** (all disabled by default, enable via `AI_ENABLED=true`):
  - **AI Wallet Analysis**: strategy classification, risk scoring, behavioral observations
  - **AI Name Suggestion**: auto-label wallets based on on-chain behavior with confidence scores
  - **AI Signal Commentary**: confluence assessment and caveats for detected signals
  - **AI Alert Summary**: daily digest with prioritized action items
- **Reusable AI UI Components** (`components/ai-insight-panel.tsx`): AiBadge, AiInsightPanel with loading/error states, feature-specific result displays
- **Server Actions** (`app/ai-actions.ts`): all 4 features follow ActionForm pattern with `ActionState`
- **AI Settings Section** in settings page: configuration guide for AI_PROVIDER, AI_MODEL, AI_BASE_URL env vars
- **Shared AI Types** (`@smia/shared`): AiFeature, AiRequest/Response, feature-specific Input/Result types
- 21 new Tamil translations for AI-related UI strings
- Integration points: wallet detail page, signals page, alerts page

## [0.7.53] - 2026-12-07

Cross-chain Token Unification + Native Chain SVG Icons

### Added
- Cross-chain Token Unification: tokens on multiple networks (e.g., USDC on Solana, Ethereum, Base) auto-grouped as one unified token
  - New token_groups table (migration 0043) with group_id FK on tokens
  - Auto-detection via 3 strategies: verified-coin family, same EVM address, same symbol+name
  - TokenGroupCard shows all chain members with native SVG icons on token detail page
  - Grouped tokens marked with 🔗 badge on tokens list page
- Native SVG chain icons replace letter marks (E, S, B, BN, R) throughout entire app
  - Custom SVG icons for Solana, Ethereum, Base, BNB, Robinhood
  - Applied to chain navigation, wallet pages, token pages, explore, trending, relationships, EVM profiles, cross-chain views

## [0.7.52] - 2026-12-07

Token Screener, Fund Flow Visualization, Cluster Activity Heatmap

## [0.7.51] - 2026-12-07

Custom login page — glassmorphism UI with animated orbs, cookie-based sessions, show/hide password, logout button in sidebar

## [0.7.50] - 2026-12-07

Fix Vercel CI failure — secret variable name leak in client bundle

## [0.7.49] - 2026-12-07

Cluster dashboard redesign + build warnings fix + token intelligence enhancement

## [0.7.48] - 2026-12-06

Webhook Manager: manage Helius webhook addresses from app UI; auto-add new Solana wallets to webhook; sync all wallets button; health card link to webhook page

## [0.7.47] - 2026-12-06

Design modernization: glassmorphism, animations, gradient accents, modern cards, enhanced dark mode, ActionForm conversion complete

## [0.7.47] - 2026-12-06

Design modernization: new indigo/cyan gradient accent palette, glassmorphism sidebar and mobile navigation with frosted-glass blur, smooth entrance animations (fade-in, slide-up, staggered card grids), modern card depth with hover glow effects, gradient primary buttons, animated stat values, enhanced dark mode with deeper colours, modern search box with icon, upgraded toaster notifications, accessibility-safe reduced-motion support. All remaining page forms (alerts, settings, queue, activity, signals) converted to ActionForm/toast pattern — no more page reloads on save.

## [0.7.46] - 2026-12-05

Top position holders cards: newest 5 changes on top (rest folded), positions biggest first with the first 10 shown (rest folded), phone-friendly table; summary tiles and a filter box on the Top position holders page; Bitcoin entity cards show their recent movements on top; forms on both pages (check, add, rename, pause, remove) now work in place with a message and no page change; front page gets a live 'what the followed whales did lately' panel and redraws itself; Top position holders and Bitcoin wallets moved into the everyday menu; '/' focuses the search box; messages appear as short toasts. Fixed: the automatic update timer on Top position holders and Bitcoin wallets restarted itself after every redraw and kept the page busy; it now keeps one steady timer.

## [0.7.45] - 2026-12-05

Top position holders: position changes now sit inside each trader's card; traders with the same name form one entity (one card, all their wallets). Add many wallet addresses at once under one name (Hyperliquid wallets and Bitcoin addresses), and add more addresses to an existing entity from its card.

## [0.7.44] - 2026-12-05

Top position holders and Bitcoin wallets pages now update themselves while open: a Live indicator reads the least recently read traders/wallets when their last reading is older than a set time (Settings, default 5 minutes; 0 = redraw only) and redraws the page; the server limits it to one run at a time and one per minute so open tabs cannot flood a provider.

## [0.7.43] - 2026-12-05

Entity-style cards on top of the Bitcoin and Top position holders pages (name, addresses, total value, portfolio table); perps page renamed to Top position holders with changes grouped per address, named traders first; automatic names for followed traders (leaderboard name or stored labels) with your own name always winning and removable (migration 0042); Bitcoin counterparties that are followed wallets show their name, others can be named in one click.

## [0.7.42] - 2026-12-05

Bitcoin wallets: follow Bitcoin addresses by name and type (whale, institution, exchange, miner, personal), every inflow/outflow per transaction (net of change), 24h/7d/30d flows per type, big movements, balance history (migration 0041), scheduler job, optional Telegram alerts (off by default).

## [0.7.41] - 2026-12-05

Adding a wallet that is already followed names the existing entry (no duplicate, resumes it if paused). Fix: Smart money perps buttons (Check now, add wallet, rename, pause, remove) showed a false 'NEXT_REDIRECT' error; the redirect is no longer treated as a failure.

## [0.7.40] - 2026-12-05

Smart money perps: follows the biggest long/short perpetual positions of Hyperliquid leaderboard traders (and wallets you add and name), tells opened/closed/increased/reduced/flipped/leverage changes, stores positions, events and readings (migration 0040), scheduler job, optional Telegram alerts (off by default).

## [0.7.39] - 2026-12-08

### Added
- **Exchanges and pools in Big holders**: holders are split into 'Exchanges and pools' and 'Other holders'. Names come from stored labels, the token's DEX pool addresses (DexScreener) or the source's tag; each row says which. Automatic names are saved as labels (lowest rank, with evidence and history), so later views show the name instead of the address. A removed name is never put back. Rename or remove a name in place ('edit name'); Settings chooses how many other holders and early buyers to list. Raydium AMM v4 / CPMM vault authorities added to the built-in registry (derived from the documented seeds). Every listed address links to its Explore profile. See docs/holder-names.md.

## [0.7.38] - 2026-12-08

### Added
- **Parts of a token page load by themselves** (Explore token page and saved token page): Early buyers, Big holders, Risk checks and Other networks fill in one by one while the page is already shown, using Suspense streaming; new setting *Settings → Data providers → autoLoadReads* (default on) switches this off. A read that gave nothing is not retried by itself for 10 minutes.
- **Buttons and Search again refresh only their part** (no page reload): Explore swaps the `reads` region from a `live=1` fetch, the saved token page re-renders its region through the router. Falls back to a normal link without JavaScript or on any failure. See docs/live-sections.md.
- Solana token risk checks are saved (snapshot kind `sol_risk`, migration 0039) so automatic loading does not spend calls on every visit.
### Changed
- Demo reads of Big holders and Other networks are remembered by the server process so a refresh behaves like a saved result.

## [0.7.37] - 2026-12-08

### Added
- **Other networks**: for a saved or explored token, finds the same coin on the other supported networks and shows price, liquidity level, 24h volume, a rough $1,000-swap price impact and the price gap between networks. Each row says how it was matched (verified list / same address / same name and symbol / same symbol only / lookalike of a verified coin); only the stronger matches with pools of at least $5,000 enter the comparison. Saved as snapshot kind `cross_chain` (migration 0038) with a capped history of earlier readings. Keyless DexScreener, 2 to 4 calls. See docs/cross-chain.md.
### Fixed
- Big holders: the 'not saved' hint named migration 0033 instead of 0037.

## [0.7.36] - 2026-12-08

### Added
- Big holders: the largest holders of a token (Solana: 20 largest token accounts grouped by owner; EVM chains: GoPlus top 10), read on request and saved (migration `0037_holders_snapshots.sql`).
- Early buyers that are still among the big holders are marked in both lists, with a count and combined share. On saved token pages and Explore.

## [0.7.35] - 2026-12-08

### Changed
- Explore no longer shows the verified-coin list. Verified contracts are used to identify coins while tracing.
- Relationship tracing no longer treats sharing a money coin (verified coins included) as a link.

### Added
- Explore: recently explored addresses (kept in the browser) and a transfer history for wallets, with verified coins identified and other tokens kept apart.

## [0.7.34] - 2026-12-08

### Added
- Trending page: tokens starting to move, already running or falling back on all five chains (GeckoTerminal pool lists), with warnings and links to analyse them.
- A remembered 48-hour list of what was noticed and the prices seen after. Migration `0036_momentum_snapshots.sql`.
- Optional in-page notice, scheduler job "Trend detection", and Telegram trend alerts (all off until switched on; the scheduler starts paused).

## [0.7.33] - 2026-12-08

### Added
- Explore page: open any wallet or token on Solana and the four EVM chains without saving it, and walk from address to address; the path is kept.
- Connected addresses (observed transfers), early buyers and risk checks on demand; results are kept (migration `0035_explore_snapshots.sql`).
- "Explore" buttons on search results and wallet profiles.

### Changed
- Verified money coins (for example PYUSD, EURC) are now also left out of the buy radar, consensus, signal tracking, discovery targets and wallet results.

## [0.7.32] - 2026-12-08

### Added
- Verified coin contracts for Solana, Ethereum, Base, BNB and Robinhood Chain, each with the page it was checked against and marked native, wrapped, bridged or pegged (`docs/verified-coins.md`).
- A ✓ mark beside verified coins, and a verified list when searching a coin by name.

### Changed
- Verified coins no longer count as investments in cluster coins and winner results. Trade reading is unchanged.
- The look-alike mark also covers PYUSD, EURC and USDbC.

## [0.7.31] - 2026-12-08

### Added
- GeckoTerminal and Alchemy Prices as fallbacks to DexScreener, with the source shown beside EVM prices.
- GoPlus risk report on EVM token pages. Migration `0034_goplus_snapshots.sql`.
- Settings → Data providers: switch each service on or off.

### Limitations
- Not verified against live GeckoTerminal, Alchemy Prices or GoPlus. GeckoTerminal has a low keyless request limit.
- Prices from Alchemy have no liquidity figure and are not added to totals.

## [0.7.30] - 2026-12-08

### Added
- Clusters: every cluster lists the coins it is connected to (icon, name, chain, how many members won, bought early, created, traded or moved it) and the coins work as a filter.
- Winning Wallets: EVM winners per chain (Ethereum, Base, BNB, Robinhood), chain filter, winner map and sorting.

### Fixed
- An EVM wallet that lost more of the chain coin than it won is graded as a net loss.

### Limitations
- EVM winners need stored trade history. Main-wallet grouping and teams on that page remain Solana only.
- Wallet histories for cluster coins are read for the first 12 clusters. Not verified against live providers.

## [0.7.29] - 2026-12-08

### Fixed
- EVM token icons were not shown; names and icons are now looked up, stored per chain and drawn in holdings, search, token and activity lists.
- Early buyers were searched again on every visit. The result is now saved and shown with its read time; "Search again" reads anew. Migration `0033_analysis_snapshots.sql`.
- "At a glance", the token page and the token list showed EVM contract addresses only.
- Trades paid in ETH or BNB were never judged as winner or loss.

### Added
- Token Intelligence and Winning Wallets lists show each token with its icon, symbol, name, chain mark and chain name; the winner map draws token icons. The chain marks are the app's own letter marks, not official logos.
- Wallet profile page for EVM addresses: holdings, results by token, realized result chart, connection map, trade timeline, trading hours, tags and notes.

### Limitations
- Not verified against live Alchemy, DexScreener or Supabase. Some tokens have no icon anywhere.
- EVM profiles do not group main and side wallets. Signal results, automatic discovery, campaigns, backtesting, Winners page and ENS remain Solana only.

## [0.7.28] - 2026-12-08

### Fixed
- EVM wallet holdings showed contract addresses only: tokens now carry symbol, name (with an on-chain fallback), amount and estimated USD value; priced tokens are listed first.

### Added
- Robinhood Chain (chain ID 4663) everywhere chains are offered. Migration `0032_robinhood_chain.sql`; optional `ALCHEMY_API_KEY_ROBINHOOD`.
- EVM relationship tracing, flow graph, relationship explorer per chain and per-chain clusters.
- EVM trade timeline, unrealized PnL, activity status and a buy radar for followed EVM wallets.
- Telegram EVM messages say when other followed wallets bought the same token (only while alerts are ON).

### Limitations
- Still Solana only: entity profile page, signal results, automatic discovery, campaigns, backtesting, Winners page. See `docs/evm-chains.md`.
- Not verified against live Alchemy, DexScreener, Robinhood Chain, Supabase or Telegram.

## [0.7.27] - 2026-12-02

### Added (Ethereum, Base, BNB: basic versions)
- Contract checks on the token page: owner, proxy slot, mint and pause selectors. Observed facts, not a honeypot test or safety verdict.
- Early buyers on demand (first transfers, up to 20), first mint receiver, shared first funder of early buyers, and a result check for the first five buyers.
- Money trail on the wallet page: first funding and native-coin counterparties.
- Monitoring of followed wallets (three per scheduled run), shown on Live Activity, with Telegram messages only while alerts are ON.

### Added (corrections)
- "Edit or remove" on wallet and token pages: save the correct address/chain, or delete the entry after confirming.

### Fixed
- Token decimals: EVM decimals are now stored by Refresh research; when the key or daily budget is unavailable, supply and decimals are read from a public RPC. The unresolved-details notice explains what to do.

### Limitations
- Radar signals, entity graph and automatic discovery remain Solana only. No database migration in this release.

## [0.7.26] - 2026-12-02

### Added
- Searching a 0x address shows, per EVM chain, the token market or the wallet balances, with add buttons.
- EVM wallet balances; EVM token total supply and decimals; Ethereum and Base in the add-token form.

### Fixed
- BNB market data was never matched (DexScreener names the chain `bsc`).
- EVM token pages no longer offer buyer analysis that can only be refused.

## [0.7.25] - 2026-12-02

### Added
- Ethereum, Base and BNB Smart Chain wallets: add them and refresh trade history through Alchemy (one server-only key per chain).
- Native-coin (ETH / BNB) results, kept apart from SOL and USD; explorer links per chain.
- Migration `0031_evm_trades.sql`.

### Limitations
- Written from provider documentation, not tested against the live Alchemy service. See `docs/evm-chains.md`.

## [0.7.24] - 2026-12-02
### Added
- Profile page: identity header with follow / watch / refresh / explorer buttons, section menu, win-loss bar, realized result over time, cost per holding, money sources and funded wallets, exchange clue, created tokens, recent trades, tags, notes and how it was found.
### Changed
- Theme and language buttons are small round icons.
### Fixed
- Buttons on the profile page could save without redrawing the page; they now reload it.
### Known limitations
- Holdings, prices and history refresh are not verified against live providers.
- Trade history refresh covers the main wallet only. Scores and lifecycle stay on the wallet page ("Manage").

## [0.7.23] - 2026-12-02
### Changed
- The menu shows 8 everyday pages; the other 8 are under "Advanced" (it opens by itself when one of them is showing).
- Folded away, not removed: wallet scores/qualification/history, token provider snapshots, the earlier seed-wallet campaigns.
- The add-wallet and add-token forms offer Solana only. Existing records of other chains are kept and can still be filtered; EVM addresses can still be added from Search.

## [0.7.22] - 2026-12-02
### Added
- Profile page `/entity/[address]`: a wallet, or a likely main wallet with the wallets it paid, with a name, holdings, value, results, counterparties, trade timeline and trading hours.
- Expandable connection map with minimum-SOL and time filters.
- Early-buyer clues on the token page: creator money links, same second, same size, same funder, same trading hours.
- Wallet signal records are compared with all signals (exact binomial test, at least 10 measured tokens).
- Tamil for most fixed text on the remaining pages.
### Fixed
- Since 0.7.20 an unknown address answered "500 Internal Server Error" instead of "not found".
### Known limitations
- Sentences built with numbers or names, many server messages and errors, and some tooltips are still English.
- The expandable map has no token filter (stored money links carry no token).
- Profile holdings read at most 4 wallets and price at most 30 tokens; unpriced tokens are not in the total.
- Not verified against live providers.

## [0.7.21] - 2026-12-02
### Changed
- The language switch is now a small button beside the light/dark button (and in the mobile header).

## [0.7.20] - 2026-12-02
### Added
- English / தமிழ் switch (remembered in the browser). Phase 1: menu, front page, Alerts page. Tamil keeps terms such as wallet, token and market cap in English.
- Telegram message language, chosen on the Alerts page.

### Known limitations
- Other pages, some tooltips, the project-progress section and some provider messages are still English.

## [0.7.19] - 2026-12-02
### Added
- Telegram alerts (buys, sells, tokens moved), OFF until switched on at `/alerts`; test message button; thresholds in Settings.
- Signal Results page: each radar signal with its price after 1 h, 24 h and 7 d, and per-wallet hit counts. Migration 0030.
- "Selling and moving out" panel and "Is it watching by itself?" status card on the front page.
- Market cap at first buy (estimate) on the radar and early-buyer table; current market cap on the token page.
- Token risk warnings on radar cards; fast-bot marks and filters (radar, winners).
- Possible link through a marked exchange on the wallet page (weak clue).

### Known limitations
- Nothing here is verified against live Telegram, Helius, DexScreener or Supabase. See `docs/alerts.md`.

## [0.7.18] - 2026-12-02
### Fixed
- Winning Wallets: the list under "Who won on what" now runs from the largest gain to the smallest. Boxes with equal win counts are ordered by biggest gain, and the wallets paid by a main wallet by amount.

## [0.7.17] - 2026-12-02
### Added
- Main wallet search now goes up to 3 steps back. Token analysis reads the pass-through wallets behind buyers (only wallets that do not trade are stepped over; an earlier payment must cover at least 80% of what was passed on).
- Activity state per wallet (active, gone quiet, not checked lately), judged against its own trading rhythm and only up to when its history was read.
- "Find where it moved and follow": follows a quiet wallet's money forwards (up to 3 steps, at most 8 wallets) and follows the likely new wallets.
- Total supply on the token page, the token list and the search preview (one cached request per 100 mints).

### Changed
- Winning Wallets lists run from largest to smallest, with a choice of SOL gained, tokens won or % gain.
- Token details are at the top of the token page.
- Token analysis can use up to 4 extra provider calls per buyer for money paths.

## [0.7.16] - 2026-12-02
### Added
- Main wallet detection: who paid each buying wallet before it bought (SOL transfers, at least 0.3 SOL, 7 days back; one extra hop through a wallet that does not trade; exchanges and services are skipped).
- A main wallet and the wallets it paid are judged as one trader. Proof levels: repeated and mostly right, repeated, one win (may be luck), losing, none.
- "Watch as main wallet": new wallets it pays are followed automatically (monitor run, and Helius webhook when TRANSFER pushes are enabled) and their buys since the payment are read.
- Main wallet views on the Token, Winning Wallets and Wallet pages; Radar shows the paying main wallet and counts wallets of one main once.

### Changed
- "Follow all winning wallets" is now "Follow wallets with 2+ wins".
- Radar marks: filled star for wins on two or more tokens, open star for a single win.
- Helius webhook instructions: enable SWAP and TRANSFER.

### Fixed
- Planned-module pages (for example Backtesting) could show "Not found" after pressing a button that refreshed the app.

## [0.7.15] - 2026-12-02

### Sri Lanka time, token creators and interactive visuals

- Every date and time on screen is Sri Lanka time (GMT+5:30) as `DD/MM/YYYY | hh:mm am`. Stored data, CSV exports and budget days stay in UTC.
- The likely creator (dev) of an analyzed token is identified from its first transaction, kept apart from buyers, marked DEV across the app, and shown with its trades, direct money to early buyers and other tokens. Inference, not proof.
- Connection maps: drag, zoom, full screen, search, link filters, minimum amount, time replay, dates on every link. New buy/sell timelines, radar step charts, sortable buyer table, filterable winner map, live redraw.
- No database migration and no new environment variables. Creator detection is NOT verified against the live provider.

## [0.7.14] - 2026-12-02

### Solana names and the buy radar

- `.sns` and typed `.sol` names work in search, "add wallet" and a new bulk import (50 lines). A wallet's own name is detected and saved. Old `.sol` names are looked up as `.sns`, and the app says so.
- Front page "buy radar": tokens that followed wallets are buying in the last 1h / 6h / 24h, alone or together, with money-linked wallets counted once and later sells shown.
- Fixed: "Add and follow" (introduced in 0.7.13) did not start monitoring; only automatically Qualified/Elite wallets were checked. Followed wallets are now checked too.
- Optional `POST /api/webhooks/helius` for pushed trades (`SMIA_WEBHOOK_SECRET`). Optional `SNS_PROXY_URL`. No database migration.
- NOT verified against the live name service or Helius webhook.

## [0.7.13] - 2026-12-02

- Search looks an address up as soon as it is pasted, and shows live details for addresses not saved yet (token market figures; wallet balance, holdings and recent swaps).
- "Add" buttons on search results save directly and open the saved page.
- Winning wallets: team detection from several clues (direct money, shared funder or collector, repeated co-buying, same size), a record grade per wallet, and "Where to look next" token suggestions.
- No database migration and no new environment variables.

## [0.7.12] - 2026-12-02

### Early buyers, winning wallets and connection maps

- Fixed "early buyers never appear": a button on the token page (started automatically after adding a Solana token) reads the mint's first transactions oldest-first, without needing the qualification queue. Buys without a provider swap summary are now read from balance changes.
- Each buyer's trades and money transfers are loaded in bounded steps; results per token, winners saved with the tokens they won on (new `/winners` page and tag `token-winner`).
- Bubble map of connections on the token page and on each cluster, with reasons in words and tokens members share. Clusters are rebuilt after an analysis.
- Demo mode shows the whole flow with synthetic data. No migration. Oldest-first paging and balance parsing are NOT verified against the live provider.

## [0.7.11] - 2026-12-02

### Easier to use: token names, connection picture, search

- Token symbol, name and logo are looked up automatically (token registry, DexScreener, then Helius) and cached. Used in trades, positions, live activity, signals, campaigns, relationship evidence and token targets. Names are unverified: the address stays available and look-alikes of SOL/USDC/USDT are flagged.
- Connection picture (money in, money out, weaker shared links) on the wallet page and `/relationships`, with plain-language explanations.
- Global search (`/search`), simpler home page, "At a glance" summary on wallet pages.
- Fixed: the scheduler could starve low-priority jobs when ticks were rare; due jobs now run longest-waiting first.
- Migration **0029**. Not verified against live services.

## [0.7.10] - 2026-12-02

### SMR-M14 completed: scheduler and operator settings

- One persisted scheduler for ten jobs: lease, backoff, suspension, per-job intervals and call quotas, maintenance window, run log. Starts paused. `/queue`, `POST /api/jobs/tick`.
- `/settings`: budget, scheduler, monitoring, extraction, qualification and consensus values, with append-only history.
- Automatic token screening and queueing; scheduled relationship tracing, cluster rebuild and re-evaluation.
- Fixed: token metadata and risk RPC calls were not counted against the daily cap; automated extraction ignored the automation share; `/api/wallets/reevaluate` never reached wallets beyond the first 100.
- Added `deploy/scheduler.example.yml` and `docs/scheduler.md`. Migration **0028**. Not verified against live services.

## [0.7.9] - 2026-12-02

### SMR-M13 completed: consensus and token signals

- Independent Qualified/Elite buyers per token in a 6 h window; one vote per cluster; repeated buys count once.
- Level, confidence, data completeness, token screen, net amounts and full wallet evidence; expiry, withdrawal and cooldown.
- `/signals` page and `POST /api/signals/tick`. No provider calls, no notifications.
- Migration **0027**. Not verified against live Supabase.

## [0.7.8] - 2026-12-02

### SMR-M9 completed: reverse discovery from historical winner tokens

- Backtracking campaigns: user-selected source tokens (max 10) -> early buyers -> each repeat buyer's other trades -> SMR-M7 gates.
- Bounded (tokens, wallets, pages, campaign API budget, daily budget) and resumable (state saved per step, run lease).
- Evidence per wallet links source token, first-buy time and transaction signature.
- Pages `/campaigns` and `/campaigns/[id]`; `POST /api/campaigns/tick` (cron secret) resumes one paused campaign.
- Migration **0026**. Seed-wallet campaigns from 0016 are kept unchanged.
- Not verified against live Supabase or live Helius.

## [0.7.7] - 2026-12-02

### SMR-M12 completed: live activity monitoring of Qualified / Elite wallets

- **Bounded polling monitor** (`packages/shared/src/wallet-monitor.ts`, pure rules + a service over repository interfaces): Elite = priority tier (5 min), Qualified = standard (15 min), Emerging/Watch = optional low tier (off by default, 6 h). Per run: at most N wallets (default 10), one provider page per wallet, longest-unpolled first, Elite before Qualified. A newly seen wallet is *enrolled* without a provider call: monitoring starts then, earlier swaps are history, never "live activity".
- **Events:** new swaps become buy/sell events with token, amounts, SOL/USD leg ("unpriced" for token-for-token), DEX source, swap time and detection time. Unique per (wallet, signature, token, side) so repeated reads never duplicate; a 30 min overlap before the watermark keeps late-indexed swaps. Transfers are not events.
- **Visible problems:** provider errors back a wallet off (5 min doubling to 6 h) and suspend it after repeated failures until a person retries; rate limits stop the run without blaming the wallet; gaps (page stops short of the watermark, event cap exceeded, partial page under a rate limit) are counted on the wallet and the run; error text is redacted. The feed marks events detected later than twice the tier interval as `late`.
- **Budget and controls:** calls are reserved from the daily budget before each request (tick = automation share, manual = whole cap) and unused calls are handed back; monitoring starts **paused**; Start/Pause, Run now, per-wallet Mute/Unmute/Retry. `POST /api/monitor/tick` (cron secret; excluded from the Basic-auth middleware like the discovery tick). New env: `SMR_MONITOR_*` (see `.env.example`, `docs/monitoring.md`).
- **Migration 0025:** `wallet_monitor_control`, `wallet_monitor_state`, `wallet_activity_events`, `wallet_monitor_runs` (RLS deny-by-default). Next free migration: 0026.
- **UI:** `/activity` (Live Activity) with control, status cards, filtered feed, wallets needing attention, recent runs. Overview tracker: M12 is `done`.
- **Interface change:** `WalletLifecycleRepository` gains `listByStates(states, limit)` (memory and Supabase implementers updated; there were no others).
- Tests: 31 shared tests (tiers, config, due selection, detection, run behaviour with a fake provider including budget, backoff, suspension, rate limit, gaps, demotion, mute), 6 SQL tests on PGlite for 0025, 6 web tests (view helpers, env parsing).
- Limits: polling (an event is seen up to one interval late); one page per poll means a very active wallet can leave a recorded gap; no running position balance (individual buys/sells only); no streaming, no consensus (M13), no notifications (M16); events are not pruned automatically; Helius paging/shapes and the Supabase adapter / migration 0025 are not verified against live services. See `docs/monitoring.md`.

## [0.7.6] - 2026-12-02

### SMR-M10 completed: versioned, reproducible clusters with confirm/dismiss feedback

- **Reproducible clusters:** a cluster now has a stable **key** (hash of chain + sorted members). The same edges and parameters always give the same clusters, member order and keys (the old `cluster-N` ids depended on discovery order). The same edge reported by both endpoints is counted once (the old evidence `edgeCount` double-counted). Evidence now includes edge kinds, evidence records and min/avg edge confidence. Invalid parameters fall back to the defaults instead of throwing. Algorithm version `cluster-2`.
- **Versioned runs (migration 0024):** every rebuild is saved as a new numbered run (`wallet_cluster_runs`: version, algorithm, params, edge/wallet/cluster counts). The old "delete all clusters, then insert" rebuild is gone: earlier runs are kept (newest 20 per chain), a rebuild shows what changed against the previous run (unchanged / changed / new / gone), and a rebuild that fails half-way never replaces the last good run (`building` -> `complete`). Existing clusters become run 0 (`cluster-1`) by an idempotent backfill. `wallet_clusters` gains `run_id`, `cluster_key` and `member_addresses` (members that are not rows in `wallets` are no longer lost, so keys can always be recomputed).
- **Confirm / dismiss feedback:** `wallet_cluster_feedback` is append-only (trigger blocks update/delete), needs an audit note of 10-500 characters, and keeps the reviewed member list so a decision outlives pruned runs. A decision applies only to the exact member set: if members change the cluster is shown as "Changed since review" and the old decision is not applied. Dismissed clusters are hidden by default and left out of the Overview/Radar counts; nothing is deleted. The server reads members from the stored cluster, never from the browser.
- **UI:** `/clusters` shows the run (version, algorithm, parameters, time), an evidence line, review badge and last decision per cluster, a review form, "show dismissed", version history and recent decisions. Rebuild reports what changed.
- **Interface change:** `ClusterRepository.replaceClusters` is replaced by `saveRun`, `latestRun`, `listRuns`, `recordFeedback`, `listFeedback`; `listClusters(chain?, { includeDismissed })` returns the newest complete run. `WalletCluster`/`StoredCluster` gain `key`. Both repositories (memory, Supabase) were updated; there were no other implementers.
- Tests: 38 new shared tests (identity, determinism, diff, validation, review state, memory repository incl. pruning and chain isolation), 6 SQL tests on PGlite (including the backfill of legacy clusters applied twice), 5 web tests. SQL testing found and fixed one real defect: ordering decisions by timestamp is unreliable when two decisions share a timestamp, so they are ordered by an identity sequence.
- **Apply migration 0024.** Next free migration: 0025.
- Limits: list/table view only (no interactive graph), no synchronized-entry signal, decisions are cluster-level, a rebuild still reads at most 200 wallets x 50 relationships, no settings UI for the thresholds, run saving is not one transaction, Supabase adapter not run against a live project. See `docs/clusters.md`.

## [0.7.5] - 2026-12-02

### SMR-M11 completed: entity labels with provenance, CSV/JSON import, conflicts, export (+ CI fixes)

- **Label tables (migration 0023):** `entity_labels` (one row per chain + address + source + source id: category, label, aliases, entity name, source class, confidence, observed date, evidence, licence note, status) and append-only `entity_label_history` (before/after JSON, actor, note; DB trigger blocks edits; a retraction/restore needs a note of at least 10 characters). `known_entities` is unchanged. Next free migration: 0024.
- **A label is a claim, not a fact.** Nothing is overwritten by a weaker source: every source keeps its own row and the effective label is resolved at read time by source rank (built-in > registry > manual > import > external), then confidence, then date. Conflicts (different category, or no shared name/alias/entity) are shown with both sides. Same-rank confident labels with different infrastructure categories are *contested*: no label is applied until a person retracts one.
- **What a label can affect:** only confident (>= 0.6) infrastructure labels (exchange, bridge, router, lp, treasury, faucet, service) for addresses the registry does not know are added to the known-entity index (which suppresses addresses from discovery and clusters). Individuals, funds, market makers, teams and other are display-only. `listKnownEntities` (memory and Supabase) merges them; a missing table or any label error falls back to the registry, so SMIA keeps working without migration 0023.
- **Import (CSV or JSON, preview first):** address validated with the chain (no chain guessing), category/confidence/date/length checks, control characters rejected, duplicates in the file rejected with row numbers, max 2000 rows / 1 MB (refused, never cut), a retracted label is never re-activated by an import, an import cannot raise its own source class. CSV export guards spreadsheet formulas; the import removes the guard so exports round-trip.
- **Optional external sources:** `ExternalLabelSource` + `refreshExternalLabels` (isolated per adapter, no adapter = skipped, never an error). No vendor adapter ships (access, terms and licences differ per source; nothing assumes bulk access) and there is no refresh button until an adapter is configured.
- **UI/API:** `/relationships/labels` (import with preview, conflicts, all labels with source/date/confidence/evidence/licence, retract/restore with audit note, entity-linked addresses, recent changes) and `/api/labels/export?format=csv|json[&all=1]`. Linked from the Relationship Explorer.
- **CI fixes:** `packages/shared/tests/backtest.test.ts` no longer casts a `readonly` array to a mutable type (TS2352, three places). `.gitleaks.toml` (extends the default rules) allowlists only test fixtures and `token-settings-form.ts` that `generic-api-key` flagged as false positives (8 findings, no real secret).
- Tests: `entity-labels.test.ts` (29) and `entity-labels-repository.test.ts` (5) pass through a local vitest shim and strict `tsc` is clean for the shared module and both test files; SQL tests for 0023 were added but NOT run here (no PGlite), and the web code (page, actions, forms, Supabase adapter, export route), lint, `next build` were NOT type-checked or run (no network, no `node_modules`). Run `npm ci && npm run ci` and apply migration **0023**.
- Limits: label writes are two requests (history first, then labels), not one transaction; a re-run after a failure repeats history entries. The import sets the source name from the form (a `source` column in a file is ignored). Everything touching Supabase is unverified against a live project.

## [0.7.4] - 2026-12-02

### SMR-M5 completed: resumable early-buyer extraction + per-buy price

- **Mid-scan cursor resume:** a scan that stops early (per-run page cap, HTTP 429, network/provider error) no longer starts over. The provider returns `nextCursor` (the Helius `before` signature of the next OLDER page; new optional `before` on `fetchTokenSwapHistory`), `scanToken` accepts `resumeCursor`, and progress is persisted per token in `token_extraction_progress` (migration **0022**). States: `in_progress` (cursor saved), `complete` (provider confirmed the start of history = launch reached), `capped` (total page limit, or the provider page could not be continued; launch NOT reached), `failed` (repeated no-progress runs; parked, never retried silently).
- **Bounded and provider-friendly:** pages per run (`SMR_EXTRACTION_MAX_PAGES_PER_RUN`, default = the scan's per-run API cap), pages per token across all runs (`SMR_EXTRACTION_MAX_PAGES_TOTAL`, default 30) and parked-after N no-progress runs (`SMR_EXTRACTION_MAX_FAILURES`, default 3). The daily API budget, cooldown and disabled-target rules still live in `scanToken`; a budget refusal makes no provider call and does not count as a failed run.
- **Re-ranking across runs:** later runs fetch OLDER history, so after every run all stored buyers of the token are re-ranked chronologically and top-N / time window are re-applied to the combined set (`planEarlyBuyerReconcile`, pure; the window is anchored to the earliest activity seen across runs). Out-of-bounds rows are removed and counted (logged), never hidden. When launch is reached every stored row is marked `launch_reached`.
- **Queue integration:** "Extract next" claims the next queued token (priority-first, unchanged); if the queue is empty it continues the least recently updated `in_progress` extraction. A queued token whose extraction is still `in_progress` resumes; a finished one is re-extracted from the newest transaction. The queue item is done for each run; progress lives in `token_extraction_progress`.
- **Per-buy price:** `token_early_buyers.price_per_token` = quote amount / token amount of that swap, in the stored quote kind (SOL or USD, never mixed). It is CALCULATED from the swap legs, not a market quote; null for unpriced (OTHER) quotes or missing amounts. A row stored before 0022 gets its price back-filled only when re-extraction sees the same transaction. Token page shows the price column and the extraction progress line.
- Tests: `early-buyer-resume.test.ts` (price derivation, merge back-fill, reconcile plan, progress state machine, and end-to-end resume across three runs with a paging fake provider: cursor handoff, no refetch, displacement by older buyers, top-N and window across runs, rate limit, provider error, budget refusal, page cap, re-extraction idempotence), env-limit tests, SQL tests for 0022. Tracker: M5 is now `done`; Overview pipeline cards for M4/M5 now match the tracker.
- Verified here: all 559 shared tests that do not need PGlite pass through a local vitest shim, and the shared package passes strict `tsc`. NOT run here (no network, no `node_modules`): the real vitest/PGlite suite (including the new 0022 SQL tests, never executed), the web tests, `next build`, lint. Run `npm ci && npm run ci` and apply migration **0022** before deploying. Next free migration: 0023.
- Limits: Helius cursor paging (`before`) and response shapes are fixture-tested only; `high_frequency` tagging is a per-run heuristic (computed on each run's batch); wallet candidates ingested by the existing token-scan sources use batch-relative ranks in hints (the early-buyer table is the authoritative ranking); `price_per_token` is not a market price.

## [0.7.3] - 2026-12-02

### SMR-M4 completed: sellability proxy, unique buyers, thresholds UI, priority-first queue

- **`token-qual-4`:** new checks, all PASS/FAIL/UNKNOWN with evidence and never "safe by default". *Sellability proxy* from DexScreener 24h buy/sell **transaction counts** (zero sells with enough buys = FAIL; too few buys or missing counts = unknown; very low sell/buy ratio = needs review). *Unique buyers* (opt-in, `minUniqueBuyers`; unknown until early buyers are extracted). *Volume quality* (opt-in, `maxVolumeToLiquidityRatio`). Legacy callers that do not pass the new inputs get no new checks.
- **Thresholds UI:** "Token qualification rules" form on `/radar/settings`. Blank = default; only differing values are stored; cross-field validation (e.g. fail liquidity <= minimum, top-10 warn <= fail); every save is audited (`token_qualification_settings_history`, append-only). Evaluation, tiers and queueing read the stored settings.
- **Priority-first queue:** `token_candidate_queue.priority` (priority tier = 2, investigate = 1). `claim_next_token_queue_item` orders by priority then age; re-enqueue never lowers priority and never duplicates. Ordering only, not a quality score. Qualification gate is unchanged: only effective PASS (computed or audit-noted override) is queued.
- **Migration `0021_token_queue_priority_and_settings.sql`** (apply on live databases; it replaces `enqueue_qualified_token` and `claim_next_token_queue_item`). Next free migration: 0022.
- Tests: new checks, settings validation/storage, queue ordering (memory), form parsing, DexScreener txns mapping, SQL for 0021. Verified here: shared/web-form tests through a vitest shim, and the whole migration chain 0001-0021 plus the 0021 queue/settings behaviour on a real PostgreSQL 16. Not run: full `npm run ci` (no network), PGlite suite, Next build. Run `npm ci && npm run ci` before deploying.
- Limits: sellability is a proxy, not a sell simulation; DexScreener fields are fixture-tested only; the sellability check can make previously "pass" tokens "unknown" until their research is refreshed (old snapshots lack buy/sell counts).

## [0.7.2] - 2026-12-02

### SMR-M1 completed: provider runtime, balances, labels, health panel

- **Provider runtime** (`packages/shared/src/provider-runtime.ts`, pure and tested): TTL cache (`SMR_CACHE_TTL_SECONDS`, `SMR_CACHE_MAX_ENTRIES` are now actually enforced), per-provider rolling-minute request limit (`SMR_PROVIDER_MAX_RPM`, default 120), per-call timeout (`SMR_PROVIDER_TIMEOUT_MS`, default 10000), request accounting (calls, errors, rate limits, cache hits, latency, last error) and secret redaction of every recorded error. Failures surface as `ProviderError` and never crash callers.
- **Adapters:** `HeliusBalanceProvider` (SOL via `getBalance`, SPL tokens via `getTokenAccountsByOwner`) and `KnownEntityLabelProvider` (label provider is no longer a stub; built-in program constants = confidence 1, user entries 0.6). `SMR_LABEL_PROVIDER` now accepts `auto|builtin|none` (default `auto`).
- **Registry** (`apps/web/src/lib/provider-registry.ts`): the single place that maps settings to guarded adapters; token research now uses it, so a vendor can be swapped without touching scoring/discovery.
- **Health panel:** new `/providers` page and a panel at the top of `/radar/settings` (status per capability, calls/errors, cache hits, daily budget, limits). `/api/health` returns the same report without free-text errors. "Not yet called" is shown as unknown, never as healthy.
- Tests: `provider-runtime.test.ts`, `helius-balance.test.ts`, `provider-registry.test.ts`, extended `env.test.ts`. No database migration. Not run here: full `npm run ci` (no network, no `node_modules`); shared runtime and balance tests were executed through a small vitest shim with strict `tsc`. Run `npm ci && npm run ci` before deploying.

## [0.7.1] - 2026-12-01

### SMR-M17 / SMR-M18 partial progress (docs + pure harness; milestones remain "partial")

- **M17:** `packages/shared/src/backtest.ts` — reproducible backtest harness: `runWalletBacktest` (scorer only receives observations with `ts <= asOf`; outcomes judged in `(asOf, asOf + horizon]`), precision, coverage, `qualificationStability`, `dataQuality` (duplicates, missing wallet, bad timestamps), `assertNoLookAhead`, `formatBacktestReport` (always prints caveats: survivorship, caller-supplied ground truth, small samples). Tests in `tests/backtest.test.ts`. Not wired to stored data or a UI; score weights untouched.
- **M18:** `docs/runbook.md` (scheduled endpoints as the worker, secrets, operator tasks, troubleshooting, rollback, smoke test) and `docs/backup-restore.md` (migrations, backups, restore, retention). `docs/deployment.md` links to both.
- Tracker gaps for M17/M18 updated. No database migration. Not run here: full `npm run ci` (dependencies could not be installed offline); the new module was checked with strict `tsc` and its tests executed through an esbuild/assert shim — run `npm ci && npm run ci` before deploying.

## [0.7.0] - 2026-12-01

### SMR-M7: Smart Money score v2 hardening & qualification lifecycle

- **Configurable score v2** (`score-2`): component weights, sample-size gates and single-win limits are now a validated `ScoreV2Config` (`resolveScoreV2Config`). Weights must sum to 100; unknown keys and out-of-range values throw. Optional server override via `SMR_SCORE_V2_CONFIG` (JSON); a bad value is logged and the spec defaults are used. Defaults are unchanged (25/20/15/10/10/10/5/5).
- **Single-win guard:** when one winning position supplies > 50% of positive realized profit, Elite is blocked; > 75% also blocks Qualified. Unknown concentration applies no cap and is reported (`win_concentration_unknown`). Results now carry `reasonCodes` and `sampleResults`, and the wallet page shows them.
- **Lifecycle (spec states):** Discovered, Investigating, Emerging, Qualified, Elite, Watch, Rejected, Excluded (`wallet-lifecycle.ts`). Automation moves at most one rung per evaluation, needs the score-v2 tier cap and a minimum confidence for Qualified/Elite, and uses **hysteresis** (default 8 points) so a wallet near a threshold does not oscillate. Evidence gates (tier cap, confidence) demote immediately. Automatic rejection needs a score below 20 with at least 10 completed outcomes. `Rejected` and `Excluded` are never changed by automation.
- **Manual override with audit trail:** user action + note of at least 10 characters; the state is pinned (automation skips it) until the override is cleared, which is also recorded. History is append-only.
- **Migration `0020_wallet_lifecycle.sql`:** `wallet_lifecycle` (state, pinned) and `wallet_lifecycle_history` (actor, reason code, note, score snapshot) with CHECK constraints (manual rows need a user actor and note), an append-only trigger and RLS. Apply 0020 on live databases.
- **Wiring:** "Qualification lifecycle" panel on the wallet page (state, pinned badge, history, override/clear forms, Re-evaluate button); manual re-evaluation and the scheduled `POST /api/wallets/reevaluate` now share `reevaluateWallet` (score history + lifecycle). The route reports `lifecycleChanged`.
- Tests: lifecycle rules (ladder, hysteresis, gates, rejection, pinning, history order), config validation, single-win guard, SQL constraints for 0020.
- Not covered / known limitations: lifecycle thresholds are code defaults (no settings UI); `wallets.status` (active/archived/excluded) is a separate flag and is not synchronised with the lifecycle state; Supabase writes for a state change are two requests (history first, then state), not one transaction; everything depends on estimated PnL and is unverified against live Helius/Supabase.

## [0.6.4] - 2026-12-01

### SMR-M5: early-buyer observations

- New table `token_early_buyers` (migration `0019`): one row per (token, wallet) with first-buy time, tx signature, token/quote amount, quote kind, DEX source, provider, `launch_reached`, rank and tag. Evidence only — wallets are not scored or qualified here.
- Pure `extractEarlyBuyerObservations`: first buy per wallet in chronological order, **bounded** by configurable top-N (default 20, max 100; `SMR_EARLY_BUYER_TOP_N`) and optional time window (`SMR_EARLY_BUYER_WINDOW_MINUTES`, 0 = off). Dropped buyers are counted, not hidden.
- **Pool/program/router/exchange tagging:** addresses in the known-entity registry (built-ins + user entries) are stored tagged and excluded from ranking; high-frequency addresses are tagged `high_frequency` and labelled as a heuristic. Nothing is guessed.
- **Dedup / re-runs:** repeated extraction is idempotent; buy evidence is only replaced by an EARLIER first buy, classification is refreshed.
- Queue extraction now persists observations through a new `onNormalized` hook in `scanToken`; token page shows the early-buyer list with tx links, tags and a "launch not reached" warning.
- Partial scans are labelled "Earliest observed (launch not reached)".
- Not covered: mid-scan cursor resume (a failed scan is retried by the queue; writes are idempotent), price per buy (not provided by the swap normalizer), pool tagging beyond the registry.

## [0.6.3] - 2026-12-01

### SMR-M4 completion: market-cap, age rules and tiers

- Qualification is now `token-qual-3`: configurable **market-cap range** and **best-pair age** checks (age is a proxy: the token may be older than its best DexScreener pair). Out-of-range, too-new or missing evidence is UNKNOWN, never PASS. Checks apply only once a market snapshot exists.
- Market snapshots now carry `pairCreatedAt` (stored in snapshot metadata; older snapshots lack it, so re-run research to evaluate age).
- New **tiers** (`deriveTokenTier`): reject (FAIL), review (UNKNOWN), investigate (PASS), priority (PASS + liquidity and volume above priority thresholds). Shown on the token page; a queue-ordering hint, not a score.
- Still missing in M4: honeypot/sellability check, unique-buyer rule, settings UI for the new thresholds (defaults live in `tokenQualificationDefaults`), priority-first queue ordering.

## [0.6.2] - 2026-12-01

### SMR-M4: token risk checks and audit-noted manual override

- Qualification is now `token-qual-2`: adds on-chain **mint authority**, **freeze authority** and **holder concentration** (top-1 / top-10 token-account share) checks, each PASS / FAIL / UNKNOWN with observed value and threshold. Active authorities fail by default (configurable); concentration above the warn level is UNKNOWN (largest accounts may be pools/exchanges); only extreme top-10 share fails.
- New `SolanaTokenRiskProvider` (standard RPC `getAccountInfo` + `getTokenLargestAccounts`, BigInt-safe). A provider failure yields UNKNOWN and a visible "Risk provider error" reason — never PASS. Not attempted in demo mode or for non-Solana chains.
- **Manual override** (migration `0018_token_qualification_overrides.sql`): pass/fail with a mandatory audit note (>= 10 chars); the computed result is never edited, overrides are append-only and can be cleared. The token page shows checks table, override history and the computed-vs-effective status.
- The buyer-extraction queue now enqueues on the **effective** status: computed PASS or an active PASS override; a FAIL override blocks.
- Tests: risk gates, override semantics, RPC parsing/failure, SQL constraints.
- Not covered (documented gap): honeypot/sellability simulation, token age / market-cap / unique-buyer rules, qualification tiers (investigate / priority / reject).

## [0.6.1] - 2026-12-01

### Fixed: token details are now resolved automatically

- Manual token intake now immediately fetches name, symbol, decimals, logo, market data and runs the preliminary qualification (previously it only saved the address).
- Metadata adapter no longer discards DexScreener name/symbol; added Solana on-chain decimals (RPC `getAccountInfo`) and Helius DAS `getAsset` name/symbol/logo when a key is set.
- Resolved identity is copied onto the token record fill-only (user-typed values are never overwritten); the token page shows name/symbol/decimals/logo and flags unresolved fields.
- Best pair is now the deepest-liquidity pair where the token is the base token.

## [0.6.0] - 2026-12-01

### SMR 2.0 dashboard, build repair and audit fixes

- **Fixed the build:** the previous release failed `tsc`/tests (missing exports, `Chain` import, cluster repository types, `addScore` calls, duplicate identifier), so hosts kept serving the older deployment.
- **Fixed migration 0014:** `claim_next_token_queue_item` referenced non-existent `chain`/`address` columns; it now joins `tokens`.
- New **SMR 2.0 Overview dashboard**: live pipeline (token intake → qualification → queue → extraction → wallets → clusters), counts, provider status and an honest M0–M18 tracker.
- Branding changed to **SMR 2.0 · Smart Money Radar**; navigation now lists Campaigns and the new Radar sections.
- Score v2: sample-size gates (a thin history is capped at 60 and cannot be Elite), risk component repaired (was `NaN`).
- Clusters: infrastructure/hub and weak edges no longer form clusters; rebuild replaces old clusters instead of duplicating them; members are shown as wallet addresses.
- Token discovery `limited` flag, unrealized-PnL totals (null instead of 0 when nothing is priced), token qualification decimals check.

## [0.5.9] - 2026-11-30

### SMR UI integration

- Added Tokens, Clusters and Campaigns to the Radar navigation.
- Added an SMR Intelligence dashboard panel with token, cluster, campaign and target counts.
- Added quick-action links to the new intelligence pages.
- Updated module statuses for Token Intelligence and Clusters.

## [0.5.8] - 2026-11-30

### SMR-M10

- Added connected-component wallet clustering from stored relationship edges.
- Added persistent cluster snapshots, `/clusters` page and rebuild action.
- Added tests; clusters are inference-only investigation leads.

## [0.5.7] - 2026-11-30

### SMR-M9

- Added reverse-discovery campaigns from historical winners.
- Added campaign creation, run, completion and failure checkpoints.
- Added `/campaigns` page and tests; campaigns use stored internal discovery sources.

## [0.5.6] - 2026-11-30

### SMR-M8 completion

- Added wallet CSV export.
- Added bulk wallet status actions with audit-friendly reasons.
- Added scheduled score-v2 re-evaluation for monitored wallets and a manual re-evaluation action.

## [0.5.5] - 2026-11-30

### SMR-M7

- Added score v2 with eight weighted components and confidence.
- Added explicit wallet lifecycle states and validated transitions.
- Added wallet-profile score-v2 preview; score remains a research indicator, not a recommendation.

## [0.5.4] - 2026-11-30

### SMR-M6 completion

- Added unrealized PnL for open wallet positions using the latest token market snapshots.
- Added USD and SOL cost-basis conversion; missing prices remain explicitly unpriced.
- Added wallet-profile unrealized PnL panel and tests.

## [0.5.3] - 2026-11-30

### SMR-M5b

- Added per-token extraction observations with pages, transactions, launch coverage, rate limits and created candidates.
- Added direct extraction of the next queued qualified token through the existing Helius token scan.
- Added `/tokens` extraction action and tests; partial history remains clearly labelled.

## [0.5.2] - 2026-11-30

### SMR-M5a

- Added a qualified-token candidate queue fed by passing preliminary qualifications.
- Added queue processing that registers qualified tokens as discovery targets for the existing token scan.
- Added `/tokens` queue actions and tests; extraction still uses the existing early-buyer/launch-participant/top-trader scan.

## [0.5.1] - 2026-11-30

### SMR-M4

- Added preliminary token qualification with liquidity, volume and metadata-completeness gates.
- Added persistent qualification results, token-detail evaluation action and tests.
- Qualification is a preliminary screen, never a score or trading recommendation.

## [0.5.0] - 2026-11-30

### SMR-M3

- Added token metadata and market/liquidity snapshot persistence.
- Added DexScreener metadata/market adapters and a research refresh service.
- Added `/tokens/[id]` research page with latest metrics and snapshot history.

### SMR-M2b

- Added automatic token discovery with a DexScreener token-profile adapter.
- Added `/api/tokens/discover` and a manual discovery action on `/tokens`.
- Added provider/limit settings and tests; discovered tokens remain Token/Asset records, never wallets.

### SMR-M1

- Added provider interfaces for token metadata, market/liquidity, wallet balances and labels.
- Added provider-selection and cache settings with server-side validation.
- Extended health reporting with non-secret provider/cache status.
- Added provider abstraction tests.

All notable changes to SMIA. Format: [Keep a Changelog](https://keepachangelog.com/); versioning rules: `docs/VERSIONING.md`.
The version shown beside "SMIA" in the app header comes from `package.json` and must match the newest entry here (`npm run version:check`).

## [Unreleased]

### M5 — Wallet Scoring & Classification (in progress; released version stays 0.4.2 until M5k)
#### M5a — Scoring configuration (score-1)
- New pure module `packages/shared/src/scoring-config.ts`: the 8 provisional component weights (20/15/15/15/10/10/10/5, must sum to exactly 100), the 7 separate penalty caps plus a total-penalty cap, and tier thresholds S/A/B/C (default 85/70/55/40, strictly descending). Below C = `unrated` (not a negative verdict).
- `scoringConfigSchema` (zod, strict, bounds on every number) + `resolveScoringConfig(partial)`: merges onto the defaults, rejects unknown keys, bad bounds, weights not summing to 100 and non-descending thresholds, naming each problem. Result is frozen and carries `version` ("score-1") and `id` (`score-1:<fingerprint of every number>`): same rules => same id, so a stored score can name the exact rules it used (used by M5g/M5h).
- `classifyTier(score, thresholds)`: inclusive boundaries; a non-finite score is `unrated`. Tier labels are neutral band descriptions; a test forbids "guaranteed" / "profitable" wording.
- No behaviour change anywhere else; no migration; no UI. The model stays provisional until validated on historical outcomes (M11).
- `SUB_MILESTONE` is now `"M5"`; the version test accepts `M<n>` as well as `M<n>.<m>`.
#### M5b — Score components 1: consistency, risk-adjusted performance, realized exits
- New pure module `packages/shared/src/score-components.ts`. Input is the M2 output (`computePortfolio`: `PortfolioMetrics` + `Position[]`); nothing is recomputed from raw trades, so every M2 limitation (FIFO, unmatched sells and unpriced swaps excluded, no fees/slippage, SOL and USD never mixed) carries over.
- `scoreConsistency`: Wilson 95 % lower bound of the win rate (rewards a larger sample: 8/10 scores below 80/100), shaped 0.30 -> 0, 0.60 -> full weight. Withheld below the M2 minimum of 10 realized results.
- `scoreRiskAdjustedPerformance`: realized SOL PnL / max(realized SOL drawdown, 10 % of matched cost), shaped 0 -> 0, 3 -> full weight. The drawdown floor stops a short smooth streak from giving an unbounded ratio. SOL only (M2 computes drawdown for SOL); a stablecoin-only wallet is `unavailable`, stated, not guessed. PnL <= 0 scores 0.
- `scoreRealizedExits`: share of bought tokens with at least one matched sell (counts tokens, so no currency mixing), shaped 0.20 -> 0, 0.80 -> full weight; halved when realized PnL is not positive in any priced currency. Withheld below 10 tokens bought.
- Every result is a `ComponentResult`: `points` (0..weight, 2 decimals), `ratio`, `status` (`scored` | `insufficient` | `unavailable`), `reason`, and `evidence[]` with an observed / calculated / estimated basis. No evidence => 0 points and a reason; never a guess. How much a thin sample lowers confidence is decided in M5f.
- `computeComponents1(input, config)` returns the three results using the weights of the given `ScoringConfig` (default `score-1`). Shaping numbers live in the frozen `COMPONENT_RULES_1` with `COMPONENT_RULES_VERSION = "components-1"`; a test pins them, so changing a number forces a new rules version (M5g must store it beside the config id).
- No behaviour change anywhere else; no migration; no UI.
### Fixed
- Label-audit test (`radar-hub.test.ts`) failed on the identifiers `profitable` / `unprofitableMultiplier` in `score-components.ts`; renamed to `positiveRealized` / `nonPositivePnlMultiplier` (no behaviour change).
- `investigation.test.ts` (401/403 backoff) compared a fixed test clock (`T0`) with the real `Date.now()`, so it failed whenever the real clock moved hours past `T0`; it now compares against `T0`.
### Tests
- `packages/shared/tests/scoring-config.test.ts` (defaults, determinism and id, validation, tier boundaries).
- `packages/shared/tests/score-components.test.ts` (19 tests: sample gating, bounds, weights, determinism, no-mutation, drawdown floor, currency separation, wording rule, pinned rules).

## [0.4.2] - 2026-11-30
M4 hardening on top of 0.4.1 (remaining review items). **Live verification (M4.10d) is still not run.** Apply migration `0010_m4_hardening.sql` after 0009.
### Fixed
- **Config + audit in one transaction:** `apply_discovery_settings_update` / `apply_discovery_source_update` (0010) change settings/sources and write the `audit_log` rows together. Before, the audit row was written after the change and could be lost.
- **Target changes are audited** (`discovery.target.added` / `.enabled` / `.deleted`).
- **User-only transitions enforced in SQL** (`archived -> new`, `qualified -> investigating` need `user` / `user:*`), not only in TypeScript; error `user_action_required` is mapped.
- **Holder scan rotation:** new `discovery_targets.holders_scanned_at`; the scheduled holder scan rotates through targets (before it always rescanned the first N), without disturbing token-scan cadence.
- **Per-source token cadence:** the shared swap fetch still runs once per target, but a source whose own `minIntervalMinutes` has not elapsed no longer ingests (before every source ran at the shortest interval).
- A failed token-scan provider request (not 401/403) now counts one call against the daily budget.
### Tests
- 398 shared tests (+7) and 101 web tests.
### Known limitations (unchanged)
- Nothing verified live (Helius, DAS, Supabase adapters/RPCs, migrations on a real project).
- DAS `getTokenAccounts` is read in ONE call (max 1000 accounts, sorted locally); for tokens with more holders the list is partial and labelled as such. Paging needs the live API to verify.
- Audit for target changes is written after the change (not transactional); settings/sources are transactional.

## [0.4.1] - 2026-11-30
M4 review fixes (full review of v0.4.0; CI run for the first time: lint, typecheck, tests, build, secrets all green). **Live verification (M4.10d) is still not run.**
### Fixed
- **Manual provider actions** (token scan, holder scan, investigate queue) now reserve budget atomically (`leaseBudget`) like the scheduled run, so a manual action and a tick can no longer overshoot `SMIA_DAILY_API_CAP`, and they honour the emergency pause (before: they ignored it).
- **Atomic retry/defer** (migration `0009_m4_fixes.sql`): `defer_candidate` and `schedule_candidate_retry` do status + backoff + attempt refund in ONE transaction. Before, the Supabase adapter changed the status first and set `next_attempt_at` in a second query, so another worker could claim the candidate before its backoff existed.
- **Large-holder infra filter** (>=3 mints) was dead in production (no caller passed `walletMintCounts`). It now counts mints from stored `large-holders` events (`holderMintCounts`).
- A **partial holder list** (provider returned only a subset) is now stated in the stored candidate reason ("Holder (partial list) ... may not be among the very largest").
- **Priority**: `data_avail` now receives the wallet's stored swap count (it was always the constant 2); `recency` is clamped to its documented maximum of 15 (future-dated evidence gave 25).
- **Rejection log** no longer grows on every run: the same (chain, address, source, code) is logged once per 24 h (Memory + Supabase).
- Migration 0009 revokes `claim_candidates` / `release_expired_leases` from `anon`/`authenticated` (0006 had no revoke, unlike 0005/0007).
- Provider 401/403 now waits 1 h before the candidate is claimable again (before: immediately, burning one call per tick).
- Token target toggle/delete no longer throw on a malformed id.
### Tests
- +8 shared tests (391 total) and the 101 web tests; PGlite tests for the 0009 functions and grants.
### Known limitations (unchanged)
- Nothing verified live: Helius SWAP query / ordering, DAS `getTokenAccounts` (only the first 1000 accounts are sorted locally), Supabase adapters and RPCs, migrations on a real project.
- Audit entries are still written after the change (not in the same transaction); target add/toggle/delete are not audited.

## [0.4.0] - 2026-11-30
Milestone **M4 — Autonomous Candidate Discovery Engine** (code complete, M4.1–M4.10). **Live verification (M4.10d) was not run:** every Helius / Supabase assumption below is unverified.
### M4.1 — Candidate data model, schema & state machine
- Migration `0005_discovery_core.sql`: `discovery_candidates` (one row per wallet), `candidate_status_history`, `discovery_rejections`, `discovery_targets`; SQL functions `candidate_transition_allowed`, `transition_candidate` (validated + atomic with the history row) and `create_candidate` (idempotent); RLS deny-by-default.
- `wallet_overview` replaced with `create or replace`; `candidate_status` appended as the last column (M1 columns unchanged). `WalletRecord.candidateStatus` is optional.
- `packages/shared`: `CandidateStatus`, `CandidateReasonCode`, `RawCandidate`, pure `canTransition` / `validateTransition`, `DiscoveryRepository` interface (D9), `MemoryDiscoveryRepository`, `sourceConfigSchema` / `resolveSourceConfig` (defaults + hard maxima, strict).
- `apps/web/src/lib/supabase-discovery-repository.ts`: Supabase implementation (status changes only through `transition_candidate`).
- Restore (`archived -> new`) and manual re-evaluation (`qualified -> investigating`) accept only explicit user actors; ingestion/automation cannot perform them.
### M4.2 — Normalization, eligibility & ingestion core
- `ingestCandidates(wallets, discovery, raw[], ctx)`: normalize -> evidence check -> batch dedupe -> eligibility -> `ingestDiscovery` (reason code + evidence in event metadata) -> one candidate row. Idempotent; never changes wallet status; never writes scores.
- Eligibility order (first failure recorded): invalid address; missing evidence (seed lists exempt); known entity / built-in program / hub; synthetic isolation (live never gets synthetic, demo never gets live); wallet excluded/archived -> candidate archived (`wallet_excluded` / `wallet_archived`), provenance only; rejected + 30-day cooldown + no new distinct source -> provenance only; queue cap (new + queued) -> `dropped`, nothing created.
- Pre-wallet rejections go to `discovery_rejections` with a reason code (new code `missing_evidence`; no migration needed). `IngestStats` reports received, invalid, noEvidence, duplicates, knownEntity, isolation, alreadyKnown, created, provenanceAdded, archivedSkipped, cooldownSkipped, dropped.
- Version badge now shows the in-progress sub-milestone (`v0.3.0` + `M4.2`); also in the footer and `/api/health`. See `docs/VERSIONING.md`.
### M4.3 — Seed lists & internal-data sources (provider cost 0)
- Seed list: paste up to 200 lines (`<address> [label]`, `#` comments and blank lines ignored) -> **dry-run preview** (valid / invalid / duplicate / known-entity / already-in-database counts; nothing is saved) -> confirm -> ingest. Source `seed:<slug>`, dedupeKey `seed:<slug>:<address>`, evidence = the user's list (labelled "supplied by the user, not observed on-chain"). An oversized paste (>200) is refused whole, never truncated; the server re-parses the text on confirm. Labels are applied only to unlabelled wallets.
- `monitored-counterparties`: observed M3 `transfer` edges with a monitored/watchlisted wallet; needs `minEvidenceCount` (3) and `minConfidence` (0.4); evidence = first 3 signatures; edges via infrastructure / known entities are never offered.
- `funders`: observed `funding` edges INTO a monitored, watchlisted or qualified wallet; wording "earliest observed funding", "funding is not proof of control".
- `cluster-members`: registered with `available = false` until M6; produces nothing ("Available after M6" in the UI).
- D7: inference edges (`shared_counterparty`, `shared_token`) are not a source (`includeInference` is accepted but no inference adapter exists).
- `DiscoveryRepository.ensureSources` / `listSources` (Memory + Supabase): rows of `discovery_sources` are seeded from adapter code; non-destructive (a user's `enabled`/`config` is never overwritten). No migration needed.
- `/radar` is now a real page: queue status counts, source list with availability, "Run internal sources now (0 API calls)", seed-list form, recent rejections. `getDiscoveryRepository()` wiring (Supabase in live, Memory bound to the synthetic wallet repo in demo). Seed import is disabled in demo mode (live addresses never enter synthetic data). Full candidate UI = M4.9.
- Version badge now shows **M4.3** beside `v0.3.0` (header, footer, `/api/health`).
### M4.4 — Token scan: early buyers, launch participants, top traders
- `TokenActivityProvider.fetchTokenSwapHistory(mint, { maxPages })` in `packages/shared/src/providers.ts` and implemented on `HeliusProvider` (`apps/web/src/lib/helius.ts`) with the same paging and rate-limit semantics.
- Unverified assumption documented in code and `docs/providers.md`: Helius `/v0/addresses/{mint}/transactions?type=SWAP` is assumed to accept a token mint and return swaps newest-first. If `reachedEnd === false`, early buyers are never claimed — results are labelled **`Earliest observed (launch not reached)`**.
- Added `scripts/probe-helius.mjs` (local-only, reads `HELIUS_API_KEY` from env, never prints the key or URL) to inspect live `SWAP`, `TRANSFER`, mint `SWAP`, and `sort-order=asc` shapes for `docs/providers.md`.
- Pure `normalizeTokenBuyers(txs, mint)` and `extractTokenScanCandidates` in `packages/shared/src/token-scan.ts`: one swap fetch produces `early-buyers` (first K distinct buyers), `launch-participants` (any swap within W minutes of earliest observed activity), and `top-traders` (top N by volume with **SOL and USD ranked separately, never mixed**). Malformed transactions are counted under `unparsed` with reasons; known entities and high-frequency addresses (>30% of scan txs) are excluded and counted.
- `discovery_targets` CRUD on `DiscoveryRepository` (Memory + Supabase) with mint validation and ignore-list (refuses SOL, USDC, USDT).
- `scanToken()` service enforces chain support, ignore-list, per-target re-scan cooldown (default 6h), per-scan API page cap (default 10), and daily API cap, then feeds candidates through `ingestCandidates`.
- `/radar` now lists the three token-scan sources and provides a Token Targets & Scan panel (live mode + `HELIUS_API_KEY` required for scanning).
- Version badge now shows **M4.4** beside `v0.3.0` (header, mobile header, footer, Overview system status, `/radar`, `/api/health`).
### M4.5 — Large holders & cross-token recurrence
- `LargeHolderProvider.fetchTopHolders(mint, { limit })` in `packages/shared/src/providers.ts` and implemented on `HeliusProvider` (`apps/web/src/lib/helius.ts`) via Helius DAS `getTokenAccounts` (marked **unverified** against live API).
- `packages/shared/src/large-holders.ts`: `normalizeHolders`, `scanHolders`, `scanAndIngestHolders`. Excludes known entities and wallets appearing as top holder on >=3 distinct mints (`HOLDER_INFRA_MIN_TOKENS = 3`); enforces SOL/USDC/USDT ignore-list and daily API cap; reason explicitly states balance size is not skill/profitability.
- `packages/shared/src/recurrence.ts`: `buildRecurrenceInput` and `extractRecurrenceCandidates` (0 API calls). Requires >=2 **distinct** mints (`RECURRENCE_MIN_MINTS = 2`); never claims profitability.
- `/radar` now lists `large-holders` and `recurrence` sources and adds a "Scan holders" button per token target (`scanHoldersAction`).
- Version badge updated to **M4.5** beside `v0.3.0`.
### M4.6 — Prioritization & queue mechanics
- Migration `0006_discovery_queue.sql`: `claim_candidates(p_limit, p_lease_seconds, p_now)` (`FOR UPDATE SKIP LOCKED`, `priority desc`, sets `investigating` + lease + history row) and `release_expired_leases(p_now)`.
- `packages/shared/src/priority.ts`: pure deterministic `computePriority()` (`prio-1`, 0–100, processing order only — never a score) and `scheduleRetry()` (5m -> 30m -> 2h, max 3 attempts).
- `DiscoveryRepository` (Memory + Supabase) extended with `claimCandidates`, `releaseExpiredLeases`, `updateCandidatePriority`, and `scheduleCandidateRetry`.
- **Wiring (the M4.6 acceptance gap):** `ingestCandidates` now computes `computePriority` for every new candidate (`priorityInputFromRaw`; `seed:<slug>` counts as `seed`), stores it with its components and enqueues it (`new -> queued`, history row). New provenance from another source recomputes priority with corroboration; a rejected candidate re-discovered after the cooldown is requeued with the "previously rejected" penalty. The cap still counts `new + queued`. Previously nothing called `computePriority`, so candidates stayed `new` and `claim_candidates` (which only takes `queued`) could never see them.
- Version badge now shows **M4.6** beside `v0.3.0` (header, mobile header, footer, `/radar`, `/api/health`).
### M4.7 — Investigation worker: history -> preliminary metrics -> qualification
- `packages/shared/src/investigation.ts`: `processCandidate()` (one claimed candidate) and `processQueue({ max, timeBudgetMs })` (bounded loop; releases expired leases, then claims **one candidate at a time**, highest priority first, so an early stop never burns attempts of unprocessed candidates).
- Flow: wallet re-check (excluded/archived -> candidate `archived`, wallet untouched; non-Solana -> `insufficient_observed_data`) -> budget check -> `refreshWalletHistory` (`SMIA_CANDIDATE_MAX_PAGES` pages, default 2, capped by the remaining daily budget) -> existing M2 metrics (no new metric definitions) -> qualification -> transition. A stored snapshot younger than 6 h is reused with **0 API calls**.
- Qualification rule set **`qual-1`** (configurable, strict zod bounds): >= 10 swaps, >= 3 distinct tokens, >= 3 active days. Pass/fail per rule, the metric values and the coverage statement are stored in the candidate's reason (full metrics + coverage remain on the wallet's metrics snapshot); `qualification_version` is set. Label: **"Preliminary screen passed — not a score (M5)"**. `wallet_scores` is never written (tested).
- Reject codes: `no_trade_history` (complete, empty), `insufficient_activity` (complete, below thresholds), `insufficient_observed_data` (history partial and below thresholds - explicitly **not** "weak"; can be requeued with more pages), `wallet_excluded`. Partial history is labelled **PARTIAL** everywhere, including on a pass.
- Failure classes: rate limit / HTTP 429 -> requeue with backoff **and stop the batch**; 401/403 -> stop, **attempt not counted**, config error surfaced; network/5xx/unknown -> retry 5 m -> 30 m -> 2 h, then `rejected` + `retry_exhausted` (initial attempt + 3 retries); daily budget exhausted -> stays queued until the next UTC day, attempt not counted. Provider errors are sanitized (no URLs / api-key fragments are stored).
- Auto tags (origin `auto`): `src:<source>` and `candidate:qualified`; a re-evaluated wallet that no longer passes loses its auto `candidate:qualified` tag (user tags untouched).
- Repository additions (no migration): `DiscoveryRepository.setQualificationVersion`, `DiscoveryRepository.deferCandidate` (investigating -> queued, optional attempt refund); `WalletRepository.addTag(id, tag, origin = "user")`; `RefreshRefusedError.reason`.
- New env `SMIA_CANDIDATE_MAX_PAGES` (1-10, default 2; server-only, `.env.example`, `env.test.ts`).
- `/radar`: **Investigation** panel - "Investigate queue now (up to 5 candidates)" (live mode + `HELIUS_API_KEY` required) and a list of recent qualified/rejected candidates with reason code, metric values and coverage. Full candidate UI = M4.9; scheduled tick = M4.8.
- Version badge now shows **M4.7** beside `v0.3.0` (header, mobile header, footer, Overview, `/radar`, `/api/health`).
### M4.8 — Runs, cadence, budgets & tick endpoint
- Migration `0007_discovery_runs.sql`: `discovery_runs` (trigger `manual|tick`, status `running|complete|partial|failed`, per-source stats, API calls, errors, partial reasons; **one running run only** via a partial unique index; `start_discovery_run()` closes a lock older than 15 min as `failed` / `stale_lock`), `reserve_provider_usage()` + `release_provider_usage()` (**atomic** check-and-add: parallel callers can no longer overshoot the daily cap, which closes M3's "concurrent overshoot" limit for the M4 paths) and `discovery_settings` (singleton: automation **off** by default, `paused_at`). RLS deny-by-default.
- `packages/shared`: `runDiscovery({ sources?, trigger, actor })` — per-source cadence (`minIntervalMinutes`; token targets by `lastScannedAt`), per-source `maxCandidatesPerRun` / `maxApiCallsPerRun`, automation share of the daily cap (`SMIA_AUTOMATION_SHARE`, tick only; manual keeps the rest), one source failing never stops the others, a provider 401/403 aborts the run, emergency pause re-checked between sources/targets. `runTick()` = (enabled and not paused) -> `runDiscovery` -> time-boxed `processQueue` (5 candidates / 25 s; stops if paused). While disabled or paused a tick makes **0 provider calls**.
- Budget leases (`budget.ts`): every provider call is reserved first and the unused part is handed back; existing services (`scanToken`, `scanAndIngestHolders`, `processQueue`) run unchanged against the lease.
- `DiscoveryRepository` (Memory + Supabase): `startRun`, `finishRun`, `listRuns`, `getSettings`, `updateSettings`, `updateSource` (zod-validated config + enable), `listAudit`. Enable / pause / resume / config / source-enable changes are written to `audit_log` (`discovery.*`). `WalletRepository`: `reserveProviderUsage`, `releaseProviderUsage`.
- `POST /api/discovery/tick`: header `x-smia-cron-secret` (`SMIA_CRON_SECRET`, constant-time compare); no secret configured -> **404**, wrong/missing -> **401**, response carries only `{ ok, status }`. Excluded from HTTP Basic in the middleware (it authenticates itself). No scheduler is shipped; snippets (commented, off) in `docs/discovery.md`.
- New env (server-only, never `NEXT_PUBLIC_`): `SMIA_AUTOMATION_SHARE` (10-100, default 70), `SMIA_CRON_SECRET` (optional, >= 24 chars) -> `env.ts` zod, `.env.example`, `check:secrets` name list, `env.test.ts`.
- `/radar`: new **Automation & runs** panel (automation on/off, Pause / Resume, "Run discovery now", recent runs with per-source outcome, API calls and partial reasons). The full candidate / history UI is still M4.9.
- `ScanTokenOptions.kinds` (disabled token sources produce nothing); `ProcessQueueOptions.shouldStop` (`stopped = "paused"`).
- Version badge now shows **M4.8** beside `v0.3.0` (header, mobile header, footer, Overview, `/radar`, `/api/health`).
### M4.9 — Radar UI, discovery history & configuration
Sub-steps below (M4.9a–j) share the badge `M4.9`; the plan is in `SMIA_M4_Remaining_Steps_Plan.docx`.
#### M4.9a — Candidate query backend (no UI)
- `CandidateQuery` gains `source` (exact provenance source id), `token` (mint present as evidence in a provenance event) and `sort: "discovered"` (newest candidate first by the candidate row's creation time = first discovery, **not** the latest re-discovery). Existing `status` / `priority` / `updated` behaviour is unchanged; `priority` stays the default and is a processing order, never a score.
- Pure, lenient `parseCandidateQuery(params)` (`packages/shared/src/candidate-query.ts`, same spirit as `parseWalletQuery`): invalid status / source / token / sort / page / pageSize are dropped individually; `pageSize` is clamped to 1..100; the result always carries `sort`, `page`, `pageSize`. Also exports `eventMints()` (reads `metadata.evidence[].mint`).
- `MemoryDiscoveryRepository.listCandidates` filters through the wallet repository's provenance (it needs `opts.wallets`, otherwise a source/token filter throws a clear error). Both filters must hold on the same event.
- `SupabaseDiscoveryRepository.listCandidates` uses a PostgREST embedded inner join (`wallets!inner(discovery_events!inner(id))`) so a candidate appears once however many events match; `total` counts matching candidates. No migration.
- Tests: `candidate-query.test.ts`; the repository contract gains a source/token/sort case (`makeWalletId` optionally takes a provenance event).
#### M4.9b — Candidate list page (read-only)
- New `/radar/candidates` (server component, `loading.tsx`, linked from `/radar`): URL-based GET filter bar (status, source, sort = priority / updated / discovered) via `parseCandidateQuery`, 25 rows per page with Previous / Next. Each row shows the shortened wallet address (link to the wallet profile), status badge, priority, the reason (the screen / rejection reason when present, otherwise the first discovery reason, truncated, with its reason code), the first 2 sources + "+N more" and the total source count, and the updated time.
- Priority is always rendered as "Priority N — processing order only" (tooltip: version + components); `qualified` carries "Preliminary screen passed — not a score (M5)". The phrase "smart money" does not appear on the page.
- Pure view-model `apps/web/src/lib/candidate-view.ts` (`toCandidateRow`, `priorityText`, `candidateStatusView`, `candidateEmptyView`, `candidateHref`) with unit tests; `components/candidate-table.tsx` scrolls inside its own container (no page-wide horizontal scroll). Demo mode shows a "Synthetic demo" label; empty and error states are handled. No action buttons yet (M4.9c). No new colors / theme.
- Wallet and provenance are read per row (at most one page of rows). The `token` URL param is honoured by the query and kept in pagination links, but has no input field yet.
#### M4.9c — Row actions: requeue · reject · archive · restore · watchlist
- `/radar/candidates` rows get an Actions column. Buttons are exactly `availableActions(status)` (pure, `apps/web/src/lib/candidate-actions.ts`): requeue (new, rejected -> queued, code `requeued`; this is the one-click requeue of `retry_exhausted`, D5), reject (new, queued -> rejected, code `manual`, free-text reason **required**, 3–300 characters), archive (new, queued, qualified, rejected -> archived, with confirmation), restore (archived -> new, code `restored`, with confirmation), add to watchlist (any status; sets the wallet's watchlist flag, no status change). `investigating` candidates offer no status action (a worker holds the lease).
- Server actions `requeueCandidateAction`, `rejectCandidateAction`, `archiveCandidateAction`, `restoreCandidateAction`, `watchlistCandidateAction` (`radar/actions.ts`) share one implementation: the candidate's current status is read on the server, the same `isActionAllowed` rule is enforced (a hidden button cannot be forced), the move is guarded with `expectedFrom`, `actor` is always `"user"` (restore stays user-only, M4.1) and every move writes a `candidate_status_history` row. Errors map to plain messages (`status_conflict`, `invalid_transition`, not found). No provider call; works in demo mode.
- Mobile: buttons are >= 44px high; the reject reason opens in a `<details>` form. Tests: status x action table, form parser (reason length, id), error mapping.
#### M4.9d — Preliminary metrics, coverage badge & rejected view
- Each candidate row shows the wallet's latest **stored** metrics snapshot (no provider call, so `provider_usage` is untouched): swaps, distinct tokens, active days, a **COMPLETE / PARTIAL** coverage badge and an *Estimated* badge, plus when it was stored and how many pages. A PARTIAL history says that older activity may exist and counts can understate it; it is never shown as definitive. No snapshot -> "Not investigated yet — no stored metrics" (no invented numbers); a snapshot that cannot be read as M2 metrics -> "Stored metrics could not be read".
- `candidate-view.ts`: `toMetricsView` (reuses `readSnapshot` from `investigation.ts`), `coverageLabel`, `reasonNote`, `groupRejected`. Metrics come from the wallet detail already read per row (`metricsSnapshots[0]`), so there is no extra read.
- Status filter `rejected` now groups rows by reason code; **`retry_exhausted` is its own first section** (D5) with the existing Requeue button (9c) as the one-click requeue. `insufficient_observed_data` rows carry "does not mean the wallet is weak - requeue to check with more history pages"; `retry_exhausted` and `no_trade_history` have plain-language notes too. Grouping is per page (a page has at most 25 rows).
#### M4.9e — Wallet profile: evidence & candidate status history
- Provenance rows on `/wallets/[id]` get an **Evidence** column: signature (Solscan link only for a well-formed Solana signature), mint (token link), time, amount and note, read defensively from `metadata.evidence`. Old rows without evidence say "Evidence not recorded" (nothing is guessed). Labels: discovery evidence = *Observed*; seed lists = "User-supplied, not observed on-chain"; synthetic wallets = *Synthetic*. The existing Reference column and all M1 / M2 / M3 panels are unchanged.
- New **Discovery candidate** panel (hidden when the wallet has no candidate or the discovery store is unavailable): status badge (qualified keeps "Preliminary screen passed — not a score (M5)"), "Priority N — processing order only", `qualification_version`, the stored reason / code, and the full status history oldest first (from -> to, reason code, reason, actor user / automation, time).
- `apps/web/src/lib/provenance-view.ts` (`parseEvidence`, `toProvenanceView`, `toCandidateSummary`, `toStatusHistory`) with tests.
#### M4.9f — Wallet Database: candidate_status filter + D8
- `WalletQuery.candidateStatus` (the six candidate statuses or `none` = wallets without a candidate); `parseWalletQuery` accepts it and drops anything else. New `WalletQuery.hideRejectedCandidates` implements **D8**: wallets whose candidate is `rejected` are hidden, wallets without a candidate are never hidden, and the flag is ignored when a `candidateStatus` is chosen.
- The flag is **opt-in**: only the Wallet Database page sets it (when no candidate status is chosen), so Watchlists, the internal discovery sources (`listWallets` over monitored / watchlisted wallets) and every other caller see no change. Watchlists therefore still show wallets the user watches even if their candidate was rejected.
- `/wallets` gets a "Candidate" dropdown (default "rejected hidden", the six statuses, "no candidate") and a note "Wallets whose discovery candidate was rejected are hidden here — Show rejected candidates". Pagination / sort links keep the choice.
- Memory: `MemoryWalletRepository.setCandidateStatusLookup` (registered by `MemoryDiscoveryRepository` when given `wallets`) fills `candidateStatus` and the filters, matching the SQL `wallet_overview.candidate_status`. Supabase: `.eq` / `.is` on `candidate_status`; D8 uses `.or("candidate_status.is.null,candidate_status.neq.rejected")` - **unverified against a live PostgREST** when combined with the text-search `.or` (repeated `or` parameters are expected to be ANDed; check in M4.10d). No migration.
- Tests: `parseWalletQuery` cases, Memory D8 / filter cases, PGlite check of the `wallet_overview.candidate_status` shapes used by the filter.
#### M4.9g — Discovery history page
- New `/radar/history` (+ `loading.tsx`, linked from `/radar`; demo label, empty and error states, every table inside its own `overflow-x-auto`): **Runs** (latest 50: started, finished + duration, trigger, user / automation, status, API calls, new · duplicate · rejected totals, per-source outcome with offered / new / duplicate / rejected / dropped / API counts, notes, partial reasons and errors; a run with no `finishedAt` shows "running…" or "—", never a made-up time), **Rejections** (latest 100, GET filter by pre-wallet reason code) and **Configuration changes** (`listAudit`, latest 30, detail truncated).
- Only fields of the stored `DiscoveryRunRecord` / `SourceRunStat` are shown (`alreadyKnown` is labelled "duplicate"). `apps/web/src/lib/history-view.ts`: `parseRejectionFilter`, `toRunRow`, `durationText`, `toAuditRow` with tests.
#### M4.9h — Sources & limits configuration UI
- New `/radar/settings` (+ `loading.tsx`, linked from `/radar`; demo label, error state): one form per source (internal sources, the three token-scan sources, `large-holders`, `recurrence`) with an **Enabled** toggle, **minimum interval**, **max candidates per run** and **max API calls per run**. Each input shows its `min` / `max` and the default ("blank = default"); sources that never call a provider (internal ones, recurrence) show "0 provider calls" instead of an API-call field. The seed-list form and the token-targets panel are embedded (reused, not rewritten).
- `updateSourceAction` (`radar/actions.ts`): the form is parsed by the pure `parseSourceForm` (`apps/web/src/lib/source-settings.ts`) against the same bounds as `sourceConfigSchema` / `SOURCE_KIND_LIMITS` -> field-level errors next to the input; `validateSourcePatch` runs again as the repository's own check. Only changed parts are sent, so an unchanged save writes nothing; `updateSource` writes the audit entry (`discovery.source.enabled` / `discovery.source.config`) - it is not written a second time. Keys the form does not edit (`earlyBuyersK`, `minEvidenceCount`, ...) are preserved, and one source's save never touches another. A source not yet registered is registered (idempotent `ensureSources`) on its first save.
- `cluster-members` is shown disabled with "Available after M6 — not configurable yet"; the server refuses it too.
- Tests: FormData -> `SourcePatch` parser (blank = default, bounds, min / max / hard max incl. `large-holders` 20 vs token sources 50, key preservation, unchanged = no patch, unavailable source, no-provider source).
#### M4.9i-1 — Saved qualification (qual-1) rules: migration + repository + wiring (UI follows in 9i-2)
- Migration `0008_qualification_rules.sql`: `discovery_settings.qualification jsonb not null default '{}'` (object-only check). The step plan allowed a pseudo-source row, but `runDiscovery` / the Sources UI iterate every source row, so a settings column is safer; the plan's own fallback (split into 9i-1 / 9i-2) was used. Applied migrations 0005–0007 are unchanged.
- `parseQualificationRules` (+ `QualificationRulesError`) reuses the strict `qualificationRulesSchema` (min 1, hard maxima 1000 / 100 / 365; unknown keys rejected). `SettingsPatch.qualification` is validated again inside both repositories (Memory + Supabase) and audited as `discovery.qualification.config` (before / after).
- `processQueue` reads the saved rules once per run (explicit `opts.rules` still win), so the tick and the manual "Investigate queue" both use them. Candidates already decided are never re-evaluated.
- Tests: bad values (0, 1001, 366, text, unknown key) rejected; save -> load round-trip + audit; saved rules apply to the NEXT `processQueue` only; SQL 0008 default / object check (PGlite).
- Not done yet (9i-2): the `/radar/settings` "Qualification (qual-1)" form.
#### M4.9i-2 — Qualification (qual-1) rules form
- `/radar/settings` gets a **Qualification (qual-1)** section: minimum swaps / distinct tokens / active days, each showing `min–max · blank = default`, labelled "Preliminary screen — scored அல்ல" + **Estimated**. Pure `parseQualificationForm` (`apps/web/src/lib/qualification-settings.ts`) -> field errors; `saveQualificationAction` sends only a real change to `updateSettings({ qualification })` (audited `discovery.qualification.config`; the repository validates again). Saved rules apply to the next processing run; earlier decisions are not re-evaluated (stated in the UI).
- Tests: form parser (blank, unchanged, inclusive bounds, clearing, 0 / above hard max / text / negative / decimal).
#### M4.9j — Radar hub: navigation, states & label audit
- New `RadarNav` sub-navigation (Overview · Candidates · History · Settings, 44px tap targets, scrolls inside its own container) on all four Radar pages. The hub shows a **stale** notice when no run exists or the newest run started more than 24 h ago (`isDiscoveryStale`). The "full candidate review UI arrives in M4.9" sentence is removed.
- The hub's qual-1 description now reads the **saved** thresholds (`qualificationSummary`) instead of a hard-coded "10 / 3 / 3".
- Label audit tests: no 'profitable' / 'guaranteed' in UI sources; 'smart money' only in the warning Notice, page title and layout description; no 'profitable' in shared reason texts.
- Not verified here: manual Chromium overflow check at 390 px / 1360 px (M4.10d-time check).
### M4.10 — Hardening, documentation, live verification & release

#### M4.10a — Recurrence source runs in `runDiscovery`
- New read-only `WalletRepository.listDiscoveryEvents({ sources, limit })` (Memory + Supabase): stored provenance events with their wallet address, 0 provider calls, no migration.
- `recurrenceInputFromEvents` (pure) builds the recurrence input from stored `early-buyers` / `launch-participants` / `top-traders` events: only evidence items that carry a mint count, events without mints contribute nothing, wallets of the other data mode (synthetic vs live) are ignored.
- `runDiscovery` runs `recurrence` (default sources, cadence 60 min, per-run cap = `maxCandidatesPerRun`, source stat shows `apiCalls: 0`). Same distinct-mint rule as before (>=2 DISTINCT mints; the same token twice is not recurrence). Disabled / paused / cadence behave like the other sources. The row is registered with the other sources.
- Still open: the tick's queue summary is not part of the `discovery_runs` record (kept in limitations); no Vercel Cron GET wrapper (GitHub Actions recommended, M4.10e).
- Tests: runDiscovery with recurrence (distinct mints only, 0 API / provider calls, idempotent second run, cadence skip, disabled, paused) and the pure event reader (sources, mint-less evidence, data-mode isolation).

#### M4.10b — End-to-end test (mock providers)
- New `packages/shared/tests/m4-e2e.test.ts` (tests only, no production code change): seed list (3 valid + 1 invalid + 1 known entity) + token scan -> queue -> `processQueue` -> qualified / `insufficient_activity` / `no_trade_history` / `insufficient_observed_data` (partial, never "weak") -> second seed import + second `runDiscovery` create nothing.
- Asserts provenance merge (one wallet from seed + token scan), status history written by the system, no score written, provider usage equals calls made and stays under the daily cap, and synthetic isolation (demo DB refuses live addresses, one rejection each).

#### M4.10c — Acceptance-mapping
- New `docs/m4-acceptance-map.md`: the 5 roadmap acceptance criteria, the 6 source rows and D1-D9, each mapped to existing test names (no production or test code change; every row already had a passing test).
- Gaps recorded there: the shared `DiscoveryRepository` contract runs only against the Memory implementation (the Supabase adapter is covered by the PGlite SQL tests and stays unverified until M4.10d); live provider behaviour is mock-only until M4.10d.

#### M4.10e — Docs 1: discovery.md + providers.md
- `docs/discovery.md` completed: sources (with status), assumptions, cost model (upper bounds from the code defaults), the 6-status state machine, defaults table, tick / scheduler (GitHub Actions recommended, Vercel GET limit), enable / pause, migration order 0005–0008.
- `docs/providers.md`: M4.10d live-verification checklist recorded as **not run / unverified** (no result is claimed).
- Docs only; no code change.

#### M4.10f — Docs 2: architecture, limitations, README, ROADMAP, modules.ts
- `docs/architecture.md`: M4 section (D9 `DiscoveryRepository`, discovery flow, queue / leases, budget leases, runs and tick, UI pages).
- `docs/limitations.md`: M4 section consolidating the known limitations and the M4.10d "not run" status.
- `README.md` status row and limitation line, `ROADMAP.md` M4 checklist (M4.10b `[~]`, M4.10d `[ ]` unverified, M4.10g open) and the `modules.ts` radar comment now say the same thing: built, not yet verified live.
- Docs and one comment only; no behaviour change.

#### M4.10g — Release v0.4.0
- Version 0.4.0 (`node scripts/version.mjs set 0.4.0`), `MILESTONE = "M4"`, `SUB_MILESTONE = null`; this entry replaces `[Unreleased]`, a new empty `[Unreleased]` sits above it. Report: `docs/m4-release-report.md`.

### Known limitations
- M4.8: the Supabase adapter for runs / settings / audit and the RPCs `start_discovery_run`, `reserve_provider_usage`, `release_provider_usage` are tested in SQL (PGlite) and the shared logic with Memory repositories only; not run against a live Supabase project. Automation reservations touch two usage rows (total + `<provider>:automation`) one after the other; each step is atomic and a partial grant is handed back, so neither cap can be exceeded, but a crash between the steps can leave a few calls reserved until the UTC day ends. Parallel reservation is proven sequentially / with `Promise.all` on one connection, not with real concurrent connections (manual check in M4.10). The tick's queue step is not part of the `discovery_runs` record (its summary is in the tick result only). Vercel Cron sends GET, the endpoint accepts POST only - use GitHub Actions or a tiny wrapper.
- M4.7: the worker has only run against mock providers; real Helius responses, real rate-limit behaviour and the Supabase `deferCandidate` / `setQualificationVersion` adapter code are unverified against a live project. Two parallel workers cannot be proven in CI (PGlite has one connection) - manual check in M4.10. Rate-limited fetches keep the partial trades they stored (idempotent) but the candidate is retried rather than judged on partial data.
- Token-mint `SWAP` endpoint behaviour and ascending sort support on Helius remain **unverified** against the live API until `scripts/probe-helius.mjs` is run locally.
- Internal sources and the seed form are covered with Memory repositories; the Supabase `ensureSources` / `listSources` adapter code has not run against a live project (same status as the rest of the discovery adapter).
- Supabase adapter and migration 0005 not yet run against a live project; the SQL tests run in CI (PGlite). `getDiscoveryRepository()` is wired since M4.3.

## [0.3.0] - 2026-11-29
Milestone **M3 — Transaction, Funding & Relationship Trace Engine**.
### Added
- Bounded relationship tracer: incoming/outgoing transfers, first funding source, counterparty frequency/volume/direction/timing, shared counterparties and shared tokens.
- Limits enforced server-side: hop depth (default 2, hard max 3 only when explicitly enabled), wallet cap, per-run API-call cap, daily API hard cap, per-wallet cooldown, dust/frequency thresholds, time window, cycle detection.
- Known-entity registry (exchange / bridge / router / LP / treasury / faucet / service) with hub suppression: infrastructure is never expanded and never forms a shared-counterparty link.
- Relationship evidence records (transaction signature, time, asset, amount, direction) for every edge; confidence + caveat per edge. A transfer is never presented as proof of common ownership.
- Relationship Explorer page, per-wallet trace panel with evidence drawer, trace-run audit log, provider usage budget.
- Migration `0004_relationships.sql` (wallet_relationships, relationship_evidence, trace_runs, provider_usage).
- Version management: single version, `scripts/version.mjs`, CHANGELOG, consistency test, version badge beside the SMIA brand.
### Changed
- App version corrected from 0.1.0 to 0.3.0 (M2 shipped as 0.2.0 retroactively; see below).
### Known limitations
- Helius transfer parsing is written to the documented response shape and tested with mocked responses only; not yet verified against the live API (same status as M2).

## [0.2.0] (retroactive — date not recorded)
Milestone **M2 — Deep Wallet Investigator**: Helius swap history, FIFO realized-PnL analytics with coverage labels, trading panel, migration `0003_wallet_trades.sql`.

## [0.1.0] (retroactive — date not recorded)
Milestones **M0 Foundation** and **M1 Permanent Wallet Database**.
