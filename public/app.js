/* 🎯 JSEP — JAMJOM Strategy in English Practice — client logic (voice + timer + quiz) */
'use strict';

/* ---------------- utils ---------------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const API = {
  async get(url) {
    // auto-attach room context where relevant
    if (typeof ROOM !== 'undefined' && ROOM && !url.includes('room=') && (url.includes('/api/snapshot') || url.includes('/api/voice/state'))) {
      url += (url.includes('?') ? '&' : '?') + 'room=' + encodeURIComponent(ROOM);
    }
    const r = await fetch(url, { headers: (typeof adminPin !== 'undefined' && adminPin) ? { 'x-admin-pin': adminPin } : {} });
    return r.json();
  },
  async post(url, body, pin) {
    // auto-attach room context (except room management endpoints)
    if (typeof ROOM !== 'undefined' && ROOM && !url.includes('/api/room/')) {
      body = { room: ROOM, ...(body || {}) };
    }
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(pin ? { 'x-admin-pin': pin } : {}) },
      body: JSON.stringify(body || {})
    });
    return r.json();
  }
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2800);
}

function store(key, val) {
  if (val === undefined) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  if (val === null) { localStorage.removeItem(key); return null; }
  localStorage.setItem(key, JSON.stringify(val));
  return val;
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const CAT_NAMES = {
  grammar: '📐 قواعد', tenses: '⏳ أزمنة', vocab: '📚 مفردات',
  verbs: '🔤 أفعال شاذة', phrases: '💬 عبارات وتراكيب', common: '🗣️ محادثة وأخطاء شائعة'
};
const LEVEL_NAMES = { easy: '🟢 سهل', medium: '🟡 متوسط', hard: '🔴 صعب', expert: '💀 خبير' };

const SUBTOPIC_META = {
  grammar: {
    label: '📐 القواعد',
    subs: [
      { k: 'articles', l: 'أدوات a/an/the' }, { k: 'pronouns', l: 'الضمائر' },
      { k: 'comparison', l: 'المقارنة' }, { k: 'relative', l: 'الجمل الوصلية' },
      { k: 'passive', l: 'المبني للمجهول' }, { k: 'reported', l: 'الكلام المنقول' },
      { k: 'conditionals', l: 'الجمل الشرطية' }, { k: 'prepositions', l: 'حروف الجر' },
      { k: 'quantifiers', l: 'أدوات الكمية' }, { k: 'agreement', l: 'التطابق' },
      { k: 'questions', l: 'الأسئلة' }, { k: 'subjunctive', l: 'التوصية' },
      { k: 'inversion', l: 'القلب' }, { k: 'gerunds', l: 'المصدر المرفوع' },
      { k: 'writing', l: '✏️ كتابة وإخراج' }
    ]
  },
  tenses: {
    label: '⏳ الأزمنة',
    subs: [
      { k: 'present', l: 'المضارع' }, { k: 'past', l: 'الماضي' },
      { k: 'perfect', l: 'المضارع/الماضي التام' }, { k: 'future', l: 'المستقبل' },
      { k: 'mixed', l: 'أزمنة مختلطة' }, { k: 'writing', l: '✏️ كتابة' }
    ]
  },
  vocab: {
    label: '📚 المفردات',
    subs: [
      { k: 'themes', l: 'مجالات متنوعة' }, { k: 'opposites', l: 'الأضداد' },
      { k: 'synonyms', l: 'المرادفات' }, { k: 'meanings', l: 'المعاني' },
      { k: 'odd', l: 'الكلمة الشاذة' }, { k: 'translation', l: 'الترجمة' },
      { k: 'writing', l: '✏️ كتابة وترجمة' }
    ]
  },
  verbs: {
    label: '🔤 الأفعال الشاذة',
    subs: [
      { k: 'irr_easy', l: 'سهلة' }, { k: 'irr_medium', l: 'متوسطة' }, { k: 'irr_hard', l: 'صعبة' },
      { k: 'writing', l: '✏️ كتابة الأفعال' }
    ]
  },
  phrases: {
    label: '💬 العبارات',
    subs: [
      { k: 'phrasal', l: 'الأفعال المركبة' }, { k: 'collocations', l: 'تراكيب شائعة' },
      { k: 'fixed', l: 'عبارات ثابتة' }, { k: 'idioms', l: 'تعابير مثلية' },
      { k: 'writing', l: '✏️ كتابة' }
    ]
  },
  common: {
    label: '🗣️ المحادثة',
    subs: [
      { k: 'conversation', l: 'محادثة' }, { k: 'mistakes', l: 'أخطاء شائعة' },
      { k: 'sentences', l: 'ترجمة جمل' }, { k: 'proverbs', l: 'أمثال' },
      { k: 'writing', l: '✏️ كتابة ومحادثة' }
    ]
  }
};

/* ---------------- sound (WebAudio) ---------------- */
let audioCtx = null;
let soundOn = localStorage.getItem('fq_sound') !== 'off';

function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* no audio */ }
}

function tone(freq, start, dur, type = 'triangle', vol = 0.08) {
  if (!soundOn) return;
  try {
    ensureAudio();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    o.connect(g); g.connect(audioCtx.destination);
    const t = audioCtx.currentTime + start;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.06);
  } catch { /* ignore */ }
}

const SFX = {
  click() { tone(620, 0, 0.05, 'square', 0.04); },
  correct() { tone(523, 0, 0.12); tone(659, 0.09, 0.12); tone(784, 0.19, 0.2); },
  wrong() { tone(210, 0, 0.16, 'sawtooth', 0.05); tone(150, 0.11, 0.24, 'sawtooth', 0.05); },
  win() { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, i * 0.11, 0.28, 'triangle', 0.09)); },
  tick() { tone(880, 0, 0.03, 'square', 0.025); },
  join() { tone(440, 0, 0.1); tone(660, 0.1, 0.16); }
};

function syncSoundBtn() {
  $('#soundBtn').textContent = soundOn ? '🔊' : '🔇';
}
$('#soundBtn').addEventListener('click', () => {
  soundOn = !soundOn;
  localStorage.setItem('fq_sound', soundOn ? 'on' : 'off');
  syncSoundBtn();
  if (soundOn) SFX.click();
});

/* ---------------- calm background music (soft generated audio file) ---------------- */
const Music = {
  el: null,
  on: localStorage.getItem('fq_music') !== 'off',
  vol: Math.min(1, Math.max(0, parseFloat(localStorage.getItem('fq_music_vol') ?? '0.45'))),

  init() {
    if (this.el) return;
    // a pre-generated calm piano/music-box loop — a plain audio file cannot produce glitches or buzzing
    this.el = new Audio('music.wav');
    this.el.loop = true;
    this.el.preload = 'auto';
    this.el.volume = this.vol * 0.55;
  },

  start() {
    this.init();
    this.el.volume = this.vol * 0.55;
    if (this.on && this.el.paused) {
      this.el.play().catch(() => { /* needs a user gesture; retried on next tap */ });
    }
  },

  toggle() {
    this.on = !this.on;
    localStorage.setItem('fq_music', this.on ? 'on' : 'off');
    this.init();
    if (this.on) { this.el.volume = this.vol * 0.55; this.el.play().catch(() => {}); }
    else { this.el.pause(); }
    syncMusicBtn();
  },

  setVol(v) {
    this.vol = Math.min(1, Math.max(0, v));
    localStorage.setItem('fq_music_vol', String(this.vol));
    this.init();
    this.el.volume = this.vol * 0.55;
    if (this.on && this.el.paused) this.el.play().catch(() => {});
  }
};

function syncMusicBtn() {
  const b1 = $('#musicBtn'), b2 = $('#musicBtn2');
  if (b1) { b1.textContent = Music.on ? '🎵' : '🎵'; b1.classList.toggle('off', !Music.on); b1.title = Music.on ? 'الموسيقى الهادئة: تعمل (اضغط للإيقاف)' : 'الموسيقى متوقفة (اضغط للتشغيل)'; }
  if (b2) { b2.textContent = Music.on ? '🎵 الموسيقى التحفيزية: تعمل' : '🔇 الموسيقى التحفيزية: متوقفة'; b2.classList.toggle('off', !Music.on); }
  const vol = $('#musicVol');
  if (vol) vol.value = String(Math.round(Music.vol * 100));
}

$('#musicBtn').addEventListener('click', () => Music.toggle());
$('#musicBtn2').addEventListener('click', () => Music.toggle());
$('#musicVol').addEventListener('input', e => Music.setVol(parseInt(e.target.value, 10) / 100));
// browsers require a user gesture before audio: start ambient on first touch/click
document.addEventListener('pointerdown', () => { if (Music.on && !Music.started) Music.start(); }, { once: true });

/* ---------------- confetti ---------------- */
const confetti = { parts: [], running: false, canvas: null, ctx: null, until: 0 };

function launchConfetti(duration = 3200, count = 130) {
  const canvas = $('#confettiCanvas');
  const ctx = canvas.getContext('2d');
  canvas.width = innerWidth; canvas.height = innerHeight;
  confetti.canvas = canvas; confetti.ctx = ctx;
  const colors = ['#22c55e', '#f59e0b', '#38bdf8', '#f472b6', '#a78bfa', '#f87171', '#fde047'];
  confetti.parts = [];
  for (let i = 0; i < count; i++) {
    confetti.parts.push({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.5,
      w: 6 + Math.random() * 8,
      h: 8 + Math.random() * 10,
      vy: 2.2 + Math.random() * 3.2,
      vx: -1.6 + Math.random() * 3.2,
      rot: Math.random() * Math.PI * 2,
      vr: -0.14 + Math.random() * 0.28,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }
  confetti.until = Date.now() + duration;
  if (!confetti.running) {
    confetti.running = true;
    requestAnimationFrame(confettiLoop);
  }
}

function confettiLoop() {
  const { ctx, canvas } = confetti;
  if (!ctx) { confetti.running = false; return; }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  confetti.parts.forEach(p => {
    p.x += p.vx; p.y += p.vy; p.rot += p.vr;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.fillStyle = p.color;
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
    if (p.y > canvas.height + 30) { p.y = -20; p.x = Math.random() * canvas.width; }
  });
  if (Date.now() > confetti.until) confetti.parts = [];
  if (confetti.parts.length || Date.now() <= confetti.until) requestAnimationFrame(confettiLoop);
  else confetti.running = false;
}

window.addEventListener('resize', () => {
  const c = $('#confettiCanvas');
  c.width = innerWidth; c.height = innerHeight;
});

/* ================= VOICE (WebRTC mesh + polling signaling) ================= */
const Voice = {
  joined: false,
  micOn: true,
  deafen: false,
  localStream: null,
  peers: new Map(),      // playerId -> {pc, audio, name, avatar, muted, ready}
  speaking: new Set(),   // 'me' or peerId currently talking
  pollTimer: null,
  myAnalysers: new Map(),
  audioEls: new Map()
};

function sendSignal(to, kind, data) {
  if (!me || !me.player) return;
  API.post('/api/voice/signal', {
    playerId: me.player.id, token: me.player.token, to, kind, data
  }).catch(() => {});
}

function createPeer(peerId, name, avatar, isInitiator) {
  if (Voice.peers.has(peerId)) return Voice.peers.get(peerId);
  const pc = new RTCPeerConnection({
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
      // TURN relay over UDP + TCP + TLS — mobile carriers often block UDP entirely,
      // so TCP/TLS relay is what makes phone <-> laptop voice work across networks
      { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
      { urls: 'turns:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' }
    ]
  });
  const entry = { pc, name, avatar, muted: false, ready: false, pendingCandidates: [], recovered: 0, isInitiator };
  Voice.peers.set(peerId, entry);

  if (Voice.localStream) {
    Voice.localStream.getTracks().forEach(t => pc.addTrack(t, Voice.localStream));
  }

  pc.onicecandidate = e => {
    if (e.candidate) sendSignal(peerId, 'candidate', e.candidate.toJSON());
  };
  pc.ontrack = e => {
    const audio = getPeerAudio(peerId);
    audio.srcObject = e.streams[0];
    audio.muted = Voice.deafen || entry.muted;
    playAudioEl(audio);
    entry.ready = true;
    setupRemoteMeter(peerId, e.streams[0]);
    renderVoiceList();
  };
  // ---- connection health + automatic recovery ----
  const onState = () => {
    const st = pc.connectionState || pc.iceConnectionState;
    if (st === 'failed') {
      entry.recovered = (entry.recovered || 0) + 1;
      if (entry.recovered === 1) {
        // first failure: try an ICE restart (keeps the same call alive)
        setTimeout(() => { try { pc.restartIce && pc.restartIce(); } catch {} }, 800);
      } else {
        // still failing: rebuild the peer from scratch (voicePoll re-creates it)
        removePeer(peerId, false);
        toast('🔄 جارٍ إعادة الاتصال الصوتي مع ' + name + '…');
        return;
      }
    }
    if (st === 'connected') {
      entry.recovered = 0;
      // resume audio in case autoplay was blocked earlier
      const audio = Voice.audioEls.get(peerId);
      if (audio) playAudioEl(audio);
    }
    renderVoiceList();
  };
  pc.onconnectionstatechange = onState;
  pc.oniceconnectionstatechange = onState;

  if (isInitiator) {
    pc.onnegotiationneeded = async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(peerId, 'offer', pc.localDescription);
      } catch { /* ignore */ }
    };
  }
  return entry;
}

