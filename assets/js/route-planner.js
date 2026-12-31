/* Silkroad NavMesh Route Planner
 * Reads navmesh-retici output: Index.json + Regions/<region>.json.
 * Uses directed walk edges and explicit teleport edges; never draws a straight-line shortcut.
 */
(function(){
 'use strict';
 var graph={nodes:new Map(),edges:new Map(),loaded:false};
 var start=null,end=null,picking=false;
 var $=function(id){return document.getElementById(id);};
 function status(message){var el=$('route-status');if(el)el.textContent=message;}
 function coordText(c){return c?'X '+Math.round(c.x)+' / Y '+Math.round(c.y)+' / Z '+Math.round(c.z||0)+' / Bölge '+c.region:'Seçilmedi';}
 function addEdge(edge){if(!graph.edges.has(edge.From))graph.edges.set(edge.From,[]);graph.edges.get(edge.From).push(edge);}
 async function loadFiles(fileList){
  var files=Array.from(fileList||[]), indexFile=files.find(f=>f.name.toLowerCase()==='index.json');
  if(!indexFile)throw new Error('Seçilen klasörde Index.json bulunamadı. NavMesh çıktı klasörünü seç.');
  var index=JSON.parse(await indexFile.text());
  var byName=new Map(files.map(f=>[f.webkitRelativePath.split('/').slice(-2).join('/'),f]));
  var regionFiles=files.filter(f=>/^\\d+\\.json$/i.test(f.name));
  if(index.Regions && index.Regions.length && regionFiles.length===0)throw new Error('Regions alt klasöründeki bölge JSON dosyaları bulunamadı.');
  graph={nodes:new Map(),edges:new Map(),loaded:false};
  for(var file of regionFiles){
   var data=JSON.parse(await file.text()), region=Number(file.name.replace(/\\.json$/i,''));
   Object.entries(data.Nodes||{}).forEach(([id,n])=>graph.nodes.set(id,{id:id,x:Number(n.X),y:Number(n.Y),z:Number(n.Height)||0,region:Number(n.Region??region),kind:n.Kind||''}));
   Object.values(data.Edges||{}).forEach(addEdge);
  }
  if(!graph.nodes.size)throw new Error('Bölge dosyalarında Nodes verisi bulunamadı.');
  graph.loaded=true;
  status('Yüklendi: '+graph.nodes.size.toLocaleString('tr-TR')+' düğüm, '+Array.from(graph.edges.values()).reduce((a,b)=>a+b.length,0).toLocaleString('tr-TR')+' bağlantı.');
 }
 function nearestNode(c){
  var best=null,bestD=Infinity;
  graph.nodes.forEach(n=>{if(n.region!==Number(c.region))return;var nx=n.x,ny=n.y;if(n.region<=32767){nx-=((n.region&255)-135)*192;ny-=(((n.region>>8)&255)-92)*192;}var dx=nx-c.x/10,dy=ny-c.y/10,d=dx*dx+dy*dy;if(d<bestD){bestD=d;best=n;}});
  return best && bestD<=2500?best:null;
 }
 function edgeCost(e,from,to){if(e.Type==='teleport')return 1000;return Math.hypot(to.x-from.x,to.y-from.y);}
 function shortestPath(source,target){
  var dist=new Map([[source.id,0]]),prev=new Map(),open=new Set([source.id]);
  while(open.size){
   var currentId=null,currentCost=Infinity;
   open.forEach(id=>{var d=dist.get(id);if(d<currentCost){currentCost=d;currentId=id;}});
   if(currentId===null)break;open.delete(currentId);if(currentId===target.id)break;
   var current=graph.nodes.get(currentId);
   (graph.edges.get(currentId)||[]).forEach(e=>{var next=graph.nodes.get(e.To);if(!next)return;var alt=currentCost+edgeCost(e,current,next);if(alt<(dist.get(e.To)??Infinity)){dist.set(e.To,alt);prev.set(e.To,{id:currentId,edge:e});open.add(e.To);}});
  }
  if(!dist.has(target.id))return null;
  var ids=[target.id],edges=[],cursor=target.id;
  while(cursor!==source.id){var p=prev.get(cursor);if(!p)return null;edges.unshift(p.edge);cursor=p.id;ids.unshift(cursor);}
  return {nodes:ids.map(id=>graph.nodes.get(id)),edges:edges,cost:dist.get(target.id)};
 }
 function render(path){
  xSROMap.ClearRoute();var segments=[],current=[];
  path.nodes.forEach((n,i)=>{
   if(current.length && current[current.length-1].region!==n.region){if(current.length>1)segments.push(current);current=[];}
   var px=n.x,py=n.y;if(n.region<=32767){px-=((n.region&255)-135)*192;py-=(((n.region>>8)&255)-92)*192;}current.push({x:px*10,y:py*10,z:n.z*10,region:n.region});
   if(i<path.edges.length && path.edges[i].Type==='teleport'){if(current.length>1)segments.push(current);current=[];}
  });
  if(current.length>1)segments.push(current);
  xSROMap.DrawRouteSegments(segments);
  if(path.nodes.length){var a=path.nodes[0],b=path.nodes[path.nodes.length-1];xSROMap.AddLocation('route-start','<b>Başlangıç</b>',a.x*10,a.y*10,a.z*10,a.region);xSROMap.AddLocation('route-end','<b>Hedef</b>',b.x*10,b.y*10,b.z*10,b.region);}
  var teleports=path.edges.filter(e=>e.Type==='teleport').length;
  status('Rota bulundu: '+path.nodes.length+' düğüm, '+teleports+' teleport geçişi. Kırmızı çizgi yürünebilir NavMesh bağlantılarını gösterir.');
 }
 function calculate(){
  var a=nearestNode(start),b=nearestNode(end);
  if(!a||!b){status('Seçilen noktanın yakınında aynı bölgede NavMesh düğümü bulunamadı.');return;}
  var path=shortestPath(a,b);if(!path){status('Bu iki nokta arasında kayıtlı yürüyüş/teleport bağlantısı bulunamadı.');return;}render(path);
 }
 function onPick(c){if(!picking)return;if(!start||end){start=c;end=null;xSROMap.ClearRoute();$('route-start').textContent=coordText(start);$('route-end').textContent='Seçilmedi';status('Başlangıç seçildi. Şimdi hedef noktasına tıkla.');}else{end=c;$('route-end').textContent=coordText(end);picking=false;$('route-pick').classList.remove('active');xSROMap.DisableRoutePicking();calculate();}}
 function init(){
  $('navmesh-folder').addEventListener('change',async e=>{try{await loadFiles(e.target.files);}catch(err){status(err.message);}});
  $('route-pick').addEventListener('click',()=>{if(!graph.loaded){status('Önce NavMesh çıktı klasörünü yükle.');return;}start=null;end=null;picking=true;$('route-start').textContent='Seçilmedi';$('route-end').textContent='Seçilmedi';$('route-pick').classList.add('active');status('Haritada başlangıç noktasına tıkla.');xSROMap.EnableRoutePicking(onPick);});
  $('route-clear').addEventListener('click',()=>{picking=false;start=end=null;xSROMap.DisableRoutePicking();xSROMap.ClearRoute();$('route-pick').classList.remove('active');$('route-start').textContent='Seçilmedi';$('route-end').textContent='Seçilmedi';status('Rota temizlendi.');});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
