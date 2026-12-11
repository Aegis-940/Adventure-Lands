// --------------------------------------------------------------------------------------------------------------------------------- //
// NAVIGATION — our own walk grid over the game's wall lines: paths on one map, and the furthest point of one in a straight line
// --------------------------------------------------------------------------------------------------------------------------------- //

const NAV_STEP = 8;
const NAV_BASE = { h: 8, v: 7, vn: 2 };
const NAV_MARGIN = 1;
const NAV_SNAP_CELLS = 3;
const NAV_SNAP_FAR_CELLS = 8;
const NAV_SNAP_KEEP = 4;
const NAV_LOS_SAMPLE = 2;
const NAV_ON_LINE = 0.01;

let _nav_grids = {};
let _nav_search = null;

function nav_can_walk(map, x, y, tx, ty) {
	return can_move({ map, x, y, going_x: tx, going_y: ty, base: NAV_BASE });
}

function nav_grid(map) {
	if (_nav_grids[map]) return _nav_grids[map];
	const geo = G.geometry[map];
	const x0 = Math.floor(geo.min_x / NAV_STEP) * NAV_STEP;
	const y0 = Math.floor(geo.min_y / NAV_STEP) * NAV_STEP;
	const w = Math.ceil((geo.max_x - x0) / NAV_STEP) + 1;
	const h = Math.ceil((geo.max_y - y0) / NAV_STEP) + 1;
	const blocked = new Uint8Array(w * h);
	const mark = (px_lo, px_hi, py_lo, py_hi) => {
		const ix_lo = Math.max(0, Math.ceil((px_lo - x0) / NAV_STEP));
		const ix_hi = Math.min(w - 1, Math.floor((px_hi - x0) / NAV_STEP));
		const iy_lo = Math.max(0, Math.ceil((py_lo - y0) / NAV_STEP));
		const iy_hi = Math.min(h - 1, Math.floor((py_hi - y0) / NAV_STEP));
		for (let iy = iy_lo; iy <= iy_hi; iy++) blocked.fill(1, iy * w + ix_lo, iy * w + ix_hi + 1);
	};
	const m = NAV_MARGIN;
	for (const [x, ya, yb] of geo.x_lines || []) mark(x - NAV_BASE.h - m, x + NAV_BASE.h + m, ya - NAV_BASE.vn - m, yb + NAV_BASE.v + m);
	for (const [y, xa, xb] of geo.y_lines || []) mark(xa - NAV_BASE.h - m, xb + NAV_BASE.h + m, y - NAV_BASE.vn - m, y + NAV_BASE.v + m);
	_nav_grids[map] = { map, x0, y0, w, h, blocked };
	return _nav_grids[map];
}

function nav_free(grid, ix, iy) {
	return ix >= 0 && iy >= 0 && ix < grid.w && iy < grid.h && !grid.blocked[iy * grid.w + ix];
}

function nav_cell_point(grid, i) {
	return { x: grid.x0 + (i % grid.w) * NAV_STEP, y: grid.y0 + Math.floor(i / grid.w) * NAV_STEP };
}

function nav_snaps(grid, p) {
	const near = nav_snaps_within(grid, p, NAV_SNAP_CELLS);
	return near.length ? near : nav_snaps_within(grid, p, NAV_SNAP_FAR_CELLS);
}

function nav_snaps_within(grid, p, reach) {
	const cx = Math.round((p.x - grid.x0) / NAV_STEP);
	const cy = Math.round((p.y - grid.y0) / NAV_STEP);
	const near = [];
	for (let dy = -reach; dy <= reach; dy++) {
		for (let dx = -reach; dx <= reach; dx++) {
			const ix = cx + dx;
			const iy = cy + dy;
			if (!nav_free(grid, ix, iy)) continue;
			const i = iy * grid.w + ix;
			const q = nav_cell_point(grid, i);
			near.push({ i, q, cost: Math.hypot(q.x - p.x, q.y - p.y) });
		}
	}
	near.sort((a, b) => a.cost - b.cost);
	const out = [];
	for (const c of near) {
		if (!nav_can_walk(grid.map, p.x, p.y, c.q.x, c.q.y)) continue;
		out.push({ i: c.i, cost: c.cost });
		if (out.length >= NAV_SNAP_KEEP) break;
	}
	return out;
}

