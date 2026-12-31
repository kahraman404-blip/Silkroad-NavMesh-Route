/* Route picker and diagnostics for the xSROMap sidebar. */
(function () {
    "use strict";

    const graph = new SilkroadNavMesh();
    let start = null;
    let end = null;
    let picking = false;

    const $ = id => document.getElementById(id);
    const status = message => {
        const element = $("route-status");
        if (element) element.textContent = message;
    };

    function formatCoord(c) {
        return c
            ? "X " + Math.round(c.x) + " / Y " + Math.round(c.y) +
              " / Z " + Math.round(c.z || 0) + " / Bölge " + c.region
            : "Seçilmedi";
    }

    function calculate() {
        try {
            status("NavMesh graph üzerinde en düşük maliyetli rota aranıyor...");
            const route = graph.findPath(start, end, count =>
                status("Rota aranıyor: " + count.toLocaleString("tr-TR") + " düğüm incelendi...")
            );

            const segments = [];
            let current = null;
            let walkDistance = 0;

            for (let i = 0; i < route.points.length; i++) {
                const item = route.points[i];
                const coord = item.coord;

                if (item.edge && item.edge.type === "teleport")
                    current = null;

                // All open-world regions share one map layer. Keep the route
                // continuous across region borders; dungeon floors remain separate.
                const layerKey = coord[3] > 32767 ? coord[3] : 0;
                if (!current || current.region !== layerKey) {
                    current = { region: layerKey, points: [] };
                    segments.push(current);
                }

                current.points.push({
                    x: coord[0],
                    y: coord[1],
                    z: coord[2],
                    region: coord[3]
                });

                if (i > 0 && item.edge && item.edge.type === "walk") {
                    const previous = route.points[i - 1].coord;
                    walkDistance += Math.hypot(
                        coord[0] - previous[0],
                        coord[1] - previous[1],
                        (coord[2] - previous[2]) * 0.35
                    ) / 10;
                }
            }

            const first = route.points[0].coord;
            const last = route.points[route.points.length - 1].coord;

            xSROMap.RemoveLocation("route-start");
            xSROMap.RemoveLocation("route-end");
            xSROMap.AddLocation("route-start", "<b>Başlangıç (NavMesh)</b>",
                first[0], first[1], first[2], first[3]);
            xSROMap.AddLocation("route-end", "<b>Hedef (NavMesh)</b>",
                last[0], last[1], last[2], last[3]);

            xSROMap.DrawRouteSegments(segments);

            const teleports = route.points.filter(p => p.edge && p.edge.type === "teleport");
            const teleportNames = teleports.map(p => p.edge.npc).filter(Boolean);
            const detail = [
                "Rota bulundu.",
                route.points.length.toLocaleString("tr-TR") + " düğüm",
                walkDistance.toFixed(1) + " dünya birimi yürüyüş",
                teleports.length + " teleport",
                "başlangıç eşleşmesi " + route.snapStart.toFixed(1),
                "hedef eşleşmesi " + route.snapEnd.toFixed(1)
            ];
            if (teleportNames.length) detail.push("NPC: " + teleportNames.join(" → "));
            status(detail.join(" · "));
        } catch (error) {
            status("Rota bulunamadı: " + error.message);
            console.warn(error);
        }
    }

    function picked(coord) {
        if (!picking) return;

        if (!start || end) {
            start = coord;
            end = null;
            $("route-start").textContent = formatCoord(start);
            $("route-end").textContent = "Seçilmedi";
            status("Başlangıç seçildi. Şimdi hedef noktaya tıkla.");
            return;
        }

        end = coord;
        picking = false;
        $("route-start").textContent = formatCoord(start);
        $("route-end").textContent = formatCoord(end);
        $("route-pick").classList.remove("active");
        xSROMap.DisableRoutePicking();
        calculate();
    }

    function init() {
        $("navmesh-folder").addEventListener("change", async event => {
            try {
                status("NavMesh bölge dosyaları yükleniyor...");
                const result = await graph.loadFiles(event.target.files, (current, total, region) => {
                    status("Bölge yükleniyor: " + current + "/" + total + " · " + region);
                });
                xSROMap.SetNavMeshGeometry(Array.from(graph.nodes.values()), $("navmesh-toggle").checked);
                status(
                    result.regions.toLocaleString("tr-TR") + " bölge yüklendi · " +
                    result.nodes.toLocaleString("tr-TR") + " düğüm · " +
                    result.edges.toLocaleString("tr-TR") + " yönlü bağlantı. NavMesh geometrisi hazır."
                );
            } catch (error) {
                status("Yükleme hatası: " + error.message);
                console.error(error);
            }
        });

        $("navmesh-toggle").addEventListener("change", event => {
            xSROMap.SetNavMeshGeometry(Array.from(graph.nodes.values()), event.target.checked);
        });

        $("route-pick").addEventListener("click", () => {
            if (!graph.loaded) {
                status("Önce NavMesh Retici çıktı klasörünü seç.");
                return;
            }
            start = null;
            end = null;
            picking = true;
            xSROMap.ClearRoute();
            xSROMap.RemoveLocation("route-start");
            xSROMap.RemoveLocation("route-end");
            $("route-start").textContent = "Seçilmedi";
            $("route-end").textContent = "Seçilmedi";
            $("route-pick").classList.add("active");
            status("Haritada yürünebilir alanın üzerine başlangıç noktasına tıkla.");
            xSROMap.EnableRoutePicking(picked);
        });

        $("route-clear").addEventListener("click", () => {
            picking = false;
            start = null;
            end = null;
            xSROMap.DisableRoutePicking();
            xSROMap.ClearRoute();
            xSROMap.RemoveLocation("route-start");
            xSROMap.RemoveLocation("route-end");
            $("route-pick").classList.remove("active");
            $("route-start").textContent = "Seçilmedi";
            $("route-end").textContent = "Seçilmedi";
            status("Rota temizlendi.");
        });
    }

    if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", init);
    else
        init();
})();
