// src/matcher.js — Reconnaissance des réponses : accents, ponctuation, fautes légères, formules du type « c'est … ».

/** Minuscules, sans accents ni ponctuation, espaces simples. Les apostrophes sont conservées (c'est, l'échange). */
export function normaliser(texte) {
  return String(texte ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FORMULES = /^(?:(?:je (?:pense|crois|dis|propose|dirais|veux dire)(?: que)?|c ?'?est|cest|ce serait|ca serait|c'etait|la reponse est|reponse|peut etre|pour moi|euh|heu|hmm|alors|donc)\s+)+/;
const ARTICLES = /^(?:(?:l'|d'|de l'|de la |du |des |les |le |la |un |une )\s*)+/;

/** Retire les formules d'introduction (« je pense que », « c'est ») puis les articles de tête. */
function epurer(n) {
  let s = n.replace(FORMULES, '').trim();
  s = s.replace(ARTICLES, '').trim();
  return s;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cout = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cout);
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Le message `texte` est-il une bonne réponse ? `reponses` = toutes les formes acceptées.
 *  - égalité après normalisation (avec ou sans espaces : « volley ball » = « volleyball ») ;
 *  - réponse contenue dans un message COURT (≤ 6 mots) : « c'est Naruto je crois » ;
 *  - faute de frappe légère (1 lettre jusqu'à 8 caractères, 2 au-delà) — jamais pour les réponses numériques ;
 *  - les pavés (> 80 caractères) sont de la discussion, pas une réponse.
 */
export function estBonneReponse(texte, reponses) {
  const brut = normaliser(texte);
  if (!brut || brut.length > 80) return false;
  const n = epurer(brut);
  if (!n) return false;
  const mots = n.split(' ');
  const nCompact = n.replace(/ /g, '');

  for (const rep of reponses) {
    const r = epurer(normaliser(rep));
    if (!r) continue;
    if (n === r || nCompact === r.replace(/ /g, '')) return true;

    const numerique = !/[a-z]/.test(r);
    if (numerique) {
      if (mots.length <= 4 && ` ${n} `.includes(` ${r} `)) return true;
      continue;
    }
    if (r.length >= 3 && mots.length <= 6 && ` ${n} `.includes(` ${r} `)) return true;

    const tol = r.length <= 3 ? 0 : (r.length <= 8 ? 1 : 2);
    if (tol > 0 && Math.abs(n.length - r.length) <= tol && levenshtein(n, r) <= tol) return true;
    const rc = r.replace(/ /g, '');
    if (tol > 0 && Math.abs(nCompact.length - rc.length) <= tol && levenshtein(nCompact, rc) <= tol) return true;
  }
  return false;
}
