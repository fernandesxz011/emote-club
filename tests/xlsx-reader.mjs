import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateRawSync} from 'node:zlib';
import {readXlsxScript, readScriptDocument, readSceneDocument} from '../document-reader.js';

const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const file = (content, name = 'roteiro.xlsx', type = mime) => new File([content], name, {type});

// A small XML parser that exposes the DOM subset the reader uses, so the real ZIP and XML paths run in Node.
const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, name) => name[0] === '#'
  ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : entities[name.toLowerCase()]);
function parseXml(xml) {
  const token = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const document = {children: []};
  const stack = [{node: document, namespaces: {}}];
  let match;
  while ((match = token.exec(xml))) {
    const top = stack[stack.length - 1];
    if (match[1]) {stack.pop();continue;}
    if (match[5] !== undefined) {top.node.parts?.push(decode(match[5]));continue;}
    if (!match[2]) continue;
    const attributes = {};
    for (const attribute of match[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[attribute[1]] = decode(attribute[2] ?? attribute[3]);
    const namespaces = {...top.namespaces};
    for (const [name, value] of Object.entries(attributes)) {
      if (name === 'xmlns') namespaces[''] = value;
      else if (name.startsWith('xmlns:')) namespaces[name.slice(6)] = value;
    }
    const [prefix, localName] = match[2].includes(':') ? match[2].split(':') : ['', match[2]];
    const node = {
      localName, namespaceURI: namespaces[prefix] ?? null, children: [], parts: [],
      get textContent() {return this.parts.join('') + this.children.map(child => child.textContent).join('');},
      getAttribute(name) {return attributes[name] ?? null;},
      getAttributeNS(namespace, name) {
        const entry = Object.entries(attributes).find(([key]) => key.includes(':') && key.split(':')[1] === name && namespaces[key.split(':')[0]] === namespace);
        return entry ? entry[1] : null;
      },
    };
    top.node.children.push(node);
    if (!match[4]) stack.push({node, namespaces});
  }
  return {documentElement: document.children[0], getElementsByTagNameNS() {return [];}};
}
class FixtureParser {parseFromString(value) {return parseXml(value);}}
async function withParser(action, parser = FixtureParser) {
  const original = globalThis.DOMParser;
  globalThis.DOMParser = parser;
  try {return await action();} finally {
    if (original === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = original;
  }
}

// A multi-entry ZIP writer (deflate, UTF-8 names) so the real archive reader runs.
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), compressed = deflateRawSync(data), filename = Buffer.from(name), checksum = crc32(data);
    const local = Buffer.alloc(30 + filename.length);
    local.writeUInt32LE(0x04034b50, 0);local.writeUInt16LE(20, 4);local.writeUInt16LE(0x0800, 6);local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);local.writeUInt32LE(compressed.length, 18);local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);filename.copy(local, 30);
    const central = Buffer.alloc(46 + filename.length);
    central.writeUInt32LE(0x02014b50, 0);central.writeUInt16LE(20, 4);central.writeUInt16LE(20, 6);central.writeUInt16LE(0x0800, 8);central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);central.writeUInt32LE(compressed.length, 20);central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28);central.writeUInt32LE(offset, 42);filename.copy(central, 46);
    locals.push(local, compressed);centrals.push(central);
    offset += local.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);end.writeUInt16LE(centrals.length, 8);end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(directory.length, 12);end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const escapeXml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** sheets: [{name, hidden, rows: [[rowNumber, {A: 'text', D: 'text'}]]}] */
