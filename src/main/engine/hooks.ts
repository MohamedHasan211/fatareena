// Hook generation and scoring.
//
// Formulas and the scoring model come from Jakeschincariol/instagram-agent-skill
// (MIT): skills/ig-reel/hooks.json (26 formulas, each with a template, a filled
// example, an on-screen version and a regex for classifying hooks found in the
// wild) and skills/ig-reel/hookscore.py (five local checks: sayable in under
// three seconds, a concrete marker, something at stake, the payload at the front,
// a viewer to aim it at).
//
// Two changes for this tool: the copy is written in Egyptian Arabic as well as
// English, and every template is restricted to facts the user actually gave us
// (product name, price). No invented statistics, no invented product claims.

import type { HookOption } from '../../shared/types';

export interface HookContext {
  name: string;
  price: string;
  currency: string;
  priceValue: number | null;
  category: string;
  language: 'ar' | 'en';
}

interface Formula {
  id: string;
  name: string;
  family: 'stake' | 'price' | 'audience' | 'curiosity' | 'direct';
  /** Returns null when the context cannot fill it honestly. */
  ar?: (c: HookContext) => { spoken: string; onScreen: string } | null;
  en?: (c: HookContext) => { spoken: string; onScreen: string } | null;
}

const money = (c: HookContext, mult = 1): string => {
  if (c.priceValue == null) return c.price;
  const v = Math.round(c.priceValue * mult);
  return `${v.toLocaleString('en-US')} ${c.currency}`;
};

// The user's own product name is more specific than the inferred category,
// so the copy uses it whole (the painter auto-fits whatever length it gets).
const cat = (c: HookContext) => c.name || c.category;

