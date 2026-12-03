import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendEmotesForDocument} from '../library.js';
import {parseArcHeading} from '../script-arcs.js';

const happy = Array.from({length: 7}, (_, index) => ({
  id: String(111111 + index), name: 'Happy ' + index, category: index % 2 ? 'Muito feliz' : 'Feliz',
  description: 'Uma comemoração.', tags: ['alegria'],
}));
const angry = {id: '222222', name: 'Angry', category: 'Raiva', tags: ['raiva']};
const surprised = {id: '333333', name: 'Surprised', category: 'Surpresa', tags: ['surpresa']};
const sad = {id: '444444', name: 'Sad', category: 'Triste', tags: ['tristeza']};
const confident = {id: '555555', name: 'Café Pose', category: 'Confiança', tags: ['pose']};
const scared = {id: '666666', name: 'Scared', category: 'Medo', tags: ['medo']};
const catalog = [...happy, angry, surprised, sad, confident, scared];

test('each ROSTO line starts a scene without requiring blank paragraphs', () => {
  const text = 'ROSTO ANIMADO\nSUBINDO NA MOTO\nROSTO BRAVO\nDERRUBANDO O CARRO';
  const scenes = recommendEmotesForDocument(text, catalog);
  assert.equal(scenes.length, 2);
  assert.equal(scenes[0].title, 'ROSTO ANIMADO');
  assert.equal(scenes[0].face.emoji, '😄');
  assert.match(scenes[0].description, /SUBINDO NA MOTO/);
  assert.doesNotMatch(scenes[0].description, /CARRO/);
  assert.equal(scenes[1].face.emoji, '😠');
  assert.deepEqual(scenes[1].recommendations.map(item => item.id), ['222222']);
});

test('introductory text stays context and does not become an extra scene or override it', () => {
  const scenes = recommendEmotesForDocument('Roteiro de uma festa feliz\nEMOTE: Happy 0\n\n  ROSTO: BRAVA\n\nAndando pelo corredor', catalog);
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].scene, 1);
  assert.equal(scenes[0].face.emoji, '😠');
  assert.deepEqual(scenes[0].recommendations.map(item => item.id), ['222222']);
  assert.match(scenes[0].description, /^Roteiro de uma festa/);
  assert.match(scenes[0].note, /contexto/);
});

test('actions cannot override the facial line and matching uses whole words', () => {
  const scenes = recommendEmotesForDocument('ROSTO BRAVO\nDançando feliz na festa\nROSTO NO CORREDOR\nUma reação alegre.', catalog);
  assert.equal(scenes[0].face.emoji, '😠');
  assert.deepEqual(scenes[0].recommendations.map(item => item.id), ['222222']);
  assert.equal(scenes[1].face.label, 'expressão não identificada');
  assert.deepEqual(scenes[1].recommendations, []);
  assert.match(scenes[1].note, /Não identifiquei/);
});

test('documents without ROSTO keep their text with an honest fallback', () => {
  const scenes = recommendEmotesForDocument('Andando feliz pelo corredor\n\nEMOTE: Scared', catalog);
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].face.label, 'expressão não identificada');
  assert.deepEqual(scenes[0].recommendations, []);
  assert.match(scenes[0].note, /ações não determinam/);
  assert.deepEqual(recommendEmotesForDocument(' \r\n\t ', catalog), []);
});

test('accented, feminine and plural facial terms match without substrings', () => {
  const scenes = recommendEmotesForDocument('rosto sérias\nAguardando\nROSTO FELIZES\nRindo\nROSTO ASSUSTADAS\nCorrendo\nROSTO DESCONFIANTES', catalog);
  assert.equal(scenes[0].face.emoji, '😐');
  assert.deepEqual(scenes[0].recommendations.map(item => item.id), ['555555']);
  assert.equal(scenes[1].face.emoji, '😄');
  assert.equal(scenes[2].face.emoji, '😨');
  assert.deepEqual(scenes[3].recommendations, []);
});

