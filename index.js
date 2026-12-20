// index.js — Bot WhatsApp de quiz « Anime News » (Baileys 7.2.4).
// La logique du jeu est dans src/ (testable sans WhatsApp) ; ce fichier ne fait que relier WhatsApp au moteur.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, { Browsers, DisconnectReason, fetchLatestBaileysVersion, jidNormalizedUser } from 'baileys';

import { creerEtatAuth } from './src/auth.js';
import { StockageFichier, StockagePostgres } from './src/storage.js';
import { chargerBanques } from './src/questions.js';
import { MoteurQuiz } from './src/engine.js';
import { executerCommande } from './src/commandes.js';
import {
  extraireTexte, extraireMentions, extraireCite, identiteExpediteur, estAdminOuProprietaire, userPart,
} from './src/whatsapp-utils.js';

try { process.loadEnvFile('.env'); } catch { /* pas de fichier .env : variables d'environnement de l'hébergeur */ }

const PREFIX = process.env.PREFIX || '-';
const PAIRING_NUMBER = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
const PROPRIETAIRES = (process.env.PROPRIETAIRES || '').split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean);
const AUTH_DIR = process.env.AUTH_DIR || './auth';
const DATA_DIR = process.env.DATA_DIR || './data';
const BOUTONS = String(process.env.BOUTONS || 'yes').toLowerCase() !== 'no';

// ── Configuration, stockage, questions ───────────────────────────────────────
const config = JSON.parse(fs.readFileSync(process.env.EVENT_FILE || path.join('data', 'event.json'), 'utf-8'));

let pool = null;
if (process.env.DATABASE_URL) {
  const { default: pg } = await import('pg');
  pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'no' ? false : { rejectUnauthorized: false },
    max: 3,
  });
}
console.log(PAIRING_NUMBER
  ? `🔗 Mode de connexion : code de pairage (numéro ${PAIRING_NUMBER})`
  : '📱 Mode de connexion : QR code — PAIRING_NUMBER est vide. Pour utiliser le code de pairage, définis la variable PAIRING_NUMBER (numéro du bot, avec indicatif, sans +) : dans .env en local, ou dans les variables d\'environnement de l\'hébergeur (le fichier .env n\'est pas envoyé par Docker/Git).');
const store = pool ? new StockagePostgres(pool) : new StockageFichier(path.join(DATA_DIR, 'etat.json'));
await store.charger();
console.log(`💾 Stockage : ${pool ? 'PostgreSQL' : `fichier ${path.join(DATA_DIR, 'etat.json')}`}`);

const banques = chargerBanques(config, path.join('data', 'questions'));
for (const err of banques.erreurs) console.warn(`⚠️ [Questions] ${err}`);
console.log(`📚 Questions : ${Object.values(banques.manche).flat().length} de manche, ${Object.values(banques.imprevues).flat().length} surprises`);

// ── Connexion WhatsApp ───────────────────────────────────────────────────────
let sockCourant = null;
const idsEnvoyes = new Set(); // ids des messages envoyés par le bot (pour ignorer leur écho)
const memoriser = (r) => {
  const id = r?.key?.id;
  if (id) { idsEnvoyes.add(id); if (idsEnvoyes.size > 600) idsEnvoyes.delete(idsEnvoyes.values().next().value); }
  return r;
};

const transport = {
  async send(jid, texte, mentions = []) {
    if (!sockCourant) throw new Error('WhatsApp non connecté');
    memoriser(await sockCourant.sendMessage(jid, { text: texte, mentions }));
  },
};

const moteur = new MoteurQuiz({ store, transport, config, banques });
moteur.demarrer();

const metaCache = new Map(); // groupe → { meta, ts }
async function metaGroupe(sock, jid) {
  const c = metaCache.get(jid);
  if (c && Date.now() - c.ts < 60_000) return c.meta;
  const meta = await sock.groupMetadata(jid);
  metaCache.set(jid, { meta, ts: Date.now() });
  return meta;
}

async function verifierAdmin(sock, chat, estGroupe, ident) {
  try {
    const meta = estGroupe ? await metaGroupe(sock, chat) : null;
    return estAdminOuProprietaire({ meta, ids: ident.tous, proprietaires: PROPRIETAIRES });
  } catch (err) {
    console.warn('⚠️ Vérification admin impossible :', err?.message || err);
    return estAdminOuProprietaire({ meta: null, ids: ident.tous, proprietaires: PROPRIETAIRES });
  }
}