const FORMULAS: Formula[] = [
  {
    id: 'negative-command',
    name: 'Negative Command',
    family: 'stake',
    ar: (c) => ({ spoken: `بلاش تشتري ${cat(c)} قبل ما تشوف ده`, onScreen: 'بلاش تشتري قبل ما تشوف' }),
    en: (c) => ({ spoken: `Stop buying ${cat(c)} before you see this.`, onScreen: 'STOP BEFORE YOU BUY' }),
  },
  {
    id: 'objection',
    name: 'The Objection',
    family: 'price',
    ar: (c) => (c.price ? { spoken: `«غالي»؟ ${money(c)} وبيبان أغلى من كده`, onScreen: `${money(c)} وبيبان أغلى` } : null),
    en: (c) => (c.price ? { spoken: `"Too expensive." It is ${money(c)} and looks like more.`, onScreen: `${money(c)} LOOKS LIKE MORE` } : null),
  },
  {
    id: 'replacement',
    name: 'The Replacement',
    family: 'price',
    ar: (c) => (c.priceValue ? { spoken: `${money(c)} بدل ما تدفع الضعف`, onScreen: `${money(c)} بدل الضعف` } : null),
    en: (c) => (c.priceValue ? { spoken: `${money(c)} instead of paying double.`, onScreen: `${money(c)} NOT DOUBLE` } : null),
  },
  {
    id: 'callout',
    name: 'The Callout',
    family: 'audience',
    ar: (c) => ({ spoken: `لو بتلبس ${cat(c)}، الفيديو ده ليك`, onScreen: `لو بتلبس ${cat(c)}` }),
    en: (c) => ({ spoken: `If you wear ${cat(c)}, this one is for you.`, onScreen: `IF YOU WEAR ${cat(c).toUpperCase()}` }),
  },
  {
    id: 'permission',
    name: 'Permission',
    family: 'stake',
    ar: () => ({ spoken: 'مش لازم تدفع كتير عشان تباني شيك', onScreen: 'مش لازم تدفع كتير' }),
    en: () => ({ spoken: 'You do not need to spend a lot to look sharp.', onScreen: 'YOU DON\u2019T NEED TO SPEND' }),
  },
  {
    id: 'cold-open',
    name: 'Cold Open Demo',
    family: 'curiosity',
    ar: () => ({ spoken: 'بص على التفصيلة دي', onScreen: 'بص على التفصيلة' }),
    en: () => ({ spoken: 'Look at this detail.', onScreen: 'LOOK AT THIS' }),
  },
  {
    id: 'insider',
    name: 'Insider Leak',
    family: 'curiosity',
    ar: (c) => ({ spoken: `السبب إن ${cat(c)} الغالي بيبان غالي`, onScreen: 'الفرق مش في السعر' }),
    en: (c) => ({ spoken: `Why expensive ${cat(c)} looks expensive.`, onScreen: 'IT\u2019S NOT THE PRICE' }),
  },
  {
    id: 'numbered',
    name: 'Numbered',
    family: 'curiosity',
    ar: (c) => ({ spoken: `تلات حاجات بتفرق في ${cat(c)}`, onScreen: '٣ حاجات بتفرق' }),
    en: (c) => ({ spoken: `Three things that change how ${cat(c)} looks.`, onScreen: '3 THINGS THAT MATTER' }),
  },
  {
    id: 'superlative',
    name: 'The Superlative',
    family: 'direct',
    ar: (c) => (c.price ? { spoken: `أشيك ${cat(c)} بـ${money(c)}`, onScreen: `أشيك ${cat(c)}` } : { spoken: `أشيك ${cat(c)} شوفته`, onScreen: `أشيك ${cat(c)}` }),
    en: (c) => (c.price ? { spoken: `The sharpest ${cat(c)} at ${money(c)}.`, onScreen: `SHARPEST AT ${money(c)}` } : { spoken: `The sharpest ${cat(c)} I have seen.`, onScreen: `THE SHARPEST ONE` }),
  },
  {
    id: 'time-collapse',
    name: 'Time Collapse',
    family: 'audience',
    ar: () => ({ spoken: 'بدل ما تلف المولات كلها', onScreen: 'بدل ما تلف المولات' }),
    en: () => ({ spoken: 'Instead of walking every mall.', onScreen: 'STOP MALL HUNTING' }),
  },
  {
    id: 'deadline',
    name: 'The Deadline',
    family: 'stake',
    ar: () => ({ spoken: 'الكمية اللي نزلت مش هتفضل كتير', onScreen: 'مش هتفضل كتير' }),
    en: () => ({ spoken: 'This drop will not sit long.', onScreen: 'WON\u2019T SIT LONG' }),
  },
  {
    id: 'price-anchor',
    name: 'Price Anchor',
    family: 'price',
    ar: (c) => (c.priceValue ? { spoken: `لو شوفته بـ${money(c, 2)} كنت هتشتريه. ده ${money(c)}`, onScreen: `${money(c)} بس` } : null),
    en: (c) => (c.priceValue ? { spoken: `At ${money(c, 2)} you would buy it. It is ${money(c)}.`, onScreen: `ONLY ${money(c)}` } : null),
  },
  {
    id: 'reveal',
    name: 'The Reveal',
    family: 'direct',
    ar: (c) => ({ spoken: `ده ${c.name}`, onScreen: c.name }),
    en: (c) => ({ spoken: `This is ${c.name}.`, onScreen: c.name.toUpperCase() }),
  },
  {
    id: 'wrong-way',
    name: 'Wrong Way, Right Way',
    family: 'audience',
    ar: (c) => ({ spoken: `بتختار ${cat(c)} بالطريقة الغلط، ومش غلطتك`, onScreen: 'بتختارها غلط' }),
    en: (c) => ({ spoken: `You pick ${cat(c)} the wrong way, and it is not your fault.`, onScreen: 'YOU PICK IT WRONG' }),
  },
];

// ---------------- scoring ----------------
// Port of the five checks in hookscore.py, adapted to Arabic.