/* audio elements MUST live in the DOM (iOS) and be unlocked by a user gesture */
function getPeerAudio(peerId) {
  let audio = Voice.audioEls.get(peerId);
  if (!audio) {
    audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.style.display = 'none';
    document.body.appendChild(audio);
    Voice.audioEls.set(peerId, audio);
  }
  return audio;
}
function playAudioEl(audio) {
  if (!audio || Voice.deafen) return;
  try {
    const p = audio.play();
    if (p && p.catch) p.catch(() => { audio.dataset.blocked = '1'; });
    else delete audio.dataset.blocked;
  } catch { audio.dataset.blocked = '1'; }
}
function unlockAllAudio() {
  for (const a of Voice.audioEls.values()) {
    if (a.dataset.blocked === '1' || a.paused) playAudioEl(a);
  }
}
document.addEventListener('touchstart', unlockAllAudio, { passive: true });
document.addEventListener('click', unlockAllAudio);
document.addEventListener('keydown', unlockAllAudio);

// ICE candidates can arrive BEFORE the remote description — queue them, then flush
async function flushPendingCandidates(entry) {
  if (!entry || !entry.pc.remoteDescription) return;
  const queued = entry.pendingCandidates.splice(0);
  for (const c of queued) {
    try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch { /* ignore */ }
  }
}

function setPeerSpeaking(peerId, on) {
  if (on) Voice.speaking.add(peerId);
  else Voice.speaking.delete(peerId);
  const el = document.querySelector(`#voiceList .voice-item[data-peer-id="${peerId}"]`);
  if (el) el.classList.toggle('speaking', on);
  updateSpeakingBanner();
}

function updateSpeakingBanner() {
  const banner = $('#speakingBanner');
  if (!banner) return;
  if (Voice.speaking.size) {
    const id = [...Voice.speaking][0];
    let name = 'شخص';
    if (id === 'me' && me && me.player) name = `${me.player.name} (أنت)`;
    else {
      const e = Voice.peers.get(id);
      if (e && e.name) name = e.name;
    }
    banner.textContent = `🗣️ ${name} يتحدث الآن...`;
    banner.classList.add('show');
  } else {
    banner.classList.remove('show');
  }
}

function setupRemoteMeter(peerId, stream) {
  const entry = Voice.peers.get(peerId);
  if (!entry || entry.meterTimer) return;
  try {
    ensureAudio();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    let speaking = false;
    entry.meterTimer = setInterval(() => {
      const e = Voice.peers.get(peerId);
      if (!e) {
        clearInterval(entry.meterTimer);
        setPeerSpeaking(peerId, false);
        return;
      }
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += Math.abs(buf[i] - 128);
      const loud = (sum / buf.length) > 4;
      if (loud !== speaking) {
        speaking = loud;
        setPeerSpeaking(peerId, loud);
      }
    }, 150);
  } catch { /* ignore */ }
}

function removePeer(peerId, sayBye = false) {
  const entry = Voice.peers.get(peerId);
  if (entry) {
    if (entry.meterTimer) clearInterval(entry.meterTimer);
    try { entry.pc.close(); } catch { /* ignore */ }
    Voice.peers.delete(peerId);
  }
  setPeerSpeaking(peerId, false);
  const audio = Voice.audioEls.get(peerId);
  if (audio) {
    try { audio.pause(); audio.srcObject = null; } catch { /* ignore */ }
    try { audio.remove(); } catch { /* ignore */ }
    Voice.audioEls.delete(peerId);
  }
  if (sayBye) sendSignal(peerId, 'bye', null);
  renderVoiceList();
}

async function handleSignalMsg(m) {
  const from = m.from;
  if (m.kind === 'force-mute') {
    // the host muted/unmuted my microphone — comply locally
    const muted = !(m.data && m.data.muted === false);
    Voice.localMuted = muted;
    if (Voice.localStream) Voice.localStream.getAudioTracks().forEach(t => { t.enabled = !muted; });
    toast(muted ? '🔇 المضيف أوقف ميكروفونك' : '🎤 المضيف سمح بميكروفونك');
    const mb = $('#micBtn');
    if (mb) mb.textContent = muted ? '🎤 ميكروفونك مكتوم (المضيف)' : '🎙️ ميكروفونك مفتوح';
    renderVoiceList();
    return;
  }
  if (m.kind === 'bye') { removePeer(from, false); return; }
  let entry = Voice.peers.get(from);
  if (m.kind === 'offer') {
    if (!entry) entry = createPeer(from, m.fromName, '', false);
    try {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(m.data));
      await flushPendingCandidates(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      sendSignal(from, 'answer', entry.pc.localDescription);
    } catch {
      // desynced (e.g. double offer) — rebuild the peer cleanly
      removePeer(from, false);
    }
  } else if (m.kind === 'answer') {
    if (entry) {
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(m.data));
        await flushPendingCandidates(entry);
      } catch { /* ignore */ }
    }
  } else if (m.kind === 'candidate') {
    if (entry) {
      if (!entry.pc.remoteDescription) {
        entry.pendingCandidates.push(m.data);   // early candidate — hold until ready
      } else {
        try { await entry.pc.addIceCandidate(new RTCIceCandidate(m.data)); } catch { /* ignore */ }
      }
    }
  }
}

async function voicePoll() {
  if (!Voice.joined || !me || !me.player) return;
  try {
    const r = await API.get(`/api/voice/state?player=${me.player.id}&token=${me.player.token}`);
    if (r.error) return;
    const known = new Set(r.participants.map(p => p.id));
    // remove peers that left
    for (const id of [...Voice.peers.keys()]) {
      if (!known.has(id)) removePeer(id, false);
    }
    // create connections to newcomers (deterministic initiator: smaller id offers)
    for (const p of r.participants) {
      if (!Voice.peers.has(p.id)) {
        const isInitiator = me.player.id < p.id;
        createPeer(p.id, p.name, p.avatar, isInitiator);
        renderVoiceList();
      } else {
        const e = Voice.peers.get(p.id);
        e.name = p.name; e.avatar = p.avatar;
      }
    }
    for (const m of (r.inbox || [])) await handleSignalMsg(m);
    // keep audio alive: retry anything the browser blocked earlier
    unlockAllAudio();
    renderVoiceList();
  } catch { /* ignore */ }
}

async function joinVoice() {
  if (!me || !me.player) {
    toast('سجّل اسمك أولًا ثم افتح الاتصال الصوتي');
    location.hash = '#/home';
    return;
  }
  if (Voice.joined) { $('#voicePanel').style.display = 'block'; return; }
  try {
    Voice.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
  } catch {
    toast('تعذر فتح المايكروفون — تأكد من السماح للمتصفح بالوصول للمايك 🎤');
    return;
  }
  Voice.joined = true;
  Voice.micOn = true;
  await API.post('/api/voice/join', { playerId: me.player.id, token: me.player.token });
  voicePoll();
  Voice.pollTimer = setInterval(voicePoll, 800);
  $('#voicePanel').style.display = 'block';
  $('#voiceBtn').classList.add('active');
  syncVoiceButtons();
  renderVoiceList();
  SFX.join();
  toast('تم الاتصال الصوتي 🎙️ تحدث مع الجميع!');
  startLocalSpeakingMeter();
}

async function leaveVoice() {
  Voice.joined = false;
  clearInterval(Voice.pollTimer);
  try { await API.post('/api/voice/leave', { playerId: me.player.id, token: me.player.token }); } catch { /* ignore */ }
  for (const id of [...Voice.peers.keys()]) removePeer(id, false);
  if (Voice.localStream) {
    Voice.localStream.getTracks().forEach(t => t.stop());
    Voice.localStream = null;
  }
  $('#voiceBtn').classList.remove('active');
  syncVoiceButtons();
  renderVoiceList();
}

function toggleMic() {
  if (!Voice.joined) { joinVoice(); return; }
  Voice.micOn = !Voice.micOn;
  if (Voice.localStream) Voice.localStream.getAudioTracks().forEach(t => t.enabled = Voice.micOn);
  syncVoiceButtons();
  renderVoiceList();
  SFX.click();
}

function toggleDeafen() {
  Voice.deafen = !Voice.deafen;
  for (const [id, audio] of Voice.audioEls) {
    const e = Voice.peers.get(id);
    audio.muted = Voice.deafen || (e && e.muted);
  }
  syncVoiceButtons();
  SFX.click();
}

function togglePeerMute(peerId) {
  const e = Voice.peers.get(peerId);
  if (!e) return;
  e.muted = !e.muted;
  const audio = Voice.audioEls.get(peerId);
  if (audio) audio.muted = Voice.deafen || e.muted;
  renderVoiceList();
  SFX.click();
}

function syncVoiceButtons() {
  $('#micBtn').textContent = Voice.joined
    ? (Voice.micOn ? '🎤 المايك: يعمل' : '🔇 المايك: مكتوم')
    : '🎤 اضغط للانضمام للصوت';
  $('#micBtn').classList.toggle('off', Voice.joined && !Voice.micOn);
  $('#deafenBtn').textContent = Voice.deafen ? '🔇 السماعة: مكتومة' : '🔊 السماعة: تعمل';
  $('#deafenBtn').classList.toggle('off', Voice.deafen);
  $('#voiceBtn').textContent = Voice.joined ? `🎙️ في المحادثة (${Voice.peers.size + 1})` : '🎙️ اتصال صوتي';
}

