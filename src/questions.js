// src/questions.js — Chargement des banques de questions (fichiers texte faciles à relire et à corriger).
//
// Format d'une ligne :   Question ? => Réponse affichée / Variante 2 / Variante 3
//   • la 1re réponse est celle qui s'affiche quand personne ne trouve ;
//   • les autres sont des formes acceptées en plus (surnoms, orthographes, noms complets…) ;
//   • lignes vides et lignes commençant par # ignorées.

import fs from 'node:fs';
import path from 'node:path';

export function analyserFichier(contenu, nomFichier) {
  const questions = [];
  const erreurs = [];
  contenu.split(/\r?\n/).forEach((ligne, i) => {
    const l = ligne.trim();
    if (!l || l.startsWith('#')) return;
    const idx = l.indexOf(' => ');
    if (idx < 0) { erreurs.push(`${nomFichier}:${i + 1} — séparateur « => » manquant`); return; }
    const q = l.slice(0, idx).trim();
    const reponses = l.slice(idx + 4).split(' / ').map((r) => r.trim()).filter(Boolean);
    if (!q || !reponses.length) { erreurs.push(`${nomFichier}:${i + 1} — question ou réponse vide`); return; }
    questions.push({ id: `${nomFichier}#${questions.length + 1}`, q, reponses });
  });
  return { questions, erreurs };
}

/** Charge les banques de tous les jours de la config. Retourne { manche: {jour: [...]}, imprevues: {jour: [...]}, erreurs: [...] } */
export function chargerBanques(config, dossier) {
  const banques = { manche: {}, imprevues: {}, erreurs: [] };
  const lire = (nom) => {
    const chemin = path.join(dossier, nom);
    if (!fs.existsSync(chemin)) { banques.erreurs.push(`${nom} — fichier introuvable`); return []; }
    const { questions, erreurs } = analyserFichier(fs.readFileSync(chemin, 'utf-8'), nom);
    banques.erreurs.push(...erreurs);
    return questions;
  };
  for (const j of config.jours) {
    banques.manche[j.jour] = lire(j.manche);
    banques.imprevues[j.jour] = j.imprevues ? lire(j.imprevues) : [];
  }
  return banques;
}
