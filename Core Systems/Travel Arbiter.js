// --------------------------------------------------------------------------------------------------------------------------------- //
// TRAVEL ARBITER — the single owner of long-range movement for this character: journeys, failures, escalation to town
// --------------------------------------------------------------------------------------------------------------------------------- //

const TRAVEL_REISSUE_MS = 3000;
const TRAVEL_REGOAL_MS = 500;
const TRAVEL_DRIFT = 80;
const TRAVEL_DRIFT_FRACTION = 0.3;
const TRAVEL_ARRIVE = 40;
const TRAVEL_STALL_MS = 8000;
const TRAVEL_STALL_EPS = 30;
const TRAVEL_SEARCH_MAX_MS = 60000;
const TRAVEL_TOWN_AFTER_FAILURES = 2;
const TRAVEL_PROGRESS_RESET = 200;
const TRAVEL_FAILURE_LOG_EVERY = 10;
const TRAVEL_JOURNEY_TIMEOUT_MS = 300000;

let _travel = {
	label: null, active: false, at: 0, interrupt: null, anchor: null, anchor_at: 0, search_since: 0,
	failures: 0, fail_from: null, town: false, released: false,
};

function travel_is_active() {
	return _travel.active;
}

function is_travelling() {
	return travel_is_active() || !!smart.moving;
}

function travel_searching() {
	return !!smart.moving && !!smart.searching && !smart.found;
}

function travel_failures() {
	return _travel.failures;
}

function travel_reset_failures() {
	_travel.failures = 0;
	_travel.fail_from = null;
}

function travel_failed(label, reason) {
	if (_travel.label !== label) return;
	if (!_travel.fail_from) _travel.fail_from = { map: character.map, x: character.x, y: character.y };
	_travel.failures++;
	if (_travel.failures <= TRAVEL_TOWN_AFTER_FAILURES + 1 || _travel.failures % TRAVEL_FAILURE_LOG_EVERY === 0) {
		log_msg("warn", `"${label}" failed (${reason}) — ${_travel.failures} in a row`);
	}
}

function travel_progress_check() {
	const from = _travel.fail_from;
	if (!from) return;
	if (from.map !== character.map
		|| Math.hypot(character.x - from.x, character.y - from.y) > TRAVEL_PROGRESS_RESET) {
		travel_reset_failures();
	}
}

function travel_town_allowed() {
	return _travel.failures >= TRAVEL_TOWN_AFTER_FAILURES && monsters_targeting_me() === 0;
}

function travel_ours() {
	return !!(smart.moving && _travel.interrupt && smart._interrupt === _travel.interrupt);
}

function travel_release() {
	_travel.active = false;
	if (smart.moving) {
		stop_movement("arbiter: released");
		if (character.moving) walk(character.real_x, character.real_y);
		_travel.released = true;
	}
	_travel.interrupt = null;
	_travel.anchor = null;
	_travel.search_since = 0;
}

function travel_arbiter(goal) {
	if (!goal || goal.local) {
		if (goal && goal.passive && travel_ours() && travel_searching()) return true;
		travel_release();
		return false;
	}

	if (goal.hold) {
		travel_release();
		_travel.label = goal.label;
		return true;
	}

	const now = Date.now();
	const label_changed = _travel.label !== goal.label;

	const map = goal.map || character.map;
	const radius = goal.radius || TRAVEL_ARRIVE;

	if (label_changed) travel_reset_failures();
	else travel_progress_check();

	const remaining = map === character.map ? Math.hypot(character.x - goal.x, character.y - goal.y) : Infinity;
	if (remaining <= radius) {
		travel_reset_failures();
		travel_release();
		return false;
	}

	const foreign = smart.moving && !travel_ours();
	const drifted = !smart.moving
		|| smart.map !== map
		|| Math.hypot(smart.x - goal.x, smart.y - goal.y) > Math.max(TRAVEL_DRIFT, remaining * TRAVEL_DRIFT_FRACTION);

	const searching = travel_searching();
	if (searching && !_travel.search_since) _travel.search_since = now;
	if (!searching && _travel.search_since) {
		_travel.search_since = 0;
		_travel.anchor = null;
	}
	const search_overrun = _travel.search_since > 0 && now - _travel.search_since > TRAVEL_SEARCH_MAX_MS;

	const teleporting = is_transporting(character);
	const moved = !_travel.anchor
		|| _travel.anchor.map !== character.map
		|| Math.hypot(character.x - _travel.anchor.x, character.y - _travel.anchor.y) > TRAVEL_STALL_EPS;

	if (moved || teleporting) {
		_travel.anchor = { map: character.map, x: character.x, y: character.y };
		_travel.anchor_at = now;
	}
	const stalled = !moved && !teleporting && !searching && now - _travel.anchor_at > TRAVEL_STALL_MS;

	if (searching && !search_overrun) return true;

	const floor = _travel.released && !smart.moving ? 0 : label_changed ? TRAVEL_REGOAL_MS : TRAVEL_REISSUE_MS;
	if (now - _travel.at > floor && (drifted || foreign || stalled || search_overrun)) {
		const label = goal.label;
		if (stalled) {
			travel_failed(label, `no ground covered in ${TRAVEL_STALL_MS / 1000}s`);
			_travel.anchor_at = now;
		}
		if (search_overrun) travel_failed(label, `pathfinder still searching after ${TRAVEL_SEARCH_MAX_MS / 1000}s`);
		if (smart.moving) stop_movement("arbiter: " + label);
		_travel.at = now;
		_travel.released = false;
		_travel.label = label;
		_travel.active = true;

		const town = travel_town_allowed();
		if (town && !_travel.town) log_msg("warn", `"${label}": no walking route — allowing the town teleport`);
		_travel.town = town;

		Promise.resolve(smarter_move({ map, x: goal.x, y: goal.y }, null, { timeout: TRAVEL_JOURNEY_TIMEOUT_MS, radius, town }))
			.catch(e => {
				if (e && (e.reason === MOVE_NO_PATH || e.reason === MOVE_TIMEOUT_REASON)) travel_failed(label, e.reason);
			});
		_travel.interrupt = smart._interrupt;
		errlog_timeline("journey", `${label} -> ${map} ${Math.round(goal.x)},${Math.round(goal.y)} from ${character.map} ${Math.round(character.real_x)},${Math.round(character.real_y)} ${smart.found ? `routed ${smart.plot.length}` : "game search"}${town ? " town" : ""}${stalled ? " stalled" : ""}${drifted && !stalled ? " drifted" : ""}`);
	}
	return true;
}
