import {dateRangeOptions,dateRangeStart} from './date-ranges.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const registry=new Map();let seq=0;
const colors=['#517d69','#b69a66','#6c97b0','#8b83ae','#b97470','#7eaa94'];
const number=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:4}):'—';
const format=(v,unit)=>!Number.isFinite(v)?'—':unit==='money'?number(v)+'元':unit==='number'?number(v):number(v*100)+(unit==='pp'?' pp':'%');
export function interactiveLine(series,{unit='percent',label='趋势图',zero=true}={}){
 const id='chart-'+(++seq);registry.set(id,{series:series.map((s,i)=>({...s,color:s.color||colors[i%colors.length],points:s.points.filter(p=>/^\d{4}-\d{2}-\d{2}$/.test(p.date)&&Number.isFinite(Date.parse(p.date))).sort((a,b)=>a.date.localeCompare(b.date))})),unit,label,zero});
 return `<figure class="interactive-chart" data-chart-id="${id}" aria-label="${esc(label)}"></figure>`;
}
function tidyAxis(lo,hi,unit){const scale=['money','number'].includes(unit)?1:100;lo*=scale;hi*=scale;const raw=(hi-lo)/4||1,mag=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(n=>n*mag).find(n=>n>=raw);const low=Math.floor(lo/step)*step,high=Math.ceil(hi/step)*step,ticks=[];for(let i=0;i<=Math.round((high-low)/step);i++)ticks.push(Number(((low+i*step)/scale).toPrecision(12)));return {lo:low/scale,hi:high/scale,ticks};}
const axisNumber=v=>Number(v.toPrecision(10)).toLocaleString('zh-CN',{maximumFractionDigits:8});
const axisLabel=(v,unit)=>unit==='money'?(Math.abs(v)>=10000?axisNumber(v/10000)+'万':axisNumber(v)+'元'):unit==='number'?axisNumber(v):axisNumber(v*100)+(unit==='pp'?' pp':'%');
function mount(el,data){
 el.dataset.ready='1';const allDates=[...new Set(data.series.flatMap(s=>s.points.filter(p=>Number.isFinite(p.value)).map(p=>p.date)))].sort();if(allDates.length<2){el.textContent='此区间数据不足，无法绘图。';return;}
 const hidden=new Set();let start=allDates[0],end=allDates.at(-1),drag=null;
 const toolbar=document.createElement('div');toolbar.className='interactive-tools';toolbar.innerHTML=`<strong>${esc(data.label)}</strong><label>区间 <select class="chart-preset" aria-label="${esc(data.label)}图表区间"><option value="">自定义</option>${dateRangeOptions}</select></label><label>从 <input type="date" class="chart-from" aria-label="${esc(data.label)}图表起始日" value="${start}" min="${start}" max="${end}"></label><label>至 <input type="date" class="chart-to" aria-label="${esc(data.label)}图表截止日" value="${end}" min="${start}" max="${end}"></label><button type="button" data-chart-do="zoom">放大区间</button><button type="button" data-chart-do="reset">重置区间</button><button type="button" data-chart-do="export">导出SVG</button>`;
 const legend=document.createElement('div');legend.className='interactive-legend';legend.innerHTML=data.series.map((s,i)=>`<button type="button" data-series="${i}" aria-pressed="true"><i style="background:${s.color}"></i>${esc(s.name)}</button>`).join('');
 const viewport=document.createElement('div'),tip=document.createElement('div');tip.className='interactive-tip';tip.setAttribute('role','status');tip.textContent='移动查看同日数据；拖动图表可框选日期。';el.append(toolbar,legend,viewport,tip);
 const from=toolbar.querySelector('.chart-from'),to=toolbar.querySelector('.chart-to');let svg,x,dates;
 function draw(){
  const active=data.series.filter((s,i)=>!hidden.has(i)),values=active.flatMap(s=>s.points.filter(p=>p.date>=start&&p.date<=end&&Number.isFinite(p.value)).map(p=>p.value));dates=allDates.filter(d=>d>=start&&d<=end);
  if(!values.length||dates.length<2){viewport.innerHTML='<p>当前区间或可见曲线数据不足，请重置区间或打开图例。</p>';svg=null;return;}
  let lo=Math.min(...values),hi=Math.max(...values);if(data.zero){lo=Math.min(0,lo);hi=Math.max(0,hi);}const pad=Math.max((hi-lo)*.1,data.unit==='money'?1:.005);lo= data.zero&&lo===0?0:lo-pad;hi=data.zero&&hi===0?0:hi+pad;if(lo===hi)hi=lo+pad;const axis=tidyAxis(lo,hi,data.unit);lo=axis.lo;hi=axis.hi;
  const first=Date.parse(start),last=Date.parse(end),w=920,h=340,l=85,r=20,t=45,b=35;x=date=>l+(Date.parse(date)-first)/(last-first||1)*(w-l-r);const y=v=>t+(hi-v)/(hi-lo)*(h-t-b);
  const path=ps=>{let out='',gap=true;for(const p of ps.filter(p=>p.date>=start&&p.date<=end)){if(!Number.isFinite(p.value)){gap=true;continue;}out+=(gap?'M':'L')+x(p.date)+','+y(p.value)+' ';gap=false;}return out;};
  viewport.innerHTML=`<svg xmlns="http://www.w3.org/2000/svg" class="chart pf-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(data.label)}"><rect width="920" height="340" fill="white"/><text x="85" y="20" style="font:13px sans-serif;fill:#365c48">${esc(data.label)} · ${esc(start)} 至 ${esc(end)}</text>${axis.ticks.map(v=>{return `<line x1="${l}" x2="${w-r}" y1="${y(v)}" y2="${y(v)}" stroke="#e5ebe3"/><text x="${l-8}" y="${y(v)+4}" text-anchor="end" style="font:10px sans-serif;fill:#7a8977">${esc(axisLabel(v,data.unit))}</text>`;}).join('')}${active.map(s=>`<path d="${path(s.points)}" stroke="${s.color}" stroke-width="2" ${s.dashed?'stroke-dasharray="6 4"':''} fill="none"/>`).join('')}<text x="${l}" y="330" style="font:10px sans-serif;fill:#7a8977">${start}</text><text x="900" y="330" text-anchor="end" style="font:10px sans-serif;fill:#7a8977">${end}</text><line class="chart-crosshair" x1="0" x2="0" y1="45" y2="305" stroke="#7b8e7a" stroke-dasharray="4 4" visibility="hidden"/></svg>`;
  svg=viewport.querySelector('svg');svg.style.touchAction='pan-y';svg.style.userSelect='none';
  for(const s of active){const ps=s.points.filter(p=>p.date>=start&&p.date<=end&&Number.isFinite(p.value));if(ps.length===1){const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');dot.setAttribute('cx',x(ps[0].date));dot.setAttribute('cy',y(ps[0].value));dot.setAttribute('r','5');dot.setAttribute('fill',s.color);svg.append(dot);}}
  const at=e=>{const box=svg.getBoundingClientRect(),px=(e.clientX-box.left)/box.width*920,ms=first+Math.max(0,Math.min(1,(px-l)/(w-l-r)))*(last-first);return dates.reduce((a,d)=>Math.abs(Date.parse(d)-ms)<Math.abs(Date.parse(a)-ms)?d:a,dates[0]);};
  svg.addEventListener('pointermove',e=>{const d=at(e),line=svg.querySelector('.chart-crosshair');line.setAttribute('x1',x(d));line.setAttribute('x2',x(d));line.setAttribute('visibility','visible');tip.textContent=d+' ｜ '+data.series.flatMap((s,i)=>hidden.has(i)?[]:[s.name+'：'+format(s.points.find(p=>p.date===d)?.value,data.unit)]).join(' ｜ ');});
  svg.addEventListener('pointerleave',()=>svg?.querySelector('.chart-crosshair')?.setAttribute('visibility','hidden'));
  svg.addEventListener('pointerdown',e=>{if(e.button!==0)return;drag={date:at(e),x:e.clientX};svg.setPointerCapture(e.pointerId);});
  svg.addEventListener('pointercancel',()=>drag=null);
  svg.addEventListener('pointerup',e=>{if(!drag)return;const a=drag.date,b=at(e),distance=Math.abs(e.clientX-drag.x);drag=null;if(distance<12||a===b)return;[start,end]=[a,b].sort();preset.value='';sync();draw();});
 }
 const sync=()=>{from.value=start;to.value=end;tip.textContent='移动查看同日数据；拖动图表可框选日期。';};
 const preset=toolbar.querySelector('.chart-preset');
 toolbar.addEventListener('change',e=>{
  if(e.target===preset){
   if(!preset.value)return;
   end=allDates.at(-1);
   const requested=dateRangeStart(end,preset.value);
   start=requested>allDates[0]?requested:allDates[0];
   sync();draw();return;
  }
  preset.value='';
  if(!from.value||!to.value||from.value>=to.value||from.value<allDates[0]||to.value>allDates.at(-1)){sync();tip.textContent='请选择数据范围内、起始日早于截止日的区间。';return;}start=from.value;end=to.value;draw();});
 legend.addEventListener('click',e=>{const btn=e.target.closest('[data-series]');if(!btn)return;const i=Number(btn.dataset.series);hidden.has(i)?hidden.delete(i):hidden.add(i);btn.setAttribute('aria-pressed',String(!hidden.has(i)));draw();});
 toolbar.addEventListener('click',e=>{const action=e.target.dataset.chartDo;if(action==='reset'){preset.value='';start=allDates[0];end=allDates.at(-1);sync();draw();}else if(action==='zoom'){if(dates.length<4){tip.textContent='可用点太少，无法继续放大。';return;}preset.value='';start=dates[Math.floor(dates.length*.25)];end=dates[Math.ceil((dates.length-1)*.75)];sync();draw();}else if(action==='export'&&svg){const copy=svg.cloneNode(true);copy.querySelector('.chart-crosshair')?.remove();const note=document.createElementNS('http://www.w3.org/2000/svg','text');note.setAttribute('x','85');note.setAttribute('y','36');note.setAttribute('style','font:9px sans-serif;fill:#777');note.textContent=data.series.filter((s,i)=>!hidden.has(i)).map(s=>s.name).join(' / ');copy.append(note);const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=data.label.replace(/[\\/:*?"<>|]/g,'_')+'.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}});
 draw();
}
let scheduled=false;function scan(){if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;document.querySelectorAll('.interactive-chart:not([data-ready])').forEach(el=>{const data=registry.get(el.dataset.chartId);if(data){data.mounted=true;mount(el,data);}});for(const id of registry.keys())if(registry.get(id).mounted&&!document.querySelector('[data-chart-id="'+id+'"]'))registry.delete(id);});}
new MutationObserver(scan).observe(document.documentElement,{childList:true,subtree:true});
