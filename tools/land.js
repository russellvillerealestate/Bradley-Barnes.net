// Coordinates are [longitude, latitude], decimal degrees. Map distances are horizontal.
const R = Math.PI/180, scale = z => 256 * 2 ** z;
const base = 'https://gis.arkansas.gov/arcgis/rest/services/FEATURESERVICES/';
const parcels = base+'Planning_Cadastre/FeatureServer/6/query';
const floodLayer = base+'Water/FeatureServer/21/query';
const survey = 'https://epqs.nationalmap.gov/v1/json';
const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
const ft = n => Math.round(n).toLocaleString('en-US')+' ft';
function acres(squareMeters){
  const area=squareMeters/4046.8564224;
  if(area<0.01)return '<0.01 acres';
  const text=area.toLocaleString('en-US',{maximumFractionDigits:2});
  return text+(text==='1'?' acre':' acres');
}
const isPoint = p => p?.length===2 && p[0]>=-94.7 && p[0]<=-89.6 && p[1]>=32.9 && p[1]<=36.6;
const coords = p => p[1].toFixed(6)+', '+p[0].toFixed(6);
export function project([x,y],z) {
  return [scale(z)*(x+180)/360, scale(z)*(1-Math.asinh(Math.tan(y*R))/Math.PI)/2];
}
export function unproject([x,y],z) {
  return [360*x/scale(z)-180,Math.atan(Math.sinh(Math.PI*(1-2*y/scale(z))))/R];
}
export function pathLength(points) {
  let distance=0;
  for (let i=1; i<points.length; i++) {
    const [x,y]=points[i-1], [xx,yy]=points[i];
    const a=Math.sin((yy-y)*R/2)**2+Math.cos(y*R)*Math.cos(yy*R)*Math.sin((xx-x)*R/2)**2;
    distance+=2*6371008.8*Math.asin(Math.sqrt(Math.min(a,1)));
  }
  return distance/0.3048;
}
export function siteQuote(length,water,drive,other) {
  if (![length,water,drive,other].every(n=>Number.isFinite(n)&&n>=0)) return null;
  if ((!length&&(water || drive)) || (!other&&!drive&&!water)) return null;
  return length*(water+drive)+other;
}
export function searchFilter(county,value) {
  const q=value.trim().split(',')[0].trim().toUpperCase().replace(/\s+/g,' ');
  if(!['POPE','JOHNSON'].includes(county)||!/^[A-Z\d .#'/-]{3,80}$/.test(q)) return null;
  const safe=q.replaceAll("'","''");
  return "UPPER(county)='"+county+"' AND (UPPER(parcelid)='"+safe+"' OR UPPER(adrlabel) LIKE '"+safe+"%')";
}
// Midpoint of the widest segment through a polygon scanline. Handles islands and holes.
export function parcelPin(rings) {
  const ys = rings.flat().map(p=>p[1]);
  const min = ys.reduce((a,b)=>Math.min(a,b),Infinity), max = ys.reduce((a,b)=>Math.max(a,b),-Infinity);
  let result=null, width=0;
  for (const fraction of [.5,.33,.67,.1,.9]) {
    const y=min+(max-min)*fraction;
    const xs=[];
    for (const ring of rings) for (let i=0;i<ring.length;i++) {
      const [x0,y0]=ring[i], [x1,y1]=ring[(i+1)%ring.length];
      if ((y0>y)!==(y1>y)) xs.push(x0+(x1-x0)*(y-y0)/(y1-y0));
    }
    xs.sort((a,b)=>a-b);
    for (let i=1;i<xs.length;i+=2) if (xs[i]-xs[i-1]>width) {
      width=xs[i]-xs[i-1]; result=[(xs[i]+xs[i-1])/2,y];
    }
    if(result) break;
  }
  return result;
}
async function get(url,params,signal) {
  const res=await fetch(url+'?'+new URLSearchParams(params),{signal:AbortSignal.any([signal,AbortSignal.timeout(11000)]),credentials:'omit',referrerPolicy:'no-referrer'});
  if(!res.ok)throw Error('Data source unavailable');
  const data=await res.json();
  if(data.error)throw Error('Query unavailable');
  return data;
}
const geometric=p=>({geometry:p.join(','),geometryType:'esriGeometryPoint',inSR:4326,spatialRel:'esriSpatialRelIntersects'});
const queryParcels=(params,signal)=>get(parcels,{
  f:'json',outFields:'parcelid,county,adrlabel,adrcity,camadate,Shape__Area',
  returnGeometry:true,outSR:4326,geometryPrecision:7,resultRecordCount:10,...params
},signal);
const atts=f=>Object.fromEntries(Object.entries(f.attributes||{}).map(([k,v])=>[k.toLowerCase(),v]));
function describe(f) {
  const a=atts(f);
  return [a.adrlabel,a.adrcity,a.county && a.county+' County',a.parcelid].filter(Boolean).join(' · ');
}
export function zoneNames(data) {
  if(data.exceededTransferLimit)return 'Needs review';
  const zones=(data.features||[]).map(f=>{
    const a=atts(f);
    if(!a.fld_zone) return '';
    const subtype=a.zone_subty||'';
    return a.fld_zone+(/floodway/i.test(subtype)?' · floodway':/0\.2 PCT/i.test(subtype)?' · 0.2% annual chance':'');
  }).filter(Boolean);
  return Array.from(new Set(zones)).join(', ')||'Needs review';
}
function zones(p,rings,signal) {
  const geo=rings?{...geometric(p),geometry:JSON.stringify({rings,spatialReference:{wkid:4326}}),geometryType:'esriGeometryPolygon'}:geometric(p);
  if(rings && new URLSearchParams(geo).toString().length>5400) return Promise.resolve('Needs review');
  return get(floodLayer,{f:'json',outFields:'fld_zone,zone_subty',returnGeometry:false,...geo},signal).then(zoneNames);
}
async function elevation([x,y],signal) {
  const data=await get(survey,{x,y,wkid:4326,units:'Feet',includeDate:true},signal);
  const height=Number(data.value);
  return data.value!=null&&String(data.value).trim()&&height>0&&height<4000?height:null;
}

function makeMap(el,status,select) {
  const tiles=el.querySelector('.lt-tiles'), svg=el.querySelector('svg');
  let center=[-93.188,35.327], z=10, aerial=false, point=null, outline=[], route=[], drag=null;
  const size=()=>[el.clientWidth,el.clientHeight];
  function render(){
    const [w,h]=size();
    if(!w||!h)return;
    const [cx,cy]=project(center,z);
    const x0=cx-w/2, y0=cy-h/2;
    const tileZ=Math.min(z,16), side=scale(z-tileZ);
    const stale=new Map([...tiles.children].map(img=>[img.src,img]));
    for(let y=Math.floor(y0/side); y<(y0+h)/side; y++)for(let x=Math.floor(x0/side); x<(x0+w)/side;x++) {
      const src='https://basemap.nationalmap.gov/arcgis/rest/services/'+(aerial?'USGSImageryOnly':'USGSTopo')+'/MapServer/tile/'+tileZ+'/'+y+'/'+x;
      let img=stale.get(src);
      if(img) stale.delete(src);
      else {
        img=new Image();img.draggable=false;img.alt='';img.referrerPolicy='no-referrer';
        img.onerror=()=>{if(img.isConnected){img.hidden=true;status.textContent='Some map tiles are unavailable. Use a street, parcel number or coordinates.';}};
        img.onload=()=>{if(img.isConnected&&!tiles.querySelector('[hidden]'))status.textContent='';};
        img.src=src;tiles.append(img);
      }
      Object.assign(img.style,{left:Math.round(x*side-x0)+'px',top:Math.round(y*side-y0)+'px',width:side+'px',height:side+'px'});
    }
    stale.forEach(img=>img.remove());
    const xy=p=>{const [x,y]=project(p,z);return [x-x0,y-y0]};
    const lines=points=>points.map(p=>xy(p).join(',')).join(' ');
    svg.replaceChildren();
    function shape(tag,attrs) {
      const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
      for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
      svg.append(node);
    }
    if(outline.length)shape('path',{d:outline.map(r=>'M'+lines(r)+'Z').join(' '),fill:'#ffbd3f50','fill-rule':'evenodd',stroke:'#932a00','stroke-width':2});
    if(route.length)for(const [color,width]of [['#102335',6],['#6ff2fa',3]])shape('polyline',{points:lines(route),fill:'none',stroke:color,'stroke-width':width});
    function dot(p,r,color){const [cx,cy]=xy(p);shape('circle',{cx,cy,r,fill:color,stroke:'#142231','stroke-width':2});}
    if(point)dot(point,7,'#ffae31');
    route.forEach(p=>dot(p,4,'#bafaff'));
  }
  function pan(x,y) {
    const [a,b]=unproject([x,y],z);
    center=[Math.max(-94.7,Math.min(-89.6,a)),Math.max(32.9,Math.min(36.6,b))];
    render();
  }
  function zoom(n){z=Math.max(8,Math.min(18,z+n));render();}
  el.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    el.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,c:project(center,z)};
  };
  el.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.hypot(dx,dy)>5)drag.moved=true;
    if(drag.moved)pan(drag.c[0]-dx,drag.c[1]-dy);
  };
  el.onpointercancel=()=>{drag=null};
  el.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const click=!drag.moved;drag=null;
    if(click){
      const bounds=el.getBoundingClientRect(), [x,y]=project(center,z);
      select(unproject([x+e.clientX-bounds.left-bounds.width/2,y+e.clientY-bounds.top-bounds.height/2],z));
    }
  };
  el.onkeydown=e=>{
    const [x,y]=project(center,z);
    const key={ArrowLeft:()=>pan(x-60,y),ArrowRight:()=>pan(x+60,y),ArrowUp:()=>pan(x,y-60),ArrowDown:()=>pan(x,y+60),Enter:()=>select(center),'+':()=>zoom(1),'-':()=>zoom(-1)}[e.key];
    if(typeof key==='function'){e.preventDefault();key();}
  };
  const observer=new ResizeObserver(render);
  observer.observe(el);
  render();
  return {
    zoom, changeLayer(){aerial=!aerial;render();return aerial;},
    set(p,rings,path,fit=false){
      point=p;outline=rings;route=path;
      if(fit&&p){
        center=p;
        z=16;
        const [w,h]=size();
        function fits(){
          const [a,b]=project(center,z);
          return outline.every(r=>r.every(v=>{const [x,y]=project(v,z);return Math.abs(x-a)<w*.46&&Math.abs(y-b)<h*.46;}));
        }
        while(z>8&&!fits())z--;
      }
      render();
    },
    dispose(){observer.disconnect();}
  };
}

