
const $=id=>document.getElementById(id);
let dataCache=null,currentView='geral',activeFront='',compareMetric='tons';
let compareSort={key:'QT_REALIZADO',dir:-1};
let expandedCompareOC=null;
let trackingFilter='all';
let trackingSort={key:'PRIORIDADE',dir:1};
function selectedViews(){return activeFront?(dataCache?.views_por_frente?.[activeFront]||null):(dataCache?.views||null)}
function selectedDetails(){const rows=dataCache?.detalhes||[];return activeFront?rows.filter(r=>normalizeChatCode(r.CD_FREN_TRAN)===activeFront):rows}
function populateFrontFilter(codes){const select=$('frontFilter');if(!select)return;const list=[...new Set((codes||[]).map(x=>String(x)))].sort((a,b)=>Number(a)-Number(b)||a.localeCompare(b,'pt-BR',{numeric:true}));if(activeFront&&!list.includes(activeFront))activeFront='';select.innerHTML='<option value="">Todas as frentes</option>'+list.map(code=>`<option value="${esc(code)}">Frente ${esc(integerCode(code))}</option>`).join('');select.value=activeFront;}
const sortState={front:{key:'FRENTE',dir:1},farm:{key:'FAZENDA',dir:1},details:{key:'NO_QUEIMA',dir:1}};
const fmt=v=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(Number(v||0));
const fmt0=v=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:0}).format(Number(v||0));
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function iso(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function today(){return new Date()}
function setDefaultDates(){$('start').value='2026-03-01';$('end').value=iso(today())}
function systemName(v){let n=String(v??'').trim();if(n==='3'||n==='3.0')return 'Cana crua';if(n==='4'||n==='4.0')return 'Cana queimada';return n||'Não informado'}
function integerCode(v){if(v===null||v===undefined||v==='')return '—';let n=Number(String(v).replace(',','.'));return Number.isFinite(n)&&Number.isInteger(n)?String(n):String(v)}
function integerTextInInsight(text){return String(text??'').replace(/(Frente\s+)(-?\d+)\.0+\b/gi,'$1$2').replace(/(frente\s+)(-?\d+)\.0+\b/g,'$1$2')}
function setConn(ok,msg){$('dot').className='dot '+(ok?'on':'off');$('conn').textContent=msg}
function notify(t){$('toast').textContent=t;$('toast').style.display='block';clearTimeout(window.__toast);window.__toast=setTimeout(()=>$('toast').style.display='none',3400)}
function fail(msg){$('error').style.display='block';$('error').textContent='Falha na consulta Oracle:\n'+msg}
function dateText(v){if(!v)return '—';let s=String(v).replace('T',' ');return s.length>=10?s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4):s}
let monthlyDrill={level:'month',month:null,front:null};
function monthlyRows(){
 const rows=selectedDetails();
 if(currentView==='geral')return rows;
 const status=dataCache?.status_por_oc||{};
 const desired=currentView==='abertas'?'aberta':'encerrada';
 return rows.filter(r=>status[String(r.NO_QUEIMA)]===desired);
}
function uniqueCount(rows){return new Set(rows.map(r=>normalizeChatCode(r.NO_QUEIMA)).filter(Boolean)).size}
function groupMonthlyRows(rows,keyFn,labelFn){
 const groups=new Map();
 rows.forEach(r=>{const raw=keyFn(r);if(raw===null||raw===undefined||raw==='')return;const key=String(raw);if(!groups.has(key))groups.set(key,{key,label:labelFn?labelFn(r,key):key,orders:new Set()});const no=normalizeChatCode(r.NO_QUEIMA);if(no)groups.get(key).orders.add(no)});
 return [...groups.values()].map(x=>({key:x.key,label:x.label,value:x.orders.size}));
}
function monthlyViewLabel(){
 if(currentView==='abertas')return 'Ordens de Corte Abertas';
 if(currentView==='encerradas')return 'Ordens de Corte Encerradas';
 return 'Ordens de Corte';
}
function renderMonthly(){
 const host=$('monthly');if(!dataCache){host.className='empty';host.textContent='Aguardando consulta Oracle...';return}
 const rows=monthlyRows();let level=monthlyDrill.level||'month';let items=[],title=`${monthlyViewLabel()} Por Mês`,hint='Clique em um mês para detalhar por frente.';
 if(level==='month'){
  items=groupMonthlyRows(rows,r=>{const d=chatDate(r.DT_QUEIMA);return d?d.slice(0,7):null},(r,k)=>k.slice(5,7)+'/'+k.slice(0,4)).sort((a,b)=>a.key.localeCompare(b.key));
 }else if(level==='front'){
  const inMonth=rows.filter(r=>chatDate(r.DT_QUEIMA)?.slice(0,7)===monthlyDrill.month);
  items=groupMonthlyRows(inMonth,r=>integerCode(r.CD_FREN_TRAN),(r,k)=>`Frente ${integerCode(k)}`).sort((a,b)=>Number(a.key)-Number(b.key));
  title=`Frentes · ${monthlyViewLabel().toLocaleLowerCase('pt-BR')} · ${monthlyDrill.month.slice(5,7)}/${monthlyDrill.month.slice(0,4)}`;hint='Clique em uma frente para ver as fazendas.';
 }else{
  const inScope=rows.filter(r=>chatDate(r.DT_QUEIMA)?.slice(0,7)===monthlyDrill.month&&String(integerCode(r.CD_FREN_TRAN))===String(monthlyDrill.front));
  items=groupMonthlyRows(inScope,r=>integerCode(r.CD_UPNIVEL1),(r,k)=>`Fazenda ${integerCode(k)}`).sort((a,b)=>Number(a.key)-Number(b.key));
  title=`Fazendas · Frente ${integerCode(monthlyDrill.front)}`;hint='Clique em uma fazenda para abrir seu detalhamento.';
 }
 const sectionTitle=$('monthlySectionTitle');if(sectionTitle)sectionTitle.textContent=title;
 if(!items.length){host.className='';host.innerHTML='<div class="monthly-drill-head"><div class="monthly-crumbs"><button type="button" data-month-level="month" class="active">Meses</button></div><button type="button" class="monthly-back" id="monthlyBack" disabled>Voltar</button></div><div class="empty">Sem registros neste nível.</div>';return}
 const crumbs=[`<button type="button" data-month-level="month" class="${level==='month'?'active':''}">Meses</button>`];
 if(monthlyDrill.month)crumbs.push(`<span>›</span><button type="button" data-month-level="front" class="${level==='front'?'active':''}">${monthlyDrill.month.slice(5,7)}/${monthlyDrill.month.slice(0,4)}</button>`);
 if(monthlyDrill.front!==null&&monthlyDrill.front!==undefined)crumbs.push(`<span>›</span><button type="button" data-month-level="farm" class="${level==='farm'?'active':''}">Frente ${integerCode(monthlyDrill.front)}</button>`);
 let head=`<div class="monthly-drill-head"><div class="monthly-crumbs">${crumbs.join('')}</div><button type="button" class="monthly-back" id="monthlyBack" ${level==='month'?'disabled':''}>← Voltar</button></div>`;
 host.className='';
 if(level==='month'){
  let w=760,h=285,l=48,r=12,t=32,b=45,pw=w-l-r,ph=h-t-b,max=Math.max(1,...items.map(x=>x.value)),step=pw/items.length,bw=Math.min(42,step*.62),svg='';
  for(let i=0;i<4;i++){let y=t+ph*i/3,v=Math.round(max*(1-i/3));svg+=`<line class="gridline" x1="${l}" y1="${y}" x2="${w-r}" y2="${y}"/><text class="axis" x="${l-8}" y="${y+3}" text-anchor="end">${fmt(v)}</text>`}
  items.forEach((x,i)=>{let bh=x.value/max*(ph-3),xx=l+i*step+(step-bw)/2,yy=t+ph-bh;svg+=`<g class="monthly-click" data-month-key="${esc(x.key)}" role="button" tabindex="0" aria-label="Detalhar ${esc(x.label)}"><rect class="bar" x="${xx}" y="${yy}" width="${bw}" height="${bh}" rx="5"/><text x="${xx+bw/2}" y="${Math.max(14,yy-8)}" text-anchor="middle" font-size="10" font-weight="800" fill="#145b2b">${fmt(x.value)}</text><text class="axis" x="${xx+bw/2}" y="${h-14}" text-anchor="middle">${esc(x.label)}</text><title>${esc(x.label)}: ${fmt(x.value)} OCs. Clique para ver frentes.</title></g>`});
  host.innerHTML=head+`<div class="monthly-chart-hint">${hint}</div><svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">${svg}</svg>`;
 }else{
  const max=Math.max(1,...items.map(x=>x.value));
  const list=items.map(x=>`<button type="button" class="monthly-drill-row" data-${level==='front'?'front-key':'farm-key'}="${esc(x.key)}"><span class="monthly-drill-label">${esc(x.label)}</span><span class="monthly-drill-track"><span class="monthly-drill-fill" style="display:block;width:${(x.value/max*100).toFixed(1)}%"></span></span><span class="monthly-drill-value">${fmt(x.value)} OCs</span></button>`).join('');
  host.innerHTML=head+`<div class="monthly-chart-hint">${hint}</div><div class="monthly-drill-list">${list}</div>`;
 }
 host.querySelectorAll('[data-month-level]').forEach(b=>b.addEventListener('click',()=>{const target=b.dataset.monthLevel;if(target==='month')monthlyDrill={level:'month',month:null,front:null};else if(target==='front')monthlyDrill={level:'front',month:monthlyDrill.month,front:null};renderMonthly()}));
 const back=$('monthlyBack');if(back)back.addEventListener('click',()=>{if(level==='farm')monthlyDrill={level:'front',month:monthlyDrill.month,front:null};else monthlyDrill={level:'month',month:null,front:null};renderMonthly()});
 host.querySelectorAll('[data-month-key]').forEach(el=>{const go=()=>{monthlyDrill={level:'front',month:el.dataset.monthKey,front:null};renderMonthly()};el.addEventListener('click',go);el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}})});
 host.querySelectorAll('[data-front-key]').forEach(el=>el.addEventListener('click',()=>{monthlyDrill={level:'farm',month:monthlyDrill.month,front:el.dataset.frontKey};renderMonthly()}));
 host.querySelectorAll('[data-farm-key]').forEach(el=>el.addEventListener('click',()=>{$('searchType').value='fazenda';$('search').value=el.dataset.farmKey;$('search').placeholder='Digite o código da fazenda...';renderDetails();const sec=$('search').closest('section');if(sec)sec.scrollIntoView({behavior:'smooth',block:'start'})}));
}
const palette=['#21883c','#76c85d','#d5a13b','#3d9e75','#9bbf56','#a7bcad'];
function renderDonut(rows){let total=rows.reduce((a,x)=>a+x.ORDENS,0),circ=2*Math.PI*65,offset=0,svg=`<circle cx="100" cy="100" r="65" fill="none" stroke="#edf5e9" stroke-width="24"/>`,leg='';rows.forEach((x,i)=>{let dash=total?x.ORDENS/total*circ:0;let color=x.SITUACAO==='Em aberto'?'#d49a2e':'#2c9649';svg+=`<circle cx="100" cy="100" r="65" fill="none" stroke="${color}" stroke-width="24" stroke-dasharray="${dash} ${circ-dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 100 100)"/>`;offset+=dash;leg+=`<div class="leg"><span class="swatch" style="background:${color}"></span><span>${esc(x.SITUACAO)}</span><strong>${fmt(x.ORDENS)}</strong></div>`});svg+=`<text x="100" y="96" text-anchor="middle" font-size="22" font-weight="900" fill="#145b2b">${fmt(total)}</text><text x="100" y="114" text-anchor="middle" font-size="10" fill="#66816d">ordens</text>`;$('statusDonut').innerHTML=svg;$('statusLegend').innerHTML=leg||'<span class="note">Sem classificação no período.</span>'}
function renderSystemMini(rows){const host=$('systems');if(!host)return;if(!rows?.length){host.innerHTML='<div class="empty">Sem dados no período.</div>';return}const data=[...rows].sort((a,b)=>Number(a.SISTEMA)-Number(b.SISTEMA));const max=Math.max(1,...data.map(x=>Number(x.ORDENS||0)));host.className='system-mini-grid';host.innerHTML=data.map(x=>{const name=systemName(x.SISTEMA),val=Number(x.ORDENS||0),pct=Math.max(0,Math.min(100,val/max*100));return `<div class="system-mini"><div class="system-mini-name">${esc(name)}</div><div class="system-mini-track"><div class="system-mini-fill" style="width:${pct.toFixed(1)}%"></div></div><div class="system-mini-value">${fmt(val)} OCs</div></div>`}).join('')}
function renderSystemInsights(rows){
 const host=$('systemInsights');if(!host)return;
 const data=Array.isArray(rows)?[...rows]:[];
 if(!data.length){host.innerHTML='<div class="system-insight empty-system">Sem indicadores adicionais para o período.</div>';return}
 data.sort((a,b)=>Number(a.SISTEMA)-Number(b.SISTEMA));
 host.innerHTML=data.map(x=>{
   const name=systemName(x.SISTEMA);
   const tch=x.TCH_MEDIO==null?'—':fmt(x.TCH_MEDIO);
   return `<div class="system-insight">
     <div class="si-head"><span class="si-dot"></span><span class="si-name">${esc(name)}</span><strong class="si-main">${fmt(x.ORDENS)} OCs</strong></div>
     <div class="si-metrics">
       <div><small>Estimativa</small><b>${fmt(x.QT_ESTIM)} t</b></div>
       <div><small>Área</small><b>${fmt(x.QT_AREA)} ha</b></div>
       <div><small>TCH médio</small><b>${tch}</b></div>
     </div>
   </div>`
 }).join('');
}
function renderBars(id,rows,labelKey='CODIGO',valueKey='REGISTROS',maxItems=12){let el=$(id);if(!el)return;if(!rows?.length){el.innerHTML='<div class="empty">Sem dados neste período.</div>';return}let data=rows.slice(0,maxItems),max=Math.max(1,...data.map(x=>Number(x[valueKey]||0)));el.innerHTML=data.map(x=>{let label=labelKey==='SISTEMA'?systemName(x[labelKey]):labelKey==='FRENTE'?`Frente ${integerCode(x[labelKey])}`:x[labelKey];return `<div class="barrow"><div class="barlabel" title="${esc(label)}">${esc(label)}</div><div class="track"><div class="fill" style="width:${(Number(x[valueKey]||0)/max*100).toFixed(1)}%"></div></div><div class="barval">${fmt(x[valueKey])}</div></div>`}).join('')}
function sortedRows(rows,table){const cfg=sortState[table];return [...(rows||[])].sort((a,b)=>{let av=a[cfg.key],bv=b[cfg.key];if(table==='details'&&cfg.key==='STATUS_OC'){av=dataCache?.status_por_oc?.[String(a.NO_QUEIMA)]||'';bv=dataCache?.status_por_oc?.[String(b.NO_QUEIMA)]||''}let an=Number(av),bn=Number(bv),numeric=av!==null&&av!==''&&bv!==null&&bv!==''&&Number.isFinite(an)&&Number.isFinite(bn);let cmp=numeric?an-bn:String(av??'').localeCompare(String(bv??''),'pt-BR',{numeric:true,sensitivity:'base'});return cmp*cfg.dir})}
function updateSortHeaders(){document.querySelectorAll('th.sortable').forEach(th=>{let cfg=sortState[th.dataset.table];th.classList.toggle('sorted-asc',!!cfg&&cfg.key===th.dataset.key&&cfg.dir===1);th.classList.toggle('sorted-desc',!!cfg&&cfg.key===th.dataset.key&&cfg.dir===-1)})}
function renderInsights(rows){$('insights').innerHTML=rows?.length?rows.map(x=>`<article class="insight ${x.tipo==='atencao'?'attencao':''}"><div class="tag">${x.tipo==='atencao'?'Ponto de atenção':'Leitura dos dados'}</div><h3>${esc(x.titulo)}</h3><p>${esc(integerTextInInsight(x.texto))}</p></article>`).join(''):'<div class="empty">Não há observações para esta seleção.</div>'}
function renderSummaryTables(v){let fronts=sortedRows(v.frentes,'front');$('frontRows').innerHTML=fronts.length?fronts.map(x=>{let c=x.TIPO_FRENTE==='Própria'?'':' '+(x.TIPO_FRENTE==='Terceiro'?'third':'other');return `<tr><td><span class="group-pill${c}">${esc(x.TIPO_FRENTE)}</span></td><td><strong>${esc(integerCode(x.FRENTE))}</strong></td><td>${fmt(x.ORDENS)}</td><td>${fmt(x.QT_ESTIM)}</td><td>${fmt(x.QT_AREA)}</td><td>${x.QT_TCH_MEDIA==null?'—':fmt(x.QT_TCH_MEDIA)}</td></tr>`}).join(''):'<tr><td colspan="6">Sem dados.</td></tr>';let farms=sortedRows(v.fazendas,'farm');$('farmRows').innerHTML=farms.length?farms.map(x=>`<tr><td><strong>${esc(x.FAZENDA)}</strong></td><td>${fmt(x.ORDENS)}</td><td>${fmt(x.QT_ESTIM)}</td><td>${fmt(x.QT_AREA)}</td></tr>`).join(''):'<tr><td colspan="4">Sem dados.</td></tr>'}
function renderDetails(){let q=$('search').value.trim(),kind=$('searchType')?.value||'oc',rows=selectedDetails(),statusByNo=dataCache?.status_por_oc||{};if(currentView!=='geral'){const desired=currentView==='abertas'?'aberta':'encerrada';rows=rows.filter(r=>statusByNo[String(r.NO_QUEIMA)]===desired);}if(q){const target=normalizeChatCode(q);if(kind==='fazenda')rows=rows.filter(r=>normalizeChatCode(r.CD_UPNIVEL1)===target);else rows=rows.filter(r=>normalizeChatCode(r.NO_QUEIMA)===target)}rows=sortedRows(rows,'details');$('details').innerHTML=rows.length?rows.map(r=>{let status=statusByNo[String(r.NO_QUEIMA)]||'aberta';let cells=[integerCode(r.NO_QUEIMA),systemName(r.CD_SIST_COLH),`Frente ${integerCode(r.CD_FREN_TRAN)}`,dateText(r.DT_QUEIMA),status==='encerrada'?'<span class="pill green">Encerrada</span>':'<span class="pill amber">Em aberto</span>',r.FG_SITUACAO,dateText(r.DT_FECHAMENTO),integerCode(r.CD_UPNIVEL1),integerCode(r.CD_UPNIVEL2),integerCode(r.CD_UPNIVEL3),r.QT_ESTIM,r.QT_AREA,r.FG_PARC_TOT,r.QT_TCH];return '<tr>'+cells.map((value,i)=>{if(i===0)value='<strong>'+esc(value)+'</strong>';else if(i!==4)value=esc(value);return `<td>${value}</td>`}).join('')+'</tr>'}).join(''):'<tr><td colspan="14">Nenhuma Ordem de Corte encontrada para esta pesquisa.</td></tr>'}
function activeDetailsForView(){
 const all=selectedDetails();if(currentView==='geral')return all;
 const desired=currentView==='abertas'?'aberta':'encerrada',status=dataCache?.status_por_oc||{};
 return all.filter(r=>status[String(r.NO_QUEIMA)]===desired);
}
function renderFrontGroupTotal(targetId,frontRows,groupLabel){
 const el=$(targetId);if(!el||!frontRows.length)return;
 const frontCodes=new Set(frontRows.map(x=>normalizeChatCode(x.FRENTE)));
 const details=activeDetailsForView().filter(r=>frontCodes.has(normalizeChatCode(r.CD_FREN_TRAN)));
 const orders=new Set(details.map(r=>normalizeChatCode(r.NO_QUEIMA)).filter(Boolean));
 const tons=details.reduce((sum,r)=>sum+Number(r.QT_ESTIM||0),0);
 const area=details.reduce((sum,r)=>sum+Number(r.QT_AREA||0),0);
 el.insertAdjacentHTML('beforeend',`<div class="front-group-total"><div class="fg-total-label">Geral</div><div class="fg-total-metrics"><span><small>Ordens de Corte</small><b>${fmt(orders.size)}</b></span><span><small>Estimativa total</small><b>${fmt(tons)} t</b></span><span><small>Área total</small><b>${fmt(area)} ha</b></span></div></div>`);
}
function renderFrontGroups(rows){
 const byOrderCount=(a,b)=>Number(b.ORDENS||0)-Number(a.ORDENS||0)||Number(a.FRENTE||0)-Number(b.FRENTE||0);
 const own=rows.filter(x=>x.TIPO_FRENTE==='Própria').sort(byOrderCount),third=rows.filter(x=>x.TIPO_FRENTE==='Terceiro').sort(byOrderCount),other=rows.filter(x=>x.TIPO_FRENTE==='Não classificada').sort(byOrderCount);
 renderBars('frontOwn',own,'FRENTE','ORDENS',50);renderFrontGroupTotal('frontOwn',own,'Próprias');
 renderBars('frontThird',third,'FRENTE','ORDENS',50);renderFrontGroupTotal('frontThird',third,'Terceiros');
 $('frontOtherWrap').style.display=other.length?'block':'none';if(other.length){renderBars('frontOther',other,'FRENTE','ORDENS',50);renderFrontGroupTotal('frontOther',other,'Outras');}
}
function renderTicker(v){const msgs=[];if(v.kpis)msgs.push(`${fmt(v.kpis.ORDENS)} ordens no período`,`${fmt(v.kpis.ORDENS_ABERTAS)} em aberto`,`${fmt(v.kpis.ORDENS_ENCERRADAS)} encerradas`,`${fmt(v.kpis.AREA_TOTAL)} ha de área`,`${fmt(v.kpis.ESTIMATIVA_TOTAL)} t estimadas`);(v.insights||[]).forEach(x=>msgs.push(`${x.titulo}: ${integerTextInInsight(x.texto)}`));if(!msgs.length)msgs.push('Aguardando informações da operação');const seq=[...msgs,...msgs];$('tickerTrack').innerHTML=seq.map(x=>`<span class="ticker-item">${esc(x)}</span>`).join('')}
let farmMap=null, farmMarkerLayer=null, farmMapReady=false, farmLocationRows=[];
function loadFarmLocations(){return fetch('/fazendas.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw new Error('Não foi possível carregar o cadastro de coordenadas.');return r.json()})}
function normalizeMapCode(v){return String(v??'').trim().replace(/\.0+$/,'').replace(/\s+/g,'')}
function farmType(code){
 const n=Number(normalizeMapCode(code));
 if(Number.isInteger(n)&&n>=1000&&n<=1999)return 'Própria';
 if(Number.isInteger(n)&&n>=2000&&n<=3999)return 'Terceira';
 return 'Outro código';
}
function farmMetricTip(p,stats){
 const ord=Number(stats?.ORDENS||0),op=Number(stats?.ORDENS_ABERTAS||0),cl=Number(stats?.ORDENS_ENCERRADAS||0);
 const area=stats?fmt(stats.QT_AREA)+' ha':'—',ton=stats?fmt(stats.QT_ESTIM)+' t':'—',tch=stats&&stats.QT_TCH_MEDIA!=null?fmt(stats.QT_TCH_MEDIA):'—';
 const type=farmType(p.code),typeClass=type==='Terceira'?' third':'';
 const row=(label,value,extra='')=>`<div class="farm-tip-row${extra}"><span>${label}:</span><b>${value}</b></div>`;
 return `<div class="farm-tip"><div class="farm-tip-title">${esc(p.name)}</div><div class="farm-tip-type${typeClass}">${type==='Outro código'?'Não classificada':`Fazenda ${type.toLocaleLowerCase('pt-BR')}`}</div><div class="farm-tip-code">Código: <b>${esc(normalizeMapCode(p.code))}</b></div><div class="farm-tip-grid">${row('Ordens de Corte',fmt(ord))}${row('Em aberto',fmt(op))}${row('Encerradas',fmt(cl))}${row('Área total',area)}${row('Tonelada estimada',ton,' total')}${row('TCH médio',tch)}</div></div>`;
}
function renderFarmMap(){
 const host=$('farmMap'); if(!host)return;
 if(!window.L||!L.markerClusterGroup){$('farmMapStatus').textContent='Bibliotecas do mapa não carregaram. Verifique a conexão com a internet.';return}
 if(!farmMap){
  farmMap=L.map(host,{scrollWheelZoom:true}).setView([-18.76,-48.70],9);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(farmMap);
  farmMarkerLayer=L.markerClusterGroup({showCoverageOnHover:false,spiderfyOnMaxZoom:true,maxClusterRadius:38,zoomToBoundsOnClick:true});
  farmMap.addLayer(farmMarkerLayer);farmMapReady=true;
  setTimeout(()=>farmMap.invalidateSize(),250);
 }
 const q=normalizeMapCode($('farmMapSearch')?.value||'');
 const farmRows=selectedViews()?.[currentView]?.fazendas||[];
 const farmsByCode=new Map(farmRows.map(f=>[normalizeMapCode(f.FAZENDA),f]));
 // Exibe somente fazendas que possuem pelo menos uma OC no recorte selecionado.
 // O vínculo é feito pelo código CD_UPNIVEL1, não pelo nome da fazenda.
 const selected=farmLocationRows.filter(p=>{
  const code=normalizeMapCode(p.code);
  const stats=farmsByCode.get(code);
  const hasOrders=Number(stats?.ORDENS||0)>0;
  const matchesSearch=!q||code.includes(q);
  return hasOrders&&matchesSearch;
 });
 const maxTon=Math.max(1,...selected.map(p=>Number(farmsByCode.get(normalizeMapCode(p.code))?.QT_ESTIM||0)));
 farmMarkerLayer.clearLayers();
 const bounds=[];
 selected.forEach(p=>{
  const code=normalizeMapCode(p.code),stats=farmsByCode.get(code),type=farmType(code);
  const tonnes=Number(stats?.QT_ESTIM||0);
  const ratio=maxTon>0?Math.sqrt(Math.max(0,tonnes)/maxTon):0;
  const size=stats&&tonnes>0?Math.round(12+24*ratio):10;
  // A cor identifica o tipo de propriedade; o tamanho continua representando toneladas estimadas.
  const color=type==='Própria'?'#9bd84b':type==='Terceira'?'#064b38':'#8c9b91';
  const icon=L.divIcon({className:'',html:`<div class="farm-marker-bubble" style="width:${size}px;height:${size}px;background:${color}"></div>`,iconSize:[size,size],iconAnchor:[size/2,size/2]});
  const marker=L.marker([p.lat,p.lon],{icon});
  const tip=farmMetricTip(p,stats);
  marker.bindTooltip(tip,{direction:'top',sticky:true,opacity:.99,className:'farm-tooltip'});
  marker.bindPopup(tip,{maxWidth:320,className:'farm-popup'});
  marker.on('click',()=>{
    $('searchType').value='fazenda';$('search').value=code;
    $('search').placeholder='Digite o código da fazenda...';renderDetails();
    const detailSection=$('search').closest('section');if(detailSection)detailSection.scrollIntoView({behavior:'smooth',block:'start'});
  });
  farmMarkerLayer.addLayer(marker);bounds.push([p.lat,p.lon]);
 });
 const period=dataCache?.periodo;
 const periodLabel=period?`${dateText(period.inicio)} a ${dateText(period.fim)}`:'período selecionado';
 $('farmMapStatus').textContent=selected.length?`Exibindo somente fazendas com Ordem de Corte no período de ${periodLabel}. As cores diferenciam fazendas próprias, terceiras e outros códigos. O tamanho dos pontos representa a tonelada estimada. Clique em uma fazenda para filtrar o detalhamento.`:(q?'Nenhuma fazenda com esse código possui OC no período selecionado.':'Nenhuma fazenda possui Ordem de Corte no período selecionado.');
 if(bounds.length){if(q&&bounds.length===1)farmMap.setView(bounds[0],14);else if(q)farmMap.fitBounds(bounds,{padding:[24,24],maxZoom:12});else farmMap.fitBounds(bounds,{padding:[20,20]});}
 setTimeout(()=>farmMap.invalidateSize(),100);
}
async function initFarmMap(){try{farmLocationRows=await loadFarmLocations();renderFarmMap();$('farmMapSearch').addEventListener('input',renderFarmMap)}catch(e){$('farmMapStatus').textContent=e.message}}
function selectedRealizedRows(){
 let rows=Array.isArray(dataCache?.realizados)?dataCache.realizados:[];
 if(activeFront)rows=rows.filter(r=>normalizeChatCode(r.CD_FREN_TRAN)===activeFront);
 if(currentView!=='geral')rows=rows.filter(r=>String(r.STATUS||'').toLowerCase()===(currentView==='abertas'?'aberta':'encerrada'));
 return rows;
}
function compareSortLabel(key){
 const labels={NO_QUEIMA:'OC',QT_AREA:'Área',QT_ESTIM:'Tonelada estimada',QT_REALIZADO:'Tonelada realizada',VARIACAO_PCT:'Variação (%)',TCH_ORCADO:'TCH estimado',TCH_REALIZADO:'TCH realizado',ATR_REALIZADO:'ATR realizado',TAH_REALIZADO:'TAH realizado',QT_DISTANCIA_MEDIA:'Distância média (km)',DT_MOVIMENTO:'Último corte'};
 return labels[key]||key;
}
function updateCompareSortHeaders(){
 document.querySelectorAll('.compare-sort').forEach(th=>{
  const active=th.dataset.compareSort===compareSort.key;
  th.classList.toggle('active',active);
  const indicator=th.querySelector('.sort-indicator');
  if(indicator)indicator.textContent=active?(compareSort.dir===1?'↑':'↓'):'↕';
  th.setAttribute('aria-sort',active?(compareSort.dir===1?'ascending':'descending'):'none');
 });
}
function compareSortRows(rows){
 const sorted=[...rows].map(r=>{
  // Como o TCH estimado e realizado usam exatamente a mesma área da OC,
  // a variação percentual do TCH é igual à variação percentual das toneladas.
  const estim=Number(r.QT_ESTIM),real=Number(r.QT_REALIZADO||0);
  const variation=estim>0?(real/estim-1)*100:null;
  return {...r,VARIACAO_PCT:variation};
 });
 sorted.sort((a,b)=>{
  const av=a[compareSort.key],bv=b[compareSort.key];
  if(av===null||av===undefined||av==='')return (bv===null||bv===undefined||bv==='')?0:1;
  if(bv===null||bv===undefined||bv==='')return -1;
  let cmp=0;
  const an=Number(av),bn=Number(bv);cmp=(Number.isFinite(an)&&Number.isFinite(bn))?an-bn:String(av).localeCompare(String(bv),'pt-BR',{numeric:true});
  return cmp*compareSort.dir;
 });
 return sorted;
}
function compareDetailsForOC(oc){
 const key=normalizeChatCode(oc);
 const source=Array.isArray(dataCache?.detalhes_realizados)?dataCache.detalhes_realizados:selectedDetails();
 return source.filter(r=>normalizeChatCode(r.NO_QUEIMA)===key&&(!activeFront||normalizeChatCode(r.CD_FREN_TRAN)===activeFront));
}
function renderCompareOCMeta(oc){
 const parent=selectedRealizedRows().find(r=>normalizeChatCode(r.NO_QUEIMA)===normalizeChatCode(oc));
 if(!parent)return '';
 const estimated=Number(parent.QT_ESTIM)||0,realized=Number(parent.QT_REALIZADO)||0;
 const variation=estimated>0?(realized/estimated-1)*100:null;
 const varianceClass=variation===null?'neutral':variation>0?'positive':variation<0?'negative':'neutral';
 const varianceText=variation===null?'—':`${variation>0?'+':''}${fmt(variation)}%`;
 return `<div class="compare-detail-meta">
  <span class="compare-detail-meta-item">Variação: <strong><span class="compare-variance ${varianceClass}">${varianceText}</span></strong></span>
  <span class="compare-detail-meta-item">ATR realizado (kg/t): <strong>${parent.ATR_REALIZADO==null?'—':fmt(parent.ATR_REALIZADO)}</strong></span>
  <span class="compare-detail-meta-item">TAH realizado (t ATR/ha): <strong>${parent.TAH_REALIZADO==null?'—':fmt(parent.TAH_REALIZADO)}</strong></span>
  <span class="compare-detail-meta-item">Distância média (km): <strong>${parent.QT_DISTANCIA_MEDIA==null?'—':fmt(parent.QT_DISTANCIA_MEDIA)}</strong></span>
  <span class="compare-detail-meta-item">Último corte: <strong>${dateText(parent.DT_MOVIMENTO)}</strong></span>
 </div>`;
}
function renderCompareOCExpansion(oc){
 const details=compareDetailsForOC(oc);
 const meta=renderCompareOCMeta(oc);
 if(!details.length)return `<tr class="compare-expansion-row"><td colspan="11"><div class="compare-detail-panel"><div class="compare-detail-title">Fazendas e talhões da OC ${esc(integerCode(oc))}</div>${meta}<div class="compare-detail-empty">Não foram encontrados detalhes de fazenda e talhão para esta OC no recorte selecionado.</div></div></td></tr>`;
 const groups=new Map();
 for(const d of details){
  const farm=integerCode(d.CD_UPNIVEL1),sector=integerCode(d.CD_UPNIVEL2),plot=integerCode(d.CD_UPNIVEL3);
  const key=[farm,sector,plot].join('|');
  let g=groups.get(key);
  if(!g){g={farm,sector,plot,area:0,estim:0,tchVals:[],atr:d.ATR_REALIZADO,tcCana:d.TC_CANA_HIST};groups.set(key,g)}
  g.area+=Number(d.QT_AREA)||0;g.estim+=Number(d.QT_ESTIM)||0;
  if(g.atr==null&&d.ATR_REALIZADO!=null)g.atr=Number(d.ATR_REALIZADO);
  if(g.tcCana==null&&d.TC_CANA_HIST!=null)g.tcCana=Number(d.TC_CANA_HIST);
  if(d.QT_TCH!==null&&d.QT_TCH!==undefined&&Number.isFinite(Number(d.QT_TCH)))g.tchVals.push(Number(d.QT_TCH));
 }
 const rows=[...groups.values()].sort((a,b)=>String(a.farm).localeCompare(String(b.farm),'pt-BR',{numeric:true})||String(a.sector).localeCompare(String(b.sector),'pt-BR',{numeric:true})||String(a.plot).localeCompare(String(b.plot),'pt-BR',{numeric:true}));
 const nameByCode=new Map((farmLocationRows||[]).map(f=>[normalizeMapCode(f.code),f.name]));
 const html=rows.map(g=>{
  const farmName=nameByCode.get(normalizeMapCode(g.farm));
  const farmLabel=farmName?`${esc(g.farm)} · ${esc(farmName)}`:esc(g.farm);
  const tch=g.area>0?g.estim/g.area:(g.tchVals.length?g.tchVals.reduce((a,b)=>a+b,0)/g.tchVals.length:null);
  const tchHist=g.area>0&&g.tcCana!=null?Number(g.tcCana)/g.area:null;
  const tah=g.atr!=null&&tchHist!=null?Number(g.atr)*tchHist/1000:null;
  return `<tr><td>${farmLabel}</td><td>${esc(g.sector)}</td><td>${esc(g.plot)}</td><td>${fmt(g.area)}</td><td>${fmt0(g.estim)}</td><td>${tch===null?'—':fmt(tch)}</td><td>${g.atr==null?'—':fmt(g.atr)}</td><td>${tah==null?'—':fmt(tah)}</td></tr>`;
 }).join('');
 return `<tr class="compare-expansion-row"><td colspan="11"><div class="compare-detail-panel"><div class="compare-detail-title">Fazendas e talhões da OC ${esc(integerCode(oc))} · ${rows.length} talhões</div>${meta}<div class="compare-detail-table-wrap"><table class="compare-detail-table"><thead><tr><th>Fazenda</th><th>Setor</th><th>Talhão</th><th>Área (ha)</th><th>Tonelada estimada (t)</th><th>TCH estimado</th><th>ATR realizado (kg/t)</th><th>TAH realizado (t ATR/ha)</th></tr></thead><tbody>${html}</tbody></table></div></div></td></tr>`;
}
function renderComparison(){
 const rows=selectedRealizedRows();
 const host=$('compareChart'),summary=$('compareSummary'),body=$('compareRows');
 document.querySelectorAll('[data-compare-metric]').forEach(b=>b.classList.toggle('active',b.dataset.compareMetric===compareMetric));
 updateCompareSortHeaders();
 if(!rows.length){
  summary.innerHTML='<div class="compare-summary-item"><small>OCs com corte</small><strong>0</strong></div><div class="compare-summary-item"><small>Tonelada estimada</small><strong>0 t</strong></div><div class="compare-summary-item"><small>Tonelada realizada</small><strong>0 t</strong></div><div class="compare-summary-item"><small>Distância média ponderada</small><strong>— km</strong></div>';
  host.className='compare-empty';host.textContent='Não há movimentações no período e nos filtros selecionados.';
  $('compareLegend').innerHTML='<span><i style="background:#9bd36f"></i>Estimado</span><span><i style="background:#176d3a"></i>Realizado</span>';
  body.innerHTML='<tr><td colspan="11">Sem movimentações no recorte selecionado.</td></tr>';
  $('compareNote').textContent='O TCH é calculado dividindo a tonelada pela área da mesma OC. ATR e TAH dependem dos registros de HISTPRODUC.';
  $('compareTableNote').textContent='';return;
 }
 const sum=key=>rows.reduce((acc,r)=>acc+(Number(r[key])||0),0);
 const budget=sum('QT_ESTIM'),actual=sum('QT_REALIZADO'),area=sum('QT_AREA');
 const distanceRows=rows.filter(r=>Number(r.QT_REALIZADO)>0&&r.QT_DISTANCIA_MEDIA!==null&&r.QT_DISTANCIA_MEDIA!==undefined&&Number.isFinite(Number(r.QT_DISTANCIA_MEDIA)));
 const distanceWeight=distanceRows.reduce((acc,r)=>acc+Number(r.QT_REALIZADO),0);
 const avgDistance=distanceWeight>0?distanceRows.reduce((acc,r)=>acc+Number(r.QT_DISTANCIA_MEDIA)*Number(r.QT_REALIZADO),0)/distanceWeight:null;
 const tchBudget=area>0?budget/area:null,tchActual=area>0?actual/area:null;
 const atrRows=rows.filter(r=>r.ATR_REALIZADO!=null&&Number(r.TC_CANA_HIST)>0);
 const atrWeight=atrRows.reduce((acc,r)=>acc+Number(r.TC_CANA_HIST),0);
 const atrActual=atrWeight>0?atrRows.reduce((acc,r)=>acc+Number(r.ATR_REALIZADO)*Number(r.TC_CANA_HIST),0)/atrWeight:null;
 const tahRows=rows.filter(r=>r.TAH_REALIZADO!=null&&Number(r.AREA_COM_ATR)>0);
 const tahWeight=tahRows.reduce((acc,r)=>acc+Number(r.AREA_COM_ATR),0);
 const tahActual=tahWeight>0?tahRows.reduce((acc,r)=>acc+Number(r.TAH_REALIZADO)*Number(r.AREA_COM_ATR),0)/tahWeight:null;
 summary.innerHTML=`<div class="compare-summary-item"><small>OCs com corte</small><strong>${fmt(rows.length)}</strong></div><div class="compare-summary-item"><small>Tonelada estimada</small><strong>${fmt(budget)} t</strong></div><div class="compare-summary-item"><small>Tonelada realizada</small><strong>${fmt(actual)} t</strong></div><div class="compare-summary-item"><small>Distância média ponderada</small><strong>${avgDistance===null?'—':fmt(avgDistance)} km</strong></div>`;
 const isTch=compareMetric==='tch',isAtr=compareMetric==='atr',isTah=compareMetric==='tah',qualityOnly=isAtr||isTah;
 const budgetValue=qualityOnly?null:(isTch?tchBudget:budget);
 const actualValue=isAtr?atrActual:(isTah?tahActual:(isTch?tchActual:actual));
 const metricLabel=isAtr?'ATR (kg/t)':isTah?'TAH (t ATR/ha)':(isTch?'TCH (t/ha)':'Toneladas (t)');
 const unit=isAtr?'kg ATR/t':(isTah?'t ATR/ha':(isTch?'t/ha':'t'));
 $('compareLegend').innerHTML=qualityOnly?'<span><i style="background:#176d3a"></i>Realizado</span>':'<span><i style="background:#9bd36f"></i>Estimado</span><span><i style="background:#176d3a"></i>Realizado</span>';
 if(actualValue===null&&budgetValue===null){host.className='compare-empty';host.textContent=qualityOnly?'Não há dados de ATR/TAH nos talhões relacionados às OCs deste período.':'Não foi possível calcular este indicador com a área/tonelagem disponível.';}
 else{
  host.className='';
  const max=Math.max(1,Number(budgetValue)||0,Number(actualValue)||0),w=720,h=235,l=64,r=34,t=32,b=48,ph=h-t-b,base=h-b;
  let svg='';
  for(let i=0;i<=4;i++){const val=max*(1-i/4),y=t+ph*i/4;svg+=`<line class="gridline" x1="${l}" y1="${y}" x2="${w-r}" y2="${y}"/><text class="axis" x="${l-9}" y="${y+3}" text-anchor="end">${fmt(val)}</text>`}
  const series=qualityOnly?[{label:'Realizado',value:actualValue,color:'compare-bar-real',x:319}]:[{label:'Estimado',value:budgetValue,color:'compare-bar-budget',x:230},{label:'Realizado',value:actualValue,color:'compare-bar-real',x:410}];
  for(const item of series){const value=Number(item.value)||0,bh=value/max*ph,yy=base-bh;svg+=`<rect class="${item.color}" x="${item.x}" y="${yy}" width="82" height="${Math.max(0,bh)}" rx="7"><title>${item.label}: ${fmt(value)} ${unit}</title></rect><text x="${item.x+41}" y="${Math.max(27,yy-8)}" text-anchor="middle" font-size="12" font-weight="900" fill="#174f27">${fmt(value)}</text><text class="axis" x="${item.x+41}" y="${h-19}" text-anchor="middle">${item.label}</text>`}
  const aria=qualityOnly?`${metricLabel} realizado ${fmt(actualValue)} ${unit}`:`Comparação de ${metricLabel}: estimado ${fmt(budgetValue)} e realizado ${fmt(actualValue)}`;
  host.innerHTML=`<svg class="compare-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${aria}">${svg}</svg>`;
 }
 if(isAtr)$('compareNote').textContent=`ATR realizado médio: ${atrActual===null?'indisponível':fmt(atrActual)+' kg ATR/t'}, ponderado pela tonelagem de cana registrada em HISTPRODUC. Não há ATR estimado. ${atrRows.length} OCs com informação de ATR.`;
 else if(isTah)$('compareNote').textContent=`TAH realizado: ${tahActual===null?'indisponível':fmt(tahActual)+' t ATR/ha'}, ponderado pela área dos talhões com informação. Calculado por ATR × TCH realizado do talhão ÷ 1.000, sendo TCH = TC_CANA ÷ área. Não há TAH estimado.`;
 else $('compareNote').textContent=`${metricLabel}: ${isTch?(tchBudget===null?'TCH estimado indisponível':`estimado ${fmt(tchBudget)}; realizado ${tchActual===null?'indisponível':fmt(tchActual)}`):`estimado ${fmt(budget)} t; realizado ${fmt(actual)} t`}. Área considerada: ${fmt(area)} ha. ${rows.length} OCs com movimentação. A distância é ponderada pela tonelagem realizada.`;
 const sorted=compareSortRows(rows),shown=sorted.slice(0,250);
 body.innerHTML=shown.map(r=>{
  const v=r.VARIACAO_PCT,cls=v===null?'neutral':v>0?'positive':v<0?'negative':'neutral',txt=v===null?'—':`${v>0?'+':''}${fmt(v)}%`;
  const ocKey=normalizeChatCode(r.NO_QUEIMA),isExpanded=expandedCompareOC===ocKey;
  const main=`<tr class="compare-main-row"><td><button type="button" class="compare-oc-toggle" data-expand-oc="${esc(ocKey)}" aria-expanded="${isExpanded?'true':'false'}" title="${isExpanded?'Recolher detalhes':'Abrir fazenda e talhões'}"><span class="compare-expand-btn">${isExpanded?'−':'+'}</span><strong>${esc(integerCode(r.NO_QUEIMA))}</strong></button></td><td>${fmt(r.QT_AREA)}</td><td>${fmt0(r.QT_ESTIM)}</td><td>${fmt0(r.QT_REALIZADO)}</td><td>${r.TCH_ORCADO==null?'—':fmt(r.TCH_ORCADO)}</td><td>${r.TCH_REALIZADO==null?'—':fmt(r.TCH_REALIZADO)}</td><td><span class="compare-variance ${cls}">${txt}</span></td><td>${r.ATR_REALIZADO==null?'—':fmt(r.ATR_REALIZADO)}</td><td>${r.TAH_REALIZADO==null?'—':fmt(r.TAH_REALIZADO)}</td><td>${r.QT_DISTANCIA_MEDIA==null?'—':fmt(r.QT_DISTANCIA_MEDIA)}</td><td>${dateText(r.DT_MOVIMENTO)}</td></tr>`;
  return main+(isExpanded?renderCompareOCExpansion(r.NO_QUEIMA):'');
 }).join('')||'<tr><td colspan="11">Sem dados.</td></tr>';
 const shownSortDir=compareSort.dir===1?'menor primeiro':'maior primeiro';
 $('compareTableNote').textContent=sorted.length>shown.length?`Exibindo as ${shown.length} OCs de ${sorted.length}, ordenadas por ${compareSortLabel(compareSort.key)} (${shownSortDir}). Clique nos cabeçalhos para reordenar. ATR e TAH são realizados e vêm do histórico por fazenda/setor/talhão.`:`${sorted.length} OCs relacionadas pelo número da Ordem de Corte. Ordenação: ${compareSortLabel(compareSort.key)} (${shownSortDir}). ATR e TAH são realizados e vêm do histórico por fazenda/setor/talhão. Distância média ponderada pela tonelagem realizada e data do último corte.`;
}

document.querySelectorAll('[data-compare-metric]').forEach(b=>b.addEventListener('click',()=>{compareMetric=b.dataset.compareMetric;renderComparison()}));
document.querySelectorAll('[data-compare-sort]').forEach(th=>th.addEventListener('click',()=>{const key=th.dataset.compareSort;if(compareSort.key===key)compareSort.dir*=-1;else{compareSort.key=key;compareSort.dir=key==='NO_QUEIMA'?1:-1;}renderComparison()}));
$('compareRows').addEventListener('click',event=>{const button=event.target.closest('[data-expand-oc]');if(!button)return;const oc=button.dataset.expandOc;expandedCompareOC=expandedCompareOC===oc?null:oc;renderComparison()});


function selectedTrackingRows(){
 let rows=Array.isArray(dataCache?.acompanhamento_ocs)?dataCache.acompanhamento_ocs:[];
 if(activeFront)rows=rows.filter(r=>normalizeChatCode(r.CD_FREN_TRAN)===activeFront);
 return rows;
}
function trackingIsStale(row){
 const days=row.DIAS_SEM_MOVIMENTO;
 return days!==null&&days!==undefined&&Number(days)>=7;
}
function trackingProgress(row){
 const value=row.PCT_CONCLUIDO;
 return value===null||value===undefined||!Number.isFinite(Number(value))?null:Number(value);
}
function trackingStatus(row){
 const pct=trackingProgress(row),days=row.DIAS_SEM_MOVIMENTO;
 if(pct!==null&&pct>=100)return {label:'Pronta para conferir encerramento',kind:'ready'};
 if(pct!==null&&pct>=80)return {label:'Próxima de encerrar',kind:'near'};
 if(days===null||days===undefined)return {label:'Sem data de movimentação',kind:'stale'};
 if(Number(days)>=7){return {label:row.SEM_MOVIMENTACAO_REGISTRADA?'Sem entrada desde a abertura':`Sem entrada há ${integerCode(days)} dias`,kind:'stale'};}
 if(row.SEM_MOVIMENTACAO_REGISTRADA)return {label:'Aguardando primeira entrada',kind:'normal'};
 return {label:'Em andamento',kind:'normal'};
}
function renderTrackingPanel(){
 const rows=selectedTrackingRows();
 const ready=rows.filter(r=>trackingProgress(r)!==null&&trackingProgress(r)>=100);
 const near=rows.filter(r=>trackingProgress(r)!==null&&trackingProgress(r)>=80&&trackingProgress(r)<100);
 const stale=rows.filter(trackingIsStale);
 $('trackingKpis').innerHTML=`<div class="tracking-kpi"><small>OCs abertas</small><strong>${fmt(rows.length)}</strong></div><div class="tracking-kpi ready"><small>Prontas para conferir</small><strong>${fmt(ready.length)}</strong></div><div class="tracking-kpi near"><small>Próximas do fim · 80%+</small><strong>${fmt(near.length)}</strong></div><div class="tracking-kpi stale"><small>Sem movimentação · 7+ dias</small><strong>${fmt(stale.length)}</strong></div>`;
 document.querySelectorAll('[data-tracking-filter]').forEach(b=>b.classList.toggle('active',b.dataset.trackingFilter===trackingFilter));
 document.querySelectorAll('[data-tracking-sort]').forEach(th=>{
  const active=th.dataset.trackingSort===trackingSort.key;
  th.classList.toggle('tracking-sorted',active);
  const indicator=th.querySelector('.tracking-sort-indicator');
  if(indicator)indicator.textContent=active?(trackingSort.dir===1?'↑':'↓'):'↕';
  th.setAttribute('aria-sort',active?(trackingSort.dir===1?'ascending':'descending'):'none');
 });
 let filtered=rows.filter(r=>{
  const pct=trackingProgress(r);
  if(trackingFilter==='ready')return pct!==null&&pct>=100;
  if(trackingFilter==='near')return pct!==null&&pct>=80&&pct<100;
  if(trackingFilter==='stale')return trackingIsStale(r);
  return true;
 });
 const priority=r=>{const p=trackingProgress(r);if(p!==null&&p>=100)return 0;if(p!==null&&p>=80)return 1;if(trackingIsStale(r))return 2;return 3;};
 filtered.sort((a,b)=>{
  if(trackingSort.key==='PRIORIDADE'){
   const diff=priority(a)-priority(b);if(diff)return diff;
   if(priority(a)===2){const da=a.DIAS_SEM_MOVIMENTO==null?99999:Number(a.DIAS_SEM_MOVIMENTO),db=b.DIAS_SEM_MOVIMENTO==null?99999:Number(b.DIAS_SEM_MOVIMENTO);if(da!==db)return db-da;}
   return (trackingProgress(b)??-1)-(trackingProgress(a)??-1);
  }
  const key=trackingSort.key;
  let av,bv;
  if(key==='STATUS_OC'){av=priority(a);bv=priority(b);}
  else {av=a[key];bv=b[key];}
  const aEmpty=av===null||av===undefined||av==='';
  const bEmpty=bv===null||bv===undefined||bv==='';
  if(aEmpty||bEmpty){if(aEmpty&&bEmpty)return 0;return aEmpty?1:-1;}
  const an=Number(av),bn=Number(bv);
  const numeric=key!=='DT_ULTIMO_MOVIMENTO'&&Number.isFinite(an)&&Number.isFinite(bn);
  const cmp=numeric?an-bn:String(av).localeCompare(String(bv),'pt-BR',{numeric:true,sensitivity:'base'});
  return cmp*trackingSort.dir;
 });
 const body=$('trackingRows');
 if(!rows.length){body.innerHTML='<tr><td colspan="8"><div class="tracking-empty">Não há OCs em aberto para o período e a frente selecionados.</div></td></tr>';return;}
 if(!filtered.length){body.innerHTML='<tr><td colspan="8"><div class="tracking-empty">Nenhuma OC encontrada nesta categoria.</div></td></tr>';return;}
 body.innerHTML=filtered.map(r=>{
  const pct=trackingProgress(r),width=pct===null?0:Math.max(0,Math.min(100,pct));
  const status=trackingStatus(r),days=r.DIAS_SEM_MOVIMENTO;
  const staleTag=trackingIsStale(r)&&status.kind!=='stale'?`<span class="tracking-tag stale secondary">${integerCode(days)} dias sem cana</span>`:'';
  const pctText=pct===null?'Sem estimativa':`${fmt(pct)}%`;
  const progress=pct===null?'—':`<div class="tracking-progress"><div class="tracking-progress-track"><div class="tracking-progress-fill" style="width:${width.toFixed(1)}%"></div></div><span class="tracking-progress-label">${pctText}</span></div>`;
  const last=r.DT_ULTIMO_MOVIMENTO?`${dateText(r.DT_ULTIMO_MOVIMENTO)}${days!==null&&days!==undefined?` · ${integerCode(days)} dias`:''}`:(days!==null&&days!==undefined?`Sem entrada · OC há ${integerCode(days)} dias`:'Sem registro');
  return `<tr><td><button type="button" class="tracking-oc" data-tracking-oc="${esc(integerCode(r.NO_QUEIMA))}">${esc(integerCode(r.NO_QUEIMA))}</button></td><td>${esc(integerCode(r.CD_FREN_TRAN))}</td><td>${fmt0(r.QT_ESTIM)}</td><td>${fmt0(r.QT_REALIZADO)}</td><td>${fmt0(r.QT_FALTA)}</td><td>${progress}</td><td>${last}</td><td><span class="tracking-tag ${status.kind}">${esc(status.label)}</span>${staleTag}</td></tr>`;
 }).join('');
}

function updateView(){if(!dataCache)return;const views=selectedViews();if(!views)return;let v=views[currentView];if(!v)return;let k=v.kpis;$('kOrders').textContent=fmt(k.ORDENS);$('kOpen').textContent=fmt(k.ORDENS_ABERTAS);$('kClosed').textContent=fmt(k.ORDENS_ENCERRADAS);$('kArea').textContent=fmt(k.AREA_TOTAL);$('kEstim').textContent=fmt(k.ESTIMATIVA_TOTAL);$('kTch').textContent=k.QT_TCH_MEDIA==null?'—':fmt(k.QT_TCH_MEDIA);$('tabAll').textContent=fmt(views.geral.kpis.ORDENS);$('tabOpen').textContent=fmt(views.abertas.kpis.ORDENS);$('tabClosed').textContent=fmt(views.encerradas.kpis.ORDENS);$('periodText').textContent=`${dateText(dataCache.periodo.inicio)} a ${dateText(dataCache.periodo.fim)} · ${dataCache.periodo.dias} dias${activeFront?` · Frente ${integerCode(activeFront)}`:''} · ${fmt(v.total_linhas)} detalhes`;
renderMonthly();renderComparison();renderTrackingPanel();renderDonut(v.situacao);renderSystemMini(v.sistema_colheita);renderSystemInsights(v.sistema_resumo);renderFrontGroups(v.frentes||[]);renderInsights(v.insights);renderSummaryTables(v);renderDetails();renderTicker(v);if(farmMapReady)renderFarmMap();updateSortHeaders();$('excel').href=`/api/export/ordem-corte.xlsx?inicio=${encodeURIComponent(dataCache.periodo.inicio)}&fim=${encodeURIComponent(dataCache.periodo.fim)}&status=${encodeURIComponent(currentView)}${activeFront?`&frente=${encodeURIComponent(activeFront)}`:''}`;document.querySelectorAll('.view-tab').forEach(b=>b.classList.toggle('active',b.dataset.view===currentView))}
function render(d){dataCache=d;populateFrontFilter(d.frentes_disponiveis||Object.keys(d.views_por_frente||{}));monthlyDrill={level:'month',month:null,front:null};updateView()}
async function load(){let s=$('start').value,e=$('end').value;if(!s||!e){notify('Informe as duas datas.');return}let btn=$('apply');btn.disabled=true;btn.innerHTML='<span class="loading"></span> Consultando';$('error').style.display='none';$('monthly').className='empty';$('monthly').textContent='Consultando Ordens de Corte no Oracle...';try{let r=await fetch(`/api/dashboard?inicio=${encodeURIComponent(s)}&fim=${encodeURIComponent(e)}`,{cache:'no-store'}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.erro||`HTTP ${r.status}`);render(d);setConn(true,'Oracle conectado');notify('Ordens de Corte atualizadas.')}catch(err){fail(err.message);setConn(false,'Falha na consulta');$('monthly').className='empty';$('monthly').textContent='Não foi possível carregar o gráfico.'}finally{btn.disabled=false;btn.textContent='Consultar ordens'}}
async function health(){try{let h=await fetch('/api/health',{cache:'no-store'});if(!h.ok)throw Error('Servidor local não respondeu');let t=await fetch('/api/test-connection',{cache:'no-store'}).then(r=>r.json());if(t.ok){setConn(true,'Oracle conectado');await load()}else{setConn(false,'Falha na conexão');fail(t.erro)}}catch(e){setConn(false,'Servidor indisponível');fail(e.message)}}

function chatAdd(text,who='bot'){const box=$('assistantMessages');const el=document.createElement('div');el.className='assistant-msg '+who;el.textContent=text;box.appendChild(el);box.scrollTop=box.scrollHeight}
function chatDate(v){if(!v)return null;const s=String(v).replace('T',' ').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(s)?s:null}
function chatFmtDate(v){const s=chatDate(v);return s?s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4):'data não informada'}
function normalizeChatCode(v){return String(v??'').trim().replace(/\.0+$/,'').replace(/\s+/g,'')}
function normalizeChatText(v){return String(v??'').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[_-]+/g,' ').replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim()}
function chatUniqueOrders(rows){const map=new Map();for(const r of rows){const no=normalizeChatCode(r.NO_QUEIMA);if(!no)continue;const d=chatDate(r.DT_QUEIMA)||'';const old=map.get(no);if(!old||(d&&(!chatDate(old.DT_QUEIMA)||d<chatDate(old.DT_QUEIMA))))map.set(no,r)}return [...map.values()]}
function extractFarmCode(q){const s=normalizeChatText(q);let m=s.match(/\b(?:fazenda|faz)\s*(?:codigo\s*)?(?:numero\s*)?(\d{2,6})\b/);if(m)return m[1];m=s.match(/\b(?:da|na|para a)\s+(\d{2,6})\b/);return m?m[1]:null}
function extractFrontCode(q){const s=normalizeChatText(q);const m=s.match(/\b(?:frente|frentes|cd fren tran)\s*(?:numero\s*)?(\d{1,3})\b/);return m?m[1]:null}
function extractOCCode(q){const s=normalizeChatText(q);const m=s.match(/\b(?:oc|ordem(?: de corte)?)\s*(?:numero\s*)?(\d{1,8})\b/);return m?m[1]:null}
function chatStatus(r,statusMap){const no=normalizeChatCode(r.NO_QUEIMA);const s=String(statusMap?.[no]||'').toLowerCase();if(s.includes('encerr'))return 'encerrada';if(s.includes('abert'))return 'aberta';return r.DT_FECHAMENTO?'encerrada':'aberta'}
function chatSum(rows,key){return rows.reduce((total,r)=>total+(Number.isFinite(Number(r[key]))?Number(r[key]):0),0)}
function chatAverage(rows,key){const vals=rows.map(r=>r[key]).filter(v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))).map(Number);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null}
function chatScopeLabel(farmCode,frontCode,ocCode){return [farmCode?`da fazenda ${farmCode}`:'',frontCode?`da frente ${frontCode}`:'',ocCode?`da OC ${ocCode}`:''].filter(Boolean).join(' ')}
function chatGroupRows(rows,field){const map=new Map();for(const r of rows){const code=normalizeChatCode(r[field]);if(!code)continue;let x=map.get(code);if(!x){x={code,rows:[],orders:new Set(),area:0,estim:0,tch:[]};map.set(code,x)}x.rows.push(r);const no=normalizeChatCode(r.NO_QUEIMA);if(no)x.orders.add(no);x.area+=Number(r.QT_AREA)||0;x.estim+=Number(r.QT_ESTIM)||0;if(r.QT_TCH!==null&&r.QT_TCH!==undefined&&String(r.QT_TCH).trim()!==''&&Number.isFinite(Number(r.QT_TCH)))x.tch.push(Number(r.QT_TCH))}return [...map.values()].map(x=>({...x,tchMedio:x.tch.length?x.tch.reduce((a,b)=>a+b,0)/x.tch.length:null}))}
function chatNoData(label){return `Não encontrei dados ${label} no período selecionado.`}
function answerOCQuestion(question){
 const qNorm=normalizeChatText(question);
 if(!qNorm)return 'Pode mandar sua pergunta.';
 if(/\b(obrigado|obrigada|valeu|brigado|brigada|agradeco|thanks)\b/.test(qNorm))return 'Por nada! 😄';
 if(/^(oi|ola|bom dia|boa tarde|boa noite|e ai|tudo bem)$/.test(qNorm))return 'Olá! Posso ajudar?';
 if(/^(tchau|ate mais|falou)$/.test(qNorm))return 'Até mais! Quando precisar, estou por aqui.';
 if(!dataCache||!Array.isArray(dataCache.detalhes)||!dataCache.detalhes.length)return 'Ainda não há dados carregados. Clique em “Consultar ordens” para buscar as informações no Oracle.';

 const statusMap=dataCache.status_por_oc||{};
 const allRows=selectedDetails();
 const rows=currentView==='geral'?allRows:allRows.filter(r=>chatStatus(r,statusMap)===(currentView==='abertas'?'aberta':'encerrada'));
 const farmCode=extractFarmCode(question),frontCode=extractFrontCode(question),ocCode=extractOCCode(question);
 const scopedRows=rows.filter(r=>{
  if(farmCode&&normalizeChatCode(r.CD_UPNIVEL1)!==farmCode)return false;
  if(frontCode&&normalizeChatCode(r.CD_FREN_TRAN)!==frontCode)return false;
  if(ocCode&&normalizeChatCode(r.NO_QUEIMA)!==ocCode)return false;
  return true;
 });
 const label=chatScopeLabel(farmCode,frontCode,ocCode);
 const hasScope=!!(farmCode||frontCode||ocCode);
 const firstIntent=/\b(primeira|primeiro|mais antiga|mais velho|oc antiga)\b/.test(qNorm);
 const lastIntent=/\b(ultima|ultimo|mais recente|recente)\b/.test(qNorm);
 const mentionsFront=/\b(frente|frentes|cd fren tran)\b/.test(qNorm);
 const mentionsFarm=/\b(fazenda|fazendas)\b/.test(qNorm);
 const mentionsOC=/\b(oc|ordem|ordens)\b/.test(qNorm);
 const asksTch=/\btch\b|tonelada por hectare/.test(qNorm);
 const asksAverage=/\b(media|medio|media geral)\b/.test(qNorm);
 const asksArea=/\barea\b|\bhectare(s)?\b|\bha\b/.test(qNorm);
 const asksEstimate=/\bestimativa\b|\btonelada(s)?\b|\bvolume\b|\bproducao\b|\bproduziu\b|\bcolheu\b/.test(qNorm);
 const asksCount=/\bquant[oa]s?\b|\bquantidade\b|\bnumero de\b|\bqtd\b|\btotal de\b/.test(qNorm);
 const asksOpen=/\babert[oa]s?\b|\bem aberto\b|\bpendente(s)?\b/.test(qNorm);
 const asksClosed=/\bencerrad[oa]s?\b|\bfechad[oa]s?\b/.test(qNorm);
 const asksTop=/\b(maior|melhor|mais alto|mais alta|mais|alto|alta)\b/.test(qNorm);
 const asksBottom=/\b(menor|menos baixo|mais baixo|mais baixa|menos)\b/.test(qNorm);
 const asksOwn=/\b(propria|proprias|proprio|proprios)\b/.test(qNorm);
 const asksThird=/\b(terceiro|terceiros|terceira|terceirizadas|alugada|alugadas|alugado|alugados)\b/.test(qNorm);

 const orders=chatUniqueOrders(scopedRows);
 const allOrders=chatUniqueOrders(rows);
 const byOrder=new Map(orders.map(o=>[normalizeChatCode(o.NO_QUEIMA),o]));
 const dateSort=(a,b)=>{const da=chatDate(a.DT_QUEIMA)||'9999-12-31',db=chatDate(b.DT_QUEIMA)||'9999-12-31';if(da!==db)return da.localeCompare(db);return Number(a.NO_QUEIMA)-Number(b.NO_QUEIMA)};
 const farmGroups=()=>chatGroupRows(rows,'CD_UPNIVEL1');
 const frontGroups=()=>chatGroupRows(rows,'CD_FREN_TRAN');
 const ocGroups=()=>chatGroupRows(rows,'NO_QUEIMA');
 const distinctCodes=field=>new Set(rows.map(r=>normalizeChatCode(r[field])).filter(Boolean));
 const topGroup=(groups,key,descending=true)=>groups.filter(x=>Number.isFinite(Number(x[key]))&&(key!=='area'||x.area>0)).sort((a,b)=>descending?Number(b[key])-Number(a[key]):Number(a[key])-Number(b[key]))[0]||null;
 const formatOCArea=g=>{
  const sample=g.rows.find(r=>r.CD_UPNIVEL1!=null||r.CD_FREN_TRAN!=null)||g.rows[0]||{};
  return `A OC com maior área é a nº ${integerCode(g.code)}, com ${fmt(g.area)} ha${sample.CD_UPNIVEL1!=null?`, fazenda ${integerCode(sample.CD_UPNIVEL1)}`:''}${sample.CD_FREN_TRAN!=null?`, frente ${integerCode(sample.CD_FREN_TRAN)}`:''}.`;
 };

 // Perguntas gerais de contagem são respondidas diretamente, sem pedir um código.
 if(asksCount&&mentionsFront&&!frontCode){
  let list=[...distinctCodes('CD_FREN_TRAN')];
  if(asksOwn)list=list.filter(code=>Number(code)>=1&&Number(code)<=6);
  if(asksThird)list=list.filter(code=>Number(code)>=10);
  const category=asksOwn?' próprias':asksThird?' terceirizadas':'';
  return `No período selecionado há ${list.length.toLocaleString('pt-BR')} frentes${category} distintas.`;
 }
 if(asksCount&&mentionsFarm&&!farmCode){
  return `No período selecionado há ${distinctCodes('CD_UPNIVEL1').size.toLocaleString('pt-BR')} fazendas distintas com registros.`;
 }
 if(asksCount&&mentionsOC&&!ocCode&&!asksOpen&&!asksClosed){
  return `${allOrders.length.toLocaleString('pt-BR')} OCs distintas no período selecionado.`;
 }

 // Rankings por maior/menor área: OC, fazenda e frente. Reconhece também frases com artigo, como "qual a fazenda...".
 if(asksArea&&(asksTop||asksBottom)&&(mentionsOC||(!mentionsFarm&&!mentionsFront))&&!ocCode){
  const g=topGroup(ocGroups(),'area',!asksBottom);
  if(!g)return 'Não encontrei áreas válidas por OC no período selecionado.';
  return asksBottom?`A OC com menor área é a nº ${integerCode(g.code)}, com ${fmt(g.area)} ha.`:formatOCArea(g);
 }
 if(asksArea&&(asksTop||asksBottom)&&mentionsFarm&&!farmCode){
  const g=topGroup(farmGroups(),'area',!asksBottom);
  return g?`${asksBottom?'Menor':'Maior'} área: fazenda ${integerCode(g.code)}, com ${fmt(g.area)} ha.`:'Não encontrei áreas válidas por fazenda.';
 }
 if(asksArea&&(asksTop||asksBottom)&&mentionsFront&&!frontCode){
  const g=topGroup(frontGroups(),'area',!asksBottom);
  return g?`${asksBottom?'Menor':'Maior'} área: frente ${integerCode(g.code)}, com ${fmt(g.area)} ha.`:'Não encontrei áreas válidas por frente.';
 }

 // Primeira/última OC é definida pela data de abertura dentro do recorte selecionado.
 if(firstIntent||lastIntent){
  const dated=[...orders].filter(r=>chatDate(r.DT_QUEIMA)).sort(dateSort);
  const found=dated[firstIntent?0:dated.length-1];
  if(!found)return 'Não encontrei data de abertura válida para essa consulta.';
  return `${firstIntent?'A primeira':'A última'} OC ${label||'do período'} foi a nº ${integerCode(found.NO_QUEIMA)}, aberta em ${chatFmtDate(found.DT_QUEIMA)}.`;
 }

 // Ranking por número de ordens distintas em fazendas/frentes.
 if(/fazenda.*(mais|maior).*(ordens|oc)|maior.*quantidade.*oc|fazenda com mais oc|qual a? fazenda teve mais/.test(qNorm)){
  const g=topGroup(farmGroups().map(x=>({...x,orderCount:x.orders.size})),'orderCount');
  return g?`Fazenda com mais OCs: ${integerCode(g.code)}, com ${g.orderCount.toLocaleString('pt-BR')} ordens.`:'Não há fazendas identificadas.';
 }
 if(/frente.*(mais|maior).*(ordens|oc)|frente com mais oc|qual a? frente teve mais/.test(qNorm)){
  const g=topGroup(frontGroups().map(x=>({...x,orderCount:x.orders.size})),'orderCount');
  return g?`Frente com mais OCs: ${integerCode(g.code)}, com ${g.orderCount.toLocaleString('pt-BR')} ordens.`:'Não há frentes identificadas.';
 }

 // Maior/menor TCH médio por frente ou fazenda; maior TCH individual por OC/registro.
 if(asksTch&&asksAverage&&asksTop&&(mentionsFront||mentionsFarm)&&!hasScope){
  const groups=mentionsFront?frontGroups():farmGroups();
  const g=topGroup(groups,'tchMedio');
  return g?`Maior TCH médio: ${mentionsFront?'frente':'fazenda'} ${integerCode(g.code)}, com ${fmt(g.tchMedio)}.`:`Não encontrei TCH válido por ${mentionsFront?'frente':'fazenda'}.`;
 }
 if(asksTch&&asksAverage){
  const avg=chatAverage(scopedRows,'QT_TCH');
  if(avg===null)return `Não encontrei TCH válido ${label||'nos registros consultados'}.`;
  return `O TCH médio ${label||'dos registros consultados'} é ${fmt(avg)}.`;
 }
 if(asksTch&&asksTop&&(mentionsFront||mentionsFarm)&&!hasScope){
  const groups=mentionsFront?frontGroups():farmGroups();
  const g=topGroup(groups,'tchMedio');
  return g?`Maior TCH médio: ${mentionsFront?'frente':'fazenda'} ${integerCode(g.code)}, com ${fmt(g.tchMedio)}.`:`Não encontrei TCH válido por ${mentionsFront?'frente':'fazenda'}.`;
 }
 if(asksTch&&asksTop){
  const valid=scopedRows.filter(r=>r.NO_QUEIMA!==null&&r.NO_QUEIMA!==undefined&&r.QT_TCH!==null&&r.QT_TCH!==undefined&&String(r.QT_TCH).trim()!==''&&Number.isFinite(Number(r.QT_TCH)));
  if(!valid.length)return `Não encontrei TCH válido ${label||'no período'}.`;
  const top=[...valid].sort((a,b)=>Number(b.QT_TCH)-Number(a.QT_TCH))[0];
  return `Maior TCH: ${fmt(top.QT_TCH)}, na OC nº ${integerCode(top.NO_QUEIMA)}${top.CD_UPNIVEL1!=null?`, fazenda ${integerCode(top.CD_UPNIVEL1)}`:''}${top.CD_FREN_TRAN!=null?`, frente ${integerCode(top.CD_FREN_TRAN)}`:''}.`;
 }
 if(asksTch&&ocCode){
  const avg=chatAverage(scopedRows,'QT_TCH');
  return avg===null?'Não encontrei TCH válido para essa OC.':`O TCH médio da OC nº ${ocCode} é ${fmt(avg)}.`;
 }
 if(asksTch&&!hasScope)return `O TCH médio dos registros consultados é ${fmt(chatAverage(rows,'QT_TCH'))}. Para filtrar, pergunte “Qual o TCH médio da frente 34?” ou “Qual o TCH médio da fazenda 1026?”.`;

 // Métricas diretas com filtro por código.
 if(hasScope&&!scopedRows.length)return chatNoData(label);
 if(asksArea&&hasScope)return `A área total ${label} é ${fmt(chatSum(scopedRows,'QT_AREA'))} ha.`;
 if(asksEstimate&&hasScope)return `A estimativa total ${label} é ${fmt(chatSum(scopedRows,'QT_ESTIM'))} toneladas.`;
 if(asksArea&&!hasScope)return `A área total registrada no período é ${fmt(chatSum(rows,'QT_AREA'))} ha.`;
 if(asksEstimate&&!hasScope)return `A estimativa total registrada no período é ${fmt(chatSum(rows,'QT_ESTIM'))} toneladas.`;

 // Rankings de estimativa/produção por fazenda, frente ou OC.
 if(asksEstimate&&(asksTop||asksBottom)&&mentionsFarm&&!farmCode){
  const g=topGroup(farmGroups(),'estim',!asksBottom);
  return g?`${asksBottom?'Menor':'Maior'} estimativa: fazenda ${integerCode(g.code)}, com ${fmt(g.estim)} toneladas.`:'Não encontrei estimativas por fazenda.';
 }
 if(asksEstimate&&(asksTop||asksBottom)&&mentionsFront&&!frontCode){
  const g=topGroup(frontGroups(),'estim',!asksBottom);
  return g?`${asksBottom?'Menor':'Maior'} estimativa: frente ${integerCode(g.code)}, com ${fmt(g.estim)} toneladas.`:'Não encontrei estimativas por frente.';
 }
 if(asksEstimate&&(asksTop||asksBottom)&&mentionsOC&&!ocCode){
  const g=topGroup(ocGroups(),'estim',!asksBottom);
  return g?`${asksBottom?'Menor':'Maior'} estimativa: OC nº ${integerCode(g.code)}, com ${fmt(g.estim)} toneladas.`:'Não encontrei estimativas por OC.';
 }

 // Contagem e situação das OCs (contagem por número de OC, sem duplicar os detalhes).
 if(asksCount&&mentionsOC){
  let list=orders;if(asksOpen)list=list.filter(o=>chatStatus(o,statusMap)==='aberta');if(asksClosed)list=list.filter(o=>chatStatus(o,statusMap)==='encerrada');
  return `${list.length.toLocaleString('pt-BR')} OCs distintas ${label||'no período'}${asksOpen?' em aberto':asksClosed?' encerradas':''}.`;
 }
 if(asksOpen){const list=orders.filter(o=>chatStatus(o,statusMap)==='aberta');return `${list.length.toLocaleString('pt-BR')} OCs em aberto ${label||'no período'}.`;}
 if(asksClosed){const list=orders.filter(o=>chatStatus(o,statusMap)==='encerrada');return `${list.length.toLocaleString('pt-BR')} OCs encerradas ${label||'no período'}.`;}

 // Situação e dados básicos de uma OC específica.
 if(ocCode&&mentionsOC){const order=byOrder.get(ocCode);if(!order)return `Não encontrei a OC nº ${ocCode} no período selecionado.`;return `OC nº ${ocCode}: aberta em ${chatFmtDate(order.DT_QUEIMA)}; ${chatStatus(order,statusMap)}${order.CD_UPNIVEL1!=null?`; fazenda ${integerCode(order.CD_UPNIVEL1)}`:''}${order.CD_FREN_TRAN!=null?`; frente ${integerCode(order.CD_FREN_TRAN)}`:''}.`}

 // Semântica operacional das categorias de frente: 1–6 próprias e 10+ terceiros.
 if(asksCount&&mentionsFront){return `${distinctCodes('CD_FREN_TRAN').size.toLocaleString('pt-BR')} frentes distintas no período.`;}

 return 'Consigo responder perguntas sobre OCs, TCH, área, estimativa, fazendas e frentes. Exemplos: “Qual OC teve o maior TCH?”, “Qual OC teve a maior área?”, “Qual fazenda tem a maior área?”, “Quantas frentes temos?”, “Qual frente tem maior estimativa?”, “Quantas OCs estão abertas?”, “Qual o TCH médio da frente 34?” e “Qual a área da fazenda 1026?”.';
}
function submitAssistantQuestion(question){const q=String(question||'').trim();if(!q)return;chatAdd(q,'user');const input=$('assistantInput');if(input)input.value='';setTimeout(()=>chatAdd(answerOCQuestion(q),'bot'),100)}
$('assistantLaunch').addEventListener('click',()=>{$('assistantPanel').classList.toggle('open');if($('assistantPanel').classList.contains('open'))$('assistantInput').focus()});
$('assistantClose').addEventListener('click',()=>$('assistantPanel').classList.remove('open'));
$('assistantForm').addEventListener('submit',e=>{e.preventDefault();submitAssistantQuestion($('assistantInput').value)});
document.querySelectorAll('.assistant-suggestions button').forEach(b=>b.addEventListener('click',()=>submitAssistantQuestion(b.dataset.question)));

