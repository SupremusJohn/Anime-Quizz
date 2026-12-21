// Outils communs aux tests : faux transport, moteur à durées très courtes, attente conditionnelle.
import fs from 'node:fs';
import path from 'node:path';
import { MoteurQuiz } from '../src/engine.js';
import { StockageMemoire } from '../src/storage.js';
import { chargerBanques } from '../src/questions.js';

export const GROUPE = '120363000000000001@g.us';

export function creerMoteur({ surcharge = {}, hasard = () => 0.5, now = null } = {}) {
  const config = JSON.parse(fs.readFileSync(path.join('data', 'event.json'), 'utf-8'));
  Object.assign(config, {
    questionsParManche: 3, secondesManche: 0.2, secondesImprevue: 0.2,
    delaiAvantPremiereSecondes: 0.02, pauseEntreQuestionsSecondes: 0.02, ...surcharge,
  });
  const banques = chargerBanques(config, path.join('data', 'questions'));
  const envoyes = [];
  const reactions = [];
  const transport = {
    send: async (jid, texte, mentions = []) => { envoyes.push({ jid, texte, mentions }); },
    reagir: async (jid, cle, emoji) => { reactions.push({ jid, cle, emoji }); },
  };
  const horloge = { t: now ?? Date.now(), now() { return this.t; } };
  const moteur = new MoteurQuiz({
    store: new StockageMemoire(), transport, config, banques, hasard, horloge,
    log: { error() {}, warn() {}, log() {} },
  });
  moteur.etat.groupe = GROUPE;
  moteur.etat.actif = true;
  return { moteur, envoyes, reactions, config, horloge };
}

export async function attendre(condition, ms = 3000) {
  const debut = Date.now();
  while (!condition()) {
    if (Date.now() - debut > ms) throw new Error('attente dépassée');
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const joueur = (n, nom = `Joueur${n}`) => ({
  chat: GROUPE, expediteurId: `${1000 + n}@lid`, nom, pn: `22501000${n}@s.whatsapp.net`,
  cle: { remoteJid: GROUPE, id: `MSG${n}`, participant: `${1000 + n}@lid` },
});
