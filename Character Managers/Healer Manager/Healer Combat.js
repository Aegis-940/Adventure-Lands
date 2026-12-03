// --------------------------------------------------------------------------------------------------------------------------------- //
// HEALER COMBAT — who to heal, what to hold aggro on, and the action loop
// --------------------------------------------------------------------------------------------------------------------------------- //

var TARGET_BROADCAST_MS = 400;

var _broadcast_target_id = null;
var _broadcast_target_at = 0;

function broadcast_target(target) {
	if (!dungeon_flag("follow_focus")) return;

	const id = target && target.type === "monster" ? target.id : null;
	if (id === _broadcast_target_id) return;

	const now = Date.now();
	if (now - _broadcast_target_at < TARGET_BROADCAST_MS) return;

	_broadcast_target_at = now;
	_broadcast_target_id = id;
	send_cm(DUNGEON_FOLLOWERS, { type: "dungeon_focus", id });
}

function update_cache() {
	if (cache.is_valid()) return;
	cache.target = find_best_target();
	broadcast_target(cache.target);
	cache.party_members = get_party_members();
	cache.heal_target = find_heal_target();
	cache.farm_focus = choose_farm_focus(m => is_in_range(m, "curse") && safe_to_touch(m, character.explosion));
	sample_set_profiles(HEALER_PROFILE_SETS);
	cache.last_update = performance.now();
}

function healer_target_context() {
	return {
		explosion: character.explosion,
		party_factor: CONFIG.combat.party_dps_factor,
		protect: CONFIG.combat.target_priority
	};
}

function find_best_target() {
	const forced = dungeon_focus_target();
	if (forced) return forced;

	const touchable = m => safe_to_touch(m, character.explosion);

	const shelled = rime_shell_casting();
	if (shelled && touchable(shelled) && is_in_range(shelled)) return shelled;

	const pursued = pursued_boss();
	if (pursued && touchable(pursued)) return pursued;

	const max_dist = dungeon_engage_radius();
	const context = healer_target_context();

	const boss = best_target({ type: CONFIG.combat.all_bosses, max_distance: max_dist, where: touchable }, { close: 1 }, context);
	if (boss) return boss;

	if (dungeon_flag("defensive_targeting")) {
		return best_target({ target: [character.name], max_distance: max_dist }, { close: 1 }, context);
	}

	if (CONFIG.combat.aggro && monsters_targeting_me() < effective_aggro_cap()) {
		const untargeted = best_target(
			{ no_target: true, max_distance: character.range, where: m => touchable(m) && tank_can_take(monster_dps_on(m, character)) },
			dungeon_target_weights(), context
		);
		if (untargeted) return untargeted;
	}

	for (const name of CONFIG.combat.target_priority) {
		const target = best_target(
			{ target: [name], max_distance: character.range, where: touchable },
			CONFIG.combat.protect_weights, context
		);
		if (target) return target;
	}

	return best_target({ max_distance: character.range, where: touchable }, dungeon_target_weights(), context);
}

function self_heal_rate() {
	return heal_delivered(character, character.heal) * character.frequency;
}

var HELP_TICK_MS = 100;
var HELP_HOLD_MS = 1000;

var _help_since = 0;

function evaded_incoming_dps(target) {
	const evasion = target === character ? character.evasion : 0;
	let total = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead || e.target !== target.name) continue;
		const physical = (e.damage_type || G.monsters[e.mtype].damage_type) === "physical";
		total += monster_dps_on(e, target) * (physical ? 1 - evasion / 100 : 1);
	}
	return total;
}

function help_sample(state, extra) {
	errlog_sample("help", {
		state,
		...extra,
		on_me: character.targets,
		hp_pct: +(character.hp / character.max_hp).toFixed(2),
		mp_pct: +(character.mp / character.max_mp).toFixed(2),
	});
}

function update_help_request() {
	const now = Date.now();
	const incoming = evaded_incoming_dps(character);
	const capacity = self_heal_rate();
	const hurt = character.hp < character.max_hp * CONFIG.healing.help_hp_pct;
	if (!character.rip && hurt && incoming - capacity > CONFIG.healing.help_deficit) {
		const raised = healer_help_until <= now;
		healer_help_until = now + HELP_HOLD_MS;
		if (raised) {
			_help_since = now;
			write_state_cache();
			help_sample("raised", { incoming: Math.round(incoming), capacity: Math.round(capacity) });
		}
	} else if (_help_since && healer_help_until <= now) {
		help_sample("dropped", { secs: +((now - _help_since) / 1000).toFixed(1) });
		_help_since = 0;
	}
}

function help_loop() {
	every("help_loop", { ms: HELP_TICK_MS, kind: "combat", beat: true, retry: TICK_RATE.retry }, update_help_request);
}

function tank_can_take(added_dps) {
	const kited = kited_boss();
	const outrun = kited ? monster_dps_on(kited, character) : 0;
	return projected_hp(character, added_dps - outrun, self_heal_rate()) > character.max_hp * ENDANGER_FLOOR_PCT;
}

function fighter_down() {
	return COHESION_FOLLOWERS.some(name => {
		const s = party_state(name);
		if (!s || automation_paused(name)) return false;
		return s.rip || (s.map !== character.map && !is_travelling());
	});
}

function effective_aggro_cap() {
	if (dungeon_aggro_suppressed()) return 0;
	if (fighter_down()) return 0;

	const fixed = dungeon_setting("aggro_cap_fixed", null);
	if (fixed !== null) return fixed;

	const mp_pct = character.max_mp > 0 ? character.mp / character.max_mp : 0;
	const scaled = Math.max(0, Math.min(1, (mp_pct - 0.2) / 0.6));
	return Math.floor(encounter_home_setting("aggro_cap", dungeon_setting("aggro_cap", CONFIG.combat.aggro_cap)) * scaled);
}

