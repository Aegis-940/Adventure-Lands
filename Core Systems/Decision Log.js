// --------------------------------------------------------------------------------------------------------------------------------- //
// DECISION LOG — what this character chose and what came of it, summed per ledger window and archived beside the ledger
// --------------------------------------------------------------------------------------------------------------------------------- //

const DECISION_RING = 150;
const DECISION_RING_MS = 10000;
const DECISION_SAMPLE_MS = 1000;
const DECISION_PULL_AGGRO_CAP = 10;

let _decisions = null;
const _decision_ring = [];
let _decision_goal = null;

function decision_window(now) {
	return {
		started: now,
		casts: {},
		values: {},
		actions: {},
		pulls: {},
		bursts: {},
		gear: {},
		panics: {},
		outcomes: {},
		taken: { damage: 0, hits: 0, biggest: 0, by_mtype: {} },
		mana_in: { potions: 0, potion_waste: 0, manasteal: 0, mp_start: character.mp },
		hp_in: { potions: 0, potion_waste: 0 },
		attack: { samples: 0, frequency: 0, in_range_s: 0, ready_idle_s: 0 },
		worn_s: {},
		goal_s: {},
		panic_s: 0,
	};
}

function decision_add(map, key, field, amount) {
	const entry = map[key] || (map[key] = {});
	entry[field] = (entry[field] || 0) + amount;
	return entry;
}

function decision_ring_push(kind, name, detail) {
	_decision_ring.push(Object.assign({ t: Date.now(), kind, name }, detail));
	if (_decision_ring.length > DECISION_RING) _decision_ring.shift();
}

