// Tokenising, light stemming and sentence splitting shared by search and summaries.

export const STOPWORDS = new Set(`
a about above after again against all am an and any are aren't as at be because been before being below
between both but by can cannot could couldn't did didn't do does doesn't doing don't down during each few
for from further had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself
him himself his how how's i i'd i'll i'm i've if in into is isn't it it's its itself let's me more most
mustn't my myself no nor not of off on once only or other ought our ours ourselves out over own same shan't
she she'd she'll she's should shouldn't so some such than that that's the their theirs them themselves then
there there's these they they'd they'll they're they've this those through to too under until up very was
wasn't we we'd we'll we're we've were weren't what what's when when's where where's which while who who's
whom why why's with won't would wouldn't you you'd you'll you're you've your yours yourself yourselves
said say says upon one two also would shall may might must much many us yet ever never even though still
however thus therefore indeed quite rather well oh ah mr mrs miss ms dr sir st`.trim().split(/\s+/));

const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "sr", "jr", "prof", "capt", "col", "gen", "lt", "rev", "vs", "etc", "e.g", "i.e",
  "no", "mt", "fig", "vol", "ch", "p", "pp", "esq", "messrs", "mme", "mlle", "hon", "sgt", "cf", "ca"]);

const WORD_RE = /[\p{L}\p{N}\p{Mn}\p{Mc}]/u;
export const isWordChar = (c) => c !== undefined && WORD_RE.test(c);
const isUpper = (c) => c !== undefined && c !== c.toLowerCase() && c === c.toUpperCase();
const isLetter = (c) => c !== undefined && /\p{L}/u.test(c);
const isDigit = (c) => c !== undefined && /\p{Nd}/u.test(c);
const isSpace = (c) => c !== undefined && /\s/.test(c);
export { isUpper, isLetter, isDigit, isSpace };

/** Words with positions (apostrophes and inner hyphens kept). */
export function words(s) {
  const out = [];
  const n = s.length;
  let i = 0;
  while (i < n) {
    if (!isWordChar(s[i])) { i++; continue; }
    const st = i;
    while (i < n && (isWordChar(s[i]) || ((s[i] === "'" || s[i] === "’" || s[i] === "-") && i + 1 < n && isWordChar(s[i + 1])))) i++;
    out.push({ text: s.slice(st, i), start: st, end: i });
  }
  return out;
}

export function wordCount(s) {
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const w = isWordChar(s[i]) || (inWord && (s[i] === "'" || s[i] === "’" || s[i] === "-") && isWordChar(s[i + 1]));
    if (w && !inWord) n++;
    inWord = w;
  }
  return n;
}

export function normalise(w) {
  let x = w.toLowerCase().replace(/’/g, "'");
  if (x.endsWith("'s")) x = x.slice(0, -2);
  return x.replace(/^['-]+|['-]+$/g, "");
}

const IRREGULAR = Object.fromEntries(`
wrote:write written:write writes:write writing:write went:go gone:go goes:go came:come saw:see seen:see sees:see
took:take taken:take gave:give given:give told:tell knew:know known:know thought:think found:find left:leave
felt:feel met:meet ran:run spoke:speak spoken:speak began:begin begun:begin fell:fall fallen:fall brought:bring
bought:buy kept:keep held:hold stood:stand heard:hear made:make wore:wear worn:wear ate:eat eaten:eat fought:fight
lost:lose sent:send sat:sit became:become died:die dies:die dying:die lied:lie tied:tie won:win paid:pay laid:lay
hid:hide hidden:hide stole:steal stolen:steal broke:break broken:break chose:choose chosen:choose flew:fly
drove:drive driven:drive rode:ride ridden:ride sang:sing sung:sing swam:swim struck:strike taught:teach
caught:catch sought:seek sold:sell led:lead fled:flee meant:mean slept:sleep wept:weep built:build married:marry
children:child men:man women:woman feet:foot teeth:tooth mice:mouse`.trim().split(/\s+/).map((p) => p.split(":")));