test('explicit negations are not interpreted as the negated emotion', () => {
  const scenes = recommendEmotesForDocument('ROSTO NÃO FELIZ\nROSTO NÃO ESTÁ MUITO FELIZ, MAS SURPRESO\nROSTO SEM DOR E TRISTE\nROSTO NEM FELIZ NEM BRAVO', catalog);
  assert.deepEqual(scenes[0].recommendations, []);
  assert.deepEqual(scenes[1].recommendations.map(item => item.id), ['333333']);
  assert.equal(scenes[1].face.emoji, '😲');
  assert.equal(scenes[2].face.emoji, '😢');
  assert.deepEqual(scenes[3].recommendations, []);
});

test('mixed expressions are identified openly rather than silently choosing the first one', () => {
  const [scene] = recommendEmotesForDocument('ROSTO BRAVO E SURPRESO\nAguarda uma resposta.', catalog);
  assert.equal(scene.face.emoji, '🎭');
  assert.match(scene.face.label, /bravo/);
  assert.match(scene.face.label, /surpreso/);
  assert.match(scene.note, /Mais de uma expressão/);
  assert.deepEqual(new Set(scene.recommendations.map(item => item.id)), new Set(['222222', '333333']));
});

test('explicit IDs and emote names cannot override the facial emotion', () => {
  const [scene] = recommendEmotesForDocument('ROSTO FELIZ\nEMOTE: Café Pose\nID: 222222\nEMOTE: cafe pose\nID: 111111\nID: 222222', catalog);
  assert.deepEqual(scene.recommendations.map(item => item.id), happy.slice(0, 5).map(item => item.id));
  assert.equal(scene.recommendations.length, 5);
});

test('partial names and IDs inside longer words or numbers cannot select a different catalog item', () => {
  const [scene] = recommendEmotesForDocument('Sem rosto definido\nEMOTE: Happy\nCódigo: x222222x, 12222222, usuario_222222\nID real: 333333', catalog);
  assert.deepEqual(scene.recommendations, []);
});

test('category recommendations preserve catalog order and respect an explicit smaller limit', () => {
  const [defaultScene] = recommendEmotesForDocument('ROSTO FELIZ', catalog);
  const [shortScene] = recommendEmotesForDocument('ROSTO FELIZ', catalog, 2);
  assert.deepEqual(defaultScene.recommendations.map(item => item.id), happy.slice(0, 5).map(item => item.id));
  assert.deepEqual(shortScene.recommendations.map(item => item.id), happy.slice(0, 2).map(item => item.id));
});

test('links are canonical Roblox URLs and malformed catalog IDs never become recommendations', () => {
  const items = [
    {...happy[0], source: 'javascript:alert(1)', robloxUrl: 'https://evil.example'},
    {...happy[1], id: '12345'},
    {...happy[1], id: '12345678901234567'},
    {...happy[1], id: '11111" onclick="alert(1)'},
    {...happy[0], name: 'Duplicate ID'},
    null,
  ];
  const [scene] = recommendEmotesForDocument('ROSTO FELIZ', items);
  assert.equal(scene.recommendations.length, 1);
  assert.equal(scene.recommendations[0].robloxUrl, 'https://www.roblox.com/catalog/111111');
  assert.equal(scene.recommendations[0].name, 'Happy 0');
});

test('analysis leaves catalog and existing item objects unchanged', () => {
  const before = JSON.stringify(catalog);
  const scenes = recommendEmotesForDocument('ROSTO FELIZ', catalog);
  assert.equal(JSON.stringify(catalog), before);
  assert.notEqual(scenes[0].recommendations[0], catalog[0]);
  assert.deepEqual(recommendEmotesForDocument('ROSTO FELIZ', []), [{scene: 1, title: 'ROSTO FELIZ', description: 'ROSTO FELIZ', face: {emoji: '😄', label: 'feliz / animado'}, recommendations: [], note: 'Não encontrei emotes dessa emoção no catálogo carregado.'}]);
});

