// --------------------------------------------------------------------------------------------------------------------------------- //
// TOWN SHORTCUT — channel the town teleport while still walking, and land further along the route
// --------------------------------------------------------------------------------------------------------------------------------- //

const TOWN_MIN_GAIN_MS = 3000;
const TOWN_LANDING_MS = 1500;
const TOWN_RECHECK_MS = 1000;
const TOWN_OWN_MS = 2000;
const TOWN_JUMP_PX = 100;
const TOWN_SPAWN_NEAR = 150;
const TOWN_LANDED_PX = 30;
const TOWN_LANDING_GRACE_MS = 1000;
const TOWN_OWN_CHANGE_GRACE_MS = 500;
const TOWN_LEAD_GONE_GRACE_MS = 1000;
const TOWN_LEAD_SEEN_LANDED_MS = 2500;
const TOWN_PENDING_MS = 1000;
const TOWN_ESCAPE_TARGETS = 5;
const TOWN_CAST_KEY = "AL_town_cast";
const TOWN_CAST_FRESH_MS = 1500;

let _town = { checked_at: 0, cast_at: 0, label: null, mode: null, lead_at: null, channel: null, logged: null };

function town_spawn() {
	const s = G.maps[character.map].spawns[0];
	return { x: s[0], y: s[1] };
}

function plot_leg() {
	const leg = [{ x: character.real_x, y: character.real_y }];
	if (character.moving) leg.push({ x: character.going_x, y: character.going_y });
	for (const node of smart.plot) {
		if (node.map !== character.map || node.transport || node.town) break;
		leg.push(node);
	}
	return leg;
}

function walk_saved_by_town(leg) {
	let along = 0;
	for (let i = 1; i < leg.length; i++) along += Math.hypot(leg[i].x - leg[i - 1].x, leg[i].y - leg[i - 1].y);
	const from_spawn = nav_path(character.map, town_spawn(), leg[leg.length - 1]);
	return from_spawn ? along - from_spawn.length : 0;
}

function party_untargeted() {
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead) continue;
		if (e.target === character.name || COHESION_FOLLOWERS.includes(e.target)) return false;
	}
	return true;
}

function town_near_spawn() {
	const s = town_spawn();
	return Math.hypot(character.real_x - s.x, character.real_y - s.y) <= TOWN_SPAWN_NEAR;
}

function town_allowed_here() {
	return !character.rip && !G.maps[character.map].instance && !in_dungeon() && !town_near_spawn();
}

function town_shortcut_eligible() {
	return town_allowed_here() && monsters_targeting_me() === 0;
}

function town_copy_eligible() {
	return town_allowed_here() && monsters_targeting_me() <= TOWN_ESCAPE_TARGETS;
}

function town_note(event, ch) {
	errlog_count("town shortcut " + event);
	errlog_timeline("town", `${event} ${ch.mode}${ch.label ? " " + ch.label : ""} @${Math.round(character.x)},${Math.round(character.y)} ${character.map}`);
}

function town_channel_active() {
	return town_channelling() || Date.now() - _town.cast_at < TOWN_PENDING_MS;
}

function leader_cast_fresh() {
	const cast = storage_read(TOWN_CAST_KEY);
	return cast && cast.map === character.map && Date.now() - cast.at < TOWN_CAST_FRESH_MS ? cast : null;
}

function town_cast(label, mode, lead_at) {
	_town.cast_at = Date.now();
	if (mode === "own" && character.name === MOVEMENT_LEADER) {
		storage_write(TOWN_CAST_KEY, { at: _town.cast_at, map: character.map, x: Math.round(character.real_x), y: Math.round(character.real_y) });
	}
	_town.label = label;
	_town.mode = mode;
	_town.lead_at = lead_at;
	town_teleport();
}

function town_cancel(ch, reason) {
	ch.mine = false;
	cancel_town_channel();
	town_note("cancelled", ch);
	log_msg("event", `🌀 Town teleport cancelled — ${reason}`);
}

function town_channel_watch(ch) {
	if (!ch.mine || ch.landed || ch.mode === "join" || ch.lead_landed) return;
	if (ch.mode === "own") {
		const g = current_goal();
		if ((g && g.hold) || (travel_is_active() && current_goal_label() === ch.label)) {
			ch.changed_at = 0;
			return;
		}
		if (!ch.changed_at) {
			ch.changed_at = Date.now();
			return;
		}
		if (Date.now() - ch.changed_at < TOWN_OWN_CHANGE_GRACE_MS) return;
		town_cancel(ch, "the journey changed");
		return;
	}
	const lead = get_player(MOVEMENT_LEADER);
	const now = Date.now();
	if (lead && lead.c.town) {
		ch.lead_at = { x: lead.x, y: lead.y };
		if (!ch.lead_seen_at || ch.lead_gone_at) ch.lead_seen_at = now;
		ch.lead_gone_at = 0;
		return;
	}
	const s = town_spawn();
	if (!lead
		|| Math.hypot(lead.x - ch.lead_at.x, lead.y - ch.lead_at.y) > TOWN_JUMP_PX
		|| Math.hypot(lead.x - s.x, lead.y - s.y) <= TOWN_LANDED_PX
		|| (ch.lead_seen_at && now - ch.lead_seen_at >= TOWN_LEAD_SEEN_LANDED_MS)) {
		ch.lead_landed = true;
		return;
	}
	if (!ch.lead_gone_at) {
		ch.lead_gone_at = now;
		return;
	}
	if (now - ch.lead_gone_at < TOWN_LEAD_GONE_GRACE_MS) return;
	town_cancel(ch, `${MOVEMENT_LEADER} stopped hers`);
}

