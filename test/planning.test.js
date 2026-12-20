import test from 'node:test';
import assert from 'node:assert/strict';
import { creerMoteur, attendre, GROUPE } from './aide.js';

const t = (iso) => Date.parse(iso);

test('calendrier : avant, en cours, fini', () => {
  const { moteur } = creerMoteur();
  assert.equal(moteur.jourActuel(t('2026-12-20T23:59:00Z')).statut, 'avant');
  assert.deepEqual(moteur.jourActuel(t('2026-12-21T00:00:00Z')), { jour: 1, statut: 'en_cours' });
  assert.equal(moteur.jourActuel(t('2026-12-25T12:00:00Z')).jour, 5);
  assert.equal(moteur.jourActuel(t('2026-12-27T23:59:00Z')).jour, 7);
  assert.equal(moteur.jourActuel(t('2026-12-28T00:00:00Z')).statut, 'fini');
});

test('questions surprises : 5 par jour, écarts croissants, heures dans la plage', () => {
  const { moteur } = creerMoteur({ hasard: () => 0.5 });          // pas de gigue
  const jr = moteur.planifierJour(1);
  const heures = jr.imprevues.map((s) => new Date(s.ts).toISOString().slice(11, 16));
  assert.deepEqual(heures, ['09:30', '11:00', '13:00', '15:30', '18:30']);
  const ecarts = jr.imprevues.slice(1).map((s, i) => s.ts - jr.imprevues[i].ts);
  assert.ok(ecarts.every((e, i) => i === 0 || e > ecarts[i - 1]), 'écarts croissants');
});

test('questions surprises avec gigue : jamais hors de 09:00–23:00 et toujours espacées', () => {
  for (let essai = 0; essai < 50; essai++) {
    const { moteur } = creerMoteur({ hasard: Math.random });
    const jr = moteur.planifierJour(3);
    assert.equal(jr.imprevues.length, 5);
    jr.imprevues.forEach((s, i) => {
      const h = new Date(s.ts).getUTCHours();
      assert.ok(h >= 9 && h <= 22, `heure ${h}`);
      if (i) assert.ok(s.ts - jr.imprevues[i - 1].ts >= 10 * 60_000);
    });
  }
});

test('le planning d\'un jour est calculé une seule fois (stable après redémarrage)', () => {
  const { moteur } = creerMoteur({ hasard: Math.random });
  const a = JSON.stringify(moteur.planifierJour(2).imprevues);
  const b = JSON.stringify(moteur.planifierJour(2).imprevues);
  assert.equal(a, b);
});

test('planificateur : rien avant le début ni si l\'événement est en pause ou en manuel', async () => {
  const { moteur, horloge, envoyes } = creerMoteur();
  horloge.t = t('2026-12-20T20:30:00Z');
  await moteur.tick();
  horloge.t = t('2026-12-21T20:30:30Z');
  moteur.etat.actif = false; await moteur.tick();
  moteur.etat.actif = true; moteur.etat.auto = false; await moteur.tick();
  assert.equal(envoyes.length, 0);
  assert.equal(moteur.partie, null);
});

test('planificateur : rappel 5 min avant, une seule fois, puis manche automatique', async () => {
  const { moteur, horloge, envoyes } = creerMoteur({ surcharge: { questionsParManche: 1 } });
  moteur.planifierJour(1).imprevues.forEach((s) => { s.statut = 'faite'; }); // isole la manche
  horloge.t = t('2026-12-21T20:25:30Z');
  await moteur.tick(); await moteur.tick();
  assert.equal(envoyes.filter((e) => e.texte.includes('démarre dans')).length, 1);
  assert.equal(moteur.partie, null);

  horloge.t = t('2026-12-21T20:30:05Z');
  await moteur.tick();
  assert.equal(moteur.partie?.type, 'manche');
  assert.equal(moteur.etat.jours[1].mancheCommencee > 0, true);
  await moteur.arreter();
  await moteur.tick();                                  // ne la relance pas après un stop
  assert.equal(moteur.partie, null);
});

test('planificateur : question surprise à l\'heure prévue, ignorée si trop en retard', async () => {
  const { moteur, horloge } = creerMoteur({ hasard: () => 0.5 });
  const jr = moteur.planifierJour(1);                   // 09:30 11:00 13:00 15:30 18:30
  horloge.t = t('2026-12-21T09:30:20Z');
  await moteur.tick();
  assert.equal(moteur.partie?.type, 'imprevue');
  assert.equal(jr.imprevues[0].statut, 'faite');
  await moteur.arreter();

  horloge.t = t('2026-12-21T11:25:00Z');               // 25 min de retard : on saute la surprise de 11:00
  await moteur.tick();
  assert.equal(jr.imprevues[1].statut, 'manquee');
  assert.equal(moteur.partie, null);
});

test('planificateur : manche rattrapée si le bot revient dans les 3 h, manquée au-delà', async () => {
  const a = creerMoteur({ surcharge: { questionsParManche: 1 } });
  a.moteur.planifierJour(1).imprevues.forEach((s) => { s.statut = 'faite'; });
  a.horloge.t = t('2026-12-21T22:00:00Z');
  await a.moteur.tick();
  assert.equal(a.moteur.partie?.type, 'manche');
  await a.moteur.arreter();

  const b = creerMoteur();
  b.moteur.planifierJour(1).imprevues.forEach((s) => { s.statut = 'faite'; });
  b.horloge.t = t('2026-12-21T23:45:00Z');
  await b.moteur.tick();
  assert.equal(b.moteur.partie, null);
  assert.equal(b.moteur.etat.jours[1].manquee, true);
});

test('redémarrage en pleine manche : la manche est marquée interrompue, pas relancée', async () => {
  const { moteur, horloge } = creerMoteur();
  moteur.jourEtat(1).mancheCommencee = Date.now();
  moteur.demarrer({ avecPlanificateur: false });
  assert.equal(moteur.etat.jours[1].interrompue, true);
  moteur.planifierJour(1).imprevues.forEach((s) => { s.statut = 'faite'; });
  horloge.t = t('2026-12-21T20:40:00Z');
  await moteur.tick();
  assert.equal(moteur.partie, null);
});

test('questions : la réponse n\'apparaît jamais dans la question, et chaque variante est acceptée', async () => {
  const { moteur } = creerMoteur();
  const { estBonneReponse, normaliser } = await import('../src/matcher.js');
  const toutes = [...Object.values(moteur.banques.manche).flat(), ...Object.values(moteur.banques.imprevues).flat()];
  assert.ok(toutes.length >= 180);
  const problemes = [];
  for (const q of toutes) {
    for (const r of q.reponses) if (!estBonneReponse(r, q.reponses)) problemes.push(`non acceptée : ${q.id} « ${r} »`);
    const nq = ` ${normaliser(q.q)} `;
    const premiere = normaliser(q.reponses[0]);
    if (premiere.length >= 4 && nq.includes(` ${premiere} `)) problemes.push(`réponse dans la question : ${q.id}`);
  }
  assert.deepEqual(problemes, []);
});