async function traiter(sock, msg, type) {
  if (!msg?.message) return;
  const chat = msg.key?.remoteJid;
  if (!chat || chat === 'status@broadcast' || chat.endsWith('@newsletter') || chat.endsWith('@broadcast')) return;
  if (type === 'append' && Date.now() / 1000 - Number(msg.messageTimestamp || 0) > 120) return; // rattrapage hors-ligne

  const deMoi = !!msg.key.fromMe;
  if (deMoi && idsEnvoyes.has(msg.key.id)) return; // écho d'un message du bot

  const texte = extraireTexte(msg.message).trim();
  if (!texte) return;
  const estGroupe = chat.endsWith('@g.us');

  // Le bot peut tourner sur le numéro de l'organisateur : ses propres messages tapés à la main comptent comme
  // des commandes (admin d'office), mais jamais comme des réponses au quiz.
  const ident = deMoi
    ? (() => {
      const id = jidNormalizedUser(sockCourant?.user?.lid || sockCourant?.user?.id || '');
      const pn = jidNormalizedUser(sockCourant?.user?.id || '');
      return { id, pn, tous: [id, pn].filter(Boolean), nom: sockCourant?.user?.name || '' };
    })()
    : identiteExpediteur(msg);

  if (!texte.startsWith(PREFIX)) {
    if (!deMoi && estGroupe) {
      await moteur.surMessage({ chat, expediteurId: ident.id, nom: ident.nom, pn: ident.pn, texte });
    }
    return;
  }

  const estAdmin = deMoi || await verifierAdmin(sock, chat, estGroupe, ident);
  const envoyer = (contenu, options) => sock.sendMessage(chat, contenu, options).then(memoriser);

  await executerCommande({
    texte, chat, estGroupe, expediteur: ident, estAdmin,
    mentions: extraireMentions(msg.message),
    citeId: extraireCite(msg.message),
    repondre: (t, mentions = []) => envoyer({ text: t, mentions }, { quoted: msg }),
    envoyerFichier: (nom, contenu, mimetype) => envoyer({ document: Buffer.from(contenu, 'utf-8'), mimetype, fileName: nom }),
    // Boutons Accepter/Refuser EN PLUS du texte (qui reste valable : « -duo oui »). Rien si BOUTONS=no ou en cas d'échec.
    proposerDuo: async () => {
      if (!BOUTONS) return;
      try {
        await envoyer({
          replyButtons: {
            body: 'Ton choix :',
            buttons: [{ id: `${PREFIX}duo oui`, text: 'Accepter' }, { id: `${PREFIX}duo non`, text: 'Refuser' }],
          },
        });
      } catch (err) { console.warn('⚠️ Boutons de duo non envoyés :', err?.message || err); }
    },
  }, moteur, { prefix: PREFIX });
}

let tentatives = 0;
let timerReconnexion = null;

// La session est créée UNE fois : lors d'une reconnexion on réutilise la même (sinon, avec PostgreSQL, on relirait
// la base et on perdrait les clés pas encore synchronisées).
const auth = await creerEtatAuth({ dossier: AUTH_DIR, pool });

async function connecter() {
  const { state, saveCreds } = auth;

  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); }
  catch (err) { console.warn('⚠️ Version WhatsApp Web introuvable, version par défaut de Baileys utilisée :', err?.message); }

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: process.env.LOG_LEVEL || 'silent' }),
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    ...(version ? { version } : {}),
    cachedGroupMetadata: async (jid) => { const c = metaCache.get(jid); return c && Date.now() - c.ts < 60_000 ? c.meta : undefined; },
  });
  sockCourant = sock;

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('groups.update', (ups) => { for (const g of ups || []) if (g?.id) metaCache.delete(g.id); });
  sock.ev.on('group-participants.update', (u) => { if (u?.id) metaCache.delete(u.id); });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const m of messages || []) {
      try { await traiter(sock, m, type); }
      catch (err) { console.error('❌ Erreur de traitement d\'un message :', err?.stack || err); }
    }
  });

  let codeDemande = false; // un seul code de pairage par socket (en redemander un invalide le précédent)
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && PAIRING_NUMBER && !sock.authState.creds.registered && !codeDemande) {
      // L'événement « qr » signifie que le socket est prêt : c'est le bon moment pour demander le code
      codeDemande = true;
      sock.requestPairingCode(PAIRING_NUMBER)
        .then((code) => console.log(`🔗 CODE DE PAIRAGE : ${code}\n   Sur le téléphone du bot : WhatsApp > Appareils connectés > Lier un appareil > Lier avec le numéro de téléphone.`))
        .catch((err) => { codeDemande = false; console.error('❌ Pairage impossible :', err?.message || err); });
    } else if (qr && !PAIRING_NUMBER) {
      console.log('📱 Scanne ce QR code avec WhatsApp > Appareils connectés :');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      tentatives = 0;
      console.log(`✅ Connecté (${userPart(sock.user?.id)})`);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log(`❌ Connexion fermée (code ${code ?? 'inconnu'})`);
      try { sock.ev.removeAllListeners(); } catch { /* ignore */ }
      if (code === DisconnectReason.loggedOut) {
        console.error('🚪 Session déconnectée depuis le téléphone : supprime le dossier auth/ (ou la table quiz_wa_auth) et ré-appaire le bot.');
        return;
      }
      if (code === DisconnectReason.connectionReplaced) console.error('⚠️ Session ouverte ailleurs (connexion remplacée) : une seule instance du bot doit tourner.');
      if (!timerReconnexion) {
        const attente = Math.min(5000 * 2 ** tentatives, 60_000);
        tentatives += 1;
        console.log(`🔁 Nouvelle tentative dans ${Math.round(attente / 1000)} s (tentative ${tentatives})`);
        timerReconnexion = setTimeout(() => { timerReconnexion = null; connecter().catch((e) => console.error('❌ Reconnexion :', e?.message || e)); }, attente);
      }
    }
  });
}

// ── Serveur « ok » facultatif (hébergeurs qui exigent un port ouvert) ─────────
if (process.env.PORT) {
  http.createServer((_, res) => { res.writeHead(200); res.end('ok'); }).listen(Number(process.env.PORT));
}

// ── Arrêt propre : on enregistre les scores avant de quitter ──────────────────
let arret = false;
async function arreter(signal) {
  if (arret) return;
  arret = true;
  console.log(`🛑 ${signal} : enregistrement de l'état…`);
  moteur.arreterPlanificateur();
  try { await store.fermer(); } catch { /* ignore */ }
  try { await auth.flush?.(); } catch { /* ignore */ }
  try { await pool?.end(); } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', () => arreter('SIGINT'));
process.on('SIGTERM', () => arreter('SIGTERM'));
process.on('unhandledRejection', (err) => console.error('❌ Promesse non gérée :', err?.stack || err));

await connecter();
