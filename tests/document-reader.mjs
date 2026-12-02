import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateRawSync} from 'node:zlib';
import {readDocxFile, readSceneDocument} from '../document-reader.js';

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
  await assert.rejects(readSceneDocument({name: 'a.txt', size: 10 * 1024 * 1024 + 1, arrayBuffer() {throw new Error('Must not read');}}), /10 MB/);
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