let localSpeaking = false;
function startLocalSpeakingMeter() {
  try {
    ensureAudio();
    const src = audioCtx.createMediaStreamSource(Voice.localStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    setInterval(() => {
      if (!Voice.joined || !Voice.micOn) {
        if (localSpeaking) { localSpeaking = false; setPeerSpeaking('me', false); }
        return;
      }
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += Math.abs(buf[i] - 128);
      const loud = (sum / buf.length) > 4;
      if (loud !== localSpeaking) { localSpeaking = loud; setPeerSpeaking('me', loud); }
    }, 150);
  } catch { /* ignore */ }
}

function renderVoiceList() {
  const box = $('#voiceList');
  if (!box) return;
  syncVoiceButtons();
  const items = [];
  if (Voice.joined && me && me.player) {
    items.push(`
      <div class="voice-item me ${Voice.speaking.has('me') ? 'speaking' : ''}" data-peer-id="me">
        <span class="v-avatar">${me.player.avatar}</span>
        <span class="v-name">${escapeHtml(me.player.name)} (أنت)</span>
        <span class="v-state">${Voice.micOn ? '🎤' : '🔇'}</span>
      </div>`);
  }
  for (const [id, e] of Voice.peers) {
    items.push(`
      <div class="voice-item ${e.ready ? 'connected' : 'connecting'} ${Voice.speaking.has(id) ? 'speaking' : ''}" data-peer-id="${id}">
        <span class="v-avatar">${e.avatar || '👤'}</span>
        <span class="v-name">${escapeHtml(e.name || '...')}</span>
        <span class="v-state">${e.ready ? '🟢' : '🟡'}</span>
        <button class="v-mute" data-peer="${id}" title="كتم هذا الشخص">${e.muted ? '🔇' : '🔈'}</button>
      </div>`);
  }
  if (!items.length) {
    box.innerHTML = '<div class="muted" style="padding:8px">لا أحد في المحادثة بعد — اضغط «🎤 اضغط للانضمام» وأخبر الآخرين بالانضمام!</div>';
  } else {
    box.innerHTML = items.join('');
  }
  $$('#voiceList .v-mute').forEach(b => b.addEventListener('click', () => togglePeerMute(b.dataset.peer)));
  const st = $('#voiceStatus');
  if (st) st.textContent = Voice.joined ? `👥 ${Voice.peers.size + 1} شخص في المحادثة` : '';
}

$('#voiceBtn').addEventListener('click', () => {
  const panel = $('#voicePanel');
  if (!Voice.joined) { joinVoice(); return; }
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
});
$('#closeVoicePanel').addEventListener('click', () => { $('#voicePanel').style.display = 'none'; });
$('#micBtn').addEventListener('click', toggleMic);
$('#deafenBtn').addEventListener('click', toggleDeafen);

/* ================= ROUND TIMER ================= */
function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function updateRoundTimers() {
  const st = lastSnapshot && lastSnapshot.settings;
  const targets = ['#roundTimerHome', '#roundTimerQuiz', '#roundTimerBoard', '#roundTimerStage', '#roundTimerLobby'];
  const texts = [];
  if (st && st.roundEndsAt > 0 && lastSnapshot.phase === 'playing') {
    const remain = st.roundEndsAt - (lastSnapshot.serverTime + (Date.now() - lastSnapshotLocalAt));
    const txt = `⏳ تنتهي الجولة بعد: ${fmtTime(remain)}`;
    const urgent = remain < 60000;
    targets.forEach(sel => {
      const el = $(sel);
      if (el) {
        el.textContent = txt;
        el.classList.toggle('urgent', urgent);
        el.style.display = '';
      }
    });
    if (urgent && remain > 0 && remain < 60000 && Math.floor(remain / 1000) % 10 === 0) SFX.tick();
  } else if (st && st.roundEndsAt > 0 && lastSnapshot.phase !== 'playing') {
    targets.forEach(sel => {
      const el = $(sel);
      if (el) { el.textContent = '🏁 انتهت الجولة'; el.classList.remove('urgent'); el.style.display = ''; }
    });
  } else {
    targets.forEach(sel => {
      const el = $(sel);
      if (el) { el.textContent = st && st.durationMin ? `⏱️ مدة الجولة: ${st.durationMin} دقيقة (بدون عدّاد الآن)` : '⏱️ بدون وقت محدد'; el.classList.remove('urgent'); }
    });
  }
  // admin mini timer
  const aT = $('#aTimer');
  if (aT && st) {
    if (st.roundEndsAt > 0) {
      const remain = st.roundEndsAt - Date.now();
      aT.textContent = fmtTime(remain);
      aT.classList.toggle('urgent', remain < 60000);
    } else aT.textContent = st.durationMin ? st.durationMin + ' د' : '∞';
  }
}

let lastSnapshotLocalAt = Date.now();

/* ---------------- global state ---------------- */
let me = store('fq_me');
let ROOM = (me && me.room) || '';
let lastSnapshot = null;
let questionStartMs = 0;
let timerInterval = null;
let finishing = false;

/* ---------------- HOME ---------------- */
const AVATARS = ['😀', '🦁', '🐼', '🦊', '🐸', '🐵', '🐯', '🦄', '⚽', '🎯', '🌟', '📚', '🦅', '🐺', '🐬', '🦋'];
let chosenAvatar = '😀';

function gameUrl() {
  let u;
  if (lastSnapshot && lastSnapshot.publicUrl) u = lastSnapshot.publicUrl;
  else if (typeof window.FQ_PUBLIC_URL === 'string' && window.FQ_PUBLIC_URL) u = window.FQ_PUBLIC_URL;
  else u = location.href.split('#')[0];
  // serveo shows a one-time "browser warning" — this flag skips it completely for everyone
  if (/serveo/i.test(u) && !u.includes('serveo-skip-browser-warning')) {
    u += (u.includes('?') ? '&' : '?') + 'serveo-skip-browser-warning=true';
  }
  return u;
}

// the invite link ALWAYS carries the room code so friends land pre-filled
function joinUrl() {
  return gameUrl() + '/#/join/' + (ROOM || (me && me.room) || '');
}

function updateShareLink() {
  const link = joinUrl();
  const input = $('#shareLinkInput');
  if (input) input.value = link;
  const lobbyInput = $('#lobbyShareLink');
  if (lobbyInput) lobbyInput.value = link;
}

function initShareLink() {
  updateShareLink();
  const copyBtn = $('#copyLinkBtn');
  const sendBtn = $('#sendLinkBtn');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(joinUrl());
      toast('تم نسخ الرابط ✅ أرسله لأقاربي الآن!');
    } catch {
      const input = $('#shareLinkInput');
      input.select(); input.setSelectionRange(0, 99999);
      document.execCommand('copy');
      toast('تم نسخ الرابط ✅');
    }
    SFX.correct();
  });
  if (sendBtn) sendBtn.addEventListener('click', async () => {
    const text = '🎯 تعال العب معي في JSEP — JAMJOM Strategy! افتح الرابط واكتب اسمك وانضم للمسابقة:';
    try {
      if (navigator.share) {
        await navigator.share({ title: 'JSEP — JAMJOM Strategy', text, url: joinUrl() });
        return;
      }
      await navigator.clipboard.writeText(text + ' ' + joinUrl());
      toast('تم نسخ الرابط مع دعوة اللعب ✅');
    } catch {
      prompt('انسخ الرابط وأرسله لأقاربي:', joinUrl());
    }
  });
}

function renderConfigBanner() {
  const chips = $('#configChips');
  if (!chips) return;
  const st = lastSnapshot && lastSnapshot.settings;
  if (!st) { chips.innerHTML = '<span class="muted">جارٍ التحميل...</span>'; return; }
  const cats = (st.categories || []).map(c => CAT_NAMES[c] || c).join(' + ');
  const lvls = (st.levels || []).map(l => LEVEL_NAMES[l] || l).join(' + ');
  const subs = st.subtopics || [];
  const subChip = subs.length
    ? `<span class="cfg-chip" title="${escapeHtml(subs.join('، '))}">🧩 ${subs.length} موضوعًا فرعيًا محددًا</span>` : '';
  chips.innerHTML = `
    <span class="cfg-chip">🏆 ${escapeHtml(st.competitionName || 'JAMJOM Strategy — English Practice')}</span>
    <span class="cfg-chip">📚 ${escapeHtml(cats)}</span>
    ${subChip}
    <span class="cfg-chip">🎯 ${escapeHtml(lvls)}</span>
    <span class="cfg-chip">📝 ${st.willAsk != null ? st.willAsk : st.questionCount} أسئلة${st.willAsk != null && st.willAsk < st.questionCount ? ' ⚠️ (المخزون ' + st.poolSize + ')' : ''}</span>
    <span class="cfg-chip">⏱️ ${st.durationMin ? st.durationMin + ' دقيقة' : 'بدون وقت'}</span>
  `;
}

function initHome() {
  const row = $('#avatarRow');
  row.innerHTML = AVATARS.map(a =>
    `<button class="avatar-opt${a === chosenAvatar ? ' active' : ''}" data-avatar="${a}">${a}</button>`
  ).join('');
  row.addEventListener('click', e => {
    const btn = e.target.closest('.avatar-opt');
    if (!btn) return;
    chosenAvatar = btn.dataset.avatar;
    $$('.avatar-opt').forEach(b => b.classList.toggle('active', b === btn));
    SFX.click();
  });

  $('#startBtn').addEventListener('click', startGame);
  $('#nameInput').addEventListener('keydown', e => { if (e.key === 'Enter') startGame(); });
  initShareLink();

  if (me && me.player) $('#nameInput').value = me.player.name || '';
}

async function startGame() {
  const name = $('#nameInput').value.trim();
  if (!name) {
    $('#joinError').textContent = 'الرجاء إدخال اسمك أولًا ✍️';
    return;
  }
  const code = (($('#roomInput') && $('#roomInput').value) || ROOM || '').trim().toUpperCase();
  if (!code) {
    $('#joinError').textContent = 'أدخل كود الغرفة أولًا 🔑 (يأخذه لك المضيف)';
    return;
  }
  $('#joinError').textContent = '';
  $('#startBtn').disabled = true;
  try {
    const res = await API.post('/api/join', { room: code, name, avatar: chosenAvatar });
    if (res.error) {
      $('#joinError').textContent = res.error;
      return;
    }
    ROOM = res.room || code;
    me = { player: res.player, questions: res.questions, answers: res.answers || {}, room: ROOM };
    store('fq_me', me);
    finishing = false;
    SFX.click();
    location.hash = (res.phase === 'lobby' || res.phase === 'finished') ? '#/lobby' : (res.phase === 'reveal' ? '#/reveal' : (res.player.finished ? '#/result' : '#/quiz'));
  } catch {
    $('#joinError').textContent = 'تعذر الاتصال بالخادم — حاول مرة أخرى';
  } finally {
    $('#startBtn').disabled = false;
  }
}

