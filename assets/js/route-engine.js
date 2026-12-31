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
                        Vertices: Array.isArray(n.Vertices) ? n.Vertices : [],
                        Blockers: Array.isArray(n.Blockers) ? n.Blockers : []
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

        closestPointOnNode(target, node) {
            const vertices = (node.Vertices || []).map(p => ({ X: Number(p.X), Y: Number(p.Y) }));
            if (vertices.length < 3)
                return { X: node.X, Y: node.Y, Height: node.Height };

            let inside = false;
            for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
                const a = vertices[i], b = vertices[j];
                if ((a.Y > target.Y) !== (b.Y > target.Y) &&
                    target.X < (b.X - a.X) * (target.Y - a.Y) / (b.Y - a.Y) + a.X)
                    inside = !inside;
            }
            if (inside)
                return { X: target.X, Y: target.Y, Height: node.Height };

            let best = null, bestDistance = Infinity;
            for (let i = 0; i < vertices.length; i++) {
                const a = vertices[i], b = vertices[(i + 1) % vertices.length];
                const dx = b.X - a.X, dy = b.Y - a.Y;
                const lengthSquared = dx * dx + dy * dy;
                const t = lengthSquared > 0
                    ? Math.max(0, Math.min(1, ((target.X - a.X) * dx + (target.Y - a.Y) * dy) / lengthSquared))
                    : 0;
                const point = { X: a.X + t * dx, Y: a.Y + t * dy, Height: node.Height };
                const d = Math.hypot(target.X - point.X, target.Y - point.Y);
                if (d < bestDistance) {
                    bestDistance = d;
                    best = point;
                }
            }
            return best;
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
                const snapPoint = this.closestPointOnNode(target, node);
                const d = distance(target, { ...snapPoint, Height: node.Height });
                if (d < bestDistance) {
                    bestDistance = d;
                    best = { ...node, _snapPoint: snapPoint };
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

        funnelPortals(portals) {
            const area = (a, b, c) =>
                (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
            const same = (a, b) =>
                Math.hypot(a.X - b.X, a.Y - b.Y) < 0.0001;

            if (portals.length <= 2)
                return portals.map((p, i) => ({ point: p.left, index: i }));

            let apex = portals[0].left;
            let left = portals[1].left;
            let right = portals[1].right;
            let apexIndex = 0, leftIndex = 1, rightIndex = 1;
            const result = [{ point: apex, index: 0 }];

            for (let i = 2; i < portals.length; i++) {
                const nextLeft = portals[i].left;
                const nextRight = portals[i].right;

                if (area(apex, right, nextRight) <= 0) {
                    if (same(apex, right) || area(apex, left, nextRight) > 0) {
                        right = nextRight;
                        rightIndex = i;
                    } else {
                        result.push({ point: left, index: leftIndex });
                        apex = left;
                        apexIndex = leftIndex;
                        left = apex;
                        right = apex;
                        leftIndex = apexIndex;
                        rightIndex = apexIndex;
                        i = apexIndex;
                        continue;
                    }
                }

                if (area(apex, left, nextLeft) >= 0) {
                    if (same(apex, left) || area(apex, right, nextLeft) < 0) {
                        left = nextLeft;
                        leftIndex = i;
                    } else {
                        result.push({ point: right, index: rightIndex });
                        apex = right;
                        apexIndex = rightIndex;
                        left = apex;
                        right = apex;
                        leftIndex = apexIndex;
                        rightIndex = apexIndex;
                        i = apexIndex;
                    }
                }
            }

            const end = portals[portals.length - 1].left;
            if (!same(result[result.length - 1].point, end))
                result.push({ point: end, index: portals.length - 1 });
            return result;
        }

        // Route around obstacle segments inside the traversed terrain cells.
        // WalkablePoint (when present) identifies the safe side of a blocker.
        routeAroundBlockers(points, nodes) {
            const result = points.map(p => ({ ...p, coord: p.coord.slice() }));
            const blockers = [];
            for (const node of nodes) {
                for (const b of node.Blockers || []) {
                    if (!b || !b.Start || !b.End) continue;
                    blockers.push({ node, a: { X: Number(b.Start.X), Y: Number(b.Start.Y) },
                        b: { X: Number(b.End.X), Y: Number(b.End.Y) },
                        walk: b.WalkablePoint ? { X: Number(b.WalkablePoint.X), Y: Number(b.WalkablePoint.Y) } : null });
                }
            }
            const cross = (a,b,c,d) => {
                const orient=(p,q,r)=>(q.X-p.X)*(r.Y-p.Y)-(q.Y-p.Y)*(r.X-p.X);
                const x1=orient(a,b,c),x2=orient(a,b,d),x3=orient(c,d,a),x4=orient(c,d,b);
                return x1*x2 < -1e-8 && x3*x4 < -1e-8;
            };
            const inside = (p, poly) => {
                let hit=false;
                for(let i=0,j=poly.length-1;i<poly.length;j=i++){
                    const a=poly[i],b=poly[j];
                    if(((a.Y>p.Y)!==(b.Y>p.Y)) &&
                       p.X < (b.X-a.X)*(p.Y-a.Y)/(b.Y-a.Y)+a.X) hit=!hit;
                }
                return hit;
            };
            const toWorld = (coord) => {
                const rid=Number(coord[3])&65535;
                if(rid>32767) return {X:coord[0]/10,Y:coord[1]/10};
                return {X:(coord[0]/10)+((rid&255)-135)*192,
                    Y:(coord[1]/10)+(((rid>>8)&255)-92)*192};
            };
            const toGame = (p, template) => {
                const rid=Number(template[3])&65535;
                if(rid>32767) return [p.X*10,p.Y*10,template[2],rid];
                return [(p.X-((rid&255)-135)*192)*10,
                    (p.Y-(((rid>>8)&255)-92)*192)*10,template[2],rid];
            };
            const clearance=1.25;
            for(let i=0;i<result.length-1;i++){
                const p0=result[i],p1=result[i+1];
                if(!p0.coord||!p1.coord||p0.coord[3]!==p1.coord[3]) continue;
                let a=toWorld(p0.coord), b=toWorld(p1.coord);
                for(const item of blockers){
                    if(item.node.Region!==p0.coord[3] || !cross(a,b,item.a,item.b)) continue;
                    const dx=item.b.X-item.a.X,dy=item.b.Y-item.a.Y,len=Math.hypot(dx,dy);
                    if(len<0.001) continue;
                    let nx=-dy/len,ny=dx/len;
                    const mid={X:(item.a.X+item.b.X)/2,Y:(item.a.Y+item.b.Y)/2};
                    let safe=item.walk;
                    if(!safe && item.node.Vertices && item.node.Vertices.length>=3){
                        safe={X:item.node.Vertices.reduce((v,p)=>v+Number(p.X),0)/item.node.Vertices.length,
                              Y:item.node.Vertices.reduce((v,p)=>v+Number(p.Y),0)/item.node.Vertices.length};
                    }
                    if(safe && (safe.X-mid.X)*nx+(safe.Y-mid.Y)*ny<0){nx=-nx;ny=-ny;}
                    const candidates=[];
                    for(const end of [item.a,item.b]){
                        for(const sign of [-1,1]){
                            const q={X:end.X+dx/len*clearance*sign+nx*clearance,
                                     Y:end.Y+dy/len*clearance*sign+ny*clearance};
                            const poly=(item.node.Vertices||[]).map(v=>({X:Number(v.X),Y:Number(v.Y)}));
                            if(poly.length>=3 && !inside(q,poly)) continue;
                            if(cross(a,q,item.a,item.b)||cross(q,b,item.a,item.b)) continue;
                            candidates.push({q,cost:Math.hypot(a.X-q.X,a.Y-q.Y)+Math.hypot(q.X-b.X,q.Y-b.Y)});
                        }
                    }
                    if(!candidates.length) continue;
                    candidates.sort((x,y)=>x.cost-y.cost);
                    const q=candidates[0].q;
                    result.splice(i+1,0,{coord:toGame(q,p0.coord),edge:null,kind:p0.kind});
                    a=q;
                    i++;
                    break;
                }
            }
            return result;
        }

        findPath(startCoord, endCoord, progress) {
            if (!this.loaded) throw new Error("Önce NavMesh klasörünü yükleyin.");

            const start = this.nearest(startCoord);
            const goal = this.nearest(endCoord);
            const selectedStart = this.world(startCoord);
            const selectedEnd = this.world(endCoord);
            const startWorld = { ...start._snapPoint, Height: start.Height };
            const endWorld = { ...goal._snapPoint, Height: goal.Height };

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
                    snapStart: distance(selectedStart, startWorld),
                    snapEnd: distance(selectedEnd, endWorld)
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
                    const a = { X: Number(p0.X), Y: Number(p0.Y) };
                    const b = { X: Number(p1.X), Y: Number(p1.Y) };
                    const dx = to.X - from.X, dy = to.Y - from.Y;
                    const mx = (a.X + b.X) / 2, my = (a.Y + b.Y) / 2;
                    const sideA = dx * (a.Y - my) - dy * (a.X - mx);
                    const left = sideA >= 0 ? a : b;
                    const right = sideA >= 0 ? b : a;
                    return {
                        left, right,
                        X: mx, Y: my,
                        Height: (from.Height + to.Height) / 2
                    };
                }
                const shared = this.sharedPortal(from, to);
                if (shared) {
                    shared.Height = (from.Height + to.Height) / 2;
                    const a = (from.Vertices || []).filter(p =>
                        (to.Vertices || []).some(q =>
                            Math.hypot(Number(p.X) - Number(q.X), Number(p.Y) - Number(q.Y)) <= 0.1));
                    if (a.length >= 2) {
                        const p0 = { X: Number(a[0].X), Y: Number(a[0].Y) };
                        const p1 = { X: Number(a[1].X), Y: Number(a[1].Y) };
                        const dx = to.X - from.X, dy = to.Y - from.Y;
                        const side = dx * (p0.Y - shared.Y) - dy * (p0.X - shared.X);
                        shared.left = side >= 0 ? p0 : p1;
                        shared.right = side >= 0 ? p1 : p0;
                    } else {
                        shared.left = shared;
                        shared.right = shared;
                    }
                }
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

            const points = [{
                coord: this.gamePoint(startWorld, start.Region, startWorld.Height),
                edge: null,
                kind: start.Kind
            }];

            const appendWalkSegment = (segment, segmentStart, segmentEnd, endRegion, endHeight) => {
                if (!segment.length) {
                    points.push({
                        coord: this.gamePoint(segmentEnd, endRegion, endHeight),
                        edge: null,
                        kind: goal.Kind
                    });
                    return;
                }

                const portals = [{
                    left: segmentStart,
                    right: segmentStart,
                    region: segment[0].from.Region,
                    height: segmentStart.Height || 0,
                    edge: null,
                    kind: segment[0].from.Kind
                }];

                for (const item of segment) {
                    const portal = item.portal;
                    if (!portal || !portal.left || !portal.right) continue;
                    portals.push({
                        left: portal.left,
                        right: portal.right,
                        region: item.node.Region,
                        height: portal.Height || item.node.Height,
                        edge: item.edge,
                        kind: item.node.Kind
                    });
                }

                portals.push({
                    left: segmentEnd,
                    right: segmentEnd,
                    region: endRegion,
                    height: endHeight,
                    edge: segment.length ? segment[segment.length - 1].edge : null,
                    kind: goal.Kind
                });

                for (const waypoint of this.funnelPortals(portals)) {
                    const meta = portals[Math.min(waypoint.index, portals.length - 1)];
                    const last = points[points.length - 1];
                    const coord = this.gamePoint(waypoint.point, meta.region, meta.height);
                    if (last && last.coord[3] === coord[3] &&
                        Math.hypot(last.coord[0] - coord[0], last.coord[1] - coord[1]) < 0.01)
                        continue;
                    points.push({ coord, edge: meta.edge, kind: meta.kind });
                }
            };

            let walkSegment = [];
            let segmentStart = { X: startWorld.X, Y: startWorld.Y, Height: startWorld.Height };
            for (let i = 1; i < path.length; i++) {
                const item = path[i];
                if (item.edge && item.edge.type === "teleport") {
                    const fromNode = path[i - 1].node;
                    const toNode = item.node;
                    const fromPoint = { X: fromNode.X, Y: fromNode.Y, Height: fromNode.Height };
                    appendWalkSegment(walkSegment, segmentStart, fromPoint, fromNode.Region, fromNode.Height);
                    walkSegment = [];
                    points.push({
                        coord: this.game(item.node),
                        edge: item.edge,
                        kind: item.node.Kind
                    });
                    segmentStart = { X: toNode.X, Y: toNode.Y, Height: toNode.Height };
                    continue;
                }
                walkSegment.push({
                    from: path[i - 1].node,
                    node: item.node,
                    edge: item.edge,
                    portal: item.portal
                });
            }

            appendWalkSegment(walkSegment, segmentStart, endWorld, goal.Region, endWorld.Height);

            // Apply obstacle avoidance after funnel smoothing so the final
            // player-facing polyline cannot pass straight through known blockers.
            const traversedNodes = [start, ...pathStates.map(state => this.nodes.get(state.to)).filter(Boolean)];
            // The NavMesh graph already defines valid walk transitions. Do not
            // add speculative detours from diagnostic blocker overlays.

            return {
                points,
                examined,
                cost: bestGoalCost,
                startNode: start.id,
                goalNode: goal.id,
                snapStart: distance(selectedStart, startWorld),
                snapEnd: distance(selectedEnd, endWorld)
            };
        }
    }

    global.SilkroadNavMesh = SilkroadNavMesh;
})(window);
