// --------------------------------------------------------------------------------------------------------------------------------- //
// PARTY MANAGEMENT — panic and its broadcast, party invites, where home is
// --------------------------------------------------------------------------------------------------------------------------------- //

// --------------------------------------------------------------------------------------------------------------------------------- //
// CHARACTER MODE — one owner of the panic flags, one name for where home is
// --------------------------------------------------------------------------------------------------------------------------------- //

var panicking = false;
var panic_external = false;
var panic_external_since = 0;
var panic_since = 0;

function set_panic(on, reason, external) {
	const ext = external === undefined ? panic_external : !!external;
	if (panicking === on && panic_external === ext) return;

	const starting = !!on && !panicking;
	if (on && !panicking) panic_since = Date.now();
	if (!on) panic_since = 0;
	panicking = !!on;
	panic_external = ext;
	panic_external_since = ext && on ? Date.now() : 0;
	if (starting) {
		setTimeout(() => errlog_snapshot("panic"));
		record_panic(reason);
	}

	if (on) log_msg("warn", `Panic: ${reason}`);
	else log_msg("event", `✅ Panic over: ${reason}`);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// PANIC — binary. A threat latches it on; it stays on through the orb and the scare, and only an all-clear releases it.
// --------------------------------------------------------------------------------------------------------------------------------- //

const EXTERNAL_PANIC_MAX_MS = 60000;
const SELF_PANIC_MAX_MS = 60000;

function monsters_targeting_me() {
	return character.targets;
}

function panic_ignored_on_me() {
	let ignored = 0;
	for (const id in parent.entities) {
		const e = parent.entities[id];
		if (e.type !== "monster" || e.dead || e.target !== character.name) continue;
		if (encounter_trait("panic_ignore", e)) ignored++;
	}
	return ignored;
}

function panic_on_me() {
	return monsters_targeting_me() - panic_ignored_on_me();
}

function panic_aggro_limit() {
	return encounter_home_setting("panic_aggro", null) || PANIC_THRESHOLDS.aggro;
}

var _tank_panic_latched = false;

function tank_panic() {
	const tank = COHESION_FOLLOWERS.includes(character.name) ? get_player("Myras") : null;
	if (!tank || tank.rip) {
		_tank_panic_latched = false;
		return false;
	}
	const t = TANK_PANIC_THRESHOLDS;
	if (tank.hp < tank.max_hp * t.low_hp || tank.mp < tank.max_mp * t.low_mp) _tank_panic_latched = true;
	else if (tank.hp >= tank.max_hp * t.high_hp && tank.mp >= tank.max_mp * t.high_mp) _tank_panic_latched = false;
	return _tank_panic_latched;
}

function panic_threat() {
	const t = PANIC_THRESHOLDS;
	const on_me = panic_on_me();
	const aggro_limit = panic_aggro_limit();
	const low_health = character.hp < character.max_hp * t.low_hp;
	const low_mana = character.mp < character.max_mp * t.low_mp;
	const high_aggro = on_me >= aggro_limit;
	const trapped = !dungeon_flag("ignore_travel_panic") && !disengaging() && !pursued_boss() && is_travelling() && on_me >= 1;
	const tank = tank_panic();

	return {
		on_me, aggro_limit, low_health, trapped, tank,
		hard: low_health || low_mana || high_aggro,
		reasons: [
			low_health && "low health",
			low_mana && "low mana",
			high_aggro && "high aggro",
			trapped && `${on_me} on us while travelling`,
			tank && "the healer is in panic",
		].filter(Boolean),
	};
}

function panic_clear(threat) {
	const t = PANIC_THRESHOLDS;
	return character.hp >= character.max_hp * t.high_hp
		&& character.mp >= character.max_mp * t.high_mp
		&& threat.on_me < threat.aggro_limit
		&& !threat.trapped
		&& !threat.tank;
}

function panic_scare_spent(threat) {
	return threat.on_me === 0 || is_on_cooldown("scare");
}

function release_panic(reason, broadcast) {
	set_panic(false, reason, false);
	if (broadcast) broadcast_panic(false);
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BROADCAST — the healer's panic reaches the other windows through localStorage, not the game server
// --------------------------------------------------------------------------------------------------------------------------------- //

const PANIC_BROADCAST_KEY = "AL_panic_broadcast";

function broadcast_panic(state) {
	storage_write(PANIC_BROADCAST_KEY, { from: character.name, to: PANIC_BROADCAST_TARGETS, state, t: Date.now() });
}

function on_panic_broadcast(e) {
	if (e.key !== PANIC_BROADCAST_KEY) return;
	const msg = JSON.parse(e.newValue);
	if (msg.from !== "Myras" || !msg.to.includes(character.name)) return;
	if (!msg.state) _tank_panic_latched = false;
	if (!msg.state && panicking) {
		const threat = panic_threat();
		if (!panic_clear(threat) || !panic_scare_spent(threat)) return set_panic(true, "holding for our own all-clear", false);
	}
	set_panic(!!msg.state, "broadcast from the healer", !!msg.state);
}

function panic_check() {
	if (dungeon_bailing()) return;

	const threat = panic_threat();

	if (!panicking) {
		if (!threat.reasons.length) return;
		set_panic(true, threat.reasons.join(", "), false);
		if (threat.hard) broadcast_panic(true);
		return;
	}

	scare_off();

	if (panic_external) {
		if (Date.now() - panic_external_since > EXTERNAL_PANIC_MAX_MS) {
			release_panic("healer's hold expired without an all-clear", false);
		}
		return;
	}

	if (panic_clear(threat) && panic_scare_spent(threat)) return release_panic("recovered", true);

	if (Date.now() - panic_since > SELF_PANIC_MAX_MS && !threat.low_health && !threat.trapped) {
		errlog_count("panic released on timeout");
		release_panic("held too long with health intact — releasing to recover", true);
	}
}

function scare_off() {
	if (cave_paused()) return false;
	if (is_on_cooldown("scare")) return false;
	if (monsters_targeting_me() === 0) return false;
	if (character.mp < skill_mp_cost("scare")) {
		errlog_count("scare no mp");
		return false;
	}
	if (!set_available("panic")) {
		errlog_count("scare no jacko");
		return false;
	}

	return !!equip_burst({ owner: "scare", priority: EQUIP_PRIORITY.panic, arm: "panic", between: fire_scare });
}

function fire_scare(armed) {
	parent.next_skill.scare = new Date(Date.now() + G.skills.scare.cooldown);
	errlog_count(armed.ops.length ? "scare fired with swap" : "scare fired");
	log_msg("event", "Using Scare!");
	use_skill("scare").catch(e => log_msg("error", `[PANIC] Error using scare: ${fmt_err(e)}`));
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// DISENGAGE — walking off a fight to an event: stop fighting, keep jacko on, scare off whatever follows
// --------------------------------------------------------------------------------------------------------------------------------- //

function disengaging() {
	const g = current_goal();
	return !!(g && g.disengage);
}

function disengage_check() {
	if (disengaging() && monsters_targeting_me() > 0) scare_off();
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// PARTY MANAGER
// --------------------------------------------------------------------------------------------------------------------------------- //

function party_manager() {
	const am_leader = character.name === PARTY_LEADER;
	const am_member = PARTY_MEMBERS.includes(character.name);
	const current_party = Object.keys(parent.party);

	if (am_leader) {
		current_party.filter(party_excluded).forEach(kick_party_member);
		PARTY_MEMBERS.forEach(name => {
			if (name === character.name || party_excluded(name)) return;
			if (!current_party.includes(name)) {
				send_party_invite(name);
				accept_party_request(name);
			}
		});
	} else if (am_member) {
		if (!current_party.includes(PARTY_LEADER)) {
			send_party_request(PARTY_LEADER);
			accept_party_invite(PARTY_LEADER);
		}
	}
}

function party_excluded(name) {
	return dungeon_flag("party_only") && !DUNGEON_PARTY.includes(name);
}

function accept_if_party(name, accept) {
	if (party_excluded(name)) return;
	if (name === PARTY_LEADER || PARTY_MEMBERS.includes(name)) accept(name);
}

function on_party_request(name) { accept_if_party(name, accept_party_request); }
function on_party_invite(name) { accept_if_party(name, accept_party_invite); }

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Party Management", () => {
	on_dom(window, "storage", "panic_broadcast", on_panic_broadcast);
});