function party_allies() {
	const allies = [];
	for (const name of cache.party_members) {
		const ally = get_player(name);
		if (ally && !ally.rip) allies.push(ally);
	}
	return allies;
}

function ally_in_danger(ally) {
	return ally !== character && projected_hp(ally) < ally.max_hp * ENDANGER_FLOOR_PCT;
}

function heal_priority(ally) {
	const pct = ally.hp / ally.max_hp;
	return ally_in_danger(ally) ? pct - 1 : pct;
}

function find_heal_target() {
	let lowest = character;
	let lowest_pct = heal_priority(character);

	for (const ally of party_allies()) {
		if (ally !== character && !is_in_range(ally, "heal")) continue;

		const pct = heal_priority(ally);
		if (pct < lowest_pct) {
			lowest_pct = pct;
			lowest = ally;
		}
	}

	return lowest;
}

var KILL_RATE_WINDOW_MS = 2000;
var KILL_RATE_MIN_SPAN_MS = 500;

var _kill_hp_trace = [];
var _luck_latched_id = null;

function kill_rate(mob) {
	const now = Date.now();
	const trace = _kill_hp_trace;
	if (trace.length && trace[0].id !== mob.id) trace.length = 0;
	if (!trace.length || now - trace[trace.length - 1].t >= 100) trace.push({ id: mob.id, t: now, hp: mob.hp });
	while (now - trace[0].t > KILL_RATE_WINDOW_MS) trace.shift();
	if (!trace.length || now - trace[0].t < KILL_RATE_MIN_SPAN_MS) return 0;
	return Math.max(0, (trace[0].hp - mob.hp) / (now - trace[0].t));
}

function luck_due(mob) {
	if (_luck_latched_id === mob.id) return true;
	const lead_hp = kill_rate(mob) * CONFIG.equipment.luck_lead_ms;
	if (remaining_hp(mob) > lead_hp + CONFIG.equipment.luck_burst_hp) return false;
	_luck_latched_id = mob.id;
	return true;
}

function tank_boss_nearby() {
	for (const type of encounter_mtypes("tank")) {
		const boss = get_nearest_monster({ type });
		if (boss) return boss;
	}
	return null;
}

function dungeon_nearest_boss() {
	let nearest = null;
	for (const boss of active_dungeon().bosses) {
		const mob = get_nearest_monster({ type: boss.mtype });
		if (mob && (!nearest || distance(character, mob) < distance(character, nearest))) nearest = mob;
	}
	return nearest;
}

function dungeon_luck_target() {
	const boss = dungeon_nearest_boss();
	return boss && boss.target === character.name ? boss : null;
}

function luck_kill_target() {
	if (dungeon_flag("kill_luck")) return dungeon_luck_target();
	if (!is_at_bscorpion_farm()) return tank_boss_nearby();
	const info = find_nearest_bscorpion();
	return info ? info.entity : null;
}

function luck_window() {
	const mob = luck_kill_target();
	return !!mob && !!mob.target && luck_due(mob);
}

function bscorpion_damage_window() {
	if (!is_at_bscorpion_farm()) return null;

	const info = find_nearest_bscorpion();
	if (!info) return null;

	const bscorp = info.entity;
	if (!bscorp.target) return null;
	if (luck_due(bscorp)) return null;
	return bscorp;
}

function zap_pull_home() {
	return encounter_setting("zap_pull", false);
}

function zap_pull_target() {
	if (!zap_pull_home() || !CONFIG.combat.aggro || fighter_down()) return null;

	return best_target({
		type: home,
		no_target: true,
		max_distance: G.skills.zapperzap.range,
		where: m => safe_to_touch(m, character.explosion) && tank_can_take(monster_dps_on(m, character))
	}, { close: 1 }, healer_target_context());
}

function zap_target() {
	return bscorpion_damage_window() || zap_pull_target();
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// ACTION LOOP
// --------------------------------------------------------------------------------------------------------------------------------- //

function heal_wanted() {
	const heal_target = cache.heal_target;
	if (!heal_target || cave_paused()) return false;

	const delivered = heal_delivered(heal_target, character.heal);
	const deficit = heal_target.max_hp - heal_target.hp;
	const swing_loss = evaded_incoming_dps(heal_target) / character.frequency;

	const heal_threshold = Math.max(
		heal_target.max_hp * 0.5,
		heal_target.max_hp - delivered / 1.33
	);
	const falling_behind = heal_target.hp - swing_loss < heal_threshold && deficit >= delivered / 4;

	return (heal_target.hp < heal_threshold || falling_behind || ally_in_danger(heal_target)) && (heal_target === character || is_in_range(heal_target, "heal"));
}

function attack_wanted() {
	if (should_pause_combat_loop() || dungeon_flag("no_attack")) return false;
	const target = cache.target;
	return !!target && is_in_range(target);
}

var HEALER_ACTION = { ms: 10, gate: "alive", before: () => camp_temporal_surge(), act: healer_action };

function action_loop() {
	start_action_loop(HEALER_ACTION);
}

function healer_action(ms) {
	if (ms !== 0) return next_action_delay(ms);
	if (basic_action_busy()) return 40;
	if (heal_wanted()) run_basic_action(heal(cache.heal_target), "heal", cache.heal_target);
	else if (attack_wanted()) run_basic_action(attack(cache.target), "attack", cache.target);
	else return 40;
}
