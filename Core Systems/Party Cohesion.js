// --------------------------------------------------------------------------------------------------------------------------------- //
// PARTY COHESION — the fighters walk with the leader, and wait when one falls behind
// --------------------------------------------------------------------------------------------------------------------------------- //

const COHESION_RANGE = 250;
const COHESION_REGROUP = 120;
const COHESION_FOLLOWERS = ["Ulric", "Riva"];
const COHESION_DANGER_HP = 0.5;
const XP_LAG_LEVELS = 0.05;
const XP_LAG_CLEAR = 0.02;
const FOLLOW_RING = 0.8;
const TRAIL_CORNER = 20;
const TRAIL_MAX = 60;
const TRAIL_JUMP = 120;

let _xp_lagging = false;

function cohesion_range() {
	return dungeon_setting("cohesion_range", COHESION_RANGE);
}

function cohesion_regroup() {
	return dungeon_setting("cohesion_regroup", COHESION_REGROUP);
}

function xp_progress(state) {
	if (!state || !state.level) return null;
	return state.level + state.xp / G.levels[state.level];
}

function behind_on_xp() {
	const mine = xp_progress(character);
	if (mine === null) return false;

	let best = mine;
	for (const name of COHESION_FOLLOWERS.concat([MOVEMENT_LEADER])) {
		if (name === character.name) continue;
		const theirs = xp_progress(party_state(name));
		if (theirs !== null && theirs > best) best = theirs;
	}

	const gap = best - mine;
	_xp_lagging = _xp_lagging ? gap > XP_LAG_CLEAR : gap > XP_LAG_LEVELS;
	return _xp_lagging;
}

function party_member_in_danger() {
	if (character.max_hp && !character.rip && character.hp / character.max_hp <= COHESION_DANGER_HP) return character.name;

	for (const name of COHESION_FOLLOWERS.concat([MOVEMENT_LEADER])) {
		if (name === character.name) continue;
		const s = party_state(name);
		if (!s || s.rip || automation_paused(name)) continue;
		if (s.hp / s.max_hp <= COHESION_DANGER_HP) return name;
	}
	return null;
}

let _cohesion_holding = false;
let _cohesion_closing = false;

function home_radius() {
	return (CONFIG.movement.circle_radius || 75) + 20;
}

function is_away_from_home() {
	if (!destination) return false;
	if (!destination.map || !isFinite(destination.x) || !isFinite(destination.y)) return false;
	if (character.map !== destination.map) return true;
	return Math.hypot(character.x - destination.x, character.y - destination.y) > home_radius();
}

function party_in_formation() {
	if (is_travelling()) return true;
	const g = current_goal();
	return !!g && !g.fight && g.local !== "farm" && g.local !== "event" && g.local !== "loot";
}

function cohesion_on() {
	return encounter_home_setting("cohesion", true);
}

function leader_position() {
	if (character.name === MOVEMENT_LEADER || !cohesion_on()) return null;
	const p = party_state(MOVEMENT_LEADER);
	if (!p) return null;
	return { map: p.map, x: p.x, y: p.y, going: p.going || null, speed: p.speed, town: !!p.town, rip: !!p.rip, formation: !!p.formation, disengaging: !!p.disengaging };
}

const PACE_MATCH_PX = 25;
const PACE_FREE_PX = 60;
const PACE_FREE = 500;
const PACE_SEND_MS = 1000;
let _pace = { sent: PACE_FREE, at: 0, matched: false };

function follow_pace(pos, d) {
	if (!pos.formation || !pos.speed) return null;
	if (_pace.matched ? d >= PACE_FREE_PX : d > PACE_MATCH_PX) {
		_pace.matched = false;
		return null;
	}
	_pace.matched = true;
	return Math.round(pos.speed);
}

function convoy_pace(goal) {
	const cap = goal && goal.pace ? goal.pace : PACE_FREE;
	if (!goal || !goal.pace) _pace.matched = false;
	if (cap === _pace.sent) return;
	const now = Date.now();
	if (cap !== PACE_FREE && now - _pace.at < PACE_SEND_MS) return;
	_pace.sent = cap;
	_pace.at = now;
	Promise.resolve(cruise(cap)).catch(() => { });
}

function follow_has_leader() {
	const pos = leader_position();
	return !!pos && !pos.rip;
}

function party_cohesion_hold(event) {
	if (character.name !== MOVEMENT_LEADER || !cohesion_on()) return false;

	const limit = (party_member_in_danger() || _cohesion_holding) ? cohesion_regroup() : cohesion_range();
	const travelling = is_travelling();
	const was_holding = _cohesion_holding;
	let held_for = null;
	_cohesion_holding = COHESION_FOLLOWERS.some(name => {
		const s = party_state(name);
		if (!s || s.rip || automation_paused(name)) return false;
		if (event && s.goal === event.label) return false;
		const far = s.map !== character.map ? !travelling : Math.hypot(s.x - character.x, s.y - character.y) > limit;
		if (!far) {
			delete _cohesion_desync[name];
			return false;
		}
		if (cohesion_desync(name, s)) return false;
		held_for = { name, s };
		return true;
	});
	if (_cohesion_holding && !was_holding) errlog_timeline("cohesion", cohesion_hold_trace(held_for.name, held_for.s, limit));
	return _cohesion_holding;
}