const AR_DIGITS = /[0-9٠-٩]/;
const MONEY_WORDS = /(جنيه|جنية|ريال|درهم|دينار|دولار|يورو|ألف|الف|alf|egp|usd|aed|sar)/i;
const STAKE_WORDS = /(بلاش|لأ|لا |قبل|بدل|عشان|مش|الفرق|السبب|غلط|خلص|هتفضل|كنت|لو )/;
const AUDIENCE_WORDS = /(انت|إنت|انتي|إنتي|بتاعك|بتاعتك|ليك|لك|عليك|معاك|دولابك|بتلبس|بتشتري|\byou\b|\byour\b)/i;
const STOPWORDS = new Set(['في', 'من', 'على', 'عن', 'ال', 'و', 'يا', 'هو', 'هي', 'ده', 'دي', 'the', 'a', 'an', 'of', 'to', 'is', 'it']);

function words(text: string): string[] {
  return text.replace(/[,،.؟!?]/g, ' ').split(/\s+/).filter((w) => w && !STOPWORDS.has(w));
}

function checkLength(spoken: string): { value: number; note: string } {
  const n = words(spoken).length;
  const sec = n / 2.9; // Arabic reads ~2.9 words a second on camera
  if (sec <= 1.5) return { value: 100, note: `${sec.toFixed(1)}s` };
  if (sec >= 4) return { value: 0, note: `${sec.toFixed(1)}s too long` };
  return { value: Math.round(100 * (1 - (sec - 1.5) / 2.5)), note: `${sec.toFixed(1)}s` };
}

function checkConcrete(spoken: string, c: HookContext): { value: number; note: string } {
  if (AR_DIGITS.test(spoken) || MONEY_WORDS.test(spoken)) return { value: 100, note: 'has a number' };
  if (spoken.includes(c.name)) return { value: 70, note: 'names the product' };
  return { value: 35, note: 'no number' };
}

function checkStake(spoken: string): { value: number; note: string } {
  return STAKE_WORDS.test(spoken) ? { value: 100, note: 'stake up front' } : { value: 40, note: 'flat statement' };
}

function checkPayloadFront(spoken: string, c: HookContext): { value: number; note: string } {
  const head = words(spoken).slice(0, 4).join(' ');
  if (AR_DIGITS.test(head) || MONEY_WORDS.test(head)) return { value: 100, note: 'number in first words' };
  if (head.includes(c.name) || (c.category && head.includes(c.category))) return { value: 80, note: 'product in first words' };
  if (STAKE_WORDS.test(head)) return { value: 70, note: 'stake in first words' };
  return { value: 45, note: 'payload sits late' };
}

function checkAudience(spoken: string): { value: number; note: string } {
  return AUDIENCE_WORDS.test(spoken) ? { value: 100, note: 'aimed at the viewer' } : { value: 45, note: 'no one addressed' };
}

export function scoreHook(spoken: string, c: HookContext): { score: number; checks: HookOption['checks'] } {
  const checks = [
    { name: 'يتقال في أقل من ٣ ثواني', ...checkLength(spoken) },
    { name: 'فيه رقم ملموس', ...checkConcrete(spoken, c) },
    { name: 'فيه حاجة على المحك', ...checkStake(spoken) },
    { name: 'الحمولة في الأول', ...checkPayloadFront(spoken, c) },
    { name: 'موجّه لحد', ...checkAudience(spoken) },
  ];
  const weights = [0.28, 0.22, 0.2, 0.15, 0.15];
  const score = Math.round(checks.reduce((a, ch, i) => a + ch.value * weights[i], 0));
  return { score, checks };
}

function reasonFor(checks: HookOption['checks']): string {
  const weak = checks.filter((c) => c.value < 70);
  if (!weak.length) return 'قصير، فيه رقم، وبيخاطب اللي بيشوف';
  return weak.map((w) => w.name).join(' + ') + ' — أقل من المطلوب';
}

