# CLAUDE.md — Claude Code Instructions for Adventure-Lands

## Project Summary

Adventure-Lands is a **browser-injected JavaScript game automation bot** for the AdventureLand MMO. It controls a party of 4 characters (Warrior, Healer, Ranger, Merchant) through role-based scripts loaded directly into the game client. There is no build system, bundler, or Node.js runtime — all code runs in the browser.

The code has no comments by convention, so the reasoning behind each system (mechanics, tuned numbers, past incidents) lives in [`Design Notes.md`](Design%20Notes.md). **Read a file's section there before changing it.**

---

## Environment & Constraints

- **No package.json, npm, build pipeline, or module system.** No `import`/`export`/`require()`. Files are fetched by the Bootstrapper or injected into the game client.
- **Two load mechanisms that scope differently:**
  - `Core Systems/`, `Dungeons/` and `Interface/` load in parallel as real `<script>` tags, so their top-level `const`/`let`/`function` are all global.
  - `Character Managers/**` load sequentially through **indirect eval**. `var` and `function` go global, but a top-level `const`/`let` is invisible to sibling files. Anything shared between two files of the same character must be `var` or `function`. Getting this wrong fails silently at runtime, not at load.
- **Nothing runs at load.** Every file's top level is declarations and registrations: `on_boot("File Name", fn)`, `console_api({...})` and `DUNGEONS.x = {...}`. The work goes in the file's boot step. After every script has loaded and the role files are evaluated, the Bootstrapper calls `kernel_boot()`, which runs the steps once, **in Bootstrapper list order**: the kernel stage, the first stage, the parallel batch (Error Log first), then the role files, with the entry point (`Warrior`, `Healer`, `Ranger`, `Merchant`) last. A throwing step is named in the game log and `al_boot()`, and the rest still run. The ratchet in `python Tools/Lint.py` fails any new top-level statement outside `Kernel/`.
- **A registration at load must name an earlier stage.** Files within one stage run in arrival order, so `on_boot()` works at load only because `Kernel/` is its own stage, awaited before the first stage. Lint reports any call made at load to a function defined in the same or a later stage (`STAGE …`), and `node Tests/Harness.js load` boots every role a second time with each stage reversed.
- **A top-level initializer may only name what has already loaded.** `Merchant Task Loop.js` builds `PRIORITY_CHECKS` from the `should_run_*` functions, so it loads last. A failing initializer throws inside the eval and the file defines nothing, silently.
- **Scripts arrive in network order, but nothing runs until boot.** Before the kernel, the parallel batch *ran* in network-completion order, and adding or removing an entry could expose a load-time dependency that had been winning by luck (deleting `Server Watch.js` broke the DPS meter this way). Now order only matters among boot steps, and those follow the list. The remaining load-time hazard is a top-level *initializer* that calls another file (`var x = f()`): lint counts these as `call_initializers`. There are none left: the merchant's `CONFIG` used to read storage at load, and its settings are now read live through `setting()`.
- **Loops, handlers and storage go through `Kernel/`:** `every(name, { ms, kind, beat, after, fixed, retry }, fn)` for every loop (the body returns its next delay, `false` to stop, or nothing for `ms`; `fixed` keeps plain `setInterval` timing; a body that throws is reported to `catcher` and runs again after `retry`, or `ms`), `when(name, ready, fn, ms)` to wait for DOM another file creates, `on_socket(event, key, fn)` / `on_character` / `on_dom` for subscriptions, `wrap_parent(name, make)` for overriding a game-window function, and `storage_*` for localStorage. Socket and DOM handlers are kept under a fixed key on their target and replaced, never stacked, because the game window outlives the code iframe. No loop reschedules itself with `setTimeout` or spins in an endless `while (true)`: lint counts both and fails a new one. A `while (true)` that returns or breaks (a routine like `crypt_leg`) is control flow, not a loop, and isn't counted.
- **If it's written correctly, you don't need guards.** Don't add `typeof x === "function"`/`!== "undefined"` checks or defensive fallbacks; treat any you find as a symptom and fix the cause. There are three legitimate kinds of guard, and they are the only acceptable reasons:
  - `Code Loader.js`, which runs standalone in a code slot before anything else exists
  - the game's optional callbacks (`on_cm`, and `heal`, which only a priest has)
  - optional callback *parameters* (`on_done`, `farm_step`, `context`), which are an API contract, not defence

  Everything else has a structural fix:
  - **Needed everywhere:** declare it in `Global Config.js` with a neutral default. These must be `var`, because character files re-declare the same names through eval, and a classic-script `const` would make that a SyntaxError.
  - **Optional or one-role-only:** add a no-op stub in `Global Config.js` that the real file overwrites (`errlog_*`, `request_delivery`, `upgrade_slot_for`, …).
  - **Waiting on DOM another file creates:** poll for the element and retry (the game log waiting for `#gamelog`).
  - **A required script** (anything not in the Bootstrapper's `OPTIONAL_SCRIPTS`): it cannot be absent, because a load failure aborts the bot, so a guard on it is dead code.
- **Game globals are not bugs:** `character`, `parent.G`, `parent.entities`, `parent.S`, `parent.socket`, and jQuery as `parent.$`/`window.jQuery`. Code runs in iframes; `parent.*` is the game's top-level scope.
- **No logical assignment operators** (`??=`, `||=`, `&&=`): the client's engine rejects them and the whole file fails to eval.
- `"Common Variables.js"` has been deleted. Don't reference or recreate it.

---

## File Map

Detail for every non-trivial file is in [`Design Notes.md`](Design%20Notes.md). The overall architecture is in [`Architecture.md`](Architecture.md).

**Loader**

| File | Role |
|------|------|
| `Code Loader.js` | The only file in a game code slot (slot 1). Asks the local sink for the commit `main` is on, sets `window.__AL_BASE__` to `http://127.0.0.1:8787/code/<sha>/` and evals `Bootstrapper.js` from it; retries every 5s while the sink is down |
| `Bootstrapper.js` | Loads everything else from `__AL_BASE__`: the kernel stage and then the first stage, each awaited, then the parallel batch, then the role files, then `kernel_boot()` |

**Kernel** (its own stage, awaited before the first stage; declarations only)

| File | Role |
|------|------|
| `Kernel.js` | `on_boot()`/`kernel_boot()`: the boot phase. `al_boot()` reports what ran, skipped and failed. `console_api()`/`al_help()` list the console entry points |
| `Scheduler.js` | `every()`, the only loop; `when()` for waiting on DOM; `wait_until(done, ms, poll)` for an awaited condition with a deadline; `stop_loop()`; `al_loops()` lists every loop with its kind, rate, runs, last lag and last error |
| `Events.js` | `on_socket`/`off_socket`, `on_character`, `on_dom`, `wrap_parent`, `parent_slot`, and the internal bus `bus_on`/`bus_emit` |
| `Storage.js` | The only code that touches localStorage (`storage_read/write`, `storage_raw_read/write`, `storage_remove`, `storage_keys`), and `STORAGE_KEYS`, the register of every key prefix |

**Core Systems** (shared by all four characters)

| File | Role |
|------|------|
| `Global Config.js` | **First stage.** Constants, party constants, shared fighter defaults, `var` declarations of every cross-character symbol, and no-op stubs |
| `Navigation.js` | Our own pathfinder: the walls rasterised into an 8px grid per map, A* over it, the path straightened. `nav_path()` and `nav_next_point()` (the furthest point of the path in a straight line). `nav_route()`: the fastest way across maps (doors, the transporter, town), and `nav_world_plot()`, the plot every `smarter_move()` journey walks. Followers use it on her map |
| `Movement Manager.js` | `smarter_move()` and the `route` loop that walks its plot (doors, the transporter, town; replans when lost), `walk()`, `local_move()`, `route_to()`, `town_teleport()`. The game's pathfinder and executor never run |
| `Travel Arbiter.js` | `travel_arbiter()`, the one owner of long-range movement: journeys, failure counting, escalation to the town edge |
| `Town Shortcut.js` | `town_shortcut_check()`: the town teleport cast while walking, followers copying or joining the leader's, the replan on landing |
| `Movement Goal.js` | `movement_goal()` (where to go: the one priority list) and `movement_local()` (where to stand: `LOCAL_STEPS`, then the encounters' steps) |
| `Movement Positioning.js` | `best_orbit_spot()`, `reposition_center()`, `orbit_reposition()`: scoring candidate spots around a centre. `orbit_away()`: the ring walk shared by the bscorpion camp and the crabxx kite |
| `Movement Test.js` | `move_test()` in the console: Myras leads the party round a tour of stops (doors, every transporter, mtunnel, long walks round walls), 5s at each, timing every leg into the `move_test` timeline; `move_test_stop()` ends it |
| `Party Cohesion.js` | `follow_goal()` (one way to follow: the navigator's path to her, or her door), `party_cohesion_hold()`, `leader_position()`, the follow and hold traces. Consulted by `movement_goal()`; moves nothing itself |
| `World Events.js` | Live boss/seasonal targets and the goal that walks the party to them. An entry's `mtypes` lists its monsters when the event isn't one (Graveyard Rising), and `wait` is where to stand between its waves. An entry without its own `x`/`y` walks to the live position in `parent.S` (grinch), and a `rescue` entry (the Reindeer) sorts after every boss. Also the New Year Tree: every character takes Holiday Spirit within 280px of it, and the party goes to it while any fighter lacks it |
| `Trick or Treat.js` | The Halloween doors: Riff walks all of his, and Myras leads the party past the ones on the map an event leaves them on (`trick_or_treat_goal()`, after cohesion and following in `movement_goal()`, never while an event is live) |
| `Combat Utilities.js` | Entity queries, boss/party predicates, the Rime shell predicates, `should_pause_combat_loop()`, the lethal-monster rule (`must_not_touch()`) and the boss leash (`boss_strayed()`) |
| `Combat Formulas.js` | The server's damage/heal arithmetic, `skill_mp_cost()`, `incoming_dps()`/`endangered()`. Computes, never acts |
| `Combat Sampling.js` | Hit/heal telemetry and the in-flight damage ledger behind `remaining_hp(mob)` |
| `Targeting.js` | `score_targets()`/`select_target()`, the one target scorer |
| `Boss Profiler.js` | Per-fight profile of every player on a coop boss, written to `boss_profiles.jsonl`. `al_boss_profiles()` reads it |
| `Character Messaging.js` | CM handlers and the localStorage-backed state cache |
| `Equipment Manager.js` | The only thing that changes what is worn: sets, `batch_equip()`, the planner over the sent view, slot intent, rules resolver. Situational gear comes from `encounter_gear()` |
| `Equipment Valuation.js` | Measured set profiles and the one weapon chooser (`resolve_weapon_set()`). Equips nothing |
| `Party Management.js` | Panic (`set_panic()` is the only writer) and its broadcast, `scare_off()`, invites, home |
| `Loot Management.js` | Keep/ship/vendor decisions, the hand-off loop (vendors approved items and ships loot and gold to a nearby Riff every 100ms, per bag index, through swaps), bank withdrawal, chest looting, `inventory_sorter()` |
| `Maintenance.js` | Potions (one per tick, shared cooldown) and the periodic tab reload |
| `Character Runner.js` | `run_character()`, the shared main tick |
| `Skill Runner.js` | `run_skills(table, context)`: one pass over a role's skill table, each entry gated (`combat`/`alive`), asked, cast and caught on its own |
| `Farm Ledger.js` | 5-minute ledger windows (gold, chest gold, XP, kills, deaths, potions; at the farm spot vs away) and the daily tracker snapshot, archived through `errlog_archive()` |
| `Danger Log.js` | Every death and close call (HP under 30%): when, who, against what (killer, damage sources in the last 10s, biggest hit), and the state around it, archived to `danger.jsonl` |
| `Decision Log.js` | What each fighter chose and what came of it, summed per ledger window and archived to `decisions.jsonl`: confirmed casts (from `skill_timeout`), basic actions and pulls, bursts, gear changes, panics, damage dealt and taken by source, and seconds per weapon, goal and panic. The last 10s of decisions ride on every danger record |
| `Experiments.js` | `EXPERIMENTS` (none running) and `experiment_value(name, fallback)`: a setting under test alternates its variants in 30-minute blocks of the wall clock, and every record carries `variant`. `python "Tools/Data Store.py" experiment NAME` gives the verdict. **Each experiment changes behaviour and needs the user's go-ahead** |
| `Farm Survey.js` | The `*SURVEY*` farm target: 60 minutes at each spot in `SURVEY_SPOTS`, then `bscorpion`. Myras writes the state; every fighter switches `home` at runtime. `survey_status()`/`survey_retry(spot)`/`survey_move_on()`/`survey_reset()` in the console |
| `Settings.js` | The ⚙️ settings registry and its one reader, `setting(name)`: farm targets, boss/event toggles, dungeon choice, the daily dreams toggle, merchant toggles and targets, exchange items. Defaults are the code's previous behaviour, values are read live, stale values fall back, and `settings_stamp()` rides on every record. `al_settings()` in the console |
| `Error Handling.js` | `catcher()` |
| `Error Log.js` | Cross-character flight recorder; defines the real `errlog_*`. Read with `al_errors(true)` |

**Encounters** (everything specific to one monster, spawn or boss)

| File | Role |
|------|------|
| `Encounter Registry.js` | **First stage.** `encounter(name, spec)` registers at load. Shared and role code ask `encounter_gear(group)`, `encounter_setting(name, fallback)`, `encounter_allows(action, mob)`, `encounter_rank(mob)` and `encounter_trait(name, mob)`, plus `encounter_home_setting(name, fallback)` and `encounter_goal()` for answers that follow `home` onto any map, and `encounter_step(local)` for a local step an encounter owns (bscorpion's `camp`); the role default stays at the call site. `why("gear.weapon")`, `encounters_active()` and `encounter_problems()` in the console |
| `Porcupine.js` | Hazard: Ulric never attacks, cleaves or agitates near a porcupine and wears his single set within splash reach; Riva ranks them first. Optional: deleting its Bootstrapper line removes the behaviour |
| `Bscorpion.js` | **The current farm. Required, not optional.** The desertland camp: positioning (`camp_step()`, Riva's rail), temporal surge on each kill, the kill logger, and the spec: goal, gear, Riva's panic limit (a `home_settings` answer, so it follows home onto boss trips) and her always-shoot trait |
| `Rime Djinn.js` | **Required.** The shell: the predicates every fighter's targeting uses, Ulric's shell windows and deadline stomp (generic stomp stays in Warrior Skills), Riva's shell shot, the spawn gear and the hold weapon while a Djinn is held or shelled |
| `Mummy.js` | Spawn: Myras wears her luck orb and the `zap_on` ring and zap-pulls fresh mummies, and doesn't curse them; Ulric doesn't agitate them; Riva spends no mark or supershot on them |
| `Targetron-Sparkbot.js` | Spawn (the uhills targetrons and sparkbots): Myras's luck gear and no curse, the party's farm focus, Ulric agitates sparkbots |
| `Odino.js` | Spawn: Myras holds odinos in her lantern+3 (25% evasion against their physical hits) and swaps her luck shield (`mshield`) in before each kill, the same `luck_due()` timing as the bscorpion camp. Ulric wears his loaded die and Myras her luck orb. Ulric and Riva kill normals before temps (told apart by monster id), so the field empties for the full cascade of 13. Ulric records each wave to `odino_waves.jsonl` |
| `Wolf.js` | Spawn (winterland): Myras zaps every free wolf onto her, and the Stompy (its `pull` trait), with a cap of 13; Ulric and Riva hit the healthiest wolf; Myras wears her luck gear throughout, with no swaps, and curses only bosses, to keep her mana for zaps. No temp tracker: with a 12s respawn the kill order of temps makes no difference |
| `Dryad.js`, `Fireroamer.js` | Spawns: Myras's mdef or fire-resistance gear, fireroamer's skipped panic check and agitate conditions, no ranger skills |
| `Halloween Bosses.js` | mrpumpkin, mrgreen, the Headless Horseman (nightly, `join`) and the Graveyard Rising Gargoyle: Myras tanks, Ulric taunts them onto himself and cleaves with one in reach, single-target sets for Ulric and Riva |
| `Crabxx.js` | The kited boss (event off today) and its crabx adds: AOE sets, Myras tanks, Riva shoots adds only once targeted, Ulric agitates a pack of five |
| `Cipher Gathering.js` | The first 20 minutes of a Witch's Cipher round: the fighters farm the spot of the ingredient the account (bags and bank) holds least of (plantoid, spider, wolfie or ghost) for the whole window, then go back to their farm; the ingredients reach Riff with their loot. Myras owns the plan (`AL_cipher_gather`) |
| `Phoenix.js` | **Required.** The on-demand phoenix hunt: `phoenix_hunt()`/`phoenix_hunt_stop()`/`phoenix_status()` in the console (or the farm target `phoenix`). Each fighter watches its own beat of the five spawn boxes (`PHOENIX_BEATS`), shares what it sees through `AL_phoenix_watch_<name>`, and kills what it finds alone while the others hold their beats (gathering adds no loot: Design Notes → Phoenix). Its `home_settings` turn cohesion and events off and looting on for every fighter. While it runs `vitearring` isn't vendored; Riff compounds them to +2 and crafts `cloverstud` |
| `Monster Rules.js` | Single monster types with a rule or two and no spawn of their own: pppompom (no cleave near one, not a reason to agitate), the mforest fairies (red, green, blue: `never_touch`, so no role targets, splashes, cleaves, agitates or stomps near one, targeted or not), nerfedmummy (Riva never shoots one), franky and icegolem (Ulric holds his cleave near one), plantoid and mole (no ranger skills), jr, greenjr and bigbird (always a reason to agitate), the spider Queens spiderbr and spiderbl (Riva doesn't count them toward her aggro panic) |

**Dungeons**

| File | Role |
|------|------|
| `Dungeon Runner.js` | Shared machinery: the active dungeon and its flags (`active_dungeon()`, `dungeon_flag()`, `dungeon_override`), scripted travel, the boss death wait, `run_dungeon()`, the loop, `start_dungeon_when_ready()` |
| `Dungeon Targeting.js` | What a run may hit: the whitelist, avoided and suppressed types, the focus target, `dungeon_skip_target()` |
| `Dungeon Entry.js` | Gathering at the entrance, `join_dungeon_instance()`, waiting for the party in and out, and the rejoin watch after an ejection |
| `Dungeon Mode.js` | `set_dungeon_mode()` on every fighter and `choose_dungeon()`, the ⚙️ dungeon choice (the toolbar buttons are gone) |
| `Dungeon Progress.js` | Kill quota tracking |
| `Dungeon Escape.js` | Bail-out: scare, walk away, town back to the entrance |
| `Dungeon Telemetry.js` | Dungeon flight recorder via `errlog_sample()` |
| `Dungeon Collection.js` | Every few runs, hand the haul to Riff |
| `Spider Dungeon.js`, `Crypt Dungeon.js`, `Crypt Route.js` | Dungeon definitions and the crypt's waypoint circuit |
| `Dreams Cave.js` | The daily Cave of Many Dreams: entry, voting, escorts, fighting inside |

**Interface**

| File | Role |
|------|------|
| `Widget Helpers.js` | **First stage.** The panel theme (`.al-panel`, `.al-meter`, `.al-window`, `.al-panel-title`, `.al-button`) and `ui_style()`, `register_widget()` for the meters, `toolbar_button(id, { label, order, title, on_click })` for every bot button, `CLASS_COLORS`, coop-share and rolling-window helpers, `start_drag()`/`make_draggable()` |
| `Layout.js` | The shared screen layout: `UI_PANELS` (every game and bot panel), hidden/floating state in `AL_ui_layout` (one layout for all four windows, synced live), applied as one generated stylesheet. ⚙️ → 🧩 or `ui_arrange()` to drag/hide/show, `ui_layout_reset()`, `remember_window()` for the bot's windows |
| `Game Log.js` | **First stage.** The one log window. The bot logs through `log_msg(level, msg)` (`debug`, `info`, `event`, `warn`, `error`): the level gives the colour and prefix, `event` and above go to the flight recorder, and warnings and errors are counted. Only the loaders call `game_log()` directly |
| `DPS Meter.js`, `Gold Meter.js`, `XP Meter.js`, `CC Meter.js` | Overlays |
| `Boss Contribution.js` | Coop points and loot share of everyone on our boss |
| `Kill Tracker.js` | kpm/kph/kpd from `kill_credit` |
| `Lucky Slot Tracker.js` | Bayesian search for Riff's lucky upgrade slot (⚙️ → 🍀); `upgrade_slot_for()` |
| `Session Metrics.js` | This session's gold, XP, kills, loot and per-member damage, and the once-a-second live feed of them to the status page. Required, so the feed survives the popout failing |
| `Metrics Graphs.js` | 📊 session graphs popout over Session Metrics' numbers (optional) |
| `Stats Window.js`, `Settings Window.js`, `Party Frames.js`, `Pause Button.js` | Stats/gold graph, the ⚙️ window over `Settings.js` (Save applies live), party HP, pause automation |
| `Bank Viewer.js`, `Bank Sort Order.js` | Bank UI (plus the 🏧 and 🔄 toolbar buttons) and sort order |

**Character Managers** — each character has `<Role> Config.js` (tunables, gear sets, `state`/`cache`), `Combat`, `Skills`, `Equipment`, `Movement`, and the entry point `<Role>.js`.

| Character | Notes |
|-----------|-------|
| Warrior — Ulric | `weapon_burst()` (the per-swing candy-cane swap) in Combat; cleave/agitate/stomp/taunt in Skills (the **Rime Djinn shell stomp** is in `Encounters/Rime Djinn.js`); `warrior_engage_step()` in Movement |
| Healer — Myras | **The tank.** Pull logic and `effective_aggro_cap()` in Combat; curse/absorb/zap in Skills; the `fight` rule (camp/boss loadouts, luck at the kill) in Equipment |
| Ranger — Riva | Shot chooser (`shot_apiercing()`, `coop_boss_only()`) in Combat; mark/supershot in Skills |
| Merchant — Riff | Split into Stand, Inventory, Exchange, Gear, Gathering, Party, Draughts (Myras's Cipher Draughts, on regular delivery runs only), Upkeep, Upgrading, Lolipop Push, Pouchbow Push (temporary: `pouchbow_push()`, +9 → +10), Totem Trade (temporary: the first frostfang goes to the merchant sichi on US IV for a Paleclaw Totem, switching servers and back; `totem_status()`), Crafting, Cipher (the Witch's Cipher as a sniper: he waits at the Witch and brews in one burst once his crack odds reach 90%, or in the day's last 45s; ingredient buying). `Merchant Task Loop.js` **must load last**. `lolipop_push()` (Lolipop Push) is the on-demand ololipop +10 run |

**Tools** (run outside the game)

| File | Role |
|------|------|
| `Error Sink.py` / `Install Error Sink.ps1` | **Serves the bot's code** (`/code/main`, `/code/<sha>/<path>`, read from git) and is the local HTTP sink for `errlog_sample()` pushes → `errors.json`, `errors_timeline.jsonl`, and the `errlog_archive()` lane → `ledger.jsonl`, `tracker.jsonl`, `survey.jsonl`, `odino_waves.jsonl`; `/snapshot` → `snapshots.jsonl` (the harness's fixture source); logon-task installer |
| `Data Store.py` | `al_data.sqlite`, rebuilt incrementally from the `.jsonl` archives (the sink runs `ingest` every 15 min). `python "Tools/Data Store.py" survey` prints the survey results; `status` is the status page's JSON; `compare A B` judges one build (or time range) against another at the same home; `skills`, `weapons`, `pulls`, `time`, `before-danger`, `mana` and `uptime` answer questions from the decision log, and `loot`, `heals`, `cc`, `targets` and `phoenix` from their own archives |
| `Party Model.js` | Node, run outside the game: the server's stat pipeline for Ulric and Riva over the game's own `data.js` and `calculate_item_properties()`. `calibrate`, `mana`, `slots`, `upgrades`, `achievements`, `json` (→ `party_model.json`, refreshed by the sink every 15 min) |
| `Status Page.html` | The status page, served by the sink at `http://127.0.0.1:8787/`: `/api/live` every 1s (the characters' 📊 snapshots, memory only), `/api/status` every 15s |
| `Probe.py` | Steam client only (the party runs in Firefox since 12-08: Design Notes → Firefox). `python Tools/Probe.py "<expression>"`: evaluates an expression in each character's bot frame over the client's DevTools port (read-only checks without a reload). The port and the anti-throttling flags are the client's WebView2 arguments in the registry (Design Notes → the client flags) |
| `Lint.py` | `python Tools/Lint.py`: duplicate globals, orphaned ternaries, constant conditions |

---

## Code Conventions

- **Naming:** `snake_case` functions and variables; `UPPER_SNAKE_CASE` constants; `_` prefix for internals. File and folder names are space-separated words (`Global Config.js`): a folder names what it contains, a file names what it does.
- **Formatting:** tabs; double quotes (single only to avoid escaping, template literals for interpolation); K&R braces; semicolons.
- **Structure:** a local `CONFIG` at the top of each character file; `// ---...--- //` dash-block section headers; loops through `every()` (a combat loop's body is `<name>_tick`, started by `<name>()`); movement returns Promises.
- **Equipment swaps have no cooldown.** Swaps react in milliseconds, and no equip path waits on a timer, a hold or a server refusal. The reference is the warrior's cleave: arm, skill, restore in one burst, then return. Potions are unrelated to equipment, cooldowns included.
- **Zero code comments.** No explanatory, WHY or JSDoc comments; put the reasoning in `Design Notes.md` instead. Section-header dividers are structural, and commented-out code is not a comment either: leave it, and ask before removing it.

---

## Party

- **Leaders:** `Ulric` (Warrior) leads the game party (`PARTY_LEADER`: invites); `Myras` leads movement (`MOVEMENT_LEADER`: the others follow her, and she holds for them). **Members:** `Riva` (Ranger), `Myras` (Healer), `Riff` (Merchant, usually on another map, so `get_player("Riff")` returning null is normal).
- Riff supports the others: delivers potions, collects loot, upgrades.

### The Healer tanks — not the Warrior

This is the most commonly mis-assumed thing about the party.

- `Warrior Combat.js` sets `cache.tank_entity = get_entity("Myras")`; warrior skill and equipment decisions read that, not `character`.
- Myras deliberately pulls untargeted monsters while `monsters_targeting_me() < effective_aggro_cap()`, a cap that scales with MP. The count is the server's `character.targets`: every monster on her, off-screen ones included (since 10-16). Aggro is a resource she spends mana on.
- Ulric's `agitate` feeds her (it refuses when she is dead/missing or more than 100 away), his stomp protects *her*, and his `hardshell`/`charge` are commented out. Low-HP checks like `tank.hp < tank.max_hp * 0.6` mean *her* HP.
- Target priority: Warrior `["Myras"]` (kill what she holds); Healer `["Ulric", "Myras"]` (pull what hits him, then hold it).
- Her pulls are limited by `effective_aggro_cap()` alone, with no HP gate: she outlasts the others. She pulls nothing while Ulric or Riva is dead or off her map.
- Her healing is reactive, with no prediction: heal whoever is missing a delivered heal (70% of one for herself; weighted toward herself, and always herself under 60%), party heal anyone under 60% back over 70% down to 10% MP. Design Notes → Healer Skills → How she heals.

So survivability work (damage projection, panic, defensive gear, escape) belongs on the **Healer**. The Warrior gets damage, positioning and aggro donation.

---

## What to Avoid

- Module syntax, TypeScript, transpilation, build tools, `package.json`
- Removing commented-out code without asking
- Speculative multi-file refactors (hard to test without the live game)
- Error handling for impossible game states (e.g. `character` being null)
- Centralizing config unless asked. Each file's `CONFIG` is intentionally local. `Global Config.js` holds only values that were identical in all three fighters (`LOOTING_DEFAULTS`, `POTION_DEFAULTS`, `EQUIPMENT_DEFAULTS`, `PANIC_ORB_SET`), spread and overridden per character
- Merging a dungeon's `flags` into `CONFIG`. They are contextual overrides read at the decision they affect; merging would mean ~20 dungeon-only keys, a mutable `CONFIG`, and an apply/revert lifecycle that can leave stale overrides

---

## Deploying (merge to local `main`; push is the backup)

The characters load their code from this PC. The error sink (`Tools/Error Sink.py`, a logon task that restarts itself) serves `/code/main`, the commit `main` is on, and `/code/<sha>/<path>`, any `.js` file as committed at that SHA. Files are read from git, never the working tree, so only what has been merged to `main` can run, and one load never mixes two commits. `Code Loader.js` in slot 1 asks for `main`, sets `__AL_BASE__` to that commit and evals Bootstrapper. If the sink isn't answering, it retries every 5s. GitHub is not read by the bot.

- **Deploy = commit on local `main`.** Work happens on `main` (the `overhaul` staging branch was merged and deleted 2026-10-15). A commit is live at the next reload: the user's, the 11:55 and 23:55 self-reload, or a watchdog reload. So **a commit on local `main` ships whether or not it is pushed**.
- **Verify:** `curl -s http://127.0.0.1:8787/code/main` prints the same SHA as `git rev-parse main`. After a reload, each character's `__AL_BASE__` ends in that SHA.
- **Backup = push.** Push `main` to GitHub after committing. There is no purge or CDN verify any more.
- A full load from local disk takes about 1s for all 98 files (5.5–6.5s from jsDelivr, measured 2026-10-15).

Loader facts:

- Paste `Code Loader.js` into slot 1 **once**, replacing the whole slot. Two copies load everything twice: the `Core Systems` files can't re-declare their `const`s and define nothing, while the first copy's loops run against a stale `character`.
- The base must serve executable script with CORS. The sink sends `application/javascript`, `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Private-Network: true`, and loading from `127.0.0.1` was tested in all four live pages (fetch, `<script>` and jQuery `dataType: "script"`).
- `log_msg()` and `game_log()` write to the **in-game** log, not the browser console. Ask for the in-game log when diagnosing.

---

## Testing

`Tests/` holds an offline harness that boots the bot in Node over the game's own `runner_functions.js`, `runner_compat.js` and `data.js`. `node Tests/Harness.js load` boots all four roles (and again with each load stage reversed); `check` replays every fixture in `Tests/fixtures` (live moments recorded by the snapshot recorder, plus synthetic scenes) and compares each character's decisions with its golden; `smoke` fires every socket event and runs every loop for three rounds. `Tests/Follow Sim.js` simulates a follower behind Myras over the game's geometry, `Tests/Nav Bench.js` times the navigator and checks its paths, `Tests/Route Bench.js` lists and times cross-map routes, and `Tests/Journey Sim.js` runs a journey through the real `smarter_move()` and the game's executor. Record a golden on the code before a change (`golden <fixture.json>`), then change the code and `check`: a pure move keeps every golden. Whether a change farms better is still measured live with `python "Tools/Data Store.py" compare`. `python Tools/Lint.py` catches cross-file global collisions, checks every role's `CONFIG` (each key is read somewhere, each key read exists: `Tests/Config Check.js`, over the role booted in the harness, commented-out code counting as a read) and runs the ratchet before a push: a legacy-pattern count per file may go down, never up (among them `unreferenced` globals, `empty_catch` and `console_error`) (lower `Tests/lint_baseline.json` with `--baseline` in the commit that removes one).

**Every commit:**
1. `python Tools/Lint.py` with no new problems, and no ratchet count raised. If a count dropped, lower the baseline in the same commit.
2. `node Tests/Harness.js load`: all four roles boot.
3. `node Tests/Harness.js check`: goldens identical, or re-recorded with the reason in the commit message.
4. Commit on `main`, which is the deploy, and push it as the backup.
5. After the next reload, read `errors.json` for new buckets and `danger.jsonl` for close calls over the first hour. A new bucket or a death that names a changed subsystem means the change is worse, without waiting for the ledger.
6. A change to how the party plays waits for the user's go-ahead, goes live alone, and gets `python "Tools/Data Store.py" compare <old> <new> --home <home> --tier behaviour` (12 windows each side) before the next one. `worse` means revert it; don't fix forward on top of a regression.

---

## References

- [`Design Notes.md`](Design%20Notes.md): why each system works the way it does
- [`Game API Reference.md`](Game%20API%20Reference.md): game engine internals (API signatures and reject reasons, socket events, `character`/`G`/`S`, combat and movement internals). Check it before changing combat, movement or item code.
- [`Architecture.md`](Architecture.md) (how the parts fit, and who owns each decision), [`Diagnostics.md`](Diagnostics.md) (reading `errors.json`)