function cohesion_hold_trace(name, s, limit) {
	const told = read_state_cache(name);
	const where = s.map === character.map ? `d=${Math.round(Math.hypot(s.x - character.x, s.y - character.y))}` : `on ${s.map}`;
	return `hold for ${name} ${where} limit=${limit} live=${s.live ? 1 : 0} goal=${told ? told.goal : "-"} age=${told ? Date.now() - told.last_seen : "-"}`;
}

function follow_trace() {
	const pos = leader_position();
	if (!pos) return "";
	const told = read_state_cache(MOVEMENT_LEADER);
	const d = pos.map === character.map ? Math.round(Math.hypot(character.x - pos.x, character.y - pos.y)) : pos.map;
	const crumbs = _trail.map === character.map ? `${_trail.crumbs.length - _trail.next}/${_trail.crumbs.length}` : "x";
	const route = smart.moving ? (smart.found ? "go" : "search") : "-";
	return `d=${d} live=${get_player(MOVEMENT_LEADER) ? 1 : 0} form=${pos.formation ? 1 : 0} lead_mv=${pos.going ? 1 : 0} me_mv=${character.moving ? 1 : 0} route=${route} crumbs=${crumbs} age=${told ? Date.now() - told.last_seen : "-"}`;
}

const COHESION_DESYNC_MS = 5000;
const COHESION_DESYNC_STILL = 10;
let _cohesion_desync = {};

function follower_following(goal) {
	return goal === "with-leader" || goal === "await-town" || /^follow/.test(goal);
}

function cohesion_desync(name, s) {
	const told = read_state_cache(name);
	if (!told || !follower_following(told.goal)) {
		delete _cohesion_desync[name];
		return false;
	}
	const now = Date.now();
	const d = _cohesion_desync[name];
	if (!d || d.map !== told.map || Math.hypot(told.x - d.x, told.y - d.y) > COHESION_DESYNC_STILL) {
		_cohesion_desync[name] = { map: told.map, x: told.x, y: told.y, since: now, logged: false };
		return false;
	}
	if (now - d.since < COHESION_DESYNC_MS) return false;
	if (!d.logged) {
		d.logged = true;
		errlog_count("cohesion desync " + name);
		errlog_sample("cohesion_desync", {
			follower: name,
			follower_goal: told.goal,
			me: { map: character.map, x: Math.round(character.x), y: Math.round(character.y) },
			seen: s.live ? { map: s.map, x: Math.round(s.x), y: Math.round(s.y) } : null,
			told: { map: told.map, x: Math.round(told.x), y: Math.round(told.y), age: now - told.last_seen },
		});
		log_msg("warn", `🧭 ${name} is following me but standing still where I can't see it: not waiting for it`);
	}
	return true;
}

function cohesion_closing(d) {
	if (d > cohesion_range()) _cohesion_closing = true;
	else if (d <= cohesion_regroup()) _cohesion_closing = false;
	return _cohesion_closing;
}

function follower_holds_back(event) {
	if (character.name === MOVEMENT_LEADER) return false;
	const pos = leader_position();
	if (!pos || pos.rip || pos.map !== character.map) return false;
	if (!cohesion_closing(Math.hypot(character.x - pos.x, character.y - pos.y))) return false;
	const c = read_state_cache(MOVEMENT_LEADER);
	return !c || c.goal !== event.label;
}

let _trail = { map: null, crumbs: [], seen: null, leg: null, next: 0 };

function record_leader_trail() {
	const live = get_player(MOVEMENT_LEADER);
	if (!live) return;
	const here = { x: live.x, y: live.y };
	if (_trail.map !== character.map || !_trail.seen || Math.hypot(here.x - _trail.seen.x, here.y - _trail.seen.y) > TRAIL_JUMP) {
		_trail = { map: character.map, crumbs: [], seen: here, leg: null, next: 0 };
	}
	_trail.seen = here;
	const leg = live.moving ? { x: live.going_x, y: live.going_y } : here;
	if (_trail.leg && Math.hypot(leg.x - _trail.leg.x, leg.y - _trail.leg.y) < 1) return;
	const turned_at_end = _trail.leg && Math.hypot(here.x - _trail.leg.x, here.y - _trail.leg.y) < TRAIL_CORNER;
	_trail.crumbs.push(turned_at_end ? _trail.leg : here);
	_trail.leg = leg;
	if (_trail.crumbs.length > TRAIL_MAX) {
		_trail.crumbs.shift();
		_trail.next = Math.max(0, _trail.next - 1);
	}
}

