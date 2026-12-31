/* Loads NavMesh geometry exported by OasisBot. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const status=t=>{const e=$("navmesh-overlay-status");if(e)e.textContent=t;};
 function init(){
  const file=$("navmesh-geometry-file"),clear=$("navmesh-overlay-clear"),ground=$("navmesh-show-ground");
  if(!file||!clear||!ground)return;
  file.addEventListener("change",async e=>{
   const f=e.target.files&&e.target.files[0];if(!f)return;
   try{
    status("NavMesh geometrisi okunuyor...");
    const data=JSON.parse(await f.text());
    const result=xSROMap.DrawNavMeshOverlay(data,{showGround:ground.checked});
    status("Yüklendi: "+result.triangles.toLocaleString("tr-TR")+" yüzey üçgeni / "+result.edges.toLocaleString("tr-TR")+" kenar.");
   }catch(err){status("Geometri yüklenemedi: "+err.message);console.error(err);}
  });
  ground.addEventListener("change",()=>{
   const f=file.files&&file.files[0];if(!f)return;
   f.text().then(t=>xSROMap.DrawNavMeshOverlay(JSON.parse(t),{showGround:ground.checked}))
    .catch(err=>status("Görünüm güncellenemedi: "+err.message));
  });
  clear.addEventListener("click",()=>{xSROMap.ClearNavMeshOverlay();file.value="";status("NavMesh katmanı temizlendi.");});
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();
