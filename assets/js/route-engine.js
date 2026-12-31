/* NavMesh Retici v2 graph reader + Dijkstra route search */
(function(global){"use strict";
class Heap{constructor(){this.a=[];}push(v){let a=this.a;a.push(v);let i=a.length-1;while(i){let p=(i-1)>>1;if(a[p].cost<=v.cost)break;a[i]=a[p];i=p;}a[i]=v;}pop(){let a=this.a;if(!a.length)return null;let r=a[0],v=a.pop();if(a.length){let i=0;for(;;){let c=i*2+1;if(c>=a.length)break;if(c+1<a.length&&a[c+1].cost<a[c].cost)c++;if(a[c].cost>=v.cost)break;a[i]=a[c];i=c;}a[i]=v;}return r;}get size(){return this.a.length;}}
const d=(a,b)=>Math.hypot(a.X-b.X,a.Y-b.Y,(a.Height-b.Height)*.35);
class SilkroadNavMesh{
 constructor(){this.nodes=new Map();this.edges=new Map();this.loaded=false;this.index=null;}
 async loadFiles(list,progress){
  const files=Array.from(list||[]),ix=files.find(f=>f.name.toLowerCase()==="index.json");
  if(!ix)throw Error("Seçilen klasörde Index.json bulunamadı.");
  this.index=JSON.parse(await ix.text());if(!Array.isArray(this.index.Regions))throw Error("Index.json Regions listesi içermiyor; NavMesh Retici v2 gerekli.");
  const byName=new Map(files.map(f=>[f.name.toLowerCase(),f])),edgeGroups=[];this.nodes.clear();this.edges.clear();
  for(let i=0;i<this.index.Regions.length;i++){let region=Number(this.index.Regions[i]),file=byName.get(region+".json");if(!file)throw Error("Regions klasöründe "+region+".json bulunamadı.");let data=JSON.parse(await file.text());
   for(let [id,n] of Object.entries(data.Nodes||{})){this.nodes.set(id,{id,Region:Number(n.Region??region),X:Number(n.X),Y:Number(n.Y),Height:Number(n.Height||0),Kind:n.Kind||"terrain"});this.edges.set(id,[]);}
   edgeGroups.push(data.Edges||{});if(progress)progress(i+1,this.index.Regions.length,region);
  }
  for(let group of edgeGroups)for(let e of Object.values(group))if(this.edges.has(e.From)&&this.nodes.has(e.To))this.edges.get(e.From).push({to:e.To,type:e.Type||"walk",npc:e.Npc||null,dest:e.Dest??null});
  if(!this.nodes.size)throw Error("Bölge JSON dosyalarında Nodes bulunamadı.");this.loaded=true;
  return {nodes:this.nodes.size,edges:Array.from(this.edges.values()).reduce((n,a)=>n+a.length,0)};
 }
 world(c){let r=Number(c.region)&65535;if(r>32767)return {X:+c.x/10,Y:+c.y/10,Height:+(c.z||0)/10};let sx=r&255,sy=r>>8&255;return {X:(sx-135)*192+(+c.x)/10,Y:(sy-92)*192+(+c.y)/10,Height:+(c.z||0)/10};}
 nearest(c){let t=this.world(c),r=Number(c.region)&65535,best=null,bd=Infinity;for(let n of this.nodes.values()){if(n.Region!==r)continue;let q=d(t,n);if(q<bd){bd=q;best=n;}}if(!best||bd>250)throw Error("Seçilen noktanın 250 oyun birimi yakınında yürünebilir hücre yok.");return best;}
 game(n){let r=n.Region&65535;if(r>32767)return [n.X*10,n.Y*10,n.Height*10,r];let sx=r&255,sy=r>>8&255;return [(n.X-(sx-135)*192)*10,(n.Y-(sy-92)*192)*10,n.Height*10,r];}
 findPath(a,b,progress){if(!this.loaded)throw Error("Önce NavMesh klasörünü yükleyin.");let s=this.nearest(a),g=this.nearest(b),q=new Heap(),cost=new Map([[s.id,0]]),prev=new Map(),done=new Set(),examined=0;q.push({id:s.id,cost:0});
  while(q.size){let cur=q.pop();if(done.has(cur.id))continue;done.add(cur.id);if(cur.id===g.id)break;let from=this.nodes.get(cur.id);
   for(let e of this.edges.get(cur.id)||[]){if(done.has(e.to))continue;let to=this.nodes.get(e.to),step=e.type==="teleport"?120:Math.max(.01,d(from,to)),nc=cur.cost+step;if(nc<(cost.get(e.to)??Infinity)){cost.set(e.to,nc);prev.set(e.to,{from:cur.id,edge:e});q.push({id:e.to,cost:nc});}}
   if(++examined%100000===0&&progress)progress(examined);
  }
  if(!done.has(g.id))throw Error("Başlangıç ve hedef arasında kayıtlı walk/teleport bağlantısı bulunamadı.");let path=[],id=g.id;while(id!==s.id){let p=prev.get(id);if(!p)throw Error("Rota geri izlenemedi.");path.push({node:this.nodes.get(id),edge:p.edge});id=p.from;}path.push({node:s,edge:null});path.reverse();return {points:path.map(x=>({coord:this.game(x.node),edge:x.edge,kind:x.node.Kind})),examined,cost:cost.get(g.id)};
 }
}
global.SilkroadNavMesh=SilkroadNavMesh;
})(window);