function nav_search_state(n) {
	if (!_nav_search || _nav_search.g.length < n) {
		_nav_search = {
			g: new Float64Array(n), came: new Int32Array(n), stamp: new Uint32Array(n), closed: new Uint32Array(n), gen: 0,
			heap_f: new Float64Array(1024), heap_i: new Int32Array(1024), size: 0,
		};
	}
	const s = _nav_search;
	s.gen++;
	if (s.gen === 0xffffffff) {
		s.stamp.fill(0);
		s.closed.fill(0);
		s.gen = 1;
	}
	s.size = 0;
	return s;
}

function nav_heap_push(s, f, i) {
	if (s.size === s.heap_f.length) {
		const hf = new Float64Array(s.size * 2);
		const hi = new Int32Array(s.size * 2);
		hf.set(s.heap_f);
		hi.set(s.heap_i);
		s.heap_f = hf;
		s.heap_i = hi;
	}
	const hf = s.heap_f;
	const hi = s.heap_i;
	let k = s.size++;
	while (k > 0) {
		const up = (k - 1) >> 1;
		if (hf[up] <= f) break;
		hf[k] = hf[up];
		hi[k] = hi[up];
		k = up;
	}
	hf[k] = f;
	hi[k] = i;
}

function nav_heap_pop(s) {
	const hf = s.heap_f;
	const hi = s.heap_i;
	const top = hi[0];
	s.heap_top_f = hf[0];
	const n = --s.size;
	const lf = hf[n];
	const li = hi[n];
	let k = 0;
	for (;;) {
		const l = 2 * k + 1;
		if (l >= n) break;
		const r = l + 1;
		const c = r < n && hf[r] < hf[l] ? r : l;
		if (hf[c] >= lf) break;
		hf[k] = hf[c];
		hi[k] = hi[c];
		k = c;
	}
	hf[k] = lf;
	hi[k] = li;
	return top;
}

function nav_grid_path(grid, from, to) {
	const goal_tail = new Map();
	for (const st of nav_snaps(grid, to)) goal_tail.set(st.i, st.cost);
	if (!goal_tail.size) return null;
	const starts = nav_snaps(grid, from);
	if (!starts.length) return null;

	const w = grid.w;
	const h = grid.h;
	const blocked = grid.blocked;
	const step = NAV_STEP;
	const diag = Math.SQRT2 * step;
	const bend = (Math.SQRT2 - 1) * step;
	const gx = (to.x - grid.x0) / step;
	const gy = (to.y - grid.y0) / step;
	const s = nav_search_state(w * h);
	const gen = s.gen;
	const g_of = s.g;
	const came = s.came;
	const stamp = s.stamp;
	const closed = s.closed;
	const guess = (ix, iy) => {
		const dx = ix > gx ? ix - gx : gx - ix;
		const dy = iy > gy ? iy - gy : gy - iy;
		return dx > dy ? dx * step + dy * bend : dy * step + dx * bend;
	};
	for (const st of starts) {
		if (stamp[st.i] === gen && g_of[st.i] <= st.cost) continue;
		stamp[st.i] = gen;
		g_of[st.i] = st.cost;
		came[st.i] = -1;
		nav_heap_push(s, st.cost + guess(st.i % w, (st.i / w) | 0), st.i);
	}

	let reached = -1;
	let reached_cost = Infinity;
	let expansions = 0;
	while (s.size) {
		const i = nav_heap_pop(s);
		if (s.heap_top_f >= reached_cost) break;
		if (closed[i] === gen) continue;
		closed[i] = gen;
		expansions++;
		const gi = g_of[i];
		const tail = goal_tail.get(i);
		if (tail !== undefined && gi + tail < reached_cost) {
			reached = i;
			reached_cost = gi + tail;
		}
		const ix = i % w;
		const iy = (i - ix) / w;
		const e = ix + 1 < w && !blocked[i + 1];
		const west = ix > 0 && !blocked[i - 1];
		const south = iy + 1 < h && !blocked[i + w];
		const north = iy > 0 && !blocked[i - w];
		for (let d = 0; d < 8; d++) {
			let ni;
			let cost;
			let nx = ix;
			let ny = iy;
			switch (d) {
				case 0: if (!e) continue; ni = i + 1; nx++; cost = step; break;
				case 1: if (!west) continue; ni = i - 1; nx--; cost = step; break;
				case 2: if (!south) continue; ni = i + w; ny++; cost = step; break;
				case 3: if (!north) continue; ni = i - w; ny--; cost = step; break;
				case 4: if (!e || !south || blocked[i + w + 1]) continue; ni = i + w + 1; nx++; ny++; cost = diag; break;
				case 5: if (!e || !north || blocked[i - w + 1]) continue; ni = i - w + 1; nx++; ny--; cost = diag; break;
				case 6: if (!west || !south || blocked[i + w - 1]) continue; ni = i + w - 1; nx--; ny++; cost = diag; break;
				default: if (!west || !north || blocked[i - w - 1]) continue; ni = i - w - 1; nx--; ny--; cost = diag; break;
			}
			const g = gi + cost;
			if (stamp[ni] === gen && g_of[ni] <= g) continue;
			stamp[ni] = gen;
			g_of[ni] = g;
			came[ni] = i;
			nav_heap_push(s, g + guess(nx, ny), ni);
		}
	}
	if (reached < 0) return null;

	const cells = [];
	for (let i = reached; i >= 0; i = came[i]) cells.push(nav_cell_point(grid, i));
	cells.reverse();
	return { cells, expansions };
}

