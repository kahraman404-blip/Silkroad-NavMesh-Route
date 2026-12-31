/* Region-aware Silkroad NavMesh graph reader and Dijkstra route search. */
(function (global) {
    "use strict";

    class MinHeap {
        constructor() { this.items = []; }
        push(item) {
            const a = this.items;
            a.push(item);
            let i = a.length - 1;
            while (i > 0) {
                const p = (i - 1) >> 1;
                if (a[p].cost <= item.cost) break;
                a[i] = a[p];
                i = p;
            }
            a[i] = item;
        }
        pop() {
            const a = this.items;
            if (!a.length) return null;
            const root = a[0], last = a.pop();
            if (a.length) {
                let i = 0;
                while (true) {
                    let child = i * 2 + 1;
                    if (child >= a.length) break;
                    if (child + 1 < a.length && a[child + 1].cost < a[child].cost) child++;
                    if (a[child].cost >= last.cost) break;
                    a[i] = a[child];
                    i = child;
                }
                a[i] = last;
            }
            return root;
        }
        get size() { return this.items.length; }
    }

    const distance = (a, b) => Math.hypot(
        a.X - b.X,
        a.Y - b.Y,
        (a.Height - b.Height) * 0.35
    );

    class SilkroadNavMesh {
        constructor() {
            this.nodes = new Map();
            this.edges = new Map();
            this.loaded = false;
            this.index = null;
            this.stats = { nodes: 0, edges: 0, regions: 0 };
        }

        async loadFiles(fileList, progress) {
            const files = Array.from(fileList || []);
            const indexFile = files.find(f => f.name.toLowerCase() === "index.json");
            if (!indexFile) throw new Error("Seçilen klasörde Index.json bulunamadı.");

            const index = JSON.parse(await indexFile.text());
            if (!Array.isArray(index.Regions))
                throw new Error("Index.json Regions listesi içermiyor; NavMesh Retici v2 çıktısı gerekli.");

            const byName = new Map(files.map(f => [f.name.toLowerCase(), f]));
            const edgeGroups = [];
            this.nodes.clear();
            this.edges.clear();

            for (let i = 0; i < index.Regions.length; i++) {
                const region = Number(index.Regions[i]);
                const file = byName.get(region + ".json");
                if (!file) throw new Error("Regions klasöründe " + region + ".json bulunamadı.");

                const data = JSON.parse(await file.text());
                for (const [id, n] of Object.entries(data.Nodes || {})) {
                    const node = {
                        id,
                        Region: Number(n.Region ?? region),
                        X: Number(n.X),
                        Y: Number(n.Y),
                        Height: Number(n.Height || 0),
                        Kind: n.Kind || "terrain",
                        Shape: n.Shape || "point",
                        Vertices: Array.isArray(n.Vertices) ? n.Vertices : []
                    };
                    if (!Number.isFinite(node.X) || !Number.isFinite(node.Y) ||
                        !Number.isFinite(node.Height)) continue;
                    this.nodes.set(id, node);
                    this.edges.set(id, []);
                }
                edgeGroups.push(data.Edges || {});
                if (progress) progress(i + 1, index.Regions.length, region);
            }

            let edgeCount = 0;
            for (const group of edgeGroups) {
                for (const e of Object.values(group)) {
                    if (!e || !this.nodes.has(e.From) || !this.nodes.has(e.To)) continue;
                    const type = String(e.Type || "walk").toLowerCase();
                    if (type !== "walk" && type !== "teleport") continue;
                    this.edges.get(e.From).push({
                        to: e.To,
                        type,
                        npc: e.Npc || null,
                        dest: e.Dest ?? null,
                        line: Array.isArray(e.Line) ? e.Line : []
                    });
                    edgeCount++;
                }
            }

            if (!this.nodes.size) throw new Error("Bölge JSON dosyalarında geçerli Nodes bulunamadı.");
            this.index = index;
            this.loaded = true;
            this.stats = { nodes: this.nodes.size, edges: edgeCount, regions: index.Regions.length };
            return this.stats;
        }

        world(coord) {
            const region = Number(coord.region) & 65535;
            const x = Number(coord.x) / 10;
            const y = Number(coord.y) / 10;
            if (region > 32767) return { X: x, Y: y, Height: Number(coord.z || 0) / 10 };

            const sx = region & 255;
            const sy = (region >> 8) & 255;
            return {
                X: (sx - 135) * 192 + x,
                Y: (sy - 92) * 192 + y,
                Height: Number(coord.z || 0) / 10
            };
        }

        nearest(coord) {
            const target = this.world(coord);
            const region = Number(coord.region) & 65535;
            const isDungeon = region > 32767;
            let candidateRegions = null;

            if (isDungeon) {
                candidateRegions = new Set([region]);
            } else {
                candidateRegions = new Set();
                const sx = region & 255;
                const sy = (region >> 8) & 255;
                for (let dz = -1; dz <= 1; dz++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const x = sx + dx, y = sy + dz;
                        if (x >= 0 && x <= 255 && y >= 0 && y <= 127)
                            candidateRegions.add((y << 8) | x);
                    }
                }
            }

            let best = null, bestDistance = Infinity;
            for (const node of this.nodes.values()) {
                if (!candidateRegions.has(node.Region)) continue;
                if ((node.Region > 32767) !== isDungeon) continue;
                const d = distance(target, node);
                if (d < bestDistance) {
                    bestDistance = d;
                    best = node;
                }
            }

            if (!best || bestDistance > 30) {
                const message = isDungeon
                    ? "Dungeon bölgesinde seçilen noktanın 30 birim yakınında yürünebilir hücre yok."
                    : "Seçilen noktanın 30 birim yakınında yürünebilir NavMesh hücresi yok. Noktayı yolun/yürünebilir alanın üzerine seç.";
                throw new Error(message + (best ? " En yakın hücre uzaklığı: " + bestDistance.toFixed(1) : ""));
            }
            return best;
        }

        game(node) {
            const region = node.Region & 65535;
            if (region > 32767)
                return [node.X * 10, node.Y * 10, node.Height * 10, region];

            const sx = region & 255;
            const sy = (region >> 8) & 255;
            return [
                (node.X - (sx - 135) * 192) * 10,
                (node.Y - (sy - 92) * 192) * 10,
                node.Height * 10,
                region
            ];
        }

        gamePoint(point, region, height) {
            const rid = Number(region) & 65535;
            if (rid > 32767)
                return [point.X * 10, point.Y * 10, Number(height || 0) * 10, rid];

            const sx = rid & 255;
            const sy = (rid >> 8) & 255;
            return [
                (point.X - (sx - 135) * 192) * 10,
                (point.Y - (sy - 92) * 192) * 10,
                Number(height || 0) * 10,
                rid
            ];
        }

        sharedPortal(from, to) {
            const a = from.Vertices || [];
            const b = to.Vertices || [];
            const shared = [];

            for (const p of a) {
                for (const q of b) {
                    if (Math.hypot(Number(p.X) - Number(q.X), Number(p.Y) - Number(q.Y)) <= 0.1) {
                        if (!shared.some(v => Math.hypot(v.X - Number(p.X), v.Y - Number(p.Y)) <= 0.1))
                            shared.push({ X: Number(p.X), Y: Number(p.Y) });
                        break;
                    }
                }
            }

            if (shared.length >= 2) {
                return {
                    X: (shared[0].X + shared[1].X) / 2,
                    Y: (shared[0].Y + shared[1].Y) / 2
                };
            }

            // Some legacy object links do not carry Line. Use the closest polygon
            // vertices rather than routing through either cell centre.
            let best = null, bestDistance = Infinity;
            for (const p of a) {
                for (const q of b) {
                    const d = Math.hypot(Number(p.X) - Number(q.X), Number(p.Y) - Number(q.Y));
                    if (d < bestDistance) {
                        bestDistance = d;
                        best = {
                            X: (Number(p.X) + Number(q.X)) / 2,
                            Y: (Number(p.Y) + Number(q.Y)) / 2
                        };
                    }
                }
            }
            return best;
        }

        findPath(startCoord, endCoord, progress) {
            if (!this.loaded) throw new Error("Önce NavMesh klasörünü yükleyin.");

            const start = this.nearest(startCoord);
            const goal = this.nearest(endCoord);
            const startWorld = this.world(startCoord);
            const endWorld = this.world(endCoord);

            if (start.id === goal.id) {
                return {
                    points: [
                        { coord: this.gamePoint(startWorld, start.Region, startWorld.Height), edge: null, kind: start.Kind },
                        { coord: this.gamePoint(endWorld, goal.Region, endWorld.Height), edge: null, kind: goal.Kind }
                    ],
                    examined: 0,
                    cost: distance(startWorld, endWorld),
                    startNode: start.id,
                    goalNode: goal.id,
                    snapStart: distance(startWorld, start),
                    snapEnd: distance(endWorld, goal)
                };
            }

            // Search states represent directed cell transitions, not cell centres.
            // This lets the cost measure the actual sequence of portal crossings.
            const queue = new MinHeap();
            const costs = new Map();
            const states = new Map();
            let examined = 0;
            const settled = new Set();
            let bestGoalState = null;
            let bestGoalCost = Infinity;

            const getPortal = (from, to, edge) => {
                if (edge.type === "teleport") return null;
                if (Array.isArray(edge.line) && edge.line.length >= 2) {
                    const p0 = edge.line[0], p1 = edge.line[1];
                    return {
                        X: (Number(p0.X) + Number(p1.X)) / 2,
                        Y: (Number(p0.Y) + Number(p1.Y)) / 2,
                        Height: (from.Height + to.Height) / 2
                    };
                }
                const shared = this.sharedPortal(from, to);
                if (shared)
                    shared.Height = (from.Height + to.Height) / 2;
                return shared;
            };

            const addState = (from, to, edge, previousState, cost) => {
                const id = from.id + "__" + to.id + "__" + edge.type;
                if (settled.has(id) || cost >= (costs.get(id) ?? Infinity))
                    return;
                const portal = getPortal(from, to, edge);
                states.set(id, { id, from: from.id, to: to.id, edge, previousState, portal });
                costs.set(id, cost);
                queue.push({ id, cost });
            };

            for (const edge of this.edges.get(start.id) || []) {
                const to = this.nodes.get(edge.to);
                if (!to) continue;
                const portal = getPortal(start, to, edge);
                const initialCost = edge.type === "teleport"
                    ? 120
                    : distance(startWorld, portal || to);
                addState(start, to, edge, null, initialCost);
            }

            while (queue.size) {
                const current = queue.pop();
                if (current.cost !== costs.get(current.id) || settled.has(current.id)) continue;
                if (current.cost >= bestGoalCost) continue;
                settled.add(current.id);

                const state = states.get(current.id);
                const fromNode = this.nodes.get(state.from);
                const toNode = this.nodes.get(state.to);
                if (!fromNode || !toNode) continue;

                if (state.to === goal.id) {
                    const tailCost = state.edge.type === "teleport"
                        ? distance(toNode, endWorld)
                        : distance(state.portal || toNode, endWorld);
                    const total = current.cost + tailCost;
                    if (total < bestGoalCost) {
                        bestGoalCost = total;
                        bestGoalState = state.id;
                    }
                    continue;
                }

                for (const edge of this.edges.get(state.to) || []) {
                    const nextNode = this.nodes.get(edge.to);
                    if (!nextNode) continue;
                    const nextPortal = getPortal(toNode, nextNode, edge);
                    const stepCost = edge.type === "teleport"
                        ? 120
                        : state.edge.type === "teleport"
                            ? distance(toNode, nextPortal || nextNode)
                            : distance(state.portal || toNode, nextPortal || nextNode);
                    addState(toNode, nextNode, edge, state.id, current.cost + stepCost);
                }

                if (++examined % 100000 === 0 && progress) progress(examined);
            }

            if (bestGoalState === null)
                throw new Error("Başlangıç ve hedef arasında geçerli yürüyüş/teleport bağlantısı bulunamadı.");

            const pathStates = [];
            let stateId = bestGoalState;
            while (stateId !== null) {
                const state = states.get(stateId);
                pathStates.push(state);
                stateId = state.previousState;
            }
            pathStates.reverse();

            const path = [{ node: start, edge: null }];
            for (const state of pathStates)
                path.push({ node: this.nodes.get(state.to), edge: state.edge, portal: state.portal });

            const startWorld = this.world(startCoord);
            const endWorld = this.world(endCoord);
            const points = [{
                coord: this.gamePoint(startWorld, start.Region, startWorld.Height),
                edge: null,
                kind: start.Kind
            }];

            for (let i = 1; i < path.length; i++) {
                const from = path[i - 1].node;
                const item = path[i];
                const edge = item.edge;

                if (edge && edge.type === "teleport") {
                    points.push({
                        coord: this.game(item.node),
                        edge,
                        kind: item.node.Kind
                    });
                    continue;
                }

                let portal = null;
                if (edge && Array.isArray(edge.line) && edge.line.length >= 2) {
                    const p0 = edge.line[0], p1 = edge.line[1];
                    portal = {
                        X: (Number(p0.X) + Number(p1.X)) / 2,
                        Y: (Number(p0.Y) + Number(p1.Y)) / 2
                    };
                }
                if (!portal)
                    portal = this.sharedPortal(from, item.node);

                // Portal points replace cell-centre waypoints. The closest shared
                // boundary is used for object links whose exporter has no Line.
                if (portal) {
                    points.push({
                        coord: this.gamePoint(portal, item.node.Region, (from.Height + item.node.Height) / 2),
                        edge,
                        kind: item.node.Kind
                    });
                }
            }

            points.push({
                coord: this.gamePoint(endWorld, goal.Region, endWorld.Height),
                edge: path.length > 1 ? path[path.length - 1].edge : null,
                kind: goal.Kind
            });

            return {
                points,
                examined,
                cost: bestGoalCost,
                startNode: start.id,
                goalNode: goal.id,
                snapStart: distance(startWorld, start),
                snapEnd: distance(endWorld, goal)
            };
        }
    }

    global.SilkroadNavMesh = SilkroadNavMesh;
})(window);
