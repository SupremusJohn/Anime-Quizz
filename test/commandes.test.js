import test from 'node:test';
import assert from 'node:assert/strict';
import { creerMoteur, attendre, joueur, GROUPE } from './aide.js';
import { executerCommande } from '../src/commandes.js';

function ctxPour(j, texte, extra = {}) {
  const reponses = [];
  const ctx = {
    texte, chat: GROUPE, estGroupe: true, estAdmin: false, mentions: [], citeId: null,
    expediteur: { id: j.expediteurId, nom: j.nom, pn: j.pn },
    repondre: async (t, m = []) => { reponses.push({ texte: t, mentions: m }); },
    envoyerFichier: async (nom, contenu) => { reponses.push({ fichier: nom, contenu }); },
    ...extra,
  };
  return { ctx, reponses };
}
const lancer = async (moteur, j, texte, extra) => {
  const { ctx, reponses } = ctxPour(j, texte, extra);
  const traite = await executerCommande(ctx, moteur, { prefix: '-' });
  return { traite, reponses };
};

test('commandes inconnues ignorées, aide et règles répondent', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya');
  assert.equal((await lancer(moteur, a, '-nimportequoi')).traite, false);
  assert.equal((await lancer(moteur, a, 'bonjour')).traite, false);
  const aide = await lancer(moteur, a, '-aide');
  assert.ok(aide.reponses[0].texte.includes('-classement') && !aide.reponses[0].texte.includes('quiz activer'));
  const aideAdmin = await lancer(moteur, a, '-aide', { estAdmin: true });
  assert.ok(aideAdmin.reponses[0].texte.includes('quiz activer'));
  const regles = (await lancer(moteur, a, '-regles')).reponses[0].texte;
  assert.ok(regles.includes('7 jours') && regles.includes('maximum') && regles.includes('*tous* ceux qui répondent juste'));
});

test('duo : invitation, acceptation, scores additionnés, pas de changement ensuite', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob'); const c = joueur(3, 'Cleo');
  const inv = await lancer(moteur, a, '-duo @bob', { mentions: [b.expediteurId] });
  assert.ok(inv.reponses[0].texte.includes('te propose de former un duo'));
  assert.deepEqual(inv.reponses[0].mentions.sort(), [a.expediteurId, b.expediteurId].sort());

  const statutB = await lancer(moteur, b, '-duo');
  assert.ok(statutB.reponses[0].texte.includes('invité à former un duo'));

  const accept = await lancer(moteur, b, '-duo oui');
  assert.ok(accept.reponses[0].texte.includes('Nouveau duo'));
  assert.equal(Object.keys(moteur.etat.duos).length, 1);

  moteur._crediter(a.expediteurId, 'Aya', a.pn, 20, { type: 'manche', jour: 1, qid: 'q1' });
  moteur._crediter(b.expediteurId, 'Bob', b.pn, 5, { type: 'imprevue', jour: 1, qid: 'q2' });
  const clDuo = await lancer(moteur, a, '-classement duo');
  assert.ok(clDuo.reponses[0].texte.includes('Aya & Bob') && clDuo.reponses[0].texte.includes('25 pts'));
  const score = await lancer(moteur, b, '-score');
  assert.ok(score.reponses[0].texte.includes('Solo : *5 pts*') && score.reponses[0].texte.includes('Duo avec Aya : *25 pts*'));

  // Cleo ne peut pas « voler » Aya : elle a déjà un duo
  const vol = await lancer(moteur, c, '-duo @aya', { mentions: [a.expediteurId] });
  assert.ok(vol.reponses[0].texte.includes('a déjà un duo'));
  const reinv = await lancer(moteur, a, '-duo @cleo', { mentions: [c.expediteurId] });
  assert.ok(reinv.reponses[0].texte.includes('déjà un duo'));
});

