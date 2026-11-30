const products=[{name:'示例 · 远山指数增强',strategy:'指数增强',rate:.0024,phase:0},{name:'示例 · 松风多策略',strategy:'期货',rate:.0012,phase:2},{name:'示例 · 星河股票精选',strategy:'股票',rate:.0018,phase:4}];
const histories=products.map(p=>Array.from({length:53},(_,i)=>1+p.rate*i+.018*Math.sin(i*.48+p.phase)-.018*Math.sin(p.phase)));
function render(){
 const count=Number(document.querySelector('#period').value),series=histories.map(h=>h.slice(-count-1));
 const portfolio=series[0].map((_,i)=>series.reduce((s,h)=>s+h[i]/h[0],0)/series.length);
 const low=Math.floor((Math.min(...portfolio)-.01)*100)/100,high=Math.ceil((Math.max(...portfolio)+.01)*100)/100;
 const x=i=>65+i/count*800,y=v=>245-(v-low)/(high-low)*205;
 const ticks=Array.from({length:5},(_,i)=>low+(high-low)*i/4);
 const grid=ticks.map(v=>`<line x1="65" x2="865" y1="${y(v)}" y2="${y(v)}" stroke="#e9ede5"/><text x="55" y="${y(v)+4}" text-anchor="end" font-size="11" fill="#879480">${v.toFixed(2)}</text>`).join('');
 const path=portfolio.map((v,i)=>(i?'L':'M')+x(i)+','+y(v)).join(' ');
 document.querySelector('#chart').innerHTML=`<svg viewBox="0 0 920 290" role="img" aria-label="虚构组合净值曲线">${grid}<path d="${path}" fill="none" stroke="#517d69" stroke-width="3"/><text x="65" y="275" font-size="11" fill="#879480">区间起点</text><text x="865" y="275" text-anchor="end" font-size="11" fill="#879480">模拟期末</text></svg>`;
 document.querySelector('#nav').textContent=portfolio.at(-1).toFixed(4);
 document.querySelector('#return').textContent=((portfolio.at(-1)-1)*100).toFixed(2)+'%';
 document.querySelector('#rows').innerHTML=products.map((p,i)=>`<tr><td>${p.name}</td><td>${p.strategy}</td><td>${series[i].at(-1).toFixed(4)}</td><td>${((series[i].at(-1)/series[i][0]-1)*100).toFixed(2)}%</td></tr>`).join('');
}
document.querySelector('#period').addEventListener('change',render);render();
