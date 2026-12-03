import {parseArcHeading} from './script-arcs.js';

const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;
const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_CHARACTERS = 200000;
const WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const STRICT_WORD_NAMESPACE = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const INVALID_ZIP = 'A estrutura interna deste .docx está inválida. Salve o documento novamente no Word ou Google Docs.';
const XML_TOO_LARGE = 'O conteúdo descompactado do documento ultrapassa o limite de 12 MB. Divida o roteiro em arquivos menores.';
const TEXT_TOO_LARGE = 'O roteiro ultrapassa o limite de 200 mil caracteres. Divida-o em arquivos menores.';
const PDF_NOT_SUPPORTED = 'PDFs não são aceitos. Abra o roteiro no Google Docs e use Arquivo → Fazer download → Microsoft Word (.docx).';
const MIME_TYPES = {
  docx: new Set(['', 'application/octet-stream', 'application/zip', 'application/x-zip-compressed', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  xlsx: new Set(['', 'application/octet-stream', 'application/zip', 'application/x-zip-compressed', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  txt: new Set(['', 'application/octet-stream', 'text/plain']),
  md: new Set(['', 'application/octet-stream', 'text/plain', 'text/markdown', 'text/x-markdown', 'application/markdown']),
};

function selectedFile(file, expectedExtension) {
  if (!file || typeof file.name !== 'string' || typeof file.arrayBuffer !== 'function' ||
      !Number.isSafeInteger(file.size) || file.size < 0) throw new TypeError('Selecione um documento válido.');
  const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  if (extension === 'pdf') throw new Error(PDF_NOT_SUPPORTED);
  if (!MIME_TYPES[extension] || (expectedExtension && extension !== expectedExtension)) {
    throw new Error('Formato não suportado. Envie .docx, .xlsx, .txt ou .md. Para Google Docs, baixe em Arquivo → Fazer download → Microsoft Word (.docx); para Google Planilhas, baixe como Microsoft Excel (.xlsx).');
  }
  const type = typeof file.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
  if (!MIME_TYPES[extension].has(type)) throw new Error('O tipo do arquivo não corresponde ao formato selecionado. Envie um documento .docx, .xlsx, .txt ou .md.');
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error('O arquivo ultrapassa o limite de 50 MB.');
  if (!file.size) throw new Error('O documento está vazio.');
  return extension;
}

function readableText(value) {
  const text = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('O documento não contém texto legível.');
  if (text.length > MAX_TEXT_CHARACTERS) throw new Error(TEXT_TOO_LARGE);
  return text;
}

const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

async function inflateRaw(bytes) {
  let decompressor;
  try {
    if (typeof DecompressionStream !== 'function') throw new Error();
    decompressor = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error('Este navegador não oferece suporte à leitura de .docx. Atualize o navegador e tente novamente.');
  }
  const reader = new Blob([bytes]).stream().pipeThrough(decompressor).getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_XML_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(XML_TOO_LARGE);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error.message === XML_TOO_LARGE) throw error;
    throw new Error('Não foi possível descompactar este .docx. Tente salvá-lo novamente no Word ou Google Docs.');
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {result.set(chunk, offset); offset += chunk.byteLength;}
  return result;
}

async function zipEntryXml(buffer, entryName, {kind = 'docx', optional = false, maxElements = 100000, missing} = {}) {
  try {
    return await zipEntryXmlUnchecked(buffer, entryName, {optional, maxElements, missing});
  } catch (error) {
    if (kind !== 'docx' && typeof error?.message === 'string') {
      error.message = error.message.replace(/\.docx\b/g, `.${kind}`).replace('Word ou Google Docs', 'Excel ou Google Planilhas');
    }
    throw error;
  }
}

async function documentXml(buffer) {return zipEntryXml(buffer, 'word/document.xml');}

async function zipEntryXmlUnchecked(buffer, entryName, {optional, maxElements, missing}) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > MAX_DOCUMENT_BYTES) throw new Error('O arquivo ultrapassa o limite de 50 MB.');
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const bounds = (offset, length, end = bytes.length) => {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset > end || length > end - offset) throw new Error(INVALID_ZIP);
  };
  let endRecord = -1;
  // The comment may contain ZIP signatures; only a record ending at EOF is valid.
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 22 - 65535); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      endRecord = offset;
      break;
    }
  }
  if (endRecord < 0) throw new Error('O arquivo não parece ser um .docx válido.');
  const count = view.getUint16(endRecord + 10, true);
  const centralSize = view.getUint32(endRecord + 12, true);
  const centralStart = view.getUint32(endRecord + 16, true);
  if (view.getUint16(endRecord + 4, true) || view.getUint16(endRecord + 6, true) ||
      view.getUint16(endRecord + 8, true) !== count || count === 65535 ||
      centralSize === 0xffffffff || centralStart === 0xffffffff) {
    throw new Error('Este .docx usa um formato ZIP não suportado. Salve-o novamente no Word ou Google Docs.');
  }
  if (!count || count > 4096 || centralSize < count * 46) throw new Error(INVALID_ZIP);
  bounds(centralStart, centralSize, endRecord);
  const centralEnd = centralStart + centralSize;
  let offset = centralStart;
  let entry;
  for (let index = 0; index < count; index++) {
    bounds(offset, 46, centralEnd);
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error(INVALID_ZIP);
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const checksum = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    bounds(offset, 46 + nameLength + extraLength + commentLength, centralEnd);
    if (!nameLength || view.getUint16(offset + 34, true) !== 0) throw new Error(INVALID_ZIP);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength);
    if (new TextDecoder().decode(name) === entryName) {
      if (entry) throw new Error(INVALID_ZIP);
      if (flags & 0x2041) throw new Error('Documentos .docx protegidos por senha ou criptografados não são suportados.');
      if ((flags & ~0x080e) || ![0, 8].includes(method)) throw new Error('Este .docx usa um tipo de compactação não suportado. Salve-o novamente no Word ou Google Docs.');
      if (uncompressedSize > MAX_XML_BYTES) throw new Error(XML_TOO_LARGE);
      if (compressedSize === 0xffffffff || localOffset === 0xffffffff) throw new Error(INVALID_ZIP);
      entry = {flags, method, checksum, compressedSize, uncompressedSize, localOffset, name};
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset !== centralEnd) throw new Error(INVALID_ZIP);
  if (!entry) {
    if (optional) return null;
    throw new Error(missing || 'Não encontrei o texto principal dentro deste .docx.');
  }
  bounds(entry.localOffset, 30, centralStart);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50 ||
      view.getUint16(entry.localOffset + 6, true) !== entry.flags ||
      view.getUint16(entry.localOffset + 8, true) !== entry.method) throw new Error(INVALID_ZIP);
  const localNameLength = view.getUint16(entry.localOffset + 26, true);
  const localExtraLength = view.getUint16(entry.localOffset + 28, true);
  bounds(entry.localOffset, 30 + localNameLength + localExtraLength, centralStart);
  const localName = bytes.subarray(entry.localOffset + 30, entry.localOffset + 30 + localNameLength);
  if (localName.length !== entry.name.length || localName.some((byte, index) => byte !== entry.name[index])) throw new Error(INVALID_ZIP);
  if (!(entry.flags & 8) && (view.getUint32(entry.localOffset + 14, true) !== entry.checksum ||
      view.getUint32(entry.localOffset + 18, true) !== entry.compressedSize ||
      view.getUint32(entry.localOffset + 22, true) !== entry.uncompressedSize)) throw new Error(INVALID_ZIP);
  const start = entry.localOffset + 30 + localNameLength + localExtraLength;
  bounds(start, entry.compressedSize, centralStart);
  if (entry.flags & 8) {
    let descriptor = start + entry.compressedSize;
    bounds(descriptor, 4, centralStart);
    if (view.getUint32(descriptor, true) === 0x08074b50) descriptor += 4;
    bounds(descriptor, 12, centralStart);
    if (view.getUint32(descriptor, true) !== entry.checksum ||
        view.getUint32(descriptor + 4, true) !== entry.compressedSize ||
        view.getUint32(descriptor + 8, true) !== entry.uncompressedSize) throw new Error(INVALID_ZIP);
  }
  const compressed = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0 && entry.compressedSize !== entry.uncompressedSize) throw new Error(INVALID_ZIP);
  const xmlBytes = entry.method === 0 ? compressed : await inflateRaw(compressed);
  if (xmlBytes.length !== entry.uncompressedSize || crc32(xmlBytes) !== entry.checksum) throw new Error('O conteúdo deste .docx está corrompido. Salve o documento novamente.');
  let xml;
  try {xml = new TextDecoder('utf-8', {fatal: true}).decode(xmlBytes);} catch {throw new Error('A codificação do texto deste .docx é inválida. Salve o documento novamente.');}
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error('Este .docx contém declarações XML não suportadas. Salve-o novamente no Word ou Google Docs.');
  // Limit DOM allocation before parsing, including documents with little visible text.
  const tags = /<[A-Za-z_]/g;
  let elements = 0;
  while (tags.exec(xml)) {
    if (++elements > maxElements) throw new Error('O documento é complexo demais para leitura local. Divida o roteiro em arquivos menores.');
  }
  return xml;
}

