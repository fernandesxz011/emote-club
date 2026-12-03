import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateRawSync} from 'node:zlib';
import {readDocxFile, readSceneDocument, readDocxScript, readScriptDocument} from '../document-reader.js';

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const xml = `<w:document xmlns:w="${namespace}"><w:body><w:p><w:r><w:t>ROSTO FELIZ</w:t></w:r></w:p></w:body></w:document>`;
const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const file = (content, name = 'roteiro.docx', type = mime) => new File([content], name, {type});

function archive(text = xml, {method = 8, flags = 0x0800, name = 'word/document.xml', descriptor = false, uncompressedSize} = {}) {
  const data = Buffer.from(text);
  const compressed = method === 8 ? deflateRawSync(data) : data;
  const filename = Buffer.from(name);
  const checksum = crc32(data);
  const size = uncompressedSize ?? data.length;
  if (descriptor) flags |= 8;
  const local = Buffer.alloc(30 + filename.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(method, 8);
  if (!descriptor) {
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
  }
  local.writeUInt16LE(filename.length, 26);
  filename.copy(local, 30);
  const trailer = Buffer.alloc(descriptor ? 16 : 0);
  if (descriptor) {
    trailer.writeUInt32LE(0x08074b50, 0);
    trailer.writeUInt32LE(checksum, 4);
    trailer.writeUInt32LE(compressed.length, 8);
    trailer.writeUInt32LE(size, 12);
  }
  const central = Buffer.alloc(46 + filename.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(filename.length, 28);
  filename.copy(central, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length + compressed.length + trailer.length, 16);
  return Buffer.concat([local, compressed, trailer, central, end]);
}

function parserFixture(expectedXml = xml, {texts = ['ROSTO FELIZ'], namespaceURI = namespace, parseError = false, rootName = 'document'} = {}) {
  return class {
    parseFromString(value, type) {
      assert.equal(value, expectedXml);
      assert.equal(type, 'application/xml');
      const paragraphs = texts.map(text => {
        const paragraph = {getElementsByTagNameNS() {
          return [{localName: 't', namespaceURI, textContent: text, parentElement: paragraph}];
        }};
        return paragraph;
      });
      const body = {localName: 'body', namespaceURI, getElementsByTagNameNS(requestedNamespace, localName) {
        assert.equal(requestedNamespace, namespaceURI);
        assert.equal(localName, 'p');
        return paragraphs;
      }};
      return {
        getElementsByTagNameNS() {return parseError ? [{}] : [];},
        documentElement: {localName: rootName, namespaceURI, children: [body]},
      };
    }
  };
}

async function withParser(parser, action) {
  const original = globalThis.DOMParser;
  globalThis.DOMParser = parser;
  try {await action();} finally {
    if (original === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = original;
  }
}

test('plain UTF-8 text and Markdown normalize BOM, line endings and whitespace', async () => {
  assert.equal(await readSceneDocument(file('\uFEFF ROSTO FELIZ\r\nAÇÃO\rFIM  ', 'roteiro.TXT', 'text/plain; charset=utf-8')), 'ROSTO FELIZ\nAÇÃO\nFIM');
  assert.equal(await readSceneDocument(file('## Cena\n\nROSTO TRISTE', 'roteiro.md', 'text/markdown')), '## Cena\n\nROSTO TRISTE');
});

test('rejects unsupported, mismatched, empty, oversized and invalid UTF-8 files', async () => {
  await assert.rejects(readSceneDocument(null), /Selecione/);
  await assert.rejects(readSceneDocument(file('a', 'roteiro.rtf', 'application/rtf')), /Formato não suportado/);
  await assert.rejects(readSceneDocument(file('a', 'roteiro.txt', 'text/html')), /tipo do arquivo/);
  await assert.rejects(readDocxFile(file('a', 'roteiro.txt', 'text/plain')), /Formato não suportado/);
  await assert.rejects(readSceneDocument(file('', 'roteiro.md', '')), /vazio/);
  await assert.rejects(readSceneDocument(file(' \n\t ', 'roteiro.txt', '')), /texto legível/);
  await assert.rejects(readSceneDocument(file(Buffer.from([0xc3, 0x28]), 'roteiro.txt', '')), /UTF-8/);
  await assert.rejects(readSceneDocument(file('a'.repeat(200001), 'roteiro.txt', '')), /200 mil/);
  await assert.rejects(readSceneDocument({name: 'a.txt', size: 50 * 1024 * 1024 + 1, arrayBuffer() {throw new Error('Must not read');}}), /50 MB/);
});

test('stored and deflate DOCX entries reach XML parsing intact, including a data descriptor', async () => {
  await withParser(parserFixture(), async () => {
    for (const options of [{method: 0}, {method: 8}, {method: 8, descriptor: true}]) {
      assert.equal(await readDocxFile(file(archive(xml, options))), 'ROSTO FELIZ');
    }
  });
});

test('truncated and out-of-bounds ZIP metadata is rejected before XML parsing', async () => {
  let calls = 0;
  await withParser(class {constructor() {calls++;}}, async () => {
    const good = archive();
    const variants = [Buffer.from('not a zip'), good.subarray(0, -1)];
    const badCentralOffset = Buffer.from(good);
    badCentralOffset.writeUInt32LE(0xfffffff0, good.length - 22 + 16);
    variants.push(badCentralOffset);
    const centralOffset = good.readUInt32LE(good.length - 6);
    const badLocalOffset = Buffer.from(good);
    badLocalOffset.writeUInt32LE(0xfffffff0, centralOffset + 42);
    variants.push(badLocalOffset);
    const badNameLength = Buffer.from(good);
    badNameLength.writeUInt16LE(65535, centralOffset + 28);
    variants.push(badNameLength);
    const wrongLocalName = Buffer.from(good);
    wrongLocalName[30] = 'x'.charCodeAt(0);
    variants.push(wrongLocalName);
    for (const data of variants) await assert.rejects(readDocxFile(file(data)), /válido|inválida|suportado/);
    assert.equal(calls, 0);
  });
});

test('rejects encrypted entries, unsupported compression and missing document.xml', async () => {
  await assert.rejects(readDocxFile(file(archive(xml, {flags: 1}))), /senha|criptografados/);
  await assert.rejects(readDocxFile(file(archive(xml, {method: 12}))), /compactação não suportado/);
  await assert.rejects(readDocxFile(file(archive(xml, {name: 'word/styles.xml'}))), /texto principal/);
});

test('ZIP checksum and declared uncompressed size must match the actual XML', async () => {
  const checksumMismatch = archive(xml, {method: 0});
  const centralOffset = checksumMismatch.readUInt32LE(checksumMismatch.length - 6);
  checksumMismatch.writeUInt32LE(0, 14);
  checksumMismatch.writeUInt32LE(0, centralOffset + 16);
  await assert.rejects(readDocxFile(file(checksumMismatch)), /corrompido/);
  await assert.rejects(readDocxFile(file(archive(xml, {uncompressedSize: 1}))), /corrompido/);
  const badDescriptor = archive(xml, {descriptor: true});
  const descriptorOffset = badDescriptor.readUInt32LE(badDescriptor.length - 6) - 16;
  badDescriptor.writeUInt32LE(1, descriptorOffset + 4);
  await assert.rejects(readDocxFile(file(badDescriptor)), /inválida/);
});

test('declared and actual decompression expansion are limited before XML parsing', async () => {
  await assert.rejects(readDocxFile(file(archive(xml, {uncompressedSize: 12 * 1024 * 1024 + 1}))), /12 MB/);
  // A misleading central-directory size must not bypass the streaming limit.
  const bomb = archive('x'.repeat(12 * 1024 * 1024 + 1), {uncompressedSize: 1});
  assert.ok(bomb.length < 20 * 1024);
  await assert.rejects(readDocxFile(file(bomb)), /12 MB/);
});

test('DTD and entity declarations are rejected without invoking DOMParser', async () => {
  let calls = 0;
  await withParser(class {constructor() {calls++;}}, async () => {
    for (const declaration of ['<!DOCTYPE document [<!ENTITY x "boom">]>', '<!ENTITY x SYSTEM "https://example.test/private">']) {
      await assert.rejects(readDocxFile(file(archive(declaration + xml))), /declarações XML/);
    }
    assert.equal(calls, 0);
  });
});

test('bounds XML element count before allocating a browser DOM', async () => {
  let calls = 0;
  await withParser(class {constructor() {calls++;}}, async () => {
    await assert.rejects(readDocxFile(file(archive('<w:p/>'.repeat(100001)))), /complexo demais/);
    assert.equal(calls, 0);
  });
});

test('XML parser errors, non-Word documents and excessive extracted text fail clearly', async () => {
  await withParser(parserFixture(xml, {parseError: true}), async () => {
    await assert.rejects(readDocxFile(file(archive())), /interpretar/);
  });
  await withParser(parserFixture(xml, {namespaceURI: 'https://example.test', rootName: 'document'}), async () => {
    await assert.rejects(readDocxFile(file(archive())), /Word válido/);
  });
  await withParser(parserFixture(xml, {texts: ['x'.repeat(200001)]}), async () => {
    await assert.rejects(readDocxFile(file(archive())), /200 mil/);
  });
  await withParser(parserFixture(xml, {texts: []}), async () => {
    await assert.rejects(readDocxFile(file(archive())), /texto legível/);
  });
});

// Small DOM fixtures exercise OOXML structure independently of browser XML parsing.
// ZIP and XML parsing rejection paths above use the real archive reader.
function wordNode(localName, children = [], attributes = {}, value = '') {
  return {
    localName, namespaceURI: namespace, children,
    get textContent() {return value + children.map(child => child.textContent).join('');},
    getAttributeNS(requestedNamespace, name) {return requestedNamespace === this.namespaceURI ? attributes[name] ?? null : null;},
    getElementsByTagNameNS(requestedNamespace, name) {
      const found = [];
      const visit = node => {for (const child of node.children) {
        if ((requestedNamespace === '*' || child.namespaceURI === requestedNamespace) && (name === '*' || child.localName === name)) found.push(child);
        visit(child);
      }};
      visit(this); return found;
    },
  };
}
const prop = (name, val) => wordNode(name, [], val === undefined ? {} : {val: String(val)});
const paragraph = text => wordNode('p', [wordNode('r', [wordNode('t', [], {}, text)])]);
const cell = (text, properties = []) => wordNode('tc', [...(properties.length ? [wordNode('tcPr', properties)] : []), ...(Array.isArray(text) ? text : [paragraph(text)])]);
const row = (cells, properties = []) => wordNode('tr', [...(properties.length ? [wordNode('trPr', properties)] : []), ...cells]);
const table = (rows, columns = 7) => wordNode('tbl', [wordNode('tblGrid', Array.from({length: columns}, () => wordNode('gridCol'))), ...rows]);
const dataRow = (d, c = 'Fala da cena', dProperties = [], cProperties = []) => row([
  cell('ROSTO TRISTE A'), cell('ROSTO BRAVO B'), cell(c, cProperties), cell(d, dProperties), cell('ROSTO COM MEDO E'), cell('IGNORAR F'), cell('IGNORAR G'),
]);
function bodyParser(body, wordNamespace = namespace) {
  if (wordNamespace !== namespace) {
    const change = node => {node.namespaceURI = wordNamespace;for (const child of node.children) change(child);};
    change(body);
  }
  return class {
    parseFromString(value, type) {
      assert.equal(value, xml);assert.equal(type, 'application/xml');
      const root = wordNode('document', [body]);root.namespaceURI = wordNamespace;
      return {documentElement: root, getElementsByTagNameNS() {return [];}};
    }
  };
}
async function readBody(body, action, wordNamespace = namespace) {
  await withParser(bodyParser(body, wordNamespace), async () => action(await readDocxScript(file(archive()))));
}

test('structured Word tables return only logical D and keep C as separate offset context', async () => {
  const body = wordNode('body', [paragraph('Metadata ROSTO BRAVO outside the table'), paragraph('ARCO 3'), table([
    dataRow('DESCRIÇÃO DA CENA', 'FALAS BR'), dataRow('ROSTO FELIZ', 'ARCO 99'), dataRow('ROSTO BRAVO', 'Estou feliz!'),
  ])]);
  await readBody(body, script => {
    assert.equal(script.format, 'docx');assert.equal(script.layout, 'table');
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.deepEqual(script.contextRows, [{start: 0, end: 11, text: 'ARCO 99'}, {start: 13, end: 24, text: 'Estou feliz!'}]);
    assert.deepEqual(script.arcSections, [{start: 0, end: 24, arc: '3'}]);
    assert.doesNotMatch(script.text, /Metadata|IGNORAR|COLUNA|MEDO|A\b|B\b/);
  });
});

test('merged arc title rows carry between Word tables and retain empty arc groups', async () => {
  const body = wordNode('body', [table([
    row([cell('Título do roteiro', [prop('gridSpan', 7)])]),
    row([cell('ARCO 03 - Chegada', [prop('gridSpan', 7)])]), dataRow('ROSTO FELIZ'),
  ]), paragraph('Comentário fora da tabela'), table([dataRow('ROSTO BRAVO')]), paragraph('ARCO 12')]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.deepEqual(script.arcSections, [{start: 0, end: 24, arc: '3'}, {start: 24, end: 24, arc: '12'}]);
  });
});

test('gridSpan before C and gridBefore offsets preserve the logical fourth column', async () => {
  const mergedAB = row([cell('IGNORE A+B', [prop('gridSpan', 2)]), cell('FALA C'), cell('ROSTO FELIZ'), cell('IGNORE E'), cell('IGNORE F'), cell('IGNORE G')]);
  const omittedAB = row([cell('FALA C2'), cell('ROSTO BRAVO'), cell('IGNORE E'), cell('IGNORE F'), cell('IGNORE G')], [prop('gridBefore', 2)]);
  await readBody(wordNode('body', [table([mergedAB, omittedAB])]), script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.deepEqual(script.contextRows.map(context => context.text), ['FALA C', 'FALA C2']);
  });
});

test('vertical C merges share speech with each distinct D cell', async () => {
  const body = wordNode('body', [table([
    dataRow('ROSTO FELIZ', 'FALA COMPARTILHADA', [], [prop('vMerge', 'restart')]),
    dataRow('ROSTO BRAVO', '', [], [prop('vMerge')]),
  ])]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.equal(script.contextRows.length, 2);
    assert.ok(script.contextRows.every(context => context.text === 'FALA COMPARTILHADA'));
  });
});

