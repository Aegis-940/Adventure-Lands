// --------------------------------------------------------------------------------------------------------------------------------- //
// EVENTS — live boss/seasonal targets, and the goal that walks the party to them
// --------------------------------------------------------------------------------------------------------------------------------- //

function announce_game_event(data) {
	if (!data?.name) return;
	log_msg("event", `[Event] ${data.name} spawned`);
}

const EVENT_JOIN_RETRY_MS = 5000;
const EVENT_REACH = 0.8;
let _last_event_join = 0;
let _event_join_wanted = null;

function event_join_send() {
	const name = _event_join_wanted;
	_event_join_wanted = null;
	if (!name || Date.now() - _last_event_join <= EVENT_JOIN_RETRY_MS) return;
	_last_event_join = Date.now();
	join(name).catch(() => { });
}

function engage_hp_ok(e) {
	return boss_engageable(e.name, e.data);
}

function event_goal() {
	const tree = holiday_tree_goal();
	if (tree) return tree;

	const target = best_event_target();
	boss_field_watch(target);

	if (!target) {
		if (character.ctype === "priest" && boss_field_draining()) {
			return { local: "loot", label: "boss-loot", passive: true };
		}
		return null;
	}

	const label = "event-" + target.name;
	const seen = event_monster(target.name);

	if (target.join === true && !seen) {
		if (target.wait && character.map === target.data.map) return event_wait_goal(target, label);
		_event_join_wanted = target.name;
		return null;
	}

	if (seen) boss_watch(seen);
	if (seen && seen.target === character.name && kite_ring(seen)) {
		return { local: "kite", pursuit: true, label, event: target.name };
	}
	if (seen && !boss_strayed(seen)) {
		const stand = event_stand_point(target.name, seen);
		const place = event_place(target, seen);
		const fights_from_here = is_in_range(seen, "attack") && !event_spot_wanted(target, seen);
		if (fights_from_here || can_move_to(stand.x, stand.y)
			|| Math.hypot(character.x - stand.x, character.y - stand.y) <= EVENT_STAND_ARRIVE
			|| Math.hypot(character.x - place.x, character.y - place.y) <= EVENT_PLACE_ARRIVE) {
			return { local: "event", pursuit: true, label, event: target.name };
		}
		return { pursuit: true, label, event: target.name, map: character.map, x: place.x, y: place.y, radius: EVENT_PLACE_ARRIVE };
	}

	if (target.join) {
		const area = boss_home_area(seen);
		return { label, map: character.map, x: (area[0] + area[2]) / 2, y: (area[1] + area[3]) / 2, radius: EVENT_PLACE_ARRIVE, disengage: true };
	}

	const at = event_location(target);
	if (!at.map || !isFinite(at.x) || !isFinite(at.y)) return null;

	return { label, map: at.map, x: at.x, y: at.y, radius: EVENT_PLACE_ARRIVE, disengage: true };
}

function event_location(target) {
	return target.map ? target : target.data;
}

function event_wait_goal(target, label) {
	if (Math.hypot(character.x - target.wait.x, character.y - target.wait.y) <= EVENT_PLACE_ARRIVE) return { local: "keep", label };
	return { label, map: character.map, x: target.wait.x, y: target.wait.y, radius: EVENT_PLACE_ARRIVE };
}

function event_place(target, boss) {
	return target.spot || (target.join ? boss : event_location(target));
}

const BOSS_WATCH_MS = 10000;
let _boss_watch_at = 0;

function boss_watch(boss) {
	const now = Date.now();
	if (now - _boss_watch_at < BOSS_WATCH_MS) return;
	_boss_watch_at = now;

	const pct = boss.max_hp ? Math.round((100 * boss.hp) / boss.max_hp) : 0;
	const flags = [boss_strayed(boss) && "strayed", panicking && "panic"].filter(Boolean).join(" ");
	errlog_timeline("boss_watch",
		`${boss.mtype} ${pct}% -> ${boss.target || "none"} @${Math.round(boss.x)},${Math.round(boss.y)}`
		+ ` | me @${Math.round(character.x)},${Math.round(character.y)} d${Math.round(distance(character, boss))}`
		+ ` hp${Math.round((100 * character.hp) / character.max_hp)}% ${current_goal_label() || "-"} ${flags}`);
}

function event_step(event_type, engage_step) {
	const boss = event_monster(event_type);
	if (!boss) return;
	if (event_spot_step(event_type, boss)) return;
	return engage_on_foot(boss, engage_step);
}

const EVENT_SPOT_RADIUS = 50;
const EVENT_SPOT_BOSS_REACH = 100;
const EVENT_STAND_ARRIVE = 20;
const EVENT_PLACE_ARRIVE = 60;

function event_rule_here() {
	return EVENT_LOCATIONS.find(e => e.avoid && parent.S[e.name]?.live && parent.S[e.name].map === character.map) || null;
}

function at_event_spot(entry) {
	return Math.hypot(character.x - entry.spot.x, character.y - entry.spot.y) <= EVENT_SPOT_RADIUS;
}

function event_spot_wanted(entry, boss) {
	return !!entry.spot && !at_event_spot(entry)
		&& Math.hypot(boss.x - entry.spot.x, boss.y - entry.spot.y) <= EVENT_SPOT_BOSS_REACH;
}

function event_stand_point(event_type, boss) {
	const entry = EVENT_LOCATIONS.find(e => e.name === event_type);
	return event_spot_wanted(entry, boss) ? entry.spot : engage_point(boss);
}

