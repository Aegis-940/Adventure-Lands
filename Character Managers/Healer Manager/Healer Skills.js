// --------------------------------------------------------------------------------------------------------------------------------- //
// HEALER SKILLS — curse, absorb, party heal, dark blessing; started by Healer.js
// --------------------------------------------------------------------------------------------------------------------------------- //

var HEALER_SKILLS = [
	{ name: "curse", gate: "combat", wanted: () => character.mp >= skill_mp_cost("curse") + panic_mp_reserve(), cast: () => handle_curse() },
	{ name: "absorb", gate: "combat", wanted: tick => tick.penalty < 500, cast: () => handle_absorb() },
	{ name: "darkblessing", gate: "combat", wanted: dark_blessing_wanted, cast: () => use_skill("darkblessing") },
];

var PARTY_HEAL_SKILLS = [
	{ name: "partyheal", gate: "alive", cast: () => handle_party_heal() },
];

var ZAP_SKILLS = [
	{ name: "zapperzap", gate: "combat", wanted: () => !is_disabled(character) && !dungeon_bailing() && !cave_paused(), cast: () => handle_zapper() },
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

	const kited = kited_boss();
	if (kited) {
		if (curse_expiring(kited) && is_in_range(kited, "curse")) await use_skill("curse", kited);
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
		if (!tank_can_take(added)) {
			errlog_count("absorb refused: tank headroom");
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

function party_heal_critical_count() {
	const pct = CONFIG.healing.party_heal_critical_pct;
	let critical = 0;
	for (const ally of party_allies()) {
		if (ally.hp / ally.max_hp <= pct) critical++;
	}
	return critical;
}

var _last_heal_choice = 0;

function sample_heal_choice(fired, party_value, single_value, critical) {
	if (Date.now() - _last_heal_choice < 1000) return;
	_last_heal_choice = Date.now();
	errlog_sample("heal_choice", {
		fired,
		critical,
		party_value: Math.round(party_value),
		single_value: Math.round(single_value),
		party_cost: skill_mp_cost("partyheal"),
		single_cost: Math.round(character.mp_cost),
		mp_pct: +(character.mp / character.max_mp).toFixed(2),
		target: cache.heal_target ? cache.heal_target.name : null
	});
}

function party_heal_emergency() {
	if (character.max_hp && character.hp < character.max_hp * CONFIG.healing.party_heal_self_pct) return "self";
	if (character.max_hp && projected_hp(character, 0, self_heal_rate()) < character.max_hp * ENDANGER_FLOOR_PCT) return "self";
	if (party_heal_critical_count() >= CONFIG.healing.party_heal_critical_count) return "party";
	if (party_allies().some(ally_in_danger)) return "party";
	return null;
}

function party_heal_outvalues_single(lowest) {
	const party_value = party_heal_useful_total();
	const single_value = lowest ? heal_useful(lowest, character.heal) : 0;
	const critical = party_heal_critical_count();

	if (party_value <= 0) {
		sample_heal_choice(false, party_value, single_value, critical);
		return false;
	}

	const party_cost = skill_mp_cost("partyheal");
	const single_cost = Math.max(character.mp_cost || 1, 1);
	const wins = party_value / party_cost > (single_value / single_cost) * CONFIG.healing.party_heal_margin;

	sample_heal_choice(wins, party_value, single_value, critical);
	return wins;
}

function party_heal_on_spare_mana() {
	return character.max_mp - character.mp < CONFIG.potions.mp_threshold && party_heal_useful_total() >= partyheal_base();
}

function handle_party_heal() {
	if (character.mp < character.max_mp * CONFIG.healing.party_heal_min_mp_pct) return;
	if (is_on_cooldown("partyheal")) return;

	const reason = party_heal_emergency() || (party_heal_on_spare_mana() ? "spare" : null);

	if (!reason) {
		let threshold = CONFIG.healing.party_heal_threshold;
		if (character.map !== destination.map) {
			threshold = 0.75;
		}

		const lowest = cache.heal_target;
		if (!lowest || !lowest.max_hp || lowest.hp >= lowest.max_hp * threshold) return;
		if (!party_heal_outvalues_single(lowest)) return;
	} else {
		const lowest = cache.heal_target;
		sample_heal_choice(
			reason,
			party_heal_useful_total(),
			lowest ? heal_useful(lowest, character.heal) : 0,
			party_heal_critical_count()
		);
	}

	parent.next_skill.partyheal = new Date(Date.now() + G.skills.partyheal.cooldown);
	use_skill("partyheal").catch(e => catcher(e, "partyheal"));
}


function zapper_worn() {
	return ["ring1", "ring2"].some(slot => character.slots[slot] && character.slots[slot].name === "zapper");
}

function zap_mp_spare() {
	return character.mp - skill_mp_cost("zapperzap") >= character.max_mp * CONFIG.combat.zapper_min_mp_pct;
}

async function handle_zapper() {
	if (is_on_cooldown("zapperzap") || !zapper_worn() || !zap_mp_spare()) return;

	const target = zap_target();
	if (target && is_in_range(target, "zapperzap")) await use_skill("zapperzap", target);
}