function leader_waiting_at_spawn() {
	const pos = leader_position();
	const s = town_spawn();
	return pos.map === character.map
		&& Math.hypot(pos.x - s.x, pos.y - s.y) <= TOWN_SPAWN_NEAR
		&& Math.hypot(character.x - pos.x, character.y - pos.y) > cohesion_range();
}

function town_copy_leader() {
	if (!follow_has_leader() || !town_copy_eligible()) return false;
	const lead = get_player(MOVEMENT_LEADER);
	const cast = leader_cast_fresh();
	const mode = (lead && lead.c.town) || cast ? "copy" : leader_waiting_at_spawn() ? "join" : null;
	if (!mode) return false;
	if (Date.now() - _town.cast_at < TOWN_RECHECK_MS) return true;
	if (_town.logged !== mode) {
		_town.logged = mode;
		log_msg("event", mode === "copy" ? `🌀 Following ${MOVEMENT_LEADER}'s town teleport` : `🌀 Teleporting to ${MOVEMENT_LEADER} at the spawn`);
	}
	town_cast(null, mode, mode === "copy" ? (lead ? { x: lead.x, y: lead.y } : { x: cast.x, y: cast.y }) : null);
	return true;
}

function town_shortcut_plan() {
	if (follow_has_leader() || !town_shortcut_eligible()) return;
	if (!smart.moving || smart.use_town) return;
	const goal = current_goal();
	if (!goal || goal.local || goal.hold) return;
	if (!party_untargeted()) return;
	const first = smart.plot[0];
	if (first && !first.transport && !first.town && (first.map !== character.map || !can_move_to(first.x, first.y))) return;

	const now = Date.now();
	if (now - _town.checked_at < TOWN_RECHECK_MS) return;
	_town.checked_at = now;

	const saved_ms = walk_saved_by_town(plot_leg()) / character.speed * 1000 - G.conditions.town.duration - min_ping() - TOWN_LANDING_MS;
	if (saved_ms < TOWN_MIN_GAIN_MS) return;

	errlog_count("town shortcut cast");
	if (_town.logged !== goal.label) {
		_town.logged = goal.label;
		log_msg("event", `🌀 Town shortcut on "${goal.label}" — saves ~${Math.round(saved_ms / 1000)}s`);
	}
	town_cast(goal.label, "own", null);
}

function town_shortcut_check() {
	const ch = _town.channel;
	if (ch && !ch.landed) town_landed();
	if (town_channelling()) {
		if (!_town.channel) {
			const mine = Date.now() - _town.cast_at < TOWN_OWN_MS;
			_town.channel = { mine, mode: _town.mode, label: _town.label, lead_at: _town.lead_at, landed: false, gone_at: 0 };
			if (mine) town_note("channelling", _town.channel);
		}
		_town.channel.gone_at = 0;
		return town_channel_watch(_town.channel);
	}
	if (ch) {
		if (!ch.landed) {
			if (!ch.gone_at) ch.gone_at = Date.now();
			if (Date.now() - ch.gone_at < TOWN_LANDING_GRACE_MS) return;
			if (ch.mine) town_note("interrupted", ch);
		}
		_town.channel = null;
	}
	if (town_copy_leader()) return;
	town_shortcut_plan();
}

let _map_seen = null;

function map_changed() {
	if (character.map === _map_seen) return;
	const from = _map_seen;
	_map_seen = character.map;
	if (!from) return;
	errlog_timeline("map", `${from} -> ${character.map} @${Math.round(character.real_x)},${Math.round(character.real_y)} ${current_goal_label() || "-"}`);
}

function town_landed() {
	const ch = _town.channel;
	if (!ch || ch.landed) return;
	const s = town_spawn();
	if (Math.hypot(character.real_x - s.x, character.real_y - s.y) > TOWN_LANDED_PX) return;
	ch.landed = true;
	_town.logged = null;
	town_note("landed", ch);
	if (!smart.moving) return;
	const plot = nav_world_plot(smart, smart.use_town);
	if (plot) smart.plot = plot;
}
