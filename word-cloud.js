/**
 * Activity-level / word-cloud toggle.
 * The existing normalized-bar defines the exact shared A–Y footprint.
 * Word layout is generated from word-cloud-data.json, using the browser's
 * actual loaded page font (including its fallback), and a single exponential
 * frequency scale for every word. No external JS libraries are required.
 */
export const WORD_COLORS = Object.freeze({
  Rest:   {color:"#23a9de", label:"Rest and Restore"},
  Gather: {color:"#7a2987", label:"Connect and Gather"},
  Play:   {color:"#d77b2f", label:"Play and Celebrate"}
});
const SCALE_ZONES = ["Rest", "Gather", "Play"];
const NS = "http://www.w3.org/2000/svg";
const CLOUD_WIDTH = 2500;
const GRID = 2;
const sum = values => values.reduce((a,b) => a+b, 0);

export async function loadWordCloudData() {
  const response = await fetch(new URL("./word-cloud-data.json", import.meta.url));
  if (!response.ok) throw new Error("Could not load word-cloud-data.json.");
  return response.json();
}

export function reportWordCloudError(error) {
  console.error("Activity Word Cloud:", error);
  const button = document.querySelector('[data-strip-mode="words"]');
  if (button) {
    button.disabled = true;
    button.title = "Word Cloud unavailable: " + error.message;
  }
}

/** Preserve the spatial logic from the earlier comparable exponential cloud:
 * separate disconnected runs, divide very broad runs at coarse zone breaks,
 * and count each semicolon-separated activity mention exactly once. */
export function makeWordRuns(data) {
  if (!data?.cells || data.cells.length !== 25 || !data.categories) {
    throw new Error("The word cloud needs all 25 A–Y cells.");
  }
  const terms = new Set();
  data.cells.forEach((cell,i) => {
    if (cell.label !== String.fromCharCode(65+i) || !cell.terms) {
      throw new Error("Word cloud cells must be in A–Y order.");
    }
    for (const [term,n] of Object.entries(cell.terms)) {
      if (!Number.isInteger(n) || n <= 0 || !WORD_COLORS[data.categories[term]]) {
        throw new Error("Invalid count or category for " + term + ".");
      }
      terms.add(term);
    }
  });
  const runs = [];
  for (const term of terms) {
    for (let i=0; i<25;) {
      if (!data.cells[i].terms[term]) { i++; continue; }
      const start=i;
      while (i<25 && data.cells[i].terms[term]) i++;
      const end=i;
      const cuts=[start, ...((end-start>7) ? [4,10,17,19].filter(z=>z>start&&z<end):[]), end];
      for (let j=0;j<cuts.length-1;j++) {
        const first=cuts[j], last=cuts[j+1]-1;
        let count=0, weighted=0;
        for(let k=first;k<=last;k++){
          const n=data.cells[k].terms[term]||0;
          count+=n; weighted+=(k+.5)*(CLOUD_WIDTH/25)*n;
        }
        runs.push({term,category:data.categories[term],count,first,last,anchor:weighted/count});
      }
    }
  }
  const expected=sum(data.cells.map(c=>sum(Object.values(c.terms))));
  if (!runs.length || sum(runs.map(r=>r.count))!==expected) {
    throw new Error("Word cloud frequency check failed.");
  }
  return runs;
}

/** One uniform exponential scale: 9.4% growth per additional local mention. */
export function wordFontSize(count,scale=1) {
  return 18 * scale * Math.exp(.09*(count-1));
}

/** Pack measured word rectangles in the exact strip aspect ratio.
 * The integral occupancy grid gives a fast rectangle-overlap test.
 * A single shared scale is used, never per-zone or per-word size overrides.
 */
