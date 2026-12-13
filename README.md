<a href="../../releases/latest"><img src="docs/media/banner.png" alt="Canopus — fight the battle before you undock. A free EVE Online companion for Windows, macOS and Linux." width="100%" /></a>

<p align="center">
  <a href="../../releases/latest"><img src="https://img.shields.io/github/v/release/GERCOG1390/canopus-desktop?style=for-the-badge&label=latest&color=3dbf9c&labelColor=16181b" alt="Latest release" /></a>
  <a href="../../releases"><img src="https://img.shields.io/github/downloads/GERCOG1390/canopus-desktop/total?style=for-the-badge&label=downloads&color=d9a84e&labelColor=16181b" alt="Downloads" /></a>
  <img src="https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-free-4cc3f0?style=for-the-badge&labelColor=16181b" alt="Windows, macOS and Linux — free" />
  <a href="https://apps.apple.com/us/app/canopus-for-eve-online/id6829985678"><img src="https://img.shields.io/badge/App%20Store-iPhone%20%C2%B7%20iPad-0d96f6?style=for-the-badge&logo=apple&logoColor=white&labelColor=16181b" alt="On the App Store for iPhone and iPad" /></a>
  <img src="https://img.shields.io/badge/English%20%2F%20%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-UI-7cc25f?style=for-the-badge&labelColor=16181b" alt="English and Russian interface" />
</p>

<h3 align="center">
  <a href="../../releases/latest">Download for Windows</a> &nbsp;·&nbsp;
  <a href="../../releases/latest">macOS</a> &nbsp;·&nbsp;
  <a href="../../releases/latest">Linux</a> &nbsp;·&nbsp;
  <a href="https://apps.apple.com/us/app/canopus-for-eve-online/id6829985678">iPhone &amp; iPad</a>
</h3>

<p align="center">
  Free, no ads, no subscriptions. Nothing is sent to the developer. The macOS build is signed and notarized by Apple.
</p>

<p align="center">
  <a href="https://gercog1390.github.io/canopus-desktop/trailer.html"><img src="docs/media/trailer.png" alt="Watch the 53-second trailer" width="88%" /></a>
</p>

## What makes Canopus different

<table>
<tr>
<td width="50%" valign="top">

### Fly the fight before you take it
Your fit against theirs, flown second by second: orbits with real inertia, missiles that fly to the target, drones that fly (sentries, e-war drones, smartbombs against them), reloads, capacitor, neuts, webs and scrams, the Reactive Armor Hardener adapting, boosters from the first second. Then watch the replay — and press **Find the best** to let Canopus try every range, ammo and prop module for you.

</td>
<td width="50%" valign="top">

<img src="docs/media/combat-replay.gif" alt="A fight replayed on the tactical map" width="100%" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/media/missile-lab.gif" alt="The missile lab: the blast grows while the target slips away" width="100%" />

</td>
<td width="50%" valign="top">

### See why your missiles miss
Fire any missile at any ship in 3D: the blast grows at its explosion velocity while the target slips away, both to scale, with the game's formula and its numbers next to it. Signature, speed, explosion radius and velocity finally make sense.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Every number, live
Hover a module and every stat updates with the difference highlighted — before you fit it. A dogma engine of its own, checked against Pyfa 2.71.0 on 2,638 figures across 34 fits at skills IV and V, with all 300 combat boosters in the game.

</td>
<td width="50%" valign="top">

<img src="docs/media/live-preview.gif" alt="Live preview in the fitting tool" width="100%" />

</td>
</tr>
</table>

## Canopus for iPhone and iPad

<a href="https://apps.apple.com/us/app/canopus-for-eve-online/id6829985678"><img src="docs/media/mobile.png" alt="Canopus for iPhone and iPad: character, fitting, planetary industry, the map" width="100%" /></a>

Your characters, fits from the same dogma engine as the desktop app, the market, industry and planetary colonies, the map of New Eden, Thera and Turnur, incursions and faction warfare — with local notifications for skills, industry jobs, PI extractors, structure fuel and moon chunks. Free, no ads, English and Russian; much of it works without signing in.