test('invalid inputs, recommendation limits and oversized scripts fail clearly', () => {
  assert.throws(() => recommendEmotesForDocument(null, catalog), TypeError);
  assert.throws(() => recommendEmotesForDocument('ROSTO FELIZ', null), TypeError);
  for (const limit of [0, -1, 1.5, 6, Infinity, NaN, '5']) assert.throws(() => recommendEmotesForDocument('', catalog, limit), /1 e 5/);
  assert.throws(() => recommendEmotesForDocument('a'.repeat(200001), catalog), /200 mil caracteres/);
  assert.throws(() => recommendEmotesForDocument('ROSTO FELIZ\n'.repeat(1001), catalog), /1000 cenas/);
  assert.equal(recommendEmotesForDocument('ROSTO FELIZ\n'.repeat(1000), catalog).length, 1000);
});

test('a long facial line remains bounded and keeps its original classification', () => {
  const [scene] = recommendEmotesForDocument('ROSTO FELIZ' + ' feliz'.repeat(20000), catalog);
  assert.equal(scene.face.emoji, '😄');
  assert.equal(scene.recommendations.length, 5);
  assert.equal(scene.title.length, 160);
  assert.ok(scene.description.length > 120000);
});

test('inline take actions and objects are excluded from the facial phrase and its recommendations', () => {
  const take = 'ROSTO ANIMADO SUBINDO NA MOTO E INDO EMBORA COM MEDO\nEMOTE: Angry\nID: 666666';
  const [scene] = recommendEmotesForDocument(take, catalog);
  assert.equal(scene.title, 'ROSTO ANIMADO');
  assert.equal(scene.face.emoji, '😄');
  assert.equal(scene.recommendations.length, 5);
  assert.ok(scene.recommendations.every(item => ['Feliz', 'Muito feliz'].includes(item.category)));
  assert.match(scene.description, /SUBINDO NA MOTO/);
  assert.doesNotMatch(scene.note, /Mais de uma expressão/);
  const [angryScene] = recommendEmotesForDocument('ROSTO BRAVO, pilotando uma moto feliz com medo', catalog);
  assert.equal(angryScene.title, 'ROSTO BRAVO');
  assert.deepEqual(angryScene.recommendations.map(item => item.id), ['222222']);
  assert.match(angryScene.note, /apenas 1 emote compatível/);
});

test('real facial vocabulary recognizes crying, laughing and doubt without inventing neutral categories', () => {
  const scenes = recommendEmotesForDocument('ROSTO DE CHORO\nROSTO FELIZ RINDO\nROSTO DE DÚVIDA\nROSTO INDESCRITÍVEL DE JOELHOS\nROSTO PADRÃO', catalog);
  assert.equal(scenes[0].face.label, 'triste');
  assert.equal(scenes[1].title, 'ROSTO FELIZ RINDO');
  assert.equal(scenes[1].face.emoji, '😄');
  assert.equal(scenes[2].face.label, 'em dúvida');
  assert.deepEqual(scenes[3].recommendations, []);
  assert.deepEqual(scenes[4].recommendations, []);
  assert.match(scenes[3].note, /Não identifiquei/);
});

test('five mixed-face suggestions cover the declared emotions without repeating catalog items', () => {
  const pool = [
    ...Array.from({length: 5}, (_, index) => ({id: String(700000 + index), name: 'Angry ' + index, category: 'Raiva'})),
    ...Array.from({length: 5}, (_, index) => ({id: String(800000 + index), name: 'Surprised ' + index, category: 'Surpresa'})),
  ];
  const [scene] = recommendEmotesForDocument('ROSTO BRAVO E SURPRESO olhando um personagem triste', pool);
  assert.equal(scene.title, 'ROSTO BRAVO E SURPRESO');
  assert.equal(scene.recommendations.length, 5);
  assert.deepEqual(new Set(scene.recommendations.map(item => item.category)), new Set(['Raiva', 'Surpresa']));
  assert.equal(new Set(scene.recommendations.map(item => item.id)).size, 5);
});

