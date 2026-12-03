// --------------------------------------------------------------------------------------------------------------------------------- //
// WARRIOR MOVEMENT — the scorer that puts the warrior where his damage is highest
// --------------------------------------------------------------------------------------------------------------------------------- //

var WARRIOR_POSITION_SCALE = 100;

function cleave_targets_at(x, y) {
	const radius = G.skills.cleave.range;
	const probe = { x, y, awidth: get_width(character), aheight: get_height(character) };
	let count = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead) continue;
		const gap = distance(probe, e);
		if (!encounter_allows("cleave", e)) {
			if (gap < radius + SKILL_BLOCKER_MARGIN) return 0;
			continue;
		}
		if (e.visible && gap < radius) count++;
	}
	return count;
}

function warrior_reposition_scorer() {
	const primary = cache.target;
	if (!primary || primary.dead) return null;

	const set_name = weapon_set_to_restore();
	if (!set_name) return null;

	const base = set_damage_value(set_name, warrior_weapon_pool(), 1);
	if (base === null || base <= 0) return null;

	const here_targets = cleave_targets_at(character.x, character.y);
	const here_cleave = cleave_contribution(set_name, here_targets);
	const here = base * here_cleave.uptime + here_cleave.dps;
	if (here <= 0) return null;

	const reach = character.range * 0.9;
	const probe = { x: 0, y: 0, awidth: get_width(character), aheight: get_height(character) };

	return (x, y) => {
		if (Math.hypot(primary.x - x, primary.y - y) > reach) return null;
		probe.x = x;
		probe.y = y;
		if (distance(probe, primary) < SWAP_TRICK_MIN_GAP) return null;

		const targets = cleave_targets_at(x, y);
		const cleave = cleave_contribution(set_name, targets);
		return ((base * cleave.uptime + cleave.dps) / here) * WARRIOR_POSITION_SCALE;
	};
}

var WARRIOR_DETOUR_DIRECTIONS = 16;
var WARRIOR_DETOUR_RADII = [80, 160, 320];
var WARRIOR_DETOUR_ARRIVE = 10;
var WARRIOR_DETOUR_SEARCH_MS = 1000;
var WARRIOR_REGOAL_PX = 8;

var SWAP_TRICK_MIN_GAP = 4;
var SWAP_TRICK_EDGE_GAP = 12;
var WARRIOR_CHASE_GAP = 20;

var _warrior_detour = null;
var _warrior_detour_at = 0;

function warrior_detour_point(goal) {
	let best = null;
	for (const r of WARRIOR_DETOUR_RADII) {
		for (let i = 0; i < WARRIOR_DETOUR_DIRECTIONS; i++) {
			const a = (2 * Math.PI * i) / WARRIOR_DETOUR_DIRECTIONS;
			const x = character.real_x + Math.cos(a) * r;
			const y = character.real_y + Math.sin(a) * r;
			if (!can_move_to(x, y)) continue;
			if (!can_move({ map: character.map, x, y, going_x: goal.x, going_y: goal.y, base: character.base })) continue;
			const cost = r + Math.hypot(goal.x - x, goal.y - y);
			if (!best || cost < best.cost) best = { x, y, cost };
		}
	}
	return best;
}

function engage_point(target) {
	const gap = Math.min(SWAP_TRICK_EDGE_GAP, character.range / 2);
	const angle = Math.atan2(character.y - target.y, character.x - target.x);
	const r = centre_distance_for_gap({ x: target.x, y: target.y, entity: target }, angle, gap);
	return { x: target.x + Math.cos(angle) * r, y: target.y + Math.sin(angle) * r };
}

function heading_to(goal) {
	return character.moving && Math.hypot(character.going_x - goal.x, character.going_y - goal.y) <= WARRIOR_REGOAL_PX;
}

function warrior_close_in(target) {
	const goal = engage_point(target);
	if (heading_to(goal)) return;

	if (local_move(goal.x, goal.y)) {
		_warrior_detour = null;
		return;
	}

	if (_warrior_detour
		&& Math.hypot(character.x - _warrior_detour.x, character.y - _warrior_detour.y) <= WARRIOR_DETOUR_ARRIVE) {
		_warrior_detour = null;
	}

	if (!_warrior_detour) {
		const now = Date.now();
		if (now - _warrior_detour_at < WARRIOR_DETOUR_SEARCH_MS) return;
		_warrior_detour_at = now;
		_warrior_detour = warrior_detour_point(goal);
		if (!_warrior_detour) return;
	}

	if (!character.moving) move(_warrior_detour.x, _warrior_detour.y);
}