export function packWords(runs, measure, height) {
  const NX=Math.floor(CLOUD_WIDTH/GRID), NY=Math.floor(height/GRID);
  if (NY<10) throw new Error("The strip is too shallow for a word cloud.");
  function attempt(scale, order, maxShift) {
    const items=runs.map(run=>{
      const size=wordFontSize(run.count,scale);
      const m=measure(run.term,size);
      const rw=Math.ceil((m.width*1.035+8)/GRID);
      const rh=Math.ceil((m.ascent+m.descent+7)/GRID);
      return {...run,size,rw,rh,ascent:m.ascent,descent:m.descent};
    });
    items.sort(order===0
      ? (a,b)=>b.rw*b.rh-a.rw*a.rh || b.count-a.count || a.anchor-b.anchor
      : (a,b)=>b.count-a.count || b.rw-a.rw || a.anchor-b.anchor);
    const occupancy=new Uint8Array(NX*NY);
    const stride=NX+1, integral=new Int32Array(stride*(NY+1));
    const result=[];
    for (const item of items) {
      const {rw,rh}=item;
      if(rw+4>=NX || rh+4>=NY)return null;
      // Integral image of already occupied rectangles.
      for(let y=0;y<NY;y++){
        let rowSum=0;
        const a=y*NX, b=(y+1)*stride, above=y*stride;
        for(let x=0;x<NX;x++){
          rowSum+=occupancy[a+x];
          integral[b+x+1]=integral[above+x+1]+rowSum;
        }
      }
      const xmin=Math.max(2,Math.ceil((item.anchor-maxShift)/GRID-rw/2));
      const xmax=Math.min(NX-rw-2,Math.floor((item.anchor+maxShift)/GRID-rw/2));
      let bestCost=Infinity, bestX=-1,bestY=-1;
      for(let y=2;y<=NY-rh-2;y++){
        const a=y*stride,b=(y+rh)*stride;
        const cy=(y+rh/2)*GRID;
        const ycost=.48*(cy-height/2)**2;
        for(let x=xmin;x<=xmax;x++){
          const occupied=integral[b+x+rw]-integral[a+x+rw]-integral[b+x]+integral[a+x];
          if(occupied)continue;
          const cx=(x+rw/2)*GRID;
          const cost=(cx-item.anchor)**2+ycost;
          if(cost<bestCost){bestCost=cost;bestX=x;bestY=y;}
        }
      }
      if(bestX<0)return null;
      for(let y=bestY;y<bestY+rh;y++){
        occupancy.fill(1,y*NX+bestX,y*NX+bestX+rw);
      }
      const cx=(bestX+rw/2)*GRID, cy=(bestY+rh/2)*GRID;
      result.push({...item,x:cx,y:cy+(item.ascent-item.descent)/2,
        rect:[bestX*GRID,bestY*GRID,(bestX+rw)*GRID,(bestY+rh)*GRID]});
    }
    return {items:result,scale,height,width:CLOUD_WIDTH};
  }
  // Target the same dramatic sizing as the previously generated cloud.
  // Reduce only the *global* scale if this font is wider or taller.
  for(let step=0;step<=15;step++){
    const scale=.86-step*.035;
    for(const order of [0,1]){
      const layout=attempt(scale,order,230);
      if(layout)return layout;
    }
  }
  // For other extremely dense datasets, allow a little more displacement.
  for(let step=0;step<=10;step++){
    const layout=attempt(.48-step*.025,0,320);
    if(layout)return layout;
  }
  throw new Error("The activity list could not be packed into the test-strip footprint.");
}

function rangeName(first,last) {
  const a=String.fromCharCode(65+first), b=String.fromCharCode(65+last);
  return a===b?a:a+"–"+b;
}
function cellRanges(indices) {
  const ranges=[];
  for(const i of indices){
    const last=ranges.at(-1);
    if(last && last[1]+1===i)last[1]=i;
    else ranges.push([i,i]);
  }
  return ranges.map(([a,b])=>rangeName(a,b)).join(", ");
}
/** Exact A–Y source cells for a word or spatial selection. Disconnected
 * occurrences are highlighted separately, not as a continuous min/max range. */