test('vertical D merges do not duplicate scenes and collect speech from all covered rows', async () => {
  const body = wordNode('body', [table([
    dataRow('ROSTO FELIZ', 'FALA UM', [prop('vMerge', 'restart')]),
    dataRow('', 'FALA DOIS', [prop('vMerge')]),
  ])]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ');
    assert.deepEqual(script.contextRows, [{start: 0, end: 11, text: 'FALA UM\n\nFALA DOIS'}]);
  });
});

test('Word paragraphs preserve arc headings, line breaks and current tracked text only', async () => {
  const changed = wordNode('p', [
    wordNode('del', [wordNode('r', [wordNode('delText', [], {}, 'ROSTO TRISTE')])]),
    wordNode('moveFrom', [wordNode('r', [wordNode('t', [], {}, 'ROSTO BRAVO')])]),
    wordNode('ins', [wordNode('r', [wordNode('t', [], {}, 'ROSTO FELIZ'), wordNode('br'), wordNode('t', [], {}, 'Ação atual')])]),
    wordNode('r', [wordNode('instrText', [], {}, 'ROSTO COM MEDO')]),
    wordNode('r', [wordNode('rPr', [prop('vanish')]), wordNode('t', [], {}, 'ROSTO INVISÍVEL')]),
  ]);
  await readBody(wordNode('body', [paragraph('ARCO III'), changed, paragraph('ARCO 4'), paragraph('ROSTO SURPRESO')]), script => {
    assert.equal(script.layout, 'paragraphs');assert.deepEqual(script.contextRows, []);
    assert.equal(script.text, 'ROSTO FELIZ\nAção atual\n\nROSTO SURPRESO');
    assert.deepEqual(script.arcSections.map(section => section.arc), ['3', '4']);
    assert.doesNotMatch(script.text, /TRISTE|BRAVO|MEDO|INVISÍVEL/);
  });
});