/** Reads only local bytes; no network requests or browser storage are used. */
export async function readDocxFile(file) {
  selectedFile(file, 'docx');
  const xml = await documentXml(await file.arrayBuffer());
  if (typeof DOMParser !== 'function') throw new Error('Este navegador não oferece suporte à leitura de .docx. Atualize-o e tente novamente.');
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Não foi possível interpretar o texto deste .docx.');
  const root = parsed.documentElement;
  if (root?.localName !== 'document' || ![WORD_NAMESPACE, STRICT_WORD_NAMESPACE].includes(root.namespaceURI)) throw new Error('Não encontrei um documento Word válido neste arquivo.');
  const body = [...root.children].find(node => node.localName === 'body' && node.namespaceURI === root.namespaceURI);
  if (!body) throw new Error('Não encontrei o texto principal dentro deste .docx.');
  const paragraphs = body.getElementsByTagNameNS(root.namespaceURI, 'p');
  const lines = [];
  let textLength = 0;
  // Bound traversal even when a small ZIP expands to many empty paragraphs.
  if (paragraphs.length > 20000) throw new Error('O documento contém parágrafos demais. Divida o roteiro em arquivos menores.');
  for (const paragraph of paragraphs) {
    let line = '';
    for (const node of paragraph.getElementsByTagNameNS(root.namespaceURI, '*')) {
      let ancestor = node.parentElement;
      while (ancestor && ancestor !== paragraph && !(ancestor.localName === 'p' && ancestor.namespaceURI === root.namespaceURI)) ancestor = ancestor.parentElement;
      if (ancestor !== paragraph) continue;
      if (node.localName === 't') line += node.textContent || '';
      else if (node.localName === 'tab') line += '\t';
      else if (node.localName === 'br' || node.localName === 'cr') line += '\n';
      if (textLength + line.length > MAX_TEXT_CHARACTERS) throw new Error(TEXT_TOO_LARGE);
    }
    line = line.trim();
    if (line) {lines.push(line); textLength += line.length + (lines.length > 1 ? 2 : 0);}
  }
  return readableText(lines.join('\n\n'));
}

