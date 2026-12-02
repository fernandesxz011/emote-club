import {parseArcHeading} from './script-arcs.js';

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 200;
const MAX_TEXT_CHARACTERS = 200000;
const MAX_TEXT_ITEMS = 100000;
const PDF_TIMEOUT_MS = 45000;
const TEXT_TOO_LARGE = 'O roteiro ultrapassa o limite de 200 mil caracteres. Divida-o em arquivos menores.';
const PDF_TOO_COMPLEX = 'Este PDF é complexo demais para leitura local. Divida o roteiro em arquivos menores.';
const NO_PDF_TEXT = 'Este PDF não contém texto selecionável. Ele pode ser digitalizado; use uma versão com OCR ou exporte o roteiro como PDF com texto.';
const NO_COLUMN_D = 'Não foi possível identificar com segurança a quarta coluna (D) da tabela neste PDF. Exporte a planilha com as bordas das colunas visíveis e tente novamente.';
const GEOMETRY_OPS = {save:10,restore:11,transform:12,stroke:20,closeStroke:21,fillStroke:24,eoFillStroke:25,closeFillStroke:26,closeEOFillStroke:27,endPath:28,clip:29,eoClip:30,paintFormXObjectBegin:74,paintFormXObjectEnd:75,constructPath:91};
let pdfLibrary;

function matrixMultiply(a,b) {
  return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
}
function transformedPoint(matrix,x,y) {return [matrix[0]*x+matrix[2]*y+matrix[4],matrix[1]*x+matrix[3]*y+matrix[5]];}
function intersectBox(a,b) {const box=[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])];return box[0]<=box[2]&&box[1]<=box[3]?box:null;}
function mergedIntervals(intervals,tolerance=1) {
  const result=[];
  for(const pair of intervals.slice().sort((a,b)=>a[0]-b[0])) {
    const last=result[result.length-1];
    if(last&&pair[0]<=last[1]+tolerance)last[1]=Math.max(last[1],pair[1]);
    else result.push(pair.slice());
  }
  return result;
}
function clusteredLines(lines) {
  const groups=[];
  for(const line of lines.slice().sort((a,b)=>a[0]-b[0])) {
    let group=groups[groups.length-1];
    if(!group||line[0]-group.coordinate>1){group={coordinate:line[0],count:0,intervals:[]};groups.push(group);}
    group.coordinate=(group.coordinate*group.count+line[0])/(++group.count);
    group.intervals.push([line[1],line[2]]);
  }
  return groups.map(group=>({...group,intervals:mergedIntervals(group.intervals)}));
}