test('strict WordprocessingML namespaces use the same table semantics', async () => {
  const strict = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
  await readBody(wordNode('body', [table([dataRow('ROSTO FELIZ', 'FALA BR')])]), script => {
    assert.equal(script.text, 'ROSTO FELIZ');assert.equal(script.contextRows[0].text, 'FALA BR');
  }, strict);
});

test('ambiguous merged columns, malformed grids and invalid vertical merges fail closed', async () => {
  const malformed = [
    table([row([cell('A'), cell('B'), cell('C')])], 3),
    table([row([cell('A'), cell('B'), cell('ROSTO FELIZ', [prop('gridSpan', 2)]), cell('E'), cell('F'), cell('G')])]),
    table([dataRow('ROSTO FELIZ', 'FALA', [prop('gridSpan', 0)])]),
    table([dataRow('ROSTO FELIZ', 'FALA', [prop('vMerge')])]),
    table([dataRow('ROSTO FELIZ', 'FALA', [prop('vMerge', 'restart')]), dataRow('TEXTO DIFERENTE', 'FALA', [prop('vMerge')])]),
    table([row([cell('A'), cell('B'), cell('C'), cell('ROSTO FELIZ')])]),
    table([dataRow('ROSTO FELIZ', 'FALA', [prop('hMerge', 'restart')])]),
  ];
  for (const documentTable of malformed) await withParser(bodyParser(wordNode('body', [documentTable])), async () => {
    await assert.rejects(readDocxScript(file(archive())), /colunas C e D/);
  });
});

