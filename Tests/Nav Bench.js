// Navigator benchmark: random hitbox-reachable pairs per map, timed, every segment checked with the game's can_move.
//   node "Tests/Nav Bench.js" <map,map,...> <pairs>     (GAME=1 also runs the game's pathfinder; slow)
const path = require("path");
const vm = require("vm");
const { boot, minimal_fixture } = require(path.resolve("Tests/Harness.js"));
const MAPS = (process.argv[2] || "main,halloween,mforest,mtunnel,desertland,winterland,spookytown,cave").split(",");
const PAIRS = +(process.argv[3] || 15);
(async () => {
	const f = minimal_fixture("Riva");
	const { ctx } = await boot(f, {});
	const run = src => vm.runInContext(src, ctx);
	ctx.__MAPS = MAPS; ctx.__PAIRS = PAIRS; ctx.__now = () => Number(process.hrtime.bigint()) / 1e6; ctx.__GAME = !!process.env.GAME;
	const res = run(`(function(){
		let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
		const out = [];
		for (const map of __MAPS) {
			if (!G.maps[map] || !G.geometry[map]) continue;
			character.map = character.in = map; parent.character.map = map; character.base = NAV_BASE;
			const tg = __now(); const grid = nav_grid(map); out.push({ map, grid_ms: __now() - tg });
			const spawn = G.maps[map].spawns[0];
			const seen = nav_reachable(grid, { x: spawn[0], y: spawn[1] });
			const cells = [];
			for (let i = 0; i < seen.length; i++) if (seen[i]) cells.push(i);
			for (let p = 0; p < __PAIRS; p++) {
				const from = nav_cell_point(grid, cells[Math.floor(rnd() * cells.length)]);
				const to = nav_cell_point(grid, cells[Math.floor(rnd() * cells.length)]);
				let t = __now();
				const r = nav_path(map, from, to);
				const ours_ms = __now() - t;
				let bad = 0; if (r) for (let k = 1; k < r.points.length; k++) if (!nav_can_walk(map, r.points[k-1].x, r.points[k-1].y, r.points[k].x, r.points[k].y)) bad++;
				character.real_x = character.x = from.x; character.real_y = character.y = from.y;
				smart.map = map; smart.x = to.x; smart.y = to.y; smart.moving = true; smart.found = false; smart.searching = false; smart.use_town = false; smart.plot = []; smart.flags = {};
				let failed = false; smart.on_done = ok => { if (!ok) failed = true; };
				t = __now();
				if (__GAME) start_pathfinding();
				let n = 0; while (__GAME && smart.moving && !smart.found && n++ < 20000) bfs();
				const game_ms = __now() - t;
				let glen = 0, prev = from;
				for (const q of smart.plot || []) { glen += Math.hypot(q.x - prev.x, q.y - prev.y); prev = q; }
				out.push({ map, bad, ours: r ? Math.round(r.length) : null, ours_pts: r ? r.points.length : 0, exp: r ? r.expansions : 0, ours_ms, game: smart.found && !failed ? Math.round(glen) : null, game_pts: (smart.plot || []).length, game_ms });
				smart.moving = false;
			}
		}
		return out;
	})()`);
	const by = {};
	for (const r of res) {
		if (r.grid_ms !== undefined) { console.log(r.map, "grid built in", r.grid_ms.toFixed(1), "ms"); continue; }
		const b = by[r.map] || (by[r.map] = { n: 0, ours_found: 0, game_found: 0, ratio: [], ours_ms: [], game_ms: [], worst_ms: 0, mism: [] });
		b.n++; if (r.ours !== null) b.ours_found++; if (r.game !== null) b.game_found++;
		if (r.ours !== null && r.game !== null && r.game > 0) b.ratio.push(r.ours / r.game);
		if (process.env.GAME && (r.ours === null) !== (r.game === null)) b.mism.push(r);
		b.ours_ms.push(r.ours_ms); b.game_ms.push(r.game_ms); b.worst_ms = Math.max(b.worst_ms, r.ours_ms); b.bad = (b.bad || 0) + r.bad;
	}
	const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : NaN;
	for (const [m, b] of Object.entries(by)) {
		console.log(`${m.padEnd(12)} n=${b.n} found ours/game ${b.ours_found}/${b.game_found}  length ours/game ${avg(b.ratio).toFixed(3)}  ms ours avg ${avg(b.ours_ms).toFixed(2)} worst ${b.worst_ms.toFixed(1)} bad_segments ${b.bad}  game avg ${avg(b.game_ms).toFixed(1)}`);
		for (const x of b.mism) console.log("   mismatch", JSON.stringify(x));
	}
})();
