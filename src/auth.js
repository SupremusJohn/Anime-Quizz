// src/auth.js — Session WhatsApp (identifiants + clés de chiffrement).
//   • sans base de données : fichiers dans AUTH_DIR (useMultiFileAuthState de Baileys) ;
//   • avec PostgreSQL : tout en mémoire, synchronisé en base toutes les 15 s et à l'arrêt
//     (même principe que l'authState de Supremus-MD, qui tourne déjà en production).

import { initAuthCreds, BufferJSON, useMultiFileAuthState } from 'baileys';

export async function creerEtatAuth({ dossier, pool }) {
  if (!pool) return useMultiFileAuthState(dossier);
  return usePostgresAuthState(pool);
}

async function usePostgresAuthState(pool, { periodeFlushMs = 15_000 } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS quiz_wa_auth (
    cle text PRIMARY KEY, valeur text NOT NULL)`);

  const cache = new Map();          // cle → valeur déjà décodée
  const aEcrire = new Map();        // cle → JSON à écrire
  const aSupprimer = new Set();

  const lignes = await pool.query('SELECT cle, valeur FROM quiz_wa_auth');
  for (const l of lignes.rows) {
    try { cache.set(l.cle, JSON.parse(l.valeur, BufferJSON.reviver)); }
    catch (err) { console.error(`❌ [Auth] clé illisible « ${l.cle} » :`, err.message); }
  }
  console.log(`📥 [Auth] ${lignes.rows.length} clé(s) chargée(s)`);

  async function flush() {
    if (!aEcrire.size && !aSupprimer.size) return;
    const ecritures = [...aEcrire.entries()];
    const suppressions = [...aSupprimer];
    aEcrire.clear(); aSupprimer.clear();
    try {
      for (const [cle, valeur] of ecritures) {
        await pool.query(
          `INSERT INTO quiz_wa_auth (cle, valeur) VALUES ($1, $2)
           ON CONFLICT (cle) DO UPDATE SET valeur = EXCLUDED.valeur`, [cle, valeur]);
      }
      if (suppressions.length) await pool.query('DELETE FROM quiz_wa_auth WHERE cle = ANY($1)', [suppressions]);
    } catch (err) {
      console.error('❌ [Auth] synchronisation impossible, nouvel essai au prochain cycle :', err.message);
      for (const [cle, valeur] of ecritures) if (!aEcrire.has(cle)) aEcrire.set(cle, valeur);
      for (const cle of suppressions) aSupprimer.add(cle);
    }
  }

  const minuteur = setInterval(() => flush(), periodeFlushMs);
  minuteur.unref?.();

  const creds = cache.get('creds') || initAuthCreds();
  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const res = {};
        for (const id of ids) {
          const v = cache.get(`${type}--${id}`);
          if (v !== null && v !== undefined) res[id] = v;
        }
        return res;
      },
      set: async (data) => {
        for (const [type, entrees] of Object.entries(data)) {
          for (const [id, valeur] of Object.entries(entrees)) {
            const cle = `${type}--${id}`;
            if (valeur != null) {
              cache.set(cle, valeur);
              aEcrire.set(cle, JSON.stringify(valeur, BufferJSON.replacer));
              aSupprimer.delete(cle);
            } else {
              cache.delete(cle);
              aEcrire.delete(cle);
              aSupprimer.add(cle);
            }
          }
        }
      },
    },
  };

  return {
    state,
    saveCreds: async () => {
      cache.set('creds', state.creds);
      aEcrire.set('creds', JSON.stringify(state.creds, BufferJSON.replacer));
      aSupprimer.delete('creds');
    },
    flush,
  };
}