// deep link: #/join/CODE -> prefill the room code and show the entry form
function handleJoinLink() {
  const h = location.hash || '';
  const m = h.match(/^#\/join\/([A-Za-z0-9]{4,8})/);
  if (m) {
    const code = m[1].toUpperCase();
    ROOM = code;
    const inp = $('#roomInput');
    if (inp) inp.value = code;
    const hint = $('#roomCodeHint');
    if (hint) hint.textContent = '🔑 كود الغرفة: ' + code + ' — اكتب اسمك واضغط «انضم للسباق»';
    location.hash = '#/home';
  }
}

/* ---------------- QUIZ ---------------- */
function currentQuestionIndex() {
  if (!me || !me.questions) return -1;
  // host-paced mode: the whole room shares question order + current index
  const st = lastSnapshot && lastSnapshot.settings;
  if (st && st.pacing === 'sync' && lastSnapshot.quiz && lastSnapshot.quiz.totalQ > 0) {
    if (lastSnapshot.phase === 'finished') return -1;
    return Math.min(lastSnapshot.quiz.currentIdx || 0, me.questions.length - 1);
  }
  return me.questions.findIndex(q => !me.answers || !me.answers[q.id]);
}

function renderQuiz() {
  if (!me || !me.player) { location.hash = '#/home'; return; }
  if (!me.questions || !me.questions.length) {
    // no questions yet — the host has not started (or we are between rounds)
    $('#qCounter').textContent = '⏳ بانتظار الجولة';
    $('#questionText').textContent = 'بانتظار بدء المسابقة من المضيف... 🚀';
    $('#optionsBox').innerHTML = '';
    $('#explainBox').style.display = 'none';
    $('#nextBtn').style.display = 'none';
    return;
  }
  const idx = currentQuestionIndex();
  if (idx === -1) { finishGame(); return; }
  if (lastSnapshot && lastSnapshot.phase === 'finished') { finishGame(); return; }

  // paused by the host — show a clear freeze overlay over the question
  const paused = !!(lastSnapshot && lastSnapshot.quiz && lastSnapshot.quiz.paused);
  let pauseEl = $('#pauseOverlay');
  if (paused) {
    if (!pauseEl) {
      pauseEl = document.createElement('div');
      pauseEl.id = 'pauseOverlay';
      pauseEl.className = 'pause-overlay';
      pauseEl.innerHTML = '<div class="pause-card">⏸️<h2>المسابقة متوقفة مؤقتًا</h2><p>المضيف أوقف الجولة — ستعود فور الاستئناف</p></div>';
      $('#quizScreen') ? $('#quizScreen').appendChild(pauseEl) : document.body.appendChild(pauseEl);
    }
  } else if (pauseEl) pauseEl.remove();

  const q = me.questions[idx];
  const st = lastSnapshot && lastSnapshot.settings;
  const hostPaced = !!(st && st.pacing === 'sync' && lastSnapshot.quiz && lastSnapshot.quiz.totalQ > 0);
  $('#qCounter').textContent = hostPaced
    ? `سؤال ${idx + 1} / ${me.questions.length} — بتحكم المضيف 🎓`
    : `سؤال ${idx + 1} / ${me.questions.length}`;
  $('#qScore').textContent = me.player.score || 0;
  $('#qStreak').textContent = me.player.streak || 0;
  $('#qCategory').textContent = CAT_NAMES[q.category] || q.category || 'عام';
  $('#qType').textContent = q.type || 'اختيار';
  $('#qLevel').textContent = LEVEL_NAMES[q.level] || '—';
  $('#questionText').textContent = q.q;
  const passBox = $('#passageBox');
  if (passBox) {
    if (q.passage) {
      passBox.style.display = 'block';
      passBox.innerHTML = `<b>📖 Reading passage:</b><div dir="ltr" class="passage-text">${escapeHtml(q.passage)}</div>`;
    } else {
      passBox.style.display = 'none';
      passBox.innerHTML = '';
    }
  }
  $('#explainBox').style.display = 'none';
  $('#nextBtn').style.display = 'none';

  if (q.kind === 'text') {
    const mode = q.mode || 'short';
    if (mode === 'chips') {
      // ---- word-arrange mode: tap words to build the answer (no typing) ----
      $('#optionsBox').innerHTML = `
        <div class="muted" style="font-size:0.85rem;margin:2px 0 10px">🧩 اضغط على الكلمات بالترتيب الصحيح — اضغط كلمة في الصندوق لإعادتها</div>
        <div class="chip-strip" id="chipStrip"></div>
        <div class="word-pool" id="wordPool"></div>
        <div class="text-answer">
          <button id="textAnswerBtn" class="big-btn">تحقق ✓</button>
        </div>`;
      const pool = (q.words || []).map((w, i) => ({ w, i, used: false }));
      const strip = [];
      const render = () => {
        const poolEl = $('#wordPool'), stripEl = $('#chipStrip');
        if (!poolEl || !stripEl) return;
        poolEl.innerHTML = pool.map((x, idx) =>
          x.used ? '' : `<button class="word-chip" data-pool="${idx}">${escapeHtml(x.w)}</button>`
        ).join('');
        stripEl.innerHTML = strip.length
          ? strip.map((x, idx) => `<button class="word-chip placed" data-strip="${idx}">${escapeHtml(x.w)}</button>`).join('')
          : '<span class="muted strip-hint">…الجملة المركّبة تظهر هنا</span>';
        poolEl.querySelectorAll('[data-pool]').forEach(b => b.addEventListener('click', () => {
          const x = pool[Number(b.dataset.pool)];
          x.used = true; strip.push(x);
          SFX.click(); render();
        }));
        stripEl.querySelectorAll('[data-strip]').forEach(b => b.addEventListener('click', () => {
          const idx = Number(b.dataset.strip);
          const x = strip.splice(idx, 1)[0];
          if (x) x.used = false;
          SFX.click(); render();
        }));
      };
      render();
      const submit = () => {
        const v = strip.map(x => x.w).join(' ');
        if (!v.trim()) { toast('اختر الكلمات بالترتيب أولًا 🧩'); return; }
        answerQuestion(q, v, $('#textAnswerBtn'));
      };
      $('#textAnswerBtn').addEventListener('click', submit);
    } else {
      // ---- short answer: small inline blank sized for 1-2 words ----
      const isShort = mode !== 'two';
      const inputHtml = `<input id="textAnswerInput" class="blank-input${isShort ? ' blank-1w' : ' blank-2w'}" type="text" dir="ltr"
          autocomplete="off" spellcheck="false" maxlength="${isShort ? 24 : 48}" size="${isShort ? 10 : 18}"
          placeholder="${isShort ? 'كلمة واحدة' : 'كلمتان'}">`;
      const qq = String(q.q || '');
      const inline = qq.includes('___')
        ? qq.split('___').map(escapeHtml).join(' ' + inputHtml + ' ')
        : `<div class="q-sentence" dir="ltr">${escapeHtml(qq)}</div><div class="blank-row">${inputHtml}</div>`;
      $('#optionsBox').innerHTML = `
        <div class="text-answer inline-answer">
          ${inline}
          <button id="textAnswerBtn" class="big-btn">تحقق ✓</button>
        </div>
        <div class="muted" style="font-size:0.8rem;margin-top:8px">💡 ${isShort ? 'اكتب الكلمة الصحيحة فقط' : 'اكتب كلمتين كحد أقصى'} — تُصحَّح إجابتك تلقائيًا</div>`;
      const submit = () => {
        const v = $('#textAnswerInput').value;
        if (!v.trim()) { toast('اكتب إجابتك أولًا ✍️'); return; }
        answerQuestion(q, v, $('#textAnswerBtn'));
      };
      $('#textAnswerBtn').addEventListener('click', submit);
      $('#textAnswerInput').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
      setTimeout(() => { const el = $('#textAnswerInput'); if (el) el.focus(); }, 80);
    }
  } else {
    const letters = ['A', 'B', 'C', 'D'];
    $('#optionsBox').innerHTML = q.choices.map((c, i) =>
      `<button class="option-btn" data-choice="${i}"><span class="option-letter">${letters[i]}</span>${c}</button>`
    ).join('');

    $$('#optionsBox .option-btn').forEach(btn => {
      btn.addEventListener('click', () => answerQuestion(q, Number(btn.dataset.choice), btn));
    });
  }

  questionStartMs = Date.now();
  startTimerBar();
  updateRankChip();
  updateRoundTimers();
}

function startTimerBar() {
  clearInterval(timerInterval);
  const bar = $('#timerBar');
  let lastTick = 30;
  // host-paced: the deadline is the server's per-question timer
  const qz = lastSnapshot && lastSnapshot.quiz;
  const hostDeadline = qz && qz.idxEndsAt > 0 ? qz.idxEndsAt : 0;
  const started = Date.now();
  timerInterval = setInterval(() => {
    const elapsed = Date.now() - questionStartMs;
    const remainPct = Math.max(0, 100 - (elapsed / 30000) * 100);
    bar.style.width = remainPct + '%';
    const secs = Math.ceil((30000 - elapsed) / 1000);
    if (secs <= 5 && secs < lastTick && secs > 0) SFX.tick();
    lastTick = secs;
    if (hostDeadline > 0 && Date.now() > hostDeadline) clearInterval(timerInterval);
    if (elapsed > 60000) clearInterval(timerInterval);
  }, 250);
}

async function answerQuestion(q, answer, btn) {
  $$('#optionsBox .option-btn').forEach(b => b.disabled = true);
  const tIn = $('#textAnswerInput'); if (tIn) tIn.disabled = true;
  const tBtn = $('#textAnswerBtn'); if (tBtn) tBtn.disabled = true;
  const isText = q.kind === 'text';
  const ms = Date.now() - questionStartMs;
  clearInterval(timerInterval);

  try {
    const res = await API.post('/api/answer', {
      playerId: me.player.id, token: me.player.token, qid: q.id,
      ...(isText ? { text: String(answer) } : { choice: Number(answer) }),
      ms
    });
    if (res.error) {
      toast(res.error);
      $$('#optionsBox .option-btn').forEach(b => b.disabled = false);
      if (tIn) tIn.disabled = false;
      if (tBtn) tBtn.disabled = false;
      return;
    }

    me.answers = me.answers || {};
    me.answers[q.id] = { choice: answer, correct: res.correct, ms };
    me.player.score = res.score;
    me.player.streak = res.streak;
    me.player.bestStreak = res.bestStreak;
    me.player.answered = res.answered;
    store('fq_me', me);

    const btns = $$('#optionsBox .option-btn');
    if (res.correct) {
      if (btn && btn.classList) btn.classList.add('correct');
      SFX.correct();
      $('#explainTitle').textContent = `✅ إجابة صحيحة! +${res.gained} نقطة${res.gained > 100 ? ' (منها مكافأة سرعة ⚡)' : ''}`;
    } else {
      if (btn && btn.classList) btn.classList.add('wrong');
      if (!isText && btns[res.correctChoice]) {
        btns[res.correctChoice].classList.add('correct');
        $('#explainTitle').textContent = '❌ إجابة غير صحيحة';
      } else {
        $('#explainTitle').textContent = `❌ إجابة غير صحيحة — الإجابة الصحيحة: ${res.correctText || ''}`;
      }
      SFX.wrong();
    }
    $('#explainText').textContent = res.explain || '';
    $('#explainBox').style.display = 'block';
    $('#qScore').textContent = res.score;
    $('#qStreak').textContent = res.streak;

    const isLast = currentQuestionIndex() === -1;
    const nextBtn = $('#nextBtn');
    nextBtn.style.display = 'inline-block';
    nextBtn.textContent = isLast ? 'عرض النتيجة 🏁' : 'التالي ➜';
    nextBtn.onclick = () => { SFX.click(); renderQuiz(); };
  } catch {
    toast('تعذر الاتصال بالخادم');
    $$('#optionsBox .option-btn').forEach(b => b.disabled = false);
    if (tIn) tIn.disabled = false;
    if (tBtn) tBtn.disabled = false;
  }
}

async function finishGame() {
  if (finishing) return;
  finishing = true;
  try {
    await API.post('/api/finish', { playerId: me.player.id, token: me.player.token });
  } catch { /* ignore */ }
  location.hash = '#/result';
  finishing = false;
}

/* ---------------- RESULT ---------------- */
function computeRank() {
  if (!lastSnapshot || !me) return null;
  const idx = lastSnapshot.players.findIndex(p => p.id === me.player.id);
  return idx === -1 ? null : idx + 1;
}

/* ---------------- REVEAL (sync mode: answer shown to everyone) ---------------- */
function renderReveal() {
  if (!me || !me.player) { location.hash = '#/home'; return; }
  const snap = lastSnapshot;
  const qz = snap && snap.quiz;
  const rv = qz && qz.reveal;
  const box = $('#revealBox');
  if (!box) return;
  const myQs = me.questions || [];
  const qid = rv && rv.qid;
  const q = myQs.find(x => x.id === qid) || myQs[Math.min((qz && qz.currentIdx) || 0, myQs.length - 1)] || null;
  const mine = (me.answers || {})[qid];

  let answerHtml = '⏳';
  if (q && rv && rv.correct) {
    if (rv.correct.kind === 'text') {
      answerHtml = `✍️ <b dir="ltr">${escapeHtml((rv.correct.answers || [])[0] || '')}</b>`;
    } else if (q.choices) {
      const letters = ['A', 'B', 'C', 'D'];
      answerHtml = `🔘 <b dir="ltr">${letters[rv.correct.answer]}) ${escapeHtml(q.choices[rv.correct.answer] || '')}</b>`;
    }
  }
  const rightNames = (rv && rv.rightNames) || [];
  const players = (snap && snap.players) || [];
  const top = players.slice().sort((a, b) => b.score - a.score).slice(0, 5);

  box.innerHTML = `
    <div class="reveal-card">
      <div class="reveal-flag">👀 كشف الإجابة</div>
      <div class="reveal-q" dir="ltr">${q ? escapeHtml(q.q) : ''}</div>
      <div class="reveal-answer">${answerHtml}</div>
      <div class="reveal-me ${mine ? (mine.correct ? 'ok' : 'no') : ''}">
        ${mine ? (mine.correct ? '✅ إجابتك صحيحة! +' + (snap.settings.points || 100) + ' نقطة على الأقل' : '❌ إجابتك غير صحيحة — لا بأس، تعلمنا!') : '⏳ لم تُجب عن هذا السؤال'}
      </div>
      ${rv && rv.explain && rv.explain !== '—' ? `<div class="reveal-explain">💡 ${escapeHtml(rv.explain)}</div>` : ''}
      ${rightNames.length ? `<div class="reveal-right">🎯 أجابوا правильно (${rv.answered} أجابوا): ${rightNames.map(escapeHtml).join('، ')}</div>` : ''}
      <div class="reveal-top">
        <b>🏆 المتصدرون الآن</b>
        ${top.map((p, i) => `<div class="reveal-top-row"><span>${['🥇','🥈','🥉','4️⃣','5️⃣'][i]}</span><span>${p.avatar} ${escapeHtml(p.name)}</span><b>${p.score}</b></div>`).join('')}
      </div>
      <div class="reveal-wait" id="revealWait">⏭️ السؤال التالي خلال ثوانٍ…</div>
    </div>`;
  const wait = $('#revealWait');
  if (wait && adminOk) {
    wait.innerHTML = '<button id="revealNextBtn" class="big-btn">⏭️ السؤال التالي (للمضيف)</button>';
    $('#revealNextBtn').addEventListener('click', async () => {
      const r = await API.post('/api/admin/action', { action: 'next-question' }, adminPin);
      if (r.error) { toast(r.error); return; }
      toast(r.message || 'التالي');
      refreshSnapshot();
    });
  }
}

function renderResult() {
  if (!me || !me.player) { location.hash = '#/home'; return; }
  const p = me.player;
  const total = me.questions.length;
  const correct = p.correct || 0;
  const accuracy = total ? Math.round((correct / total) * 100) : 0;
  const rank = computeRank();

  $('#resultScore').textContent = p.score || 0;
  $('#rCorrect').textContent = `${correct} / ${total}`;
  $('#rAccuracy').textContent = accuracy + '%';
  $('#rStreak').textContent = p.bestStreak || 0;
  $('#rRank').textContent = rank ? `#${rank}` : '-';

  const emoji = $('#resultEmoji');
  const title = $('#resultTitle');
  const timedOut = lastSnapshot && lastSnapshot.phase === 'finished';
  if (accuracy >= 80) {
    emoji.textContent = '🏆';
    title.textContent = timedOut ? 'انتهى الوقت — أداء رائع! 🎉' : 'ممتاز! أداء رائع 🎉';
    SFX.win(); launchConfetti();
  } else if (accuracy >= 50) {
    emoji.textContent = '🌟';
    title.textContent = timedOut ? 'انتهى وقت الجولة! أحسنت 💪' : 'أحسنت! استمر في التدريب 💪';
  } else {
    emoji.textContent = '💪';
    title.textContent = timedOut ? 'انتهى وقت الجولة! التدريب يصنع البطل' : 'بداية جيدة — التدريب يصنع البطل!';
  }
}

$('#againBtn').addEventListener('click', () => {
  // legacy button -> point users at the end options
  const eo = $('#endOptions');
  if (eo) { eo.scrollIntoView({ behavior: 'smooth' }); eo.classList.remove('pulse'); void eo.offsetWidth; eo.classList.add('pulse'); }
});

/* end-of-competition options (host): replay / new game / close room */
async function ensureAdminForEnd() {
  if (adminOk) return true;
  const pin = (adminPin || prompt('أدخل رمز التحكم (للمضيف):') || '').trim();
  if (!pin) return false;
  const r = await API.post('/api/admin/login', { pin });
  if (!r.ok) { toast('رمز التحكم غير صحيح'); return false; }
  adminPin = pin; adminOk = true;
  return true;
}
async function endDo(action, confirmMsg) {
  if (!(await ensureAdminForEnd())) return;
  if (!confirm(confirmMsg)) return;
  const r = await API.post('/api/admin/action', { action });
  if (r.error) { toast(r.error); return; }
  toast(r.message || 'تم');
  if (action === 'close-room') {
    ROOM = ''; me = null;
    localStorage.removeItem('fq_me');
    location.hash = '#/home';
    return;
  }
  location.hash = '#/lobby';
  refreshSnapshot();
}
$('#exitBtn') && $('#exitBtn').addEventListener('click', () => {
  if (!confirm('الخروج وبدء جلسة جديدة؟ (تنتهي مشاركتك في هذه المسابقة)')) return;
  localStorage.removeItem('fq_me');
  me = null;
  ROOM = '';
  location.hash = '#/home';
  toast('👋 يمكنك الانضمام من جديد بنفس الاسم أو اسم آخر');
});
$('#endReplayBtn') && $('#endReplayBtn').addEventListener('click', () =>
  endDo('replay', '🔄 إعادة نفس المسابقة — تُصفَّر النقاط والإجابات ويعود الجميع للوبي. متابعة؟'));
$('#endNewBtn') && $('#endNewBtn').addEventListener('click', () =>
  endDo('new-game', '🆕 مسابقة جديدة — تُمسح الجلسة بالكامل (اللاعبون يعيدون الدخول). متابعة؟'));
$('#endCloseBtn') && $('#endCloseBtn').addEventListener('click', () =>
  endDo('close-room', '🔒 إغلاق الغرفة نهائيًا ومسح كل شيء؟'));

$('#shareBtn').addEventListener('click', async () => {
  if (!me || !me.player) return;
  const p = me.player;
  const total = me.questions.length;
  const rank = computeRank();
  const text =
    `🏆 نتائج JSEP — JAMJOM Strategy 🏆\n` +
    `اللاعب: ${p.name} ${p.avatar}\n` +
    `النقاط: ${p.score} ⭐\n` +
    `الإجابات الصحيحة: ${p.correct}/${total} (${total ? Math.round((p.correct / total) * 100) : 0}%)\n` +
    `أطول سلسلة: ${p.bestStreak || 0} 🔥\n` +
    `الترتيب: ${rank ? '#' + rank : '-'}\n` +
    `---\nشاركوني التحدي! 🎮`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'نتيجتي في تحدي الإنجليزية', text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('تم نسخ النتيجة ✅ يمكنك مشاركتها الآن');
  } catch {
    prompt('انسخ نتيجتك:', text);
  }
});

