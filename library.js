import {parseArcHeading} from './script-arcs.js';

const HOUR = 60 * 60 * 1000;

function addedDate(item) {
  const value = item?.createdAt;
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Recency is based on the date an emote entered this catalog. */
export function getRecency(item, now = Date.now()) {
  const date = addedDate(item);
  if (!date || !Number.isFinite(now)) return null;
  const age = now - date.getTime();
  if (age < 0 || age > 7 * 24 * HOUR) return null;
  return age <= 48 * HOUR
    ? {label: 'Novo', kind: 'new'}
    : {label: 'Recente', kind: 'recent'};
}

/** Uses the visitor's local timezone, as other browser date displays do. */
export function formatAddedDate(item) {
  const date = addedDate(item);
  return date ? date.toLocaleDateString('pt-BR') : 'Data de inclusão não informada';
}

/** Name every emote "<emotion> <number>": curated items keep catalog order, team uploads follow by date and keep their Roblox name after it. */
export function numberEmotes(items) {
  if (!Array.isArray(items)) throw new TypeError('Informe a lista de emotes do catálogo.');
  const added = item => String(item.createdAt || '');
  const ordered = [...items.filter(item => !item.addedBy),
    ...items.filter(item => item.addedBy).sort((a, b) => added(a).localeCompare(added(b)) || String(a.id).localeCompare(String(b.id)))];
  const counts = new Map();
  const names = new Map();
  for (const item of ordered) {
    const number = (counts.get(item.category) || 0) + 1;
    counts.set(item.category, number);
    names.set(item, `${item.category} ${number}`);
  }
  return items.map(item => {
    const originalName = item.originalName || item.name;
    return {...item, name: item.addedBy ? `${names.get(item)} - ${originalName}` : names.get(item), originalName};
  });
}

/** Preserve catalog order and ignore saved IDs absent from the catalog. */
export function listSavedItems(items, saved) {
  return items.filter(item => saved.has(item.id));
}

const MAX_SCENE_TEXT_CHARACTERS = 200000;
const MAX_SCENES = 1000;
const CATALOG_ID = /^\d{6,16}$/;
const FACE_HEADING = /^\s*ROSTO\b/iu;
const sceneNormalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();

function adjectiveForms(words) {
  return words.flatMap(word => word.endsWith('o')
    ? [word, word.slice(0, -1) + 'a', word + 's', word.slice(0, -1) + 'as']
    : [word, word.endsWith('z') ? word + 'es' : word + 's']);
}

const SCENE_EMOTIONS = [
  {adjectives: ['animado', 'feliz', 'alegre', 'bobo', 'empolgado', 'euforico', 'contente', 'sorridente'], words: ['sorrindo', 'rindo', 'alegria'], categories: ['Muito feliz', 'Feliz'], emoji: '😄', label: 'feliz / animado'},
  {adjectives: ['confuso', 'duvidoso', 'indeciso'], words: ['duvida', 'incerteza', 'confusao'], categories: ['Surpresa'], emoji: '🤔', label: 'em dúvida'},
  {adjectives: ['surpreso', 'espantado', 'chocado'], words: ['surpresa'], categories: ['Surpresa'], emoji: '😲', label: 'surpreso'},
  {adjectives: ['bravo', 'furioso', 'irritado', 'nervoso', 'raivoso', 'enraivecido'], words: ['raiva', 'irritacao'], categories: ['Raiva'], emoji: '😠', label: 'bravo / furioso'},
  {adjectives: ['serio', 'determinado', 'focado'], words: [], categories: ['Confiança'], emoji: '😐', label: 'sério / determinado'},
  {adjectives: ['confiante', 'orgulhoso'], words: ['confianca'], categories: ['Confiança'], emoji: '😎', label: 'confiante'},
  {adjectives: ['tenso', 'ansioso', 'preocupado'], words: [], categories: ['Medo'], emoji: '😬', label: 'tenso'},
  {adjectives: ['machucado'], words: ['dor', 'dores', 'sofrimento'], categories: ['Triste', 'Muito triste'], emoji: '😣', label: 'com dor'},
  {adjectives: ['triste', 'decepcionado', 'choroso', 'desanimado'], words: ['chorando', 'choro', 'tristeza'], categories: ['Triste', 'Muito triste'], emoji: '😢', label: 'triste'},
  {adjectives: ['assustado', 'apavorado'], words: ['medo'], categories: ['Medo'], emoji: '😨', label: 'com medo'},
  // Expressions matched by meaning: each one mixes related emotions and favours emotes whose Roblox name evokes it.
  {adjectives: ['impressionado', 'maravilhado', 'admirado', 'encantado', 'fascinado', 'boquiaberto', 'pasmo'], words: ['impressao'], categories: ['Muito feliz', 'Medo', 'Surpresa'], emoji: '🤩', label: 'impressionado', mix: true, hints: ['excited', 'shocked', 'scared', 'gasp', 'jump']},
  {adjectives: ['malvado', 'malicioso', 'malefico', 'maldoso', 'diabolico', 'sinistro', 'perverso', 'travesso', 'vingativo'], words: ['malicia', 'maldade'], categories: ['Confiança', 'Raiva', 'Feliz'], lead: 'Malvado', emoji: '😈', label: 'malicioso / maléfico', mix: true, hints: ['evil', 'godlike', 'baddie', 'sassy', 'tsundere', 'crossed', 'hehe', 'laughing', 'aura']},
  {adjectives: ['desesperado', 'aflito', 'angustiado', 'atordoado'], words: ['desespero', 'panico', 'agonia'], categories: ['Muito triste', 'Medo'], emoji: '😫', label: 'desesperado', mix: true, hints: ['panic', 'breaking', 'distress', 'terrified', 'tantrum', 'sobbing']},
  {adjectives: ['pensativo', 'reflexivo', 'intrigado'], words: ['pensando', 'refletindo'], categories: ['Surpresa', 'Descanso'], emoji: '🤔', label: 'pensativo', mix: true, hints: ['confused', 'shrug', 'meditation', 'dozing']},
  {adjectives: ['vermelho', 'corado', 'envergonhado', 'timido', 'constrangido'], words: ['vergonha', 'corando', 'timidez'], categories: ['Triste', 'Feliz', 'Medo'], emoji: '😳', label: 'envergonhado / corado', mix: true, hints: ['shy', 'nervous', 'tsundere', 'curled']},
  {adjectives: ['desconfortavel', 'encabulado'], words: ['graca'], categories: ['Triste', 'Surpresa', 'Medo'], emoji: '😅', label: 'sem graça', mix: true, hints: ['shy', 'shrug', 'nervous', 'awkward']},
  {adjectives: ['debochado', 'zombeteiro', 'ironico', 'sarcastico', 'provocador'], words: ['deboche', 'zombando', 'debochando', 'ironia', 'sarcasmo'], categories: ['Feliz', 'Confiança', 'Negação'], emoji: '😏', label: 'debochado', mix: true, hints: ['laughing', 'laugh', 'haha', 'hehe', 'sassy', 'show', 'head', 'nuh']},
  {adjectives: ['curioso', 'interessado'], words: ['curiosidade'], categories: ['Surpresa', 'Confirmação'], emoji: '🧐', label: 'curioso', mix: true, hints: ['confused', 'soyjak', 'point', 'nod']},
  {adjectives: ['fofo', 'meigo', 'carinhoso', 'doce'], words: ['fofura'], categories: ['Feliz', 'Cumprimentos'], emoji: '🥰', label: 'fofo', mix: true, hints: ['cute', 'cutie', 'kawaii', 'cutesy', 'adorable']},
  {adjectives: ['apaixonado', 'romantico', 'amoroso'], words: ['paixao', 'amor'], categories: ['Feliz', 'Muito feliz'], emoji: '😍', label: 'apaixonado', mix: true, hints: ['shy', 'cutie', 'cute', 'cutesy', 'adorable', 'heart']},
  {adjectives: ['convencido', 'metido', 'arrogante', 'esnobe', 'superior', 'vaidoso'], words: ['arrogancia'], categories: ['Confiança'], emoji: '😌', label: 'convencido', mix: true, hints: ['proud', 'show', 'sassy', 'baddie', 'flex', 'fashionable', 'godlike']},
  {adjectives: ['desconfiado', 'suspeito', 'cetico', 'incredulo'], words: ['desconfianca', 'suspeita'], categories: ['Surpresa', 'Negação'], emoji: '🤨', label: 'desconfiado', mix: true, hints: ['confused', 'shrug', 'disagree', 'crossed', 'disapproval']},
  {adjectives: ['enojado', 'enjoado', 'repugnado'], words: ['nojo', 'asco'], categories: ['Negação', 'Raiva'], emoji: '🤢', label: 'com nojo', mix: true, hints: ['stop', 'out', 'disagree', 'dont', 'shake']},
  {adjectives: ['aliviado'], words: ['alivio', 'suspirando', 'suspiro'], categories: ['Feliz', 'Descanso'], emoji: '😮‍💨', label: 'aliviado', mix: true, hints: ['smile', 'relax', 'relaxed', 'chill', 'happy']},
  {adjectives: ['cansado', 'exausto', 'sonolento', 'entediado', 'sono'], words: ['cansaco', 'tedio', 'bocejando', 'dormindo'], categories: ['Descanso', 'Triste'], emoji: '🥱', label: 'cansado', mix: true, hints: ['sleepy', 'sleep', 'dozing', 'bored', 'slumped']},
  {adjectives: ['desnorteado', 'tonto', 'perdido', 'zonzo'], words: ['tontura'], categories: ['Surpresa'], emoji: '😵‍💫', label: 'desnorteado', mix: true, hints: ['dizzy', 'confused']},
  {adjectives: ['tranquilo', 'calmo', 'relaxado', 'sereno'], words: ['calma', 'paz'], categories: ['Descanso', 'Feliz'], emoji: '😌', label: 'tranquilo', mix: true, hints: ['relax', 'relaxed', 'chill', 'meditation', 'peaceful', 'smile']},
  {adjectives: ['impaciente', 'frustrado', 'indignado', 'zangado', 'emburrado'], words: ['impaciencia', 'frustracao', 'indignacao'], categories: ['Raiva', 'Negação'], emoji: '😤', label: 'impaciente', mix: true, hints: ['frustrated', 'crossed', 'stomp', 'pout', 'shake']},
  {adjectives: ['risonho', 'gargalhando'], words: ['risada', 'risadas', 'riso', 'gargalhada'], categories: ['Feliz', 'Muito feliz'], emoji: '😂', label: 'rindo', mix: true, hints: ['laughing', 'laugh', 'haha', 'hehe']},
  {adjectives: ['apreensivo', 'aterrorizado', 'receoso'], words: ['suando', 'suor', 'tremendo', 'receio'], categories: ['Medo'], emoji: '😰', label: 'nervoso / suando', mix: true, hints: ['nervous', 'shaking', 'stressed', 'worried', 'shivering']},
  {adjectives: [], words: ['franzindo', 'sobrancelhas'], categories: ['Raiva', 'Surpresa'], emoji: '😒', label: 'franzindo as sobrancelhas', mix: true, hints: ['angry', 'pout', 'confused']},
  {adjectives: ['concentrado', 'atento'], words: ['concentracao'], categories: ['Confiança'], emoji: '🎯', label: 'concentrado', mix: true, hints: ['confident', 'poise']},
].map(entry => ({...entry, terms: new Set([...adjectiveForms(entry.adjectives), ...entry.words])}));

// A short, explicit negation must not turn "não muito feliz" into a happy face.
const NEGATED_EXPRESSION = /(?:^|\s)(?:nao|nem|sem|nunca)(?:\s+(?:esta|estar|estou|estamos|estao|estava|ficou|ficar|fica|muito|mais|um|uma|pouco|nada|ta|tao|parece|parecer|se|sentindo)){0,4}\s*$/;
const SCENE_TERMS = new Set(SCENE_EMOTIONS.flatMap(entry => [...entry.terms]));
const FACE_LINKS = new Set(['a', 'o', 'as', 'os', 'de', 'do', 'da', 'dos', 'das', 'com', 'e', 'ou', 'mas', 'porem', 'muito', 'muita', 'muitos', 'muitas', 'bem', 'pouco', 'pouca', 'mais', 'um', 'uma', 'nao', 'nem', 'sem', 'nunca', 'nada', 'esta', 'estar', 'estou', 'estamos', 'estao', 'estava', 'ficou', 'ficar', 'fica', 'ta', 'tao', 'parece', 'parecer', 'se', 'sentindo', 'expressao', 'semblante']);

function facialExpressions(line) {
  const facialLine = line.replace(FACE_HEADING, '').trimStart();
  const positiveTerms = new Set();
  let previousWords = [];
  let faceEnd = 0;
  for (const match of facialLine.matchAll(/[\p{L}]+|[^\s]/gu)) {
    const word = sceneNormalize(match[0]);
    if (word === ',' || word === '/' || word === 'mas' || word === 'porem') {
      previousWords = [];
      continue;
    }
    if (!faceEnd && [':', '-', '–', '—'].includes(word)) continue;
    // “Sem graça” is an expression of its own, not a negation.
    const awkward = word === 'graca' && previousWords.at(-1) === 'sem';
    const term = SCENE_TERMS.has(word) && (word !== 'graca' || awkward);
    if (!term && !FACE_LINKS.has(word)) break;
    if (term) {
      faceEnd = match.index + match[0].length;
      if (awkward || !NEGATED_EXPRESSION.test(previousWords.join(' '))) positiveTerms.add(word);
    }
    // Stop at the first action/object instead of interpreting the remainder of the take.
    previousWords.push(word);
    if (previousWords.length > 6) previousWords.shift();
  }
  const phrase = facialLine.slice(0, faceEnd).replace(/^[:\-–—\s]+/, '').replace(/\s+/g, ' ').trim();
  return {emotions: SCENE_EMOTIONS.filter(entry => [...entry.terms].some(term => positiveTerms.has(term))), title: phrase ? `ROSTO ${phrase}` : 'Rosto não identificado'};
}

function sceneBlocks(text) {
  const blocks = [];
  const context = [];
  let pendingContext = [];
  let pendingStart;
  let current;
  let arc;
  for (const match of text.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
    if (!match[0].length) continue;
    const line = match[1].replace(/^\uFEFF/, '');
    const heading = parseArcHeading(line);
    if (heading) {
      if (current) current.end = match.index;
      current = null;
      arc = heading;
      continue;
    }
    if (FACE_HEADING.test(line)) {
      if (blocks.length === MAX_SCENES) throw new Error('O roteiro ultrapassa o limite de 1000 cenas. Divida o documento e tente novamente.');
      if (current) current.end = match.index;
      current = {expression: line.trim(), lines: [line.trim()], context: pendingContext.join('\n').trim(), start: blocks.length ? pendingStart ?? match.index : 0, expressionStart: match.index + /ROSTO\b/iu.exec(match[1]).index, end: text.length, arc};
      blocks.push(current);
      pendingContext = [];
      pendingStart = undefined;
    } else if (current) current.lines.push(line.trimEnd());
    else if (!blocks.length) context.push(line.trimEnd());
    else {
      if (!pendingContext.length) pendingStart = match.index;
      pendingContext.push(line.trimEnd());
    }
  }
  if (!blocks.length) return text.trim() ? [{expression: '', text: text.trim(), context: '', start: 0, end: text.length}] : [];
  const introduction = context.join('\n').trim();
  return blocks.map((block, index) => ({
    expression: block.expression,
    text: block.lines.join('\n').trim(),
    context: index === 0 ? introduction : block.context,
    start: block.start,
    expressionStart: block.expressionStart,
    end: block.end,
    arc: block.arc,
  }));
}

function documentArcSections(sections, textLength) {
  if (!Array.isArray(sections) || sections.length > 10000) throw new TypeError('Informe as seções de arco do roteiro.');
  const normalized = sections.map(section => {
    if (!section || !Number.isSafeInteger(section.start) || !Number.isSafeInteger(section.end) || section.start < 0 || section.end < section.start || section.end > textLength || typeof section.arc !== 'string' || !/^\d{1,6}$/.test(section.arc)) {
      throw new TypeError('Uma seção de arco contém uma posição ou identificação inválida.');
    }
    const arc = parseArcHeading(`ARCO ${section.arc}`);
    if (!arc) throw new TypeError('Uma seção de arco contém uma identificação inválida.');
    return {start: section.start, end: section.end, arc};
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < normalized.length; index++) {
    if (normalized[index].start < normalized[index - 1].end) throw new TypeError('As seções de arco não podem se sobrepor.');
  }
  return normalized;
}

function arcForScene(sections, block) {
  // The first scene includes introductory context at offset zero; ownership follows its actual ROSTO line.
  const offset = block.expressionStart ?? block.start;
  const section = sections.find(section => section.start <= offset && offset < section.end);
  // An undivided fallback without ROSTO may contain several arcs; do not label all of that text as one arc.
  if (!block.expression && section && (section.start > block.start || section.end < block.end)) return undefined;
  return section?.arc;
}

function scopedSceneBlocks(text, sections) {
  const blocks = sceneBlocks(text);
  if (!sections.length || !blocks.some(block => block.expression)) return blocks;
  return blocks.map(block => {
    const offset = block.expressionStart;
    const section = sections.find(section => section.start <= offset && offset < section.end);
    const previous = section ? null : sections.filter(section => section.end <= offset).at(-1);
    const next = section ? null : sections.find(section => section.start > offset);
    const start = Math.max(block.start, section?.start ?? previous?.end ?? 0);
    const end = Math.min(block.end, section?.end ?? next?.start ?? text.length);
    if (start === block.start && end === block.end) return block;
    // Reuse the existing line normalization on the clipped range, preserving every original ROSTO scene.
    const scoped = sceneBlocks(text.slice(start, end)).find(candidate => candidate.expression);
    if (!scoped || scoped.expressionStart + start !== offset) throw new TypeError('Uma seção de arco divide uma linha ROSTO. Exporte a planilha com os limites dos arcos preservados.');
    return {...scoped, start: scoped.start + start, expressionStart: scoped.expressionStart + start, end: scoped.end + start};
  });
}

function catalogEntries(catalog) {
  const seen = new Set();
  return catalog.filter(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    if (typeof item.id !== 'string' && !(typeof item.id === 'number' && Number.isSafeInteger(item.id))) return false;
    const id = String(item.id);
    if (!CATALOG_ID.test(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function displayContexts(rows, textLength) {
  if (!Array.isArray(rows) || rows.length > 10000) throw new TypeError('Informe as linhas de contexto da coluna C.');
  let characters = 0;
  const contexts = rows.map(row => {
    if (!row || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.start < 0 || row.end < row.start || row.end > textLength || typeof row.text !== 'string') {
      throw new TypeError('O contexto da coluna C contém uma posição inválida.');
    }
    characters += row.text.length;
    if (characters > MAX_SCENE_TEXT_CHARACTERS) throw new Error('O texto da coluna C ultrapassa o limite de 200 mil caracteres.');
    return {start: row.start, end: row.end, text: row.text.replace(/\r\n?/g, '\n').trim()};
  });
  return contexts.sort((a, b) => a.start - b.start || a.end - b.end);
}

function contextForScene(rows, block, documentLength) {
  const seen = new Set();
  return rows.filter(row => row.start === row.end
    ? row.start >= block.start && (row.start < block.end || row.start === documentLength && block.end === documentLength)
    : row.start < block.end && row.end > block.start).filter(row => {
    const key = JSON.stringify([row.start, row.end, row.text]);
    if (!row.text || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(row => row.text).join('\n\n');
}

function facialRecommendations(entries, emotions, limit, searchable) {
  // Mixed-meaning expressions take turns between their categories; the others keep one pool per expression.
  const dedicated = emotion => emotion.lead && entries.some(item => item.category === emotion.lead);
  const pools = emotions.flatMap(emotion => (dedicated(emotion) ? [[emotion.lead]] : emotion.mix ? emotion.categories.map(category => [category]) : [emotion.categories])
    .map(categories => entries.filter(item => categories.includes(item.category ?? item.c)).map((item, index) => {
      const text = searchable.get(item);
      const related = [...emotion.terms].some(term => text.words.has(term));
      const evokes = !dedicated(emotion) && emotion.hints?.some(hint => text.nameWords.has(hint));
      const facial = /\b(?:rosto|facial|face|expression)\b/.test(text.value);
      return {item, index, score: (evokes ? 20 : 0) + (related ? 10 : 0) + (facial ? 4 : 0)};
    }).sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.item)));
  const selected = new Map();
  const longest = Math.max(0, ...pools.map(pool => pool.length));
  // Interleave explicit facial emotions so one category cannot consume a mixed expression's five slots.
  for (let index = 0; index < longest && selected.size < limit; index++) {
    for (const pool of pools) {
      const item = pool[index];
      if (!item) continue;
      const id = String(item.id);
      if (!selected.has(id)) selected.set(id, {...item, id, robloxUrl: `https://www.roblox.com/catalog/${id}`});
      if (selected.size === limit) break;
    }
  }
  return [...selected.values()];
}

function sourceOrigins(rows, textLength) {
  if (!Array.isArray(rows) || rows.length > 20000) throw new TypeError('Informe as linhas de origem do roteiro.');
  return rows.map(row => {
    if (!row || !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.start < 0 || row.end < row.start || row.end > textLength ||
        !Number.isSafeInteger(row.row) || row.row < 1 || (row.sheet !== undefined && typeof row.sheet !== 'string')) {
      throw new TypeError('A linha de origem contém uma posição inválida.');
    }
    return {start: row.start, end: row.end, row: row.row, ...(row.sheet ? {sheet: row.sheet.slice(0, 80)} : {})};
  }).sort((a, b) => a.start - b.start);
}

function originForScene(origins, block) {
  const origin = origins.find(row => row.start < block.end && row.end > block.start);
  return origin ? {row: origin.row, ...(origin.sheet ? {sheet: origin.sheet} : {})} : {};
}

/** Keep only scenes from a spreadsheet row range, or from a scene-number range when the file has no rows. */
export function filterScenesByRange(results, range) {
  if (!Array.isArray(results)) throw new TypeError('Informe as cenas analisadas.');
  if (!range || range.from == null && range.to == null) return results;
  const {from = 1, to = Infinity} = range;
  if (!Number.isSafeInteger(from) || from < 1 || !(to === Infinity || Number.isSafeInteger(to) && to >= from)) throw new RangeError('Informe um intervalo válido, como 20 a 175.');
  const byRow = results.some(scene => scene.row !== undefined);
  return results.filter(scene => {
    const position = byRow ? scene.row : scene.scene;
    return position !== undefined && position >= from && position <= to;
  });
}

/** Pick individual lines such as "12, 15, 20-30"; numbers without a scene are reported instead of ignored. */
export function selectScenesByLines(results, text) {
  if (!Array.isArray(results)) throw new TypeError('Informe as cenas analisadas.');
  const parts = String(text ?? '').replace(/(\d)\s*(?:[-–—]|\ba\b)\s*(?=\d)/gi, '$1-').split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) throw new RangeError('Digite os números das linhas, como 12, 15, 20-30.');
  const selected = new Set();
  const missing = [];
  for (const part of parts) {
    const match = /^(\d{1,7})(?:-(\d{1,7}))?$/.exec(part);
    const from = Number(match?.[1]), to = Number(match?.[2] ?? match?.[1]);
    if (!match || from < 1 || to < from) throw new RangeError(`Não entendi “${part.slice(0, 30)}”. Use números e intervalos, como 12, 15, 20-30.`);
    const found = filterScenesByRange(results, {from, to});
    if (!found.length) missing.push(part);
    for (const scene of found) selected.add(scene);
  }
  return {scenes: results.filter(scene => selected.has(scene)), missing};
}

/** Match scene instructions against the loaded catalog; this is rule-based curation. */
export function recommendEmotesForDocument(documentText, catalog, limit = 5, contextRows = [], arcSections = [], sourceRows = []) {
  if (typeof documentText !== 'string' || !Array.isArray(catalog)) {
    throw new TypeError('Informe o texto do documento e a lista de emotes do catálogo.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) throw new RangeError('Escolha entre 1 e 5 recomendações por cena.');
  if (documentText.length > MAX_SCENE_TEXT_CHARACTERS) throw new Error('O roteiro ultrapassa o limite de 200 mil caracteres. Divida o documento e tente novamente.');
  const entries = catalogEntries(catalog);
  const contexts = displayContexts(contextRows, documentText.length);
  const origins = sourceOrigins(sourceRows, documentText.length);
  const sections = documentArcSections(arcSections, documentText.length);
  const searchable = new Map(entries.map(item => {
    const value = sceneNormalize([item.originalName ?? item.name ?? item.n, item.description ?? item.d, ...(Array.isArray(item.tags ?? item.t) ? item.tags ?? item.t : [])].filter(value => typeof value === 'string').join(' '));
    const nameWords = new Set(sceneNormalize(item.originalName ?? item.name ?? item.n).replace(/['’]/g, '').match(/[a-z]+/g) || []);
    return [item, {value, nameWords, words: new Set(value.match(/[a-z]+/g) || [])}];
  }));
  return scopedSceneBlocks(documentText, sections).map((block, index) => {
    const arc = sections.length ? arcForScene(sections, block) : block.arc;
    const facial = block.expression ? facialExpressions(block.expression) : {emotions: [], title: 'Rosto não identificado'};
    const emotions = facial.emotions;
    const recommendations = facialRecommendations(entries, emotions, limit, searchable);
    const notes = [];
    if (!emotions.length) notes.push('Não identifiquei uma expressão facial clara. Inclua uma linha começando com “ROSTO ...”; as ações não determinam a expressão.');
    if (emotions.length > 1) notes.push('Mais de uma expressão facial foi indicada. Confira a intenção da cena ao escolher entre as sugestões.');
    if (block.context) notes.push('O texto antes da linha ROSTO foi mantido como contexto da cena.');
    if (emotions.length && recommendations.length < limit) notes.push(recommendations.length ? `Encontrei apenas ${recommendations.length} ${recommendations.length === 1 ? 'emote compatível' : 'emotes compatíveis'} no catálogo carregado.` : 'Não encontrei emotes dessa emoção no catálogo carregado.');
    const title = facial.title;
    return {
      scene: index + 1,
      title: title.length > 160 ? title.slice(0, 159) + '…' : title,
      description: block.context ? block.context + '\n\n' + block.text : block.text,
      face: emotions.length === 1 ? {emoji: emotions[0].emoji, label: emotions[0].label}
        : {emoji: '🎭', label: emotions.length ? emotions.map(emotion => emotion.label).join(' + ') : 'expressão não identificada'},
      recommendations,
      note: notes.join(' '),
      ...(contexts.length ? {columnC: contextForScene(contexts, block, documentText.length)} : {}),
      ...originForScene(origins, block),
      ...(arc ? {arc: {...arc}} : {}),
    };
  });
}
