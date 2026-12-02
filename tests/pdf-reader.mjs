import test from 'node:test';
import assert from 'node:assert/strict';
import {createPdfTextCollector, readPdfFile, collectPdfTableGeometry, choosePdfTableColumns, selectPdfColumnD, collectPdfColumnDText, collectPdfScriptPage, createPdfArcCollector} from '../pdf-reader.js';
import {readSceneDocument} from '../document-reader.js';

const item = (str, x = 0, y = 100, width = str.length * 6, hasEOL = false) => ({str, transform: [12, 0, 0, 12, x, y], width, height: 12, hasEOL});

test('PDF text preserves ROSTO lines and joins glyph runs across streamed chunks', () => {
  const text = createPdfTextCollector();
  text.write([item('ROS', 0, 100, 18)]);
  text.write([item('TO', 18, 100, 12), item('FELIZ', 34, 100, 30, true)]);
  text.write([item('Subindo na moto.', 0, 80, 96, true), item('ROSTO', 0, 60, 30), item('BRAVO', 34, 60, 30)]);
  assert.equal(text.finish(), 'ROSTO FELIZ\nSubindo na moto.\nROSTO BRAVO');
});

test('PDF geometry recovers line changes even when explicit line breaks are absent', () => {
  const text = createPdfTextCollector();
  text.write([item('ROSTO FELIZ', 72, 720), item('Ação', 72, 700), item('ROSTO TRISTE', 72, 680)]);
  assert.equal(text.finish(), 'ROSTO FELIZ\nAção\nROSTO TRISTE');
});

test('PDF text respects existing whitespace, accented text and explicit empty line endings', () => {
  const text = createPdfTextCollector();
  text.write([{type: 'beginMarkedContent'}, item('ROSTO ', 0, 100, 36), item('SÉRIO', 36, 100, 30), {...item(''), hasEOL: true}, item('Olá\u00a0mundo', 0, 80)]);
  assert.equal(text.finish(), 'ROSTO SÉRIO\nOlá mundo');
});

test('PDF text is bounded before accumulating excessive strings or text items', () => {
  const text = createPdfTextCollector(10);
  assert.throws(() => text.write([item('a'.repeat(11))]), /200 mil/);
  const complex = createPdfTextCollector();
  assert.throws(() => complex.write(Array.from({length: 100001}, () => ({type: 'beginMarkedContent'}))), /complexo demais/);
  assert.throws(() => createPdfTextCollector(-1), /Limite/);
  assert.throws(() => createPdfTextCollector(200001), /Limite/);
});

test('PDF prechecks reject unsupported, empty, oversized and corrupt inputs before loading a worker', async () => {
  await assert.rejects(readPdfFile(null), /PDF válido/);
  await assert.rejects(readPdfFile(new File(['x'], 'roteiro.txt', {type: 'text/plain'})), /PDF válido/);
  await assert.rejects(readPdfFile(new File(['%PDF-1.7'], 'roteiro.pdf', {type: 'text/html'})), /tipo do arquivo/);
  await assert.rejects(readPdfFile(new File([], 'roteiro.pdf', {type: 'application/pdf'})), /vazio/);
  await assert.rejects(readPdfFile({name: 'roteiro.pdf', size: 10 * 1024 * 1024 + 1, arrayBuffer() {throw new Error('Must not read');}}), /10 MB/);
  await assert.rejects(readPdfFile(new File(['not a PDF'], 'roteiro.pdf', {type: 'application/pdf'})), /PDF válido/);
});

test('readSceneDocument routes PDFs through the PDF reader rather than treating them as UTF-8 text', async () => {
  await assert.rejects(readSceneDocument(new File(['not a PDF'], 'roteiro.PDF', {type: 'application/pdf'})), /PDF válido/);
});

const borders=[40,80,150,230,340,430,500,560];
const view=[0,0,600,800];
function pathOperation(data,paint=20){return [paint,[new Float32Array(data)],[0,0,600,800]];}
function grid(x=borders,ys=[100,180,260,340]) {
  const data=[];
  for(const column of x)data.push(0,column,ys[0],1,column,ys[ys.length-1]);
  for(const y of ys)data.push(0,x[0],y,1,x[x.length-1],y);
  return {fnArray:[91],argsArray:[pathOperation(data)]};
}

test('column D uses actual nonuniform table borders rather than page-width quarters',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  assert.deepEqual(choosePdfTableColumns([geometry]),borders);
  const column=selectPdfColumnD(geometry,borders);
  assert.equal(column.left,230);
  assert.equal(column.right,340);
  assert.deepEqual(column.regions,[[100,340]]);
});