/* ---------------- BOARD ---------------- */
function renderBoard() {
  if (!lastSnapshot) return;
  const players = lastSnapshot.players || [];
  if (!lastSnapshot.playersVisible) {
    $('#podium').innerHTML = '<div class="muted">🔒 اللوحة مخفية — الأسماء والنتائج تظهر للمتسابقين المنضمين للجولة فقط</div>';
    $('#boardBody').innerHTML = '<tr><td colspan="7" class="muted">🔒 انضم إلى المسابقة لرؤية الترتيب المباشر</td></tr>';
    $('#statsBody').innerHTML = '<tr><td colspan="7" class="muted">🔒 الإحصائيات تظهر بعد الانضمام</td></tr>';
    return;
  }

  const medals = ['🥇', '🥈', '🥉'];
  const classes = ['first', 'second', 'third'];
  $('#podium').innerHTML = players.slice(0, 3).map((p, i) => `
    <div class="podium-item ${classes[i]}">
      <div class="podium-medal">${medals[i]}</div>
      <div class="podium-emoji">${p.avatar}</div>
      <div class="podium-name">${escapeHtml(p.name)}</div>
      <div class="podium-score">${p.score} ⭐</div>
      <div class="muted">${p.correct}/${p.total} صحيحة ${p.finished ? '🏁' : ''}</div>
    </div>
  `).join('') || '<div class="muted">لا يوجد لاعبون بعد</div>';

  $('#boardBody').innerHTML = players.map((p, i) => {
    const acc = p.total ? Math.round((p.correct / p.total) * 100) : 0;
    const prog = p.total ? Math.round((p.answered / p.total) * 100) : 0;
    const badge = i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : '';
    const you = me && p.id === me.player.id ? 'you-row' : '';
    return `
      <tr class="${you}">
        <td><span class="rank-badge ${badge}">${i + 1}</span></td>
        <td><div class="player-cell"><span class="emoji">${p.avatar}</span><span>${escapeHtml(p.name)}</span></div></td>
        <td><b style="color:var(--accent2)">${p.score}</b></td>
        <td>
          <div class="progress-track"><div class="progress-fill" style="width:${prog}%"></div></div>
          <small class="muted">${p.answered}/${p.total}${p.finished ? ' 🏁' : ''}</small>
        </td>
        <td>${p.correct}</td>
        <td>${acc}%</td>
        <td>${p.streak > 0 ? '🔥' + p.streak : '-'}</td>
      </tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">لا يوجد لاعبون بعد</td></tr>';

  $('#statsBody').innerHTML = (lastSnapshot.stats || []).map((s, i) => {
    const acc = s.totalAnswered ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0;
    return `
      <tr>
        <td><span class="rank-badge ${i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : ''}">${i + 1}</span></td>
        <td><div class="player-cell"><span class="emoji">${s.avatar || '😀'}</span><span>${escapeHtml(s.name)}</span></div></td>
        <td><b style="color:var(--accent2)">${s.totalScore}</b></td>
        <td>${s.games}</td>
        <td>${s.wins || 0}</td>
        <td>${s.bestScore}</td>
        <td>${acc}%</td>
      </tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">لا توجد إحصائيات بعد</td></tr>';

  $('#boardUpdated').textContent = 'آخر تحديث: ' + new Date().toLocaleTimeString('ar');
  updateRoundTimers();
}

function renderHomeMini() {
  const box = $('#homeMiniBoard');
  if (!box) return;
  const players = (lastSnapshot && lastSnapshot.players) || [];
  if (!lastSnapshot || !lastSnapshot.playersVisible) {
    const n = lastSnapshot ? (lastSnapshot.playerCount || 0) : 0;
    box.innerHTML = `<div class="muted">🔒 ${n ? n + ' متسابق في الجولة الحالية' : 'لا يوجد متسابقون بعد'} — انضم لرؤية اللوحة المباشرة!</div>`;
    return;
  }
  if (!players.length) {
    box.innerHTML = '<div class="muted">لا يوجد لاعبون بعد — كن الأول!</div>';
    return;
  }
  box.innerHTML = players.slice(0, 5).map((p, i) => `
    <div class="mini-row">
      <div class="mini-rank">${i + 1}</div>
      <div style="font-size:1.3rem">${p.avatar}</div>
      <div class="mini-name">${escapeHtml(p.name)}</div>
      <div class="mini-score">${p.score} ⭐</div>
    </div>`).join('');
}

function updateRankChip() {
  if (!lastSnapshot || !me) return;
  const idx = lastSnapshot.players.findIndex(p => p.id === me.player.id);
  $('#qRank').textContent = idx === -1 ? '-' : `#${idx + 1}`;
}

/* ---------------- ADMIN ---------------- */
// host PIN lives in MEMORY ONLY — closing or refreshing the page logs the host out
let adminPin = '';
let adminOk = false;

function readChipSelection() {
  const cats = $$('#catChips .sel-chip.active').map(b => b.dataset.cat);
  const lvls = $$('#lvlChips .sel-chip.active').map(b => b.dataset.lvl);
  // subtopics: union of active chips; empty array = all subtopics (no filtering)
  const activeSubs = $$('#subtopicBox .sub-chip.active:not(.all-chip)').map(b => b.dataset.sub);
  const allSubsOfCats = cats.flatMap(c => (SUBTOPIC_META[c] ? SUBTOPIC_META[c].subs.map(s => s.k) : []));
  const allActive = activeSubs.length >= allSubsOfCats.length;
  const subtopics = allActive ? [] : activeSubs;
  return { categories: cats, levels: lvls, subtopics };
}

function renderSubtopics(preserve) {
  const box = $('#subtopicBox');
  if (!box) return;
  const cats = $$('#catChips .sel-chip.active').map(b => b.dataset.cat);
  const prevActive = preserve
    ? new Set($$('#subtopicBox .sub-chip.active').map(b => b.dataset.sub || b.dataset.all))
    : null;
  box.innerHTML = cats.map(c => {
    const meta = SUBTOPIC_META[c];
    if (!meta) return '';
    return `<div class="sub-row" data-cat="${c}">
      <span class="sub-label">${meta.label}</span>
      <button class="sub-chip all-chip active" data-all="${c}">✅ الكل</button>
      ${meta.subs.map(s => `<button class="sub-chip active" data-sub="${s.k}">${s.l}</button>`).join('')}
    </div>`;
  }).join('');
  if (prevActive) {
    $$('#subtopicBox .sub-chip').forEach(b => {
      const key = b.dataset.sub || b.dataset.all;
      b.classList.toggle('active', prevActive.has(key));
    });
    // keep at least the "all" chip of each row active as fallback
    $$('#subtopicBox .sub-row').forEach(row => {
      if (!row.querySelector('.sub-chip.active')) {
        row.querySelectorAll('.sub-chip').forEach(b => b.classList.add('active'));
      }
    });
  }
}

function initAdminChips() {
  $$('#catChips .sel-chip, #lvlChips .sel-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      // keep at least one active per group
      const group = chip.parentElement;
      const actives = group.querySelectorAll('.sel-chip.active');
      if (chip.classList.contains('active') && actives.length === 1) {
        toast('يجب اختيار عنصر واحد على الأقل');
        return;
      }
      chip.classList.toggle('active');
      if (chip.dataset.cat) renderSubtopics(true);
      SFX.click();
    });
  });
  renderSubtopics();

  const box = $('#subtopicBox');
  if (box) box.addEventListener('click', e => {
    const chip = e.target.closest('.sub-chip');
    if (!chip) return;
    const row = chip.closest('.sub-row');
    if (chip.classList.contains('all-chip')) {
      const turnOn = !chip.classList.contains('active') || !row.querySelectorAll('.sub-chip.active:not(.all-chip)').length;
      row.querySelectorAll('.sub-chip').forEach(b => b.classList.toggle('active', turnOn));
    } else {
      chip.classList.toggle('active');
      const subs = row.querySelectorAll('.sub-chip.active:not(.all-chip)');
      if (!subs.length) {
        // never allow an empty row: re-activate everything in this row
        row.querySelectorAll('.sub-chip').forEach(b => b.classList.add('active'));
        toast('لا يمكن حذف موضوع كامل — استخدم فئات الأسئلة للحذف');
      }
      const allBtn = row.querySelector('.all-chip');
      const total = row.querySelectorAll('.sub-chip:not(.all-chip)').length;
      if (allBtn) allBtn.classList.toggle('active', row.querySelectorAll('.sub-chip.active:not(.all-chip)').length === total);
    }
    SFX.click();
  });
}

function updatePoolInfo(pool, willAsk) {
  const el = $('#poolInfo');
  if (!el) return;
  const st = lastSnapshot && lastSnapshot.settings;
  const p = pool ?? (st ? st.poolSize : null);
  const w = willAsk ?? (st ? st.willAsk : null);
  if (p == null) { el.textContent = ''; return; }
  const want = st ? st.questionCount : (w || 0);
  if (w < want) {
    el.classList.add('warn');
    el.textContent = `⚠️ المخزون لهذه الفلاتر = ${p} سؤال فقط — كل متسابق سيُسأل ${w} سؤالًا (أقل من ${want}). وسّع الاختيار للمزيد!`;
  } else {
    el.classList.remove('warn');
    el.textContent = `📊 المخزون لهذه الفلاتر: ${p} سؤال — كل متسابق سيُسأل ${w} سؤالًا ✅`;
  }
}

function syncAdminForm() {
  const st = lastSnapshot && lastSnapshot.settings;
  if (!st) return;
  $$('#catChips .sel-chip').forEach(c => c.classList.toggle('active', (st.categories || []).includes(c.dataset.cat)));
  $$('#lvlChips .sel-chip').forEach(l => l.classList.toggle('active', (st.levels || []).includes(l.dataset.lvl)));
  $('#qCountSelect').value = st.questionCount;
  if ($('#qCountSelect').value !== String(st.questionCount)) {
    // older saved value (e.g. 8) that is not in the option list -> pick closest
    $('#qCountSelect').value = st.questionCount > 30 ? 50 : st.questionCount > 20 ? 30 : st.questionCount > 15 ? 20 : st.questionCount > 10 ? 15 : st.questionCount > 5 ? 10 : 5;
  }
  $('#durationSelect').value = st.durationMin || 0;
  const pacingSel = $('#pacingSelect'); if (pacingSel) pacingSel.value = st.pacing === 'sync' ? 'sync' : 'self';
  const pqSel = $('#perQSelect'); if (pqSel) pqSel.value = String(st.perQuestionSec || 30);
  const rvSel = $('#revealSecSelect'); if (rvSel) rvSel.value = String(st.revealSec || 10);
  const ptsSel = $('#pointsSelect'); if (ptsSel) ptsSel.value = String(st.points || 100);
  const ljIn = $('#allowLateJoinChk'); if (ljIn) ljIn.checked = st.allowLateJoin === true;
  const mpIn = $('#maxPlayersInput'); if (mpIn) mpIn.value = st.maxPlayers || 0;
  const lobbyBtn = $('#lobbyToggleBtn');
  if (lobbyBtn) lobbyBtn.textContent = st.lobbyOpen === false ? '🔒 فتح غرفة الانتظار' : '🔓 إغلاق غرفة الانتظار';
  const cn = $('#compNameInput');
  if (cn && st.competitionName) cn.value = st.competitionName;
  renderSubtopics();
  updatePoolInfo();
  const subs = st.subtopics || [];
  if (subs.length) {
    $$('#subtopicBox .sub-chip').forEach(b => {
      if (b.classList.contains('all-chip')) b.classList.remove('active');
      else b.classList.toggle('active', subs.includes(b.dataset.sub));
    });
  }
}

