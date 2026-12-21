// src/commandes.js — Commandes du quiz. Indépendant de WhatsApp : reçoit un contexte et répond via ctx.repondre().
//
// ctx = { texte, chat, estGroupe, expediteur: { id, nom, pn }, mentions: [ids], citeId, estAdmin,
//         repondre(texte, mentions), envoyerFichier?(nom, contenu, mimetype), proposerDuo?(chat, ...) }

import * as T from './textes.js';
import { arobase } from './textes.js';
import { duoDe, partenaireDe, pointsDuo, inviter, repondreInvitation, annulerInvitations, dissoudre } from './duos.js';

const ALIAS = {
  classement: 'classement', top: 'classement', ranking: 'classement',
  score: 'score', monscore: 'score', points: 'score', moi: 'score',
  duo: 'duo', duos: 'duo',
  aide: 'aide', help: 'aide', commandes: 'aide',
  regles: 'regles', regle: 'regles', 'règles': 'regles',
  quiz: 'quiz',
  monid: 'monid', id: 'monid', whoami: 'monid',
};

const REFUS_ADMIN = '🚫 Cette commande est réservée aux admins.';

/** Retourne true si le message était une commande du quiz (même en erreur). */
export async function executerCommande(ctx, moteur, { prefix = '-', hasard = Math.random } = {}) {
  const texte = String(ctx.texte || '').trim();
  if (!texte.startsWith(prefix)) return false;
  const [brut, ...args] = texte.slice(prefix.length).trim().split(/\s+/);
  const cmd = ALIAS[String(brut || '').toLowerCase()];
  if (!cmd) return false;

  const e = moteur.etat;
  const moi = ctx.expediteur;
  const rep = (t, m = []) => ctx.repondre(t, m);

  // ── Aide et règles ──
  if (cmd === 'aide') { await rep(T.aide(prefix) + (ctx.estAdmin ? `\n\n${T.aideAdmin(prefix)}` : '')); return true; }
  if (cmd === 'regles') {
    await rep(T.regles({ cfg: moteur.cfg, points: moteur.cfg.pointsParNiveau, nbJours: moteur.nbJours }));
    return true;
  }

  // ── Diagnostic : ce que le bot voit pour l'expéditeur (utile quand « je ne suis pas reconnu admin ») ──
  if (cmd === 'monid') {
    const d = ctx.diag || {};
    const oui = (v) => (v ? 'oui ✅' : 'non');
    await rep([
      '🪪 *Ce que le bot voit pour toi*',
      `• Identifiant : ${moi.id || 'inconnu'}`,
      `• Numéro détecté : ${(d.numeros || []).map((n) => `+${n}`).join(', ') || "⚠️ aucun (WhatsApp ne l'a pas communiqué)"}`,
      `• Propriétaire (liste du bot) : ${oui(d.proprietaire)}`,
      `• Admin du groupe : ${ctx.estGroupe ? oui(d.adminGroupe) : 'sans objet (conversation privée)'}`,
      `• Admin du quiz (ajouté par un admin) : ${oui(d.adminQuiz)}`,
      `➡️ Droits admin du quiz : *${oui(ctx.estAdmin)}*`,
    ].join('\n'));
    return true;
  }

  // ── Classements ──
  if (cmd === 'classement') {
    const duo = ['duo', 'duos'].includes(String(args[0] || '').toLowerCase());
    const r = moteur.rangDe(moi.id);
    if (duo) {
      const rangTxt = r.duo?.rang ? `Ton duo : ${r.duo.rang}e — ${r.duo.points} pts` : (r.duoObjet ? 'Ton duo n\'a pas encore de points.' : `Tu n'as pas de duo (*${prefix}duo @ami*).`);
      await rep(T.listeClassement('🏆 *Classement des duos* (top 10)', moteur.lignesDuo(10), rangTxt));
    } else {
      const rangTxt = r.solo ? `Toi : ${r.solo.rang}e — ${r.solo.points} pts` : 'Tu n\'as pas encore de points.';
      await rep(T.listeClassement('🏆 *Classement solo* (top 10)', moteur.lignesSolo(10), rangTxt));
    }
    return true;
  }

  if (cmd === 'score') {
    const r = moteur.rangDe(moi.id);
    const l = [`📊 *${moi.nom || 'Ton score'}*`];
    l.push(r.solo ? `• Solo : *${r.solo.points} pts* — ${r.solo.rang}e (${r.solo.victoires} bonnes réponses)` : '• Solo : 0 pt');
    if (r.duoObjet) {
      const part = partenaireDe(r.duoObjet, moi.id);
      const nomPart = T.nomAffiche(e.joueurs[part], part);
      l.push(`• Duo avec ${nomPart} : *${pointsDuo(e, r.duoObjet)} pts*${r.duo?.rang ? ` — ${r.duo.rang}e` : ''}`);
    } else l.push(`• Pas de duo (*${prefix}duo @ami*)`);
    await rep(l.join('\n'));
    return true;
  }

  // ── Duos ──
  if (cmd === 'duo') { await commandeDuo(ctx, moteur, args, prefix, hasard); return true; }

  // ── Administration ──
  if (cmd === 'quiz') {
    if (!ctx.estAdmin) { await rep(REFUS_ADMIN); return true; }
    await commandeQuiz(ctx, moteur, args, prefix);
    return true;
  }
  return false;
}