/** Recover visible table borders in PDF coordinates, respecting graphics transforms and rectangular clips. */
export function collectPdfTableGeometry(operatorList,view,rotation=0) {
  if(rotation!==0)throw new Error('PDFs rotacionados não permitem identificar a coluna D com segurança. Exporte a planilha sem rotação.');
  if(!Array.isArray(view)||view.length!==4||!view.every(Number.isFinite)||!Array.isArray(operatorList?.fnArray)||!Array.isArray(operatorList?.argsArray)||operatorList.fnArray.length>100000)throw new Error(PDF_TOO_COMPLEX);
  const stacks=[];
  let state={matrix:[1,0,0,1,0,0],clip:view.slice(),complexClip:false};
  let pendingClip=false;
  let coordinates=0;
  const groups=[];
  const save=()=>stacks.push({matrix:state.matrix.slice(),clip:state.clip?.slice()||null,complexClip:state.complexClip});
  const restore=()=>{if(!stacks.length)throw new Error(NO_COLUMN_D);state=stacks.pop();};
  const applyMatrix=matrix=>{if(!matrix||matrix.length!==6||!Array.from(matrix).every(Number.isFinite))throw new Error(NO_COLUMN_D);state.matrix=matrixMultiply(state.matrix,matrix);};
  for(let index=0;index<operatorList.fnArray.length;index++) {
    const op=operatorList.fnArray[index],args=operatorList.argsArray[index];
    if(op===GEOMETRY_OPS.save){save();continue;}
    if(op===GEOMETRY_OPS.restore){restore();continue;}
    if(op===GEOMETRY_OPS.transform){applyMatrix(args);continue;}
    if(op===GEOMETRY_OPS.paintFormXObjectBegin){save();if(args?.[0])applyMatrix(args[0]);if(args?.[1])state.complexClip=true;continue;}
    if(op===GEOMETRY_OPS.paintFormXObjectEnd){restore();continue;}
    if(op===GEOMETRY_OPS.clip||op===GEOMETRY_OPS.eoClip){pendingClip=true;continue;}
    if(op!==GEOMETRY_OPS.constructPath)continue;
    const paint=args?.[0],data=args?.[1]?.[0];
    if(!data){if(pendingClip)state.complexClip=true;pendingClip=false;continue;}
    if((coordinates+=data.length)>1000000)throw new Error(PDF_TOO_COMPLEX);
    let current=null,start=null;
    const segments=[];
    let curved=false;
    for(let cursor=0;cursor<data.length;) {
      const draw=data[cursor++];
      if(draw===4){if(current&&start)segments.push([current,start]);current=start;continue;}
      const count=draw===0||draw===1?2:draw===2?6:draw===3?4:0;
      if(!count||cursor+count>data.length)throw new Error(NO_COLUMN_D);
      const values=Array.from(data.subarray?data.subarray(cursor,cursor+count):data.slice(cursor,cursor+count));
      if(!values.every(Number.isFinite))throw new Error(NO_COLUMN_D);
      const point=transformedPoint(state.matrix,values[count-2],values[count-1]);
      cursor+=count;
      if(draw===0){start=point;current=point;continue;}
      if(draw===1&&current)segments.push([current,point]);else curved=true;
      current=point;
    }
    if(pendingClip) {
      const points=segments.flat();
      const xs=[...new Set(points.map(point=>Math.round(point[0]*1000)/1000))];
      const ys=[...new Set(points.map(point=>Math.round(point[1]*1000)/1000))];
      if(!curved&&segments.length===4&&xs.length===2&&ys.length===2&&segments.every(([a,b])=>Math.abs(a[0]-b[0])<.01||Math.abs(a[1]-b[1])<.01)) {
        const box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
        state.clip=state.clip?intersectBox(state.clip,box):null;
      } else state.complexClip=true;
      pendingClip=false;
    }
    if(state.complexClip||!state.clip||![20,21,24,25,26,27].includes(paint))continue;
    let group=groups.find(group=>group.clip.every((value,i)=>Math.abs(value-state.clip[i])<=1));
    if(!group){group={clip:state.clip.slice(),vertical:[],horizontal:[]};groups.push(group);}
    for(const [a,b] of segments) {
      if(Math.abs(a[0]-b[0])<=.8&&Math.abs(a[1]-b[1])>=3) {
        const x=(a[0]+b[0])/2,lo=Math.max(Math.min(a[1],b[1]),state.clip[1]),hi=Math.min(Math.max(a[1],b[1]),state.clip[3]);
        if(x>=state.clip[0]-.8&&x<=state.clip[2]+.8&&hi-lo>=3)group.vertical.push([x,lo,hi]);
      } else if(Math.abs(a[1]-b[1])<=.8&&Math.abs(a[0]-b[0])>=3) {
        const y=(a[1]+b[1])/2,lo=Math.max(Math.min(a[0],b[0]),state.clip[0]),hi=Math.min(Math.max(a[0],b[0]),state.clip[2]);
        if(y>=state.clip[1]-.8&&y<=state.clip[3]+.8&&hi-lo>=3)group.horizontal.push([y,lo,hi]);
      }
    }
  }
  const candidates=[],frames=[];
  const minimumHeight=Math.max(24,(view[3]-view[1])*.07);
  for(const group of groups) {
    const vertical=clusteredLines(group.vertical).filter(line=>line.intervals.reduce((sum,pair)=>sum+pair[1]-pair[0],0)>=6);
    const horizontal=clusteredLines(group.horizontal);
    if(vertical.length>=2&&horizontal.length>=2)frames.push({vertical,horizontal});
    if(vertical.length<5)continue;
    const x=vertical.map(line=>line.coordinate);
    if(x.slice(1).some((value,i)=>value-x[i]<5))continue;
    const rows=horizontal.filter(line=>line.intervals.some(pair=>pair[0]<=x[0]+2&&pair[1]>=x[x.length-1]-2));
    if(rows.length<2)continue;
    const bottom=rows[0].coordinate,top=rows[rows.length-1].coordinate;
    if(top-bottom<minimumHeight)continue;
    candidates.push({x,vertical,horizontal,box:[x[0],bottom,x[x.length-1],top],pageWidth:view[2]-view[0]});
  }
  return {candidates,frames,view:view.slice()};
}

