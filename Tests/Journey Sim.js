// Cross-map journey simulation: the real smarter_move() plans, the game's own smart_move_logic() executes, every step is checked with can_move, a transport is accepted on the server's own reach (112px from a door's spawn, 160px from the transporter).
//   node "Tests/Journey Sim.js" <map> <x> <y> <to map> <to x> <to y> [speed] [town]
const path = require("path");
const vm = require("vm");
const { boot, minimal_fixture } = require(path.resolve("Tests/Harness.js"));

const [map, x, y, to_map, to_x, to_y, speed, town] = process.argv.slice(2);
const DT = 100;

(async () => {
	const f = minimal_fixture("Riva");
	Object.assign(f.character, { map, in: map, x: +x, y: +y, real_x: +x, real_y: +y, going_x: +x, going_y: +y, speed: +(speed || 70) });
	const { ctx } = await boot(f, {});
	const run = src => vm.runInContext(src, ctx);
	const C = ctx.parent.character;
	C.base = { h: 8, v: 7, vn: 2 };
	const S = { transports: [], bad: [], log: [], town: false, town_left: 0 };
	ctx.__sim = S;
	run(`
		move = (x, y) => { Object.assign(parent.character, { moving: true, going_x: x, going_y: y }); return Promise.resolve(); };
		parent.socket.emit = (event, data) => { if (event === "transport") __sim.transports.push(data); };
		parent.push_deferred = () => Promise.resolve();
		use = name => { if (name === "town") __sim.town = true; };
		log_msg = () => {};
		game_log = (m) => __sim.log.push(m);
		__done = null;
		smarter_move({ map: ${JSON.stringify(to_map)}, x: ${+to_x}, y: ${+to_y} }, (ok, why) => { __done = { ok, why }; }, { town: ${town ? "true" : "false"} }).catch(() => {});
		__plan = smart.plot.map(p => p.transport ? "transport>" + p.map : p.town ? "town" : p.map + ":" + Math.round(p.x) + "," + Math.round(p.y));
	`);
	console.log(`plan (${ctx.__plan.length} nodes): ${ctx.__plan.join(" ")}`);
	let t = 0;
	for (; t < 600000; t += DT) {
		run(`smart_move_logic()`);
		if (S.town && !S.town_left) {
			S.town = false;
			S.town_left = 3000;
			C.c.town = { ms: 3000 };
			console.log(`${(t / 1000).toFixed(1)}s town cast at ${C.map} ${Math.round(C.x)},${Math.round(C.y)}`);
		}
		if (S.town_left) {
			S.town_left -= DT;
			if (S.town_left <= 0) {
				S.town_left = 0;
				delete C.c.town;
				const sp = run(`G.maps[character.map].spawns[0]`);
				Object.assign(C, { x: sp[0], y: sp[1], real_x: sp[0], real_y: sp[1], going_x: sp[0], going_y: sp[1], moving: false });
				console.log(`${(t / 1000).toFixed(1)}s town landed ${C.map}`);
			}
		}
		if (S.transports.length) {
			const tr = S.transports.shift();
			const ok = run(`(function(t){
				const def = G.maps[character.map];
				const door = (def.doors || []).find(d => d[4] === t.to && (d[5] || 0) === t.s && Math.hypot(def.spawns[d[6]][0] - character.real_x, def.spawns[d[6]][1] - character.real_y) < 112);
				const npc = (def.npcs || []).find(n => n.id === "transporter" && n.position && G.npcs.transporter.places[t.to] === t.s && Math.hypot(n.position[0] - character.real_x, n.position[1] - character.real_y) < 160);
				if (!door && !npc) return false;
				const s = G.maps[t.to].spawns[t.s];
				Object.assign(parent.character, { map: t.to, in: t.to, x: s[0], y: s[1], real_x: s[0], real_y: s[1], going_x: s[0], going_y: s[1], moving: false });
				return true;
			})(${JSON.stringify(tr)})`);
			console.log(`${(t / 1000).toFixed(1)}s transport ${tr.to} ${ok ? "ok" : "REFUSED"} at ${C.map} ${Math.round(C.x)},${Math.round(C.y)}`);
			if (!ok) break;
		}
		if (C.moving) {
			const d = Math.hypot(C.going_x - C.real_x, C.going_y - C.real_y);
			const step = C.speed * DT / 1000;
			const nx = d <= step ? C.going_x : C.real_x + (C.going_x - C.real_x) / d * step;
			const ny = d <= step ? C.going_y : C.real_y + (C.going_y - C.real_y) / d * step;
			ctx.__seg = { nx, ny };
			if (!run(`can_move({ map: character.map, x: character.real_x, y: character.real_y, going_x: __seg.nx, going_y: __seg.ny, base: character.base })`)) {
				S.bad.push(`${C.map} ${Math.round(C.real_x)},${Math.round(C.real_y)} -> ${Math.round(nx)},${Math.round(ny)}`);
				C.moving = false;
			} else {
				Object.assign(C, { x: nx, y: ny, real_x: nx, real_y: ny });
				if (d <= step) C.moving = false;
			}
		}
		if (ctx.__done) break;
	}
	const left = C.map === to_map ? Math.round(Math.hypot(C.x - +to_x, C.y - +to_y)) : null;
	console.log(`${(t / 1000).toFixed(1)}s done=${JSON.stringify(ctx.__done)} at ${C.map} ${Math.round(C.x)},${Math.round(C.y)} left=${left} bad_steps=${S.bad.length} lost=${S.log.filter(m => /Lost/.test(m)).length}`);
	if (S.bad.length) console.log(S.bad.slice(0, 5).join("\n"));
})();