function warrior_clear_overlap(target) {
	if (character.moving) return false;
	if (distance(character, target) >= SWAP_TRICK_MIN_GAP) return false;

	const goal = engage_point(target);
	if (!local_move(goal.x, goal.y)) return false;

	errlog_count("swap trick overlap cleared");
	return true;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// STANDOFF — where every cleave hit can roll sugar rush: the target in reach, no monster on top of him
// --------------------------------------------------------------------------------------------------------------------------------- //

var STANDOFF_MIN_GAP = 8;
var STANDOFF_GAPS = [12, 22, 32];
var STANDOFF_ANGLES = 24;
var STANDOFF_DAMAGE_WEIGHT = 4;
var STANDOFF_TRAVEL_WEIGHT = 0.01;
var STANDOFF_REGOAL_MS = 200;
var STANDOFF_ARRIVE_PX = 4;

var _standoff_at = 0;

function standoff_wanted(target) {
	if (!experiment_value("warrior_standoff", false)) return false;
	return target.mtype === home && CONFIG.equipment.cleave_maps.includes(character.map);
}

function standoff_score(probe, target) {
	const gap = distance(probe, target);
	if (gap < STANDOFF_MIN_GAP || gap > character.range - STANDOFF_MIN_GAP) return null;

	const radius = G.skills.cleave.range;
	let total = 0;
	let rolling = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead) continue;
		const d = distance(probe, e);
		if (!encounter_allows("cleave", e)) {
			if (d < radius + SKILL_BLOCKER_MARGIN) return 0;
			continue;
		}
		if (!e.visible || d >= radius) continue;
		total++;
		if (d >= STANDOFF_MIN_GAP) rolling++;
	}
	return total * STANDOFF_DAMAGE_WEIGHT + rolling;
}

function standoff_spot(target) {
	const probe = { x: character.x, y: character.y, awidth: get_width(character), aheight: get_height(character) };
	const here = standoff_score(probe, target);
	const info = { x: target.x, y: target.y, entity: target };

	let best = null;
	let best_value = here === null ? -Infinity : here;
	for (const gap of STANDOFF_GAPS) {
		for (let i = 0; i < STANDOFF_ANGLES; i++) {
			const angle = (2 * Math.PI * i) / STANDOFF_ANGLES;
			const r = centre_distance_for_gap(info, angle, gap);
			probe.x = target.x + Math.cos(angle) * r;
			probe.y = target.y + Math.sin(angle) * r;
			const score = standoff_score(probe, target);
			if (score === null || score <= here) continue;
			const value = score - Math.hypot(probe.x - character.x, probe.y - character.y) * STANDOFF_TRAVEL_WEIGHT;
			if (value <= best_value || !can_move_to(probe.x, probe.y)) continue;
			best_value = value;
			best = { x: probe.x, y: probe.y };
		}
	}
	return { here, best };
}

function warrior_standoff(target) {
	const now = Date.now();
	if (character.moving && now - _standoff_at < STANDOFF_REGOAL_MS) return true;

	const { here, best } = standoff_spot(target);
	if (!best) return here !== null;
	if (heading_to(best) || Math.hypot(best.x - character.x, best.y - character.y) <= STANDOFF_ARRIVE_PX) return true;
	if (here !== null && now - _standoff_at < STANDOFF_REGOAL_MS) return true;
	if (!local_move(best.x, best.y)) return here !== null;

	_standoff_at = now;
	errlog_count(here === null ? "standoff move: target unreachable" : "standoff move: better spot");
	return true;
}

function warrior_engage_step(target) {
	if (!is_in_range(target) || (target.moving && distance(character, target) > WARRIOR_CHASE_GAP)) {
		warrior_close_in(target);
		return true;
	}
	if (standoff_wanted(target)) return warrior_standoff(target);
	return warrior_clear_overlap(target);
}

function warrior_farm_step() {
	const target = cache.target;
	if (target && !target.dead && warrior_engage_step(target)) return;
	default_farm_step();
}

function reposition() {
	orbit_reposition(warrior_reposition_scorer, {
		min_gain: CONFIG.movement.position_min_gain,
		travel_weight: CONFIG.movement.position_travel_weight
	});
}