function sameColumns(a,b) {return a.length===b.length&&a.every((value,i)=>Math.abs(value-b[i])<=2);}
export function choosePdfTableColumns(geometries) {
  const groups=[];
  for(const geometry of geometries)for(const candidate of geometry.candidates) {
    let group=groups.find(group=>sameColumns(group.x,candidate.x));
    if(!group){group={x:candidate.x,count:0};groups.push(group);}
    group.count++;
  }
  groups.sort((a,b)=>b.count-a.count||b.x.length-a.x.length);
  if(!groups.length)throw new Error(NO_COLUMN_D);
  if(groups[1]&&groups[0].count===groups[1].count)throw new Error(NO_COLUMN_D);
  return groups[0].x;
}

/** Return only cells bounded by the fourth and fifth vertical borders of the dominant table. */
function selectPdfColumn(geometry,reference,index) {
  const regions=[];
  const cells=[];
  const left=reference[index],right=reference[index+1];
  for(const candidate of geometry.candidates) {
    // Merged title/cover cells can omit borders; they are not column-D cells.
    if(!sameColumns(candidate.x,reference)) {
      if(!candidate.x.every(value=>reference.some(border=>Math.abs(value-border)<=2)))throw new Error(NO_COLUMN_D);
      continue;
    }
    const a=candidate.vertical[index],b=candidate.vertical[index+1];
    const candidateRegions=[];
    for(const first of a.intervals)for(const second of b.intervals) {
      const low=Math.max(first[0],second[0],candidate.box[1]),high=Math.min(first[1],second[1],candidate.box[3]);
      if(high-low>=3)candidateRegions.push([low,high]);
    }
    const merged=mergedIntervals(candidateRegions);
    // A merged cover page can expose all column borders only in a tiny repeated metadata row.
    if(merged.reduce((sum,pair)=>sum+pair[1]-pair[0],0)<Math.max(15,(candidate.box[3]-candidate.box[1])*.12))continue;
    regions.push(...merged);
    for(const [low,high] of merged) {
      const cuts=[low,...candidate.horizontal.filter(row=>row.coordinate>low+1&&row.coordinate<high-1&&row.intervals.some(pair=>pair[0]<=left+2&&pair[1]>=right-2)).map(row=>row.coordinate),high].sort((a,b)=>a-b);
      for(let cut=1;cut<cuts.length;cut++)if(cuts[cut]-cuts[cut-1]>=3)cells.push([cuts[cut-1],cuts[cut]]);
    }
  }
  return {left,right,regions:mergedIntervals(regions),cells:cells.filter((cell,i)=>cells.findIndex(other=>Math.abs(cell[0]-other[0])<=1&&Math.abs(cell[1]-other[1])<=1)===i),view:geometry.view};
}

export function selectPdfColumnD(geometry,reference) {return selectPdfColumn(geometry,reference,3);}

export function collectPdfColumnDText(items,column,maxCharacters=MAX_TEXT_CHARACTERS,contextColumn=false) {
  const selected=items.filter(item=>{
    const point=position(item);
    if(!point||!item.str?.trim())return false;
    const left=Math.min(point.x,point.x+point.width),right=Math.max(point.x,point.x+point.width);
    return left>=column.left-.7&&right<=column.right+.7&&column.regions.some(([low,high])=>point.y>=low-.7&&point.y<=high+.7);
  }).sort((a,b)=>b.transform[5]-a.transform[5]||a.transform[4]-b.transform[4]);
  if(selected.some(item=>Math.abs(item.transform[1])>Math.abs(item.transform[0])*.2||Math.abs(item.transform[2])>Math.abs(item.transform[3])*.2))throw new Error('O texto da tabela está rotacionado. Exporte a planilha sem rotação para identificar a coluna D.');
  const rows=[];
  for(const item of selected) {
    const point=position(item);
    let row=rows[rows.length-1];
    if(!row||Math.abs(row.y-point.y)>Math.max(1,Math.min(row.height,point.height)*.4)){row={y:point.y,height:point.height,items:[]};rows.push(row);}
    row.items.push(item);
  }
  const collector=createPdfTextCollector(maxCharacters);
  for(const row of rows) {
    row.items.sort((a,b)=>a.transform[4]-b.transform[4]);
    const label=row.items.map(item=>item.str).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
    if((contextColumn?/^(?:c|falas?(?:\s*\[(?:br|pt-br)\])?)$/:/^(?:d|descricao(?: da)? cena)$/).test(label))continue;
    collector.write(row.items.map((item,index)=>({...item,hasEOL:index===row.items.length-1})));
  }
  return collector.finish();
}