function nav_corners(points) {
	const out = [points[0]];
	for (let i = 1; i < points.length - 1; i++) {
		const a = out[out.length - 1];
		const b = points[i];
		const c = points[i + 1];
		if ((b.x - a.x) * (c.y - b.y) !== (b.y - a.y) * (c.x - b.x)) out.push(b);
	}
	out.push(points[points.length - 1]);
	return out;
}

function nav_grid_sees(grid, a, b) {
	const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / NAV_LOS_SAMPLE);
	const w = grid.w;
	const blocked = grid.blocked;
	for (let k = 0; k <= n; k++) {
		const t = n ? k / n : 0;
		const fx = (a.x + (b.x - a.x) * t - grid.x0) / NAV_STEP;
		const fy = (a.y + (b.y - a.y) * t - grid.y0) / NAV_STEP;
		const ix = Math.floor(fx + NAV_ON_LINE);
		const iy = Math.floor(fy + NAV_ON_LINE);
		const ex = fx - ix > NAV_ON_LINE ? 1 : 0;
		const ey = fy - iy > NAV_ON_LINE ? 1 : 0;
		if (ix < 0 || iy < 0 || ix + ex >= w || iy + ey >= grid.h) return false;
		const i = iy * w + ix;
		if (blocked[i] || blocked[i + ex] || blocked[i + ey * w] || blocked[i + ey * w + ex]) return false;
	}
	return true;
}

function nav_smooth(grid, points) {
	const out = [points[0]];
	let i = 0;
	while (i < points.length - 1) {
		let j = i + 1;
		while (j + 1 < points.length && nav_grid_sees(grid, points[i], points[j + 1])) j++;
		out.push(points[j]);
		i = j;
	}
	return out;
}

function nav_length(points) {
	let length = 0;
	for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
	return length;
}

function nav_path(map, from, to) {
	if (nav_can_walk(map, from.x, from.y, to.x, to.y)) {
		const points = [{ x: from.x, y: from.y }, { x: to.x, y: to.y }];
		return { points, length: nav_length(points), expansions: 0 };
	}
	const grid = nav_grid(map);
	const found = nav_grid_path(grid, from, to);
	if (!found) return null;
	const cells = nav_smooth(grid, nav_corners(found.cells));
	const points = [{ x: from.x, y: from.y }].concat(cells, [{ x: to.x, y: to.y }]);
	return { points, length: nav_length(points), expansions: found.expansions };
}

function nav_next_point(map, from, to) {
	const path = nav_path(map, from, to);
	if (!path) return null;
	const points = path.points;
	if (points.length > 2 && Math.hypot(points[1].x - from.x, points[1].y - from.y) < 1) points.splice(1, 1);
	if (points.length === 2) return { point: points[1], length: path.length };
	const grid = nav_grid(map);
	const sees = nav_grid_sees(grid, from, from) ? p => nav_grid_sees(grid, from, p) : p => nav_can_walk(map, from.x, from.y, p.x, p.y);
	for (let k = points.length - 1; k > 1; k--) {
		if (sees(points[k])) return { point: points[k], length: path.length };
	}
	return { point: points[1], length: path.length };
}

// --------------------------------------------------------------------------------------------------------------------------------- //
// WORLD ROUTES — the fastest way between two places on any maps: walks between doors, the transporter, and the town teleport
// --------------------------------------------------------------------------------------------------------------------------------- //

const ROUTE_DOOR_SECONDS = 1;
const ROUTE_TOWN_MIN_GAIN_MS = 3000;
const ROUTE_SKIP_DOOR_TAGS = ["complicated", "key", "protected"];
const ROUTE_DOOR_REACH = 80;
const ROUTE_TRANSPORTER_REACH = 120;
const ROUTE_REACH_SAMPLE = 4;

