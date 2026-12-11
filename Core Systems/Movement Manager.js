// --------------------------------------------------------------------------------------------------------------------------------- //
// MOVEMENT MANAGER — smarter_move() and the route that walks it, walk() and the small movement helpers, the town cast
// --------------------------------------------------------------------------------------------------------------------------------- //

// --------------------------------------------------------------------------------------------------------------------------------- //
// CORE UTILITIES
// --------------------------------------------------------------------------------------------------------------------------------- //

function walk(x, y) {
	if (!can_walk(character)) return false;
	move(x, y);
	return true;
}

function local_move(x, y) {
	if (!can_move_to(x, y)) return false;
	return walk(x, y);
}

function step_to(p, tolerance) {
	if (Math.hypot(character.x - p.x, character.y - p.y) <= tolerance) return true;
	if (character.moving && Math.hypot(character.going_x - p.x, character.going_y - p.y) <= tolerance) return true;
	return local_move(p.x, p.y);
}

const ROUTE_SLOP = 2;

function route_to(p) {
	if (local_move(p.x, p.y)) return true;
	const next = nav_next_point(character.map, { x: character.real_x, y: character.real_y }, p);
	if (!next) return false;
	step_to(next.point, ROUTE_SLOP);
	return true;
}

function engage_on_foot(target, engage_step) {
	if (engage_step) return engage_step(target);
	if (is_in_range(target, "attack")) return;
	route_to_engage(target);
}

function route_to_engage(target) {
	return route_to(engage_point(target)) || route_to({ x: target.x, y: target.y });
}

function standoff_point(target, reach) {
	const a = Math.atan2(character.y - target.y, character.x - target.x);
	return { x: target.x + Math.cos(a) * reach, y: target.y + Math.sin(a) * reach };
}

function stop_movement(reason = "interrupted") {
	smart._interrupt(reason);
	smart.moving = false;
}

function town_channelling() {
	return !!character.c.town;
}

function cancel_town_channel() {
	if (town_channelling()) Promise.resolve(stop("town")).catch(() => { });
}

function town_teleport() {
	return Promise.resolve(use_skill("use_town")).catch(() => { });
}

const MOVE_NO_PATH = "no path";
const MOVE_TIMEOUT_REASON = "timeout";
const ROUTE_TICK_MS = 50;
const ROUTE_SEND_WAIT_MS = 1500;
const ROUTE_REPLAN_MS = 1000;

let _route = null;

function smarter_move(destination, on_done, options = {}) {
	if (_route) _route.complete(false, "interrupted");
	return new Promise((resolve, reject) => {
		const target = nav_destination(destination.map || character.map, destination);
		const r = {
			map: target.map, x: target.x, y: target.y,
			radius: options.radius || 10, town: !!options.town,
			deadline: Date.now() + (options.timeout || 120000), sent: null, replanned_at: 0,
		};
		r.complete = (success, reason = null) => {
			if (_route !== r) return;
			_route = null;
			smart.moving = false;
			smart.use_town = false;
			if (r.town) cancel_town_channel();
			if (on_done) on_done(success, reason);
			if (success) resolve({ success: true });
			else reject({ success: false, reason });
		};
		_route = r;
		smart._interrupt = reason => r.complete(false, reason);
		smart.map = r.map;
		smart.x = r.x;
		smart.y = r.y;
		smart.use_town = r.town;
		smart.moving = true;
		const plot = nav_world_plot(r, r.town);
		smart.plot = plot || [];
		if (!plot) r.complete(false, MOVE_NO_PATH);
	});
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// THE ROUTE — walks smart.plot: a walk node in a straight line, a door or the transporter, the town teleport; plans again when lost
// --------------------------------------------------------------------------------------------------------------------------------- //

function route_arrived(r) {
	return character.map === r.map && Math.hypot(character.x - r.x, character.y - r.y) < r.radius;
}

function route_waiting(r, now) {
	const sent = r.sent;
	if (!sent) return false;
	if (sent.kind === "transport" && character.map !== sent.map) {
		r.sent = null;
		return false;
	}
	if (sent.kind === "town" && town_channelling()) {
		sent.seen = true;
		return true;
	}
	if (!sent.seen && now - sent.at < ROUTE_SEND_WAIT_MS) return true;
	r.sent = null;
	return false;
}

function route_replan(r, now) {
	if (now - r.replanned_at < ROUTE_REPLAN_MS) return;
	r.replanned_at = now;
	const plot = nav_world_plot(r, r.town);
	if (!plot) return r.complete(false, MOVE_NO_PATH);
	errlog_count("route replanned");
	smart.plot = plot;
}

function route_tick() {
	const r = _route;
	if (!r) return;
	const now = Date.now();
	if (route_arrived(r)) return r.complete(true);
	if (now > r.deadline) return r.complete(false, MOVE_TIMEOUT_REASON);
	if (route_waiting(r, now) || character.moving || !can_walk(character) || parent.transporting) return;
	const next = smart.plot[0];
	if (!next) return r.complete(false, "movement stopped");
	if (next.town) {
		smart.plot.shift();
		r.sent = { kind: "town", at: now };
		town_teleport();
		return;
	}
	if (next.transport) {
		smart.plot.shift();
		r.sent = { kind: "transport", at: now, map: character.map };
		transport(next.map, next.s).catch(() => { });
		return;
	}
	if (next.map === character.map && can_move_to(next.x, next.y)) {
		smart.plot.shift();
		walk(next.x, next.y);
		return;
	}
	route_replan(r, now);
}

function game_executor_off() {
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Movement Manager", () => {
	smart._interrupt = () => { };
	smart_move_logic = game_executor_off;
	every("route", { ms: ROUTE_TICK_MS, kind: "automation" }, route_tick);
});
