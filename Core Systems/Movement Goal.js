// --------------------------------------------------------------------------------------------------------------------------------- //
// MOVEMENT GOAL — the one priority list for the three combat characters, and the local steps that place them
// --------------------------------------------------------------------------------------------------------------------------------- //

function approach(pos, o) {
	const map = pos.map || character.map;
	const travel = { label: o.label, map, x: pos.x, y: pos.y, radius: o.radius || o.arrive, chasing: o.chasing, disengage: o.disengage };
	if (map !== character.map) return travel;

	const d = Math.hypot(character.x - pos.x, character.y - pos.y);
	if (d <= o.arrive && !o.aim) return o.arrived;

	let step = standoff_point(o.aim || pos, o.ring);
	if (o.aim && !can_move_to(step.x, step.y)) step = standoff_point(pos, o.ring);
	if (can_move_to(step.x, step.y)) {
		return { local: "step", label: o.label + "-close", step, chasing: o.chasing, disengage: o.disengage };
	}
	if (d <= o.arrive) return o.arrived;
	return travel;
}

const LOCAL_MOVE_SLOP = 15;

function local_step(goal) {
	if (!goal || !goal.step) return;
	if (character.moving && Math.hypot(character.going_x - goal.step.x, character.going_y - goal.step.y) < LOCAL_MOVE_SLOP) return;
	walk(goal.step.x, goal.step.y);
}

function local_wait() {
	if (character.moving) walk(character.real_x, character.real_y);
}

function movement_goal() {
	record_leader_trail();

	const dreams = dreams_goal();
	if (dreams) return dreams;

	if (dungeon_flag("leader_manual") && character.name === MOVEMENT_LEADER) return null;

	const ignoring_events = dungeon_ignores_events();

	const event = ignoring_events || !encounter_home_setting("events", true) ? null : event_goal();
	if (event && event.local === "kite") return event;
	const camped = !event && encounter_home_setting("camped", false);
	const cohesion_hold = !camped && party_cohesion_hold(event);

	if (event && event.pursuit) {
		if (cohesion_hold) return { hold: true, label: "cohesion", disengage: false };
		if (!follower_holds_back(event)) return event;
	}

	if (cohesion_hold) {
		return { hold: true, label: "cohesion", disengage: !!(event && event.disengage) };
	}

	const follow = camped ? null : follow_goal();
	if (follow) return follow;
	if (event) return event;

	if (ignoring_events) return null;

	const knock = trick_or_treat_goal();
	if (knock) return knock;

	const spawn_goal = encounter_goal();
	if (spawn_goal) return spawn_goal;

	if (is_away_from_home()) {
		return {
			label: "home",
			map: destination.map,
			x: destination.x,
			y: destination.y,
			radius: home_radius(),
		};
	}

	return null;
}

function movement_actions(goal) {
	event_join_send();
	if (goal && goal.knock !== undefined) knock_when_ready(goal.knock);
	convoy_pace(goal);
	disengage_check();
}

const LOCAL_STEPS = {
	step: goal => local_step(goal),
	trail: goal => trail_step(goal),
	passage: goal => passage_step(goal),
	wait: () => local_wait(),
	kite: goal => kite_step(goal.event),
	event: (goal, engage_step) => event_step(goal.event, engage_step),
	loot: () => loot_step(),
	keep: () => { },
};

function movement_local(goal, farm_step, engage_step) {
	if (smart.moving) {
		if (!goal || !goal.passive) log_msg("warn", "local movement skipped — a journey is still in flight");
		return;
	}
	const step = goal && (LOCAL_STEPS[goal.local] || encounter_step(goal.local));
	if (step) return step(goal, engage_step);
	if (goal && goal.disengage) return;
	if (typeof farm_step === "function") farm_step();
}
