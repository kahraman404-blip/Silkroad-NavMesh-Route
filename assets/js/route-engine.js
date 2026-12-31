/* Silkroad NavMesh route engine
 * Reads NavMesh Retici v2 output: Index.json + Regions/<region>.json
 * Coordinates follow xSROMap's internal Silkroad coordinate convention.
 */
(function (global) {
    "use strict";

    class MinHeap {
        constructor() { this.items = []; }
        push(item) {
            const a = this.items; a.push(item);
            let i = a.length - 1;
            while (i > 0) {
                const p = (i - 1) >> 1;
                if (a[p].cost <= item.cost) break;
                a[i] = a[p]; i = p;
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
                    let c = i * 2 + 1;
                    if (c >= a.length) break;
                    if (c + 1 < a.length && a[c + 1].cost < a[c].cost) c++;
                    if (a[c].cost >= last.cost) break;
                    a[i] = a[c]; i = c;
                }
                a[i] = last;
            }
            return root;
        }
        get size() { return this.items.length; }
    }

    const pointKey = p => String(p.Region) + ":" + String(p.id);
    const distance = (a, b) => {
        const dx = a.X - b.X, dy = a.Y - b.Y, dz = (a.Height || 0) - (b.Height || 0);
        return Math.hypot(dx, dy, dz * 0.35);
    };

    class SilkroadNavMesh {
        constructor(baseUrl) {
            this.baseUrl = (baseUrl || "data/navmesh/").replace(/\/?$/, "/");
            this.nodes = new Map();
            this.adjacency = new Map();
            this.index = null;
            this.loaded = false;
            this.loading = null;
        }

        async load(onProgress) {
            if (this.loaded) return this;
            if (this.loading) return this.loading;
            this.loading = (async () => {
                const response = await fetch(this.baseUrl + "Index.json");
                if (!response.ok) throw new Error("Index.json yüklenemedi: HTTP " + response.status);
                this.index = await response.json();
                if (!this.index || !Array.isArray(this.index.Regions))
                    throw new Error("Index.json içinde Regions dizisi bulunamadı (NavMesh Retici v2 gerekli).");
                const regions = this.index.Regions;
                let completed = 0;
                const concurrency = 4;
                let cursor = 0;
                const workers = Array.from({ length: Math.min(concurrency, regions.length) }, async () => {
                    while (cursor < regions.length) {
                        const region = regions[cursor++];
                        const r = await fetch(this.baseUrl + "Regions/" + region + ".json");
                        if (!r.ok) throw new Error("Bölge dosyası yüklenemedi: Regions/" + region + ".json (HTTP " + r.status + ")");
                        const data = await r.json();
                        const nodes = data.Nodes || {};
                        for (const [id, raw] of Object.entries(nodes)) {
                            const node = { id, Region: Number(raw.Region ?? region), X: Number(raw.X), Y: Number(raw.Y), Height: Number(raw.Height || 0), Kind: raw.Kind || "terrain" };
                            this.nodes.set(id, node);
                            this.adjacency.set(id, []);
                        }
                        completed++;
                        if (onProgress) onProgress(completed, regions.length, region);
                    }
                });
                await Promise.all(workers);
                // A file may contain cross-region edges; load all edge lists after every node exists.
                cursor = 0;
                const edgeWorkers = Array.from({ length: Math.min(concurrency, regions.length) }, async () => {
                    while (cursor < regions.length) {
                        const region = regions[cursor++];
                        const r = await fetch(this.baseUrl + "Regions/" + region + ".json");
                        if (!r.ok) throw new Error("Bölge kenarları okunamadı: " + region);
                        const data = await r.json();
                        for (const edge of Object.values(data.Edges || {})) {
                            if (!this.nodes.has(edge.From) || !this.nodes.has(edge.To)) continue;
                            this.adjacency.get(edge.From).push({ to: edge.To, type: edge.Type || "walk", npc: edge.Npc || null, dest: edge.Dest ?? null });
                        }
                    }
                });
                await Promise.all(edgeWorkers);
                this.loaded = true;
                return this;
            })();
            try { return await this.loading; }
            catch (error) { this.loading = null; throw error; }
        }

        toWorldPoint(coord) {
            const region = Number(coord.region) & 0xFFFF;
            if (region > 32767) return { X: Number(coord.x) / 10, Y: Number(coord.y) / 10, Height: Number(coord.z || 0) / 10 };
            const sx = region & 255, sy = (region >> 8) & 255;
            return {
                X: (sx - 135) * 192 + Number(coord.x) / 10,
                Y: (sy - 92) * 192 + Number(coord.y) / 10,
                Height: Number(coord.z || 0) / 10
            };
        }

        nearestNode(coord) {
            const target = this.toWorldPoint(coord);
            let best = null, bestDistance = Infinity;
            // Prefer same map family; world and dungeon coordinates must not cross-match.
            const isDungeon = (Number(coord.region) & 0xFFFF) > 32767;
            for (const node of this.nodes.values()) {
                if ((node.Region > 32767) !== isDungeon) continue;
                const d = distance(target, node);
                if (d < bestDistance) { bestDistance = d; best = node; }
            }
            if (!best) throw new Error("Seçilen harita katmanında NavMesh düğümü yok.");
            return { node: best, distance: bestDistance };
        }

        toGameCoord(node) {
            const region = node.Region & 0xFFFF;
            if (region > 32767)
                return [node.X * 10, node.Y * 10, node.Height * 10, region];
            const sx = region & 255, sy = (region >> 8) & 255;
            return [
                (node.X - (sx - 135) * 192) * 10,
                (node.Y - (sy - 92) * 192) * 10,
                node.Height * 10,
                region
            ];
        }

        findPath(startCoord, endCoord, onProgress) {
            if (!this.loaded) throw new Error("Önce NavMesh verisini yükleyin.");
            const start = this.nearestNode(startCoord).node;
            const goal = this.nearestNode(endCoord).node;
            const heap = new MinHeap(), costs = new Map([[start.id, 0]]), previous = new Map();
            const visited = new Set();
            heap.push({ id: start.id, cost: 0 });
            let examined = 0;
            while (heap.size) {
                const current = heap.pop();
                if (visited.has(current.id)) continue;
                visited.add(current.id);
                if (current.id === goal.id) break;
                const currentNode = this.nodes.get(current.id);
                for (const edge of this.adjacency.get(current.id) || []) {
                    if (visited.has(edge.to)) continue;
                    const nextNode = this.nodes.get(edge.to);
                    // Teleports are represented explicitly and retained as route instructions.
                    const stepCost = edge.type === "teleport" ? 120 : Math.max(0.01, distance(currentNode, nextNode));
                    const candidate = costs.get(current.id) + stepCost;
                    if (candidate < (costs.get(edge.to) ?? Infinity)) {
                        costs.set(edge.to, candidate);
                        previous.set(edge.to, { from: current.id, edge });
                        heap.push({ id: edge.to, cost: candidate });
                    }
                }
                if (++examined % 100000 === 0 && onProgress) onProgress(examined);
            }
            if (!visited.has(goal.id)) throw new Error("Başlangıç ve hedef arasında NavMesh bağlantısı bulunamadı.");
            const path = [];
            let cursor = goal.id;
            while (cursor !== start.id) {
                const step = previous.get(cursor);
                if (!step) throw new Error("Rota geri izlenemedi.");
                path.push({ node: this.nodes.get(cursor), edge: step.edge });
                cursor = step.from;
            }
            path.push({ node: start, edge: null });
            path.reverse();
            return {
                start: this.toGameCoord(start),
                end: this.toGameCoord(goal),
                points: path.map(item => ({ coord: this.toGameCoord(item.node), kind: item.node.Kind, edge: item.edge })),
                cost: costs.get(goal.id),
                examined
            };
        }
    }

    global.SilkroadNavMesh = SilkroadNavMesh;
})(window);
