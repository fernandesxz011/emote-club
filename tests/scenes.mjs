import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendEmotesForDocument} from '../library.js';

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
  assert.throws(() => recommendEmotesForDocument('ROSTO FELIZ\n'.repeat(501), catalog), /500 cenas/);
  assert.equal(recommendEmotesForDocument('ROSTO FELIZ\n'.repeat(500), catalog).length, 500);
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

test('real facial vocabulary recognizes crying, laughing and doubt without inventing love or neutral categories', () => {
  const scenes = recommendEmotesForDocument('ROSTO DE CHORO\nROSTO FELIZ RINDO\nROSTO DE DÚVIDA\nROSTO APAIXONADO DE JOELHOS\nROSTO PADRÃO', catalog);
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
