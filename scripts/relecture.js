// npm run relecture — génère RELECTURE_QUESTIONS.md : toutes les questions et réponses acceptées, jour par jour,
// pour que l'organisateur les relise avant l'événement (les corrections se font dans data/questions/*.txt).
import fs from 'node:fs';
import path from 'node:path';
import { chargerBanques } from '../src/questions.js';

const config = JSON.parse(fs.readFileSync(path.join('data', 'event.json'), 'utf-8'));
const banques = chargerBanques(config, path.join('data', 'questions'));
const pts = (n) => config.pointsParNiveau[String(n)] ?? 5;
const l = [`# Relecture des questions — ${config.nom}`, '',
  'Pour chaque question : la **réponse affichée** (en gras), puis les variantes acceptées.',
  'Corrige dans `data/questions/<fichier>.txt` (format : `question => réponse / variante / variante`).', ''];
for (const j of config.jours) {
  l.push(`## Jour ${j.jour} — ${j.theme}, niveau ${j.niveau} (+${pts(j.niveau)} pts)`, '', '### Manche du soir', '');
  (banques.manche[j.jour] || []).forEach((q, i) => l.push(`${i + 1}. ${q.q}  \n   → **${q.reponses[0]}**${q.reponses.length > 1 ? ` _(aussi : ${q.reponses.slice(1).join(' / ')})_` : ''}`));
  l.push('', '### Questions surprises', '');
  (banques.imprevues[j.jour] || []).forEach((q, i) => l.push(`${i + 1}. ${q.q}  \n   → **${q.reponses[0]}**${q.reponses.length > 1 ? ` _(aussi : ${q.reponses.slice(1).join(' / ')})_` : ''}`));
  l.push('');
}
fs.writeFileSync('RELECTURE_QUESTIONS.md', l.join('\n'));
console.log('✅ RELECTURE_QUESTIONS.md généré');
