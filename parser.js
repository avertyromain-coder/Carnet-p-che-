// Analyse d'une phrase dictée en français. Fonctions pures, testables sous Node.
export const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`-]/g, ' ').replace(/\s+/g, ' ').trim();

const U = { zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16 };
const T = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, octante: 80, nonante: 90 };
const isNumWord = w => w in U || w in T || w === 'cent' || w === 'cents';
/** Remplace les nombres en lettres par des chiffres ("soixante douze" -> "72"). Les "un/une" isolés restent. */
export function wordsToNumbers(text) {
  const w = text.split(' '), out = [];
  for (let i = 0; i < w.length;) {
    if (!isNumWord(w[i])) { out.push(w[i++]); continue; }
    let j = i, total = 0;
    while (j < w.length && (isNumWord(w[j]) || (w[j] === 'et' && ['un', 'une', 'onze'].includes(w[j + 1])))) {
      const x = w[j];
      if (x === 'cent' || x === 'cents') total = (total || 1) * 100;
      else if ((x === 'vingt' || x === 'vingts') && total % 100 === 4) total += 76; // quatre-vingt
      else if (x in U) {
        // deux unités consécutives = deux nombres distincts
        const last = total % 10;
        if (j > i && w[j - 1] in U && !(w[j - 1] === 'dix' && U[x] >= 7) && last + U[x] !== 0) break;
        total += U[x];
      } else if (x in T) { if (total % 100) break; total += T[x]; }
      j++;
    }
    if (j === i + 1 && (w[i] === 'un' || w[i] === 'une') && !/^(metre|metres|kilo|kilos)$/.test(w[j] || '')) out.push(w[i]);
    else out.push(String(total));
    i = j;
  }
  return out.join(' ');
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function findName(text, list) {
  let best = null;
  for (const item of list) {
    for (const a of [item.name, ...(item.aliases || [])]) {
      const n = norm(a); if (!n) continue;
      const m = new RegExp(`(?:^| )(${esc(n)})(?:s)?(?= |$)`).exec(text);
      if (m && (!best || n.length > best.len)) best = { name: item.name, len: n.length, index: m.index, text: m[0] };
    }
  }
  return best;
}
const cut = (text, m) => (text.slice(0, m.index) + ' | ' + text.slice(m.index + (m.text ?? m[0]).length)).replace(/ +/g, ' ');

const BAITS = ['ver de terre', 'ver de vase', 'vers', 'ver', 'asticots', 'asticot', 'mais', 'bouillette', 'pellet', 'pain', 'pate', 'vairon', 'gardon mort', 'vif', 'teigne', 'porte bois', 'sauterelle', 'mouche', 'nymphe', 'shad', 'grub', 'virgule', 'creature', 'mepps'];

export function parseCatch(input, species, techniques) {
  const original = (input || '').trim();
  let t = norm(original.replace(/(\d)[,.](\d)/g, '$1dec$2').replace(/[,.;:!?]/g, ' , '));
  t = wordsToNumbers(t).replace(/(\d)dec(\d)/g, '$1.$2');
  const r = { species: null, size: null, weight: null, technique: null, lure: '', result: null, comment: '', raw: original };
  let m;
  // Commentaire explicite : tout ce qui suit
  m = /(?:^| )(commentaire|observations?|remarque|note) (.*)$/.exec(t);
  if (m) {
    const words = original.split(/(?:commentaire|observations?|remarque|note)\s*:?\s*/i);
    r.comment = (words.length > 1 ? words.slice(1).join(' ') : m[2]).replace(/[.\s]+$/, '');
    t = t.slice(0, m.index);
  }
  // Résultat
  const RES = [
    ['lost', /(?:^| )(decrochee?s?|s est decrochee?|casse)(?= |$)/],
    ['missed', /(?:^| )(ratee?s?|loupee?s?|manquee?s?|touche ratee?)(?= |$)/],
    ['released', /(?:^| )(remise? a l eau|remis(?:e)? (?:a|en) l? ?eau|relachee?s?|no kill|graciee?|remise?)(?= |$)/],
    ['kept', /(?:^| )(conservee?s?|gardee?s?|prelevee?s?)(?= |$)/]
  ];
  for (const [k, re] of RES) if ((m = re.exec(t))) { r.result = k; if (m[1] === 'casse') r.comment ||= 'casse'; t = cut(t, m); break; }
  // Poids
  if ((m = /(?:^| )(\d+(?:\.\d+)?) ?(?:kilos?|kg|kilogrammes?)(?: (?:et )?(\d{1,3})(?! ?(?:cm|centi))(?: ?grammes?)?)?(?= |$)/.exec(t))) {
    let kg = +m[1]; if (m[2]) kg += +m[2] / (m[2].length === 1 ? 10 : 1000);
    r.weight = Math.round(kg * 1000); t = cut(t, m);
  } else if ((m = /(?:^| )(\d+) ?(?:grammes?|gr|g)(?= |$)/.exec(t))) { r.weight = +m[1]; t = cut(t, m); }
  else if ((m = /(?:^| )(\d+) livres?(?= |$)/.exec(t))) { r.weight = +m[1] * 500; t = cut(t, m); }
  // Taille
  if ((m = /(?:^| )(\d) ?(?:metres?|m)(?: (?:et )?(\d{1,2}))?(?= |$)/.exec(t))) {
    r.size = +m[1] * 100 + (m[2] ? +m[2] * (m[2].length === 1 ? 10 : 1) : 0); t = cut(t, m);
  } else if ((m = /(?:^| )(?:taille )?(?:de )?(\d+(?:\.\d+)?) ?(?:centimetres?|centim|cm)(?= |$)/.exec(t)) || (m = /(?:^| )(?:taille|mesure|fait) (?:de )?(\d+(?:\.\d+)?)(?= |$)/.exec(t))) { r.size = +m[1]; t = cut(t, m); }
  // Leurre / appât explicite
  if ((m = /(?:^| )(?:leurre utilise|appat|avec(?: (?:un|une|du|de la|des|le|la))?) (?!souple|$|\|)([^,|]+)/.exec(t))) { r.lure = m[1].trim(); t = cut(t, m); }
  // Espèce (cherchée avant la technique ; "au vairon" reste une technique)
  const forSpecies = t.replace(/(?:^| )(?:au|a la) (vairon|ver|vif|mouche)(?: manie)?(?= |$)/g, x => ' '.repeat(x.length));
  const sp = findName(forSpecies, species);
  if (sp) { r.species = sp.name; t = cut(t, sp); }
  const te = findName(t, techniques);
  if (te) { r.technique = te.name; t = cut(t, te); }
  // Appât implicite
  if (!r.lure) {
    const hay = ' ' + norm(original) + ' ';
    const b = BAITS.find(b => hay.includes(' ' + b + ' '));
    if (b) { r.lure = b; t = t.replace(new RegExp(`(^| )${b}(?= |$)`), ' | '); }
  }
  // Taille sans unité : "brochet 72"
  if (r.size == null && r.species && (m = /(?:^| )(\d{1,3})(?= |$)/.exec(t)) && +m[1] >= 3 && +m[1] <= 280) { r.size = +m[1]; t = cut(t, m); }
  // Restes = observations
  if (!r.comment) {
    const FILL = /^(?:(?:et|de|d|du|des|un|une|le|la|les|l|au|aux|a|avec|j ai|pris|prise|nouvelle|nouveau|enregistrer|enregistre|fait|mesure|taille|poids|sur|en|il|elle|est|c est|puis|ai|pour|centimetres?) ?)+$/;
    const trimFill = s => s.replace(/^(?:(?:et|de|j ai|pris|puis|nouvelle prise|enregistrer une prise|enregistre une prise|prise|un|une) )+/, '').replace(/(?: (?:et|de|au|a|avec|un|une))+$/, '').trim();
    r.comment = t.split(/[|,]/).map(s => trimFill(s.trim())).filter(s => s.length > 2 && !FILL.test(s) && !/^(nouvelle prise|une prise|prise)$/.test(s)).join(', ');
  }
  return r;
}

/** Reconnaît les commandes vocales. */
export function parseCommand(input) {
  const t = norm(input).replace(/[.,!?]/g, '').trim();
  if (/^(demarrer?|demarre|commencer?|commence|nouvelle|debut(?: de)?|ouvrir|lancer?|lance) (?:une |la |ma )?(?:nouvelle )?session/.test(t)) return { cmd: 'start' };
  if (/^(terminer?|termine|arreter?|arrete|finir|finis|fin(?: de)?|clore|cloturer?|stop) (?:une |la |ma )?session/.test(t)) return { cmd: 'end' };
  if (/^(valider?|valide|validez|confirmer?|confirme|ok|c est bon|oui)$/.test(t)) return { cmd: 'validate' };
  if (/^(annuler?|annule|annulez|supprimer?|supprime|non efface|efface)(?: (?:la )?prise)?$/.test(t)) return { cmd: 'cancel' };
  const m = /^(?:enregistrer?|enregistre|nouvelle|ajouter?|ajoute|noter?|note) (?:une |la )?(?:nouvelle )?prise(.*)$/.exec(t) || /^nouvelle prise(.*)$/.exec(t);
  if (m) return { cmd: 'catch', rest: m[1].trim() };
  return null;
}
