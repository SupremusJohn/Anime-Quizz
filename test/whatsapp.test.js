import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extraireTexte, extraireMentions, extraireCite, identiteExpediteur, estAdminOuProprietaire } from '../src/whatsapp-utils.js';
import { StockageFichier } from '../src/storage.js';

test('extraction du texte : simple, étendu, légende, éphémère, réponses aux boutons', () => {
  assert.equal(extraireTexte({ conversation: 'luffy' }), 'luffy');
  assert.equal(extraireTexte({ extendedTextMessage: { text: '-duo @x' } }), '-duo @x');
  assert.equal(extraireTexte({ imageMessage: { caption: 'ma réponse' } }), 'ma réponse');
  assert.equal(extraireTexte({ ephemeralMessage: { message: { conversation: 'zoro' } } }), 'zoro');
  assert.equal(extraireTexte({ templateButtonReplyMessage: { selectedId: '-duo oui', selectedDisplayText: 'Accepter' } }), '-duo oui');
  assert.equal(extraireTexte({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":"-duo non"}' } } }), '-duo non');
  assert.equal(extraireTexte({ stickerMessage: {} }), '');
});

test('mentions et message cité', () => {
  const m = { extendedTextMessage: { text: 'x', contextInfo: { mentionedJid: ['1@lid'], participant: '2@lid' } } };
  assert.deepEqual(extraireMentions(m), ['1@lid']);
  assert.equal(extraireCite(m), '2@lid');
  assert.deepEqual(extraireMentions({ conversation: 'x' }), []);
});

test('identité : groupe en LID avec numéro de téléphone alternatif', () => {
  const msg = { key: { remoteJid: '1@g.us', participant: '555@lid', participantAlt: '22501020304@s.whatsapp.net' }, pushName: 'Aya' };
  const id = identiteExpediteur(msg);
  assert.equal(id.id, '555@lid');
  assert.equal(id.pn, '22501020304@s.whatsapp.net');
  assert.equal(id.nom, 'Aya');
  const pv = identiteExpediteur({ key: { remoteJid: '22501@s.whatsapp.net' } });
  assert.equal(pv.id, '22501@s.whatsapp.net');
});

test('admin : admin du groupe (LID ou numéro) ou propriétaire', () => {
  const meta = { participants: [
    { id: '555@lid', lid: '555@lid', phoneNumber: '22501020304@s.whatsapp.net', admin: 'admin' },
    { id: '666@lid', lid: '666@lid', phoneNumber: '22505060708@s.whatsapp.net', admin: null },
    { id: '777@lid', lid: '777@lid', phoneNumber: '22509090909@s.whatsapp.net', admin: null },
  ] };
  assert.equal(estAdminOuProprietaire({ meta, ids: ['555@lid'] }), true);
  assert.equal(estAdminOuProprietaire({ meta, ids: ['22501020304@s.whatsapp.net'] }), true);
  assert.equal(estAdminOuProprietaire({ meta, ids: ['666@lid'] }), false);
  assert.equal(estAdminOuProprietaire({ meta, ids: ['666@lid'], proprietaires: ['22505060708'] }), true);   // propriétaire non admin
  assert.equal(estAdminOuProprietaire({ meta, ids: ['888@lid'] }), false);
  assert.equal(estAdminOuProprietaire({ meta: null, ids: ['22500@s.whatsapp.net'], proprietaires: ['22500'] }), true);
});

test('stockage fichier : écriture atomique et rechargement', async () => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-'));
  const chemin = path.join(dossier, 'sous', 'etat.json');
  const a = new StockageFichier(chemin);
  await a.charger();
  a.etat.joueurs.x = { id: 'x', points: 42 };
  a.etat.groupe = 'g@g.us';
  a.sauver();
  await a.fermer();
  const b = new StockageFichier(chemin);
  await b.charger();
  assert.equal(b.etat.joueurs.x.points, 42);
  assert.equal(b.etat.groupe, 'g@g.us');
  assert.deepEqual(b.etat.duos, {});                    // champs absents complétés par les valeurs par défaut
  assert.equal(fs.existsSync(`${chemin}.tmp`), false);
});
