// Offline follower simulation over the game's geometry: Myras walks a navigator route, the real follow_goal() follows her.
//   node "Tests/Follow Sim.js" <map> <lead x> <lead y> <to x> <to y> <follower x> <follower y> <lead speed> <follower speed> <seconds> [v] [start delay ms]
//   env: LAT=<ms> (follower sees her that late), FARM_CRUMBS=x,y,r, DEBUG_AT=<ms> DEBUG_EVERY=<ms>
const path = require("path");
const vm = require("vm");
const { boot, minimal_fixture } = require(path.resolve("Tests/Harness.js"));

const [map, lx, ly, tx, ty, fx, fy, lead_speed, fol_speed, seconds, verbose, delay_ms] = process.argv.slice(2);
const DELAY = +(delay_ms || 0);
const DT = 100;

(async () => {
	const f = minimal_fixture("Riva");
	Object.assign(f.character, { map, in: map, x: +fx, y: +fy, real_x: +fx, real_y: +fy, going_x: +fx, going_y: +fy, speed: +fol_speed });
	const { ctx } = await boot(f, {});
	const run = src => vm.runInContext(src, ctx);
	const C = ctx.parent.character;
	C.base = { h: 8, v: 7, vn: 2 };

	function plan(from, to) {
		const save = { x: C.x, y: C.y, real_x: C.real_x, real_y: C.real_y };
		Object.assign(C, { x: from.x, y: from.y, real_x: from.x, real_y: from.y });
		ctx.__to = to;
		const r = run(`(function(){
			smart.map=character.map; smart.x=__to.x; smart.y=__to.y;
			smart.moving=true; smart.found=false; smart.searching=false; smart.use_town=false; smart.plot=[]; smart.flags={};
			smart.on_done=()=>{};
			start_pathfinding();
			let n=0; while(smart.moving && !smart.found && n++<5000) bfs();
			const p=(smart.plot||[]).map(q=>({x:q.x,y:q.y}));
			smart.moving=false; smart.found=false; smart.plot=[];
			return p;
		})()`);
		Object.assign(C, save);
		return r;
	}

	const lead_path = run(`nav_path(${JSON.stringify(map)}, { x: ${+lx}, y: ${+ly} }, { x: ${+tx}, y: ${+ty} }).points.slice(1)`);
	const L = { x: +lx, y: +ly, path: lead_path.slice(), holding: false, done: false };
	ctx.parent.entities.Myras = {
		name: "Myras", id: "Myras", type: "character", ctype: "priest", x: L.x, y: L.y, real_x: L.x, real_y: L.y,
		moving: false, going_x: L.x, going_y: L.y, speed: +lead_speed, c: {}, s: {}, rip: false, hp: 9000, max_hp: 9000, mp: 8000, max_mp: 8000, level: 93, xp: 0,
	};
	const ME = { journey: null, straight: null, parks: 0, searches: 0, last_search: -1e9 };
	ctx.__sim = ME;
	run(`
		travel_is_active = () => !!__sim.journey;
		read_state_cache = name => name === "Myras" ? { map: character.map, x: parent.entities.Myras.x, y: parent.entities.Myras.y, formation: true, goal: "home", speed: ${+lead_speed}, last_seen: Date.now() } : null;
		party_state = name => name === "Myras" ? Object.assign(read_state_cache(name), { live: true, x: parent.entities.Myras.x, y: parent.entities.Myras.y, going: parent.entities.Myras.moving ? { x: parent.entities.Myras.going_x, y: parent.entities.Myras.going_y } : null, speed: ${+lead_speed}, town: false, rip: false }) : null;
		move = (x, y) => { __sim.straight = { x, y }; character.moving = true; character.going_x = x; character.going_y = y; return Promise.resolve(); };
		log_msg = () => {};
	`);

	if (process.env.FARM_CRUMBS) {
		const [cx, cy, r] = process.env.FARM_CRUMBS.split(",").map(Number);
		ctx.__crumbs = Array.from({ length: 16 }, (_, i) => ({ x: Math.round(cx + Math.cos(i / 16 * 6.283) * r), y: Math.round(cy + Math.sin(i / 16 * 6.283) * r) }));
		ctx.__crumbs.push({ x: L.x, y: L.y });
		run(`if (typeof _trail !== "undefined") { _trail.map = character.map; _trail.crumbs = __crumbs; _trail.seen = { x: ${L.x}, y: ${L.y} }; _trail.leg = { x: ${L.x}, y: ${L.y} }; if (typeof trail_seen_her === "function") trail_seen_her(); }`);
	}
	const labels = [];
	let last_label = null;
	let switches = 0, journey_switches = 0, max_gap = 0, holds = 0, hold_ticks = 0;
	const step = (o, to, dist) => {
		const d = Math.hypot(to.x - o.x, to.y - o.y);
		if (d <= dist) { o.x = to.x; o.y = to.y; return dist - d; }
		o.x += (to.x - o.x) / d * dist;
		o.y += (to.y - o.y) / d * dist;
		return 0;
	};

	for (let t = 0; t < +seconds * 1000; t += DT) {
		const gap = Math.hypot(C.x - L.x, C.y - L.y);
		if (L.holding ? gap <= 120 : gap > 250) {
			if (!L.holding) holds++;
			L.holding = !L.holding;
		}
		if (L.holding) hold_ticks++;
		const E = ctx.parent.entities.Myras;
		if (!L.holding && L.path.length) {
			let left = +lead_speed * DT / 1000;
			while (left > 0 && L.path.length) {
				left = step(L, L.path[0], left);
				if (left > 0 || (L.x === L.path[0].x && L.y === L.path[0].y)) L.path.shift();
			}
			E.moving = L.path.length > 0;
			if (E.moving) { E.going_x = L.path[0].x; E.going_y = L.path[0].y; }
		} else {
			E.moving = false; E.going_x = L.x; E.going_y = L.y;
		}
		const LAT = +(process.env.LAT || 0);
		L.hist = L.hist || [];
		L.hist.push({ t, x: L.x, y: L.y, moving: E.moving, gx: E.going_x, gy: E.going_y });
		while (L.hist.length > 1 && L.hist[1].t <= t - LAT) L.hist.shift();
		const seen = L.hist[0];
		E.x = E.real_x = seen.x; E.y = E.real_y = seen.y; E.moving = seen.moving; E.going_x = seen.gx; E.going_y = seen.gy;

		if (t < DELAY) continue;
		const g = run(`(function(){ if (typeof record_leader_trail === "function") record_leader_trail(); else record_leader_seen(); const g = follow_goal(); set_goal(g); return g && JSON.parse(JSON.stringify(g)); })()`);
		const label = g ? g.label : "idle";
		if (process.env.DEBUG_AT && (label === "follow-journey" || (t >= +process.env.DEBUG_AT && t % (+process.env.DEBUG_EVERY || 2000) === 0))) {
			console.log("DBG", (t/1000).toFixed(1), label, "me", Math.round(C.x), Math.round(C.y), "lead", Math.round(L.x), Math.round(L.y), "goal", JSON.stringify(g && (g.point || { x: g.x, y: g.y })),
				run(`JSON.stringify({ direct: nav_can_walk(character.map, character.real_x, character.real_y, parent.entities.Myras.x, parent.entities.Myras.y), from_snaps: nav_snaps(nav_grid(character.map), { x: character.real_x, y: character.real_y }).length, to_snaps: nav_snaps(nav_grid(character.map), { x: parent.entities.Myras.x, y: parent.entities.Myras.y }).length, cmt: ${g && g.point ? `can_move_to(${g.point.x}, ${g.point.y})` : "null"} })`), "journey", !!ME.journey, "straight", JSON.stringify(ME.straight));
		}
		if (label !== last_label) {
			switches++;
			const was_j = /journey/.test(last_label || "") || (typeof record_leader_trail === 'function' && last_label === 'follow'), is_j = /journey/.test(label) || (typeof record_leader_trail === 'function' && label === 'follow');
			if (was_j !== is_j && last_label !== null) journey_switches++;
			labels.push(`${(t / 1000).toFixed(1)} ${label} gap=${Math.round(gap)}`);
			last_label = label;
		}
		if (!g || g.local) {
			if (ME.journey) { ME.journey = null; ME.parks++; C.moving = false; ME.straight = null; C.going_x = C.x; C.going_y = C.y; }
			if (g && (g.local === "step" || g.local === "trail" || g.local === "pursue")) run(`LOCAL_STEPS[${JSON.stringify(g.local)}](${JSON.stringify(g)})`);
		} else {
			const j = ME.journey;
			const remaining = Math.hypot(C.x - g.x, C.y - g.y);
			const drifted = !j || Math.hypot(j.x - g.x, j.y - g.y) > Math.max(80, remaining * 0.3);
			if (remaining <= (g.radius || 40)) { ME.journey = null; }
			else if (drifted && t - ME.last_search > (j ? 3000 : 500)) {
				ME.searches++; ME.last_search = t;
				ME.journey = { x: g.x, y: g.y, path: plan({ x: C.x, y: C.y }, { x: g.x, y: g.y }) };
				ME.straight = null;
			}
		}
		let left = +fol_speed * DT / 1000;
		if (ME.journey) {
			const p = ME.journey.path;
			while (left > 0 && p.length) {
				left = step(C, p[0], left);
				if (left > 0 || (C.x === p[0].x && C.y === p[0].y)) p.shift();
			}
			C.moving = p.length > 0;
			if (C.moving) { C.going_x = p[0].x; C.going_y = p[0].y; }
		} else if (ME.straight) {
			step(C, ME.straight, left);
			if (C.x === ME.straight.x && C.y === ME.straight.y) { ME.straight = null; C.moving = false; }
		}
		C.real_x = C.x; C.real_y = C.y;
		max_gap = Math.max(max_gap, Math.hypot(C.x - L.x, C.y - L.y));
		if (!L.path.length && Math.hypot(C.x - L.x, C.y - L.y) < 60) {
			console.log(`arrived together at ${(t / 1000).toFixed(1)}s`);
			break;
		}
	}
	console.log(`leader path ${lead_path.length} nodes; label changes ${switches}, journey<->local ${journey_switches}, searches ${ME.searches}, parks ${ME.parks}, leader holds ${holds} (${(hold_ticks * DT / 1000).toFixed(1)}s), max gap ${Math.round(max_gap)}, end gap ${Math.round(Math.hypot(C.x - L.x, C.y - L.y))}`);
	if (verbose) console.log(labels.join("\n"));
})();