const INVALID_TABLE = 'Não foi possível identificar com segurança as colunas C e D da tabela no Word (fala e descrição da cena). Use uma tabela com pelo menos quatro colunas, com os títulos “Fala” e “Descrição da cena” na primeira linha, sem mesclar essas colunas com outras.';
const DELETED_CONTENT = new Set(['del', 'moveFrom']);
const NON_SCRIPT_CONTENT = new Set(['drawing', 'pict', 'object', 'txbxContent', 'instrText', 'delText', 'sdtPr', 'customXmlPr']);

function wordChildren(node, namespace, name) {
  return [...(node?.children || [])].filter(child => child.namespaceURI === namespace && (!name || child.localName === name));
}

/** Rows and cells may be wrapped in content controls, as in some Google Docs exports. */
function tableParts(container, namespace, name, depth = 0) {
  if (depth > 256) throw new Error('O documento é complexo demais para leitura local. Simplifique os elementos aninhados do Word.');
  return wordChildren(container, namespace).flatMap(child => child.localName === name ? [child]
    : ['sdt', 'sdtContent', 'customXml'].includes(child.localName) ? tableParts(child, namespace, name, depth + 1) : []);
}

function property(node, namespace, name) {
  const matches = wordChildren(node, namespace, name);
  if (matches.length > 1) throw new Error(INVALID_TABLE);
  return matches[0];
}

function wordValue(node, namespace) { return node?.getAttributeNS(namespace, 'val'); }

function numericProperty(node, namespace, name, fallback, maximum, minimum = 0) {
  const element = property(node, namespace, name);
  if (!element) return fallback;
  const value = wordValue(element, namespace);
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value)) throw new Error(INVALID_TABLE);
  const number = Number(value);
  if (number < minimum || number > maximum) throw new Error(INVALID_TABLE);
  return number;
}

