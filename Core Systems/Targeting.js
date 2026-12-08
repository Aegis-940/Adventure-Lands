// --------------------------------------------------------------------------------------------------------------------------------- //
// TARGETING — one scorer for every character; eligibility stays with each character, value is shared
// --------------------------------------------------------------------------------------------------------------------------------- //

function incoming_damage_amp(mob) {
	if (mob.incdmgamp !== undefined) return 1 + mob.incdmgamp / 100;

	let amp = 0;
	for (const name in mob.s) {
		const def = G.conditions[name];
		if (def && def.incdmgamp) amp += def.incdmgamp;
	}
	return 1 + amp / 100;
}

function live_gear(explosion) {
	return {
		attack: character.attack,
		frequency: character.frequency,
		explosion: explosion === undefined ? character.explosion : explosion,
		apiercing: character.apiercing,
		burn_chance: worn_ability_chance("burn"),
	};
}

function context_gear(ctx) {
	return ctx.gear || live_gear(ctx.explosion);
}

function attack_damage_against(mob, gear) {
	return hit_against(mob, gear.attack, gear.apiercing) * incoming_damage_amp(mob);
}

function splash_landed_on_neighbours(mob, explosion, hit_damage) {
	if (!explosion || !hit_damage) return 0;

	const radius = explosion_radius(explosion);
	let total = 0;

	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead) continue;
		if (e === mob || e.id === mob.id) continue;
		if (distance(e, mob) > radius) continue;

		const dealt = hit_damage * (explosion / 100) * damage_multiplier(e.armor || 0);
		total += Math.min(dealt, e.hp || 0);
	}
	return total;
}

function target_damage_value(mob, options) {
	const opts = options || {};
	const gear = context_gear(opts);
	const party_factor = opts.party_factor || 1;

	const hit = attack_damage_against(mob, gear);
	if (hit <= 0) return 0;

	const left = remaining_hp(mob);
	const direct = Math.min(hit, left);
	const burn = burn_multiplier_at_dps(
		mob, gear.burn_chance, gear.attack * gear.frequency, party_factor,
		{ frequency: gear.frequency, hp: left, apiercing: gear.apiercing }
	);

	return direct * burn + splash_landed_on_neighbours(mob, gear.explosion, hit);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// TERMS — each returns a raw number; the selector normalises them across the pool before weighting
// --------------------------------------------------------------------------------------------------------------------------------- //

const TARGET_TERMS = {
	damage: (mob, ctx) => target_damage_value(mob, ctx),

	finish: (mob, ctx) => {
		const left = remaining_hp(mob);
		return left > 0 && attack_damage_against(mob, context_gear(ctx)) >= left ? 1 : 0;
	},

	untargeted: mob => (mob.target ? 0 : 1),

	protects: (mob, ctx) => ((ctx.protect || []).includes(mob.target) ? 1 : 0),

	wounded: mob => (mob.max_hp ? 1 - (mob.hp || 0) / mob.max_hp : 0),

	healthy: mob => (mob.max_hp ? (mob.hp || 0) / mob.max_hp : 0),

	healthy_temps_last: mob => TARGET_TERMS.healthy(mob) + (spawn_temp(mob) ? 0 : encounter_setting("temps_last_bias", 0)),

	engaged_normal: mob => (mob.target && !spawn_temp(mob) ? 1 : 0),

	hp_low: mob => -(mob.hp || 0),

	hp_high: mob => (mob.hp || 0),

	close: mob => -distance(character, mob),
};

function spawn_temp(mob) {
	const temp = encounter_trait("temp", mob);
	return !!temp && temp(mob);
}

function normalise(values) {
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of values) {
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	const span = hi - lo;
	if (!isFinite(span) || span <= 0) return values.map(() => 0);
	return values.map(v => (v - lo) / span);
}

function score_targets(pool, weights, context) {
	const ctx = context || {};
	const names = Object.keys(weights).filter(n => weights[n] && TARGET_TERMS[n]);

	const columns = {};
	for (const name of names) {
		columns[name] = normalise(pool.map(mob => TARGET_TERMS[name](mob, ctx)));
	}

	return pool.map((mob, i) => {
		let score = 0;
		const parts = {};
		for (const name of names) {
			const contribution = weights[name] * columns[name][i];
			parts[name] = contribution;
			score += contribution;
		}
		return { mob, score, parts };
	}).sort((a, b) => b.score - a.score);
}

function select_target(pool, weights, context) {
	if (!pool || !pool.length) return null;
	if (pool.length === 1) return pool[0];

	const scored = score_targets(pool, weights, context);
	sample_target_choice(scored, context, weights);
	return scored[0].mob;
}

function best_target(args, weights, context) {
	return select_target(monsters_matching(args), weights, context);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// SAMPLING — read the decision rather than infer it from behaviour
// --------------------------------------------------------------------------------------------------------------------------------- //

const TARGET_SAMPLE_MS = 60000;
const TARGET_TRADE_PCT = 0.25;
let _last_target_sample = 0;

function sample_target_choice(scored, context, weights) {
	if (!weights || !weights.damage) return;
	if (in_dungeon()) return;
	if (!CONFIG.combat.sample_targets) return;
	if (!scored || scored.length < 2) return;

	const top = scored[0];
	const next = scored[1];

	const values = scored.map(s => target_damage_value(s.mob, context || {}));
	const best = Math.max(...values);
	const traded = best > 0 && (best - values[0]) / best > TARGET_TRADE_PCT;

	const now = Date.now();
	if (!traded && now - _last_target_sample < TARGET_SAMPLE_MS) return;
	_last_target_sample = now;

	errlog_sample("target_choice", {
		pool: scored.length,
		mob: top.mob.mtype,
		chosen_score: +top.score.toFixed(3),
		runner_up_score: +next.score.toFixed(3),
		parts: Object.keys(top.parts).reduce((o, k) => (o[k] = +top.parts[k].toFixed(3), o), {}),
		chosen_hp_pct: top.mob.max_hp ? +((top.mob.hp || 0) / top.mob.max_hp).toFixed(2) : 0,
		traded,
		chosen_value: Math.round(values[0]),
		best_value: Math.round(Math.max(...values))
	});
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// FARM FOCUS — at a clumped spawn Myras picks one target, the party's debuffs and Ulric's swings go on it; held until it dies
// --------------------------------------------------------------------------------------------------------------------------------- //

const FARM_FOCUS_KEY = "AL_farm_focus";
function farm_focus_here() {
	return encounter_setting("farm_focus", false);
}

function farm_focus_engaged(mob) {
	return !!mob && !mob.dead && mob.type === "monster" && get_party_members().includes(mob.target);
}

function farm_focus_id() {
	const saved = storage_read(FARM_FOCUS_KEY);
	return saved ? saved.id : null;
}

function farm_focus() {
	if (!farm_focus_here()) return null;
	const mob = parent.entities[farm_focus_id()];
	return farm_focus_engaged(mob) ? mob : null;
}

function choose_farm_focus(where) {
	if (!farm_focus_here()) return null;
	const kept = farm_focus();
	if (kept && where(kept)) return kept;

	let best = null;
	for (const id in parent.entities) {
		const mob = parent.entities[id];
		if (!farm_focus_engaged(mob) || !where(mob)) continue;
		if (!best || mob.hp > best.hp || (mob.hp === best.hp && mob.id < best.id)) best = mob;
	}
	const id = best ? best.id : null;
	if (id !== farm_focus_id()) storage_write(FARM_FOCUS_KEY, id ? { id, at: Date.now() } : null);
	return best;
}