function pdfArcHeadings(items,geometry,reference,columns,blocks) {
  const rows=[];
  for(const item of items.filter(item=>typeof item.str==='string'&&item.str.trim()&&position(item)).sort((a,b)=>b.transform[5]-a.transform[5]||a.transform[4]-b.transform[4])) {
    const point=position(item);
    let row=rows[rows.length-1];
    if(!row||Math.abs(row.y-point.y)>Math.max(1,Math.min(row.height,point.height)*.4)){row={y:point.y,height:point.height,items:[]};rows.push(row);}
    row.items.push(item);
  }
  const left=reference[0],right=reference[reference.length-1];
  const frames=geometry.frames||geometry.candidates;
  const headings=[];
  for(const block of blocks) {
    const arc=parseArcHeading(block.text);
    if(!arc)continue;
    const positions=items.map(position).filter(point=>point&&point.x>=columns[3].left-.7&&point.x+point.width<=columns[3].right+.7&&point.y>=block.cell[0]-.7&&point.y<=block.cell[1]+.7);
    if(positions.length)headings.push({y:Math.max(...positions.map(point=>point.y)),arc:arc.id});
  }
  for(const row of rows) {
    if(row.items.reduce((sum,item)=>sum+item.str.length,0)>120)continue;
    if(row.items.some(item=>Math.abs(item.transform[1])>Math.abs(item.transform[0])*.2||Math.abs(item.transform[2])>Math.abs(item.transform[3])*.2))continue;
    const collector=createPdfTextCollector(200);
    collector.write(row.items.slice().sort((a,b)=>a.transform[4]-b.transform[4]));
    const arc=parseArcHeading(collector.finish());
    if(!arc)continue;
    const minX=Math.min(...row.items.map(item=>Math.min(position(item).x,position(item).x+item.width)));
    const maxX=Math.max(...row.items.map(item=>Math.max(position(item).x,position(item).x+item.width)));
    if(minX<left-.7||maxX>right+.7)continue;
    const columnIndex=columns.findIndex(column=>minX>=column.left-.7&&maxX<=column.right+.7&&column.regions.some(([low,high])=>row.y>=low-.7&&row.y<=high+.7));
    if(columnIndex>=0) {
      // A spoken "Arco 3" in C (or text in another data column) is never a section heading.
      if(columnIndex!==3||!blocks.some(block=>row.y>=block.cell[0]-.7&&row.y<=block.cell[1]+.7&&parseArcHeading(block.text)?.id===arc.id))continue;
      headings.push({y:row.y,arc:arc.id});
      continue;
    }
    const inMergedRow=frames.some(frame=>{
      const a=frame.vertical.find(line=>Math.abs(line.coordinate-left)<=2);
      const b=frame.vertical.find(line=>Math.abs(line.coordinate-right)<=2);
      if(!a||!b||![a,b].every(line=>line.intervals.some(([low,high])=>row.y>=low-.7&&row.y<=high+.7)))return false;
      if(frame.vertical.some(line=>line.coordinate>left+2&&line.coordinate<right-2&&line.intervals.some(([low,high])=>row.y>low+.7&&row.y<high-.7)))return false;
      const bounds=frame.horizontal.filter(line=>line.intervals.some(pair=>pair[0]<=left+2&&pair[1]>=right-2)).map(line=>line.coordinate);
      return bounds.some(y=>y<row.y)&&bounds.some(y=>y>row.y);
    });
    const justAboveTable=geometry.candidates.some(candidate=>sameColumns(candidate.x,reference)&&row.y>candidate.box[3]&&row.y-candidate.box[3]<=Math.max(24,row.height*4));
    if(inMergedRow||justAboveTable)headings.push({y:row.y,arc:arc.id});
  }
  return headings.sort((a,b)=>b.y-a.y).filter((heading,index,all)=>!index||heading.arc!==all[index-1].arc||Math.abs(heading.y-all[index-1].y)>1);
}