function enabledProperty(node, namespace, name) {
  const element = property(node, namespace, name);
  return element && !['0', 'false', 'off'].includes(wordValue(element, namespace));
}

function wordBlocks(container, namespace) {
  const result = [];
  function walk(node, depth = 0) {
    if (depth > 256) throw new Error('O documento é complexo demais para leitura local. Simplifique os elementos aninhados do Word.');
    for (const child of wordChildren(node, namespace)) {
      if (DELETED_CONTENT.has(child.localName) || NON_SCRIPT_CONTENT.has(child.localName)) continue;
      if (child.localName === 'p' || child.localName === 'tbl') result.push(child);
      else if (['sdt', 'sdtContent', 'customXml', 'ins', 'moveTo'].includes(child.localName)) walk(child, depth + 1);
    }
  }
  walk(container);
  return result;
}

function paragraphText(paragraph, namespace) {
  let text = '';
  function walk(node, depth = 0) {
    if (depth > 256) throw new Error('O documento é complexo demais para leitura local. Simplifique os elementos aninhados do Word.');
    for (const child of wordChildren(node, namespace)) {
      const name = child.localName;
      if (DELETED_CONTENT.has(name) || NON_SCRIPT_CONTENT.has(name)) continue;
      if (name === 'r') {
        const properties = property(child, namespace, 'rPr');
        if (enabledProperty(properties, namespace, 'vanish') || enabledProperty(properties, namespace, 'webHidden')) continue;
      }
      if (name === 't') text += child.textContent || '';
      else if (name === 'tab') text += '\t';
      else if (name === 'br' || name === 'cr') text += '\n';
      else if (!['pPr', 'rPr'].includes(name)) walk(child, depth + 1);
      if (text.length > MAX_TEXT_CHARACTERS) throw new Error(TEXT_TOO_LARGE);
    }
  }
  walk(paragraph);
  return text.replace(/\r\n?/g, '\n').trim();
}

function cellText(cell, namespace) {
  const blocks = wordBlocks(cell, namespace);
  if (blocks.some(block => block.localName === 'tbl')) throw new Error('Tabelas aninhadas não são suportadas no roteiro. Coloque as cenas em uma única tabela do Word.');
  return blocks.map(block => paragraphText(block, namespace)).filter(Boolean).join('\n');
}

const headerKey = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const isDescriptionHeader = value => /^(?:d|descri[cç]ao(?: da| do)? (?:cena|take)|scene description)$/.test(headerKey(value));
const DESCRIPTION_HEADER = /^(?:descricao(?: d[ao])?(?: cena| take)?|scene description)$/;
const CONTEXT_HEADER = /^falas?(?:\s*\[?(?:br|pt-br)\]?|\s+em\s+portugues)?$/;
const isDescriptionColumnHeader = value => DESCRIPTION_HEADER.test(headerKey(value));
const isContextColumnHeader = value => CONTEXT_HEADER.test(headerKey(value));
const DEFAULT_COLUMNS = Object.freeze({description: 3, context: 2});
const columnLetter = index => {let value = index + 1, letters = '';while (value > 0) {letters = String.fromCharCode(65 + (value - 1) % 26) + letters;value = Math.floor((value - 1) / 26);}return letters;};
const columnLetters = columns => ({description: columnLetter(columns.description), context: columns.context == null ? null : columnLetter(columns.context)});