test('duo : refus, invitation à soi-même, réponse sans invitation, expiration, annulation', async () => {
  const { moteur, horloge } = creerMoteur();
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob');
  assert.ok((await lancer(moteur, a, '-duo @aya', { mentions: [a.expediteurId] })).reponses[0].texte.includes('toi-même'));
  assert.ok((await lancer(moteur, b, '-duo oui')).reponses[0].texte.includes('aucune invitation'));

  await lancer(moteur, a, '-duo @bob', { mentions: [b.expediteurId] });
  assert.ok((await lancer(moteur, b, '-duo non')).reponses[0].texte.includes('refusé'));
  assert.equal(Object.keys(moteur.etat.duos).length, 0);

  await lancer(moteur, a, '-duo @bob', { mentions: [b.expediteurId] });
  horloge.t += 2 * 3_600_000;                             // 2 h plus tard : expirée (60 min)
  assert.ok((await lancer(moteur, b, '-duo oui')).reponses[0].texte.includes('expiré'));

  await lancer(moteur, a, '-duo @bob', { mentions: [b.expediteurId] });
  assert.ok((await lancer(moteur, a, '-duo annuler')).reponses[0].texte.includes('annulée'));
  assert.ok((await lancer(moteur, b, '-duo oui')).reponses[0].texte.includes('aucune invitation'));
});

test('duo : on peut inviter en répondant à un message, un admin peut dissoudre', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob');
  await lancer(moteur, a, '-duo', { citeId: b.expediteurId });          // seul « -duo » en citant : invite
  assert.ok(moteur.etat.invitations[b.expediteurId]);
  await lancer(moteur, b, '-duo oui');
  assert.equal(Object.keys(moteur.etat.duos).length, 1);
  assert.ok((await lancer(moteur, b, '-duo dissoudre @aya', { mentions: [a.expediteurId] })).reponses[0].texte.includes('réservée aux admins'));
  const ok = await lancer(moteur, b, '-duo dissoudre @aya', { mentions: [a.expediteurId], estAdmin: true });
  assert.ok(ok.reponses[0].texte.includes('Duo dissous'));
  assert.equal(Object.keys(moteur.etat.duos).length, 0);
});

test('classement solo et score personnel', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya'); const b = joueur(2, 'Bob');
  moteur._crediter(a.expediteurId, 'Aya', a.pn, 30, { type: 'manche', jour: 1, qid: 'q1' });
  moteur._crediter(b.expediteurId, 'Bob', b.pn, 12, { type: 'manche', jour: 1, qid: 'q2' });
  const cl = (await lancer(moteur, b, '-classement')).reponses[0].texte;
  assert.ok(cl.indexOf('Aya') < cl.indexOf('Bob'));
  assert.ok(cl.includes('Toi : 2e — 12 pts'));
  assert.ok((await lancer(moteur, joueur(9, 'Nouveau'), '-score')).reponses[0].texte.includes('Solo : 0 pt'));
});

test('commandes admin refusées aux joueurs', async () => {
  const { moteur } = creerMoteur();
  const r = await lancer(moteur, joueur(1), '-quiz reset confirmer');
  assert.ok(r.reponses[0].texte.includes('réservée aux admins'));
});

test('admin : activer, statut, auto, test, stop, export, reset', async () => {
  const { moteur } = creerMoteur();
  moteur.etat.groupe = null; moteur.etat.actif = false;
  const adm = joueur(1, 'Admin');
  const act = await lancer(moteur, adm, '-quiz activer', { estAdmin: true });
  assert.equal(moteur.etat.groupe, GROUPE);
  assert.equal(moteur.etat.actif, true);
  assert.ok(act.reponses[0].texte.includes('Quiz activé'));

  assert.ok((await lancer(moteur, adm, '-quiz statut', { estAdmin: true })).reponses[0].texte.includes('État du quiz'));
  await lancer(moteur, adm, '-quiz auto off', { estAdmin: true });
  assert.equal(moteur.etat.auto, false);

  await lancer(moteur, adm, '-quiz test 1', { estAdmin: true });
  assert.equal(moteur.partie?.test, true);
  assert.equal((await lancer(moteur, adm, '-quiz start 1', { estAdmin: true })).reponses[0].texte.includes('déjà en cours'), true);
  await lancer(moteur, adm, '-quiz stop', { estAdmin: true });
  assert.equal(moteur.partie, null);

  moteur._crediter('1001@lid', 'Aya', null, 10, { type: 'manche', jour: 1, qid: 'q' });
  const exp = await lancer(moteur, adm, '-quiz export', { estAdmin: true });
  assert.ok(exp.reponses.some((r) => r.fichier === 'classement-solo.csv' && r.contenu.includes('Aya;')));

  const avant = await lancer(moteur, adm, '-quiz reset', { estAdmin: true });
  assert.ok(avant.reponses[0].texte.includes('confirmer'));
  assert.equal(Object.keys(moteur.etat.joueurs).length, 1);
  await lancer(moteur, adm, '-quiz reset confirmer', { estAdmin: true });
  assert.equal(Object.keys(moteur.etat.joueurs).length, 0);
  assert.equal(moteur.etat.groupe, GROUPE);                   // le groupe est conservé
});