/** Build document offsets without putting section headings into columns D or C. */
export function createPdfArcCollector() {
  const markers=[];
  return {
    write(pageMarkers,offset) {
      for(const marker of pageMarkers) {
        if(markers.length>=10000)throw new Error(PDF_TOO_COMPLEX);
        markers.push({offset:marker.offset+offset,arc:marker.arc});
      }
    },
    finish(length) {
      const sections=[];
      let active=null,start=0;
      for(const marker of markers) {
        const offset=Math.min(marker.offset,length);
        if(marker.arc===active)continue;
        if(active&&offset>=start)sections.push({start,end:offset,arc:active});
        active=marker.arc;start=offset;
      }
      if(active&&length>=start)sections.push({start,end:length,arc:active});
      return sections;
    },
  };
}

/** Offsets identify physical D cells; C is returned separately and never participates in scene analysis. */
export function collectPdfScriptPage(items,geometry,reference,maxText=MAX_TEXT_CHARACTERS,maxContext=MAX_TEXT_CHARACTERS) {
  const columns=reference.slice(0,-1).map((_,index)=>selectPdfColumn(geometry,reference,index));
  const d=columns[3],c=columns[2];
  let blocks=[];
  let textLength=0;
  for(const cell of d.cells.slice().sort((a,b)=>b[1]-a[1])) {
    const text=collectPdfColumnDText(items,{...d,regions:[cell]},maxText-textLength);
    if(!text)continue;
    textLength+=text.length+(blocks.length?2:0);
    if(textLength>maxText)throw new Error(TEXT_TOO_LARGE);
    blocks.push({cell,text});
  }
  const headings=pdfArcHeadings(items,geometry,reference,columns,blocks);
  blocks=blocks.filter(block=>!parseArcHeading(block.text)||!headings.some(heading=>heading.y>=block.cell[0]-.7&&heading.y<=block.cell[1]+.7));
  if(!blocks.length)return {text:'',contextRows:[],contextCharacters:0,arcMarkers:headings.map(heading=>({offset:0,arc:heading.arc}))};
  const contexts=[];
  let contextCharacters=0;
  for(const cell of c.cells) {
    if(!blocks.some(block=>Math.min(block.cell[1],cell[1])-Math.max(block.cell[0],cell[0])>1))continue;
    const text=collectPdfColumnDText(items,{...c,regions:[cell]},maxContext-contextCharacters,true);
    if(!text)continue;
    contextCharacters+=text.length;
    if(contextCharacters>maxContext)throw new Error('O texto da coluna C ultrapassa o limite de 200 mil caracteres. Divida o documento.');
    contexts.push({cell,text});
  }
  const textParts=[],contextRows=[];
  let offset=0;
  for(const block of blocks) {
    if(textParts.length)offset+=2;
    const start=offset;
    block.start=start;
    textParts.push(block.text);
    offset+=block.text.length;
    const matches=contexts.filter(context=>Math.min(block.cell[1],context.cell[1])-Math.max(block.cell[0],context.cell[0])>1).sort((a,b)=>b.cell[1]-a.cell[1]);
    if(matches.length)contextRows.push({start,end:offset,text:matches.length===1?matches[0].text:matches.map(context=>context.text).join('\n\n')});
  }
  const arcMarkers=headings.map(heading=>({offset:blocks.find(block=>block.cell[1]<=heading.y+.7)?.start??offset,arc:heading.arc}));
  return {text:textParts.join('\n\n'),contextRows,contextCharacters,arcMarkers};
}

function validatePdfFile(file) {
  if (!file || typeof file.name !== 'string' || !/\.pdf$/i.test(file.name) ||
      typeof file.arrayBuffer !== 'function' || !Number.isSafeInteger(file.size) || file.size < 0) {
    throw new TypeError('Selecione um arquivo PDF válido.');
  }
  const type = typeof file.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
  if (!['', 'application/pdf', 'application/octet-stream'].includes(type)) throw new Error('O tipo do arquivo não corresponde a um PDF.');
  if (!file.size) throw new Error('O documento está vazio.');
  if (file.size > MAX_PDF_BYTES) throw new Error('O arquivo ultrapassa o limite de 10 MB.');
}

