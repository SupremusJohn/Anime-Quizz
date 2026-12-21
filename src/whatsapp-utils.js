// src/whatsapp-utils.js — Extraction du texte, des mentions et des identités depuis un message Baileys.

export const userPart = (jid) => String(jid || '').split('@')[0].split(':')[0];

/** Déballe les enveloppes (éphémère, vue unique, document avec légende). */
export function contenuMessage(message) {
  let c = message;
  for (let i = 0; i < 6 && c; i++) {
    const interne = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message
      || c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message;
    if (!interne) break;
    c = interne;
  }
  return c || {};
}

/** Texte tapé, légende de média, ou réponse à un bouton (l'id d'un bouton est une commande complète). */
export function extraireTexte(message) {
  const c = contenuMessage(message);
  const tb = c.templateButtonReplyMessage;
  if (tb) return tb.selectedId || tb.selectedDisplayText || '';
  const bb = c.buttonsResponseMessage;
  if (bb) return bb.selectedButtonId || bb.selectedDisplayText || '';
  const lr = c.listResponseMessage;
  if (lr) return lr.singleSelectReply?.selectedRowId || lr.title || '';
  const ir = c.interactiveResponseMessage;
  if (ir) {
    try {
      const p = JSON.parse(ir.nativeFlowResponseMessage?.paramsJson || '{}');
      return String(p.id || p.title || ir.body?.text || '');
    } catch { return ir.body?.text || ''; }
  }
  return c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || '';
}

function contexte(message) {
  const c = contenuMessage(message);
  return c.extendedTextMessage?.contextInfo || c.templateButtonReplyMessage?.contextInfo
    || c.imageMessage?.contextInfo || c.videoMessage?.contextInfo || c.buttonsResponseMessage?.contextInfo || null;
}

export function extraireMentions(message) {
  return contexte(message)?.mentionedJid || [];
}

/** Auteur du message cité (réponse à un message) — pratique pour « -duo » en répondant à quelqu'un. */
export function extraireCite(message) {
  return contexte(message)?.participant || null;
}

/** Identité de l'expéditeur : id principal (celui des mentions du groupe) + numéro de téléphone si connu. */
export function identiteExpediteur(msg) {
  const k = msg.key || {};
  const estGroupe = String(k.remoteJid || '').endsWith('@g.us');
  const id = estGroupe ? (k.participant || '') : (k.remoteJid || '');
  const autres = [k.participantAlt, k.remoteJidAlt, k.participantPn].filter(Boolean);
  const pn = [id, ...autres].find((j) => String(j).endsWith('@s.whatsapp.net')) || null;
  return { id, pn, tous: [id, ...autres].filter(Boolean), nom: msg.pushName || '' };
}

const memeUtilisateur = (a, b) => a && b && userPart(a) === userPart(b);

const chiffres = (v) => String(v || '').replace(/\D/g, '');
/** Un identifiant est-il un numéro de téléphone (et non un LID) ? */
const estNumero = (jid) => !String(jid).includes('@') || String(jid).endsWith('@s.whatsapp.net');

/**
 * Deux numéros sont les mêmes si leurs 8 derniers chiffres sont identiques : tolère +225, le 0 initial et l'ancien
 * format ivoirien à 8 chiffres (« 225 07 12 34 56 » ≈ « 0712345678 » ≈ « 12345678 »).
 */
export function memeNumero(a, b) {
  const x = chiffres(userPart(a)); const y = chiffres(userPart(b));
  return x.length >= 8 && y.length >= 8 && x.slice(-8) === y.slice(-8);
}

/** Le participant `p` d'un groupe correspond-il à l'un des ids de l'expéditeur ? */
export function participantCorrespond(p, ids) {
  return ids.some((id) => memeUtilisateur(id, p.id) || memeUtilisateur(id, p.lid) || memeUtilisateur(id, p.phoneNumber));
}

/**
 * Pourquoi (ou non) cette personne est-elle admin du quiz ?
 *   proprietaire : son numéro est dans PROPRIETAIRES (comparaison sur les 8 derniers chiffres) ;
 *   adminGroupe  : admin WhatsApp du groupe ;
 *   adminQuiz    : ajouté par « -quiz admin @x » (liste enregistrée, sans redéploiement).
 */
export function diagnostiquerAdmin({ meta, ids, proprietaires = [], admins = [] }) {
  const participant = meta?.participants?.find((p) => participantCorrespond(p, ids));
  const tous = [...ids, participant?.id, participant?.lid, participant?.phoneNumber].filter(Boolean);
  const numeros = [...new Set(tous.filter(estNumero).map((j) => chiffres(userPart(j))).filter(Boolean))];
  const proprietaire = numeros.some((n) => proprietaires.some((p) => memeNumero(n, p)));
  const adminGroupe = !!(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
  const adminQuiz = admins.some((a) => tous.some((j) => memeUtilisateur(j, a.id) || (a.pn && memeUtilisateur(j, a.pn))));
  return {
    proprietaire, adminGroupe, adminQuiz, estAdmin: proprietaire || adminGroupe || adminQuiz,
    numeros, ids: [...new Set(tous)], dansLeGroupe: !!participant,
  };
}

/** Admin du groupe, du quiz, ou propriétaire (numéros listés dans PROPRIETAIRES). */
export function estAdminOuProprietaire(params) {
  return diagnostiquerAdmin(params).estAdmin;
}
