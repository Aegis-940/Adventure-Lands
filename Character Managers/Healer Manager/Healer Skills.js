// --------------------------------------------------------------------------------------------------------------------------------- //
// HEALER SKILLS — curse, absorb, party heal, dark blessing; started by Healer.js
// --------------------------------------------------------------------------------------------------------------------------------- //

var HEALER_SKILLS = [
	{ name: "curse", gate: "alive", wanted: curse_wanted, cast: () => handle_curse() },
	{ name: "absorb", gate: "combat", wanted: tick => tick.penalty < 500, cast: () => handle_absorb() },
	{ name: "darkblessing", gate: "combat", wanted: dark_blessing_wanted, cast: () => use_skill("darkblessing") },
];

var PARTY_HEAL_SKILLS = [
	{ name: "partyheal", gate: "alive", cast: () => handle_party_heal() },
];

var ZAP_SKILLS = [
	{ name: "zapperzap", gate: "combat", wanted: () => !is_disabled(character) && !dungeon_bailing() && !cave_paused() && !dungeon_flag("no_zap"), cast: () => handle_zapper() },
];

function dark_blessing_wanted() {
	const mp_pct = character.max_mp ? character.mp / character.max_mp : 1;
	return mp_pct >= CONFIG.healing.skill_min_mp_pct && !is_on_cooldown("darkblessing")
		&& character.mp >= skill_mp_cost("darkblessing") && bscorpion_worth_buffing() && dark_blessing_synced();
}

function skill_loop() {
	every("skill_loop", { ms: TICK_RATE.skill, kind: "combat", beat: true, retry: TICK_RATE.retry }, skill_tick);
}

async function skill_tick() {
	if (dungeon_bailing() || cave_paused()) return 100;
	if (is_disabled(character)) return 250;
	update_cache();
	if (is_on_cooldown("darkblessing")) _dark_blessing_ready_since = 0;
	await run_skills(HEALER_SKILLS, { penalty: character.s.penalty_cd?.ms || 0 });
	return TICK_RATE.skill;
}

function party_heal_loop() {
	every("party_heal_loop", { ms: TICK_RATE.skill, kind: "combat", beat: true, retry: TICK_RATE.retry }, party_heal_tick);
}

async function party_heal_tick() {
	if (dungeon_bailing() || cave_paused()) return 100;
	if (is_disabled(character)) return 250;
	await run_skills(PARTY_HEAL_SKILLS);
	return TICK_RATE.skill;
}

function zap_loop() {
	every("zap_loop", { ms: TICK_RATE.skill, kind: "combat", beat: true, retry: TICK_RATE.retry }, zap_tick);
}

async function zap_tick() {
	await run_skills(ZAP_SKILLS);
	return TICK_RATE.skill;
}

var DARK_BLESSING_SYNC_WAIT_MS = 8000;
var _dark_blessing_ready_since = 0;

function dark_blessing_synced() {
	if (!is_at_bscorpion_farm()) return true;

	const now = Date.now();
	if (!_dark_blessing_ready_since) _dark_blessing_ready_since = now;

	const warrior = get_entity("Ulric");
	if (warrior && warrior.s.warcry) return true;

	return now - _dark_blessing_ready_since >= DARK_BLESSING_SYNC_WAIT_MS;
}

var CURSE_NEARBY_RANGE = 50;

var CURSE_MP_FLOOR_PCT = 0.35;
var CURSE_RECAST_MARGIN_MS = 150;

function curse_flight_ms(target) {
	return 1000 * distance(character, target) / G.projectiles[G.skills.curse.projectile].speed;
}

function curse_expiring(e) {
	const cursed = e.s.cursed;
	return !cursed || cursed.ms <= curse_flight_ms(e) + min_ping() + CURSE_RECAST_MARGIN_MS;
}

function curse_mp_floor() {
	return Math.max(character.max_mp * CURSE_MP_FLOOR_PCT, 2 * character.mp_cost + skill_mp_cost("partyheal"));
}

function curse_wanted() {
	if (character.mp < skill_mp_cost("curse") + panic_mp_reserve()) return false;
	if (!should_pause_combat_loop()) return true;
	return panicking && dungeon_flag("keep_boss_cursed") && !disengaging() && !dungeon_bailing() && !cave_paused();
}

function held_curse_boss() {
	if (!dungeon_flag("keep_boss_cursed")) return null;
	const bosses = active_dungeon().bosses.map(b => b.mtype);
	let best = null;
	let best_dps = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead || !e.visible || !e.target || e.immune) continue;
		if (!bosses.includes(e.mtype) || !is_in_range(e, "curse")) continue;
		const dps = monster_dps_on(e, character);
		if (dps > best_dps) {
			best = e;
			best_dps = dps;
		}
	}
	return best;
}

function party_focus_ids() {
	const ids = [];
	for (const name of COHESION_FOLLOWERS) {
		const ally = get_player(name);
		if (ally && ally.target) ids.push(ally.target);
	}
	return ids;
}