function position(item) {
  if (!Array.isArray(item.transform) || item.transform.length < 6 ||
      !item.transform.every(Number.isFinite) || !Number.isFinite(item.width)) return null;
  return {x: item.transform[4], y: item.transform[5], width: item.width,
    height: Math.max(1, Math.abs(item.height) || Math.hypot(item.transform[2], item.transform[3]) || 12)};
}

/** Collect streamed PDF text without losing line boundaries between chunks. */
export function createPdfTextCollector(maxCharacters = MAX_TEXT_CHARACTERS) {
  if (!Number.isInteger(maxCharacters) || maxCharacters < 0 || maxCharacters > MAX_TEXT_CHARACTERS) throw new RangeError('Limite de texto inválido.');
  const pieces = [];
  let length = 0;
  let items = 0;
  let previous = null;
  let tail = '';
  const append = text => {
    if (length + text.length > maxCharacters) throw new Error(TEXT_TOO_LARGE);
    pieces.push(text);
    length += text.length;
    if (text) tail = text.slice(-1);
  };
  const newline = () => {if (length && tail !== '\n') append('\n'); previous = null;};
  return {
    write(chunk) {
      if (!Array.isArray(chunk)) throw new TypeError('Conteúdo de texto do PDF inválido.');
      for (const item of chunk) {
        if (++items > MAX_TEXT_ITEMS) throw new Error(PDF_TOO_COMPLEX);
        if (!item || typeof item.str !== 'string') continue;
        const text = item.str.replace(/\r\n?/g, '\n').replace(/[\t\f\v\u00a0]/g, ' ');
        const current = position(item);
        if (text) {
          const movedLine = previous && current && (
            Math.abs(current.y - previous.y) > Math.max(1, Math.min(current.height, previous.height) * .45) ||
            current.x < previous.x - Math.max(current.height, previous.height)
          );
          if (movedLine) newline();
          if (length && tail !== '\n' && !/\s/.test(tail) && !/^\s/.test(text)) {
            const gap = previous && current ? current.x - (previous.x + previous.width) : null;
            // Adjacent glyph runs belong to the same word; a visible gap separates words.
            if (gap === null || gap > Math.max(.5, Math.min(current.height, previous.height) * .12)) append(' ');
          }
          append(text);
          previous = current;
        }
        if (item.hasEOL) newline();
      }
    },
    finish() {return pieces.join('').trim();},
    get itemCount() {return items;},
  };
}

async function loadPdfLibrary() {
  if (!pdfLibrary) {
    pdfLibrary = import('./vendor/pdfjs/pdf.min.mjs').catch(() => {
      pdfLibrary = null;
      throw new Error('Não foi possível carregar o leitor de PDF. Atualize a página e tente novamente.');
    });
  }
  return pdfLibrary;
}

