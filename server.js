/* =====================================================================
   JSEP v12 — JAMJOM Strategy in English Practice
   Multi-room competition server (strict state machine, both pacing modes)
   State machine (per room):
     lobby -> playing -> [reveal -> playing]* -> finished -> (replay|new|close)
   pacing 'self' : each player advances at their own pace
   pacing 'sync' : one question for everyone, reveal after, host advances
   ===================================================================== */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

/* ---------------- static question bank ---------------- */
const QUESTIONS = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'questions.json'), 'utf8'));
const QMAP = new Map(QUESTIONS.map(q => [q.id, q]));

const ALL_CATEGORIES = ['grammar', 'tenses', 'vocab', 'verbs', 'phrases', 'common', 'reading'];
const ALL_LEVELS = ['easy', 'medium', 'hard', 'expert'];
const ALL_PACINGS = ['self', 'sync'];

// admin PIN: fixed default 963510 (owner mandate), overridable by env ADMIN_PIN; always stored hashed
const FIXED_PIN = process.env.ADMIN_PIN || '963510';
const hashPin = p => crypto.createHash('sha256').update('jsep-salt:' + String(p)).digest('hex');
const FIXED_PIN_HASH = hashPin(FIXED_PIN);

let SUBTOPIC_META = {};
try { SUBTOPIC_META = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'subtopics.json'), 'utf8')); } catch {}

// simple in-memory rate limiter
const rateMap = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let r = rateMap.get(key);
  if (!r || now - r.start > windowMs) { r = { start: now, n: 0 }; rateMap.set(key, r); }
  r.n++;
  return r.n <= max;
}

function normText(s) {
  return String(s || '').toLowerCase()
    .replace(/[.!?,،؛:'"`’“”\u061F]/g, '').replace(/\s+/g, ' ').trim();
}

/* ---------------- room state ---------------- */
const DEFAULT_SETTINGS = {
  questionCount: 10,
  categories: ALL_CATEGORIES.slice(),
  subtopics: [],
  levels: ALL_LEVELS.slice(),
  pacing: 'sync',           // 'self' | 'sync'  (chosen at room creation; changeable)
  perQuestionSec: 30,       // sync mode: question countdown
  revealSec: 10,            // sync mode: auto-advance after reveal
  points: 100,              // base points per question
  durationMin: 0,           // whole-round limit, 0 = none
  maxPlayers: 0,            // 0 = unlimited
  allowLateJoin: false,     // join mid-question only if host allows
  lobbyOpen: true,
  competitionName: 'JAMJOM Strategy — English Practice',
  roundEndsAt: 0,
  roundStartedAt: 0
};

function freshQuiz() {
  return { currentIdx: 0, qStartAt: 0, idxEndsAt: 0, revealEndsAt: 0, paused: false, pausedAt: 0, questionIds: [] };
}
function makeRoom(code, settings) {
  return {
    code,
    createdAt: Date.now(),
    settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
    phase: 'lobby',            // lobby | playing | reveal | finished
    players: {},
    chat: [],
    quiz: freshQuiz(),
    voice: { participants: {}, inbox: {} }
  };
}
function genCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no ambiguous 0/O/1/I/L
  let c = '';
  for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
  return state.rooms[c] ? genCode() : c;
}

/* ---------------- persistence ---------------- */
function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    // v11 -> v12 migration: old single-room shape becomes empty room map (clean start)
    if (raw && raw.rooms && typeof raw.rooms === 'object') return raw;
    return { pin: FIXED_PIN_HASH, rooms: {} };
  } catch {
    return { pin: FIXED_PIN_HASH, rooms: {} };
  }
}
let state = loadState();
state.pin = FIXED_PIN_HASH;               // fixed admin pin, always hashed
for (const r of Object.values(state.rooms)) {  // normalize on boot
  if (!r.chat) r.chat = [];
  if (!r.quiz) r.quiz = freshQuiz();
  if (!r.voice) r.voice = { participants: {}, inbox: {} };
  if (r.voice.signals) r.voice = { participants: {}, inbox: {} };
  if (r.settings && r.settings.pacing === 'host') r.settings.pacing = 'sync'; // rename from v11
}
let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { fs.writeFileSync(STATE_FILE, JSON.stringify(state)); } catch {}
  }, 400);
}
function persistBank() {
  try { fs.writeFileSync(path.join(DATA_DIR, 'questions.json'), JSON.stringify(QUESTIONS, null, 1)); } catch {}
}

/* ---------------- public url (tunnel file) ---------------- */
let pubUrlCache = { t: 0, url: '' };
function publicUrl() {
  if (Date.now() - pubUrlCache.t < 5000) return pubUrlCache.url;
  try {
    pubUrlCache = { t: Date.now(), url: fs.readFileSync(path.join(DATA_DIR, 'public_url.txt'), 'utf8').trim() };
  } catch {
    pubUrlCache = { t: Date.now(), url: '' };
  }
  return pubUrlCache.url;
}

/* ---------------- helpers ---------------- */
function adminAuth(req, body) {
  const pin = (req && req.headers && req.headers['x-admin-pin']) || (body && body.pin);
  return hashPin(String(pin || '')) === String(state.pin);
}
function getRoom(code) {
  return state.rooms[String(code || '').toUpperCase()] || null;
}
function findPlayer(room, body) {
  const p = room.players[String(body && body.playerId || '')];
  return (p && p.token === String((body && body.token) || '')) ? p : null;
}
function isAuthorizedViewer(req, query, room) {
  if (req && adminAuth(req, {})) return true;
  const pid = String((query && query.player) || '');
  const tok = String((query && query.token) || '');
  const p = room && room.players[pid];
  return !!(p && p.token && p.token === tok);
}