function recent_decisions() {
	const now = Date.now();
	return _decision_ring.filter(d => now - d.t <= DECISION_RING_MS).map(d => Object.assign({}, d, { t: undefined, ms_ago: now - d.t }));
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// RECORDERS — called from the choke points; like errlog_*, they never throw into their caller
// --------------------------------------------------------------------------------------------------------------------------------- //

function record_cast_value(name, value) {
	try {
		decision_add(_decisions.values, name, "n", 1);
		decision_add(_decisions.values, name, "predicted", Math.round(value));
	} catch (e) { }
}

function record_action(label, target) {
	try {
		const entry = decision_add(_decisions.actions, label, "n", 1);
		const pull = !!target && target.type === "monster" && !target.target;
		const hp = Math.round(100 * character.hp / character.max_hp);
		const on = target ? (target === character ? character.name : target.name || target.mtype) : null;
		if (!pull) return decision_ring_push("action", label, { on, hp, targets: character.targets });
		const aggro = Math.min(monsters_targeting_me(), DECISION_PULL_AGGRO_CAP);
		entry.pulls = (entry.pulls || 0) + 1;
		_decisions.pulls[aggro] = (_decisions.pulls[aggro] || 0) + 1;
		decision_ring_push("pull", label, { mob: target.mtype, aggro, hp });
	} catch (e) { }
}

function record_burst(owner, ops) {
	try {
		decision_add(_decisions.bursts, owner, "n", 1);
		decision_add(_decisions.bursts, owner, "ops", ops);
		decision_ring_push("burst", owner, { ops });
	} catch (e) { }
}

function record_gear(group, sets) {
	try {
		const name = group + ":" + sets.join("+");
		decision_add(_decisions.gear, name, "n", 1);
		decision_ring_push("gear", name);
	} catch (e) { }
}

function record_panic(reason) {
	try {
		decision_add(_decisions.panics, reason, "n", 1);
		decision_ring_push("panic", reason);
	} catch (e) { }
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// OUTCOMES — every cast the server confirms, and every hit by or on this character
// --------------------------------------------------------------------------------------------------------------------------------- //

function decision_on_skill_timeout(data) {
	if (!data || !data.name || data.reason === "attack_ms" || !G.skills[data.name]) return;
	const entry = decision_add(_decisions.casts, data.name, "n", 1);
	entry.mana = (entry.mana || 0) + skill_mp_cost(data.name);
	entry.penalty_ms = (entry.penalty_ms || 0) + (data.penalty || 0);
	if (data.name !== "attack") decision_ring_push("cast", data.name);
}

function is_me(id) {
	return id === character.id || id === character.name;
}

function hit_party(id) {
	const e = parent.entities[id];
	return e ? e.mtype || e.name : id;
}

function normalise_hit(data) {
	const by_me = is_me(data.hid);
	return {
		by_me,
		on_me: is_me(data.id),
		source: data.source || "attack",
		damage: data.damage || 0,
		returned: by_me ? data.dreturn || 0 : 0,
		manasteal: by_me ? data.manasteal || 0 : 0,
		kill: !!data.kill,
		miss: !!(data.miss || data.evade || data.avoid),
		from: hit_party(data.hid),
		to: hit_party(data.id),
	};
}

function decision_take(damage, from) {
	const taken = _decisions.taken;
	taken.damage += damage;
	taken.hits++;
	taken.biggest = Math.max(taken.biggest, damage);
	taken.by_mtype[from] = (taken.by_mtype[from] || 0) + damage;
}

function decision_on_hit(data) {
	if (!data || data.heal) return;
	const hit = normalise_hit(data);
	if (hit.by_me) {
		const entry = decision_add(_decisions.outcomes, hit.source, "hits", 1);
		entry.damage = (entry.damage || 0) + hit.damage;
		if (hit.kill) entry.kills = (entry.kills || 0) + 1;
		if (hit.miss) entry.misses = (entry.misses || 0) + 1;
	}
	if (hit.manasteal) _decisions.mana_in.manasteal += hit.manasteal;
	if (hit.on_me && hit.damage) decision_take(hit.damage, hit.from);
	if (hit.returned) decision_take(hit.returned, hit.to);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// TIME — where each second went: the weapon worn, the goal, panic
// --------------------------------------------------------------------------------------------------------------------------------- //

function decision_on_potion(potion) {
	const into = potion.kind === "mp" ? _decisions.mana_in : _decisions.hp_in;
	const landed = Math.min(potion.amount, potion.room);
	into.potions += landed;
	into.potion_waste += potion.amount - landed;
}

function monster_in_attack_range() {
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type === "monster" && !e.dead && is_in_range(e, "attack")) return true;
	}
	return false;
}

function decision_sample_attack(seconds) {
	const a = _decisions.attack;
	a.samples++;
	a.frequency += character.frequency;
	if (character.rip || !monster_in_attack_range()) return;
	a.in_range_s += seconds;
	if (!is_on_cooldown("attack")) a.ready_idle_s += seconds;
}

function decision_sample() {
	const seconds = DECISION_SAMPLE_MS / 1000;
	const goal = current_goal_label() || "none";
	decision_sample_attack(seconds);
	decision_add(_decisions, "worn_s", weapon_label(), seconds);
	decision_add(_decisions, "goal_s", goal, seconds);
	if (panicking) _decisions.panic_s += seconds;
	if (goal !== _decision_goal) {
		_decision_goal = goal;
		decision_ring_push("goal", goal);
	}
}

function decision_window_close(data) {
	const w = _decisions;
	w.mana_in.mp_end = character.mp;
	_decisions = decision_window(data.now);
	errlog_archive("decisions", Object.assign({}, w, { started: undefined, window_s: Math.round((data.now - w.started) / 1000) }));
}

function decision_log_start() {
	_decisions = decision_window(Date.now());
	on_socket("skill_timeout", "decision_casts", decision_on_skill_timeout);
	on_socket("hit", "decision_outcomes", decision_on_hit);
	bus_on("ledger_window", "decision_window", decision_window_close);
	bus_on("potion", "decision_potion", decision_on_potion);
	every("decision sample", { ms: DECISION_SAMPLE_MS, kind: "telemetry", fixed: true }, decision_sample);
}