test('column C is attached to its scene for display and cannot influence emotion or explicit selections', () => {
  const d = 'ROSTO FELIZ SUBINDO NA MOTO\nEMOTE: Angry\nROSTO TRISTE\nUma pausa.';
  const second = d.indexOf('ROSTO TRISTE');
  const rows = [
    {start: 0, end: second, text: 'ROSTO BRAVO\nEMOTE: Angry\nID: 222222'},
    {start: second, end: d.length, text: '<img src=x> RO ST O COM MEDO'},
  ];
  const snapshot = JSON.stringify(rows);
  const scenes = recommendEmotesForDocument(d, catalog, 5, rows);
  assert.equal(scenes[0].columnC, rows[0].text);
  assert.equal(scenes[1].columnC, rows[1].text);
  assert.equal(scenes[0].face.emoji, '😄');
  assert.equal(scenes[0].recommendations.length, 5);
  assert.ok(scenes[0].recommendations.every(item => ['Feliz', 'Muito feliz'].includes(item.category)));
  assert.deepEqual(scenes[1].recommendations.map(item => item.id), ['444444']);
  assert.equal(JSON.stringify(rows), snapshot);
  assert.doesNotMatch(scenes[0].description, /ROSTO BRAVO/);
});

test('one physical row can provide the same column-C context to multiple ROSTO scenes in its D cell', () => {
  const d = 'ROSTO FELIZ\nSorri.\nROSTO BRAVO\nReage.';
  const [first, second] = recommendEmotesForDocument(d, catalog, 5, [{start: 0, end: d.length, text: 'Uma fala compartilhada pela célula.'}]);
  assert.equal(first.columnC, second.columnC);
  assert.equal(first.face.emoji, '😄');
  assert.equal(second.face.emoji, '😠');
});

test('context positions preserve CRLF offsets and empty D-cell ranges attach only to the active scene', () => {
  const d = 'ROSTO FELIZ\r\nAção.\r\nROSTO BRAVO';
  const boundary = d.indexOf('ROSTO BRAVO');
  const rows = [
    {start: 0, end: boundary, text: 'Fala 1'},
    {start: 0, end: boundary, text: 'Fala 1'},
    {start: 13, end: 13, text: 'Continuação 1'},
    {start: boundary, end: d.length, text: 'Fala 2'},
    {start: d.length, end: d.length, text: 'Continuação 2'},
  ];
  const scenes = recommendEmotesForDocument(d, catalog, 5, rows);
  assert.equal(scenes[0].columnC, 'Fala 1\n\nContinuação 1');
  assert.equal(scenes[1].columnC, 'Fala 2\n\nContinuação 2');
});

test('invalid or excessive column-C context fails clearly instead of entering the facial classifier', () => {
  const d = 'ROSTO FELIZ';
  for (const rows of [null, {}, [{start: -1, end: 1, text: 'x'}], [{start: 0, end: 999, text: 'x'}], [{start: 3, end: 2, text: 'x'}], [{start: 0, end: 1, text: null}]]) {
    assert.throws(() => recommendEmotesForDocument(d, catalog, 5, rows), /coluna C/);
  }
  assert.throws(() => recommendEmotesForDocument(d, catalog, 5, [{start: 0, end: d.length, text: 'a'.repeat(200001)}]), /200 mil/);
});

