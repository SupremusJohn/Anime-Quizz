import test from 'node:test';
import assert from 'node:assert/strict';
import { creerMoteur, attendre, joueur, GROUPE } from './aide.js';

const questionOuverte = (m) => () => m.partie?.courante?.ouverte;

test('manche : tous ceux qui répondent juste avant la fin du compte à rebours gagnent, une seule fois chacun', async () => {
  const { moteur, envoyes, reactions } = creerMoteur({ surcharge: { secondesManche: 0.4 } });
  const r = await moteur.lancerManche({ jour: 1 });
  assert.equal(r.ok, true);
  await attendre(questionOuverte(moteur));
  const q = moteur.partie.courante.q;

  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob'); const c = joueur(3, 'Cleo');
  assert.equal(await moteur.surMessage({ ...c, texte: 'aucune idée' }), false);
  assert.equal(await moteur.surMessage({ ...a, texte: q.reponses[0] }), true);
  assert.equal(moteur.partie.courante.ouverte, true, 'la question reste ouverte jusqu\'à la fin du compte à rebours');
  assert.equal(await moteur.surMessage({ ...a, texte: q.reponses[0] }), false, 'pas de double comptage');
  assert.equal(await moteur.surMessage({ ...b, texte: `c'est ${q.reponses[0]}` }), true);

  assert.equal(moteur.etat.joueurs[a.expediteurId].points, 5);       // niveau 1 = +5 chacun
  assert.equal(moteur.etat.joueurs[b.expediteurId].points, 5);
  assert.equal(moteur.etat.joueurs[c.expediteurId], undefined);
  assert.deepEqual(reactions.map((x) => x.emoji), ['✅', '✅']);
  assert.equal(envoyes.some((e) => e.texte.includes('Bravo')), false, 'pas d\'annonce avant la fin du décompte');

  await attendre(() => envoyes.some((e) => e.texte.includes('Bravo')));
  const bravo = envoyes.find((e) => e.texte.includes('Bravo'));
  assert.ok(bravo.texte.includes('+5 pts') && bravo.texte.includes('chacun') && bravo.texte.includes('Réponse'));
  assert.deepEqual(bravo.mentions.sort(), [a.expediteurId, b.expediteurId].sort());
  await moteur.arreter();
});

test('manche : une réponse juste donnée APRÈS la fin du compte à rebours ne marque pas', async () => {
  const { moteur } = creerMoteur({ surcharge: { secondesManche: 0.15, questionsParManche: 2 } });
  await moteur.lancerManche({ jour: 1 });
  await attendre(questionOuverte(moteur));
  const q = moteur.partie.courante.q;
  await attendre(() => !moteur.partie.courante.ouverte);               // temps écoulé
  assert.equal(await moteur.surMessage({ ...joueur(1), texte: q.reponses[0] }), false);
  assert.equal(Object.keys(moteur.etat.joueurs).length, 0);
  await moteur.arreter();
});

test('réglage pointsATousManche=false : seul le plus rapide marque (ancien mode)', async () => {
  const { moteur, envoyes } = creerMoteur({ surcharge: { pointsATousManche: false } });
  await moteur.lancerManche({ jour: 1 });
  await attendre(questionOuverte(moteur));
  const q = moteur.partie.courante.q;
  assert.equal(await moteur.surMessage({ ...joueur(1, 'Aya'), texte: q.reponses[0] }), true);
  assert.equal(await moteur.surMessage({ ...joueur(2, 'Bob'), texte: q.reponses[0] }), false);
  assert.ok(envoyes.some((e) => e.texte.includes('Félicitations')));
  assert.equal(moteur.etat.joueurs[joueur(2).expediteurId], undefined);
  await moteur.arreter();
});

test('manche complète : plusieurs gagnants, un seul, personne ; fin de manche et journal des points', async () => {
  const { moteur, envoyes } = creerMoteur({ surcharge: { secondesManche: 0.3 } });
  await moteur.lancerManche({ jour: 2 });                  // niveau 2 = +6
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob');
  for (let i = 0; i < 3; i++) {
    await attendre(questionOuverte(moteur));
    const q = moteur.partie.courante.q;
    if (i === 0) { await moteur.surMessage({ ...a, texte: q.reponses[0] }); await moteur.surMessage({ ...b, texte: q.reponses[0] }); }
    else if (i === 1) await moteur.surMessage({ ...b, texte: `c'est ${q.reponses[0]}` });
    await attendre(() => !moteur.partie?.courante?.ouverte);   // fin du compte à rebours
    await new Promise((r) => setTimeout(r, 40));
  }
  await moteur.partie?.fin;
  assert.ok(envoyes.some((e) => e.texte.includes('Temps écoulé ! La réponse était')), 'question sans gagnant');
  assert.equal(envoyes.filter((e) => e.texte.includes('Bravo')).length, 2);
  const fin = envoyes.find((e) => e.texte.includes('Fin de la manche'));
  assert.ok(fin, 'message de fin de manche');
  assert.ok(fin.texte.includes('Bob — 12 pts') && fin.texte.includes('Aya — 6 pts'));
  assert.equal(moteur.etat.jours[2].mancheFaite, true);
  assert.equal(moteur.etat.evenements.length, 3);
  assert.equal(moteur.partie, null);
});

test('dernier jour : le classement final est publié automatiquement', async () => {
  const { moteur, envoyes } = creerMoteur({ surcharge: { questionsParManche: 1 } });
  await moteur.lancerManche({ jour: 7 });
  await attendre(questionOuverte(moteur));
  await moteur.surMessage({ ...joueur(1, 'Aya'), texte: moteur.partie.courante.q.reponses[0] });
  await moteur.partie?.fin;
  assert.ok(envoyes.some((e) => e.texte.includes('CLASSEMENT FINAL')));
  assert.equal(moteur.etat.termine, true);
});