async function renderAdmin() {
  try {
    const boot = await API.get('/api/bootstrap');
    if (!boot.pinConfigured) {
      $('#adminSetupCard').style.display = 'block';
      $('#adminLoginCard').style.display = 'none';
      $('#adminDash').style.display = 'none';
      return;
    }
    $('#adminSetupCard').style.display = 'none';
    if (adminPin) {
      const r = await API.post('/api/admin/login', { pin: adminPin });
      if (r.ok) adminOk = true;
    }
    if (adminOk) {
      $('#adminLoginCard').style.display = 'none';
      $('#adminDash').style.display = 'block';
      syncAdminForm();
      loadRooms();
      loadAdminDetail();
    } else {
      $('#adminLoginCard').style.display = 'block';
      $('#adminDash').style.display = 'none';
    }
  } catch {
    toast('تعذر الاتصال بالخادم');
  }
}

$('#setupPinBtn').addEventListener('click', async () => {
  const pin = $('#newPinInput').value.trim();
  if (pin.length < 4) { toast('الرمز يجب أن يكون 4 أحرف على الأقل'); return; }
  const r = await API.post('/api/admin/setup', { pin });
  if (r.error) { toast(r.error); return; }
  adminPin = pin;
  adminOk = true;
  toast('تم إنشاء رمز التحكم بنجاح ✅');
  renderAdmin();
});

$('#loginBtn').addEventListener('click', adminLogin);
$('#pinInput').addEventListener('keydown', e => { if (e.key === 'Enter') adminLogin(); });

$('#logoutAdminBtn').addEventListener('click', () => {
  adminPin = '';
  adminOk = false;
  toast('تم الخروج من وضع المضيف 🚪');
  renderAdmin();   // back to the PIN login card
});

async function adminLogin() {
  const pin = $('#pinInput').value.trim();
  const r = await API.post('/api/admin/login', { pin });
  if (r.ok) {
    adminPin = pin;
    adminOk = true;
    $('#loginError').textContent = '';
    renderAdmin();
    toast('أهلًا بك أيها المضيف 🎛️');
  } else {
    $('#loginError').textContent = r.error || 'رمز غير صحيح';
    SFX.wrong();
  }
}

async function loadAdminDetail() {
  if (!adminOk) return;
  try {
    const d = await API.post('/api/admin/detail', {});
    if (d.error) return;
    $('#aPlayers').textContent = d.players.length;
    $('#aFinished').textContent = d.players.filter(p => p.finished).length;
    $('#aPhase').textContent = d.phase === 'playing' ? '🟢 جارية' : d.phase === 'reveal' ? '👀 كشف' : d.phase === 'finished' ? '🏁 منتهية' : '⏳ لوبي';
    updateRoundTimers();

    const qids = d.questionIds || [];
    const qmap = Object.fromEntries((d.questions || []).map(q => [q.id, q]));
    $('#detailHead').innerHTML =
      '<tr><th>اللاعب</th><th>النقاط</th>' +
      qids.map(qid => {
        const q = qmap[qid];
        return `<th title="${escapeHtml(q ? q.q : qid)}">${(q && q.category ? CAT_NAMES[q.category].split(' ')[0] : '')} ${qids.indexOf(qid) + 1}</th>`;
      }).join('') + '</tr>';
    $('#detailBody').innerHTML = d.players.map(p => {
      const cells = qids.map(qid => {
        const a = (p.answers || {})[qid];
        if (!a) return '<td class="muted">·</td>';
        return a.correct
          ? '<td style="color:#22c55e;font-weight:800">✅</td>'
          : '<td style="color:#ef4444;font-weight:800">❌</td>';
      }).join('');
      return `<tr>
        <td><div class="player-cell"><span class="emoji">${p.avatar}</span><span>${escapeHtml(p.name)}</span>${p.online ? ' 🟢' : ' ⚪'}${p.chatMuted ? ' 🔇' : ''}${p.micMuted ? ' 🎤🔇' : ''}</div>
          <div class="row-actions">
            <button class="mini-btn warn" data-kick="${p.id}">👢 طرد</button>
            <button class="mini-btn" data-mute="${p.id}">${p.chatMuted ? '🔊 فك الكتم' : '🔇 كتم النص'}</button>
            <button class="mini-btn" data-micmute="${p.id}">${p.micMuted ? '🎤 فتح المايك' : '🎤🔇 كتم المايك'}</button>
          </div></td>
        <td><b style="color:var(--accent2)">${p.score}</b></td>${cells}</tr>`;
    }).join('') || '<tr><td colspan="99" class="muted">لا يوجد لاعبون</td></tr>';

    // kick / mute-chat actions
    $$('#detailBody [data-kick]').forEach(b => b.addEventListener('click', async () => {
      const name = b.closest('tr').querySelector('.player-cell span:nth-child(2)').textContent;
      if (!confirm(`طرد ${name} من الغرفة؟`)) return;
      const r = await API.post('/api/admin/action', { action: 'kick', playerId: b.dataset.kick }, adminPin);
      toast(r.message || r.error);
      loadAdminDetail();
    }));
    $$('#detailBody [data-mute]').forEach(b => b.addEventListener('click', async () => {
      const muted = b.textContent.includes('🔇');
      const r = await API.post('/api/admin/action', { action: 'mute-chat', playerId: b.dataset.mute, muted }, adminPin);
      toast(r.message || r.error);
      loadAdminDetail();
    }));
    $$('#detailBody [data-micmute]').forEach(b => b.addEventListener('click', async () => {
      const muted = b.textContent.includes('🔇');
      const r = await API.post('/api/admin/action', { action: 'mute-mic', playerId: b.dataset.micmute, muted }, adminPin);
      toast(r.message || r.error);
      loadAdminDetail();
    }));
  } catch { /* ignore */ }
}

$$('[data-action]').forEach(btn => {
  btn.addEventListener('click', async () => {
    const action = btn.dataset.action;
    SFX.click();

    if (action === 'configure') {
      const sel = readChipSelection();
      if (!sel.categories.length || !sel.levels.length) {
        toast('اختر نوع سؤال ومستوى واحدًا على الأقل');
        return;
      }
      const r = await API.post('/api/admin/action', {
        action: 'configure',
        categories: sel.categories,
        levels: sel.levels,
        subtopics: sel.subtopics,
        competitionName: ($('#compNameInput') ? $('#compNameInput').value.trim() : '') || undefined,
        count: parseInt($('#qCountSelect').value, 10),
        durationMin: parseInt($('#durationSelect').value, 10),
        pacing: $('#pacingSelect') ? $('#pacingSelect').value : 'self',
        perQuestionSec: $('#perQSelect') ? parseInt($('#perQSelect').value, 10) : 30,
        revealSec: $('#revealSecSelect') ? parseInt($('#revealSecSelect').value, 10) : 10,
        points: $('#pointsSelect') ? parseInt($('#pointsSelect').value, 10) : 100,
        allowLateJoin: $('#allowLateJoinChk') ? $('#allowLateJoinChk').checked : false,
        maxPlayers: $('#maxPlayersInput') ? Math.max(0, Math.min(200, parseInt($('#maxPlayersInput').value, 10) || 0)) : 0
      }, adminPin);
      if (r.error) { toast(r.error); return; }
      const poolInfo = r.poolSize ? ` — المخزون المتاح: ${r.poolSize} سؤال` : '';
      toast((r.message || 'تم حفظ الإعدادات ✅') + poolInfo);
      $('#configMsg').textContent = '✅ ' + (r.message || 'تم الحفظ') + poolInfo + ' — اضغط «🚀 ابدأ المسابقة» لتطبيقها على الجميع.';
      updatePoolInfo(r.poolSize, r.maxQuestions);
      SFX.correct();
      refreshSnapshot();
      return;
    }

    if (action === 'report') {
      const d = await API.get('/api/admin/detail');
      const lines = ['📋 تقرير JSEP — JAMJOM Strategy', '========================'];
      d.players.slice().sort((a, b) => b.score - a.score).forEach((p, i) => {
        const acc = p.total ? Math.round((p.correct / p.total) * 100) : 0;
        lines.push(`${i + 1}. ${p.name} ${p.avatar} — ${p.score} نقطة | ${p.correct}/${p.total} (${acc}%) ${p.finished ? '🏁' : ''}`);
      });
      lines.push('========================');
      (d.stats || []).slice(0, 10).forEach((s, i) => {
        const acc = s.totalAnswered ? Math.round((s.totalCorrect / s.totalAnswered) * 100) : 0;
        lines.push(`📈 ${i + 1}. ${s.name}: ${s.totalScore} نقطة كلية | ${s.games} جولة | ${s.wins || 0} فوز | دقة ${acc}%`);
      });
      const text = lines.join('\n');
      try {
        await navigator.clipboard.writeText(text);
        toast('تم نسخ التقرير الشامل ✅');
      } catch {
        prompt('انسخ التقرير:', text);
      }
      return;
    }

    if (action === 'start-round') {
      if (!confirm('سيتم تصفير نقاط الجميع وبدء جولة جديدة بالإعدادات الحالية. هل أنت متأكد؟')) return;
    }
    if (action === 'clear-stats') {
      if (!confirm('هل أنت متأكد؟ سيتم مسح كل الإحصائيات والسجل نهائيًا.')) return;
    }
    if (action === 'clear-players') {
      if (!confirm('سيتم مسح جميع اللاعبين من الجولة الحالية. متأكد؟')) return;
    }

    const r = await API.post('/api/admin/action', { action }, adminPin);
    if (r.error) { toast(r.error); return; }
    toast(r.message || 'تم ✅');
    $('#adminMsg').textContent = r.message || 'تم';
    SFX.correct();
    loadAdminDetail();
    refreshSnapshot();
  });
});

/* ---------------- STAGE ---------------- */
function renderStage() {
  if (!lastSnapshot) return;
  const players = lastSnapshot.players || [];
  if (!lastSnapshot.playersVisible) {
    $('#stagePodium').innerHTML = '<div class="muted">🔒 انضم للمسابقة لعرض النتائج</div>';
    $('#stageBody').innerHTML = '<tr><td class="muted">🔒 النتائج مخفية حتى الانضمام</td></tr>';
    return;
  }
  const medals = ['🥇', '🥈', '🥉'];
  const classes = ['first', 'second', 'third'];
  $('#stagePodium').innerHTML = players.slice(0, 3).map((p, i) => `
    <div class="podium-item ${classes[i]}">
      <div class="podium-medal">${medals[i]}</div>
      <div class="podium-emoji">${p.avatar}</div>
      <div class="podium-name">${escapeHtml(p.name)}</div>
      <div class="podium-score">${p.score} ⭐</div>
    </div>`).join('') || '<div class="muted">بانتظار اللاعبين...</div>';

  $('#stageBody').innerHTML = players.map((p, i) => `
    <tr>
      <td style="width:70px"><span class="rank-badge ${i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : ''}">${i + 1}</span></td>
      <td style="text-align:right"><b>${p.avatar} ${escapeHtml(p.name)}</b></td>
      <td style="color:var(--accent2);font-weight:900">${p.score} ⭐</td>
      <td>${p.correct}/${p.total}</td>
      <td>${p.finished ? '🏁' : `${p.answered}/${p.total}`}</td>
    </tr>`).join('') || '<tr><td class="muted">لا يوجد لاعبون</td></tr>';
  updateRoundTimers();
}