test('facial metadata and the specified emotion rank compatible emotes without allowing unrelated categories', () => {
  const pool = [
    {id: '900001', name: 'General surprise', category: 'Surpresa'},
    {id: '900002', name: 'Shocked Face Expression', category: 'Surpresa'},
    {id: '900003', name: 'Confused', category: 'Surpresa', tags: ['dúvida', 'confusão']},
    {id: '900004', name: 'Shrug', category: 'Surpresa', tags: ['dúvida', 'incerteza']},
    {id: '900005', name: 'Another surprise', category: 'Surpresa'},
    {...angry, tags: ['dúvida', 'rosto']},
  ];
  const [scene] = recommendEmotesForDocument('ROSTO DE DÚVIDA', pool);
  assert.equal(scene.recommendations.length, 5);
  assert.deepEqual(scene.recommendations.slice(0, 2).map(item => item.id), ['900003', '900004']);
  assert.ok(scene.recommendations.every(item => item.category === 'Surpresa'));
});

test('arc headings have canonical identities and reject incidental mentions or invalid numbers', () => {
  for (const heading of ['ARCO 3', 'arco3', 'ARCO: 03', 'ARCO 003 - Um novo começo', 'ARCO III', 'ARCO iii: Um novo começo']) {
    assert.deepEqual(parseArcHeading(heading), {id: '3', label: 'Arco 3'}, heading);
  }
  assert.deepEqual(parseArcHeading('ARCO XXX'), {id: '30', label: 'Arco 30'});
  for (const value of ['CONTAGEM ARCO', 'ARCO E FLECHA', 'MESMO TAKE DO ARCO 9', 'No arco 3', 'ARCO 3 tem 60 takes', 'ROSTO FELIZ no ARCO 3', 'ARCO 0', 'ARCO 1000000', 'ARCO IIV', 'ARCO IIII', 'ARCO 3\nROSTO FELIZ', null, {}]) {
    assert.equal(parseArcHeading(value), null, String(value));
  }
});

test('standalone arc headings group their following scenes without becoming take text or changing emotions', () => {
  const d = 'ROSTO TRISTE\nUma pausa.\nARCO 003 - A chegada\nROSTO FELIZ\nPega um arco e flecha.\nARCO 30\nROSTO BRAVO';
  const scenes = recommendEmotesForDocument(d, catalog);
  assert.equal(scenes.length, 3);
  assert.equal(scenes[0].arc, undefined);
  assert.deepEqual(scenes[1].arc, {id: '3', label: 'Arco 3'});
  assert.deepEqual(scenes[2].arc, {id: '30', label: 'Arco 30'});
  assert.equal(scenes[1].scene, 2);
  assert.ok(scenes[1].recommendations.every(item => ['Feliz', 'Muito feliz'].includes(item.category)));
  assert.doesNotMatch(scenes[0].description, /ARCO|chegada/);
  assert.doesNotMatch(scenes[1].description, /ARCO 30/);
  assert.match(scenes[1].description, /arco e flecha/);
});

test('a 60-take arc is distinct from arc 30 and repeated headings do not create extra scenes', () => {
  const d = 'ARCO 2\nROSTO BRAVO\nARCO 3\n' + 'ROSTO FELIZ\n'.repeat(30) + 'ARCO 03\n' + 'ROSTO FELIZ\n'.repeat(30) + 'ARCO 30\nROSTO TRISTE';
  const scenes = recommendEmotesForDocument(d, catalog);
  const selected = scenes.filter(scene => scene.arc?.id === '3');
  assert.equal(scenes.length, 62);
  assert.equal(selected.length, 60);
  assert.deepEqual([selected[0].scene, selected.at(-1).scene], [2, 61]);
  assert.ok(selected.every(scene => scene.recommendations.length === 5));
  assert.equal(scenes.at(-1).arc.id, '30');
});

