// Build the big question bank: merge old + new + text questions, add subtopics, shuffle answers, validate
const fs = require('fs');

const oldQ = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));
const newQ = JSON.parse(fs.readFileSync('data/questions_extra.json', 'utf8'));
const textQ = JSON.parse(fs.readFileSync('data/questions_text.json', 'utf8'));
const proQ = JSON.parse(fs.readFileSync('data/questions_pro.json', 'utf8'));

// map old questions (by type + category + level) to subtopics
function subtopicOf(q) {
  const t = q.type || '', c = q.category, l = q.level;
  const map = {
    grammar: {
      'أدوات النكرة': 'articles', 'أدوات التعريف': 'articles',
      'العد': 'quantifiers', 'أدوات الكمية': 'quantifiers',
      'الضمائر': 'pronouns', 'التطابق': 'agreement',
      'أدوات الاستفهام': 'questions', 'ترتيب الأسئلة': 'questions', 'سؤال الربط': 'questions',
      'حروف الجر': 'prepositions', 'المقارنة': 'comparison',
      'الكلام المنقول': 'reported', 'الجمل الوصلية': 'relative',
      'المبني للمجهول': 'passive', 'التوصية': 'subjunctive',
      'الشرط غير الواقعي': 'conditionals', 'الشرط': 'conditionals',
      'القلب': 'inversion'
    },
    tenses: {
      'المضارع البسيط': 'present', 'المضارع المستمر': 'present',
      'الماضي البسيط': 'past', 'الماضي المستمر': 'past', 'الماضي التام': 'past',
      'المضارع التام': 'perfect', 'المضارع التام المستمر': 'perfect', 'الماضي التام المستمر': 'perfect',
      'المستقبل': 'future', 'المستقبل المستمر': 'future', 'المستقبل التام': 'future',
      'الكلام المنقول': 'mixed', 'القلب بعد No sooner': 'mixed', 'القلب بعد Hardly': 'mixed',
      'أزمنة مختلطة': 'mixed'
    },
    vocab: {
      'ترجمة': 'translation', 'معنى معاكس': 'opposites', 'الاختيار الشاذ': 'odd',
      'معاني': 'meanings', 'كلمة مرادفة': 'synonyms'
    },
    phrases: {
      'أفعال مركبة': 'phrasal', 'حرف الجر': 'collocations',
      'تعبير ثابت': 'fixed', 'أمثال وتعابير': 'idioms', 'تراكيب شائعة': 'collocations'
    },
    common: {
      'ترجمة': 'sentences', 'ترجمة جمل': 'sentences', 'خطأ شائع': 'mistakes',
      'محادثة': 'conversation', 'مثل إنجليزي': 'proverbs', 'أمثال': 'proverbs',
      'تعبير ثابت': 'idioms'
    }
  };
  if (c === 'verbs') return l === 'easy' ? 'irr_easy' : l === 'medium' ? 'irr_medium' : 'irr_hard';
  return (map[c] && map[c][t]) || null;
}

for (const q of oldQ) {
  if (!q.subtopic) q.subtopic = subtopicOf(q);
}

// merge with dedupe by id
const byId = new Map();
for (const q of [...oldQ, ...newQ, ...textQ, ...proQ]) {
  if (!byId.has(q.id)) byId.set(q.id, q);
  else console.warn('dup id skipped:', q.id);
}
let qs = [...byId.values()];