let _route_stands = {};

function nav_reachable(grid, from) {
	const seen = new Uint8Array(grid.w * grid.h);
	const queue = [];
	for (const st of nav_snaps(grid, from)) {
		seen[st.i] = 1;
		queue.push(st.i);
	}
	for (let h = 0; h < queue.length; h++) {
		const i = queue[h];
		const ix = i % grid.w;
		const iy = (i / grid.w) | 0;
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				if (!dx && !dy) continue;
				if (!nav_free(grid, ix + dx, iy + dy)) continue;
				if (dx && dy && (!nav_free(grid, ix + dx, iy) || !nav_free(grid, ix, iy + dy))) continue;
				const j = (iy + dy) * grid.w + ix + dx;
				if (seen[j]) continue;
				seen[j] = 1;
				queue.push(j);
			}
		}
	}
	return seen;
}

function nav_stand(map, at) {
	const key = `${map}|${Math.round(at.x)},${Math.round(at.y)}`;
	if (_route_stands[key] !== undefined) return _route_stands[key];
	const grid = nav_grid(map);
	const spawn = G.maps[map].spawns[0];
	const seen = nav_reachable(grid, { x: spawn[0], y: spawn[1] });
	let best = null;
	let best_d = ROUTE_TRANSPORTER_REACH;
	for (let i = 0; i < seen.length; i++) {
		if (!seen[i]) continue;
		const q = nav_cell_point(grid, i);
		const d = Math.hypot(q.x - at.x, q.y - at.y);
		if (d < best_d) {
			best_d = d;
			best = { map, x: q.x, y: q.y };
		}
	}
	_route_stands[key] = best;
	return best;
}

function npc_stand(map, id) {
	const npc = (G.maps[map].npcs || []).find(n => n.id === id && n.position);
	if (!npc) return null;
	const at = { x: npc.position[0], y: npc.position[1] };
	const stand = nav_stand(map, at);
	return stand && { map, x: stand.x, y: stand.y, npc: at };
}

function nav_destination(map, at) {
	if (nav_snaps(nav_grid(map), at).length) return { map, x: at.x, y: at.y };
	return nav_stand(map, at) || { map, x: at.x, y: at.y };
}

function transporter_stand(map) {
	return npc_stand(map, "transporter");
}

function door_in_reach(map, door, x, y) {
	const spawn = G.maps[map].spawns[door[6]];
	return Math.hypot(spawn[0] - x, spawn[1] - y) < ROUTE_DOOR_REACH;
}

function transporter_in_reach(map, x, y) {
	const stand = transporter_stand(map);
	return !!stand && Math.hypot(stand.npc.x - x, stand.npc.y - y) < ROUTE_TRANSPORTER_REACH;
}

function cut_at_reach(points, centre, reach) {
	for (let k = 1; k < points.length; k++) {
		const a = points[k - 1];
		const b = points[k];
		const len = Math.hypot(b.x - a.x, b.y - a.y);
		const n = Math.max(1, Math.ceil(len / ROUTE_REACH_SAMPLE));
		for (let j = 0; j <= n; j++) {
			const x = a.x + (b.x - a.x) * j / n;
			const y = a.y + (b.y - a.y) * j / n;
			if (Math.hypot(x - centre.x, y - centre.y) < reach) return points.slice(0, k).concat([{ x: Math.round(x), y: Math.round(y) }]);
		}
	}
	return points;
}

let _route_lengths = {};

function route_map_usable(map) {
	const def = G.maps[map];
	return !!def && !def.ignore && !def.irregular && !!G.geometry[map];
}

function route_walk_length(map, a, b, cached) {
	const key = cached ? `${map}|${a.x},${a.y}|${b.x},${b.y}` : null;
	if (key && _route_lengths[key] !== undefined) return _route_lengths[key];
	const path = nav_path(map, a, b);
	const length = path ? path.length : Infinity;
	if (key) _route_lengths[key] = length;
	return length;
}