test('arc metadata uses the actual facial heading offset and cannot be derived from column C', () => {
  const d = 'Apresentação antes da primeira cena.\r\n   ROSTO FELIZ\r\nUma pausa.\r\nROSTO BRAVO';
  const first = d.indexOf('ROSTO FELIZ');
  const second = d.indexOf('ROSTO BRAVO');
  const sections = [{start: first, end: second, arc: '003', label: '<img src=x>'}, {start: second, end: d.length, arc: '30'}];
  const context = [{start: 0, end: d.length, text: 'ARCO 99\nROSTO TRISTE'}];
  const before = JSON.stringify(sections);
  const scenes = recommendEmotesForDocument(d, catalog, 5, context, sections);
  assert.deepEqual(scenes.map(scene => scene.arc), [{id: '3', label: 'Arco 3'}, {id: '30', label: 'Arco 30'}]);
  assert.equal(scenes[0].face.emoji, '😄');
  assert.equal(scenes[1].face.emoji, '😠');
  assert.equal(scenes[0].columnC, context[0].text);
  assert.equal(JSON.stringify(sections), before);
  assert.equal(recommendEmotesForDocument(d, catalog, 5, context)[0].arc, undefined);
});

test('metadata arcs preserve unassigned scenes and gaps instead of guessing from other scene text', () => {
  const d = 'ROSTO FELIZ\nMESMO TAKE DO ARCO 9\nROSTO BRAVO\nROSTO TRISTE';
  const second = d.indexOf('ROSTO BRAVO');
  const third = d.indexOf('ROSTO TRISTE');
  const sections = [{start: second, end: third, arc: '3'}];
  const scenes = recommendEmotesForDocument(d, catalog, 5, [], sections);
  assert.equal(scenes[0].arc, undefined);
  assert.equal(scenes[1].arc.id, '3');
  assert.equal(scenes[2].arc, undefined);
  assert.deepEqual(recommendEmotesForDocument('ARCO 2\nROSTO FELIZ', catalog, 5, [], [{start: 0, end: 18, arc: '3'}])[0].arc, {id: '3', label: 'Arco 3'});
});

test('invalid or overlapping arc metadata fails clearly before assigning scenes', () => {
  const d = 'ROSTO FELIZ\nROSTO BRAVO';
  for (const sections of [null, {}, [{start: -1, end: 1, arc: '3'}], [{start: 0, end: 999, arc: '3'}], [{start: 3, end: 2, arc: '3'}], [{start: 0, end: d.length, arc: '0'}], [{start: 0, end: d.length, arc: '<img>'}], [{start: 0, end: d.length, arc: 3}], [{start: 0, end: 14, arc: '3'}, {start: 13, end: d.length, arc: '4'}], Array(10001).fill({start: 0, end: 0, arc: '1'})]) {
    assert.throws(() => recommendEmotesForDocument(d, catalog, 5, [], sections), /arco/);
  }
});

test('metadata arc boundaries clip descriptions and column C across arcs without ROSTO', () => {
  const parts = ['ROSTO FELIZ\nAÇÃO_ARCO_1\n', 'AÇÃO_ARCO_2_SEM_ROSTO\n', 'AÇÃO_ARCO_3_SEM_ROSTO\n', 'ROSTO BRAVO\nAÇÃO_ARCO_4'];
  const text = parts.join('');
  let offset = 0;
  const sections = parts.map((part, index) => {const start = offset; offset += part.length; return {start, end: offset, arc: String(index + 1)};});
  const contexts = sections.map((section, index) => ({start: section.start, end: section.end, text: `FALA_ARCO_${index + 1}`}));
  const scenes = recommendEmotesForDocument(text, catalog, 5, contexts, sections);
  assert.equal(scenes.length, 2, 'faceless arcs must not introduce new scenes');
  assert.deepEqual(scenes.map(scene => scene.scene), [1, 2]);
  assert.deepEqual(scenes.map(scene => scene.arc.id), ['1', '4']);
  assert.equal(scenes[0].columnC, 'FALA_ARCO_1');
  assert.equal(scenes[1].columnC, 'FALA_ARCO_4');
  assert.match(scenes[0].description, /AÇÃO_ARCO_1/);
  assert.doesNotMatch(scenes[0].description, /ARCO_[234]/);
  assert.doesNotMatch(scenes[1].description, /ARCO_[123]/);
});