export function relatedCellIndices(data, selection) {
  if (selection?.type === "cell") {
    return Number.isInteger(selection.index) && data.cells[selection.index] ? [selection.index] : [];
  }
  if (selection?.type === "word") {
    return data.cells.map((cell,index) => cell.terms[selection.key] > 0 ? index : -1)
      .filter(index => index >= 0);
  }
  return [];
}

function svgElement(name, attrs={}) {
  const el=document.createElementNS(NS,name);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}

export async function mountWordCloudMode(data, geometry, controller) {
  const strip=document.getElementById("strip-map");
  const bar=document.getElementById("normalized-bar");
  const layer=document.getElementById("word-cloud-layer");
  const title=document.getElementById("strip-title");
  const hitLayer=bar.querySelector(".hit-layer");
  const levelButton=document.querySelector('[data-strip-mode="level"]');
  const wordsButton=document.querySelector('[data-strip-mode="words"]');
  if(!strip||!bar||!layer||!title||!hitLayer||!levelButton||!wordsButton)
    throw new Error("The word-cloud mode controls are missing.");
  const runs=makeWordRuns(data);
  if(!geometry.width || !geometry.height)throw new Error("Invalid test-strip geometry.");

  // Use the exact computed page font. If General Sans is installed in the
  // original fonts/ folder, wait for it before measuring. Otherwise both
  // the page and cloud use the same browser fallback.
  const fontFamily=getComputedStyle(title).fontFamily;
  if(document.fonts){
    try{await document.fonts.load('700 18px '+fontFamily);}catch{}
    try{await document.fonts.ready;}catch{}
  }
  layer.style.setProperty("--wc-font-family",fontFamily);
  const ctx=document.createElement("canvas").getContext("2d");
  if(!ctx)throw new Error("Text measurement is unavailable.");
  ctx.textAlign="center";
  ctx.textBaseline="alphabetic";
  function measure(term,size){
    ctx.font="700 "+size+"px "+fontFamily;
    const m=ctx.measureText(term);
    return {
      width:Math.max(m.width,(m.actualBoundingBoxLeft||0)+(m.actualBoundingBoxRight||0)),
      ascent:m.actualBoundingBoxAscent||size*.78,
      descent:Number.isFinite(m.actualBoundingBoxDescent)?Math.max(0,m.actualBoundingBoxDescent):size*.22
    };
  }

  // Actual guide rectangle ratio, not a hand-entered approximation.
  const height=CLOUD_WIDTH*geometry.height/geometry.width;
  const layout=packWords(runs,measure,height);
  const svg=svgElement("svg",{viewBox:`0 0 ${CLOUD_WIDTH} ${height}`,
    preserveAspectRatio:"none",role:"group",
    "aria-label":"Activity word cloud, A through Y, colored by activity category"});
  // Draw the 25 cell backgrounds and faint boundaries before the text.
  // They share the viewBox of the cloud and cannot intercept pointer events.
  const cellWidth=CLOUD_WIDTH/data.cells.length;
  const cellGrid=svgElement("g",{class:"wc-cell-grid","aria-hidden":"true","pointer-events":"none"});
  const cellBackgrounds=data.cells.map((cell,index)=>{
    const rect=svgElement("rect",{class:"wc-cell-background",x:index*cellWidth,y:0,
      width:cellWidth,height,"data-cell-index":index,"pointer-events":"none"});
    cellGrid.append(rect);
    return rect;
  });
  for(let index=0;index<=data.cells.length;index++){
    const x=index*cellWidth;
    cellGrid.append(svgElement("line",{class:"wc-cell-boundary",x1:x,y1:0,x2:x,y2:height,
      "vector-effect":"non-scaling-stroke","pointer-events":"none"}));
  }
  svg.append(cellGrid);
  const allWords=layout.items.map(item=>{
    const node=svgElement("text",{
      class:"wc-word",x:item.x,y:item.y,"font-size":item.size,
      "text-anchor":"middle",fill:WORD_COLORS[item.category].color,
      tabindex:"-1",role:"button","aria-pressed":"false",
      "aria-label":`${item.term}, ${item.count} mentions in cells ${rangeName(item.first,item.last)}. ${WORD_COLORS[item.category].label}.`
    });
    node.textContent=item.term;
    svg.append(node);
    return {...item,node};
  });
  layer.replaceChildren(svg);

  const tooltip=document.createElement("div");
  tooltip.className="wc-tooltip";
  tooltip.hidden=true;
  tooltip.setAttribute("role","status");
  const tooltipTitle=document.createElement("strong");
  const tooltipInfo=document.createElement("span");
  const tooltipMore=document.createElement("span");
  tooltip.append(tooltipTitle,tooltipInfo,tooltipMore);
  document.body.append(tooltip);
  const hideTip=()=>{tooltip.hidden=true;};
  function positionTip(x,y){
    tooltip.hidden=false;
    const w=tooltip.offsetWidth,h=tooltip.offsetHeight;
    const left=Math.max(8,Math.min(window.innerWidth-w-8,x+14));
    const top=y+18+h<=window.innerHeight-8?y+18:Math.max(8,y-h-14);
    tooltip.style.left=left+"px";tooltip.style.top=top+"px";
  }
  function termTip(w,x,y){
    const indices=data.cells.map((c,i)=>c.terms[w.term]?i:-1).filter(i=>i>=0);
    const total=sum(data.cells.map(c=>c.terms[w.term]||0));
    tooltipTitle.textContent=w.term;
    tooltipTitle.style.color=WORD_COLORS[w.category].color;
    tooltipInfo.textContent=`${w.count} mention${w.count===1?"":"s"} in ${rangeName(w.first,w.last)} · ${total} across ${cellRanges(indices)}`;
    tooltipMore.textContent=WORD_COLORS[w.category].label;
    positionTip(x,y);
  }
  function cellTip(index,x,y){
    const c=data.cells[index];
    tooltipTitle.textContent="Cell "+c.label;
    tooltipTitle.style.color="#414042";
    tooltipInfo.textContent=Object.keys(c.terms).length+" distinct activities · "+sum(Object.values(c.terms))+" mentions";
    tooltipMore.textContent="";
    positionTip(x,y);
  }
  const nodePoint=node=>{const r=node.getBoundingClientRect();return [r.left+r.width/2,r.bottom];};
  const indexAtX=x=>{
    const r=bar.getBoundingClientRect();
    return Math.min(24,Math.max(0,Math.floor((x-r.left)/Math.max(1,r.width)*25)));
  };
  const active=()=>strip.dataset.mode==="words";
  let transient=null,locked=null,scaleZone=null;
  const selection=()=>scaleZone!==null?{type:"category",key:scaleZone}:transient||locked;
  const same=(a,b)=>a&&b&&a.type===b.type&&a.key===b.key;
  function renderSelection(){
    const current=active()?selection():null;
    const highlighted=new Set(relatedCellIndices(data,current));
    cellBackgrounds.forEach((rect,index)=>rect.classList.toggle("is-highlighted",highlighted.has(index)));
    for(const w of allWords){
      let match=true;
      if(current?.type==="word")match=w.term===current.key;
      if(current?.type==="category")match=w.category===current.key;
      if(current?.type==="cell")match=current.index>=w.first&&current.index<=w.last&&Boolean(data.cells[current.index].terms[w.term]);
      w.node.classList.toggle("is-muted",!match);
      w.node.setAttribute("aria-pressed",String(active()&&locked?.type==="word"&&locked.key===w.term));
    }
  }
  function clearSelection(){transient=locked=null;scaleZone=null;hideTip();renderSelection();}
  function setMode(mode){
    const words=mode==="words";
    clearSelection();
    controller?.clear();
    strip.dataset.mode=words?"words":"level";
    levelButton.setAttribute("aria-pressed",String(!words));
    wordsButton.setAttribute("aria-pressed",String(words));
    layer.setAttribute("aria-hidden",String(!words));
    bar.setAttribute("aria-label",words?"Activity word cloud, A through Y":"Activity preferences, A through Y");
    title.textContent=words?"Test Strip — Mapping Activities":"Test Strip — Mapping Activity Level";
    for(const w of allWords)w.node.setAttribute("tabindex",words?"0":"-1");
    document.dispatchEvent(new CustomEvent("chromatogram:strip-mode",{detail:{mode:strip.dataset.mode}}));
    renderSelection();
  }

  for(const w of allWords){
    const chosen={type:"word",key:w.term,word:w};
    const inspectAt=event=>{
      if(!active())return;
      transient=chosen;renderSelection();
      controller?.inspectIndex(indexAtX(event.clientX));
      termTip(w,event.clientX,event.clientY);
    };
    w.node.addEventListener("pointerenter",inspectAt);
    w.node.addEventListener("pointermove",inspectAt);
    w.node.addEventListener("pointerleave",()=>{
      if(!active())return;
      if(same(transient,chosen))transient=null;
      hideTip();controller?.clear();renderSelection();
    });
    w.node.addEventListener("focus",()=>{
      if(!active())return;
      transient=chosen;renderSelection();
      controller?.inspectIndex(Math.min(24,Math.floor(w.anchor/(CLOUD_WIDTH/25))));
      termTip(w,...nodePoint(w.node));
    });
    w.node.addEventListener("blur",()=>{
      if(same(transient,chosen))transient=null;
      hideTip();controller?.clear();renderSelection();
    });
    const lock=()=>{
      if(!active())return;
      locked=same(locked,chosen)?null:chosen;
      transient=chosen;renderSelection();
    };
    w.node.addEventListener("click",lock);
    w.node.addEventListener("keydown",event=>{
      if(event.key==="Enter"||event.key===" "){event.preventDefault();lock();}
    });
  }
  // Existing cell buttons remain live in gaps and accessible by keyboard.
  function inspectCell(event){
    if(!active())return;
    const node=event.target.closest?.(".hit-cell");
    if(!node)return;
    const index=Number(node.dataset.cellIndex);
    if(!data.cells[index])return;
    transient={type:"cell",key:String(index),index};
    renderSelection();
    const point=event.type==="focusin"?nodePoint(node):[event.clientX,event.clientY];
    cellTip(index,...point);
  }
  hitLayer.addEventListener("pointerover",inspectCell);
  hitLayer.addEventListener("pointermove",inspectCell);
  hitLayer.addEventListener("focusin",inspectCell);
  hitLayer.addEventListener("pointerleave",()=>{
    if(transient?.type==="cell")transient=null;
    hideTip();renderSelection();
  });
  hitLayer.addEventListener("focusout",event=>{
    if(!hitLayer.contains(event.relatedTarget)){
      if(transient?.type==="cell")transient=null;
      hideTip();renderSelection();
    }
  });
  hitLayer.addEventListener("click",event=>{
    if(!active())return;
    const node=event.target.closest?.(".hit-cell");
    if(!node)return;
    const index=Number(node.dataset.cellIndex);
    const chosen={type:"cell",key:String(index),index};
    locked=same(locked,chosen)?null:chosen;
    renderSelection();
  });
  document.addEventListener("chromatogram:scale-zone",event=>{
    scaleZone=SCALE_ZONES[event.detail?.zone]||null;
    renderSelection();
  });
  document.addEventListener("pointerdown",event=>{
    if(active()&&!bar.contains(event.target)){
      locked=transient=null;
      hideTip();renderSelection();
    }
  });
  document.addEventListener("keydown",event=>{
    if(active()&&event.key==="Escape"){clearSelection();controller?.clear();}
  });
  window.addEventListener("scroll",hideTip,{passive:true});
  window.addEventListener("blur",hideTip);

  levelButton.addEventListener("click",()=>setMode("level"));
  wordsButton.addEventListener("click",()=>setMode("words"));
  wordsButton.disabled=false;
  setMode("level");
  return { setMode, layout };  // also useful for integration testing
}