// shuffle answer positions (MCQ only — text questions have no choices)
function shuf(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
for (const q of qs) {
  if (q.kind === 'text' || !Array.isArray(q.choices)) continue;
  const correct = q.choices[q.answer];
  q.choices = shuf(q.choices);
  q.answer = q.choices.indexOf(correct);
}

// validate
const LV = ['easy', 'medium', 'hard', 'expert'];
const CAT = ['grammar', 'tenses', 'vocab', 'verbs', 'phrases', 'common', 'reading'];
const ids = new Set();
for (const q of qs) {
  if (ids.has(q.id)) throw new Error('dup id ' + q.id);
  ids.add(q.id);
  if (q.kind === 'text') {
    if (!Array.isArray(q.answers) || !q.answers.length) throw new Error('text q missing answers ' + q.id);
    if (!q.answers.every(a => typeof a === 'string' && a.trim())) throw new Error('bad text answer ' + q.id);
  } else {
    if (!Array.isArray(q.choices) || q.choices.length !== 4) throw new Error('bad choices ' + q.id);
    if (new Set(q.choices).size !== 4) throw new Error('dup choices ' + q.id);
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) throw new Error('bad answer ' + q.id);
  }
  if (!LV.includes(q.level)) throw new Error('bad level ' + q.id);
  if (!CAT.includes(q.category)) throw new Error('bad category ' + q.id);
  if (!q.subtopic) throw new Error('missing subtopic ' + q.id);
  if (!q.explain) throw new Error('missing explain ' + q.id);
}

fs.writeFileSync('data/questions.json', JSON.stringify(qs, null, 1));

// stats
const lvl = {}, cat = {}, sub = {}, pos = {};
let textCount = 0;
for (const q of qs) {
  lvl[q.level] = (lvl[q.level] || 0) + 1;
  cat[q.category] = (cat[q.category] || 0) + 1;
  sub[q.subtopic] = (sub[q.subtopic] || 0) + 1;
  if (q.kind === 'text') textCount++; else pos[q.answer] = (pos[q.answer] || 0) + 1;
}
console.log('✅ BANK BUILT:', qs.length, 'questions (text/written:', textCount + ')');
console.log('levels    :', lvl);
console.log('categories:', cat);
console.log('positions :', pos);
console.log('subtopics :', sub);

// ---- generate dynamic subtopic meta for the picker ----
const LABELS = {
  articles: 'أدوات a/an/the', pronouns: 'الضمائر', comparison: 'المقارنة', relative: 'الجمل الوصلية',
  passive: 'المبني للمجهول', reported: 'الكلام المنقول', conditionals: 'الجمل الشرطية', prepositions: 'حروف الجر',
  quantifiers: 'أدوات الكمية', agreement: 'التطابق', questions: 'الأسئلة', subjunctive: 'التوصية', inversion: 'القلب',
  gerunds: 'المصدر المرفوع', present: 'المضارع', past: 'الماضي', perfect: 'التام', future: 'المستقبل', mixed: 'أزمنة مختلطة',
  themes: 'مجالات متنوعة', opposites: 'الأضداد', synonyms: 'المرادفات', meanings: 'المعاني', odd: 'الكلمة الشاذة',
  translation: 'الترجمة', irr_easy: 'أفعال شاذة سهلة', irr_medium: 'أفعال شاذة متوسطة', irr_hard: 'أفعال شاذة صعبة',
  phrasal: 'الأفعال المركبة', collocations: 'تراكيب شائعة', fixed: 'عبارات ثابتة', idioms: 'تعابير مثلية',
  conversation: 'محادثة', mistakes: 'أخطاء شائعة', sentences: 'ترجمة جمل', proverbs: 'أمثال', writing: '✏️ كتابة وإخراج'
};
let proMeta = {};
try { proMeta = JSON.parse(fs.readFileSync('data/subtopics_pro.json', 'utf8')); } catch {}
const meta = {};
for (const q of qs) {
  if (!meta[q.category]) meta[q.category] = {};
  if (!(q.subtopic in meta[q.category])) {
    const fromPro = (proMeta[q.category] || []).find(s => s.k === q.subtopic);
    meta[q.category][q.subtopic] = LABELS[q.subtopic] || (fromPro ? fromPro.l : q.subtopic.replace(/_/g, ' '));
  }
}
const metaOut = {};
for (const c of Object.keys(meta)) metaOut[c] = Object.keys(meta[c]).sort().map(k => ({ k, l: meta[c][k] }));
fs.writeFileSync('data/subtopics.json', JSON.stringify(metaOut, null, 1));
console.log('subtopic meta written for', Object.keys(metaOut).length, 'categories');