function scriptCollector() {
  const blocks = [];
  const markers = [];
  let length = 0;
  function addBlock(text) {
      if (!text.trim()) return null;
      const start = length + (blocks.length ? 2 : 0);
      const end = start + text.length;
      if (end > MAX_TEXT_CHARACTERS) throw new Error(TEXT_TOO_LARGE);
      const block = {start, end, text, contexts: new Map()};
      blocks.push(block); length = end;
      return block;
  }
  const collector = {
    add(text) {
      const added = [];
      let lines = [];
      const flush = () => {const block = addBlock(lines.join('\n').trim());if (block) added.push(block);lines = [];};
      for (const line of text.split('\n')) {
        if (parseArcHeading(line)) {flush();collector.arc(line);}
        else lines.push(line);
      }
      flush();
      return added;
    },
    arc(text) {
      const arc = parseArcHeading(text);
      if (!arc) return false;
      if (markers.length >= 10000) throw new Error('O documento contém arcos demais. Divida o roteiro em arquivos menores.');
      markers.push({offset: length, arc: arc.id});
      return true;
    },
    finish(layout, {format = 'docx', columns = collector.columns, emptyMessage} = {}) {
      if (!blocks.length) throw new Error(emptyMessage || (layout === 'table' ? 'Não encontrei descrições legíveis na coluna de descrição da cena (D) da tabela do Word.' : 'O documento não contém texto legível.'));
      const contextRows = [];
      let contextLength = 0;
      for (const block of blocks) {
        const text = [...block.contexts.values()].join('\n\n');
        if (!text) continue;
        contextLength += text.length;
        if (contextLength > MAX_TEXT_CHARACTERS) throw new Error('O texto da coluna C ultrapassa o limite de 200 mil caracteres. Divida o documento.');
        contextRows.push({start: block.start, end: block.end, text});
      }
      const arcSections = [];
      let active = null, start = 0;
      for (const marker of markers) {
        if (marker.arc === active) continue;
        if (active) arcSections.push({start, end: marker.offset, arc: active});
        active = marker.arc; start = marker.offset;
      }
      if (active) arcSections.push({start, end: length, arc: active});
      const sourceRows = blocks.filter(block => block.row !== undefined).map(block => ({start: block.start, end: block.end, row: block.row, ...(block.sheet ? {sheet: block.sheet} : {})}));
      return {text: blocks.map(block => block.text).join('\n\n'), contextRows, arcSections, format, layout,
        ...(sourceRows.length ? {sourceRows} : {}), ...(columns ? {columnLetters: columnLetters(columns)} : {})};
    },
  };
  return collector;
}

/** Find the columns by their header text so an inserted or moved column does not silently change what is read. */
function detectTableColumns(rows, namespace, columnCount) {
  for (const row of rows.slice(0, 100)) {
    try {
      const rowProperties = property(row, namespace, 'trPr');
      if (property(rowProperties, namespace, 'del')) continue;
      let column = numericProperty(rowProperties, namespace, 'gridBefore', 0, columnCount);
      const cells = [];
      for (const node of tableParts(row, namespace, 'tc')) {
        const span = numericProperty(property(node, namespace, 'tcPr'), namespace, 'gridSpan', 1, columnCount, 1);
        cells.push({start: column, span, node});
        column += span;
      }
      const description = cells.find(cell => cell.span === 1 && isDescriptionColumnHeader(cellText(cell.node, namespace)));
      if (!description) continue;
      const context = cells.find(cell => cell.span === 1 && cell.start < description.start && isContextColumnHeader(cellText(cell.node, namespace)));
      return {description: description.start, context: context ? context.start : description.start > 0 ? description.start - 1 : null};
    } catch { /* A malformed row is reported by the main pass below. */ }
  }
  return null;
}