function workbook(sheets, {extra = {}, sharedPrefix = ''} = {}) {
  const strings = [];
  const sharedIndex = text => {let index = strings.indexOf(text);if (index < 0) index = strings.push(text) - 1;return index;};
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
      sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}"${sheet.hidden ? ' state="hidden"' : ''} r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
      sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}</Relationships>`,
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = `<worksheet xmlns="${MAIN}"><sheetData>${sheet.rows.map(([number, cells]) =>
      `<row r="${number}">${Object.entries(cells).map(([column, text]) => `<c r="${column}${number}" t="s"><v>${sharedIndex(text)}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  files['xl/sharedStrings.xml'] = `<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">${sharedPrefix}${strings.map(text => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join('')}</sst>`;
  return zip({...files, ...extra});
}

const header = {A: 'Nº', B: 'Tempo', C: 'Fala [BR]', D: 'Descrição da cena'};

test('a Google Sheets export is read by header, with arcs, speech and source rows', async () => {
  const buffer = workbook([
    {name: 'Roteiro', rows: [
      [1, header],
      [2, {A: 'ARCO 1 - Início'}],
      [3, {A: '1', C: 'Olá!', D: 'ROSTO FELIZ\nAcena.'}],
      [4, {C: 'Só uma fala sem cena'}],
      [5, {A: 'ARCO 2'}],
      [6, {A: '2', C: 'Arco 3 - quem diria', D: 'ROSTO BRAVO'}],
    ]},
    {name: 'Resumo', rows: [[1, {A: 'Total de cenas'}], [2, {A: '2'}]]},
  ]);
  await withParser(async () => {
    const script = await readXlsxScript(file(buffer));
    assert.equal(script.format, 'xlsx');assert.equal(script.layout, 'table');
    assert.equal(script.text, 'ROSTO FELIZ\nAcena.\n\nROSTO BRAVO');
    assert.deepEqual(script.contextRows, [{start: 0, end: 18, text: 'Olá!'}, {start: 20, end: 31, text: 'Arco 3 - quem diria'}]);
    assert.deepEqual(script.arcSections, [{start: 0, end: 18, arc: '1'}, {start: 18, end: 31, arc: '2'}]);
    assert.deepEqual(script.sourceRows, [{start: 0, end: 18, row: 3}, {start: 20, end: 31, row: 6}]);
    assert.deepEqual(script.columnLetters, {description: 'D', context: 'C'});
    assert.deepEqual(script.sheets, ['Roteiro']);
  });
});

test('columns are found by their titles even when they were moved', async () => {
  const buffer = workbook([{name: 'Roteiro', rows: [
    [1, {A: 'Nº', B: 'Fala', C: 'Descrição da cena', D: 'Notas'}],
    [2, {A: '1', B: 'Oi', C: 'ROSTO FELIZ', D: 'ROSTO BRAVO (nota)'}],
    [3, {A: '2', B: 'Nossa', C: 'ROSTO CHOCADO', D: 'ROSTO TRISTE (nota)'}],
  ]}]);
  await withParser(async () => {
    const script = await readXlsxScript(file(buffer));
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO CHOCADO');
    assert.deepEqual(script.columnLetters, {description: 'C', context: 'B'});
    assert.deepEqual(script.contextRows.map(row => row.text), ['Oi', 'Nossa']);
    assert.deepEqual(script.sourceRows.map(row => row.row), [2, 3]);
  });
});

test('a sheet without titles falls back to D for the scene and C for the speech, using only the first tab', async () => {
  const buffer = workbook([
    {name: 'Roteiro', rows: [[1, {C: 'c', D: 'd'}], [2, {A: 'x', C: 'Oi', D: 'ROSTO FELIZ'}]]},
    {name: 'Outra', rows: [[1, {D: 'ROSTO BRAVO'}]]},
  ]);
  await withParser(async () => {
    const script = await readXlsxScript(file(buffer));
    assert.equal(script.text, 'ROSTO FELIZ');
    assert.deepEqual(script.sourceRows, [{start: 0, end: 11, row: 2}]);
    assert.deepEqual(script.contextRows, [{start: 0, end: 11, text: 'Oi'}]);
    assert.deepEqual(script.columnLetters, {description: 'D', context: 'C'});
  });
});

test('every visible tab with a title is read, rows count per tab and hidden tabs are skipped', async () => {
  const buffer = workbook([
    {name: 'Arco A', rows: [[1, header], [2, {D: 'ROSTO FELIZ'}]]},
    {name: 'Rascunho', hidden: true, rows: [[1, header], [2, {D: 'ROSTO BRAVO'}]]},
    {name: 'Arco B', rows: [[1, header], [2, {D: 'ROSTO TRISTE'}]]},
  ]);
  await withParser(async () => {
    const script = await readXlsxScript(file(buffer));
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO TRISTE');
    assert.deepEqual(script.sourceRows, [{start: 0, end: 11, row: 2, sheet: 'Arco A'}, {start: 13, end: 25, row: 2, sheet: 'Arco B'}]);
    assert.deepEqual(script.sheets, ['Arco A', 'Arco B']);
  });
});

test('inline strings, rich text, phonetic guides, numbers and rows without references are read correctly', async () => {
  const sheet = `<worksheet xmlns="${MAIN}"><sheetData>
    <row><c r="D1" t="inlineStr"><is><t>Descrição da cena</t></is></c></row>
    <row><c r="D2" t="inlineStr"><is><r><t>ROSTO </t></r><r><t>FELIZ</t></r><rPh><t>ignorar</t></rPh></is></c></row>
    <row r="9"><c r="A9"><v>12</v></c><c r="C9" t="str"><v>Fala &amp; riso</v></c><c r="D9" t="s"><v>0</v></c></row>
  </sheetData></worksheet>`;
  const buffer = workbook([{name: 'Roteiro', rows: []}], {
    sharedPrefix: '<si><r><t>ROSTO </t></r><r><t>BRAVO</t></r><rPh><t>ignorar</t></rPh></si>',
    extra: {'xl/worksheets/sheet1.xml': sheet},
  });
  await withParser(async () => {
    const script = await readXlsxScript(file(buffer));
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.deepEqual(script.sourceRows.map(row => row.row), [2, 9]);
    assert.deepEqual(script.contextRows, [{start: 13, end: 24, text: 'Fala & riso'}]);
  });
});

test('unreadable workbooks fail with clear messages', async () => {
  await withParser(async () => {
    await assert.rejects(readXlsxScript(file(zip({'a.txt': 'x'}))), /Não encontrei as abas/);
    await assert.rejects(readXlsxScript(file(zip({'xl/workbook.xml': '<workbook xmlns="' + MAIN + '"><sheets><sheet name="Roteiro" r:id="rId9" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'}))), /dados da aba “Roteiro”/);
    await assert.rejects(readXlsxScript(file(workbook([{name: 'Roteiro', rows: [[1, header]]}]))), /Descrição da cena/);
    await assert.rejects(readXlsxScript(file(workbook([{name: 'Oculta', hidden: true, rows: [[1, header]]}]))), /abas visíveis/);
    await assert.rejects(readXlsxScript(file('texto', 'roteiro.txt', 'text/plain')), /Formato não suportado/);
    await assert.rejects(readXlsxScript(file(workbook([]), 'roteiro.xlsx', 'text/html')), /tipo do arquivo/);
    await assert.rejects(readXlsxScript(file('', 'roteiro.xlsx')), /vazio/);
    await assert.rejects(readXlsxScript(file('PK não é zip de verdade, apenas texto simples sem estrutura alguma.')), /\.xlsx válido/);
  });
  // Without any DOMParser (Node has none), the reader must say so instead of failing obscurely.
  await assert.rejects(readXlsxScript(file(workbook([{name: 'Roteiro', rows: [[1, header], [2, {D: 'ROSTO FELIZ'}]]}]))), /suporte à leitura de \.xlsx/);
  const broken = class {parseFromString() {return {documentElement: {}, getElementsByTagNameNS() {return [{}];}};}};
  await withParser(async () => {
    await assert.rejects(readXlsxScript(file(workbook([{name: 'Roteiro', rows: [[1, header]]}]))), /interpretar esta planilha/);
  }, broken);
});

test('the analyzer entry points route .xlsx files', async () => {
  const buffer = workbook([{name: 'Roteiro', rows: [[1, header], [2, {C: 'Oi', D: 'ROSTO FELIZ'}]]}]);
  await withParser(async () => {
    const script = await readScriptDocument(file(buffer));
    assert.equal(script.format, 'xlsx');assert.equal(script.text, 'ROSTO FELIZ');
    assert.equal(await readSceneDocument(file(buffer)), 'ROSTO FELIZ');
  });
});