async function commandeDuo(ctx, moteur, args, prefix, hasard) {
  const e = moteur.etat;
  const moi = ctx.expediteur;
  const rep = (t, m = []) => ctx.repondre(t, m);
  const sub = String(args[0] || '').toLowerCase();
  const now = moteur.now();
  const expirationMs = (moteur.cfg.invitationDuoMinutes || 60) * 60_000;

  if (!ctx.estGroupe) { await rep(`Les duos se gèrent dans le groupe de l'événement 😉`); return; }
  moteur.assurerJoueur(moi.id, moi.nom, moi.pn);

  if (['oui', 'accepter', 'ok'].includes(sub) || ['non', 'refuser'].includes(sub)) {
    const accepter = ['oui', 'accepter', 'ok'].includes(sub);
    const r = repondreInvitation(e, moi.id, accepter, now, expirationMs, hasard);
    if (!r.ok) { await rep(r.message); return; }
    moteur.store.sauver();
    if (r.refuse) { await rep(`${arobase(moi.id)} a refusé l'invitation de ${arobase(r.de)}.`, [moi.id, r.de]); return; }
    await rep(`🤝 *Nouveau duo !* ${arobase(r.duo.membres[0])} & ${arobase(r.duo.membres[1])}\nVos points s'additionnent au classement des duos. Bonne chance ! 🍀`, r.duo.membres);
    return;
  }

  if (sub === 'annuler') {
    const n = annulerInvitations(e, moi.id);
    moteur.store.sauver();
    await rep(n ? '✅ Invitation annulée.' : "Tu n'as pas d'invitation en cours.");
    return;
  }

  if (sub === 'dissoudre') {
    if (!ctx.estAdmin) { await rep(REFUS_ADMIN); return; }
    const cible = ctx.mentions[0] || ctx.citeId;
    if (!cible) { await rep(`Usage : *${prefix}duo dissoudre @joueur*`); return; }
    const duo = dissoudre(e, cible);
    moteur.store.sauver();
    await rep(duo ? `✅ Duo dissous : ${duo.membres.map(arobase).join(' & ')}` : "Cette personne n'a pas de duo.", duo ? duo.membres : []);
    return;
  }

  const cible = ctx.mentions[0] || ctx.citeId;
  if (!cible) {
    const duo = duoDe(e, moi.id);
    if (duo) {
      const part = partenaireDe(duo, moi.id);
      await rep(`🤝 Ton duo : ${arobase(moi.id)} & ${arobase(part)} — *${pointsDuo(e, duo)} pts*`, [moi.id, part]);
      return;
    }
    const inv = e.invitations[moi.id];
    if (inv && now - inv.ts <= expirationMs) {
      await rep(`📩 ${arobase(inv.de)} t'a invité à former un duo : *${prefix}duo oui* ou *${prefix}duo non*`, [inv.de]);
      return;
    }
    await rep(`Tu n'as pas de duo. Invite un ami : *${prefix}duo @ami*`);
    return;
  }

  const r = inviter(e, moi.id, cible, now);
  if (!r.ok) { await rep(r.message); return; }
  moteur.store.sauver();
  await rep(`🤝 ${arobase(cible)}, ${arobase(moi.id)} te propose de former un duo !\nRéponds *${prefix}duo oui* ou *${prefix}duo non*.`, [cible, moi.id]);
  await ctx.proposerDuo?.();
}