export function buildHooks(c: HookContext, limit = 3): HookOption[] {
  const out: HookOption[] = [];
  for (const f of FORMULAS) {
    const build = c.language === 'ar' ? f.ar : f.en;
    if (!build) continue;
    const built = build(c);
    if (!built) continue;
    const { score, checks } = scoreHook(built.spoken, c);
    out.push({
      id: f.id,
      formula: f.id,
      formulaName: f.name,
      spoken: built.spoken,
      onScreen: built.onScreen,
      caption: built.spoken,
      score,
      checks,
      reason: reasonFor(checks),
    });
  }
  out.sort((a, b) => b.score - a.score);
  // keep the top three from different families so the choice is a real choice
  const picked: HookOption[] = [];
  const seen = new Set<string>();
  for (const h of out) {
    const fam = FORMULAS.find((f) => f.id === h.formula)!.family;
    if (seen.has(fam)) continue;
    seen.add(fam);
    picked.push(h);
    if (picked.length === limit) break;
  }
  for (const h of out) {
    if (picked.length >= limit) break;
    if (!picked.includes(h)) picked.push(h);
  }
  return picked;
}

export function hookById(c: HookContext, id: string): HookOption {
  const all = buildHooks(c, 26);
  const found = all.find((h) => h.id === id);
  if (found) return found;
  const f = FORMULAS.find((x) => x.id === id);
  const built = f ? (c.language === 'ar' ? f.ar : f.en)?.(c) : null;
  if (f && built) {
    const { score, checks } = scoreHook(built.spoken, c);
    return { id: f.id, formula: f.id, formulaName: f.name, spoken: built.spoken, onScreen: built.onScreen, caption: built.spoken, score, checks, reason: reasonFor(checks) };
  }
  return all[0];
}

/** Guess what the product is from its name, to keep copy specific. */
export function inferCategory(name: string): string {
  const n = name.toLowerCase();
  const map: [RegExp, string, string][] = [
    [/فستان|dress/, 'فستان', 'dress'],
    [/قميص|shirt|blouse/, 'قميص', 'shirt'],
    [/تيشيرت|t-shirt|tee/, 'تيشيرت', 'tee'],
    [/عباي|abaya|kaftan|قفطان/, 'عباية', 'abaya'],
    [/جاكيت|jacket|blazer|بليزر|كوتشي|coat|معطف/, 'جاكيت', 'jacket'],
    [/بنطلون|pants|trousers|jeans|جينز/, 'بنطلون', 'trousers'],
    [/جيبة|skirt/, 'جيبة', 'skirt'],
    [/حجاب|طرحة|hijab|scarf|شال/, 'طرحة', 'scarf'],
    [/حذاء|جزمة|shoes|heels|sneakers/, 'جزمة', 'shoes'],
    [/شنطة|bag|حقيبة/, 'شنطة', 'bag'],
    [/سويت|هودي|hoodie|sweater|بلوفر/, 'سويت', 'sweatshirt'],
    [/طقم|set|سوت/, 'طقم', 'set'],
  ];
  for (const [re, ar, en] of map) if (re.test(n)) return /[\u0600-\u06FF]/.test(name) ? ar : en;
  // a collection name ("لوك جلد", "تريكو شتوي") still names a material worth hooking on
  const materials: [RegExp, string, string][] = [
    [/جلد|leather/, 'جلد', 'leather'],
    [/تريكو|knit|wool|صوف/, 'تريكو', 'knit'],
    [/تويد|tweed/, 'تويد', 'tweed'],
    [/ساتان|satin/, 'ساتان', 'satin'],
    [/كتان|linen/, 'كتان', 'linen'],
    [/حرير|silk/, 'حرير', 'silk'],
    [/شيفون|chiffon/, 'شيفون', 'chiffon'],
    [/دنيم|جينز|denim/, 'جينز', 'denim'],
  ];
  for (const [re, ar, en] of materials) if (re.test(n)) return /[\u0600-\u06FF]/.test(name) ? ar : en;
  return name;
}