test('arc scopes exclude earlier introductory text and clip unassigned scenes before the next arc', () => {
  const intro = 'INTRODUÇÃO_DE_OUTRO_ARCO\n';
  const first = 'ROSTO FELIZ\nAÇÃO_2\n';
  const d = intro + first + 'ROSTO BRAVO';
  const sections = [{start: 0, end: intro.length, arc: '1'}, {start: intro.length, end: d.length, arc: '2'}];
  const scenes = recommendEmotesForDocument(d, catalog, 5, [{start: 0, end: intro.length, text: 'FALA_ARCO_1'}], sections);
  assert.equal(scenes.length, 2);
  assert.ok(scenes.every(scene => scene.arc.id === '2'));
  assert.doesNotMatch(scenes[0].description, /OUTRO_ARCO/);
  assert.equal(scenes[0].columnC, '');
  const gap = 'ROSTO FELIZ\nPAUSA\n';
  const faceless = 'TEXTO_DE_ARCO_SEM_ROSTO\n';
  const last = 'ROSTO BRAVO';
  const mixed = recommendEmotesForDocument(gap + faceless + last, catalog, 5, [], [
    {start: gap.length, end: gap.length + faceless.length, arc: '2'},
    {start: gap.length + faceless.length, end: gap.length + faceless.length + last.length, arc: '3'},
  ]);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].arc, undefined);
  assert.doesNotMatch(mixed[0].description, /SEM_ROSTO/);
  assert.equal(mixed[1].arc.id, '3');
});

test('a whole document without ROSTO keeps its existing fallback without attributing several arcs to one', () => {
  const d = 'Ação do primeiro arco.\nAção do segundo arco.';
  const boundary = d.indexOf('Ação do segundo');
  const scenes = recommendEmotesForDocument(d, catalog, 5, [], [{start: 0, end: boundary, arc: '1'}, {start: boundary, end: d.length, arc: '2'}]);
  assert.equal(scenes.length, 1);
  assert.equal(scenes[0].description, d);
  assert.equal(scenes[0].arc, undefined);
  assert.deepEqual(scenes[0].recommendations, []);
});

import {filterScenesByRange, selectScenesByLines} from '../library.js';

test('scenes report the spreadsheet row and tab they came from', () => {
  const text = 'ROSTO FELIZ\n\nROSTO BRAVO';
  const rows = [{start: 0, end: 11, row: 20, sheet: 'Arco A'}, {start: 13, end: 24, row: 21, sheet: 'Arco A'}];
  const scenes = recommendEmotesForDocument(text, catalog, 5, [], [], rows);
  assert.deepEqual(scenes.map(scene => [scene.scene, scene.row, scene.sheet]), [[1, 20, 'Arco A'], [2, 21, 'Arco A']]);
  assert.equal('row' in recommendEmotesForDocument(text, catalog)[0], false);
  assert.throws(() => recommendEmotesForDocument(text, catalog, 5, [], [], [{start: 0, end: 99, row: 3}]), /posição inválida/);
  assert.throws(() => recommendEmotesForDocument(text, catalog, 5, [], [], [{start: 0, end: 5, row: 0}]), /posição inválida/);
  assert.throws(() => recommendEmotesForDocument(text, catalog, 5, [], [], 'x'), /linhas de origem/);
});

test('a row range keeps only those scenes and preserves their original numbers', () => {
  const text = Array.from({length: 6}, () => 'ROSTO FELIZ').join('\n\n');
  const rows = Array.from({length: 6}, (_, index) => ({start: index * 13, end: index * 13 + 11, row: 10 + index * 5}));
  const scenes = recommendEmotesForDocument(text, catalog, 5, [], [], rows);
  assert.deepEqual(filterScenesByRange(scenes, {from: 20, to: 30}).map(scene => [scene.scene, scene.row]), [[3, 20], [4, 25], [5, 30]]);
  assert.deepEqual(filterScenesByRange(scenes, {from: 30, to: Infinity}).map(scene => scene.row), [30, 35]);
  assert.deepEqual(filterScenesByRange(scenes, {to: 15}).map(scene => scene.row), [10, 15]);
  assert.equal(filterScenesByRange(scenes, null), scenes);
  assert.deepEqual(filterScenesByRange(scenes, {from: 100, to: 200}), []);
});

