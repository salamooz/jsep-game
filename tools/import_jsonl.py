#!/usr/bin/env python3
# Import the JSONL exercise bank (english_exercises_ai) into the game's question schema.
# Input : /home/user/uploads/english_exercises_ai.pdf  (really a JSONL text file)
# Output: data/questions_pro.json  +  data/subtopics.json (dynamic topic meta)
import json, re, sys

SRC = '/home/user/uploads/english_exercises_ai.pdf'

SECTION_TO_CAT = {
    'Grammar': 'grammar',
    'Vocabulary': 'vocab',
    'Usage': 'common',
    'Writing': 'common',
    'Reading': 'reading',   # new category
}

TYPE_AR = {
    'mcq': 'اختيار من متعدد',
    'fill_one_word': 'أكمل بكلمة واحدة',
    'fill_phrase': 'أكمل بعبارة',
    'reorder': 'رتّب الكلمات',
    'error_correction': 'صحّح الخطأ',
}

def slug(s):
    s = re.sub(r'[^a-zA-Z0-9]+', '_', s.strip().lower()).strip('_')
    return s or 'general'

# nice Arabic labels for the OLD subtopics (rest get humanized English labels)
OLD_LABELS = {
    'articles': 'أدوات a/an/the', 'pronouns': 'الضمائر', 'comparison': 'المقارنة',
    'relative': 'الجمل الوصلية', 'passive': 'المبني للمجهول', 'reported': 'الكلام المنقول',
    'conditionals': 'الجمل الشرطية', 'prepositions': 'حروف الجر', 'quantifiers': 'أدوات الكمية',
    'agreement': 'التطابق', 'questions': 'الأسئلة', 'subjunctive': 'التوصية', 'inversion': 'القلب',
    'gerunds': 'المصدر المرفوع', 'present': 'المضارع', 'past': 'الماضي', 'perfect': 'التام',
    'future': 'المستقبل', 'mixed': 'أزمنة مختلطة', 'themes': 'مجالات متنوعة', 'opposites': 'الأضداد',
    'synonyms': 'المرادفات', 'meanings': 'المعاني', 'odd': 'الكلمة الشاذة', 'translation': 'الترجمة',
    'irr_easy': 'أفعال شاذة سهلة', 'irr_medium': 'أفعال شاذة متوسطة', 'irr_hard': 'أفعال شاذة صعبة',
    'phrasal': 'الأفعال المركبة', 'collocations': 'تراكيب شائعة', 'fixed': 'عبارات ثابتة',
    'idioms': 'تعابير مثلية', 'conversation': 'محادثة', 'mistakes': 'أخطاء شائعة',
    'sentences': 'ترجمة جمل', 'proverbs': 'أمثال', 'writing': '✏️ كتابة وإخراج',
}

out = []
subtopics = {}   # category -> {slug: label}
errors = []

def add_sub(cat, key, label):
    subtopics.setdefault(cat, {})
    subtopics[cat].setdefault(key, label)

with open(SRC, encoding='utf-8') as f:
    for line_no, line in enumerate(f, 1):
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except Exception as e:
            errors.append((line_no, str(e)))
            continue
        sec = r.get('section', '')
        cat = SECTION_TO_CAT.get(sec)
        if not cat:
            errors.append((line_no, 'unknown section ' + sec))
            continue
        topic = r.get('topic', 'General')
        sub = slug(topic)
        add_sub(cat, sub, topic)
        level = r.get('difficulty', 'medium')
        if level not in ('easy', 'medium', 'hard', 'expert'):
            level = 'medium'
        qtype = r.get('type', 'mcq')
        qtext = r.get('question', '').strip()
        answer = r.get('answer', '')
        passage = r.get('passage', '')
        q = {
            'id': r.get('id', 'E%05d' % line_no),
            'category': cat,
            'subtopic': sub,
            'type': TYPE_AR.get(qtype, qtype),
            'level': level,
        }
        if passage:
            q['passage'] = passage.strip()
        if qtype == 'mcq':
            opts = r.get('options') or []
            if len(opts) != 4 or answer not in opts:
                errors.append((line_no, 'bad mcq options/answer for ' + q['id']))
                continue
            q['kind'] = 'mcq'
            q['q'] = qtext
            q['choices'] = opts
            q['answer'] = opts.index(answer)
            q['explain'] = 'الإجابة الصحيحة: ' + answer
        else:
            if not answer:
                errors.append((line_no, 'missing answer for ' + q['id']))
                continue
            q['kind'] = 'text'
            q['q'] = qtext
            q['answers'] = [answer]
            # reorder: also accept a punctuation-free final period variant (normText strips it anyway)
            q['explain'] = 'الإجابة الصحيحة: ' + answer
        out.append(q)

json.dump(out, open('data/questions_pro.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# subtopics meta file (labels for the picker)
meta = {}
for cat, d in subtopics.items():
    meta[cat] = [{'k': k, 'l': OLD_LABELS.get(k, d[k].replace('_', ' ').title() if k not in OLD_LABELS else OLD_LABELS[k])} for k in sorted(d)]
# fix labels: old ones Arabic, new ones = original topic text
for cat, d in subtopics.items():
    meta[cat] = []
    for k in sorted(d):
        meta[cat].append({'k': k, 'l': OLD_LABELS.get(k, d[k])})
json.dump(meta, open('data/subtopics_pro.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

print('imported:', len(out), '| errors:', len(errors))
for e in errors[:10]:
    print('  err line', e[0], ':', e[1])
from collections import Counter
print('by category:', dict(Counter(q['category'] for q in out)))
print('by level   :', dict(Counter(q['level'] for q in out)))
print('by kind    :', dict(Counter(q.get('kind') for q in out)))
