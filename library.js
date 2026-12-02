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

/** Preserve catalog order and ignore saved IDs absent from the catalog. */
export function listSavedItems(items, saved) {
  return items.filter(item => saved.has(item.id));
}

const MAX_SCENE_TEXT_CHARACTERS = 200000;
const MAX_SCENES = 500;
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
  {adjectives: ['bravo', 'furioso', 'irritado', 'malvado', 'nervoso', 'raivoso', 'enraivecido'], words: ['raiva', 'irritacao'], categories: ['Raiva'], emoji: '😠', label: 'bravo / furioso'},
  {adjectives: ['serio', 'determinado', 'focado'], words: [], categories: ['Confiança'], emoji: '😐', label: 'sério / determinado'},
  {adjectives: ['confiante', 'orgulhoso'], words: ['confianca'], categories: ['Confiança'], emoji: '😎', label: 'confiante'},
  {adjectives: ['tenso', 'ansioso', 'preocupado'], words: [], categories: ['Medo'], emoji: '😬', label: 'tenso'},
  {adjectives: ['machucado'], words: ['dor', 'dores', 'sofrimento'], categories: ['Triste', 'Muito triste'], emoji: '😣', label: 'com dor'},
  {adjectives: ['triste', 'decepcionado', 'choroso', 'desanimado'], words: ['chorando', 'choro', 'tristeza'], categories: ['Triste', 'Muito triste'], emoji: '😢', label: 'triste'},
  {adjectives: ['assustado', 'apavorado'], words: ['medo'], categories: ['Medo'], emoji: '😨', label: 'com medo'},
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
    if (!SCENE_TERMS.has(word) && !FACE_LINKS.has(word)) break;
    if (SCENE_TERMS.has(word)) {
      faceEnd = match.index + match[0].length;
      if (!NEGATED_EXPRESSION.test(previousWords.join(' '))) positiveTerms.add(word);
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
  let current;
  for (const match of text.matchAll(/([^\r\n]*)(?:\r\n|\r|\n|$)/g)) {
    if (!match[0].length) continue;
    const line = match[1].replace(/^\uFEFF/, '');
    if (FACE_HEADING.test(line)) {
      if (blocks.length === MAX_SCENES) throw new Error('O roteiro ultrapassa o limite de 500 cenas. Divida o documento e tente novamente.');
      if (current) current.end = match.index;
      current = {expression: line.trim(), lines: [line.trim()], start: blocks.length ? match.index : 0, end: text.length};
      blocks.push(current);
    } else if (current) current.lines.push(line.trimEnd());
    else context.push(line.trimEnd());
  }
  if (!blocks.length) return text.trim() ? [{expression: '', text: text.trim(), context: '', start: 0, end: text.length}] : [];
  const introduction = context.join('\n').trim();
  return blocks.map((block, index) => ({
    expression: block.expression,
    text: block.lines.join('\n').trim(),
    context: index === 0 ? introduction : '',
    start: block.start,
    end: block.end,
  }));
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
  const pools = emotions.map(emotion => entries.filter(item => emotion.categories.includes(item.category ?? item.c)).map((item, index) => {
    const text = searchable.get(item);
    const related = [...emotion.terms].some(term => text.words.has(term));
    const facial = /\b(?:rosto|facial|face|expression)\b/.test(text.value);
    return {item, index, score: (related ? 10 : 0) + (facial ? 4 : 0)};
  }).sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.item));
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

/** Match scene instructions against the loaded catalog; this is rule-based curation. */
export function recommendEmotesForDocument(documentText, catalog, limit = 5, contextRows = []) {
  if (typeof documentText !== 'string' || !Array.isArray(catalog)) {
    throw new TypeError('Informe o texto do documento e a lista de emotes do catálogo.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) throw new RangeError('Escolha entre 1 e 5 recomendações por cena.');
  if (documentText.length > MAX_SCENE_TEXT_CHARACTERS) throw new Error('O roteiro ultrapassa o limite de 200 mil caracteres. Divida o documento e tente novamente.');
  const entries = catalogEntries(catalog);
  const contexts = displayContexts(contextRows, documentText.length);
  const searchable = new Map(entries.map(item => {
    const value = sceneNormalize([item.name ?? item.n, item.description ?? item.d, ...(Array.isArray(item.tags ?? item.t) ? item.tags ?? item.t : [])].filter(value => typeof value === 'string').join(' '));
    return [item, {value, words: new Set(value.match(/[a-z]+/g) || [])}];
  }));
  return sceneBlocks(documentText).map((block, index) => {
    const facial = block.expression ? facialExpressions(block.expression) : {emotions: [], title: 'Rosto não identificado'};
    const emotions = facial.emotions;
    const recommendations = facialRecommendations(entries, emotions, limit, searchable);
    const notes = [];
    if (!emotions.length) notes.push('Não identifiquei uma expressão facial clara. Inclua uma linha começando com “ROSTO ...”; as ações não determinam a expressão.');
    if (emotions.length > 1) notes.push('Mais de uma expressão facial foi indicada. Confira a intenção da cena ao escolher entre as sugestões.');
    if (block.context) notes.push('O texto antes da primeira linha ROSTO foi mantido como contexto da primeira cena.');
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
    };
  });
}