async function handle_curse() {
	if (is_on_cooldown("curse")) return;

	const held = kited_boss() || held_curse_boss();
	if (held) {
		if (curse_expiring(held) && is_in_range(held, "curse")) await use_skill("curse", held);
		return;
	}

	if (character.mp - skill_mp_cost("curse") < curse_mp_floor()) return;

	const has_target = e =>
		e.type === "monster" && !e.dead && e.visible && e.target && !e.immune && !cave_bystander(e) &&
		curse_expiring(e) && e.hp >= e.max_hp * CONFIG.combat.curse_min_hp_pct;

	let target = null;

	const bosses_with_target = Object.values(parent.entities)
		.filter(e => has_target(e) && CONFIG.combat.all_bosses.includes(e.mtype))
		.sort((a, b) => distance(character, a) - distance(character, b));
	if (bosses_with_target.length) target = bosses_with_target[0];

	if (!target && !encounter_setting("curse", true)) return;

	if (!target && cache.farm_focus) {
		target = has_target(cache.farm_focus) ? cache.farm_focus : null;
	} else if (!target) {
		const candidates = dungeon_flag("absorb_nearby")
			? Object.values(parent.entities)
				.filter(e => has_target(e) && Math.hypot(character.x - e.x, character.y - e.y) <= CURSE_NEARBY_RANGE)
			: Object.values(parent.entities)
				.filter(e => has_target(e) && e.mtype === home && is_in_range(e, "curse"));

		const focus = party_focus_ids();
		candidates.sort((a, b) => (focus.includes(b.id) - focus.includes(a.id)) || (b.hp - a.hp));
		if (candidates.length) target = candidates[0];
	}

	if (target && is_in_range(target, "curse")) {
		await use_skill("curse", target);
	}
}

async function handle_absorb() {
	if (is_on_cooldown("absorb")) return;

	const maps_to_exclude = ["level2w"];
	if (maps_to_exclude.includes(character.map)) return;

	if (!character.party) return;
	if (character.mp - skill_mp_cost("absorb") < character.mp_cost) return;

	const held_ally = kill_luck_absorb_target() || camp_absorb_target();
	if (held_ally) {
		await use_skill("absorb", held_ally);
		return;
	}

	const boss_ally = boss_absorb_target();
	if (boss_ally) {
		await use_skill("absorb", boss_ally);
		errlog_count("absorb boss");
		return;
	}

	const allies = Object.keys(get_party())
		.filter(n => n !== character.name)
		.map(n => get_player(n))
		.filter(ally => ally && !ally.rip && is_in_range(ally, "absorb"))
		.sort((a, b) => a.hp / a.max_hp - b.hp / b.max_hp);

	for (const ally of allies) {
		let added = 0;
		let lethal = false;
		for (const id in parent.entities) {
			const e = parent.entities[id];
			if (e.type !== "monster" || e.dead || e.target !== ally.name) continue;
			added += monster_dps_on(e, character);
			if (hit_too_big(e, character)) lethal = true;
		}
		if (!added) continue;
		if (lethal) {
			errlog_count("absorb refused: lethal hit");
			continue;
		}

		await use_skill("absorb", ally.name);
		return;
	}
}

function kill_luck_absorb_target() {
	if (!dungeon_flag("kill_luck")) return null;
	const boss = dungeon_nearest_boss();
	if (!boss || !boss.target || boss.target === character.name || !get_party()[boss.target]) return null;
	if (!luck_due(boss)) return null;

	const ally = get_player(boss.target);
	if (!ally || ally.rip || !is_in_range(ally, "absorb")) return null;
	return hit_too_big(boss, character) ? null : ally.name;
}

function boss_absorb_target() {
	const party = get_party();
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead || !encounter_trait("tank", e)) continue;
		if (!e.target || e.target === character.name || !party[e.target]) continue;

		const ally = get_player(e.target);
		if (!ally || ally.rip || !is_in_range(ally, "absorb")) continue;
		if (!kite_ring(e) && hit_too_big(e, character)) {
			errlog_count("absorb boss refused: lethal hit");
			continue;
		}
		return ally.name;
	}
	return null;
}

function party_heal_useful_total() {
	const base = partyheal_base();
	let total = 0;
	for (const ally of party_allies()) total += heal_useful(ally, base);
	return total;
}

var _party_heal_owed = {};

function party_heal_owed() {
	const h = CONFIG.healing;
	const owed = {};
	for (const ally of heal_candidates()) {
		const pct = ally.hp / ally.max_hp;
		if (pct < h.party_heal_below_pct || (_party_heal_owed[ally.name] && pct < h.party_heal_until_pct)) owed[ally.name] = true;
	}
	_party_heal_owed = owed;
	return Object.keys(owed);
}

var _last_heal_choice = 0;

function sample_heal_choice(owed) {
	if (Date.now() - _last_heal_choice < 1000) return;
	_last_heal_choice = Date.now();
	errlog_sample("heal_choice", {
		fired: owed.includes(character.name) ? "self" : "party",
		owed,
		party_value: Math.round(party_heal_useful_total()),
		single_value: cache.heal_target ? Math.round(heal_useful(cache.heal_target, character.heal)) : 0,
		party_cost: skill_mp_cost("partyheal"),
		single_cost: Math.round(character.mp_cost),
		mp_pct: +(character.mp / character.max_mp).toFixed(2),
		target: cache.heal_target ? cache.heal_target.name : null
	});
}

function handle_party_heal() {
	const owed = party_heal_owed();
	if (!owed.length) return;
	if (is_on_cooldown("partyheal")) return;
	if (character.mp < character.max_mp * CONFIG.healing.party_heal_min_mp_pct) return;

	sample_heal_choice(owed);

	parent.next_skill.partyheal = new Date(Date.now() + G.skills.partyheal.cooldown);
	use_skill("partyheal").catch(e => catcher(e, "partyheal"));
}

function zapper_worn() {
	return ["ring1", "ring2"].some(slot => character.slots[slot] && character.slots[slot].name === "zapper");
}

function zap_mp_spare() {
	return character.mp - skill_mp_cost("zapperzap") >= character.max_mp * encounter_setting("zapper_min_mp_pct", CONFIG.combat.zapper_min_mp_pct);
}

async function handle_zapper() {
	if (is_on_cooldown("zapperzap") || !zapper_worn() || !zap_mp_spare()) return;

	const target = zap_target();
	if (target && is_in_range(target, "zapperzap")) await use_skill("zapperzap", target);
}
