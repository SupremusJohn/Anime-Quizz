// src/storage.js — État persistant du quiz (scores, duos, planning). Trois variantes :
//   StockageFichier   → data/etat.json (écriture atomique) — défaut, pour un disque durable (VPS, Termux…)
//   StockagePostgres  → une ligne JSON dans PostgreSQL — pour les hébergeurs à disque éphémère
//   StockageMemoire   → tests

import fs from 'node:fs';
import path from 'node:path';

export function etatParDefaut() {
  return {
    version: 1,
    groupe: null,          // JID du groupe de l'événement (fixé par « -quiz activer »)
    actif: false,          // événement activé ?
    auto: true,            // manches et questions surprises automatiques ?
    admins: [],            // admins du quiz ajoutés par « -quiz admin @x » : { id, pn, nom }
    termine: false,        // classement final déjà publié ?
    joueurs: {},           // id → { id, nom, pn, points, victoires, parJour }
    duos: {},              // id → { id, membres: [idA, idB], cree }
    invitations: {},       // idInvité → { de, ts }
    evenements: [],        // journal des points : { ts, id, pts, type, jour, qid }
    jours: {},             // jour → { rappelEnvoye, mancheCommencee, mancheFaite, manquee, interrompue, imprevues: [{ ts, statut }] }
    questionsUtilisees: [],
  };
}

class StockageBase {
  constructor() {
    this.etat = etatParDefaut();
    this._timer = null;
    this._ecriture = Promise.resolve();
  }

  /** Planifie une écriture (regroupe les appels rapprochés). */
  sauver() {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.vider().catch(() => {});
    }, 300);
    this._timer.unref?.();
  }

  /** Écrit maintenant. Les écritures sont sérialisées. */
  vider() {
    const json = JSON.stringify(this.etat);
    this._ecriture = this._ecriture
      .then(() => this._ecrire(json))
      .catch((err) => console.error('❌ [Stockage] écriture impossible :', err?.message || err));
    return this._ecriture;
  }

  async fermer() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    await this.vider();
  }

  _fusionner(json) {
    this.etat = Object.assign(etatParDefaut(), JSON.parse(json));
  }
}

export class StockageMemoire extends StockageBase {
  async charger() {}
  async _ecrire() {}
}

export class StockageFichier extends StockageBase {
  constructor(chemin) { super(); this.chemin = chemin; }

  async charger() {
    if (fs.existsSync(this.chemin)) this._fusionner(fs.readFileSync(this.chemin, 'utf-8'));
  }

  async _ecrire(json) {
    fs.mkdirSync(path.dirname(this.chemin), { recursive: true });
    const tmp = `${this.chemin}.tmp`;
    fs.writeFileSync(tmp, json);
    fs.renameSync(tmp, this.chemin);
  }
}

export class StockagePostgres extends StockageBase {
  constructor(pool, cle = 'principal') { super(); this.pool = pool; this.cle = cle; }

  async charger() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS quiz_etat (
      cle text PRIMARY KEY, donnees text NOT NULL, maj timestamptz NOT NULL DEFAULT NOW())`);
    const r = await this.pool.query('SELECT donnees FROM quiz_etat WHERE cle = $1', [this.cle]);
    if (r.rows.length) this._fusionner(r.rows[0].donnees);
  }

  async _ecrire(json) {
    await this.pool.query(
      `INSERT INTO quiz_etat (cle, donnees, maj) VALUES ($1, $2, NOW())
       ON CONFLICT (cle) DO UPDATE SET donnees = EXCLUDED.donnees, maj = NOW()`,
      [this.cle, json]);
  }
}