test('table geometry honors transforms, save/restore and rectangular clipping',()=>{
  const local=[0,20,55,95,150,195,230,270];
  const source=grid(local,[50,90,130]);
  const clip=pathOperation([0,0,50,1,270,50,1,270,130,1,0,130,4],28);
  const operations={fnArray:[10,12,29,91,...source.fnArray,11],argsArray:[null,[2,0,0,2,10,20],null,clip,...source.argsArray,null]};
  const geometry=collectPdfTableGeometry(operations,view);
  const reference=choosePdfTableColumns([geometry]);
  assert.deepEqual(reference,[10,50,120,200,310,400,470,550]);
  assert.deepEqual(selectPdfColumnD(geometry,reference).regions,[[120,280]]);
});

test('only column-D items survive, sorted by line and excluding repeated column labels',()=>{
  const column=selectPdfColumnD(collectPdfTableGeometry(grid(),view),borders);
  const input=[
    item('IGNORAR_E',350,260,60),item('ROSTO BRAVO',235,180,85,true),
    item('DESCRIÇÃO DA CENA',235,320,100,true),item('IGNORAR_C',155,260,60),
    item('ROS',235,260,18),item('TO',253,260,12),item('FELIZ',270,260,30),
    item('Acao D',235,160,40,true),item('ROSTO METADADO',240,720,90,true),
    item('ITEM QUE ATRAVESSA OUTRAS COLUNAS',150,240,180,true),
  ];
  assert.equal(collectPdfColumnDText(input,column),'ROSTO FELIZ\nROSTO BRAVO\nAcao D');
});

test('continuation pages need no repeated textual header and merged covers contribute no metadata',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  assert.equal(collectPdfColumnDText([item('ROSTO TRISTE',235,220,85)],selectPdfColumnD(geometry,borders)),'ROSTO TRISTE');
  const data=[];
  for(const x of [40,80,150,560])data.push(0,x,100,1,x,700);
  for(const x of [230,340,430,500])data.push(0,x,690,1,x,700);
  for(const y of [100,700])data.push(0,40,y,1,560,y);
  const cover=collectPdfTableGeometry({fnArray:[91],argsArray:[pathOperation(data)]},view);
  assert.deepEqual(selectPdfColumnD(cover,borders).regions,[]);
});

test('missing, conflicting or rotated grids fail closed instead of reading all PDF text',()=>{
  assert.throws(()=>choosePdfTableColumns([collectPdfTableGeometry({fnArray:[],argsArray:[]},view)]),/quarta coluna/);
  const first=collectPdfTableGeometry(grid(),view);
  const second=collectPdfTableGeometry(grid([20,60,100,180,270,350,440,570]),view);
  assert.throws(()=>choosePdfTableColumns([first,second]),/quarta coluna/);
  assert.throws(()=>selectPdfColumnD(second,borders),/quarta coluna/);
  assert.throws(()=>collectPdfTableGeometry(grid(),view,90),/rotacionados/);
});

test('column D retains size limits and rejects rotated text within the selected cell',()=>{
  const column=selectPdfColumnD(collectPdfTableGeometry(grid(),view),borders);
  assert.throws(()=>collectPdfColumnDText([item('ROSTO FELIZ',235,220,85)],column,5),/200 mil/);
  const rotated={...item('ROSTO FELIZ',235,220,85),transform:[0,12,-12,0,235,220]};
  assert.throws(()=>collectPdfColumnDText([rotated],column),/rotacionado/);
});

test('column C is returned only as context with exact offsets of the corresponding physical D cells',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  const textItems=[
    item('ROSTO ANIMADO',235,310,90),item('ROSTO BRAVO',235,290,85),
    item('ROSTO TRISTE',235,220,85),item('FALA BR FELIZ',155,300,70),
    item('FALA BR ANIMADA',155,220,72),item('C SEM CENA',155,140,70),
    item('IGNORAR_E',350,300,60),item('IGNORAR_B',90,300,50),
  ];
  const result=collectPdfScriptPage(textItems,geometry,borders);
  assert.equal(result.text,'ROSTO ANIMADO\nROSTO BRAVO\n\nROSTO TRISTE');
  assert.deepEqual(result.contextRows,[
    {start:0,end:'ROSTO ANIMADO\nROSTO BRAVO'.length,text:'FALA BR FELIZ'},
    {start:'ROSTO ANIMADO\nROSTO BRAVO\n\n'.length,end:result.text.length,text:'FALA BR ANIMADA'},
  ]);
  assert.equal(result.contextCharacters,'FALA BR FELIZFALA BR ANIMADA'.length);
  assert.doesNotMatch(result.text,/FALA|IGNORAR/);
});