test('without source rows the range counts scene numbers, and invalid ranges are rejected', () => {
  const scenes = recommendEmotesForDocument(Array.from({length: 5}, () => 'ROSTO BRAVO').join('\n\n'), catalog);
  assert.deepEqual(filterScenesByRange(scenes, {from: 2, to: 4}).map(scene => scene.scene), [2, 3, 4]);
  for (const range of [{from: 0, to: 3}, {from: 4, to: 2}, {from: 1.5, to: 3}, {from: 1, to: -1}]) assert.throws(() => filterScenesByRange(scenes, range), /intervalo válido/);
  assert.throws(() => filterScenesByRange(null, {from: 1, to: 2}), /cenas analisadas/);
});

test('specific lines can be picked individually or as ranges, in script order and without repeats', () => {
  const scenes = [10, 12, 15, 20, 25, 30].map((row, index) => ({scene: index + 1, row}));
  const rows = text => selectScenesByLines(scenes, text).scenes.map(scene => scene.row);
  assert.deepEqual(rows('25, 10'), [10, 25]);
  assert.deepEqual(rows('12; 15 20-30, 25'), [12, 15, 20, 25, 30]);
  assert.deepEqual(rows('10 a 12, 20 – 25'), [10, 12, 20, 25]);
  assert.deepEqual(selectScenesByLines(scenes, '10, 11, 40-50').missing, ['11', '40-50']);
  assert.deepEqual(selectScenesByLines([{scene: 1}, {scene: 2}, {scene: 3}], '1,3').scenes, [{scene: 1}, {scene: 3}]);
  for (const text of ['', ' , ', 'abc', '0', '5-2', '1-2-3', '-4']) assert.throws(() => selectScenesByLines(scenes, text), RangeError);
});

test('expressions are matched by meaning and mix related emotions', () => {
  const pool = ['Muito feliz', 'Medo', 'Surpresa', 'Confiança', 'Raiva', 'Feliz', 'Triste']
    .flatMap((category, group) => Array.from({length: 5}, (_, index) => ({id: String(900000 + group * 10 + index), name: `${category} ${index + 1}`, originalName: 'Pose ' + index, category})));
  const categories = face => new Set(recommendEmotesForDocument(face, pool)[0].recommendations.map(item => item.category));
  assert.deepEqual(categories('ROSTO IMPRESSIONADA'), new Set(['Muito feliz', 'Medo', 'Surpresa']));
  assert.deepEqual(categories('ROSTO MALICIOSO'), new Set(['Confiança', 'Raiva', 'Feliz']));
  assert.deepEqual(categories('ROSTO SEM GRAÇA'), new Set(['Triste', 'Surpresa', 'Medo']));
  assert.equal(categories('ROSTO NÃO MALICIOSO').size, 0);
  const evil = [...pool, {id: '999999', name: 'Raiva 6', originalName: 'Evil Laugh', category: 'Raiva'}];
  assert.ok(recommendEmotesForDocument('ROSTO MALÉFICO', evil)[0].recommendations.some(item => item.id === '999999'));
});

test('evil faces use the dedicated evil collection when the catalog has it', () => {
  const evil = Array.from({length: 6}, (_, index) => ({id: String(950000 + index), name: 'Evil ' + index, category: 'Malvado'}));
  const pool = [{id: '960000', name: 'Pose', category: 'Raiva'}, ...evil];
  for (const face of ['ROSTO MALICIOSO', 'ROSTO MALVADO', 'ROSTO MALÉFICO']) {
    assert.ok(recommendEmotesForDocument(face, pool)[0].recommendations.every(item => item.category === 'Malvado'), face);
  }
});