/* ---------------- v4: live race strip (battery progress + lightning) ---------------- */
const racePrev = {};   // playerId -> { answered, streak, boltUntil }
function renderRaceStrip() {
  const strip = $('#raceStrip');
  if (!strip) return;
  const players = (lastSnapshot && lastSnapshot.players) || [];
  if (!players.length) { strip.style.display = 'none'; return; }

  const now = Date.now();
  const cells = players.map(p => {
    const total = p.total || (me && me.questions ? me.questions.length : 0) || 10;
    const answered = p.answered || 0;
    const pct = Math.min(100, Math.round((answered / total) * 100));
    const prev = racePrev[p.id] || { answered: 0, streak: 0, boltUntil: 0 };
    const delta = answered - prev.answered;
    let streak = prev.streak;
    if (delta > 0) streak += 1; else streak = 0;
    // ⚡ when this competitor is advancing fast
    if (delta >= 2 || (streak >= 2 && delta >= 1)) prev.boltUntil = now + 5500;
    racePrev[p.id] = { answered, streak, boltUntil: prev.boltUntil };
    const bolt = now < prev.boltUntil;
    const bClass = p.finished ? 'b-done' : pct >= 80 ? 'b-4' : pct >= 55 ? 'b-3' : pct >= 30 ? 'b-2' : 'b-1';
    return `
      <div class="race-p${bolt ? ' bolted' : ''}" title="${escapeHtml(p.name)} — ${answered}/${total}">
        <span class="race-name">${p.avatar} ${escapeHtml(p.name)}</span>
        <div class="battery ${bClass}"><div class="battery-fill" style="width:${pct}%"></div></div>
        <span class="battery-pct">${pct}%</span>
        ${bolt ? '<span class="bolt">⚡</span>' : ''}
        ${p.finished ? '<span class="race-flag">🏁</span>' : ''}
      </div>`;
  }).join('');
  strip.innerHTML = `<span class="race-title">🏁 السباق المباشر:</span>` + cells;
  strip.style.display = 'flex';
}

/* ---------------- v5: LOBBY (waiting room) ---------------- */
function renderLobby() {
  updateShareLink();
  const st = lastSnapshot && lastSnapshot.settings;
  if (st && $('#lobbyCompName')) {
    $('#lobbyCompName').textContent = st.competitionName || 'JAMJOM Strategy — English Practice';
  }
  const phase = lastSnapshot && lastSnapshot.phase;
  const statusEl = $('#lobbyStatus');
  if (statusEl) {
    statusEl.textContent = phase === 'playing'
      ? '🚀 المسابقة جارية! استعد...'
      : phase === 'finished'
        ? '🏁 انتهت الجولة — بانتظار المضيف لبدء سباق جديد 🚀'
        : 'انضممت بنجاح! بانتظار المضيف لبدء المسابقة... 🚀';
  }
  const players = (lastSnapshot && lastSnapshot.players) || [];
  const visible = !!(lastSnapshot && lastSnapshot.playersVisible);
  const count = lastSnapshot ? (lastSnapshot.playerCount ?? players.length) : 0;
  if ($('#lobbyCount')) $('#lobbyCount').textContent = count;
  // ready system: who is ready in the lobby
  const readyCount = players.filter(p => p.ready).length;
  if ($('#lobbyReadyCount')) $('#lobbyReadyCount').textContent = visible ? `${readyCount} / ${count} جاهز` : '';
  const myReady = me && me.player && players.find(p => p.id === me.player.id && p.ready);
  const rBtn = $('#readyBtn');
  if (rBtn) {
    rBtn.style.display = me && me.player && phase === 'lobby' ? 'inline-flex' : 'none';
    rBtn.textContent = myReady ? '✅ أنا جاهز (إلغاء)' : '✋ أنا جاهز!';
    rBtn.classList.toggle('ready-on', !!myReady);
  }
  const box = $('#lobbyPlayers');
  if (box) {
    box.innerHTML = visible
      ? (players.map(p => `
          <div class="lobby-p${me && p.id === me.player.id ? ' me' : ''}">
            <span>${p.avatar}</span><span>${escapeHtml(p.name)}</span>
            <small>${p.ready ? '✅ جاهز' : '⏳'}</small>${me && p.id === me.player.id ? '<small>(أنت)</small>' : ''}
          </div>`).join('') || '<div class="muted">لا أحد بعد — كن أول المنضمين!</div>')
      : '<div class="muted">🔒 قائمة المتسابقين تظهر بعد انضمامك للمسابقة</div>';
  }
}

// lobby share buttons — same invite as the home share card
$('#lobbyCopyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(joinUrl());
    toast('تم نسخ الرابط ✅ أرسله لأصدقائك');
    SFX.correct();
  } catch {
    prompt('انسخ الرابط:', joinUrl());
  }
});
$('#lobbyShareBtn').addEventListener('click', async () => {
  const text = '🎯 تعال العب معي في JSEP — JAMJOM Strategy! افتح الرابط واكتب اسمك وانضم للمسابقة:';
  try {
    if (navigator.share) {
      await navigator.share({ title: 'JSEP — JAMJOM Strategy', text, url: joinUrl() });
      return;
    }
    await navigator.clipboard.writeText(text + ' ' + joinUrl());
    toast('تم نسخ الدعوة مع الرابط ✅');
  } catch {
    prompt('انسخ الرابط:', joinUrl());
  }
});

$('#lobbyStartBtn').addEventListener('click', async () => {
  if (!adminOk) {
    const pin = (adminPin || prompt('أدخل رمز التحكم (للمضيف):') || '').trim();
    if (!pin) return;
    const r = await API.post('/api/admin/login', { pin });
    if (!r.ok) { toast('رمز التحكم غير صحيح'); return; }
    adminPin = pin;
    adminOk = true;
  }
  if (!confirm('سيبدأ السباق للجميع الآن — تأكيد؟')) return;
  const r = await API.post('/api/admin/action', { action: 'start-round' }, adminPin);
  if (r.error) { toast(r.error); return; }
  toast(r.message || '🚀 بدأت المسابقة!');
  refreshSnapshot();
});

/* ---------------- snapshot polling ---------------- */
async function refreshSnapshot() {
  try {
    const pid = me && me.player ? me.player.id : '';
    const ptk = me && me.player ? me.player.token : '';
    const snap = await API.get('/api/snapshot' + (pid ? '?player=' + pid + '&token=' + ptk : ''));
    const hadSnap = !!lastSnapshot;
    const prevRoundStart = hadSnap && lastSnapshot.settings ? lastSnapshot.settings.roundStartedAt : null;
    lastSnapshot = snap;
    lastSnapshotLocalAt = Date.now();
    const curView = (location.hash || '#/home').replace('#/', '').split('?')[0] || 'home';
    const socialView = ['home', 'lobby', 'quiz', 'result', 'reveal'].includes(curView);

    // a NEW round started (host pressed start) — everyone re-syncs
    const newRound = hadSnap && prevRoundStart !== null && snap.settings &&
      snap.settings.roundStartedAt !== prevRoundStart && snap.phase === 'playing';

    if (me && me.player && snap.me) {
      const changed = newRound ||
        snap.me.total !== (me.questions ? me.questions.length : 0) ||
        snap.me.answered < Object.keys(me.answers || {}).length;
      if (changed) {
        const res = await API.post('/api/join', {
          name: me.player.name, avatar: me.player.avatar
        });
        if (!res.error) {
          me = { player: res.player, questions: res.questions, answers: res.answers || {} };
          store('fq_me', me);
          if (location.hash.includes('quiz')) renderQuiz();
        }
      } else {
        me.player.score = snap.me.score;
        me.player.correct = snap.me.correct;
        me.player.streak = snap.me.streak;
        me.player.bestStreak = snap.me.bestStreak;
        me.player.finished = snap.me.finished;
      }
    }

    const hasQ = !!(me && me.questions && me.questions.length);

    // ---- FULL session lifecycle auto-routing (joined players, social views only) ----
    if (me && me.player && socialView) {
      if (newRound && snap.phase === 'playing') {
        toast('🚀 بدأت مسابقة جديدة للجميع!');
        location.hash = '#/quiz';
        return;
      }
      if (snap.phase === 'lobby') {
        if (curView !== 'lobby') { location.hash = '#/lobby'; return; }
      } else if (snap.phase === 'playing') {
        if (curView === 'lobby' && hasQ) { location.hash = '#/quiz'; return; }
        if (curView === 'reveal') { location.hash = '#/quiz'; return; }
        if (curView === 'result' && !me.player.finished && hasQ && snap.me && !snap.me.finished) {
          location.hash = '#/quiz';
          return;
        }
      } else if (snap.phase === 'reveal') {
        // sync mode: everyone watches the answer reveal together
        if (curView !== 'reveal') { location.hash = '#/reveal'; return; }
      } else if (snap.phase === 'finished') {
        if (curView === 'quiz' || curView === 'reveal') {
          if (!finishing) { toast('🏁 انتهت المسابقة!'); finishGame(); }
          return;
        }
        if (curView === 'lobby' && hasQ) { location.hash = '#/result'; return; }
      }
    }

    const view = (location.hash || '#/home').replace('#/', '').split('?')[0] || 'home';
    renderRaceStrip();
    if (view === 'board') renderBoard();
    if (view === 'stage') renderStage();
    if (view === 'lobby') renderLobby();
    if (view === 'home') { renderHomeMini(); renderConfigBanner(); updateShareLink(); }
    if (view === 'quiz') { updateRankChip(); }
    if (view === 'reveal') renderReveal();
    updateRoundTimers();

    // host-paced / pause live transitions: re-render the quiz on any question/pause change
    const quizKey = `${snap.quiz ? snap.quiz.currentIdx : -1}|${snap.quiz ? snap.quiz.paused : 0}|${snap.phase}`;
    if (view === 'quiz' && window._lastQuizKey && window._lastQuizKey !== quizKey) {
      renderQuiz();
    }
    window._lastQuizKey = quizKey;

    // live text chat + host quick controls
    renderChat();
    renderHostBar();
  } catch { /* silent */ }
}

/* ---------------- LIVE TEXT CHAT ---------------- */
function renderChat() {
  const box = $('#chatMessages');
  if (!box || !lastSnapshot) return;
  const msgs = lastSnapshot.chat || [];
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const html = msgs.map(m => `
    <div class="chat-msg${me && m.from === me.player.id ? ' mine' : ''}">
      <div class="chat-meta"><span>${m.avatar} <b>${escapeHtml(m.name)}</b></span>
        <span class="chat-time">${new Date(m.at).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' })}</span>
        ${adminOk ? `<button class="chat-del" data-msg="${m.id}">🗑️</button>` : ''}
      </div>
      <div class="chat-text">${escapeHtml(m.text)}</div>
    </div>`).join('');
  if (box.dataset.lastLen !== String(msgs.length)) {
    box.innerHTML = html || '<div class="muted" style="padding:10px">💬 لا رسائل بعد — ابدأ المحادثة!</div>';
    box.dataset.lastLen = String(msgs.length);
    if (atBottom || msgs.length) box.scrollTop = box.scrollHeight;
  }
  $$('#chatMessages .chat-del').forEach(b => b.addEventListener('click', async () => {
    const r = await API.post('/api/admin/action', { action: 'chat-delete', msgId: b.dataset.msg }, adminPin);
    if (r.message) toast(r.message);
    const box2 = $('#chatMessages'); if (box2) box2.dataset.lastLen = '';
  }));
  const badge = $('#chatBadge');
  if (badge) {
    const onChat = $('#chatPanel') && $('#chatPanel').classList.contains('open');
    badge.style.display = (msgs.length > (window._chatSeen || 0) && !onChat) ? 'inline-block' : 'none';
    if (onChat) window._chatSeen = msgs.length;
  }
}

function renderHostBar() {
  const bar = $('#hostQuickBar');
  if (!bar) return;
  const active = lastSnapshot && (lastSnapshot.phase === 'playing' || lastSnapshot.phase === 'reveal');
  bar.style.display = adminOk && active ? 'flex' : 'none';
  const paused = lastSnapshot && lastSnapshot.quiz && lastSnapshot.quiz.paused;
  const syncMode = lastSnapshot && lastSnapshot.settings && lastSnapshot.settings.pacing === 'sync';
  const inReveal = lastSnapshot && lastSnapshot.phase === 'reveal';
  const bPause = $('#hbPause'); if (bPause) bPause.textContent = paused ? '▶️ استئناف' : '⏸️ إيقاف';
  const bNext = $('#hbNext');
  if (bNext) {
    bNext.style.display = syncMode ? 'inline-flex' : 'none';
    bNext.textContent = inReveal ? '⏭️ السؤال التالي' : '👀 كشف الإجابة';
  }
}

$('#chatSendBtn') && $('#chatSendBtn').addEventListener('click', sendChat);
function sendChat() {
  const inp = $('#chatInput');
  if (!inp || !me || !me.player) return;
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  API.post('/api/chat', { playerId: me.player.id, token: me.player.token, text }).then(r => {
    if (r.error) { toast(r.error); return; }
    const box = $('#chatMessages'); if (box) box.dataset.lastLen = '';
  });
}

$('#chatToggleBtn') && $('#chatToggleBtn').addEventListener('click', () => {
  const panel = $('#chatPanel');
  if (!panel) return;
  panel.classList.toggle('open');
  if (panel.classList.contains('open') && lastSnapshot) {
    window._chatSeen = (lastSnapshot.chat || []).length;
    renderChat();
  }
});
$('#chatCloseBtn') && $('#chatCloseBtn').addEventListener('click', () => {
  $('#chatPanel').classList.remove('open');
});
$('#chatInput') && $('#chatInput').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

