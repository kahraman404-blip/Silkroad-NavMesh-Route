/* Route picker for the existing xSROMap sidebar */
(function(){"use strict";
const graph=new SilkroadNavMesh();let start=null,end=null,picking=false;
const $=id=>document.getElementById(id),status=t=>{const e=$("route-status");if(e)e.textContent=t;};
function fmt(c){return c?"X "+Math.round(c.x)+" / Y "+Math.round(c.y)+" / Z "+Math.round(c.z||0)+" / Bölge "+c.region:"Seçilmedi";}
function calculate(){try{status("NavMesh üzerinde rota aranıyor...");const route=graph.findPath(start,end,n=>status("Aranıyor: "+n.toLocaleString("tr-TR")+" düğüm"));const segments=[];let current=null;
 for(const item of route.points){const c=item.coord;if(item.edge&&item.edge.type==="teleport")current=null;if(!current||current.region!==c[3]){current={region:c[3],points:[]};segments.push(current);}current.points.push(c);}
 xSROMap.DrawRouteSegments(segments);const tp=route.points.filter(p=>p.edge&&p.edge.type==="teleport").length;status("Rota bulundu: "+route.points.length+" düğüm, "+tp+" teleport geçişi. Kırmızı çizgiler yürüyüş bağlantılarıdır.");
 }catch(e){status("Rota bulunamadı: "+e.message);console.warn(e);}}
function picked(c){if(!picking)return;if(!start||end){start=c;end=null;$("route-start").textContent=fmt(start);$("route-end").textContent="Seçilmedi";status("Başlangıç seçildi. Hedefe tıkla.");}else{end=c;picking=false;$("route-start").textContent=fmt(start);$("route-end").textContent=fmt(end);$("route-pick").classList.remove("active");xSROMap.DisableRoutePicking();calculate();}}
function init(){$("navmesh-folder").addEventListener("change",async e=>{try{status("NavMesh JSON dosyaları okunuyor...");let r=await graph.loadFiles(e.target.files,(n,t)=>status("Bölge yükleniyor: "+n+"/"+t));status("Yüklendi: "+r.nodes.toLocaleString("tr-TR")+" düğüm / "+r.edges.toLocaleString("tr-TR")+" bağlantı.");}catch(err){status("Yükleme hatası: "+err.message);console.error(err);}});
$("route-pick").addEventListener("click",()=>{if(!graph.loaded){status("Önce NavMesh Retici çıktı klasörünü seç.");return;}start=end=null;picking=true;xSROMap.ClearRoute();$("route-start").textContent="Seçilmedi";$("route-end").textContent="Seçilmedi";$("route-pick").classList.add("active");status("Haritada başlangıç noktasına tıkla.");xSROMap.EnableRoutePicking(picked);});
$("route-clear").addEventListener("click",()=>{picking=false;start=end=null;xSROMap.DisableRoutePicking();xSROMap.ClearRoute();$("route-pick").classList.remove("active");$("route-start").textContent="Seçilmedi";$("route-end").textContent="Seçilmedi";status("Rota temizlendi.");});}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
