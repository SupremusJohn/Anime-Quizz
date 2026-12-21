// src/engine.js — Moteur du quiz : manches, questions surprises, planificateur, scores, classements.
// Indépendant de WhatsApp : tout passe par `transport.send(jid, texte, mentions)` (voir index.js), ce qui permet
// de tester le moteur avec de faux messages (test/).

import { estBonneReponse } from './matcher.js';
import * as T from './textes.js';
import { duoDe, pointsDuo } from './duos.js';

const MIN = 60_000;
const HEURE = 3_600_000;
const JOUR = 86_400_000;
const hm = (s) => { const [h, m] = String(s).split(':').map(Number); return (h * 60 + (m || 0)) * MIN; };

const comparer = (a, b) => b.points - a.points || b.victoires - a.victoires || String(a.nom).localeCompare(String(b.nom));

export class MoteurQuiz {
  constructor({ store, transport, config, banques, horloge, hasard, log } = {}) {
    this.store = store;
    this.transport = transport;
    this.cfg = config;
    this.banques = banques;
    this.horloge = horloge || { now: () => Date.now() };
    this.hasard = hasard || Math.random;
    this.log = log || console;
    this.partie = null;         // partie en cours (manche ou surprise)
    this._intervalle = null;
  }

  get etat() { return this.store.etat; }
  now() { return this.horloge.now(); }

  // ── Calendrier ────────────────────────────────────────────────────────────
  get nbJours() { return this.cfg.jours.length; }
  jourCfg(jour) { return this.cfg.jours.find((j) => j.jour === jour) || null; }
  points(niveau) { return this.cfg.pointsParNiveau[String(niveau)] ?? 5; }
  debutJourMs(jour) { return Date.parse(`${this.cfg.debut}T00:00:00Z`) - (this.cfg.decalageHeures || 0) * HEURE + (jour - 1) * JOUR; }
  heureMs(jour, hhmm) { return this.debutJourMs(jour) + hm(hhmm); }

  /** { jour, statut: 'avant' | 'en_cours' | 'fini' } pour l'instant donné. */
  jourActuel(ts = this.now()) {
    const premier = this.debutJourMs(1);
    if (ts < premier) return { jour: 0, statut: 'avant' };
    const idx = Math.floor((ts - premier) / JOUR) + 1;
    if (idx > this.nbJours) return { jour: this.nbJours, statut: 'fini' };
    return { jour: idx, statut: 'en_cours' };
  }

  jourEtat(jour) {
    const e = this.etat;
    e.jours[jour] ??= { rappelEnvoye: false, mancheCommencee: null, mancheFaite: false, manquee: false, interrompue: false };
    return e.jours[jour];
  }

  /** Calcule (une fois) les heures des questions surprises du jour : écarts croissants + petite gigue aléatoire. */
  planifierJour(jour) {
    const jr = this.jourEtat(jour);
    if (jr.imprevues) return jr;
    const c = this.cfg.imprevues;
    const base = this.debutJourMs(jour);
    const debut = base + hm(c.debut);
    const fin = base + hm(c.fin);
    let t = debut;
    let precedent = -Infinity;
    const slots = [];
    for (let i = 0; i < c.parJour; i++) {
      const gigue = (this.hasard() * 2 - 1) * (c.gigueMinutes || 0) * MIN;
      let ts = Math.round(Math.min(Math.max(t + gigue, debut), fin));
      ts = Math.max(ts, precedent + 10 * MIN);
      slots.push({ ts, statut: null });
      precedent = ts;
      t += c.ecartsMinutes[Math.min(i, c.ecartsMinutes.length - 1)] * MIN;
    }
    jr.imprevues = slots;
    this.store.sauver();
    return jr;
  }

  // ── Cycle de vie ──────────────────────────────────────────────────────────
  /** À appeler au démarrage : une manche « commencée mais jamais terminée » (crash, redémarrage) est marquée interrompue. */
  demarrer({ avecPlanificateur = true, periodeMs = 15_000 } = {}) {
    for (const jr of Object.values(this.etat.jours)) {
      if (jr.mancheCommencee && !jr.mancheFaite && !jr.interrompue) jr.interrompue = true;
    }
    this.store.sauver();
    if (avecPlanificateur && !this._intervalle) {
      this._intervalle = setInterval(() => this.tick().catch((e) => this.log.error('❌ [Planificateur]', e?.message || e)), periodeMs);
      this._intervalle.unref?.();
    }
  }

  arreterPlanificateur() {
    if (this._intervalle) clearInterval(this._intervalle);
    this._intervalle = null;
  }