/* ---------------- READY SYSTEM ---------------- */
$('#readyBtn') && $('#readyBtn').addEventListener('click', async () => {
  if (!me || !me.player) return;
  const nowReady = !$('#readyBtn').classList.contains('ready-on');
  const r = await API.post('/api/ready', { playerId: me.player.id, token: me.player.token, ready: nowReady });
  if (r.error) { toast(r.error); return; }
  toast(nowReady ? '✅ أنت جاهز!' : '⏳ تم إلغاء الجاهزية');
  refreshSnapshot();
});

/* ---------------- HOST QUICK CONTROLS ---------------- */
async function hostDo(action, body) {
  const r = await API.post('/api/admin/action', { action, ...(body || {}) }, adminPin);
  toast(r.message || r.error);
  refreshSnapshot();
  return r;
}
$('#lobbyToggleBtn') && $('#lobbyToggleBtn').addEventListener('click', async () => {
  const open = lastSnapshot && lastSnapshot.settings && lastSnapshot.settings.lobbyOpen === false;
  await hostDo('set-lobby', { open });
  syncAdminForm();
});
$('#hbPause') && $('#hbPause').addEventListener('click', async () => {
  const paused = lastSnapshot && lastSnapshot.quiz && lastSnapshot.quiz.paused;
  hostDo(paused ? 'resume' : 'pause');
});
$('#hbNext') && $('#hbNext').addEventListener('click', async () => {
  if (!confirm('الانتقال للسؤال التالي للجميع؟')) return;
  hostDo('next-question');
});
$('#hbFinish') && $('#hbFinish').addEventListener('click', async () => {
  if (!confirm('إنهاء الجولة الآن وتسجيل النتائج؟')) return;
  hostDo('finish');
});

/* ---------------- BANK MANAGER (admin) ---------------- */
let bankCache = [];
async function loadBank() {
  const list = $('#bankList');
  if (!list || !adminOk) return;
  list.innerHTML = '<div class="muted">جارٍ التحميل…</div>';
  const d = await API.get('/api/bank');
  if (d.error) { list.innerHTML = '<div class="muted">' + escapeHtml(d.error) + '</div>'; return; }
  bankCache = d.questions || [];
  renderBankList();
}
function renderBankList() {
  const list = $('#bankList');
  if (!list) return;
  const fCat = ($('#bankFilterCat') && $('#bankFilterCat').value) || '';
  const fQ = (($('#bankSearch') && $('#bankSearch').value) || '').toLowerCase();
  const items = bankCache.filter(q =>
    (!fCat || q.category === fCat) && (!fQ || q.q.toLowerCase().includes(fQ))
  ).slice(0, 60);
  list.innerHTML = items.map(q => `
    <div class="bank-item">
      <div class="bank-q">${q.kind === 'text' ? '✍️' : '🔘'} ${escapeHtml(q.q.slice(0, 90))}</div>
      <div class="bank-meta">${CAT_NAMES[q.category] || q.category} · ${LEVEL_NAMES[q.level] || q.level} · ${escapeHtml(q.type || '')}</div>
      <div class="row-actions">
        <button class="mini-btn" data-edit="${q.id}">✏️ تعديل</button>
        <button class="mini-btn warn" data-del="${q.id}">🗑️ حذف</button>
      </div>
    </div>`).join('') || '<div class="muted">لا نتائج مطابقة</div>';
  list.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('حذف هذا السؤال نهائيًا؟')) return;
    const r = await API.post('/api/admin/action', { action: 'bank-delete', qid: b.dataset.del }, adminPin);
    toast(r.message || r.error);
    loadBank();
  }));
  list.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const q = bankCache.find(x => x.id === b.dataset.edit);
    if (!q) return;
    $('#bankKind').value = q.kind === 'text' ? 'text' : 'mcq';
    $('#bankQ').value = q.q;
    $('#bankCategory').value = q.category;
    $('#bankSubtopic').value = q.subtopic || '';
    $('#bankLevel').value = q.level;
    $('#bankType').value = q.type || '';
    $('#bankExplain').value = q.explain || '';
    $('#bankChoices').value = q.kind === 'text' ? '' : (q.choices || []).join('\n');
    $('#bankAnswer').value = q.kind === 'text' ? (q.answers || []).join(' / ') : String(q.answer);
    $('#bankForm').dataset.editId = q.id;
    $('#bankSubmitBtn').textContent = '💾 حفظ التعديل';
    $('#bankForm').scrollIntoView({ behavior: 'smooth' });
  }));
}
$('#bankFilterCat') && $('#bankFilterCat').addEventListener('change', renderBankList);
$('#bankSearch') && $('#bankSearch').addEventListener('input', renderBankList);
$('#bankSubmitBtn') && $('#bankSubmitBtn').addEventListener('click', async () => {
  const kind = $('#bankKind').value;
  const question = {
    kind,
    q: $('#bankQ').value.trim(),
    category: $('#bankCategory').value,
    subtopic: $('#bankSubtopic').value.trim() || 'general',
    level: $('#bankLevel').value,
    type: $('#bankType').value.trim() || 'سؤال',
    explain: $('#bankExplain').value.trim() || '—',
    id: $('#bankForm').dataset.editId || undefined
  };
  if (kind === 'text') {
    question.answers = $('#bankAnswer').value.split('/').map(s => s.trim()).filter(Boolean);
  } else {
    question.choices = $('#bankChoices').value.split('\n').map(s => s.trim()).filter(Boolean);
    const ansTxt = $('#bankAnswer').value.trim().toUpperCase();
    question.answer = ['A', 'B', 'C', 'D'].indexOf(ansTxt) !== -1 ? ['A', 'B', 'C', 'D'].indexOf(ansTxt) : Number(ansTxt);
  }
  const isEdit = !!$('#bankForm').dataset.editId;
  const r = await API.post('/api/admin/action', { action: isEdit ? 'bank-update' : 'bank-add', question }, adminPin);
  toast(r.message || r.error);
  if (r.ok) {
    ['bankQ', 'bankChoices', 'bankAnswer', 'bankExplain', 'bankSubtopic', 'bankType'].forEach(id => {
      const el = $('#' + id); if (el) el.value = '';
    });
    delete $('#bankForm').dataset.editId;
    $('#bankSubmitBtn').textContent = '➕ إضافة السؤال';
    loadBank();
  }
});

/* ---------------- ROOMS (admin) ---------------- */
let activeRoomCode = '';
async function loadRooms() {
  const box = $('#roomsList');
  if (!box || !adminOk) return;
  const boot = await API.get('/api/bootstrap');
  const rooms = boot.rooms || [];
  if (!rooms.length) {
    box.innerHTML = '<div class="muted">لا توجد غرف بعد — أنشئ غرفة للبدء 🆕</div>';
  } else {
    box.innerHTML = rooms.map(r => `
      <div class="room-item${r.code === ROOM ? ' active' : ''}">
        <div class="room-line">
          <b class="room-code">🔑 ${r.code}</b>
          <span class="room-name">${escapeHtml(r.competitionName || '')}</span>
          <span class="chip">${r.pacing === 'sync' ? '🎓 متزامن' : '⚡ حر'}</span>
          <span class="chip">${r.phase === 'playing' ? '🟢 جارية' : r.phase === 'reveal' ? '👀 كشف' : r.phase === 'finished' ? '🏁 منتهية' : '⏳ لوبي'}</span>
          <span class="chip">👥 ${r.playerCount}</span>
        </div>
        <div class="row-actions">
          <button class="mini-btn" data-room-select="${r.code}">🎯 اختيار/إدارة</button>
          <button class="mini-btn" data-room-copy="${r.code}">📋 نسخ رابط الانضمام</button>
          <button class="mini-btn warn" data-room-close="${r.code}">🔒 إغلاق</button>
        </div>
      </div>`).join('');
    box.querySelectorAll('[data-room-select]').forEach(b => b.addEventListener('click', () => {
      ROOM = b.dataset.roomSelect;
      activeRoomCode = ROOM;
      toast('🎯 تدير الآن الغرفة ' + ROOM);
      loadRooms(); loadAdminDetail(); refreshSnapshot();
    }));
    box.querySelectorAll('[data-room-copy]').forEach(b => b.addEventListener('click', async () => {
      const link = gameUrl() + '/#/join/' + b.dataset.roomCopy;
      try { await navigator.clipboard.writeText(link); toast('تم نسخ رابط الانضمام ✅'); }
      catch { prompt('انسخ الرابط:', link); }
    }));
    box.querySelectorAll('[data-room-close]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('إغلاق الغرفة ' + b.dataset.roomClose + ' ومسح كل بياناتها؟')) return;
      const r = await API.post('/api/room/close', { code: b.dataset.roomClose }, adminPin);
      toast(r.message || r.error);
      if (b.dataset.roomClose === ROOM) { ROOM = ''; activeRoomCode = ''; }
      loadRooms();
    }));
  }
  const cur = $('#currentRoomChip');
  if (cur) cur.textContent = ROOM ? ('الغرفة الحالية: 🔑 ' + ROOM) : '⚠️ لم تختر غرفة بعد — أنشئ أو اختتر غرفة';
}
$('#roomCreateSync') && $('#roomCreateSync').addEventListener('click', async () => {
  const r = await API.post('/api/room/create', { pacing: 'sync', competitionName: $('#newRoomName') ? $('#newRoomName').value : '' }, adminPin);
  if (r.error) { toast(r.error); return; }
  ROOM = r.code; activeRoomCode = r.code;
  toast(r.message || 'تم إنشاء الغرفة');
  loadRooms(); refreshSnapshot();
});
$('#roomCreateSelf') && $('#roomCreateSelf').addEventListener('click', async () => {
  const r = await API.post('/api/room/create', { pacing: 'self', competitionName: $('#newRoomName') ? $('#newRoomName').value : '' }, adminPin);
  if (r.error) { toast(r.error); return; }
  ROOM = r.code; activeRoomCode = r.code;
  toast(r.message || 'تم إنشاء الغرفة');
  loadRooms(); refreshSnapshot();
});
$('#bankExportBtn') && $('#bankExportBtn').addEventListener('click', async () => {
  try {
    const r = await fetch('/api/bank/export', { headers: adminPin ? { 'x-admin-pin': adminPin } : {} });
    if (!r.ok) { toast('غير مصرح'); return; }
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'jsep_questions_export.json';
    a.click();
    toast('📥 تم تنزيل ملف الأسئلة');
  } catch { toast('تعذر التصدير'); }
});

/* ---------------- router ---------------- */
function route() {
  const h = location.hash || '#/home';
  const name = (h.replace('#/', '').split('?')[0] || 'home').replace(/[^a-z-]/g, '') || 'home';
  $$('.view').forEach(v => v.classList.remove('active'));
  const view = $('#view-' + name) || $('#view-home');
  view.classList.add('active');
  clearInterval(timerInterval);

  if (name === 'quiz') renderQuiz();
  if (name === 'reveal') renderReveal();
  if (name === 'result') renderResult();
  if (name === 'board') renderBoard();
  if (name === 'stage') renderStage();
  if (name === 'admin') renderAdmin();
  if (name === 'lobby') renderLobby();
  if (name === 'home') { renderHomeMini(); renderConfigBanner(); }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('hashchange', route);

/* ---------------- init ---------------- */
syncSoundBtn();
syncMusicBtn();
initHome();
initAdminChips();
route();
/* ---------------- BOOT: never return to a dead/finished session ---------------- */
async function bootSessionCheck() {
  if (!me || !me.player) return;
  try {
    const snap = await API.get('/api/snapshot?player=' + me.player.id + '&token=' + me.player.token);
    const deadRoom = !!snap.error;
    const gameFinished = snap.phase === 'finished';
    const wiped = !snap.me;
    if (deadRoom || gameFinished || wiped) {
      // old session is over (or the room is gone) — start FRESH, exactly like a new visit
      localStorage.removeItem('fq_me');
      me = null;
      ROOM = '';
      if (!location.hash.includes('join')) location.hash = '#/home';
      toast(deadRoom ? '👋 هذه الغرفة أُغلقت — ابدأ من جديد أو أدخل كودًا آخر' : '👋 مرحبا من جديد! اضغط «ابدأ التحدي» لجولة جديدة');
      renderHomeMini && renderHomeMini();
    }
  } catch { /* offline — keep the session, refreshSnapshot will retry */ }
}
bootSessionCheck();
refreshSnapshot();
setInterval(refreshSnapshot, 2000);
setInterval(updateRoundTimers, 1000);
setInterval(() => {
  if (location.hash.includes('admin') && adminOk) loadAdminDetail();
}, 3500);

if (me && me.player) {
  API.post('/api/join', { name: me.player.name, avatar: me.player.avatar })
    .then(res => {
      if (!res.error) {
        me = { player: res.player, questions: res.questions, answers: res.answers || {} };
        store('fq_me', me);
      }
    })
    .catch(() => {});
}