function poolSize(room) {
  const s = room.settings;
  return QUESTIONS.filter(q =>
    s.categories.includes(q.category) && s.levels.includes(q.level) &&
    (!s.subtopics.length || s.subtopics.includes(q.subtopic))
  ).length;
}
function pickQuestionIds(room) {
  const s = room.settings;
  const pool = QUESTIONS.filter(q =>
    s.categories.includes(q.category) && s.levels.includes(q.level) &&
    (!s.subtopics.length || s.subtopics.includes(q.subtopic))
  );
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, s.questionCount).map(q => q.id);
}
function playerSummary(p) {
  return {
    id: p.id, name: p.name, avatar: p.avatar, level: p.level,
    score: p.score, correct: p.correct,
    answered: Object.keys(p.answers).length, total: p.questionIds.length,
    streak: p.streak, bestStreak: p.bestStreak,
    finished: !!p.finishedAt, startedAt: p.startedAt, finishedAt: p.finishedAt,
    ready: !!p.ready, chatMuted: !!p.chatMuted, micMuted: !!p.micMuted,
    online: (Date.now() - (p.lastActive || 0)) < 70000
  };
}
function publicQuestion(q) {
  const base = { id: q.id, level: q.level, category: q.category, type: q.type, q: q.q };
  if (q.passage) base.passage = q.passage;
  if (q.kind === 'text') {
    // answer-input UX: one/two words = small inline blank; longer answers = tappable word chips
    const a0 = (q.answers && q.answers[0]) || '';
    const wcount = a0.split(/\s+/).filter(Boolean).length;
    const isReorder = /رت|order/i.test(String(q.type || ''));
    const mode = isReorder || wcount > 2 ? 'chips' : (wcount <= 1 ? 'short' : 'two');
    const out = { ...base, kind: 'text', mode };
    if (mode === 'chips') {
      out.words = a0.split(/\s+/).filter(Boolean)
        .map((w, i) => ({ w, k: Math.random() }))
        .sort((a, b) => a.k - b.k).map(x => x.w);
    }
    return out;
  }
  return { ...base, kind: 'mcq', choices: q.choices };
}
function publicSettings(room) {
  const s = room.settings;
  return {
    questionCount: s.questionCount,
    categories: s.categories.slice(),
    subtopics: (s.subtopics || []).slice(),
    levels: s.levels.slice(),
    durationMin: s.durationMin,
    competitionName: s.competitionName,
    pacing: ALL_PACINGS.includes(s.pacing) ? s.pacing : 'sync',
    perQuestionSec: s.perQuestionSec || 30,
    revealSec: s.revealSec || 10,
    points: s.points || 100,
    maxPlayers: s.maxPlayers || 0,
    allowLateJoin: s.allowLateJoin === true,
    lobbyOpen: s.lobbyOpen !== false,
    roundEndsAt: s.roundEndsAt,
    roundStartedAt: s.roundStartedAt,
    poolSize: poolSize(room),
    willAsk: Math.min(s.questionCount, poolSize(room))
  };
}

/* ================= STATE MACHINE ================= */
function startReveal(room) {
  if (room.phase !== 'playing') return;
  room.phase = 'reveal';
  const qid = room.quiz.questionIds[room.quiz.currentIdx];
  const q = QMAP.get(qid);
  // per-question reveal summary (who got it right — shown to room members)
  room.quiz.reveal = {
    qid,
    correct: q ? (q.kind === 'text' ? { kind: 'text', answers: q.answers } : { kind: 'mcq', answer: q.answer }) : null,
    explain: q ? q.explain : '',
    answered: 0,
    rightNames: []
  };
  const list = Object.values(room.players);
  for (const p of list) {
    const a = p.answers[qid];
    if (a) {
      room.quiz.reveal.answered += 1;
      if (a.correct) room.quiz.reveal.rightNames.push(p.name);
    }
  }
  room.quiz.reveal.rightNames = room.quiz.reveal.rightNames.slice(0, 12);
  room.quiz.idxEndsAt = 0;
  room.quiz.revealEndsAt = Date.now() + (room.settings.revealSec || 10) * 1000;
  persist();
}
function nextQuestion(room) {
  // called from reveal -> playing (or finished at the end)
  room.quiz.currentIdx += 1;
  room.quiz.revealEndsAt = 0;
  const total = room.quiz.questionIds.length;
  if (room.quiz.currentIdx >= total) {
    finalizeRoom(room);
    return '🏁 انتهت الأسئلة — تم تسجيل النتائج!';
  }
  room.quiz.qStartAt = Date.now();
  room.quiz.idxEndsAt = room.settings.perQuestionSec > 0 ? Date.now() + room.settings.perQuestionSec * 1000 : 0;
  room.phase = 'playing';
  persist();
  return `⏭️ السؤال ${room.quiz.currentIdx + 1} من ${total}`;
}
function finalizeRoom(room) {
  if (room.phase === 'finished') return;
  const now = Date.now();
  for (const p of Object.values(room.players)) {
    if (!p.finishedAt) p.finishedAt = now;
    // unanswered questions count as missed (strict, no dangling state)
  }
  room.phase = 'finished';
  room.settings.roundEndsAt = 0;
  room.quiz.idxEndsAt = 0;
  room.quiz.revealEndsAt = 0;
  room.quiz.paused = false;
  persist();
}
function checkRoom(room) {
  const s = room.settings;
  if (room.phase !== 'playing' && room.phase !== 'reveal') return;
  if (room.quiz.paused) return;
  if (s.roundEndsAt > 0 && Date.now() > s.roundEndsAt) { finalizeRoom(room); return; }
  if (room.phase === 'playing' && s.pacing === 'sync') {
    if (room.quiz.idxEndsAt > 0 && Date.now() > room.quiz.idxEndsAt) { startReveal(room); return; }
  }
  if (room.phase === 'reveal' && room.quiz.revealEndsAt > 0 && Date.now() > room.quiz.revealEndsAt) {
    nextQuestion(room);
    return;
  }
  if (room.phase === 'playing' && s.pacing === 'self') {
    const list = Object.values(room.players);
    if (list.length > 0 && list.every(p => p.finishedAt)) finalizeRoom(room);
  }
}
function wipePlayers(room) {
  room.players = {};
  room.chat = [];
  room.voice = { participants: {}, inbox: {} };
}
function resetScores(room) {
  for (const p of Object.values(room.players)) {
    p.answers = {};
    p.score = 0; p.correct = 0; p.streak = 0; p.bestStreak = 0;
    p.finishedAt = null; p.startedAt = Date.now();
    p.ready = false;
    p.questionIds = room.settings.pacing === 'sync' && room.quiz.questionIds.length
      ? room.quiz.questionIds.slice() : [];
  }
}
function goLobby(room, { wipe }) {
  if (wipe) wipePlayers(room);
  else resetScores(room);
  room.phase = 'lobby';
  room.quiz = freshQuiz();
  room.settings.roundEndsAt = 0;
  room.settings.roundStartedAt = 0;
  room.chat = wipe ? [] : room.chat;
  persist();
}

