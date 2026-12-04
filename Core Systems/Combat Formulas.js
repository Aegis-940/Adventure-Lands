// --------------------------------------------------------------------------------------------------------------------------------- //
// COMBAT FORMULAS — the server's damage and heal arithmetic; computes values, acts on nothing
// --------------------------------------------------------------------------------------------------------------------------------- //

function pierced_defense(defense, piercing) {
	return (defense || 0) - 2 * (piercing || 0);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// HEALING — the server's heal pipeline, which is not the damage pipeline
// --------------------------------------------------------------------------------------------------------------------------------- //

const HEAL_POISON_FACTOR = 0.25;
const HEAL_RESISTANCE_DIVISOR = 2;
const PARTYHEAL_LEVEL_LADDER = [[80, 800], [72, 720], [60, 600], [0, 400]];

function is_self_target(target) {
	return !target || target === character || target.name === character.name;
}

function heal_entity(target) {
	return is_self_target(target) ? character : target;
}

function heal_reduction(target, rpiercing) {
	if (is_self_target(target)) return 1;
	const pierce = rpiercing === undefined ? character.rpiercing : rpiercing;
	return damage_multiplier(((target.resistance || 0) - pierce) / HEAL_RESISTANCE_DIVISOR);
}

function heal_poison_factor(target) {
	const entity = heal_entity(target);
	return entity && entity.s.poisoned ? HEAL_POISON_FACTOR : 1;
}

function heal_delivered(target, base, rpiercing) {
	return (base || 0) * heal_reduction(target, rpiercing) * heal_poison_factor(target);
}

function heal_useful(target, base, rpiercing) {
	const entity = heal_entity(target);
	if (!entity) return 0;
	const deficit = Math.max(0, (entity.max_hp || 0) - (entity.hp || 0));
	return Math.min(heal_delivered(target, base, rpiercing), deficit);
}

function partyheal_base(level) {
	const lvl = level === undefined ? character.level : level;
	for (const [floor, base] of PARTYHEAL_LEVEL_LADDER) if (lvl >= floor) return base;
	return 400;
}

function fear_attack_factor(fear) {
	const f = fear === undefined ? (character.fear || 0) : fear;
	if (f > 2) return 0.2;
	if (f > 1) return 0.4;
	if (f) return 0.6;
	return 1;
}

function heal_power_identity() {
	const output = character.output || 100;
	const fear = character.fear || 0;
	const implied = Math.round((character.heal || 0) * output / 100 * fear_attack_factor(fear));
	return {
		heal: character.heal || 0,
		attack: character.attack,
		output,
		fear,
		implied,
		agrees: Math.abs(implied - character.attack) <= 2
	};
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// COSTS — what a skill actually charges, after the caster's mp_reduction
// --------------------------------------------------------------------------------------------------------------------------------- //

function skill_mp_cost(name) {
	return (G.skills[name].mp || 0) * (100 - character.mp_reduction) / 100;
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// INCOMING — what the monsters on someone deal to them, as the game client itself estimates it
// --------------------------------------------------------------------------------------------------------------------------------- //

const INCOMING_MARGIN = 1.1;
const ENDANGER_SECONDS = 2;
const ENDANGER_FLOOR_PCT = 0.3;
const ENDANGER_HP_PCT = 0.6;

function monster_hit_on(m, target) {
	const def = G.monsters[m.mtype];
	const kind = m.damage_type || def.damage_type;
	if (kind === "pure") return m.attack;
	const defense = kind === "physical"
		? pierced_defense(target.armor, m.apiercing || def.apiercing)
		: pierced_defense(target.resistance, m.rpiercing || def.rpiercing);
	return m.attack * damage_multiplier(defense);
}

function monster_dps_on(m, target) {
	const def = G.monsters[m.mtype];
	const physical = (m.damage_type || def.damage_type) === "physical";
	const landed = physical && target === character ? 1 - character.evasion / 100 : 1;
	return monster_hit_on(m, target) * crit_multiplier(def.crit) * (m.frequency || 0) * landed * INCOMING_MARGIN;
}

function incoming_dps(target) {
	let total = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead || e.target !== target.name) continue;
		total += monster_dps_on(e, target);
	}
	return total;
}

function projected_hp(target, extra_dps, healing_dps) {
	const net = Math.max(0, incoming_dps(target) + (extra_dps || 0) - (healing_dps || 0));
	return target.hp - ENDANGER_SECONDS * net;
}

function endangered(target) {
	if (!target || target.rip || !target.max_hp) return false;
	if (incoming_dps(target) <= 0) return false;
	return target.hp < target.max_hp * ENDANGER_HP_PCT || projected_hp(target) < target.max_hp * ENDANGER_FLOOR_PCT;
}

function crit_multiplier(crit, critdamage) {
	return 1 + Math.min(1, (crit || 0) / 100) * (1 + (critdamage || 0) / 100);
}

function estimate_my_damage(entity, multiplier) {
	const info = G.monsters[entity.mtype] || {};
	const armor = pierced_defense(entity.armor !== undefined ? entity.armor : info.armor, character.apiercing);
	return character.attack * damage_multiplier(armor) * (multiplier === undefined ? 1 : multiplier);
}

function time_to_kill_ms(mob, hp, dps, party_factor, apiercing) {
	if (!mob || !hp || dps <= 0) return Infinity;
	const piercing = apiercing === undefined ? character.apiercing : apiercing;
	const armor = pierced_defense(mob.armor, piercing);
	const effective = dps * damage_multiplier(armor) * (party_factor || 1);
	return effective > 0 ? (hp / effective) * 1000 : Infinity;
}

const BURN_DURATION_MS = 5000;

const BURN_TICK_DIVISOR = 5;

function burn_multiplier_at_dps(mob, chance, dps, party_factor, options) {
	if (!chance) return 1;

	const def = G.conditions.burned;
	if (!def || !def.interval) return 1;

	const opts = options || {};
	const rate = opts.frequency || character.frequency;
	if (rate <= 0) return 1;

	const hp = opts.hp === undefined ? (mob && mob.max_hp) : opts.hp;
	const ttk = mob ? time_to_kill_ms(mob, hp, dps, party_factor, opts.apiercing) : Infinity;
	const window_ms = Math.min(BURN_DURATION_MS, isFinite(ttk) ? ttk : BURN_DURATION_MS);
	if (window_ms <= 0) return 1;

	const attacks = rate * (window_ms / 1000);
	const lit = 1 - Math.pow(1 - chance / 100, attacks);

	const ticks_per_second = 1000 / def.interval;
	return 1 + (lit * ticks_per_second) / (BURN_TICK_DIVISOR * rate);
}

function would_kill(entity, multiplier) {
	if (!entity || entity.dead) return false;
	return estimate_my_damage(entity, multiplier) >= remaining_hp(entity);
}

const MIN_DAMAGE_ROLL = 0.9;

function sure_kill(entity) {
	return would_kill(entity, MIN_DAMAGE_ROLL);
}

const EXPLOSION_RADIUS_DIVISOR = 3.6;

function explosion_radius(explosion) {
	const intensity = explosion === undefined ? character.explosion : explosion;
	return intensity / EXPLOSION_RADIUS_DIVISOR;
}

function splash_bonus(mob, explosion, hit_damage) {
	if (!mob || !explosion) return 0;

	const radius = explosion_radius(explosion);
	let bonus = 0;

	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead) continue;
		if (e === mob || e.id === mob.id) continue;
		if (distance(e, mob) > radius) continue;

		const share = (explosion / 100) * damage_multiplier(e.armor || 0);
		bonus += hit_damage > 0
			? Math.min(share * hit_damage, e.hp || 0) / hit_damage
			: share;
	}
	return bonus;
}
