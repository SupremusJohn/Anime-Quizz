import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliser, estBonneReponse } from '../src/matcher.js';

const ok = (texte, reps) => assert.equal(estBonneReponse(texte, reps), true, `« ${texte} » devrait être accepté`);
const ko = (texte, reps) => assert.equal(estBonneReponse(texte, reps), false, `« ${texte} » devrait être refusé`);

test('normalisation : accents, casse, ponctuation', () => {
  assert.equal(normaliser('  Éren   Jäger !! '), 'eren jager');
  assert.equal(normaliser('Kūjō'), 'kujo');
  assert.equal(normaliser("L’échange"), "l'echange");
});

test('réponses exactes, accents et casse ignorés', () => {
  ok('luffy', ['Luffy']);
  ok('LUFFY !!!', ['Luffy']);
  ok('Salamèche', ['Salamèche', 'Charmander']);
  ok('salameche', ['Salamèche']);
  ok('charmander', ['Salamèche', 'Charmander']);
});

test('formules d\'introduction et articles', () => {
  ok("c'est Naruto", ['Naruto']);
  ok('je pense que c\'est Zoro', ['Zoro']);
  ok('Le Kyubi', ['Kyubi']);
  ok('echange equivalent', ["L'échange équivalent"]);
  ok("l'echange equivalent", ['Échange équivalent']);
});

test('fautes de frappe légères tolérées', () => {
  ok('Narutto', ['Naruto']);
  ok('Vegetta', ['Vegeta']);
  ok('Tanjirou', ['Tanjiro']);
  ok('Rooronoa Zoro', ['Roronoa Zoro']);
  ok('volleyball', ['Volley-ball']);
  ok('volley ball', ['Volley-ball']);
});

test('mauvaises réponses refusées', () => {
  ko('Sasuke', ['Naruto']);
  ko('Goku', ['Gohan']);
  ko('Sakura', ['Sasuke']);
  ko('', ['Luffy']);
  ko('????', ['Luffy']);
});

test('réponse contenue dans un message court, pas dans un pavé', () => {
  ok('je crois que c\'est luffy non ?', ['Luffy']);
  ko('franchement luffy est le meilleur perso de tous les temps et je pense que tout le monde est d\'accord avec moi', ['Luffy']);
});

test('réponses numériques : exactes, jamais approximatives', () => {
  ok('151', ['151']);
  ok('25', ['25', '025']);
  ko('152', ['151']);
  ko('15', ['151']);
  ok('Huit', ['8', 'Huit']);
});

test('un mot court proche mais différent n\'est pas accepté (3 lettres : exact seulement)', () => {
  ok('Gon', ['Gon']);
  ko('Gin', ['Gon']);
  ok('L', ['L', 'L Lawliet']);
  ko('Light', ['L']);
});
