// src/duos.js — Duos : formés par les joueurs eux-mêmes (invitation puis acceptation).
// Le score d'un duo = somme des points de ses deux membres ; chaque joueur garde aussi son score solo.
// Un duo formé ne peut plus être modifié par les joueurs (évite les échanges de partenaires) : seul un admin peut le dissoudre.

export function duoDe(etat, id) {
  return Object.values(etat.duos).find((d) => d.membres.includes(id)) || null;
}

export function partenaireDe(duo, id) {
  return duo.membres.find((m) => m !== id) || null;
}

export function pointsDuo(etat, duo) {
  return duo.membres.reduce((s, m) => s + (etat.joueurs[m]?.points || 0), 0);
}

export function inviter(etat, de, vers, now) {
  if (de === vers) return { ok: false, message: 'Tu ne peux pas faire un duo avec toi-même 😄' };
  if (duoDe(etat, de)) return { ok: false, message: 'Tu as déjà un duo (il ne peut plus être changé).' };
  if (duoDe(etat, vers)) return { ok: false, message: 'Cette personne a déjà un duo.' };
  etat.invitations[vers] = { de, ts: now };
  return { ok: true };
}

export function repondreInvitation(etat, id, accepter, now, expirationMs, hasard = Math.random) {
  const inv = etat.invitations[id];
  if (!inv) return { ok: false, message: "Tu n'as aucune invitation de duo en attente." };
  if (now - inv.ts > expirationMs) {
    delete etat.invitations[id];
    return { ok: false, message: 'Cette invitation a expiré. Demande à ton partenaire de la renvoyer.' };
  }
  if (!accepter) {
    delete etat.invitations[id];
    return { ok: true, refuse: true, de: inv.de };
  }
  if (duoDe(etat, inv.de) || duoDe(etat, id)) {
    delete etat.invitations[id];
    return { ok: false, message: "Impossible : l'un de vous a déjà un duo." };
  }
  const duo = { id: `d${now.toString(36)}${Math.floor(hasard() * 1e5).toString(36)}`, membres: [inv.de, id], cree: now };
  etat.duos[duo.id] = duo;
  for (const [k, v] of Object.entries(etat.invitations)) {
    if (k === id || k === inv.de || v.de === id || v.de === inv.de) delete etat.invitations[k];
  }
  return { ok: true, duo };
}

export function annulerInvitations(etat, de) {
  let n = 0;
  for (const [k, v] of Object.entries(etat.invitations)) if (v.de === de) { delete etat.invitations[k]; n++; }
  return n;
}

export function dissoudre(etat, id) {
  const duo = duoDe(etat, id);
  if (!duo) return null;
  delete etat.duos[duo.id];
  return duo;
}