test('nested tables and deeply nested inline markup are rejected with readable errors', async () => {
  const nested = dataRow('ROSTO FELIZ');nested.children[0].children.push(table([dataRow('ROSTO BRAVO')]));
  await withParser(bodyParser(wordNode('body', [table([nested])])), async () => {
    await assert.rejects(readDocxScript(file(archive())), /aninhadas/);
  });
  let deep = wordNode('r', [wordNode('t', [], {}, 'ROSTO FELIZ')]);
  for (let count = 0; count < 258; count++) deep = wordNode('ins', [deep]);
  await withParser(bodyParser(wordNode('body', [wordNode('p', [deep])])), async () => {
    await assert.rejects(readDocxScript(file(archive())), /complexo demais/);
  });
});

test('structured Word readers bound D and C text and reject legacy DOC explicitly', async () => {
  for (const [description, speech, pattern] of [['x'.repeat(200001), '', /200 mil/], ['ROSTO FELIZ', 'x'.repeat(200001), /200 mil/]]) {
    await withParser(bodyParser(wordNode('body', [table([dataRow(description, speech)])])), async () => {
      await assert.rejects(readDocxScript(file(archive())), pattern);
    });
  }
  await assert.rejects(readScriptDocument(file('legacy', 'roteiro.doc', 'application/msword')), /antigo.*docx/);
  await assert.rejects(readScriptDocument(file('text', 'roteiro.txt', 'text/plain')), /Google Docs.*docx/);
  await withParser(bodyParser(wordNode('body', [paragraph('ROSTO FELIZ')])), async () => {
    const script = await readScriptDocument(file(archive()));
    assert.equal(script.format, 'docx');assert.equal(script.layout, 'paragraphs');assert.equal(script.text, 'ROSTO FELIZ');
  });
});

