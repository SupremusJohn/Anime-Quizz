// npm run verifier — contrôle les banques de questions (format, nombre par jour, doublons).
import fs from 'node:fs';
import path from 'node:path';
import { chargerBanques } from '../src/questions.js';

const config = JSON.parse(fs.readFileSync(process.env.EVENT_FILE || path.join('data', 'event.json'), 'utf-8'));
const banques = chargerBanques(config, path.join('data', 'questions'));
let problemes = banques.erreurs.length;
for (const e of banques.erreurs) console.log(`❌ ${e}`);

const vues = new Map();
for (const j of config.jours) {
  const m = banques.manche[j.jour] || [];
  const s = banques.imprevues[j.jour] || [];
  const ok = m.length >= config.questionsParManche && s.length >= config.imprevues.parJour;
  if (!ok) problemes++;
  console.log(`${ok ? '✅' : '⚠️'} Jour ${j.jour} (${j.theme}, niveau ${j.niveau}) : ${m.length} questions de manche (min. ${config.questionsParManche}), ${s.length} surprises (min. ${config.imprevues.parJour})`);
  for (const q of [...m, ...s]) {
    const cle = q.q.toLowerCase();
    if (vues.has(cle)) { console.log(`⚠️ Doublon : « ${q.q} » (${vues.get(cle)} et ${q.id})`); problemes++; } else vues.set(cle, q.id);
  }
}
console.log(problemes ? `\n${problemes} point(s) à corriger.` : '\nTout est bon ✅');
process.exit(problemes ? 1 : 0);