/* ================= API: bootstrap / rooms ================= */
function apiBootstrap(req) {
  const auth = adminAuth(req, {});
  return {
    pinConfigured: !!state.pin,
    adminAuthed: auth,
    publicUrl: publicUrl(),
    rooms: auth ? Object.values(state.rooms).map(r => ({
      code: r.code, phase: r.phase, pacing: r.settings.pacing,
      competitionName: r.settings.competitionName,
      playerCount: Object.keys(r.players).length,
      createdAt: r.createdAt
    })) : [],
    subtopicMeta: SUBTOPIC_META,
    serverTime: Date.now()
  };
}
function apiRoomCreate(req, body) {
  if (!adminAuth(req, body)) return { code: 403, obj: { error: 'غير مصرح' } };
  if (Object.keys(state.rooms).length >= 20) return { code: 400, obj: { error: 'الحد الأقصى 20 غرفة — أغلق الغرف غير المستخدمة' } };
  const pacing = body.pacing === 'self' ? 'self' : 'sync';
  const name = String(body.competitionName || '').trim().slice(0, 60) || DEFAULT_SETTINGS.competitionName;
  const code = genCode();
  const room = makeRoom(code, { pacing, competitionName: name });
  state.rooms[code] = room;
  persist();
  return {
    code: 200,
    obj: {
      ok: true, code,
      joinUrl: publicUrl() + '/#/join/' + code,
      message: `🎉 تم إنشاء الغرفة! كود الغرفة: ${code}`
    }
  };
}
function apiRoomClose(req, body) {
  if (!adminAuth(req, body)) return { code: 403, obj: { error: 'غير مصرح' } };
  const room = getRoom(body.code);
  if (!room) return { code: 400, obj: { error: 'الغرفة غير موجودة' } };
  delete state.rooms[room.code];
  persist();
  return { code: 200, obj: { ok: true, message: `تم إغلاق الغرفة ${room.code} ومسح كل بياناتها 🧹` } };
}

/* ================= API: join ================= */
function apiJoin(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة — تأكد من كود الغرفة' } };
  checkRoom(room);
  const name = String(body.name || '').trim().slice(0, 30);
  if (!name) return { code: 400, obj: { error: 'الرجاء إدخال الاسم' } };
  if (!rateLimit('join:' + room.code + ':' + name.toLowerCase(), 12, 60000)) return { code: 429, obj: { error: 'محاولات كثيرة — انتظر قليلًا' } };
  const avatar = String(body.avatar || '😀').slice(0, 8);
  const key = name.toLowerCase();

  let p = Object.values(room.players).find(x => x.key === key);
  const isNew = !p;
  if (isNew) {
    const max = room.settings.maxPlayers || 0;
    if (max > 0 && Object.keys(room.players).length >= max) return { code: 400, obj: { error: 'الغرفة ممتلئة — الحد الأقصى ' + max } };
    if (room.settings.lobbyOpen === false && room.phase === 'lobby') return { code: 400, obj: { error: 'المضيف أغلق غرفة الانتظار 🔒' } };
    // strict late-join gate: no entry mid-question unless the host allows it
    if ((room.phase === 'playing' || room.phase === 'reveal') && room.settings.allowLateJoin !== true) {
      return { code: 400, obj: { error: 'المسابقة جارية الآن — لا يمكن الانضمام في منتصف سؤال. انتظر المضيف أو اطلب السماح ⏳' } };
    }
    p = {
      id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      token: crypto.randomBytes(16).toString('hex'),
      name, key, avatar, level: 'مبتدئ',
      score: 0, correct: 0, streak: 0, bestStreak: 0,
      answers: {}, questionIds: [],
      finishedAt: null, startedAt: Date.now(),
      ready: false, chatMuted: false, micMuted: false,
      lastActive: Date.now()
    };
    room.players[p.id] = p;
    persist();
  } else {
    p.name = name;
    p.avatar = avatar;
    p.lastActive = Date.now();
  }

  // question assignment
  if (isNew || !p.questionIds.length) {
    if (room.phase === 'playing' || room.phase === 'reveal') {
      if (room.settings.pacing === 'sync' && room.quiz.questionIds.length) {
        p.questionIds = room.quiz.questionIds.slice();
        if (isNew && room.settings.allowLateJoin) p.startedAt = room.quiz.qStartAt || Date.now();
      } else {
        p.questionIds = pickQuestionIds(room);
      }
    } else {
      p.questionIds = []; // assigned when the host starts the round
    }
  } else {
    p.questionIds = p.questionIds.filter(id => QMAP.has(id));
    if (!p.questionIds.length && room.phase === 'playing') {
      p.questionIds = (room.settings.pacing === 'sync' && room.quiz.questionIds.length)
        ? room.quiz.questionIds.slice() : pickQuestionIds(room);
    }
  }

  return {
    code: 200,
    obj: {
      room: room.code,
      player: {
        id: p.id, token: p.token, name: p.name, avatar: p.avatar,
        level: p.level, score: p.score, streak: p.streak, bestStreak: p.bestStreak,
        answered: Object.keys(p.answers).length
      },
      questions: p.questionIds.map(id => publicQuestion(QMAP.get(id))).filter(Boolean),
      answers: p.answers,
      settings: publicSettings(room),
      phase: room.phase
    }
  };
}

