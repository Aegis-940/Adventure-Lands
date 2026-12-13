// --------------------------------------------------------------------------------------------------------------------------------- //
// MESSAGING — CM (character message) handlers and the localStorage-backed state cache
// --------------------------------------------------------------------------------------------------------------------------------- //

// --------------------------------------------------------------------------------------------------------------------------------- //
// CM HANDLERS
// --------------------------------------------------------------------------------------------------------------------------------- //

const _cmListeners = [];

function add_cm_listener(fn) {
	if (!_cmListeners.includes(fn)) _cmListeners.push(fn);
}

function remove_cm_listener(fn) {
	const index = _cmListeners.indexOf(fn);
	if (index !== -1) _cmListeners.splice(index, 1);
}

function cm_dispatch(name, data) {
	_cmListeners.forEach(fn => {
		try {
			fn(name, data);
		} catch (e) {
			catcher(e, "cm listener");
		}
	});
}

const CM_HANDLERS = {
	"panic": (name, data) => {
		if (name !== "Myras") return;
		const late = Date.now() - data.t;
		if (late >= ERRLOG_STORAGE_LATE_MS) errlog_timeline("cm_late", `panic ${data.state} from ${name} ${late}ms (sent ${data.t})`);
		if (data.state && dungeon_flag("fight_through_tank_panic")) return;
		if (!data.state) _tank_panic_latched = false;
		if (!data.state && panicking) {
			const threat = panic_threat();
			if (!panic_clear(threat) || !panic_scare_spent(threat)) return set_panic(true, "holding for our own all-clear", false);
		}
		set_panic(!!data.state, "broadcast from the healer", !!data.state);
	},

	"suppress_reset": (name, data) => set_suppress_reset(data.state !== false),

	"enter_instance": async (name, data) => {
		await join_dungeon_instance(data);
	},

	"dungeon_mode": (name, data) => set_dungeon_mode(data.dungeon || null, false),

	"dungeon_focus": (name, data) => set_dungeon_focus_target(data.id || null),

	"dreams_exit": () => dreams_leave(),

	"dungeon_bail": async (name, data) => {
		await dungeon_bail_out(data.reason || `${name} called it`, false);
	},

	"send_loot": async (name) => {
			await send_to_merchant();
	},

	"give_item": async (name, data) => {
		await give_item(name, data.item, data.level);
	},

	"collect_loot": (name) => {
		request_delivery(`${name} asked for a pickup`);
	},


	"reload": () => staggered_reload()
};

function send_updates() {
	parent.socket.emit("send_updates", {});
}

function cm_handle(name, data) {
	if (!["Ulric", "Riva", "Myras", "Riff"].includes(name)) {
		log_msg("warn", "Unauthorized CM from " + name);
		return;
	}

	const handler = CM_HANDLERS[data.type];
	if (handler) {
		if (handler.constructor.name === "AsyncFunction") {
			handler(name, data).catch(e => catcher(e, "cm " + data.type));
		} else {
			try {
				handler(name, data);
			} catch (e) {
				catcher(e, "cm " + data.type);
			}
		}
	}
}


// --------------------------------------------------------------------------------------------------------------------------------- //
// STATE CACHE (localStorage — shared across all characters' browser tabs on this origin)
// --------------------------------------------------------------------------------------------------------------------------------- //

const STATE_CACHE_WRITE_MS = 500;
const STATE_CACHE_HEARTBEAT_MS = 5000;

function get_full_character_state() {
	return {
		hp: character.hp,
		max_hp: character.max_hp,
		mp: character.mp,
		max_mp: character.max_mp,
		level: character.level,
		xp: character.xp,
		gold: character.gold,
		map: character.map,
		in: character.in,
		cave_run: character.cave ? character.cave.run : null,
		x: character.x,
		y: character.y,
		rip: character.rip,
		town: town_channelling(),
		formation: party_in_formation(),
		disengaging: disengaging(),
		goal: current_goal_label(),
		surge_at: surge_cast_at,
		stomp_ready_at: stomp_ready_at,
		help_until: healer_help_until,
		free_slots: character.esize,
		loose_slots: loose_loot(0).length,
		ship_slots: shippable_loot().length,
		cipher_bag: cipher_bag(),
		mluck_until: character.s.mluck ? Date.now() + character.s.mluck.ms : 0,
		holiday_spirit: !!character.s.holidayspirit,
		last_seen: Date.now(),
	};
}

let _state_cache_sig = "";
let _state_cache_wrote = 0;

function write_state_cache() {
	const state = get_full_character_state();
	const now = state.last_seen;
	state.last_seen = 0;
	const sig = JSON.stringify(state);
	if (sig === _state_cache_sig && now - _state_cache_wrote < STATE_CACHE_HEARTBEAT_MS) return;
	_state_cache_sig = sig;
	_state_cache_wrote = now;
	state.last_seen = now;

	const t0 = Date.now();
	storage_write(STATE_CACHE_KEY_PREFIX + character.name, state);
	errlog_time("io state setItem", Date.now() - t0);
}

function party_state(name) {
	const cached = read_state_cache(name);
	const live = get_player(name);
	if (!live) return cached;
	return Object.assign({}, cached, {
		live: true,
		map: character.map,
		x: live.x,
		y: live.y,
		rip: !!live.rip,
		hp: live.hp,
		max_hp: live.max_hp,
		mp: live.mp,
		max_mp: live.max_mp,
		level: live.level,
		xp: live.xp,
		speed: live.speed,
		going: live.moving ? { x: live.going_x, y: live.going_y } : null,
		town: !!live.c.town,
	});
}

function state_cache_loop() {
	every("state_cache_loop", { ms: STATE_CACHE_WRITE_MS, kind: "automation" }, () => {
		write_state_cache();
		return STATE_CACHE_WRITE_MS;
	});
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// BOOT
// --------------------------------------------------------------------------------------------------------------------------------- //

on_boot("Character Messaging", () => {
	on_cm = cm_dispatch;
	add_cm_listener(cm_handle);
	every("send updates", { ms: 20000, kind: "automation", fixed: true }, send_updates);
});