$('trackingFilters').addEventListener('click',event=>{
 const button=event.target.closest('[data-tracking-filter]');
 if(!button)return;
 trackingFilter=button.dataset.trackingFilter||'all';
 renderTrackingPanel();
});
$('trackingThead').addEventListener('click',event=>{
 const header=event.target.closest('[data-tracking-sort]');
 if(!header)return;
 const key=header.dataset.trackingSort;
 if(trackingSort.key===key)trackingSort.dir*=-1;
 else {trackingSort.key=key;trackingSort.dir=key==='NO_QUEIMA'||key==='CD_FREN_TRAN'?1:-1;}
 renderTrackingPanel();
});
$('trackingThead').addEventListener('keydown',event=>{
 if(event.key!=='Enter'&&event.key!==' ')return;
 const header=event.target.closest('[data-tracking-sort]');
 if(!header)return;
 event.preventDefault();
 header.click();
});
$('frontFilter').addEventListener('change',()=>{activeFront=$('frontFilter').value;monthlyDrill={level:'month',month:null,front:null};updateView()});
$('apply').addEventListener('click',load);$('refresh').addEventListener('click',()=>{load()});$('search').addEventListener('input',renderDetails);$('searchType').addEventListener('change',()=>{$('search').value='';$('search').placeholder=$('searchType').value==='oc'?'Digite o número exato da OC...':'Digite o código da fazenda...';renderDetails()});document.querySelectorAll('th.sortable').forEach(th=>th.addEventListener('click',()=>{const table=th.dataset.table,key=th.dataset.key,cfg=sortState[table];if(!cfg)return;if(cfg.key===key)cfg.dir*=-1;else{cfg.key=key;cfg.dir=1}updateView()}));document.querySelectorAll('.view-tab').forEach(b=>b.addEventListener('click',()=>{currentView=b.dataset.view;monthlyDrill={level:'month',month:null,front:null};updateView()}));
let dashboardStarted=false;
function showLoginError(message){$('loginError').textContent=message||'Não foi possível entrar. Confira os dados e tente novamente.';$('loginError').style.display='block'}
function startDashboard(user){$('loginScreen').classList.add('is-hidden');$('loggedUser').textContent=user||'Colaborador';if(!dashboardStarted){dashboardStarted=true;setDefaultDates();initFarmMap();health()}}
async function checkSession(){try{const r=await fetch('/api/session',{cache:'no-store'});const d=await r.json();if(d.authenticated){startDashboard(d.user)}else{$('loginUser').value='';$('loginPassword').value='';$('loginScreen').classList.remove('is-hidden');setConn(false,'Aguardando acesso...');$('loginUser').focus()}}catch(e){$('loginUser').value='';$('loginPassword').value='';$('loginScreen').classList.remove('is-hidden');showLoginError('Não foi possível conectar ao servidor local. Feche e abra novamente pelo INICIAR.bat.')}}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();const btn=$('loginSubmit');btn.disabled=true;btn.textContent='Validando acesso...';$('loginError').style.display='none';try{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:$('loginUser').value,senha:$('loginPassword').value})});const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.erro||'Usuário ou senha inválidos.');$('loginPassword').value='';startDashboard(d.user)}catch(err){showLoginError(err.message)}finally{btn.disabled=false;btn.innerHTML='Entrar no painel <span aria-hidden="true">→</span>'}});
$('logoutBtn').addEventListener('click',async()=>{try{await fetch('/api/logout',{method:'POST'})}finally{window.location.reload()}});
checkSession();