test('arc headings separated by soft breaks in a paragraph or D cell update structured ownership', async () => {
  const examples = [
    wordNode('body', [paragraph('ARCO 1'), paragraph('ROSTO FELIZ'), paragraph('ARCO 3\nROSTO BRAVO')]),
    wordNode('body', [paragraph('ARCO 1'), table([dataRow('ROSTO FELIZ', 'FALA UM'), dataRow('ARCO 3\nROSTO BRAVO', 'FALA DOIS')])]),
  ];
  for (const body of examples) await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO');
    assert.deepEqual(script.arcSections, [{start: 0, end: 11, arc: '1'}, {start: 11, end: 24, arc: '3'}]);
  });
});

test('a full-width merged scene is rejected instead of silently dropping its facial instruction', async () => {
  const body = wordNode('body', [table([dataRow('ROSTO FELIZ'), row([cell('ROSTO BRAVO', [prop('gridSpan', 7)])])])]);
  await withParser(bodyParser(body), async () => {
    await assert.rejects(readDocxScript(file(archive())), /colunas C e D/);
  });
});

test('table arc headers with soft-break subtitles work outside tables and in merged title rows', async () => {
  const body = wordNode('body', [paragraph('ARCO 1'), table([dataRow('ROSTO FELIZ')]),
    paragraph('ARCO 3\nSubtítulo fora da tabela'), table([dataRow('ROSTO BRAVO')]),
    table([row([cell('ARCO 4\nOutro subtítulo', [prop('gridSpan', 7)])]), dataRow('ROSTO SURPRESO')])]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO\n\nROSTO SURPRESO');
    assert.deepEqual(script.arcSections.map(section => section.arc), ['1', '3', '4']);
    assert.doesNotMatch(script.text, /subtítulo/i);
  });
});