test('a merged C cell is shared as context without merging the D cells used for analysis',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  for(const row of geometry.candidates[0].horizontal)if(row.coordinate===180||row.coordinate===260)row.intervals=[[40,150],[230,560]];
  const result=collectPdfScriptPage([
    item('ROSTO FELIZ',235,300,80),item('ROSTO BRAVO',235,220,80),item('ROSTO TRISTE',235,140,85),
    item('C MESCLADA',155,220,65),
  ],geometry,borders);
  assert.equal(result.contextRows.length,3);
  assert.ok(result.contextRows.every(row=>row.text==='C MESCLADA'));
  assert.equal(result.contextCharacters,'C MESCLADA'.length);
  assert.doesNotMatch(result.text,/C MESCLADA/);
});

test('merged arc headings follow vertical position between D cells without entering scene or speech text',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  for(const line of geometry.candidates[0].vertical.slice(1,-1))line.intervals=[[100,180],[260,340]];
  const result=collectPdfScriptPage([
    item('ROSTO FELIZ',235,310,80),item('Arco',270,220,26),item('3',300,220,8),
    item('ROSTO BRAVO',235,140,80),item('FALA ACIMA',155,310,68),item('FALA ABAIXO',155,140,68),
  ],geometry,borders);
  assert.equal(result.text,'ROSTO FELIZ\n\nROSTO BRAVO');
  assert.deepEqual(result.arcMarkers,[{offset:'ROSTO FELIZ\n\n'.length,arc:'3'}]);
  assert.deepEqual(result.contextRows.map(row=>row.text),['FALA ACIMA','FALA ABAIXO']);
  assert.doesNotMatch(result.text,/Arco/);
});

test('arc labels in speech, incidental instructions, distant page titles and footers are not section headings',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  const result=collectPdfScriptPage([
    item('ARCO 30 - citado',155,220,70),item('Usa um arco 30.',235,220,90),
    item('ROSTO FELIZ',235,200,80),item('CONTAGEM ARCO 107',235,390,100),
    item('ARCO 7',270,650,42),item('ARCO 8',270,80,42),
  ],geometry,borders);
  assert.deepEqual(result.arcMarkers,[]);
  assert.match(result.contextRows[0].text,/ARCO 30/);
});

test('an isolated arc header immediately above a confirmed table is supported',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  const result=collectPdfScriptPage([item('ARCO 03',270,360,50),item('ROSTO FELIZ',235,310,80)],geometry,borders);
  assert.deepEqual(result.arcMarkers,[{offset:0,arc:'3'}]);
  assert.equal(result.text,'ROSTO FELIZ');
});

test('an isolated D cell can mark an arc without including its label or unrelated C text in scene data',()=>{
  const geometry=collectPdfTableGeometry(grid(),view);
  const result=collectPdfScriptPage([
    item('ARCO 3',235,310,45),item('FALA SEM TAKE',155,310,70),
    item('ROSTO FELIZ',235,220,80),item('FALA DO TAKE',155,220,70),
  ],geometry,borders);
  assert.equal(result.text,'ROSTO FELIZ');
  assert.deepEqual(result.arcMarkers,[{offset:0,arc:'3'}]);
  assert.deepEqual(result.contextRows,[{start:0,end:result.text.length,text:'FALA DO TAKE'}]);
});

test('an arc-only merged page retains its heading for the next page and has no invented D text',()=>{
  const geometry=collectPdfTableGeometry({fnArray:[91],argsArray:[pathOperation([0,40,100,1,40,300,1,560,300,1,560,100,4])]},view);
  assert.equal(geometry.candidates.length,0);
  const result=collectPdfScriptPage([item('Arco 3',270,220,45)],geometry,borders);
  assert.equal(result.text,'');
  assert.deepEqual(result.contextRows,[]);
  assert.deepEqual(result.arcMarkers,[{offset:0,arc:'3'}]);
});

test('arc offsets carry across continuation and heading-only pages while repeated headers merge',()=>{
  const arcs=createPdfArcCollector();
  arcs.write([{offset:0,arc:'1'},{offset:10,arc:'3'}],0);
  arcs.write([],12);
  arcs.write([{offset:0,arc:'3'}],30);
  arcs.write([{offset:0,arc:'30'}],40);
  assert.deepEqual(arcs.finish(60),[
    {start:0,end:10,arc:'1'},
    {start:10,end:40,arc:'3'},
    {start:40,end:60,arc:'30'},
  ]);
  const unknown=createPdfArcCollector();
  unknown.write([{offset:0,arc:'3'}],12);
  assert.deepEqual(unknown.finish(24),[{start:12,end:24,arc:'3'}]);
});

test('arc headings without following D text remain available as empty sections',()=>{
  const arcs=createPdfArcCollector();
  arcs.write([{offset:0,arc:'1'},{offset:10,arc:'3'},{offset:10,arc:'12'}],0);
  assert.deepEqual(arcs.finish(10),[
    {start:0,end:10,arc:'1'},
    {start:10,end:10,arc:'3'},
    {start:10,end:10,arc:'12'},
  ]);
});