function trail_seen_her() {
	if (_trail.map === character.map) _trail.next = _trail.crumbs.length;
}

function trail_point() {
	if (_trail.map !== character.map) return null;
	const live = get_player(MOVEMENT_LEADER);
	const points = _trail.crumbs.slice(_trail.next);
	const last = live ? { x: live.x, y: live.y, live: true } : _trail.seen;
	if (last) points.push(last);
	for (let i = points.length - 1; i >= 0; i--) {
		const p = points[i];
		if (!can_move_to(p.x, p.y)) continue;
		if (Math.hypot(character.x - p.x, character.y - p.y) > LOCAL_MOVE_SLOP) return p;
		if (p.live) return p;
		_trail.next = Math.min(_trail.crumbs.length, _trail.next + i + 1);
		return null;
	}
	return null;
}

const PASSAGE_RETRY_MS = 1000;
const TRANSPORTER_REACH = 75;
let _passage_sent_at = 0;

function leader_passage(pos) {
	if (_trail.map !== character.map || !_trail.seen) return null;
	const seen = _trail.seen;
	for (const door of G.maps[character.map].doors) {
		if (door[4] !== pos.map) continue;
		if (is_door_close(character.map, door, seen.x, seen.y)) return { to: door[4], s: door[5] || 0, door };
	}
	const place = G.npcs.transporter.places[pos.map];
	if (place === undefined) return null;
	for (const npc of G.maps[character.map].npcs) {
		if (npc.id !== "transporter") continue;
		const at = { x: npc.position[0], y: npc.position[1] };
		if (Math.hypot(at.x - seen.x, at.y - seen.y) < TRANSPORTER_REACH) return { to: pos.map, s: place, at };
	}
	return null;
}

function passage_point(p) {
	if (!p.door) return p.at;
	const spawn = G.maps[character.map].spawns[p.door[6]];
	return { x: spawn[0], y: spawn[1] };
}

function passage_usable(p) {
	if (p.door) {
		return is_door_close(character.map, p.door, character.real_x, character.real_y)
			&& can_use_door(character.map, p.door, character.real_x, character.real_y);
	}
	return Math.hypot(p.at.x - character.real_x, p.at.y - character.real_y) < TRANSPORTER_REACH;
}

function passage_step(goal) {
	const now = Date.now();
	if (now - _passage_sent_at < PASSAGE_RETRY_MS) return;
	_passage_sent_at = now;
	transport(goal.passage.to, goal.passage.s).catch(() => { });
}

function trail_step(goal) {
	step_to(goal.point, LOCAL_MOVE_SLOP);
}

function follow_journey_on() {
	return travel_is_active() && current_goal_label() === "follow";
}

function follow_goal() {
	const pos = leader_position();
	if (!pos || pos.rip) return null;

	const d = pos.map === character.map
		? Math.hypot(character.x - pos.x, character.y - pos.y)
		: Infinity;
	const closing = cohesion_closing(d);
	const pace = follow_pace(pos, d);

	if (pos.town && pos.map === character.map && town_near_spawn()) {
		return { local: "keep", label: "await-town", passive: true, disengage: pos.disengaging };
	}

	if (pos.map !== character.map) {
		const passage = leader_passage(pos);
		if (passage) {
			if (passage_usable(passage)) {
				return { local: "passage", label: "follow-door", passage, chasing: true, disengage: pos.disengaging };
			}
			const at = passage_point(passage);
			if (can_move_to(at.x, at.y)) {
				return { local: "step", label: "follow-door", step: at, chasing: true, disengage: pos.disengaging };
			}
		}
	}

	const fd = CONFIG.movement.follow_distance;
	const arrive = pos.formation ? fd : (closing ? cohesion_regroup() : cohesion_range());
	if (follow_journey_on() && d > cohesion_regroup()) {
		return { label: "follow", map: pos.map, x: pos.x, y: pos.y, radius: Math.min(fd + 30, arrive), chasing: true, disengage: pos.disengaging };
	}
	const near = approach(pos, {
		label: "follow",
		arrive,
		radius: Math.min(fd + 30, arrive),
		ring: fd * FOLLOW_RING,
		aim: pos.formation ? pos.going : null,
		chasing: true,
		disengage: pos.disengaging,
		arrived: { local: pos.formation ? "keep" : "farm", label: "with-leader", pace, disengage: pos.disengaging },
	});
	if (near.local) {
		trail_seen_her();
		near.pace = pace;
		return near;
	}
	const point = pos.map === character.map && trail_point();
	return point ? { local: "trail", label: "follow-trail", point, pace, chasing: true, disengage: pos.disengaging } : near;
}