export function mountLand(container,mode,onChange) {
  const root=document.createElement('div');
  root.className='land-area';
  const field=(name,label)=>'<label>'+label+'<input type="number" min="0" max="10000000" step="any" inputmode="decimal" placeholder="—" data-lt="'+name+'"></label>';
  root.innerHTML=`
    <div class="lt-search"><label>County<select data-lt="county"><option value="POPE">Pope</option><option value="JOHNSON">Johnson</option></select></label>
    <label>Street or parcel number<input data-lt="search" placeholder="123 Main St" maxlength="80" autocomplete="off"></label>
    <button type="button" data-lt="go">Find</button></div>
    <p class="lt-caption">Or enter latitude, longitude. Searches use public Arkansas and federal map services.</p>
    <div data-lt="status" role="status"></div><div data-lt="matches"></div>
    ${mode==='land'?'<label>Intended use<select data-lt="use"><option>House</option><option>Manufactured home</option><option>Tiny home</option><option>Rental development</option><option>Recreational vehicle park</option><option>Commercial building</option><option>Subdivision</option><option>Undecided</option></select></label>':''}
    <div class="lt-mapwrap">
      <div class="lt-map" data-lt="map" role="application" tabindex="0" aria-label="Property map. Drag or use arrow keys to pan, plus and minus to zoom. Tap a location or press Enter to use the center.">
        <div class="lt-tiles"></div><svg width="100%" height="100%" aria-hidden="true"></svg>
      </div>
      <div class="lt-controls"><button type="button" aria-label="Zoom in" data-lt="plus">+</button><button type="button" aria-label="Zoom out" data-lt="minus">−</button></div>
      <button class="lt-base" type="button" data-lt="base">Aerial</button><span>The National Map</span>
    </div>
    <p class="lt-caption" data-lt="maperror" role="status"></p>
    <div class="lt-row"><button type="button" data-lt="pin" aria-pressed="true">Drop pin</button><button type="button" data-lt="draw" aria-pressed="false">Draw route</button><button type="button" data-lt="undo" disabled>Undo</button><button type="button" data-lt="clear" disabled>Clear route</button></div>
    <p class="lt-caption" data-lt="help">Zoom in and tap the proposed site. A new pin clears any route.</p>
    <div data-lt="location"></div>
    <div class="lt-row lt-links"><a href="https://msc.fema.gov/portal/home" data-lt="fema" target="_blank" rel="noopener noreferrer">Official flood maps</a>
      <a href="https://gis.arkansas.gov/product/parcel-polygon-county-assessor-mapping-program-polygon/" target="_blank" rel="noopener noreferrer">Arkansas parcel data</a></div>
    <details data-lt="costs" ${mode==='site'?'open':''}><summary>Driveway &amp; utility costs</summary>
    <p class="lt-caption">Draw a route or enter its length. Use your own quotes. Both rates apply to the same path. Leave unused costs blank.</p>
    <div class="lt-costs">${field('length','Route length (feet)')}${field('water','Water ($ per foot)')}${field('drive','Driveway ($ per foot)')}${field('other','Other site work ($)')}</div>
    <div data-lt="estimate" role="status"></div></details>`;
  container.replaceChildren(root);
  const el=k=>root.querySelector('[data-lt="'+k+'"]');
  let controller=new AbortController(), p=null, parcel=null, pointZone='', parcelZone='', height='', route=[], draw=false, active=true;
  let routeController=new AbortController(), change='', label='', started='', pending=false;
  const map=makeMap(el('map'),el('maperror'),click);
  const rings=()=>parcel?.geometry?.rings||[];
  const amount=k=>el(k).validity.valid?Number(el(k).value):NaN;
  function update() {
    if(!active)return;
    const len=amount('length'), water=amount('water'), drive=amount('drive'), other=amount('other');
    const cost=siteQuote(len,water,drive,other), price=cost===null?'Add costs':currency.format(cost);
    el('estimate').textContent=cost!==null?'Estimated work · '+price:
      [len,water,drive,other].some(n=>!Number.isFinite(n))?'Use 0 to 10,000,000 for each entry.':
      (water||drive)&&!len?'Add a route length.':'';
    const result=[], notes=[];
    const a=parcel?atts(parcel):{};
    const use=el('use')?.value;
    if(mode==='site'||cost!==null)result.push(['Site work',price]);
    if(mode==='land')result.push(['Mapped area',a.shape__area>0?acres(a.shape__area):p?(pending?'Checking…':'Needs review'):'Select a parcel']);
    if(mode!=='site'||p){
      result.push(['Flood zone at pin',p?pointZone||'Checking…':'Choose a pin']);
      if(parcelZone)result.push(['Zones across parcel',parcelZone]);
      result.push(['Pin elevation',p?height||'Checking…':'Choose a pin']);
    }
    if(a.parcelid)result.push(['Parcel number',String(a.parcelid)]);
    if(len>0&&Number.isFinite(len))result.push(['Route length',ft(len)]);
    if(change)result.push(['End minus start',change]);
    if(use)result.push(['Proposed use',use]);
    if(a.camadate&&Number.isFinite(Date.parse(new Date(a.camadate))))notes.push('County data received '+new Date(a.camadate).toLocaleDateString('en-US',{timeZone:'UTC'})+'.');
    if(use){
      const next={
        'House':'Ask about septic approval and road access.',
        'Manufactured home':'Check deed restrictions and placement rules.',
        'Tiny home':'Confirm minimum size and foundation rules.',
        'Rental development':'Check density, sewer service and parking.',
        'Recreational vehicle park':'Check water flow, sewer capacity and vehicle access.',
        'Commercial building':'Check permitted uses, access and fire service.',
        'Subdivision':'Ask about plat review and road standards.',
        'Undecided':'Identify jurisdiction and permitted uses first.'
      };
      notes.push(next[use]+' Confirm utility capacity and legal access separately.');
    }
    if(p)notes.push('Lookup on '+started+'. Arkansas tax outlines and federal elevations are approximate. Verify flood data with the local floodplain office. Missing data means unknown risk.');
    if(mode==='site'||len||cost!==null)notes.push('Only entered costs are counted. Distances are horizontal. End elevations do not show slopes along the route.');
    if(mode==='land')notes.push('This preliminary check cannot establish boundaries or building rights.');
    const address=label||(p?coords(p):route.length?'Route from '+coords(route[0]):'');
    const rates=[['Water',water],['Driveway',drive]].filter(([,v])=>v>0).map(([n,v])=>n+' $'+v+'/ft');
    if(other>0)rates.push('Other $'+other);
    if(route.length)rates.push('Route '+coords(route[0])+' to '+coords(route.at(-1)));
    const summary=[address,p?'Pin '+coords(p):'',
      ...result.map(([k,v])=>k+' '+v),...rates,...notes].filter(Boolean).join(' | ').slice(0,1500);
    onChange({address,summary,results:result,notes});
  }
  function setDraw(value){
    draw=value;
    el('pin').setAttribute('aria-pressed',String(!draw));el('draw').setAttribute('aria-pressed',String(draw));
    el('help').textContent=draw?'Tap the road, each bend and the destination. Drag to pan.':'Zoom in and tap the proposed site. A new pin clears any route.';
    if(draw)el('costs').open=true;
  }
  function refreshRoute(){
    routeController.abort();routeController=new AbortController();
    const sig=routeController.signal;
    change='';el('length').value=route.length>1?String(Math.round(pathLength(route))):'';
    el('length').readOnly=!!route.length;
    el('undo').disabled=el('clear').disabled=!route.length;
    map.set(p,rings(),route);
    if(route.length>1){
      change='Checking…';
      Promise.all([route[0],route.at(-1)].map(pt=>elevation(pt,sig))).then(([a,b])=>{
        if(sig.aborted)return;
        change=a==null||b==null?'Needs review':ft(b-a); update();
      }).catch(()=>{if(!sig.aborted){change='Needs review';update();}});
    }
    update();
  }
  function click(pt) {
    if(!isPoint(pt)){el('status').textContent='Choose a point in Arkansas.';return;}
    if(draw) {
      if(route.length>=80){el('status').textContent='80 points reached. Undo a point or clear the route.';return;}
      route.push(pt);refreshRoute();
    }else choose(pt,null,false);
  }
  function start(){
    controller.abort();controller=new AbortController();el('matches').replaceChildren();
    return controller.signal;
  }
  function attach(f,sig,fit){
    parcel=f;label=describe(f);el('location').textContent=label+' · '+coords(p);
    map.set(p,rings(),route,fit);
    if(rings().length){
      parcelZone='Checking…';
      zones(p,rings(),sig).catch(()=>'Needs review').then(v=>{if(!sig.aborted){parcelZone=v;update();}});
    }
    update();
  }
  async function choose(pt,f,fit=true){
    if(!isPoint(pt)){el('status').textContent='No usable parcel location. Drop a pin.';return;}
    const sig=start();
    p=pt;parcel=null;label='';pointZone='';parcelZone='';height='';pending=true;started=new Date().toLocaleDateString('en-US');
    if(route.length){route=[];refreshRoute();}
    setDraw(false);
    el('status').textContent=f?'Confirm the outline and tap the exact site to refine the check.':'Finding the parcel…';
    el('location').textContent=coords(pt);
    el('fema').href='https://msc.fema.gov/portal/search?AddressQuery='+encodeURIComponent(coords(pt));
    map.set(p,[],route,fit);update();
    zones(pt,null,sig).catch(()=>'Needs review').then(v=>{if(!sig.aborted){pointZone=v;update();}});
    elevation(pt,sig).catch(()=>null).then(v=>{if(!sig.aborted){height=v==null?'Needs review':ft(v);update();}});
    if(f){pending=false;attach(f,sig,fit);return;}
    try{
      const data=await queryParcels(geometric(pt),sig);
      if(sig.aborted)return;
      pending=false;
      if(data.features?.length===1){el('status').textContent='Check the highlighted parcel.';attach(data.features[0],sig,false);}
      else {el('status').textContent='No single mapped parcel here. Try a pin farther inside the property.';update();}
    }catch{if(!sig.aborted){pending=false;el('status').textContent='Parcel service unavailable. Keep the pin for a manual check.';update();}}
  }
  async function search(){
    const value=el('search').value.trim(), match=value.match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
    if(match){choose([+match[2],+match[1]],null);return;}
    const where=searchFilter(el('county').value,value);
    if(!where){el('status').textContent='Enter at least three characters or use coordinates.';return;}
    const sig=start();
    p=null;parcel=null;label=value+', '+el('county').selectedOptions[0].text+' County, Arkansas';pending=false;parcelZone='';
    el('location').textContent='';el('fema').href='https://msc.fema.gov/portal/home';
    if(route.length){route=[];refreshRoute();}
    map.set(null,[],route);update();
    el('status').textContent='Searching county parcels…';
    try{
      const data=await queryParcels({where},sig);
      if(sig.aborted)return;
      const list=data.features||[];
      el('status').textContent=list.length?(data.exceededTransferLimit?'First ten results. Refine or choose a parcel.':'Choose the matching parcel.'):'No match. Try a shorter street name or a pin.';
      for(const f of list){
        const b=document.createElement('button');b.type='button';b.textContent=describe(f)||'Unlabeled parcel';
        b.onclick=()=>choose(parcelPin(f.geometry?.rings||[]),f);
        el('matches').append(b);
      }
    }catch{if(!sig.aborted)el('status').textContent='Parcel search unavailable. Drop a pin or request a manual check.';}
  }
  el('go').onclick=search;
  el('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search();}};
  el('plus').onclick=()=>map.zoom(1);el('minus').onclick=()=>map.zoom(-1);
  el('base').onclick=()=>{el('base').textContent=map.changeLayer()?'Topo':'Aerial';};
  el('pin').onclick=()=>setDraw(false);el('draw').onclick=()=>setDraw(true);
  el('undo').onclick=()=>{route.pop();refreshRoute();};el('clear').onclick=()=>{route=[];refreshRoute();};
  el('costs').oninput=update;
  if(el('use'))el('use').onchange=update;
  update();
  return ()=>{active=false;controller.abort();routeController.abort();map.dispose();root.remove();};
}