test('quiz start hors du groupe de l\'événement : refusé', async () => {
  const { moteur } = creerMoteur();
  const r = await lancer(moteur, joueur(1), '-quiz start 1', { estAdmin: true, chat: '555@g.us' });
  assert.ok(r.reponses[0].texte.includes('groupe de l\'événement'));
  assert.equal(moteur.partie, null);
});

test('durées affichées : secondes puis minutes', async () => {
  const { duree } = await import('../src/textes.js');
  assert.equal(duree(20), '20 s');
  assert.equal(duree(120), '2 min');
  assert.equal(duree(90), '1 min 30 s');
});

test('-monid : montre ce que le bot voit (pour comprendre un refus admin)', async () => {
  const { moteur } = creerMoteur();
  const a = joueur(1, 'Aya');
  const diag = { numeros: ['2250104525588'], proprietaire: false, adminGroupe: false, adminQuiz: false, ids: [a.expediteurId] };
  const r = await lancer(moteur, a, '-monid', { diag });
  const t = r.reponses[0].texte;
  assert.ok(t.includes(a.expediteurId) && t.includes('+2250104525588'));
  assert.ok(t.includes('Propriétaire (liste du bot) : non') && t.includes('Droits admin du quiz : *non*'));
  const sansNumero = await lancer(moteur, a, '-monid', { diag: { numeros: [], ids: [] }, estAdmin: true });
  assert.ok(sansNumero.reponses[0].texte.includes('aucun') && sansNumero.reponses[0].texte.includes('Droits admin du quiz : *oui ✅*'));
});

test('admins du quiz : ajout, liste et retrait (réservé aux admins)', async () => {
  const { moteur } = creerMoteur();
  const adm = joueur(1, 'Admin'); const jo = joueur(2, 'Jo');
  const refus = await lancer(moteur, jo, '-quiz admin @jo', { mentions: [jo.expediteurId] });
  assert.ok(refus.reponses[0].texte.includes('réservée aux admins'));
  assert.deepEqual(moteur.etat.admins, []);

  moteur.assurerJoueur(jo.expediteurId, 'Jo', jo.pn);
  const ajout = await lancer(moteur, adm, '-quiz admin @jo', { estAdmin: true, mentions: [jo.expediteurId] });
  assert.ok(ajout.reponses[0].texte.includes('peut maintenant utiliser'));
  assert.deepEqual(moteur.etat.admins, [{ id: jo.expediteurId, pn: jo.pn, nom: 'Jo' }]);
  await lancer(moteur, adm, '-quiz admin @jo', { estAdmin: true, mentions: [jo.expediteurId] });   // pas de doublon
  assert.equal(moteur.etat.admins.length, 1);
  assert.ok((await lancer(moteur, adm, '-quiz admins', { estAdmin: true })).reponses[0].texte.includes('Jo'));

  await lancer(moteur, adm, '-quiz admin retirer @jo', { estAdmin: true, mentions: [jo.expediteurId] });
  assert.deepEqual(moteur.etat.admins, []);
});