/* ================= API: answer ================= */
function apiAnswer(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = findPlayer(room, body);
  if (!p) return { code: 403, obj: { error: 'غير مصرح — أعد تسجيل الدخول' } };
  p.lastActive = Date.now();
  const qid = String(body.qid || '');
  if (room.phase === 'lobby') return { code: 400, obj: { error: 'المسابقة لم تبدأ بعد — انتظر المضيف ⏳' } };
  if (room.phase === 'reveal') return { code: 400, obj: { error: 'انتهى وقت السؤال — الإجابة الصحيحة معروضة الآن 👀' } };
  if (room.phase === 'finished') return { code: 400, obj: { error: 'انتهت المسابقة — النتائج معروضة 🏁' } };
  if (room.quiz.paused) return { code: 400, obj: { error: 'المسابقة متوقفة مؤقتًا ⏸️' } };
  if (!rateLimit('ans:' + p.id, 60, 60000)) return { code: 429, obj: { error: 'إجابات كثيرة جدًا — انتظر لحظة' } };
  if (room.settings.pacing === 'sync') {
    const cur = room.quiz.questionIds[room.quiz.currentIdx];
    if (qid !== cur) return { code: 400, obj: { error: 'انتهت مهلة هذا السؤال — أجب عن السؤال الحالي ⏭️' } };
  }
  if (!p.questionIds.includes(qid)) return { code: 400, obj: { error: 'سؤال غير صالح' } };
  if (p.answers[qid]) return { code: 400, obj: { error: 'تمت الإجابة على هذا السؤال مسبقًا' } };
  const q = QMAP.get(qid);
  if (!q) return { code: 400, obj: { error: 'سؤال غير موجود' } };
  const ms = Math.max(0, Math.min(120000, Number(body.ms) || 0));
  let correct, given;
  if (q.kind === 'text') {
    given = String(body.text || '').trim().slice(0, 120);
    if (!given) return { code: 400, obj: { error: 'اكتب إجابتك أولًا ✍️' } };
    const norm = normText(given);
    correct = (q.answers || []).some(a => normText(a) === norm);
  } else {
    const choice = Number(body.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= (q.choices || []).length) {
      return { code: 400, obj: { error: 'اختيار غير صالح' } };
    }
    given = choice;
    correct = choice === q.answer;
  }
  p.answers[qid] = { choice: given, correct, ms };
  const base = room.settings.points || 100;
  if (correct) {
    const speedBonus = Math.round(base * 0.5 * Math.max(0, 1 - ms / 30000));
    p.score += base + speedBonus;
    p.correct += 1;
    p.streak += 1;
    p.bestStreak = Math.max(p.bestStreak, p.streak);
  } else {
    p.streak = 0;
  }
  // sync: everyone answered -> reveal early
  if (room.settings.pacing === 'sync') {
    const list = Object.values(room.players);
    if (list.length > 0 && list.every(x => x.answers[qid])) startReveal(room);
  }
  // self mode: player finished all their questions?
  if (room.settings.pacing === 'self' && Object.keys(p.answers).length >= p.questionIds.length && !p.finishedAt) {
    p.finishedAt = Date.now();
    checkRoom(room); // maybe finalize if everyone done
  }
  persist();
  return {
    code: 200,
    obj: {
      correct, correctChoice: q.kind === 'text' ? undefined : q.answer,
      correctText: q.kind === 'text' ? (q.answers || [])[0] : undefined,
      explain: q.explain || '', score: p.score, streak: p.streak, bestStreak: p.bestStreak,
      answered: Object.keys(p.answers).length, finished: !!p.finishedAt
    }
  };
}

/* ================= API: chat / ready / voice ================= */
function apiChatSend(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = findPlayer(room, body);
  if (!p) return { code: 403, obj: { error: 'غير مصرح — انضم للغرفة أولًا' } };
  if (p.chatMuted) return { code: 403, obj: { error: 'الميضيف أوقف رسائلك مؤقتًا 🔇' } };
  if (!rateLimit('chat:' + p.id, 8, 10000)) return { code: 429, obj: { error: 'ببطء شديد — انتظر ثوانٍ' } };
  const text = String(body.text || '').trim().slice(0, 300);
  if (!text) return { code: 400, obj: { error: 'الرسالة فارغة' } };
  const msg = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from: p.id, name: p.name, avatar: p.avatar, text, at: Date.now() };
  room.chat.push(msg);
  if (room.chat.length > 200) room.chat = room.chat.slice(-200);
  persist();
  return { code: 200, obj: { ok: true, msg } };
}
function apiReady(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = findPlayer(room, body);
  if (!p) return { code: 403, obj: { error: 'غير مصرح' } };
  p.ready = body.ready === false ? false : true;
  persist();
  return { code: 200, obj: { ok: true, ready: p.ready } };
}