test('mode test : les points ne sont pas comptés', async () => {
  const { moteur } = creerMoteur();
  await moteur.lancerManche({ jour: 1, test: true });
  await attendre(questionOuverte(moteur));
  await moteur.surMessage({ ...joueur(1), texte: moteur.partie.courante.q.reponses[0] });
  assert.equal(Object.keys(moteur.etat.joueurs).length, 0);
  assert.equal(moteur.etat.jours[1], undefined);
  await moteur.arreter();
});

test('question surprise : 30 s (ici raccourci), un seul gagnant, points du niveau du jour', async () => {
  const { moteur, envoyes } = creerMoteur();
  await moteur.lancerImprevue({ jour: 4 });                // niveau 4 = +10
  await attendre(questionOuverte(moteur));
  const q = moteur.partie.courante.q;
  assert.ok(envoyes.at(-1).texte.includes('QUESTION SURPRISE'));
  await moteur.surMessage({ ...joueur(3, 'Cleo'), texte: q.reponses[0] });
  await moteur.surMessage({ ...joueur(4, 'Dan'), texte: q.reponses[0] });
  await moteur.partie?.fin;
  assert.equal(moteur.etat.joueurs[joueur(3).expediteurId].points, 10);
  assert.equal(moteur.etat.joueurs[joueur(4).expediteurId], undefined);
});

test('question surprise sans gagnant : la réponse est révélée', async () => {
  const { moteur, envoyes } = creerMoteur();
  await moteur.lancerImprevue({ jour: 1 });
  await moteur.partie.fin;
  assert.ok(envoyes.some((e) => e.texte.includes('Temps écoulé')));
});

test('deux réponses quasi simultanées : une seule est comptée', async () => {
  const { moteur } = creerMoteur();
  await moteur.lancerImprevue({ jour: 1 });
  await attendre(questionOuverte(moteur));
  const rep = moteur.partie.courante.q.reponses[0];
  const [r1, r2] = await Promise.all([
    moteur.surMessage({ ...joueur(1), texte: rep }),
    moteur.surMessage({ ...joueur(2), texte: rep }),
  ]);
  assert.deepEqual([r1, r2].sort(), [false, true]);
  assert.equal(moteur.etat.evenements.length, 1);
});

test('un message dans un autre groupe ne compte pas', async () => {
  const { moteur } = creerMoteur();
  await moteur.lancerImprevue({ jour: 1 });
  await attendre(questionOuverte(moteur));
  const ok = await moteur.surMessage({ ...joueur(1), chat: '999@g.us', texte: moteur.partie.courante.q.reponses[0] });
  assert.equal(ok, false);
  await moteur.arreter();
});

test('stop : la manche est interrompue et ne redémarre pas toute seule', async () => {
  const { moteur, envoyes } = creerMoteur();
  await moteur.lancerManche({ jour: 1 });
  await attendre(questionOuverte(moteur));
  assert.equal(await moteur.arreter(), true);
  assert.equal(moteur.partie, null);
  assert.equal(moteur.etat.jours[1].interrompue, true);
  assert.ok(envoyes.some((e) => e.texte.includes('interrompue')));
  assert.equal(await moteur.arreter(), false);
});

test('une partie à la fois', async () => {
  const { moteur } = creerMoteur();
  await moteur.lancerManche({ jour: 1 });
  const r = await moteur.lancerImprevue({ jour: 1 });
  assert.equal(r.ok, false);
  await moteur.arreter();
});

test('les questions déjà posées ne reviennent pas tant qu\'il en reste', async () => {
  const { moteur } = creerMoteur({ surcharge: { questionsParManche: 20 } });
  const banque = moteur.banques.manche[1];
  const premiere = moteur._choisir(banque, 5, false);
  premiere.forEach((q) => moteur.etat.questionsUtilisees.push(q.id));
  const suite = moteur._choisir(banque, 10, false);
  assert.equal(suite.some((q) => premiere.includes(q)), false);
});

test('classements : solo trié, duo = somme des deux membres, égalités départagées', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob'); const c = joueur(3, 'Cleo');
  moteur._crediter(a.expediteurId, 'Aya', a.pn, 20, { type: 'manche', jour: 1, qid: 'x' });
  moteur._crediter(b.expediteurId, 'Bob', b.pn, 10, { type: 'manche', jour: 1, qid: 'y' });
  moteur._crediter(c.expediteurId, 'Cleo', c.pn, 15, { type: 'imprevue', jour: 1, qid: 'z' });
  moteur.etat.duos.d1 = { id: 'd1', membres: [b.expediteurId, c.expediteurId], cree: 0 };
  moteur.etat.duos.d2 = { id: 'd2', membres: [a.expediteurId, 'autre@lid'], cree: 0 };
  assert.deepEqual(moteur.classementSolo().map((j) => j.nom), ['Aya', 'Cleo', 'Bob']);
  const duos = moteur.classementDuo();
  assert.equal(duos[0].points, 25);                      // Bob + Cleo
  assert.deepEqual(duos[0].noms, ['Bob', 'Cleo']);
  assert.equal(duos[1].points, 20);                      // Aya + inconnu
  const csv = moteur.exporterCSV();
  assert.ok(csv.solo.includes('Aya;22501000') && csv.duo.includes('Bob;Cleo;25'));
});