function collectScriptTable(table, namespace, output) {
  if (table.getElementsByTagNameNS(namespace, 'tbl').length) throw new Error('Tabelas aninhadas não são suportadas no roteiro.');
  const tableProperties = property(table, namespace, 'tblPr');
  if (enabledProperty(tableProperties, namespace, 'bidiVisual')) throw new Error(INVALID_TABLE);
  const grid = property(table, namespace, 'tblGrid');
  const columnCount = wordChildren(grid, namespace, 'gridCol').length;
  if (columnCount < 4 || columnCount > 64) throw new Error(INVALID_TABLE);
  let merges = new Map();
  const rows = tableParts(table, namespace, 'tr');
  if (rows.length > 20000) throw new Error('A tabela contém linhas demais. Divida o roteiro.');
  const columns = detectTableColumns(rows, namespace, columnCount) || output.columns || DEFAULT_COLUMNS;
  if (columns.description >= columnCount) throw new Error(INVALID_TABLE);
  output.columns = columns;
  for (const row of rows) {
    const rowProperties = property(row, namespace, 'trPr');
    if (property(rowProperties, namespace, 'del')) continue;
    let column = numericProperty(rowProperties, namespace, 'gridBefore', 0, columnCount);
    const after = numericProperty(rowProperties, namespace, 'gridAfter', 0, columnCount);
    const cells = [];
    const nextMerges = new Map();
    for (const node of tableParts(row, namespace, 'tc')) {
      const props = property(node, namespace, 'tcPr');
      if (['hMerge', 'cellDel', 'cellMerge'].some(name => property(props, namespace, name))) throw new Error(INVALID_TABLE);
      const span = numericProperty(props, namespace, 'gridSpan', 1, columnCount, 1);
      if (column + span > columnCount) throw new Error(INVALID_TABLE);
      const vertical = property(props, namespace, 'vMerge');
      const mergeValue = vertical ? wordValue(vertical, namespace) || 'continue' : null;
      if (vertical && !['restart', 'continue'].includes(mergeValue)) throw new Error(INVALID_TABLE);
      // Read text lazily: columns outside C/D never become script content.
      let text;
      const cell = {start: column, span, node, continued: mergeValue === 'continue', text() {return text ??= cellText(node, namespace);}};
      if (cell.continued) {
        const owner = merges.get(column);
        if (!owner || owner.span !== span) throw new Error(INVALID_TABLE);
        const continuationText = cell.text();
        if (continuationText && continuationText !== owner.text()) throw new Error(INVALID_TABLE);
        cell.owner = owner; nextMerges.set(column, owner);
      } else {
        cell.owner = cell;
        if (mergeValue === 'restart') nextMerges.set(column, cell);
      }
      cells.push(cell); column += span;
    }
    if (column + after !== columnCount) throw new Error(INVALID_TABLE);
    merges = nextMerges;
    if (cells.length === 1 && cells[0].start === 0 && cells[0].span === columnCount) {
      const text = cells[0].text();
      if (/^\s*ROSTO\b/im.test(text)) throw new Error(INVALID_TABLE);
      for (const line of text.split('\n')) output.arc(line);
      merges.clear();
      continue;
    }
    const selected = index => cells.find(cell => cell.start <= index && index < cell.start + cell.span);
    const c = columns.context == null ? undefined : selected(columns.context), d = selected(columns.description);
    if (!d) continue;
    if (d.span !== 1 || c && c.span !== 1) throw new Error(INVALID_TABLE);
    const description = d.owner.text();
    if (!d.continued && output.arc(description)) {merges.clear();continue;}
    if (!description || isDescriptionHeader(description)) continue;
    const selectedBlocks = d.continued ? d.owner.blocks || [] : output.add(description);
    if (!d.continued) d.owner.blocks = selectedBlocks;
    if (selectedBlocks.length && c) {
      const speech = c.owner.text();
      if (speech) for (const block of selectedBlocks) block.contexts.set(c.owner, speech);
    }
  }
}

/** Read Word table columns directly; a document without tables is read as a linear ROSTO script. */
export async function readDocxScript(file) {
  selectedFile(file, 'docx');
  const xml = await documentXml(await file.arrayBuffer());
  if (typeof DOMParser !== 'function') throw new Error('Este navegador não oferece suporte à leitura de .docx. Atualize-o e tente novamente.');
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Não foi possível interpretar o texto deste .docx.');
  const root = parsed.documentElement;
  const namespace = root?.namespaceURI;
  if (root?.localName !== 'document' || ![WORD_NAMESPACE, STRICT_WORD_NAMESPACE].includes(namespace)) throw new Error('Não encontrei um documento Word válido neste arquivo.');
  const body = wordChildren(root, namespace, 'body')[0];
  if (!body) throw new Error('Não encontrei o texto principal dentro deste .docx.');
  if (body.getElementsByTagNameNS(namespace, 'p').length > 20000) throw new Error('O documento contém parágrafos demais. Divida o roteiro.');
  const blocks = wordBlocks(body, namespace);
  const layout = blocks.some(block => block.localName === 'tbl') ? 'table' : 'paragraphs';
  const output = scriptCollector();
  for (const block of blocks) {
    if (block.localName === 'tbl') collectScriptTable(block, namespace, output);
    else {
      const text = paragraphText(block, namespace);
      if (layout === 'table') for (const line of text.split('\n')) output.arc(line);
      else if (!output.arc(text)) output.add(text);
    }
  }
  return output.finish(layout);
}

const XLSX_NAMESPACES = new Set(['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main']);
const RELATIONSHIP_NAMESPACES = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'];
const MAX_SHEETS = 30;
const MAX_SHEET_ROWS = 20000;
const MAX_SHEET_CELLS = 400000;
const HEADER_SCAN_ROWS = 100;

function xmlRoot(xml, expected, label) {
  if (typeof DOMParser !== 'function') throw new Error('Este navegador não oferece suporte à leitura de .xlsx. Atualize-o e tente novamente.');
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Não foi possível interpretar esta planilha .xlsx.');
  const root = parsed.documentElement;
  if (root?.localName !== expected) throw new Error(`Não encontrei ${label} válido neste .xlsx.`);
  return root;
}

const childNodes = (node, name) => [...(node?.children || [])].filter(child => child.localName === name);