function event_spot_step(event_type, boss) {
	const entry = EVENT_LOCATIONS.find(e => e.name === event_type);
	if (!event_spot_wanted(entry, boss)) return false;
	if (character.moving && Math.hypot(character.going_x - entry.spot.x, character.going_y - entry.spot.y) <= EVENT_SPOT_RADIUS) return true;
	return local_move(entry.spot.x, entry.spot.y);
}

function pursued_boss() {
	const g = current_goal();
	return g && g.pursuit ? event_monster(g.event) : null;
}

function kited_boss() {
	const g = current_goal();
	return g && g.local === "kite" ? event_monster(g.event) : null;
}

function kite_step(event_type) {
	const boss = event_monster(event_type);
	if (boss) orbit_away(kite_ring(boss), boss);
}

function best_event_target() {
	const alive_sorted = EVENT_LOCATIONS
		.filter(e => setting("boss_" + e.name))
		.map(e => ({ ...e, data: parent.S[e.name] }))
		.filter(e => e.data?.live)
		.filter(e => engage_hp_ok(e))
		.map(e => ({ ...e, seen: !!event_monster(e.name) }))
		.sort((a, b) => (!!a.rescue - !!b.rescue) || (b.seen - a.seen) || event_hp_fraction(a.data) - event_hp_fraction(b.data));

	return alive_sorted.length ? alive_sorted[0] : null;
}

function event_hp_fraction(data) {
	return data.max_hp ? data.hp / data.max_hp : 1;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// HOLIDAY TREE — the New Year Tree's Holiday Spirit on every fighter: whoever stands by it takes it, and the party goes to it
// --------------------------------------------------------------------------------------------------------------------------------- //

const HOLIDAY_TREE_REACH = 280;
const HOLIDAY_TREE_ARRIVE = 200;
const HOLIDAY_TREE_TOUCH_MS = 2000;
const HOLIDAY_TREE_WAIT_MS = 60000;
const HOLIDAY_TREE_BACKOFF_MS = 15 * 60000;

let _holiday_wait_since = 0;
let _holiday_backoff_until = 0;

function holiday_tree_near() {
	const tree = G.maps.main.ref.newyear_tree;
	return character.map === "main" && Math.hypot(character.x - tree.x, character.y - tree.y) <= HOLIDAY_TREE_REACH;
}

function holiday_spirit_missing() {
	return DUNGEON_PARTY.filter(name => name === character.name
		? !character.s.holidayspirit
		: party_state(name)?.holiday_spirit === false);
}

function holiday_tree_touch() {
	if (!parent.S.holidayseason || character.s.holidayspirit || !holiday_tree_near()) return;
	parent.socket.emit("interaction", { type: "newyear_tree" });
}

function holiday_tree_goal() {
	const now = Date.now();
	if (!parent.S.holidayseason || now < _holiday_backoff_until || !holiday_spirit_missing().length) {
		_holiday_wait_since = 0;
		return null;
	}
	if (!holiday_tree_near()) {
		_holiday_wait_since = 0;
		const tree = G.maps.main.ref.newyear_tree;
		return { label: "holiday-tree", map: "main", x: tree.x, y: tree.y, radius: HOLIDAY_TREE_ARRIVE, disengage: true };
	}
	if (!_holiday_wait_since) _holiday_wait_since = now;
	if (now - _holiday_wait_since > HOLIDAY_TREE_WAIT_MS) {
		_holiday_backoff_until = now + HOLIDAY_TREE_BACKOFF_MS;
		log_msg("warn", `Holiday tree: ${holiday_spirit_missing().join(", ")} still without Holiday Spirit after ${HOLIDAY_TREE_WAIT_MS / 1000}s — trying again in ${HOLIDAY_TREE_BACKOFF_MS / 60000} min.`);
		return null;
	}
	return { local: "keep", label: "holiday-tree", disengage: true };
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOSS FIELD — the healer drains the chests where the boss fell before the party moves on
// --------------------------------------------------------------------------------------------------------------------------------- //

const BOSS_LOOT_GRACE_MS = 20000;
const BOSS_LOOT_LINGER_MS = 3000;
const BOSS_LOOT_REACH = 200;

let _boss_field = null;

function boss_field_watch(target) {
	if (target) {
		_boss_field = { map: character.map, at: Date.now() };
		return;
	}
	if (!_boss_field) return;
	if (character.map !== _boss_field.map || Date.now() - _boss_field.at > BOSS_LOOT_GRACE_MS) {
		_boss_field = null;
	}
}

function boss_field_draining() {
	if (!_boss_field) return false;
	if (get_num_chests() > 0) {
		_boss_field.chest_at = Date.now();
		return true;
	}
	return !!_boss_field.chest_at && Date.now() - _boss_field.chest_at < BOSS_LOOT_LINGER_MS;
}

function nearest_chest() {
	const chests = get_chests();
	let best = null;
	let best_distance = Infinity;

	for (const id in chests) {
		const chest = chests[id];
		const d = Math.hypot(character.x - chest.x, character.y - chest.y);
		if (d < best_distance) {
			best_distance = d;
			best = chest;
		}
	}

	return best;
}

function loot_step() {
	const chest = nearest_chest();
	if (!chest) return;
	if (Math.hypot(character.x - chest.x, character.y - chest.y) <= BOSS_LOOT_REACH) return;
	local_move(chest.x, chest.y);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("World Events", () => {
	on_game_event = announce_game_event;
	every("holiday tree", { ms: HOLIDAY_TREE_TOUCH_MS }, holiday_tree_touch);
});