async function commandeQuiz(ctx, moteur, args, prefix) {
  const e = moteur.etat;
  const rep = (t, m = []) => ctx.repondre(t, m);
  const sub = String(args[0] || 'aide').toLowerCase();
  const jourArg = () => {
    const n = parseInt(args.find((a, i) => i > 0 && /^\d+$/.test(a)), 10);
    if (n) return n;
    const { jour, statut } = moteur.jourActuel();
    return statut === 'en_cours' ? jour : (statut === 'fini' ? moteur.nbJours : 0);
  };
  const dansGroupeEvenement = async () => {
    if (!e.groupe) { await rep(`Aucun groupe défini : fais *${prefix}quiz activer* dans le groupe de l'événement.`); return false; }
    if (ctx.chat !== e.groupe) { await rep('Cette commande se fait dans le groupe de l\'événement.'); return false; }
    return true;
  };

  switch (sub) {
    case 'activer': {
      if (!ctx.estGroupe) { await rep('À faire dans le groupe de l\'événement.'); return; }
      const change = e.groupe && e.groupe !== ctx.chat;
      e.groupe = ctx.chat; e.actif = true;
      moteur.store.sauver();
      await rep(`✅ Quiz activé dans ce groupe${change ? ' (le groupe précédent est remplacé)' : ''}.\n\n${moteur.texteStatut()}\n\nAstuce : *${prefix}quiz test* pour essayer, puis *${prefix}quiz reset confirmer* avant le vrai début.`);
      return;
    }
    case 'admin': case 'admins': {
      e.admins ??= [];
      const action = String(args[1] || '').toLowerCase();
      const cible = ctx.mentions[0] || ctx.citeId;
      if (sub === 'admins' || (!action && !cible)) {
        await rep(e.admins.length
          ? `👥 *Admins du quiz ajoutés* :\n${e.admins.map((a) => `• ${a.nom || arobase(a.id)}`).join('\n')}\n\n_Les admins du groupe et les propriétaires le sont toujours._`
          : `Aucun admin supplémentaire.\nAjouter : *${prefix}quiz admin @personne*`);
        return;
      }
      const retirer = ['retirer', 'enlever', 'supprimer', 'del'].includes(action);
      if (!cible) { await rep(`Usage : *${prefix}quiz admin @personne* ou *${prefix}quiz admin retirer @personne*`); return; }
      const joueur = e.joueurs[cible];
      if (retirer) {
        e.admins = e.admins.filter((a) => a.id !== cible && a.pn !== cible);
        moteur.store.sauver();
        await rep('✅ Admin du quiz retiré.');
      } else {
        if (!e.admins.some((a) => a.id === cible)) e.admins.push({ id: cible, pn: joueur?.pn || null, nom: joueur?.nom || '' });
        moteur.store.sauver();
        await rep(`✅ ${arobase(cible)} peut maintenant utiliser les commandes admin du quiz.`, [cible]);
      }
      return;
    }
    case 'desactiver': e.actif = false; moteur.store.sauver(); await rep('⏸️ Événement en pause (plus rien de automatique).'); return;
    case 'statut': case 'status': await rep(moteur.texteStatut()); return;
    case 'auto': {
      const v = String(args[1] || '').toLowerCase();
      if (!['on', 'off'].includes(v)) { await rep(`Usage : *${prefix}quiz auto on|off*`); return; }
      e.auto = v === 'on'; moteur.store.sauver();
      await rep(`🤖 Automatique : *${e.auto ? 'activé' : 'désactivé'}*`);
      return;
    }
    case 'start': case 'manche': {
      if (!(await dansGroupeEvenement())) return;
      const jour = jourArg();
      if (!jour) { await rep(`Précise le jour : *${prefix}quiz start 1*`); return; }
      const r = await moteur.lancerManche({ jour });
      if (!r.ok) await rep(`⚠️ ${r.message}`);
      return;
    }
    case 'test': {
      if (!(await dansGroupeEvenement())) return;
      const r = await moteur.lancerManche({ jour: jourArg() || 1, test: true });
      if (!r.ok) await rep(`⚠️ ${r.message}`);
      return;
    }
    case 'surprise': {
      if (!(await dansGroupeEvenement())) return;
      const test = args.map((a) => String(a).toLowerCase()).includes('test');
      const r = await moteur.lancerImprevue({ jour: jourArg() || 1, test });
      if (!r.ok) await rep(`⚠️ ${r.message}`);
      return;
    }
    case 'stop': {
      const ok = await moteur.arreter();
      if (!ok) await rep('Aucune partie en cours.');
      return;
    }
    case 'export': {
      const { solo, duo } = moteur.exporterCSV();
      if (ctx.envoyerFichier) {
        await ctx.envoyerFichier('classement-solo.csv', solo, 'text/csv');
        await ctx.envoyerFichier('classement-duos.csv', duo, 'text/csv');
      }
      await rep(`📁 Classements exportés (CSV).\n\n${T.listeClassement('🏆 *Solo — top 10*', moteur.lignesSolo(10))}\n\n${T.listeClassement('🏆 *Duos — top 5*', moteur.lignesDuo(5))}`);
      return;
    }
    case 'final': {
      if (!(await dansGroupeEvenement())) return;
      await moteur.classementFinal();
      return;
    }
    case 'reset': {
      if (String(args[1] || '').toLowerCase() !== 'confirmer') {
        await rep(`⚠️ Cela efface TOUS les scores, duos et le planning.\nPour confirmer : *${prefix}quiz reset confirmer*`);
        return;
      }
      if (moteur.partie) { await rep('Arrête d\'abord la partie en cours (*quiz stop*).'); return; }
      moteur.reinitialiser();
      await rep('🧹 Tout est remis à zéro (groupe et réglages conservés).');
      return;
    }
    default:
      await rep(T.aideAdmin(prefix));
  }
}