/** Extract D plus separately associated C context; forms, annotations and scripts are never rendered. */
export async function readPdfScript(file) {
  validatePdfFile(file);
  const buffer = await file.arrayBuffer();
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > MAX_PDF_BYTES) throw new Error('O arquivo ultrapassa o limite de 10 MB.');
  const data = new Uint8Array(buffer);
  const header = new TextDecoder('latin1').decode(data.subarray(0, 1024));
  if (!header.includes('%PDF-')) throw new Error('O arquivo não parece ser um PDF válido. Exporte o roteiro novamente.');
  if (typeof Worker !== 'function') throw new Error('Este navegador não oferece suporte à leitura de PDF. Atualize o navegador e tente novamente.');
  let loadingTask;
  let streamReader;
  let stopped = false;
  let timedOut = false;
  let timer;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (streamReader) await streamReader.cancel().catch(() => {});
    if (loadingTask) await loadingTask.destroy().catch(() => {});
  };
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      void stop();
      reject(new Error('A leitura deste PDF demorou demais. Divida o roteiro em arquivos menores e tente novamente.'));
    }, PDF_TIMEOUT_MS);
  });
  const extract = async () => {
    const library = await loadPdfLibrary();
    if (stopped) throw new Error('Leitura de PDF interrompida.');
    library.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    loadingTask = library.getDocument({
      data,
      cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
      disableFontFace: true,
      useSystemFonts: true,
      useWasm: false,
      enableXfa: false,
      stopAtErrors: true,
      // Skipping every image alters optimized clipping paths in PDF.js. Keep bounded images so table borders remain intact.
      maxImageSize: 16000000,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      disableWorkerRendering: true,
      verbosity: 0,
    });
    const document = await loadingTask.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new Error('O PDF ultrapassa o limite de 200 páginas. Divida o documento e tente novamente.');
    const geometries=[];
    for(let number=1;number<=document.numPages;number++) {
      if(stopped)throw new Error('Leitura de PDF interrompida.');
      const page=await document.getPage(number);
      try {
        const operations=await page.getOperatorList({annotationMode:library.AnnotationMode.DISABLE});
        geometries.push(collectPdfTableGeometry(operations,page.view,page.rotate));
      } finally {page.cleanup();}
    }
    let reference;
    try {reference=choosePdfTableColumns(geometries);} catch(error) {
      if(error.message!==NO_COLUMN_D)throw error;
      // An image-only PDF gets the OCR guidance; a text PDF without a table must never fall back to all text.
      for(let number=1;number<=document.numPages;number++) {
        const page=await document.getPage(number);
        try {
          const content=await page.getTextContent();
          if(content.items.some(item=>typeof item.str==='string'&&item.str.trim()))throw new Error(NO_COLUMN_D);
        } finally {page.cleanup();}
      }
      throw new Error(NO_PDF_TEXT);
    }
    const pages = [];
    const contextRows=[];
    const arcs=createPdfArcCollector();
    let characters = 0;
    let contextCharacters=0;
    let items = 0;
    let anyText=false;
    for (let number = 1; number <= document.numPages; number++) {
      if (stopped) throw new Error('Leitura de PDF interrompida.');
      const page = await document.getPage(number);
      try {
        const column=selectPdfColumnD(geometries[number-1],reference);
        const pageItems=[];
        streamReader = page.streamTextContent({includeMarkedContent: false, disableNormalization: false}).getReader();
        try {
          while (true) {
            const {value, done} = await streamReader.read();
            if (done) break;
            items+=value.items.length;
            if(items>MAX_TEXT_ITEMS)throw new Error(PDF_TOO_COMPLEX);
            for(const item of value.items) {
              if(typeof item.str==='string'&&item.str.trim())anyText=true;
              pageItems.push(item);
            }
          }
        } finally {streamReader.releaseLock(); streamReader = null;}
        const result=collectPdfScriptPage(pageItems,geometries[number-1],reference,MAX_TEXT_CHARACTERS-characters,MAX_TEXT_CHARACTERS-contextCharacters);
        if(!column.regions.length&&!geometries[number-1].candidates.length&&!result.arcMarkers.length&&pageItems.some(item=>typeof item.str==='string'&&item.str.trim()&&position(item)?.x>=column.left&&position(item)?.x<column.right))throw new Error(NO_COLUMN_D);
        const text=result.text;
        arcs.write(result.arcMarkers,characters+(text&&pages.length?2:0));
        contextCharacters+=result.contextCharacters;
        if (text) {
          const offset=characters+(pages.length?2:0);
          for(const row of result.contextRows)contextRows.push({start:row.start+offset,end:row.end+offset,text:row.text});
          characters = offset+text.length;
          if (characters > MAX_TEXT_CHARACTERS) throw new Error(TEXT_TOO_LARGE);
          pages.push(text);
        }
      } finally {page.cleanup();}
    }
    if (!pages.length) throw new Error(anyText?NO_COLUMN_D:NO_PDF_TEXT);
    return {text:pages.join('\n\n'),contextRows,arcSections:arcs.finish(characters)};
  };
  try {
    return await Promise.race([extract(), timeout]);
  } catch (error) {
    if (timedOut) throw new Error('A leitura deste PDF demorou demais. Divida o roteiro em arquivos menores e tente novamente.');
    if (error?.name === 'PasswordException') throw new Error('Este PDF está protegido por senha. Envie uma cópia sem senha para analisar o roteiro.');
    if (['InvalidPDFException', 'MissingPDFException', 'UnexpectedResponseException', 'FormatError'].includes(error?.name)) throw new Error('Não foi possível ler este PDF. O arquivo pode estar corrompido; exporte-o novamente.');
    throw error;
  } finally {
    clearTimeout(timer);
    await stop();
  }
}

/** Compatibility entry point: callers requesting plain text still receive column D only. */
export async function readPdfFile(file) {return (await readPdfScript(file)).text;}