/* voice (WebRTC signaling, per room) — per-recipient inbox contract */
function pruneVoice(room) {
  const now = Date.now();
  for (const [id, p] of Object.entries(room.voice.participants || {})) {
    if (now - (p.at || 0) > 90000) {
      delete room.voice.participants[id];
      delete room.voice.inbox[id];
    }
  }
  for (const list of Object.values(room.voice.inbox || {})) {
    if (Array.isArray(list)) {
      while (list.length && now - (list[0].at || 0) > 60000) list.shift();
    }
  }
}
function voiceParticipants(room, selfId) {
  return Object.entries(room.voice.participants || {})
    .filter(([id]) => id !== selfId)
    .map(([id, p]) => ({ id, name: p.name, avatar: p.avatar }));
}
function apiVoiceJoin(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = findPlayer(room, body);
  if (!p) return { code: 403, obj: { error: 'غير مصرح' } };
  if (!rateLimit('vjoin:' + p.id, 20, 60000)) return { code: 429, obj: { error: 'إشارات كثيرة' } };
  pruneVoice(room);
  room.voice.participants[p.id] = { name: p.name, avatar: p.avatar, at: Date.now() };
  if (!room.voice.inbox[p.id]) room.voice.inbox[p.id] = [];
  persist();
  return { code: 200, obj: { ok: true, participants: voiceParticipants(room, p.id) } };
}
function apiVoiceLeave(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const id = String(body.playerId || '');
  const p = room.players[id];
  delete room.voice.participants[id];
  delete room.voice.inbox[id];
  // notify others so they close the peer connection fast
  for (const pid of Object.keys(room.voice.participants)) {
    (room.voice.inbox[pid] = room.voice.inbox[pid] || []).push({ from: id, fromName: p ? p.name : '', kind: 'bye', data: null, at: Date.now() });
  }
  persist();
  return { code: 200, obj: { ok: true } };
}
function apiVoiceSignal(body) {
  const room = getRoom(body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = findPlayer(room, body);
  if (!p) return { code: 403, obj: { error: 'غير مصرح' } };
  if (!rateLimit('vsig:' + p.id, 120, 60000)) return { code: 429, obj: { error: 'إشارات كثيرة' } };
  const to = String(body.to || '');
  if (!to || to === p.id) return { code: 400, obj: { error: 'invalid target' } };
  const kind = String(body.kind || '');
  if (!['offer', 'answer', 'candidate', 'bye', 'force-mute'].includes(kind)) return { code: 400, obj: { error: 'invalid kind' } };
  pruneVoice(room);
  const list = (room.voice.inbox[to] = room.voice.inbox[to] || []);
  list.push({ from: p.id, fromName: p.name, kind, data: body.data ?? null, at: Date.now() });
  if (list.length > 120) list.splice(0, list.length - 120);
  persist();
  return { code: 200, obj: { ok: true } };
}
function apiVoiceState(query) {
  const room = getRoom(query.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  const p = room.players[String(query.player || '')];
  if (!p || p.token !== String(query.token || '')) return { code: 403, obj: { error: 'غير مصرح' } };
  pruneVoice(room);
  if (room.voice.participants[p.id]) room.voice.participants[p.id].at = Date.now();
  const inbox = (room.voice.inbox[p.id] || []).splice(0);
  return {
    code: 200,
    obj: {
      participants: voiceParticipants(room, p.id),
      meInVoice: !!room.voice.participants[p.id],
      micMuted: !!p.micMuted,
      inbox,
      serverTime: Date.now()
    }
  };
}

/* ================= API: snapshot ================= */
function apiSnapshot(query, req) {
  const room = getRoom(query.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  checkRoom(room);
  const auth = isAuthorizedViewer(req, query, room);
  const meId = String(query.player || '');
  const me = room.players[meId];
  const meOk = !!(me && me.token === String(query.token || ''));
  if (meOk) me.lastActive = Date.now();

  const players = auth
    ? Object.values(room.players).map(playerSummary).sort((a, b) => b.score - a.score || a.answered - b.answered)
    : [];
  const meRec = meOk ? {
    id: me.id, name: me.name, avatar: me.avatar, level: me.level,
    score: me.score, correct: me.correct, streak: me.streak, bestStreak: me.bestStreak,
    answered: Object.keys(me.answers).length, total: me.questionIds.length,
    finished: !!me.finishedAt
  } : null;

  const quizPub = {
    currentIdx: room.quiz.currentIdx,
    qStartAt: room.quiz.qStartAt,
    idxEndsAt: room.quiz.idxEndsAt,
    revealEndsAt: room.quiz.revealEndsAt,
    paused: !!room.quiz.paused,
    totalQ: room.quiz.questionIds.length,
    answeredCount: room.phase === 'playing' || room.phase === 'reveal'
      ? Object.values(room.players).filter(p => {
          const qid = room.quiz.questionIds[room.quiz.currentIdx];
          return qid && p.answers[qid];
        }).length
      : 0
  };
  if (room.phase === 'reveal' && room.quiz.reveal && (auth || meOk)) {
    quizPub.reveal = room.quiz.reveal;
  }

  return {
    code: 200,
    obj: {
      room: room.code,
      phase: room.phase,
      settings: publicSettings(room),
      players,
      playersVisible: auth,
      playerCount: Object.keys(room.players).length,
      me: meRec,
      chat: (auth || meOk) ? room.chat.slice(-60) : [],
      quiz: quizPub,
      publicUrl: publicUrl(),
      serverTime: Date.now()
    }
  };
}

/* ================= API: admin ================= */
function apiAdminLogin(req, body) {
  if (!adminAuth(req, body)) return { code: 401, obj: { ok: false, error: 'رمز التحكم غير صحيح' } };
  return { code: 200, obj: { ok: true } };
}
function apiAdminDetail(req, body) {
  if (!adminAuth(req, body)) return { code: 403, obj: { error: 'غير مصرح' } };
  const room = getRoom(body && body.room);
  if (!room) return { code: 404, obj: { error: 'غرفة غير موجودة' } };
  checkRoom(room);
  const s = room.settings;
  return {
    code: 200,
    obj: {
      code: room.code,
      phase: room.phase,
      pacing: s.pacing,
      players: Object.values(room.players).map(p => ({
        ...playerSummary(p),
        answers: p.answers
      })),
      questionIds: room.quiz.questionIds.length ? room.quiz.questionIds : (s.pacing === 'sync' ? [] : []),
      questions: room.quiz.questionIds.map(id => {
        const q = QMAP.get(id);
        return q ? { id: q.id, q: q.q, category: q.category, level: q.level, kind: q.kind, answers: q.answers, choices: q.choices, answer: q.answer } : null;
      }).filter(Boolean),
      quiz: quizPub(room),
      maxQuestions: Math.max(5, Math.min(50, poolSize(room)))
    }
  };
}
function quizPub(room) {
  return {
    currentIdx: room.quiz.currentIdx,
    idxEndsAt: room.quiz.idxEndsAt,
    revealEndsAt: room.quiz.revealEndsAt,
    paused: !!room.quiz.paused,
    totalQ: room.quiz.questionIds.length
  };
}

function adminAction(action, body, req) {
  const room = getRoom(body.room);
  const needRoom = !['bank-add', 'bank-update', 'bank-delete'].includes(action);
  if (needRoom && !room) return { code: 404, obj: { error: 'غرفة غير موجودة — أنشئ غرفة أولًا' } };

  if (action === 'configure') {
    const s = room.settings;
    const cats = Array.isArray(body.categories) ? body.categories.filter(c => ALL_CATEGORIES.includes(c)) : [];
    const lvls = Array.isArray(body.levels) ? body.levels.filter(l => ALL_LEVELS.includes(l)) : [];
    if (cats.length) s.categories = cats;
    if (lvls.length) s.levels = lvls;
    if (Array.isArray(body.subtopics)) s.subtopics = body.subtopics.filter(x => QUESTIONS.some(q => q.subtopic === x));
    if (typeof body.competitionName === 'string') {
      const cn = body.competitionName.trim().slice(0, 60);
      if (cn) s.competitionName = cn;
    }
    const n = parseInt(body.count, 10);
    if (Number.isInteger(n)) s.questionCount = Math.max(1, Math.min(50, n));
    const d = parseInt(body.durationMin, 10);
    if (Number.isInteger(d)) s.durationMin = Math.max(0, Math.min(60, d));
    if (ALL_PACINGS.includes(body.pacing)) s.pacing = body.pacing;
    const pq = parseInt(body.perQuestionSec, 10);
    if (Number.isInteger(pq)) s.perQuestionSec = Math.max(5, Math.min(600, pq));
    const rv = parseInt(body.revealSec, 10);
    if (Number.isInteger(rv)) s.revealSec = Math.max(3, Math.min(60, rv));
    const pts = parseInt(body.points, 10);
    if (Number.isInteger(pts)) s.points = [50, 100, 200, 500].includes(pts) ? pts : 100;
    const mp = parseInt(body.maxPlayers, 10);
    if (Number.isInteger(mp)) s.maxPlayers = Math.max(0, Math.min(200, mp));
    if (body.allowLateJoin !== undefined) s.allowLateJoin = body.allowLateJoin === true;
    persist();
    return {
      code: 200,
      obj: {
        ok: true, message: 'تم حفظ إعدادات المسابقة ✅', settings: publicSettings(room),
        poolSize: poolSize(room), maxQuestions: Math.max(5, Math.min(50, poolSize(room)))
      }
    };
  }

  if (action === 'start-round' || action === 'reset') {
    if (poolSize(room) === 0) return { code: 400, obj: { error: 'لا توجد أسئلة تطابق الفلاتر المختارة — وسّع الاختيار' } };
    const sharedIds = room.settings.pacing === 'sync' ? pickQuestionIds(room) : null;
    room.quiz = freshQuiz();
    if (sharedIds) room.quiz.questionIds = sharedIds;
    for (const p of Object.values(room.players)) {
      p.answers = {};
      p.score = 0; p.correct = 0; p.streak = 0; p.bestStreak = 0;
      p.finishedAt = null; p.startedAt = Date.now();
      p.ready = false;
      p.questionIds = sharedIds ? sharedIds.slice() : pickQuestionIds(room);
    }
    room.phase = 'playing';
    room.quiz.qStartAt = Date.now();
    room.quiz.idxEndsAt = sharedIds && room.settings.perQuestionSec > 0 ? Date.now() + room.settings.perQuestionSec * 1000 : 0;
    room.settings.roundStartedAt = Date.now();
    room.settings.roundEndsAt = room.settings.durationMin > 0 ? Date.now() + room.settings.durationMin * 60000 : 0;
    persist();
    const willAsk = Math.min(room.settings.questionCount, poolSize(room));
    const warn = willAsk < room.settings.questionCount
      ? ` ⚠️ مخزون الفلاتر = ${poolSize(room)} فقط — وسّع الاختيار للحصول على ${room.settings.questionCount}.` : '';
    const mode = room.settings.pacing === 'sync' ? 'الوضع المتزامن: سؤال واحد للجميع مع كشف الإجابة بعد كل سؤال 🎓' : 'الوضع الحر: كل لاعب يجيب وينتقل بسرعته ⚡';
    return { code: 200, obj: { ok: true, message: `🚀 بدأت المسابقة! ${mode} — ${willAsk} سؤال.${warn}`, settings: publicSettings(room) } };
  }

  if (action === 'pause') {
    if (room.phase !== 'playing' && room.phase !== 'reveal') return { code: 400, obj: { error: 'لا يمكن الإيقاف إلا أثناء المسابقة' } };
    if (room.quiz.paused) return { code: 400, obj: { error: 'متوقفة بالفعل' } };
    room.quiz.paused = true;
    room.quiz.pausedAt = Date.now();
    persist();
    return { code: 200, obj: { ok: true, message: '⏸️ تم إيقاف المسابقة مؤقتًا للجميع' } };
  }
  if (action === 'resume') {
    if (!room.quiz.paused) return { code: 400, obj: { error: 'ليست متوقفة' } };
    const pausedFor = Date.now() - (room.quiz.pausedAt || Date.now());
    room.quiz.paused = false;
    room.quiz.pausedAt = 0;
    if (room.settings.roundEndsAt > 0) room.settings.roundEndsAt += pausedFor;
    if (room.quiz.idxEndsAt > 0) room.quiz.idxEndsAt += pausedFor;
    if (room.quiz.revealEndsAt > 0) room.quiz.revealEndsAt += pausedFor;
    persist();
    return { code: 200, obj: { ok: true, message: '▶️ تم استئناف المسابقة!' } };
  }

  if (action === 'next-question') {
    if (room.quiz.paused) return { code: 400, obj: { error: 'المسابقة متوقفة مؤقتًا — اضغط «استئناف» أولًا ⏸️' } };
    if (room.phase === 'playing' && room.settings.pacing === 'sync') {
      startReveal(room);
      return { code: 200, obj: { ok: true, message: '👀 تم كشف الإجابة — تابع بعد العرض أو اضغط التالي' } };
    }
    if (room.phase === 'reveal') {
      const msg = nextQuestion(room);
      return { code: 200, obj: { ok: true, message: msg } };
    }
    return { code: 400, obj: { error: 'متاح فقط في الوضع المتزامن أثناء اللعب/الكشف' } };
  }

  if (action === 'finish') {
    finalizeRoom(room);
    return { code: 200, obj: { ok: true, message: '🏁 تم إنهاء المسابقة وتسجيل النتائج ✅' } };
  }

  if (action === 'replay') {
    if (room.phase !== 'finished') return { code: 400, obj: { error: 'متاح فقط بعد انتهاء المسابقة' } };
    goLobby(room, { wipe: false });
    return { code: 200, obj: { ok: true, message: '🔄 إعادة المسابقة — تصفّرت النقاط والإجابات، اللاعبون بانتظار البدء' } };
  }
  if (action === 'new-game') {
    if (room.phase !== 'finished') return { code: 400, obj: { error: 'متاح فقط بعد انتهاء المسابقة' } };
    goLobby(room, { wipe: true });
    return { code: 200, obj: { ok: true, message: '🆕 مسابقة جديدة — تم مسح الجلسة بالكامل، شارك الكود مع اللاعبين' } };
  }
  if (action === 'close-room') {
    delete state.rooms[room.code];
    persist();
    return { code: 200, obj: { ok: true, message: `🔒 تم إغلاق الغرفة ${room.code} ومسح كل شيء` } };
  }

  if (action === 'kick') {
    const target = room.players[String(body.playerId || '')];
    if (!target) return { code: 400, obj: { error: 'المشارك غير موجود' } };
    delete room.players[target.id];
    room.voice.joinOrder = room.voice.joinOrder.filter(x => x !== target.id);
    delete room.voice.inbox[target.id];
    delete room.voice.participants[target.id];
    persist();
    return { code: 200, obj: { ok: true, message: `تمت إزالة ${target.name} 👢` } };
  }
  if (action === 'mute-chat') {
    const target = room.players[String(body.playerId || '')];
    if (!target) return { code: 400, obj: { error: 'المشارك غير موجود' } };
    target.chatMuted = body.muted !== false;
    persist();
    return { code: 200, obj: { ok: true, message: target.chatMuted ? `تم كتم رسائل ${target.name} 🔇` : `تم السماح لرسائل ${target.name} 🔊` } };
  }
  if (action === 'mute-mic') {
    const target = room.players[String(body.playerId || '')];
    if (!target) return { code: 400, obj: { error: 'المشارك غير موجود' } };
    target.micMuted = body.muted !== false;
    // deliver a force-mute message to that client (it mutes its own track)
    (room.voice.inbox[target.id] = room.voice.inbox[target.id] || []).push({ from: 'host', fromName: 'المضيف', kind: 'force-mute', data: { muted: target.micMuted }, at: Date.now() });
    persist();
    return { code: 200, obj: { ok: true, message: target.micMuted ? `تم كتم ميكروفون ${target.name} 🎤🔇` : `تم فتح ميكروفون ${target.name} 🎤` } };
  }
  if (action === 'mute-mic-all') {
    const muted = body.muted !== false;
    for (const p of Object.values(room.players)) {
      p.micMuted = muted;
      (room.voice.inbox[p.id] = room.voice.inbox[p.id] || []).push({ from: 'host', fromName: 'المضيف', kind: 'force-mute', data: { muted }, at: Date.now() });
    }
    persist();
    return { code: 200, obj: { ok: true, message: muted ? '🔇 تم كتم جميع الميكروفونات' : '🔊 تم فتح جميع الميكروفونات' } };
  }
  if (action === 'chat-delete') {
    const before = room.chat.length;
    room.chat = room.chat.filter(m => m.id !== String(body.msgId || ''));
    persist();
    return { code: 200, obj: { ok: true, message: room.chat.length < before ? 'تم حذف الرسالة 🗑️' : 'الرسالة غير موجودة' } };
  }
  if (action === 'set-lobby') {
    room.settings.lobbyOpen = body.open !== false;
    persist();
    return { code: 200, obj: { ok: true, message: room.settings.lobbyOpen ? '🔓 غرفة الانتظار مفتوحة' : '🔒 تم إغلاق غرفة الانتظار' } };
  }

  /* ---- bank CRUD (global bank, shared by all rooms) ---- */
  if (action === 'bank-add' || action === 'bank-update') {
    const q = body.question || {};
    const cat = String(q.category || ''), lvl = String(q.level || ''), sub = String(q.subtopic || 'general').slice(0, 40);
    if (!ALL_CATEGORIES.includes(cat) || !ALL_LEVELS.includes(lvl)) return { code: 400, obj: { error: 'تصنيف أو مستوى غير صالح' } };
    const built = { category: cat, subtopic: sub, level: lvl, type: String(q.type || 'سؤال').slice(0, 40), explain: String(q.explain || '—').slice(0, 400) };
    if (q.kind === 'text') {
      const answers = Array.isArray(q.answers) ? q.answers.map(a => String(a).trim()).filter(Boolean).slice(0, 6) : [];
      if (!q.q || !answers.length) return { code: 400, obj: { error: 'السؤال والإجابة مطلوبان' } };
      built.kind = 'text'; built.q = String(q.q).slice(0, 500); built.answers = answers;
    } else {
      const choices = Array.isArray(q.choices) ? q.choices.map(c => String(c).slice(0, 120)) : [];
      if (!q.q || choices.length !== 4 || new Set(choices).size !== 4) return { code: 400, obj: { error: 'السؤال + 4 اختيارات مختلفة مطلوبة' } };
      const ans = Number(q.answer);
      if (!Number.isInteger(ans) || ans < 0 || ans >  3) return { code: 400, obj: { error: 'حدد الإجابة الصحيحة' } };
      built.kind = 'mcq'; built.q = String(q.q).slice(0, 500); built.choices = choices; built.answer = ans;
    }
    if (action === 'bank-add') {
      built.id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      QUESTIONS.push(built); QMAP.set(built.id, built);
    } else {
      const old = QMAP.get(String(q.id || ''));
      if (!old) return { code: 400, obj: { error: 'السؤال غير موجود' } };
      built.id = old.id;
      const idx = QUESTIONS.findIndex(x => x.id === old.id);
      QUESTIONS[idx] = built; QMAP.set(built.id, built);
    }
    persistBank();
    return { code: 200, obj: { ok: true, message: action === 'bank-add' ? 'تمت إضافة السؤال ✅' : 'تم تعديل السؤال ✅', question: { id: built.id, q: built.q, kind: built.kind, category: built.category, level: built.level } } };
  }
  if (action === 'bank-delete') {
    const id = String(body.qid || '');
    const idx = QUESTIONS.findIndex(x => x.id === id);
    if (idx === -1) return { code: 400, obj: { error: 'السؤال غير موجود' } };
    QUESTIONS.splice(idx, 1); QMAP.delete(id);
    persistBank();
    return { code: 200, obj: { ok: true, message: 'تم حذف السؤال 🗑️' } };
  }

  return { code: 400, obj: { error: 'إجراء غير معروف' } };
}

/* ================= HTTP ================= */
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 600000) { req.destroy(); resolve({}); } });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};
function serveStatic(res, p) {
  let fp = p === '/' ? '/index.html' : p;
  fp = path.normalize(fp).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(PUBLIC_DIR, fp);
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type, x-admin-pin',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
    });
    return res.end();
  }
  try {
    if (p.startsWith('/api/')) {
      const body = req.method === 'POST' ? await readBody(req) : {};
      const query = Object.fromEntries(url.searchParams);

      if (p === '/api/bootstrap' && req.method === 'GET') return json(res, 200, apiBootstrap(req));
      if (p === '/api/room/create' && req.method === 'POST') { const r = apiRoomCreate(req, body); return json(res, r.code, r.obj); }
      if (p === '/api/room/close' && req.method === 'POST') { const r = apiRoomClose(req, body); return json(res, r.code, r.obj); }

      if (p === '/api/join' && req.method === 'POST') { const r = apiJoin(body); return json(res, r.code, r.obj); }
      if (p === '/api/answer' && req.method === 'POST') { const r = apiAnswer(body); return json(res, r.code, r.obj); }
      if (p === '/api/chat' && req.method === 'POST') { const r = apiChatSend(body); return json(res, r.code, r.obj); }
      if (p === '/api/ready' && req.method === 'POST') { const r = apiReady(body); return json(res, r.code, r.obj); }
      if (p === '/api/finish' && req.method === 'POST') {
        const room = getRoom(body.room);
        if (!room) return json(res, 404, { error: 'غرفة غير موجودة' });
        const pl = findPlayer(room, body);
        if (!pl) return json(res, 403, { error: 'غير مصرح' });
        pl.finishedAt = pl.finishedAt || Date.now();
        checkRoom(room);
        persist();
        return json(res, 200, { ok: true, finished: true });
      }
      if (p === '/api/snapshot' && req.method === 'GET') {
        const r = apiSnapshot(query, req);
        return json(res, r.code, r.obj || r);
      }

      if (p === '/api/voice/join' && req.method === 'POST') { const r = apiVoiceJoin(body); return json(res, r.code, r.obj); }
      if (p === '/api/voice/leave' && req.method === 'POST') { const r = apiVoiceLeave(body); return json(res, r.code, r.obj); }
      if (p === '/api/voice/signal' && req.method === 'POST') { const r = apiVoiceSignal(body); return json(res, r.code, r.obj); }
      if (p === '/api/voice/state' && req.method === 'GET') { const r = apiVoiceState(query); return json(res, r.code, r.obj); }

      if (p === '/api/admin/login' && req.method === 'POST') { const r = apiAdminLogin(req, body); return json(res, r.code, r.obj); }
      if (p === '/api/admin/detail' && req.method === 'POST') { const r = apiAdminDetail(req, body); return json(res, r.code, r.obj); }
      if (p === '/api/admin/action' && req.method === 'POST') {
        if (!adminAuth(req, body)) return json(res, 403, { error: 'غير مصرح' });
        const r = adminAction(String(body.action || ''), body, req);
        return json(res, r.code, r.obj);
      }
      if (p === '/api/bank' && req.method === 'GET') {
        if (!adminAuth(req, {})) return json(res, 403, { error: 'غير مصرح' });
        return json(res, 200, {
          questions: QUESTIONS.map(q => (q.kind === 'text'
            ? { id: q.id, category: q.category, subtopic: q.subtopic, level: q.level, type: q.type, q: q.q, kind: 'text', answers: q.answers, explain: q.explain }
            : { id: q.id, category: q.category, subtopic: q.subtopic, level: q.level, type: q.type, q: q.q, kind: 'mcq', choices: q.choices, answer: q.answer, explain: q.explain }))
        });
      }
      if (p === '/api/bank/export' && req.method === 'GET') {
        if (!adminAuth(req, {})) return json(res, 403, { error: 'غير مصرح' });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="jsep_questions_export.json"',
          'Access-Control-Allow-Origin': '*'
        });
        return res.end(JSON.stringify(QUESTIONS, null, 1));
      }

      return json(res, 404, { error: 'unknown api' });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(res, p);
    return json(res, 405, { error: 'method not allowed' });
  } catch (e) {
    console.error('server error:', e);
    return json(res, 500, { error: 'server error' });
  }
});

// periodic cleanup of dead signal payloads + stale rooms (24h idle, empty)
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of Object.entries(state.rooms)) {
    try { pruneVoice(r); } catch {}
    const hasPlayers = Object.keys(r.players).length > 0;
    const idle = now - (r.createdAt || 0) > 24 * 3600 * 1000 && !hasPlayers;
    if (idle && r.phase === 'lobby') delete state.rooms[code];
  }
}, 60000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🎮 JSEP v12 multi-room server running at http://0.0.0.0:${PORT}`);
});
