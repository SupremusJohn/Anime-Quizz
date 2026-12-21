// src/textes.js — Tous les messages envoyés dans le groupe (français). Modifiez ici le ton et les emojis.

const MEDAILLES = ['🥇', '🥈', '🥉'];

export const userPart = (jid) => String(jid || '').split('@')[0].split(':')[0];
export const arobase = (id) => `@${userPart(id)}`;

export function nomAffiche(joueur, id) {
  if (joueur?.nom) return joueur.nom;
  const num = userPart(joueur?.pn || id || '');
  return num ? `Joueur ${num.slice(-4)}` : 'Joueur';
}

const ligneRang = (i, texte) => `${MEDAILLES[i] || `${i + 1}.`} ${texte}`;

/** 20 → « 20 s », 120 → « 2 min », 90 → « 1 min 30 s ». */
export const duree = (s) => (s >= 60 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${s} s`);

export function introManche({ cfg, jourCfg, jour, nbJours, nbQuestions, secondes, points, test, tous }) {
  return [
    `🎌 *${cfg.nom.toUpperCase()}*${test ? ' — TEST' : ''}`,
    `📅 Jour ${jour}/${nbJours} • Thème : *${jourCfg.theme}* • Niveau *${jourCfg.niveau}*`,
    `❓ ${nbQuestions} questions • ⏱️ ${duree(secondes)} par question • 🎯 *+${points} pts* par bonne réponse`,
    '',
    tous
      ? '✅ *Tous ceux qui répondent juste avant la fin du compte à rebours gagnent les points !*'
      : '⚡ Le plus rapide à répondre juste gagne les points !',
    'Écris simplement ta réponse dans le groupe.',
    test ? '_(Mode test : les points ne sont pas comptés.)_' : '',
    '',
    `Première question dans ${cfg.delaiAvantPremiereSecondes} secondes…`,
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

export function questionManche({ numero, total, points, q, secondes }) {
  return `❓ *Question ${numero}/${total}* (+${points} pts)\n\n${q}\n\n⏱️ ${duree(secondes)}`;
}

export function questionSurprise({ points, q, secondes, test }) {
  return `⚡ *QUESTION SURPRISE !*${test ? ' (test)' : ''}\n🎯 +${points} pts — seul le plus rapide gagne\n\n${q}\n\n⏱️ ${duree(secondes)} maximum`;
}

export function bonneReponse({ id, points, reponse, test }) {
  return `🎉 Félicitations ${arobase(id)} ! *+${points} pts*${test ? ' (test)' : ''}\n✅ Réponse : *${reponse}*`;
}

/** Fin d'une question de manche où plusieurs joueurs ont trouvé : un seul message, tout le monde est tagué. */
export function bravoTous({ ids, points, reponse, test, max = 25 }) {
  const visibles = ids.slice(0, max);
  const reste = ids.length - visibles.length;
  const liste = visibles.map(arobase).join(', ') + (reste > 0 ? ` et ${reste} autre${reste > 1 ? 's' : ''}` : '');
  return `⌛ Temps écoulé ! Réponse : *${reponse}*\n🎉 Bravo ${liste} ! *+${points} pts* chacun${test ? ' (test)' : ''}`;
}

export function tempsEcoule(reponse) {
  return `⌛ Temps écoulé ! La réponse était : *${reponse}*`;
}

export function finManche({ jour, scores, noms, test, suite }) {
  const tri = Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const lignes = tri.length
    ? tri.map(([id, pts], i) => ligneRang(i, `${noms[id] || arobase(id)} — ${pts} pts`))
    : ['Personne n\'a marqué de points cette fois-ci… 😅'];
  return [
    `🏁 *Fin de la manche du jour ${jour} !*${test ? ' (test)' : ''}`,
    '',
    '🏆 *Meilleurs de la manche :*',
    ...lignes,
    '',
    suite || '',
  ].filter((l, i, a) => !(l === '' && (a[i - 1] === '' || i === a.length - 1))).join('\n');
}

export function rappelManche({ jour, heure, minutes }) {
  return `⏰ La manche du jour ${jour} démarre dans *${minutes} minutes* (${heure}) ! Soyez prêts 🔥`;
}

export function listeClassement(titre, lignes, rangDemandeur) {
  const corps = lignes.length ? lignes.join('\n') : 'Personne n\'a encore de points.';
  return [titre, '', corps, rangDemandeur ? `\n📍 ${rangDemandeur}` : ''].join('\n').trim();
}

export function ligneSolo(i, nom, points, victoires) {
  return ligneRang(i, `${nom} — *${points} pts* (${victoires} 🎯)`);
}

export function ligneDuo(i, noms, points) {
  return ligneRang(i, `${noms.join(' & ')} — *${points} pts*`);
}

export function classementFinal({ solo, duos }) {
  return [
    '🎄🏆 *CLASSEMENT FINAL* 🏆🎄',
    '',
    '*Solo — Top 10*',
    ...(solo.length ? solo.slice(0, 10).map((l) => l) : ['—']),
    '',
    '*Duos — Top 5*',
    ...(duos.length ? duos.slice(0, 5).map((l) => l) : ['—']),
    '',
    'Merci à tous d\'avoir joué, et joyeuses fêtes ! 🎁',
  ].join('\n');
}

export function aide(prefix) {
  return [
    '🎌 *Commandes du quiz*',
    '',
    `*${prefix}classement* — classement solo`,
    `*${prefix}classement duo* — classement des duos`,
    `*${prefix}score* — tes points et ton rang`,
    `*${prefix}duo @ami* — inviter un ami à former un duo`,
    `*${prefix}duo oui* / *${prefix}duo non* — répondre à une invitation`,
    `*${prefix}duo* — voir ton duo`,
    `*${prefix}regles* — règles du jeu`,
    `*${prefix}monid* — voir comment le bot t'identifie`,
  ].join('\n');
}