**[Get it on the App Store](https://apps.apple.com/us/app/canopus-for-eve-online/id6829985678)** · iOS / iPadOS 26.5 or later

## New in 1.7.0

The combat simulator flies the fight more like the game, so some fights end differently than in 1.6:
- Ships orbiting each other circle and pass each other by default; each side can turn clockwise or counter-clockwise, and opposite turns (side by side, no transversal) are pointed out.
- Missiles fly to their target and hit with its speed and signature at impact; those still in the air land after their ship dies, so "both die" can happen.
- Sentries stay where they were dropped and track with their own signature resolution; e-war drones (webs, painters, dampeners, tracking disruptors, neuts, ECM) work, and smartbombs hit every deployed drone, yours too.
- Capacitor warfare: Nosferatu compare GJ, not percent; capital neuts bite less into small ships; hulls with a Nosferatu bonus drain as in the game.
- When ECM is in the fight, the top bar says the outcome depends on luck and how big the jam chance is.
- Replay: one clock in and out of full screen, jumps between events, follow camera, range and trail toggles.
- The fitting engine is checked against Pyfa 2.71.0: 2,638 figures across 34 fits at skills IV and V.
- Lighter: each window loads only its own code and the installer is smaller. The kill radar tab got its mini-window switch.

## New in 1.6.3

Reliability fixes from a code audit:
- Saving any setting (theme, language…) no longer restarts the game log readers and drops the combat log read so far.
- Logging a character out while its login was being refreshed no longer brings it back.
- Long ESI lists (assets, orders, contracts) are fetched a few pages at a time, give up on a request that hangs, and ask again when ESI answers 502/503/504 instead of failing the whole list.
- The stream widgets no longer mix in the previous character's ship, location or kills after a switch.
- Settings, saved fits and login tokens are written whole or not at all; the tokens file is readable by you only.
- Updates install by themselves only when the download matches the checksum GitHub publishes for it.

## New in 1.6.2

Requests from forum pilots, all in the combat simulator:
- **Overheat what you choose**, as in the game: a whole rack (highs, mids, lows) or module by module. Each module shows how long it lasts if the chosen ones stay overheated without a break — by the game's heat formulas, with your skills and the rack neighbours that take damage too.
- **What lands now**: while the replay plays, each side's damage on the target over the last 20 seconds and its speed, next to its modules; hovering the charts names the capacitor (and heat) too.
- **Damage graph against this target**: the fitting tool's graph inside the simulator, with the opponent's signature and speed as in the fight — switch the axis to the target's speed or signature to see how far your fit is from landing well.
- **Ships in the fitting tool's tree** when picking a fit: Frigates → Advanced Frigates → Interceptors…, with the market's icons, only the hulls you have fits for; your in-game fits on the character page too.
- The simulator's notes now say what 1.6 added: disruptors, dampeners and missile flight.

## New in 1.6

**Fight the fits pilots really fly.** Pick the opponent from a **killmail** — paste a zKillboard or in-game link and the victim's ship comes with the fit it died in — or by a **pilot's name**, from their recent losses on zKillboard. A kill on the PvP page has **Fight this fit**, and each pilot in Local a fight button that loads their latest loss in the ship they fly most.

**More of the fight, modelled and shown.**
- **Tracking and guidance disruptors and sensor dampeners** now work in the fight, by script, with falloff, stacking penalties and the target's resistance — thanks to a forum report. **Missiles fly**: their damage lands after the flight. E-war works only once its ship has a lock.
- The replay shows **each side's modules at work**, second by second — lit while they cycle, orange when overheated, crossed out when burnt — and **drones** flying out and circling their target.
- **Swap drones** like ammo, on either side. **Zoom** with the mouse wheel, **drag** the map, and go **full screen** with the fight's course over the map.
- On opening, the simulator says plainly what it is: an estimate of the fight, not a prediction — a fight in the game also turns on what the pilots do, and on luck. Tick **Don't show again** to hide it.

| The fight in full screen |
|---|
| ![The fight in full screen: the map, what has happened so far and the modules at work](docs/screenshots/combat-fullscreen.png) |

**Small things that save clicks.** **Multibuy** for a fit (hull, modules, a full load of charges, drones, implants and cargo). On an outbid order, **the price that puts it first again** on the game's price step, and its market in the game. How many **skill injectors** a skill plan would take for your pilot, with the Jita price. The sidebar uses the game's own window icons and says on hover what each page holds; Activities is now **PvE**.

Also: What if names what a worse change costs; the wallet chart keeps its labels at their size on a wide window; the industry rig pickers no longer run over the next field; the arbitrage table marks an item that sells less than once a day in plain words; the jump planner shows the chosen ship; the app's code ships minified.

## New in 1.5

**Combat simulator, reworked around one question — what would change the outcome?**

- **What if**: the fight is rerun from 24 starting distances and with one change at a time (ammo, overheating, prop module, range); a strip shows how each start ends, and a list names the changes that matter most.
- **Compare with a baseline**: pin a setup, change things, and see what moved; **undo / redo** for every change (⌘Z / ⇧⌘Z).
- **One timeline**: the replay, the events and the toughness, capacitor and distance charts share one seek bar; hover a chart and the map follows. Keys: Space, ← →, Home, End.
- **Scenarios**: save a setup by name, reopen it later, or share it with a corpmate as one line of text.
- **Overheating with burnout** (modules take heat damage and can burn out) and **fleet boosts** on either side.

**Price optimizer that reads the whole module.** A cheaper version now has to keep what the module itself does — a scrambler's range, a web's strength, a neutralizer's amount, a power diagnostic's bonuses — not only the fit's DPS, tank and speed. What a swap costs you is listed by the game's own attribute names, and **All versions** shows every version of a module side by side, as Pyfa's Compare does, with why each is or isn't offered. Prices are the cheapest 5% of the volume on sale in Jita, not one cheap listing, and a version with only a few on sale is flagged.

Combat log reports now read every hit from a Russian game client.

## New in 1.4

**Coming from Pyfa?** Everything you theorycraft with is here, on the same numbers:

- **Damage graph** — applied DPS over distance (or over the target's speed or signature), with target presets, your own speed and heading, your webs and painters counted where they reach, up to four fits on one graph.
- **Ammo table** — every charge your guns or launchers take, side by side, and the one that lands most on the chosen target.
- **Incoming damage profiles** — omni, one type, your own named profiles, or what each mission NPC faction really shoots (from the game data); the reactive armor hardener settles to it.
- **Fleet boosts** — command bursts from a booster you pick or from a saved booster fit, with the strongest of each burst applying.
- **Effects from other ships** — webs, painters, remote repairs, neutralizers, dampeners, tracking and guidance disruptors (with scripts) and ECM, from a single module on its hull or a whole saved fit (a logistics cruiser, a recon).
- **All skills V / IV / III / I** sets, **mutated modules** from Pyfa's EFT, and **importing all your Pyfa fits** at once (several EFT fits or the XML file).

**Honest market numbers everywhere.** What selling really fetches — not a lone listing nobody takes (it is checked against the real trades), arbitrage walked through the real order books (with a **cargo hold** field: the profit of one trip and the best load), batches bought up the order book, fees from your skills and standings, PI income netted across colonies, rigs and the system's security in industry, moon ore valued by its minerals.

The fitting engine now needs a newer game-data format: Canopus rebuilds it once on the first start (about 100 MB).

## New in 1.3

- **Combat simulator, now fought over time**, with a replay on the map and **Find the best**.
- **Boosters** — every combat booster, in the fitting tool and on both sides of a fight; tick the side effects that struck.
- **Missile lab** (test) — missile application in 3D.
- **Battle reports**, **wars** that concern you, and a **report from your own game log**.
- **Invention**, **production chains**, **ore for minerals**, **public contracts**, **price alerts**, **injectors and SP**, a **hauling plan**.
- **Net worth**, **wallet by day** with CSV, **mission agents**, a **mutaplasmid** calculator, **fleet vs doctrine**.
- A visual overhaul from top to bottom.

| Combat simulator | Missile lab | Fitting |
|---|---|---|
| ![Combat simulator](docs/screenshots/combat.png) | ![Missile lab](docs/screenshots/missile-lab.png) | ![Fitting](docs/screenshots/fitting.png) |

| Your character | Production chain | Wallet by day |
|---|---|---|
| ![Character overview](docs/screenshots/overview.png) | ![Production chain](docs/screenshots/production-chain.png) | ![Wallet](docs/screenshots/wallet.png) |

## Features

### A calm, fast interface
- A neutral graphite theme that is easy on the eyes during long sessions; one accent colour marks everything you can click. Pick the accent — Canopus, Photon, Amarr, Caldari, Gallente or Minmatar — and a comfortable or compact density.
- **Ctrl+K** from anywhere: jump to a section, open Show Info for any item, switch the overlay, language or theme.
- Live Tranquility player count and EVE time in the top bar.

### Fitting tool
- Dogma engine driven by CCP's Static Data Export: skills, hull and role bonuses, subsystems, modules (offline / online / active / overheated), charges, drones, implants and stacking penalties.
- Ship browser grouped by class and race, and a module browser grouped like the in-game market (shield, armor, propulsion, turrets by type…) with T1 / T2 / faction / deadspace / officer badges. Only modules that actually fit the ship are offered; turret and launcher hardpoints are enforced.
- The numbers you check first — DPS, volley, EHP, CPU and powergrid — are always on top; a nearly full powergrid turns amber.
- **Live preview**: hover a module in the list and every stat updates in place with the difference highlighted — compare without fitting.
- Identical modules collapse into one row ("6× Heavy Assault Missile Launcher II"): change state or ammo for all at once.
- Ammo picker grouped by tech level with damage-type icons.
- Firepower with damage profile; hover the DPS to see DPS with reload and the split between weapons and drones. EHP and resistances per layer, active tank, capacitor stability, navigation and targeting.
- Calculate with **all skills V, IV, III or I** or with **your character's skills**: what to train and how long it takes.
- **Damage graph**: applied DPS over distance, the target's speed or its signature — target presets, your own speed and heading, your webs and painters counted where they reach, drone control range, up to four fits on one graph.
- **Ammo table**: every charge the fit's guns and launchers take, side by side, with the best on the chosen target and one-click loading.
- **Incoming damage profiles**: omni, one type, your own named profiles, or what each mission NPC faction shoots, worked out from the game data; EHP, active tank and the reactive armor hardener follow the profile.
- **Fleet boosts**: command bursts from a booster (hull, Tech II bursts, mindlink) or a saved booster fit, read from CCP's buff data — the strongest of each burst applies, stacking penalties as in the game.
- **Effects from other ships**: webs, painters, remote shield and armor repair, neutralizers, sensor dampeners, tracking and guidance disruptors (with scripts) and ECM — one module on the hull carrying it, or a whole saved fit such as a logistics cruiser.
- Fit cost at Jita prices, side-by-side fit comparison and **popular fits from zKillboard** for the same hull.
- Import / export EFT (mutated modules included), **all your Pyfa fits at once** (several EFT fits or Pyfa's XML file), open fits from your character, current ship, a killmail or Show Info — and **save a fit straight to your in-game fittings** or copy it as a **Multibuy** list.
- **Price optimizer**: the same stats for less ISK (cheaper versions of your modules that keep every number of the fit and of the module itself), or the upgrades that add the most to a chosen stat per million ISK within a budget; **All versions** compares every version of a module side by side. Prices are volume-aware Jita sell prices.
- **Fit snapshot**: the whole fit and its stats on one picture, to copy or save as PNG.
- **Boosters**: all 300 combat boosters in the game (147 on the market), one per slot; the bonus always applies and you tick the side effects that struck.
- Tactical destroyer modes, Triglavian disintegrators (with spool-up), Vorton projectors, smartbombs, Bastion and siege modules, ancillary repairers and the reactive armor hardener. The engine was checked against Pyfa 2.69.3 on 44 fits, with no differences.

| Fitting | Popular fits | Show Info |
|---|---|---|
| ![Fitting: a Raven Navy Issue with every stat on one screen](docs/screenshots/fitting.png) | ![Popular fits](docs/screenshots/fit-popular.png) | ![Show Info](docs/screenshots/show-info.png) |

### Combat simulator
A separate window that pits your fit against an opponent — any saved fit, one of your in-game fits, an EFT paste, a bare hull, a **killmail** or a **pilot's recent losses** on zKillboard.
- **The fight over time**: ships fly under orders (orbit, keep at range, approach, flee, stop or a course you drag on the map) with real inertia and turning; weapons cycle, reload and spool up; the capacitor drains and recharges; neutralizers and nosferatus bite; ancillary repairers run dry; the Reactive Armor Hardener adapts cycle by cycle; an assault damage control fires in bursts.
- **Replay** the fight on the map — shots, hit-point rings, events, each side's **modules at work** and **drones** flying out to their target — with the toughness, capacitor and distance charts as the seek bar; zoom, drag the map or go full screen with the fight's course over it.
- **What lands now**: each side's damage on the target over the last 20 seconds and its speed, live through the replay; and the fitting tool's **damage graph against this target**, with its signature and speed as in the fight.
- Applied DPS for every weapon with the reason it's reduced (tracking, falloff, explosion radius or velocity); **missiles fly** to the target; webs, painters, scrams, neuts, **tracking and guidance disruptors and sensor dampeners** (with scripts) and prop modules with their falloff and stacking penalties, working once their ship has a lock; and who dies first.
- **Swap ammo and drones** on either side without touching the fit.
- **Overheating** as in the game: off, pulsed (a rack taken off before it burns) or to the end, for a whole rack or chosen modules, with how long each module lasts overheated.
- **Find the best** tries ranges, flying modes, ammo and MWD/AB as real fights, offers the winner, shows how it holds if the opponent closes in or keeps away, and names what holds your fit back.
- **What if**: 24 starting distances and one change at a time (ammo, overheating, prop module, range), with the changes that matter most named.
- **Compare with a baseline**, **undo / redo**, one timeline for the replay and the charts, and **scenarios** to save or share as one line of text.
- **Fleet boosts** and **boosters** on either side, acting from the first second. The **missile lab** shows missile application in 3D.

### PvP
- **Battle report** from zKillboard by a kill link, a system and time: both sides, what they flew and what they lost.
- **Wars** that are running and whether they concern you, read in portions so the shared ESI limit stays safe for everything else.
- **Report from your game log**: damage dealt and taken by weapon and opponent, hit rate and quality, peak DPS and remote repairs — and what stands out.
- **Kill radar**: kills from the zKillboard live feed near you and along your route — gate camps, bubbles, smartbombs — with a sound on danger.

### AI assistant (optional)
A chat panel (**Ctrl+J**) that answers from Canopus' own data instead of guessing: it looks at your characters, skills,
current ship fit, assets, wallet and trades, computes fits with the same engine as the fitting tool, compares ships by how
fast they clear a faction's mission rooms, plans skills, checks routes for recent kills, and opens fits and sections for you.
For mechanics, missions and patch changes it searches a local knowledge base (the EVE University wiki and CCP's patch
notes, downloaded to your computer), and the web only when that isn't enough, citing its sources.

It runs on OpenAI: **sign in with ChatGPT** (Plus or Pro — your plan pays, no separate bill) or use your own API key.
It is off until you set it up. The questions you ask and the data the assistant fetches to answer them (fits, skills,
prices, wallet, assets) are sent to OpenAI; your EVE login tokens and passwords never are. Actions in the game client
(setting a destination, saving a fit) always ask you first.

### Intel
- **Local scan** — press **Ctrl+A, Ctrl+C** in the Local window: every pilot is checked for corporation, alliance, age, kills and losses, danger ratio and favourite ships. Threat is shown as a meter with a word, not colour alone. New arrivals are highlighted, and when a dangerous pilot enters you get an alert in the app and a desktop notification.
- **Intel channels** — Canopus follows your alliance's intel chat logs, recognises systems (including shorthand like "1DQ") and ships in every report and shows how many jumps away they are; reports within your range raise an alert, "clr" / "nv" mean all clear.
- **D-scan and fleet window** analysis with warnings for interdictors, bombers, recons, logistics and capitals.
- An always-on-top **overlay** for windowed / borderless mode (**Ctrl+Shift+L** show / hide, **Ctrl+Shift+K** click-through), and small **mini-windows** over the game: timers of every character, a Jita price lookup, wallets.
- **Multi-client previews**: a live tile of every EVE client; click one or press a hotkey to bring that client to the front.
- **Alerts in Discord** — the same Local and intel-channel alerts posted to your channel through a webhook.

| Local scan | Intel channels | Overlay |
|---|---|---|
| ![Local](docs/screenshots/intel-local.png) | ![Intel channels](docs/screenshots/intel-channels.png) | ![Overlay](docs/screenshots/overlay.png) |

### 3D galaxy map
New Eden at the real coordinates from the SDE, rotate and zoom, region and system names, security colours and stargates.
- **Kills in the last hour** as a glow, **routes** (secure / shortest / low-null) drawn on the map with the busiest systems on the way, set in game with one click.
- **Alliance jump bridges (Ansiblex)** — paste the list (plain or Dotlan format), see them as arcs with their distance from the alliance capital (Cradle of War pricing), route through them.
- **Avoided systems** and **notes** per system; avoided systems are left out of every route.
- **Capital jump range** — a sphere around any system and every lowsec / nullsec system it reaches.
- **Sovereignty** — systems coloured by the alliance holding them, raidable Skyhooks and sovereignty timers marked.
- Fresh intel reports and your current system marked on the map.

| Galaxy | Sovereignty |
|---|---|
| ![Galaxy map](docs/screenshots/galaxy-map.png) | ![Sovereignty](docs/screenshots/galaxy-sovereignty.png) |

### Map and travel
- **Route safety** — every system on the route with security, ship / pod kills in the last hour and gate camps from zKillboard; set the destination in the game with one click.
- **Hauling plan** — a shopping list split into trips by hold size and ISK at risk, with the route's danger.
- **Jump planner** for capitals and black ops: range with your skills, fuel per jump and jump fatigue along a chain of cyno jumps.
- **Wormholes** — look up any hole type (class, lifetime, mass, max jump mass) and how many of your ships can pass. Thera / Turnur connections from EVE-Scout.

| Route safety | Jump planner | Wormholes |
|---|---|---|
| ![Route safety](docs/screenshots/route-safety.png) | ![Jump planner](docs/screenshots/jump-planner.png) | ![Wormholes](docs/screenshots/wormholes.png) |

### PvE
- **Military Campaigns** — every faction campaign with its progress, the objectives with their rewards and your own contribution.
- **Freelance Jobs** — every public job with type, reward per unit, pool left and the jumps from you; filters the game doesn't have (any number of hidden corporations, minimum reward, within N jumps), alerts for new matching jobs; your jobs and your corporation's projects.
- **Signatures** — copy the probe scanner and Canopus remembers the signatures per system, marks new and vanished ones and tells what to expect at each site.
- **Ratting** — bounties from the wallet, damage dealt and received from the combat log.
- **Abyss** — a run log with results by tier and by ship.
- **Mining** — the mining ledger of all your characters for 30 days by ore, day, character or system, valued at Jita.

![Signatures](docs/screenshots/signatures.png)

### Market and industry
- Market browser with the in-game category tree, prices in Jita, Amarr, Dodixie, Rens and Hek, the order book and 90-day history.
- **Arbitrage between trade hubs** by market category, walked through the real order books: what you can actually buy and sell at a profit after tax, with a **cargo hold** field for the profit of one trip and the best load.
- **Honest numbers**: what selling really fetches (a slow item's lone listing is checked against its real trades), batches bought up the order book, sales tax and broker's fee from your skills and standings.
- Loot appraisal (English or Russian names), LP store, your orders with outbid detection — an outbid order shows **the price that puts it first again** (on the game's price step) and opens its market in the game.
- **My trades**: real profit per item from your wallet (sales matched to earlier purchases), sales tax and broker fees.
- **Price alerts** at Jita — in the tray and optionally on Discord; **public contracts** that beat Jita; **injectors and SP**: what SP costs you and a skill-farm month.
- **Production chain**: everything an item takes, build or buy at each step, with a multibuy list. **Invention** with every decryptor compared. **Ore for minerals**: the cheapest compressed-ore mix for a mineral list.
- Manufacturing and reaction calculator (ME / TE, engineering complexes and refineries, Tech I / II rigs by system security, system cost index, taxes), industry jobs and planetary colonies with extractor timers and income netted across colonies.
- **Corporation structures** — fuel, state with timers and services; alerts for low fuel, attacks, lost shields / armor (with the out-of-reinforce time) and finished moon extractions, also to Discord.
- **Moon mining** — refinery extraction timers and who mined what from your moons, valued by the minerals it reprocesses into.

| Arbitrage | Market | Industry |
|---|---|---|
| ![Arbitrage](docs/screenshots/arbitrage.png) | ![Market](docs/screenshots/market.png) | ![Industry](docs/screenshots/industry.png) |

### Character, mail and fleet
- **All characters** on one screen: where they are and in what, skill queue, ISK, industry, PI, jump fatigue, clone jump.
- Overview, skill queue and a **skill planner** with the best remap or **two remaps** along a long plan and **how many skill injectors** it would take, attributes with implants, jump clones, assets with Jita valuation, wallet, contracts, loyalty points, standings and jump fatigue.
- **Net worth**, the **wallet day by day** with CSV export, **mission agents** and a **mutaplasmid** calculator.
- **Blueprint library** across all characters: search by blueprint or by what it makes, ME / TE / runs, where it is.
- **Contacts**, **calendar**, **EVE mail** and **fleet** management — invite, move and kick members.
- **Fleet vs doctrine** — your fleet checked against a saved doctrine, hull by hull.
- **Doctrines** — paste a fleet's fits as EFT: who of your characters can fly each one and how long the rest need to train, the cost in Jita and a Multibuy list.
- **Tray and desktop notifications** for every character: skill queue running out, PI extractors, finished industry jobs, jump fatigue, outbid market orders, jump clone ready.
- zKillboard statistics and recent fights with the victim's fit — and **fight that fit** in the simulator.

### Streaming
Widgets for OBS (Browser source), served by Canopus on this computer only: your ship, the current system (optionally 2–60 minutes late, against stream sniping), the session's wallet change with kills and losses, and a killfeed from zKillboard.

### In-game actions (optional)
With your permission Canopus acts in the game through CCP's official ESI: opens the market, contract or info window,
sets the destination, saves fits, sends mail, edits contacts, manages the fleet and answers calendar events.
These permissions are requested only when you press **Settings → Allow in-game actions**; otherwise Canopus is read-only.
Corporation data (structures, structure notifications, moon mining) is opt-in the same way: **Settings → Allow corporation**; it needs the Station Manager / Accountant roles in game.

## Install

Download from [Releases](../../releases/latest):

- **Canopus-Setup-x.y.z.exe** — installer (Start menu and desktop shortcuts).
- **Canopus-x.y.z-portable.exe** — single file, no installation.
- **Canopus-x.y.z-mac.dmg** — macOS 12+ (Apple Silicon and Intel): open it and drag Canopus to Applications.
- **iPhone and iPad** — [Canopus for EVE Online on the App Store](https://apps.apple.com/us/app/canopus-for-eve-online/id6829985678) (iOS / iPadOS 26.5+), a separate mobile app.
- **Canopus-x.y.z-linux.AppImage** — Linux x64, any distribution: `chmod +x` and run. **Canopus-x.y.z-linux.deb** for Debian / Ubuntu.

The Windows, macOS and AppImage builds update themselves (the .deb is updated from the release page): Canopus checks GitHub for new versions, downloads them in the background (verified by SHA-256) and installs on restart. This can be turned off in **Settings → Updates**.

The Windows builds are not code-signed yet, so Windows SmartScreen may warn on first launch: click **More info → Run anyway**.

The macOS build is signed with a Developer ID and notarized by Apple, so it opens without warnings. Move Canopus to Applications and it updates itself like the Windows builds; shortcuts use **Cmd** instead of **Ctrl**.

On Linux Canopus finds the chat logs of EVE running under Steam's Proton or Wine automatically; for another location set the folder in **Intel → Settings**.

On first start Canopus downloads CCP's Static Data Export (~95 MB) and builds a local database; it updates itself when CCP publishes a new build. Game icons are fetched from CCP's image server on demand and cached.

## Getting started

1. **Log in with EVE SSO** (bottom left) — CCP's login page opens in your own browser, where you can check the login.eveonline.com address and certificate; Canopus never sees the page or your password. Canopus uses EVE SSO with PKCE; tokens are stored encrypted (Windows DPAPI / macOS Keychain / the Linux keyring) and never leave your computer. When a new version needs more permissions, Canopus asks you to log in again.
2. **Settings → Language** switches the interface and item names between English and Russian.
3. For intel, run EVE windowed or borderless, copy Local with **Ctrl+A, Ctrl+C** and choose your intel channels.

## Fair play

Canopus only uses official and player-visible data: CCP's ESI and SDE, the chat and game logs the client writes to your Documents folder, and what you copy to the clipboard yourself. It never reads the game client's memory and never automates input — the same approach as Pyfa or RIFT. The multi-client previews show the client windows the way the operating system's window switcher does and only bring a window to the front; no keys or clicks are sent to the game.

<details>
<summary><b>Verifying a download</b></summary>

Every release lists the **SHA-256 checksum** of each file in its notes and in `SHA256SUMS.txt`, with a VirusTotal link for each. To check a file:

- Windows (PowerShell): `Get-FileHash .\Canopus-Setup-x.y.z.exe`
- macOS / Linux: `shasum -a 256 Canopus-x.y.z-mac.dmg`

The macOS build is also signed with a Developer ID and notarized by Apple; Windows and Linux builds are made by GitHub Actions from the public source (`.github/workflows/build.yml`), so anyone can see how they were built.

</details>

<details>
<summary><b>Why the login asks for these permissions</b></summary>

Canopus reads only what each section needs. Everything stays on your computer; nothing is sent to the developer.

| Section | ESI permissions |
|---|---|
| Skills, planner, fitting with your skills | `esi-skills.read_skills.v1`, `esi-skills.read_skillqueue.v1` |
| Wallet, ratting, trades | `esi-wallet.read_character_wallet.v1` |
| Location, ship, online (intel, map, stream) | `esi-location.read_location.v1`, `esi-location.read_ship_type.v1`, `esi-location.read_online.v1` |
| Assets, structures names | `esi-assets.read_assets.v1`, `esi-universe.read_structures.v1`, `esi-search.search_structures.v1` |
| Industry, blueprints, mining, PI | `esi-industry.read_character_jobs.v1`, `esi-characters.read_blueprints.v1`, `esi-industry.read_character_mining.v1`, `esi-planets.manage_planets.v1` (read only) |
| Market orders, contracts | `esi-markets.read_character_orders.v1`, `esi-contracts.read_character_contracts.v1` |
| Clones, implants, fatigue, fittings | `esi-clones.read_clones.v1`, `esi-clones.read_implants.v1`, `esi-characters.read_fatigue.v1`, `esi-fittings.read_fittings.v1` |
| PvP, contacts, standings, loyalty points | `esi-killmails.read_killmails.v1`, `esi-characters.read_contacts.v1`, `esi-corporations.read_contacts.v1`, `esi-alliances.read_contacts.v1`, `esi-characters.read_standings.v1`, `esi-characters.read_loyalty.v1` |
| Military Campaigns, Freelance Jobs | `esi.activity.char:read`, `esi-characters.read_freelance_jobs.v1` |
| Set destination (only when you click) | `esi-ui.write_waypoint.v1` |

**Opt-in, only after you press the button in Settings:**

| Button | ESI permissions |
|---|---|
| Allow in-game actions | open windows in the client, save fits, mail, contacts, fleet, calendar (`esi-ui.open_window.v1`, `esi-fittings.write_fittings.v1`, `esi-mail.*`, `esi-characters.write_contacts.v1`, `esi-fleets.*`, `esi-calendar.*`) — Canopus acts only when you click |
| Allow corporation | structures, structure notifications, moon mining, corporation projects (`esi-corporations.read_structures.v1`, `esi-characters.read_notifications.v1`, `esi-industry.read_corporation_mining.v1`, `esi-corporations.read_projects.v1`) |

</details>

<details>
<summary><b>Building from source</b></summary>

Requires Node.js 22+. Builds are for your own noncommercial use; distributing them, or anything built on this code, is not allowed (see [License](#license)).

```bash
npm install
npm run dev        # development
npm run typecheck
npm run dist       # installer and portable .exe in release/
npm run dist:mac   # dmg and zip (signing needs a Developer ID)
npm run dist:linux # AppImage and .deb
```

Stack: Electron, electron-vite, React, TypeScript.

- `src/main` — Electron main process: HTTP cache, EVE SSO, SDE pipeline (`sde/`), dogma engine and combat model (`dogma/`), log and clipboard watchers, notifications, overlay.
- `src/renderer` — React UI; `i18n/` translates the interface on render.
- `src/shared` — types shared across processes.

Questions and ideas: [Discussions](../../discussions) · bug reports: [Issues](../../issues) — also from **Settings → Help and feedback** in the app.

</details>

## Data sources

[ESI](https://developers.eveonline.com/) and the Static Data Export (CCP Games) · [zKillboard](https://zkillboard.com/) · [EVE-Scout](https://www.eve-scout.com/) · [Fuzzwork Market](https://market.fuzzwork.co.uk/) · [EVE University wiki](https://wiki.eveuniversity.org/) (CC BY-SA 4.0, for the assistant's knowledge base) · CCP news and patch notes

## License

[PolyForm Strict 1.0.0](LICENSE): you may use Canopus for any noncommercial purpose and read its source, but not distribute it, change it or build new works on it. Versions up to and including 1.2.0 were published under the MIT License. The Canopus name and logo are not licensed.

Bug reports and ideas are very welcome in [Issues](../../issues) and [Discussions](../../discussions); code contributions only by arrangement.

EVE Online and all related materials are trademarks or property of CCP hf. Canopus is a third-party application and is not affiliated with or endorsed by CCP hf.