const undouble = (s) => (s.length > 3 && s[s.length - 1] === s[s.length - 2] && !"lsz".includes(s[s.length - 1]) ? s.slice(0, -1) : s);

/** A deliberately small suffix stripper: good enough for matching, never surprising. */
export function stem(w) {
  const irr = IRREGULAR[w];
  if (irr) return irr;
  if (w.length <= 3 || !/^[a-z]+$/.test(w)) return w;
  const L = w.length;
  if (w.endsWith("ies") && L > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("sses")) return w.slice(0, -2);
  if (w.endsWith("ness") && L > 6) return w.slice(0, -4);
  if (w.endsWith("ing") && L > 5) return undouble(w.slice(0, -3));
  if (w.endsWith("edly") && L > 6) return w.slice(0, -4);
  if (w.endsWith("ed") && L > 4) return undouble(w.slice(0, -2));
  if (w.endsWith("ly") && L > 5) return w.slice(0, -2);
  if (w.endsWith("es") && L > 4 && ("sxz".includes(w[L - 3]) || w.endsWith("ches") || w.endsWith("shes"))) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

/** Normalised search terms: lowercase, no stopwords, light stemming. */
export function terms(s) {
  const out = [];
  for (const t of words(s)) {
    const w = normalise(t.text);
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    out.push(stem(w));
  }
  return out;
}

function isAbbreviation(s, dot) {
  let b = dot;
  while (b > 0 && (isLetter(s[b - 1]) || s[b - 1] === ".")) b--;
  const word = s.slice(b, dot).toLowerCase();
  if (word.length === 1 && isUpper(s[dot - 1])) return true; // initials: "J. K."
  return ABBREVIATIONS.has(word);
}

function trimmedRange(s, a, b) {
  let x = a, y = b;
  while (x < y && isSpace(s[x])) x++;
  while (y > x && isSpace(s[y - 1])) y--;
  return y > x ? [x, y] : null; // [start, end)
}

const ENDERS = ".!?…";
const CLOSERS = "\"'”’»)]";
const OPENERS = "\"'“‘«(—[";

/** Sentence ranges [start, end) in s; aware of honorifics, initials, ellipses and closing quotes. */
export function sentences(s) {
  const out = [];
  const n = s.length;
  let start = 0, i = 0;
  while (i < n) {
    const c = s[i];
    if (ENDERS.includes(c)) {
      let j = i + 1;
      while (j < n && ENDERS.includes(s[j])) j++;
      while (j < n && CLOSERS.includes(s[j])) j++;
      if (j >= n) break;
      if (isSpace(s[j])) {
        let k = j;
        while (k < n && isSpace(s[k])) k++;
        const next = k < n ? s[k] : " ";
        const startsNew = isUpper(next) || isDigit(next) || OPENERS.includes(next);
        if (startsNew && c === "." && isAbbreviation(s, i)) { i = j; continue; }
        if (startsNew || s.slice(j, k).includes("\n")) {
          const r = trimmedRange(s, start, j);
          if (r) out.push(r);
          start = k; i = k;
          continue;
        }
      }
      i = j;
      continue;
    }
    if (c === "\n" && i + 1 < n && s[i + 1] === "\n") { const r = trimmedRange(s, start, i); if (r) out.push(r); start = i + 1; }
    i++;
  }
  const r = trimmedRange(s, start, n);
  if (r) out.push(r);
  return out;
}

/** Fraction of the sentence inside quotation marks (dialogue). */
export function dialogueRatio(s) {
  let inside = false, count = 0, letters = 0;
  for (const c of s) {
    if (c === "“" || c === "”" || c === '"') { inside = c === "“" ? true : c === "”" ? false : !inside; continue; }
    if (isLetter(c)) { letters++; if (inside) count++; }
  }
  return letters === 0 ? 0 : count / letters;
}