test('Word tables find the description and speech columns by their titles', async () => {
  const cells = values => row(values.map(value => cell(value)));
  const body = wordNode('body', [table([
    cells(['Nº', 'Fala [BR]', 'Descrição da cena', 'Notas', 'E', 'F', 'G']),
    cells(['1', 'Olá, gente!', 'ROSTO FELIZ', 'ROSTO BRAVO nota', 'e', 'f', 'g']),
    cells(['2', 'Não acredito.', 'ROSTO CHOCADO', 'ROSTO TRISTE nota', 'e', 'f', 'g']),
  ])]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO CHOCADO');
    assert.deepEqual(script.contextRows, [{start: 0, end: 11, text: 'Olá, gente!'}, {start: 13, end: 26, text: 'Não acredito.'}]);
    assert.deepEqual(script.columnLetters, {description: 'C', context: 'B'});
    assert.doesNotMatch(script.text, /BRAVO|TRISTE|nota/);
  });
});

test('Word tables without titles keep reading D with C as speech', async () => {
  const body = wordNode('body', [table([dataRow('ROSTO FELIZ', 'Oi')])]);
  await readBody(body, script => {
    assert.equal(script.text, 'ROSTO FELIZ');
    assert.deepEqual(script.columnLetters, {description: 'D', context: 'C'});
  });
});

test('PDFs are refused before reading, with the Google Docs download path', async () => {
  for (const name of ['roteiro.pdf', 'roteiro.PDF']) {
    const pdf = {name, size: 20, type: 'application/pdf', arrayBuffer() {throw new Error('Must not read');}};
    for (const read of [readScriptDocument, readSceneDocument, readDocxScript, readDocxFile]) await assert.rejects(read(pdf), /PDFs não são aceitos.*Google Docs.*\.docx/);
  }
});

test('rows and cells wrapped in content controls are read like the others', async () => {
  const wrap = node => wordNode('sdt', [wordNode('sdtPr'), wordNode('sdtContent', [node])]);
  const wrappedCells = dataRow('ROSTO TRISTE', 'FALA TRÊS');
  wrappedCells.children = wrappedCells.children.map(child => child.localName === 'tc' ? wrap(child) : child);
  await readBody(wordNode('body', [wrap(table([dataRow('ROSTO FELIZ', 'FALA UM'), wrap(dataRow('ROSTO BRAVO', 'FALA DOIS')), wrappedCells]))]), script => {
    assert.equal(script.text, 'ROSTO FELIZ\n\nROSTO BRAVO\n\nROSTO TRISTE');
    assert.deepEqual(script.contextRows.map(context => context.text), ['FALA UM', 'FALA DOIS', 'FALA TRÊS']);
  });
});

test('documents up to 50 MB pass the size check and are rejected only above it', async () => {
  const sized = (size) => ({name: 'roteiro.docx', type: mime, size, arrayBuffer: async () => new ArrayBuffer(16)});
  await assert.rejects(readScriptDocument(sized(50 * 1024 * 1024)), error => !/limite de 50 MB/.test(error.message));
  await assert.rejects(readScriptDocument(sized(50 * 1024 * 1024 + 1)), /limite de 50 MB/);
});