  async envoyer(texte, mentions = [], jid = this.etat.groupe) {
    if (!jid) return;
    for (let essai = 0; essai < 2; essai++) {
      try { await this.transport.send(jid, texte, mentions); return; }
      catch (err) {
        if (essai === 1) this.log.error('❌ [Envoi] échec :', err?.message || err);
        else await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  // ── Planificateur ─────────────────────────────────────────────────────────
  async tick() {
    const e = this.etat;
    if (!e.actif || !e.auto || !e.groupe || this.partie) return;
    const now = this.now();
    const { jour, statut } = this.jourActuel(now);
    if (statut !== 'en_cours') return;
    const jr = this.planifierJour(jour);
    const heureManche = this.heureMs(jour, this.cfg.heureManche);

    // Rappel avant la manche
    const rappelMs = (this.cfg.rappelMinutes || 0) * MIN;
    if (rappelMs && !jr.rappelEnvoye && !jr.mancheCommencee && now >= heureManche - rappelMs && now < heureManche) {
      jr.rappelEnvoye = true;
      this.store.sauver();
      await this.envoyer(T.rappelManche({ jour, heure: this.cfg.heureManche, minutes: this.cfg.rappelMinutes }));
    }

    // Manche du soir
    if (!jr.mancheCommencee && now >= heureManche) {
      const retardMax = (this.cfg.toleranceManche?.retardMaxMinutes ?? 180) * MIN;
      if (now - heureManche <= retardMax) {
        const r = await this.lancerManche({ jour, auto: true });
        if (!r.ok) { jr.mancheCommencee = now; jr.interrompue = true; this.store.sauver(); this.log.error(`❌ Manche auto impossible : ${r.message}`); }
        return;
      }
      if (!jr.manquee) { jr.manquee = true; this.store.sauver(); this.log.warn(`⚠️ Manche du jour ${jour} manquée (bot hors ligne ?)`); }
    }

    // Questions surprises
    const retardMax = (this.cfg.imprevues.retardMaxMinutes ?? 20) * MIN;
    for (const slot of jr.imprevues) {
      if (slot.statut || now < slot.ts) continue;
      if (now - slot.ts > retardMax) { slot.statut = 'manquee'; this.store.sauver(); continue; }
      const mancheImminente = !jr.mancheCommencee && heureManche - now < 6 * MIN && heureManche - now > 0;
      if (mancheImminente) return;
      const r = await this.lancerImprevue({ jour, slot });
      if (!r.ok) { slot.statut = 'manquee'; this.store.sauver(); this.log.error(`❌ Surprise auto impossible : ${r.message}`); }
      return;
    }
  }

  // ── Sélection de questions ────────────────────────────────────────────────
  _melanger(tab) {
    const a = [...tab];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.hasard() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Questions jamais posées d'abord ; si la banque est épuisée, on reprend les déjà posées. */
  _choisir(banque, nb, test) {
    const utilisees = new Set(test ? [] : this.etat.questionsUtilisees);
    const neuves = banque.filter((q) => !utilisees.has(q.id));
    const vieilles = banque.filter((q) => utilisees.has(q.id));
    const ordre = this.cfg.melangerQuestions === false ? neuves : this._melanger(neuves);
    return [...ordre, ...this._melanger(vieilles)].slice(0, nb);
  }

  _marquerUtilisee(partie, q) {
    if (partie.test) return;
    const u = this.etat.questionsUtilisees;
    if (!u.includes(q.id)) u.push(q.id);
  }

  // ── Lancement des parties ─────────────────────────────────────────────────
  async lancerManche({ jour, test = false, auto = false } = {}) {
    const e = this.etat;
    if (!e.groupe) return { ok: false, message: "Aucun groupe d'événement : fais d'abord *quiz activer* dans le groupe." };
    if (this.partie) return { ok: false, message: 'Une partie est déjà en cours (*quiz stop* pour l\'arrêter).' };
    const jc = this.jourCfg(jour);
    if (!jc) return { ok: false, message: `Jour inconnu : choisis entre 1 et ${this.nbJours}.` };
    const banque = this.banques.manche[jour] || [];
    if (!banque.length) return { ok: false, message: `Aucune question pour le jour ${jour}.` };

    const nb = test ? Math.min(3, this.cfg.questionsParManche) : this.cfg.questionsParManche;
    const partie = {
      type: 'manche', jour, jc, niveau: jc.niveau, points: this.points(jc.niveau), test, auto,
      questions: this._choisir(banque, nb, test), secondes: this.cfg.secondesManche,
      scores: {}, noms: {}, stop: false, courante: null,
    };
    this.partie = partie;
    if (!test) {
      const jr = this.jourEtat(jour);
      jr.mancheCommencee = this.now();
      jr.interrompue = false;
      this.store.sauver();
    }
    partie.fin = this._jouerManche(partie)
      .catch((err) => this.log.error('❌ [Manche]', err?.stack || err))
      .finally(() => { if (this.partie === partie) this.partie = null; });
    return { ok: true, message: `Manche du jour ${jour}${test ? ' (test)' : ''} lancée.`, partie };
  }

  async lancerImprevue({ jour, test = false, slot = null } = {}) {
    const e = this.etat;
    if (!e.groupe) return { ok: false, message: "Aucun groupe d'événement : fais d'abord *quiz activer* dans le groupe." };
    if (this.partie) return { ok: false, message: 'Une partie est déjà en cours (*quiz stop* pour l\'arrêter).' };
    const jc = this.jourCfg(jour);
    if (!jc) return { ok: false, message: `Jour inconnu : choisis entre 1 et ${this.nbJours}.` };
    const banque = (this.banques.imprevues[jour] || []).length ? this.banques.imprevues[jour] : (this.banques.manche[jour] || []);
    if (!banque.length) return { ok: false, message: `Aucune question pour le jour ${jour}.` };

    if (slot) { slot.statut = 'faite'; this.store.sauver(); }
    const partie = {
      type: 'imprevue', jour, jc, niveau: jc.niveau, points: this.points(jc.niveau), test,
      questions: this._choisir(banque, 1, test), secondes: this.cfg.secondesImprevue,
      scores: {}, noms: {}, stop: false, courante: null,
    };
    this.partie = partie;
    partie.fin = this._jouerImprevue(partie)
      .catch((err) => this.log.error('❌ [Surprise]', err?.stack || err))
      .finally(() => { if (this.partie === partie) this.partie = null; });
    return { ok: true, message: `Question surprise${test ? ' (test)' : ''} lancée.`, partie };
  }

  /** Interrompt la partie en cours. Retourne false s'il n'y en avait pas. */
  async arreter() {
    const p = this.partie;
    if (!p) return false;
    p.stop = true;
    clearTimeout(p.pauseTimer);
    p.pauseResolve?.();
    const c = p.courante;
    if (c) { c.ouverte = false; clearTimeout(c.timer); c.resolve?.(); }
    if (p.type === 'manche' && !p.test) {
      const jr = this.jourEtat(p.jour);
      jr.interrompue = true;
      this.store.sauver();
    }
    await p.fin;
    await this.envoyer('🛑 Partie interrompue par un admin.');
    return true;
  }

  // ── Déroulement ───────────────────────────────────────────────────────────
  _pause(ms, partie) {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      partie.pauseTimer = t;
      partie.pauseResolve = resolve;
    });
  }

  async _jouerManche(partie) {
    const total = partie.questions.length;
    await this.envoyer(T.introManche({
      cfg: this.cfg, jourCfg: partie.jc, jour: partie.jour, nbJours: this.nbJours,
      nbQuestions: total, secondes: partie.secondes, points: partie.points, test: partie.test,
      tous: this.cfg.pointsATousManche !== false,
    }));
    await this._pause(this.cfg.delaiAvantPremiereSecondes * 1000, partie);
    for (let i = 0; i < total && !partie.stop; i++) {
      await this._poser(partie, partie.questions[i], i + 1, total);
      if (partie.stop) break;
      if (i < total - 1) await this._pause(this.cfg.pauseEntreQuestionsSecondes * 1000, partie);
    }
    if (partie.stop) return;

    let suite = '';
    if (!partie.test) {
      const jr = this.jourEtat(partie.jour);
      jr.mancheFaite = true;
      jr.interrompue = false;
      this.store.sauver();
      suite = partie.jour < this.nbJours
        ? `📊 Classement : *-classement* • Prochaine manche demain à ${this.cfg.heureManche} 🔥`
        : '📊 Le classement final arrive…';
    }
    await this.envoyer(T.finManche({ jour: partie.jour, scores: partie.scores, noms: partie.noms, test: partie.test, suite }),
      []);
    if (!partie.test && partie.jour === this.nbJours) {
      await this.classementFinal();
    }
  }

  async _jouerImprevue(partie) {
    await this._poser(partie, partie.questions[0], null, 1);
  }

  /** Pose une question et attend qu'elle soit résolue (bonne réponse, temps écoulé ou arrêt). */
  _poser(partie, q, numero, total) {
    return new Promise((resolve) => {
      // Manche : tous ceux qui répondent juste avant la fin du compte à rebours marquent (réglage pointsATousManche).
      // Question surprise : seul le plus rapide marque, la question se ferme alors immédiatement.
      const mode = partie.type === 'manche' && this.cfg.pointsATousManche !== false ? 'tous' : 'premier';
      const courante = { q, ouverte: false, timer: null, resolve, mode, gagnants: [] };
      partie.courante = courante;
      this._marquerUtilisee(partie, q);
      this.store.sauver();
      const texte = partie.type === 'imprevue'
        ? T.questionSurprise({ points: partie.points, q: q.q, secondes: partie.secondes, test: partie.test })
        : T.questionManche({ numero, total, points: partie.points, q: q.q, secondes: partie.secondes });
      this.envoyer(texte).then(() => {
        if (partie.stop) return resolve();
        courante.ouverte = true;
        courante.timer = setTimeout(() => this._expirer(partie, courante), partie.secondes * 1000);
      });
    });
  }

  async _expirer(partie, courante) {
    if (!courante.ouverte) return;
    courante.ouverte = false;
    if (courante.mode === 'tous' && courante.gagnants.length) {
      const ids = courante.gagnants.map((g) => g.id);
      await this.envoyer(T.bravoTous({ ids, points: partie.points, reponse: courante.q.reponses[0], test: partie.test }), ids);
    } else {
      await this.envoyer(T.tempsEcoule(courante.q.reponses[0]));
    }
    courante.resolve();
  }

  /** Comptabilise une bonne réponse dans la partie (et dans le classement hors mode test). */
  _compter(partie, courante, id, nom, pn) {
    partie.scores[id] = (partie.scores[id] || 0) + partie.points;
    partie.noms[id] = nom || partie.noms[id] || '';
    if (!partie.test) this._crediter(id, nom, pn, partie.points, { type: partie.type, jour: partie.jour, qid: courante.q.id });
  }

  /**
   * Appelé pour chaque message (non-commande) du groupe : est-ce la bonne réponse à la question ouverte ?
   * Le premier message correct gagne : la question est fermée AVANT tout `await`, donc deux réponses quasi
   * simultanées ne peuvent pas être comptées toutes les deux.
   */
  async surMessage({ chat, expediteurId, nom, pn, texte, cle }) {
    const p = this.partie;
    const c = p?.courante;
    if (!p || !c?.ouverte || chat !== this.etat.groupe) return false;
    if (c.mode === 'tous' && c.gagnants.some((g) => g.id === expediteurId)) return false; // déjà compté pour cette question
    if (!estBonneReponse(texte, c.q.reponses)) return false;

    if (c.mode === 'tous') {
      // La question reste ouverte jusqu'à la fin du compte à rebours ; chaque joueur ne marque qu'une fois.
      c.gagnants.push({ id: expediteurId, nom: nom || '' });
      this._compter(p, c, expediteurId, nom, pn);
      if (cle) { try { await this.transport.reagir?.(chat, cle, '✅'); } catch { /* la réaction n'est qu'un confort */ } }
      return true;
    }

    c.ouverte = false;
    clearTimeout(c.timer);
    this._compter(p, c, expediteurId, nom, pn);

    await this.envoyer(T.bonneReponse({ id: expediteurId, points: p.points, reponse: c.q.reponses[0], test: p.test }), [expediteurId]);
    c.resolve();
    return true;
  }

  _crediter(id, nom, pn, pts, meta) {
    const e = this.etat;
    const j = (e.joueurs[id] ??= { id, nom: '', pn: null, points: 0, victoires: 0, parJour: {} });
    if (nom) j.nom = nom;
    if (pn) j.pn = pn;
    j.points += pts;
    j.victoires += 1;
    j.parJour[meta.jour] = (j.parJour[meta.jour] || 0) + pts;
    e.evenements.push({ ts: this.now(), id, pts, type: meta.type, jour: meta.jour, qid: meta.qid });
    if (e.evenements.length > 20_000) e.evenements.splice(0, e.evenements.length - 20_000);
    this.store.sauver();
  }

  /** Crée la fiche d'un joueur (0 point) pour pouvoir afficher son nom dans les duos. */
  assurerJoueur(id, nom, pn) {
    const j = (this.etat.joueurs[id] ??= { id, nom: '', pn: null, points: 0, victoires: 0, parJour: {} });
    if (nom) j.nom = nom;
    if (pn) j.pn = pn;
    this.store.sauver();
    return j;
  }

  // ── Classements ───────────────────────────────────────────────────────────
  classementSolo() {
    return Object.values(this.etat.joueurs).filter((j) => j.points > 0).sort(comparer)
      .map((j, i) => ({ rang: i + 1, ...j, nom: T.nomAffiche(j, j.id) }));
  }

  classementDuo() {
    const e = this.etat;
    return Object.values(e.duos)
      .map((d) => ({
        id: d.id, membres: d.membres, points: pointsDuo(e, d),
        victoires: d.membres.reduce((s, m) => s + (e.joueurs[m]?.victoires || 0), 0),
        noms: d.membres.map((m) => T.nomAffiche(e.joueurs[m], m)),
      }))
      .filter((d) => d.points > 0)
      .sort((a, b) => b.points - a.points || b.victoires - a.victoires)
      .map((d, i) => ({ rang: i + 1, ...d }));
  }

  lignesSolo(n = 10) {
    return this.classementSolo().slice(0, n).map((j, i) => T.ligneSolo(i, j.nom, j.points, j.victoires));
  }

  lignesDuo(n = 10) {
    return this.classementDuo().slice(0, n).map((d, i) => T.ligneDuo(i, d.noms, d.points));
  }

  async classementFinal() {
    this.etat.termine = true;
    this.store.sauver();
    await this.envoyer(T.classementFinal({ solo: this.lignesSolo(10), duos: this.lignesDuo(5) }));
  }

  exporterCSV() {
    const esc = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const ligne = (...c) => c.map(esc).join(';');
    const solo = [ligne('Rang', 'Nom', 'Numéro', 'Points', 'Victoires')];
    for (const j of this.classementSolo()) solo.push(ligne(j.rang, j.nom, T.userPart(j.pn || j.id), j.points, j.victoires));
    const duo = [ligne('Rang', 'Joueur 1', 'Joueur 2', 'Points du duo')];
    for (const d of this.classementDuo()) duo.push(ligne(d.rang, d.noms[0], d.noms[1], d.points));
    return { solo: `\ufeff${solo.join('\n')}\n`, duo: `\ufeff${duo.join('\n')}\n` };
  }

  /** Rang solo et duo d'un joueur (null si pas classé). */
  rangDe(id) {
    const solo = this.classementSolo().find((j) => j.id === id) || null;
    const d = duoDe(this.etat, id);
    const duo = d ? (this.classementDuo().find((x) => x.id === d.id) || { rang: null, points: pointsDuo(this.etat, d), noms: [] }) : null;
    return { solo, duo, duoObjet: d };
  }

  // ── Administration ────────────────────────────────────────────────────────
  reinitialiser() {
    const e = this.etat;
    e.joueurs = {}; e.duos = {}; e.invitations = {}; e.evenements = []; e.jours = {};
    e.questionsUtilisees = []; e.termine = false;
    this.store.sauver();
  }

  texteStatut() {
    const e = this.etat;
    const { jour, statut } = this.jourActuel();
    const l = [
      '🛠️ *État du quiz*',
      `• Événement : ${e.actif ? 'activé ✅' : 'en pause ⏸️'} • Automatique : ${e.auto ? 'oui' : 'non'}`,
      `• Groupe : ${e.groupe ? 'défini' : '⚠️ non défini (*quiz activer*)'}`,
      `• Partie en cours : ${this.partie ? `${this.partie.type === 'manche' ? 'manche' : 'surprise'} jour ${this.partie.jour}${this.partie.test ? ' (test)' : ''}` : 'aucune'}`,
      `• Joueurs classés : ${this.classementSolo().length} • Duos : ${Object.keys(e.duos).length}`,
    ];
    if (statut === 'avant') l.push(`• L'événement commence le ${this.cfg.debut}.`);
    else if (statut === 'fini' && e.termine) l.push('• Événement terminé.');
    else {
      const jr = this.planifierJour(jour);
      const heure = (ts) => new Date(ts + (this.cfg.decalageHeures || 0) * HEURE).toISOString().slice(11, 16);
      l.push(`• Jour ${jour}/${this.nbJours} — manche à ${this.cfg.heureManche} : ${jr.mancheFaite ? 'faite ✅' : jr.mancheCommencee ? 'interrompue ⚠️' : 'à venir'}`);
      l.push(`• Surprises du jour : ${jr.imprevues.map((s) => `${heure(s.ts)}${s.statut === 'faite' ? '✅' : s.statut === 'manquee' ? '✖️' : ''}`).join(' • ')}`);
    }
    return l.join('\n');
  }
}