function relationshipId(node) {
  const direct = node.getAttribute?.('r:id');
  if (direct) return direct;
  for (const namespace of RELATIONSHIP_NAMESPACES) {
    const value = node.getAttributeNS?.(namespace, 'id');
    if (value) return value;
  }
  return null;
}

function sharedStringText(item) {
  let text = '';
  const walk = (node, depth = 0) => {
    if (depth > 8) throw new Error('A planilha contém texto formatado complexo demais para leitura local.');
    for (const child of node.children || []) {
      if (child.localName === 't') text += child.textContent || '';
      else if (child.localName === 'r') walk(child, depth + 1);
      // Phonetic guides (rPh) are annotations, not cell text.
    }
  };
  walk(item);
  return text;
}

function columnIndex(reference) {
  const match = /^([A-Za-z]{1,3})\d*$/.exec(reference || '');
  if (!match) return null;
  let index = 0;
  for (const letter of match[1].toUpperCase()) index = index * 26 + letter.charCodeAt(0) - 64;
  return index > 16384 ? null : index - 1;
}

function sheetRows(root, strings) {
  const data = childNodes(root, 'sheetData')[0];
  if (!data) return [];
  const rows = [];
  let cells = 0;
  let previousRow = 0;
  for (const row of childNodes(data, 'row')) {
    if (rows.length >= MAX_SHEET_ROWS) throw new Error('A planilha contém linhas demais. Divida o roteiro em arquivos menores ou use apenas as abas necessárias.');
    const declared = row.getAttribute?.('r');
    const number = declared && /^\d{1,7}$/.test(declared) ? Number(declared) : previousRow + 1;
    previousRow = number;
    const values = new Map();
    let previousColumn = -1;
    for (const cell of childNodes(row, 'c')) {
      if (++cells > MAX_SHEET_CELLS) throw new Error('A planilha é complexa demais para leitura local. Divida o roteiro em arquivos menores.');
      const column = columnIndex(cell.getAttribute?.('r')) ?? previousColumn + 1;
      previousColumn = column;
      const type = cell.getAttribute?.('t') || 'n';
      const raw = childNodes(cell, 'v')[0]?.textContent ?? '';
      let text = '';
      if (type === 's') text = strings[Number(raw)] ?? '';
      else if (type === 'inlineStr') text = childNodes(cell, 'is').map(sharedStringText).join('');
      else if (type === 'b') text = raw === '1' ? 'VERDADEIRO' : raw === '0' ? 'FALSO' : '';
      else if (type !== 'e') text = raw;
      text = text.replace(/\r\n?/g, '\n').trim();
      if (text) values.set(column, text);
    }
    rows.push({number, cells: values});
  }
  return rows;
}

function sheetColumns(rows) {
  for (const row of rows.slice(0, HEADER_SCAN_ROWS)) {
    for (const [column, text] of row.cells) {
      if (!isDescriptionColumnHeader(text)) continue;
      const context = [...row.cells].find(([other, value]) => other < column && isContextColumnHeader(value));
      return {description: column, context: context ? context[0] : column > 0 ? column - 1 : null, headerRow: row.number};
    }
  }
  return null;
}

function collectSheet(rows, columns, output, sheet, multiple) {
  const column = columns.description;
  for (const row of rows) {
    if (row.number === columns.headerRow) continue;
    const description = row.cells.get(column) || '';
    if (!description) {
      // A merged title row such as “ARCO 2 - Chegada” has exactly one filled cell outside the speech column.
      const filled = [...row.cells].filter(([, text]) => text);
      if (filled.length === 1 && filled[0][0] !== columns.context) for (const line of filled[0][1].split('\n')) output.arc(line);
      continue;
    }
    if (isDescriptionHeader(description)) continue;
    const blocks = output.add(description);
    for (const block of blocks) {
      block.row = row.number;
      if (multiple) block.sheet = sheet;
    }
    const speech = columns.context == null ? '' : row.cells.get(columns.context) || '';
    if (speech && !isDescriptionHeader(speech) && !isContextColumnHeader(speech)) for (const block of blocks) block.contexts.set(row, speech);
  }
}

