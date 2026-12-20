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

/** Le participant `p` d'un groupe correspond-il à l'un des ids de l'expéditeur ? */
export function participantCorrespond(p, ids) {
  return ids.some((id) => memeUtilisateur(id, p.id) || memeUtilisateur(id, p.lid) || memeUtilisateur(id, p.phoneNumber));
}

/** Admin du groupe, ou propriétaire (numéros listés dans PROPRIETAIRES). */
export function estAdminOuProprietaire({ meta, ids, proprietaires = [] }) {
  const participant = meta?.participants?.find((p) => participantCorrespond(p, ids));
  const numeros = [...ids, participant?.id, participant?.lid, participant?.phoneNumber].filter(Boolean).map(userPart);
  if (numeros.some((n) => proprietaires.includes(n))) return true;
  return !!(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
}