function route_exits(map, target_map, town) {
	const def = G.maps[map];
	const out = [];
	for (const door of def.doors || []) {
		if (door.slice(7).some(tag => ROUTE_SKIP_DOOR_TAGS.includes(tag))) continue;
		if (door[4] === "bank" && target_map !== "bank" && !def.mount) continue;
		if (!route_map_usable(door[4])) continue;
		const at = def.spawns[door[6]];
		const land = G.maps[door[4]].spawns[door[5] || 0];
		out.push({ kind: "door", at: { x: at[0], y: at[1] }, centre: { x: at[0], y: at[1] }, reach: ROUTE_DOOR_REACH, to: door[4], s: door[5] || 0, land: { x: land[0], y: land[1] }, seconds: ROUTE_DOOR_SECONDS });
	}
	const stand = transporter_stand(map);
	if (stand) {
		for (const place in G.npcs.transporter.places) {
			if (place === map || !route_map_usable(place)) continue;
			const s = G.npcs.transporter.places[place];
			const land = G.maps[place].spawns[s];
			out.push({ kind: "transport", at: { x: stand.x, y: stand.y }, centre: stand.npc, reach: ROUTE_TRANSPORTER_REACH, to: place, s, land: { x: land[0], y: land[1] }, seconds: ROUTE_DOOR_SECONDS });
		}
	}
	if (town && !def.instance) {
		const spawn = def.spawns[0];
		out.push({ kind: "town", at: null, to: map, s: 0, land: { x: spawn[0], y: spawn[1] }, seconds: town });
	}
	return out;
}

function nav_route(from, to, opts = {}) {
	if (!route_map_usable(from.map) || !route_map_usable(to.map)) return null;
	const speed = opts.speed || character.speed || 50;
	const town = opts.town ? (G.conditions.town.duration + min_ping() + ROUTE_TOWN_MIN_GAIN_MS) / 1000 : 0;
	const best = new Map();
	const open = [];
	const push = (node) => {
		const key = `${node.final ? "end" : node.map}:${Math.round(node.x)},${Math.round(node.y)}`;
		if (best.has(key) && best.get(key).seconds <= node.seconds) return;
		best.set(key, node);
		open.push(node);
	};
	push({ map: from.map, x: from.x, y: from.y, seconds: 0, prev: null, legs: [], start: true });
	let done = null;
	while (open.length) {
		let k = 0;
		for (let i = 1; i < open.length; i++) if (open[i].seconds < open[k].seconds) k = i;
		const node = open[k];
		open.splice(k, 1);
		if (done && node.seconds >= done.seconds) break;
		if (node.final) {
			done = node;
			break;
		}
		const here = { x: node.x, y: node.y };
		if (node.map === to.map) {
			const length = route_walk_length(node.map, here, to, false);
			if (length < Infinity) {
				push({ map: to.map, x: to.x, y: to.y, seconds: node.seconds + length / speed, prev: node, legs: [{ type: "walk", map: to.map, x: to.x, y: to.y }], final: true });
			}
		}
		for (const exit of route_exits(node.map, to.map, town)) {
			let walk = 0;
			const legs = [];
			if (exit.at) {
				walk = route_walk_length(node.map, here, exit.at, !node.start);
				if (walk === Infinity) continue;
				legs.push({ type: "walk", map: node.map, x: exit.at.x, y: exit.at.y, exit: exit.kind, centre: exit.centre, reach: exit.reach });
			}
			legs.push({ type: exit.kind, map: node.map, to: exit.to, s: exit.s, at: exit.at, land: exit.land });
			push({ map: exit.to, x: exit.land.x, y: exit.land.y, seconds: node.seconds + walk / speed + exit.seconds, prev: node, legs });
		}
	}
	if (!done) return null;
	const legs = [];
	for (let n = done; n; n = n.prev) legs.unshift(...n.legs);
	return { legs, seconds: done.seconds };
}

function nav_world_plot(to, town) {
	const from = { map: character.map, x: character.real_x, y: character.real_y };
	const route = nav_route(from, to, { town });
	if (!route) return null;
	const plot = [];
	let at = { x: from.x, y: from.y };
	for (const leg of route.legs) {
		if (leg.type === "walk") {
			const path = nav_path(leg.map, at, leg);
			if (!path) return null;
			const points = leg.centre ? cut_at_reach(path.points, leg.centre, leg.reach) : path.points;
			let last = at;
			for (const p of points.slice(1)) {
				if (Math.hypot(p.x - last.x, p.y - last.y) < 1) continue;
				plot.push({ map: leg.map, x: p.x, y: p.y });
				last = p;
			}
			at = { x: leg.x, y: leg.y };
			continue;
		}
		plot.push(leg.type === "town" ? { town: true, map: leg.map } : { transport: true, map: leg.to, s: leg.s });
		at = leg.land;
	}
	return plot;
}