/** Read a Google Sheets/Excel export: the description column is found by its header and C is kept as context. */
export async function readXlsxScript(file) {
  selectedFile(file, 'xlsx');
  const buffer = await file.arrayBuffer();
  const options = {kind: 'xlsx', maxElements: 400000};
  const workbook = xmlRoot(await zipEntryXml(buffer, 'xl/workbook.xml', {...options, missing: 'Não encontrei as abas dentro deste .xlsx. Baixe a planilha novamente em Arquivo → Fazer download → Microsoft Excel (.xlsx).'}), 'workbook', 'um livro de planilhas');
  if (!XLSX_NAMESPACES.has(workbook.namespaceURI)) throw new Error('Não encontrei um livro de planilhas válido neste .xlsx.');
  const relationshipsXml = await zipEntryXml(buffer, 'xl/_rels/workbook.xml.rels', {...options, missing: 'Não encontrei a lista de abas deste .xlsx.'});
  const targets = new Map();
  for (const relationship of childNodes(xmlRoot(relationshipsXml, 'Relationships', 'o índice de abas'), 'Relationship')) {
    const id = relationship.getAttribute?.('Id');
    const target = relationship.getAttribute?.('Target');
    if (id && target && /\/worksheet$/.test(relationship.getAttribute?.('Type') || '')) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/\/(?:\.\/)+/g, '/'));
  }
  const sheets = childNodes(childNodes(workbook, 'sheets')[0], 'sheet').filter(sheet => !['hidden', 'veryHidden'].includes(sheet.getAttribute?.('state')));
  if (!sheets.length) throw new Error('Esta planilha não tem abas visíveis para analisar.');
  if (sheets.length > MAX_SHEETS) throw new Error('A planilha tem abas demais. Envie apenas as abas do roteiro.');
  const sharedXml = await zipEntryXml(buffer, 'xl/sharedStrings.xml', {...options, optional: true});
  const strings = sharedXml ? childNodes(xmlRoot(sharedXml, 'sst', 'a lista de textos'), 'si').map(sharedStringText) : [];
  const parsed = [];
  for (const sheet of sheets) {
    const name = sheet.getAttribute?.('name') || `Aba ${parsed.length + 1}`;
    const target = targets.get(relationshipId(sheet));
    if (!target || /\.\./.test(target)) throw new Error(`Não encontrei os dados da aba “${name}” neste .xlsx.`);
    const root = xmlRoot(await zipEntryXml(buffer, target, {...options, missing: `Não encontrei os dados da aba “${name}” neste .xlsx.`}), 'worksheet', `a aba “${name}”`);
    const rows = sheetRows(root, strings);
    parsed.push({name, rows, columns: sheetColumns(rows)});
  }
  // Tabs without a recognizable header (summaries, notes) are skipped; a sheet without headers falls back to D with C as speech.
  let selected = parsed.filter(sheet => sheet.columns);
  if (!selected.length) selected = [{...parsed[0], columns: {...DEFAULT_COLUMNS, headerRow: null}}];
  const output = scriptCollector();
  output.columns = selected[0].columns;
  for (const sheet of selected) collectSheet(sheet.rows, sheet.columns, output, sheet.name, selected.length > 1);
  const result = output.finish('table', {format: 'xlsx', columns: selected[0].columns, emptyMessage: `Não encontrei descrições legíveis na coluna “Descrição da cena” (${columnLetter(selected[0].columns.description)}) da planilha. Confira se o título da coluna está na primeira linha da tabela.`});
  return {...result, sheets: selected.map(sheet => sheet.name)};
}

/** Structured entry point used by the analyzer; legacy plain-text readers remain available. */
export async function readScriptDocument(file) {
  if (typeof file?.name === 'string' && /\.doc$/i.test(file.name)) throw new Error('O formato .doc antigo não é suportado. Abra no Word e salve como Documento do Word (.docx).');
  const extension = selectedFile(file);
  if (extension === 'docx') return readDocxScript(file);
  if (extension === 'xlsx') return readXlsxScript(file);
  throw new Error('Envie um documento do Google Docs (.docx) ou planilha (.xlsx) para analisar o roteiro.');
}

export async function readSceneDocument(file) {
  const extension = selectedFile(file);
  if (extension === 'docx') return readDocxFile(file);
  if (extension === 'xlsx') return (await readXlsxScript(file)).text;
  const buffer = await file.arrayBuffer();
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength > MAX_DOCUMENT_BYTES) throw new Error('O arquivo ultrapassa o limite de 50 MB.');
  let text;
  try {text = new TextDecoder('utf-8', {fatal: true}).decode(buffer);} catch {throw new Error('O texto precisa estar em UTF-8. Salve o arquivo nessa codificação e tente novamente.');}
  return readableText(text);
}