export function aideAdmin(prefix) {
  return [
    '🛠️ *Commandes admin*',
    '',
    `*${prefix}quiz activer* — fait de ce groupe le groupe de l'événement`,
    `*${prefix}quiz statut* — état, planning du jour`,
    `*${prefix}quiz start [jour]* — lance la manche maintenant`,
    `*${prefix}quiz stop* — interrompt la partie en cours`,
    `*${prefix}quiz test* — manche test de 3 questions (points non comptés)`,
    `*${prefix}quiz surprise [jour]* — question surprise maintenant (+ *test*)`,
    `*${prefix}quiz auto on|off* — manches et surprises automatiques`,
    `*${prefix}quiz export* — classements en fichier CSV`,
    `*${prefix}quiz final* — publie le classement final`,
    `*${prefix}quiz reset confirmer* — remet TOUS les scores à zéro`,
    `*${prefix}quiz admin @x* — donne les droits admin du quiz à quelqu'un (*admin retirer @x*, *admins* pour la liste)`,
    `*${prefix}quiz desactiver* — met l'événement en pause`,
    `*${prefix}duo dissoudre @x* — dissout le duo d'un joueur`,
  ].join('\n');
}

export function regles({ cfg, points, nbJours }) {
  const pts = Object.entries(points).map(([n, p]) => `niveau ${n} : +${p}`).join(' • ');
  return [
    `📜 *Règles — ${cfg.nom}*`,
    '',
    `• *${nbJours} jours*. Chaque soir à ${cfg.heureManche} : une manche de ${cfg.questionsParManche} questions (${duree(cfg.secondesManche)} chacune), de plus en plus difficile.`,
    `• Dans la journée : jusqu'à ${cfg.imprevues.parJour} *questions surprises* (${duree(cfg.secondesImprevue)} maximum), à des heures imprévues.`,
    cfg.pointsATousManche === false
      ? '• Seul le *plus rapide* à répondre juste gagne les points.'
      : '• Manche du soir : *tous* ceux qui répondent juste avant la fin du compte à rebours gagnent les points. Question surprise : seul le *plus rapide* gagne.',
    `• Points selon le niveau — ${pts}.`,
    '• Deux classements : *solo* et *duo* (score du duo = points des deux partenaires).',
    '• Les duos se forment entre joueurs et ne peuvent plus être changés.',
  ].join('\n');
}
