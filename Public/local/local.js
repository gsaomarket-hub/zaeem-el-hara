// ============================================================
//  الطور المحلي — لعب على جهاز واحد، بلا إنترنت
//  ------------------------------------------------------------
//  • محرك اللعبة نفسه (shared/engine.js) يعمل هنا داخل المتصفح —
//    لا سيرفر ولا سوكيت، والخصوصية محفوظة لأن viewFor يُظهر
//    كروت اللاعب صاحب الجهاز فقط.
//  • الخصوصية بين اللاعبين: عند كل انتقال دور تُقلب الكروت ويظهر
//    ظهرها، ثم بوابة «ناول الجهاز إلى فلان — كشف كروتي».
//  • الإجابة على السؤال: يظهر اسم أول لاعب يملك جواباً مع زر
//    «اختيار جواب»، فيُناول الجهاز إليه، يرى كروته المطابقة فقط
//    ويختار جوابه، ثم يعود الجهاز للسائل ليشاهد الإجابة وحده.
//  • اللعب جزئي: من شاشة الإعداد يختار اللاعبون ما يريدون
//    تشغيله على الجهاز (الخريطة/النرد/المحضر/توزيع الكروت/كروت
//    المساعدة/كشف الجريمة/نرد تحديد الدور)، والباقي يلعبونه
//    واقعياً. خيار واحد أو أكثر أو الجميع.
// ============================================================
import { CHARACTERS, WEAPONS, PLACES, HELP_CARDS, CARD_BACKS, CATEGORIES } from '../shared/data.js';
import * as M from '../shared/map.js';
import * as E from '../shared/engine.js';
import { playSound, playSoundQueued, unlockAudio, stopSounds,
         soundOn, soundVol, setSoundOn, setSoundVol } from '../sound.js';

const $ = s => document.querySelector(s);
const esc = t => String(t ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ALL = [...CHARACTERS, ...WEAPONS, ...PLACES];
const item = id => ALL.find(x => x.id === id);
const catOf = id => id[0] === 'c' ? 'character' : id[0] === 'w' ? 'weapon' : 'place';
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ec407a', '#95a5a6', '#00bcd4'];

/* ---------------- الحالة العامة للطور المحلي ---------------- */
const L = {
  g: null,                    // حالة محرك اللعبة (كائن واحد على هذا الجهاز)
  active: false,              // هل إحدى شاشات الطور المحلي ظاهرة الآن؟
  count: 4,                   // عدد اللاعبين المختار في الإعداد
  settings: { map: true, dice: true, notes: true, deal: true, help: true, accuse: true, orderDice: true },
  cardsKnown: false,          // هل كروت اللعبة معرّفة على الجهاز (توزيع آلي أو إدخال يدوي)
  names: [], nameIdx: 0,
  holder: null,               // من يمسك الجهاز الآن (كروته مكشوفة له فقط)
  justRevealed: false,        // كشف كروت الآن → شغّل حركة القلب عند الرسم
  teleportMode: false,
  dispDice: null,             // نرد العرض في طور «بلا خريطة» (عرض فقط)
  askDraftKey: null,
  pendingSel: { character: null, weapon: null },
  afterAnswerFor: null,       // السائل الذي ينتظر رؤية الإجابة (بوابة عرض)
  trk: null,                  // متتبّع ما عُرض من إشعارات
};
const view = { z: 1, x: 0, y: 0 };          // تكبير الخريطة المحلية وتحريكها
const Z_MIN = 1, Z_MAX = 4;

function freshTrk(g = null) {
  const t = {
    noticeAt: {}, drawnAt: {}, yellowAt: {},
    elimAt: g?.elimination?.at ?? null,
    bodyAt: g?.bodyMoved?.at ?? null,
    spectatorAt: {},
    pendingKey: null, answerKey: null, mustShown: false,
    finalShown: null,
  };
  // خط الأساس عند الاستئناف: ما مرّ من إشعارات لا يُعاد عرضه
  for (const p of g?.players || []) {
    t.noticeAt[p.id] = p.notice?.at ?? null;
    t.drawnAt[p.id] = p.lastDrawn?.at ?? null;
    t.yellowAt[p.id] = p.lastYellow?.at ?? null;
  }
  return t;
}

/* ---------------- الحفظ والاستئناف (محلياً على الجهاز) ---------------- */
const SAVE_KEY = 'zaeem.localgame.v1';
function saveGame() {
  if (!L.g) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      settings: L.settings, count: L.count, names: L.names,
      holder: L.holder, g: L.g, cardsKnown: L.cardsKnown, savedAt: Date.now(),
    }));
  } catch { /* تخزين غير متاح — تستمر اللعبة في الذاكرة */ }
}
function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    return s?.g && s?.settings ? s : null;
  } catch { return null; }
}
function clearSave() { try { localStorage.removeItem(SAVE_KEY); } catch {} }

/* ---------------- نوافذ الطور المحلي (مستقلة عن نظام الشبكة) ---------------- */
let modalQueue = [], modalOpen = false, modalLocked = false, modalGeneration = 0;
let modalKey = null, modalIsCurrent = null, onCloseOnce = null, modalKind = null;

function deferModal(fn, ms) {
  const generation = modalGeneration;
  return setTimeout(() => { if (generation === modalGeneration) fn(); }, ms);
}
function modal(html, init, opts = {}) {
  if (opts.isCurrent && !opts.isCurrent()) return;
  if (opts.key && ((modalOpen && modalKey === opts.key)
      || modalQueue.some(([, , o]) => o.key === opts.key))) return;
  if (modalOpen) { modalQueue.push([html, init, opts]); return; }
  modalOpen = true;
  onCloseOnce = typeof opts.onClose === 'function' ? opts.onClose : null;
  modalIsCurrent = opts.isCurrent || null;
  modalKey = opts.key || null;
  modalLocked = !!opts.locked;
  modalKind = opts.kind || init?.__kind || null;
  playSound('modal');
  $('#m-body').innerHTML = html;
  const mv = $('#modal');
  mv.classList.toggle('locked', modalLocked);
  mv.classList.toggle('privacy', !!opts.privacy);
  mv.classList.add('open');
  $('#modal .sheet').scrollTop = 0;
  if (typeof init === 'function') { try { init(); } catch (e) { console.error(e); } }
}
/** يستبدل النافذة الحالية فوراً بنافذة جديدة (تحديث لحظي للمبارزات) */
function forceReplaceModal(html, init, opts = {}) {
  modalLocked = false; modalOpen = false; modalKey = null; modalIsCurrent = null; modalKind = null;
  $('#modal').classList.remove('open', 'locked', 'privacy');
  modal(html, init, opts);
}
function closeModal(force = false) {
  if (modalLocked && !force) return;
  modalLocked = false; modalKey = null; modalIsCurrent = null; modalKind = null;
  $('#modal').classList.remove('open', 'locked', 'privacy');
  modalOpen = false;
  const back = onCloseOnce; onCloseOnce = null;
  deferModal(() => {
    if (back) back();
    while (!modalOpen && modalQueue.length) {
      const [h, i, o] = modalQueue.shift();
      modal(h, i, o);
    }
  }, 120);
}
const closeLocked = () => closeModal(true);
function resetModals() {
  modalGeneration++;
  modalQueue = []; onCloseOnce = null;
  modalLocked = false; modalKey = null; modalIsCurrent = null; modalKind = null;
  modalOpen = false;
  $('#modal').classList.remove('open', 'locked', 'privacy');
  $('#m-body').innerHTML = '';
  stopSounds();
}

function toast(t) {
  playSound('toast');
  const e = $('#toast');
  e.textContent = t;
  e.classList.add('show');
  clearTimeout(e._t);
  e._t = setTimeout(() => e.classList.remove('show'), 2600);
}

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $('#' + id).classList.add('active');
  L.active = id.startsWith('scr-local');
}

/* زر الإغلاق × وخلفية النافذة: مشتركان مع نمط الشبكة — نفوّض له عندما
   لا نكون في الطور المحلي كي لا تتأثر لعبة الأونلاين. */
const _appX = $('#m-x').onclick;
const _appBack = $('#modal').onclick;
$('#m-x').onclick = e => { if (L.active) closeModal(); else _appX?.(e); };
$('#modal').onclick = e => {
  if (L.active) { if (e.target.id === 'modal') closeModal(); }
  else _appBack?.(e);
};

/* ---------------- بطاقات ---------------- */
const cardHTML = (id, cls = '') =>
  `<div class="card ${cls}" data-id="${id}"><img src="${item(id).img}" alt=""><div class="cn">${item(id).name}</div></div>`;

const backcardHTML = cat =>
  `<div class="backcard"><img src="${CARD_BACKS[cat]}" alt=""><div class="cn">${CATEGORIES[cat]}</div></div>`;

/** كرت قلّاب: وجه + ظهر (نوع الكرت يحدد ظهره) */
const flipcardHTML = (id, flipped = false, delay = 0) =>
  `<div class="flipcard${flipped ? ' flipped' : ''}" style="--d:${delay}ms" data-id="${id}">
     <div class="fc-in">
       <div class="fc-front">${cardHTML(id)}</div>
       <div class="fc-back"><img src="${CARD_BACKS[catOf(id)]}" alt=""><span class="fb-n">${CATEGORIES[catOf(id)]}</span></div>
     </div>
   </div>`;

/* بطاقة مع تمييز: المكشوفة للجميع (❌) وبطاقاتي (✅) — لوضع توزيع الكروت */
function markedCard(id) {
  const g = L.g, holder = L.holder, deal = L.settings.deal || L.cardsKnown;
  if (!deal) return cardHTML(id);
  const shown = new Set(g?.extras || []);
  for (const p of (g?.players || []))
    if (p.revealed) (p.hand || []).forEach(c => shown.add(c));
  const V = L.V;
  const mine = new Set(V?.me?.hand || []);
  let cls = '', tag = '';
  if (shown.has(id)) { cls = ' known'; tag = '<span class="cbadge out">❌ مكشوفة</span>'; }
  else if (mine.has(id)) { cls = ' ownc'; tag = '<span class="cbadge own">✅ معك</span>'; }
  return `<div class="card${cls}" data-id="${id}">${tag}`
       + `<img src="${item(id).img}" alt=""><div class="cn">${item(id).name}</div></div>`;
}

/* كروت المساعدة المحفوظة لدى صاحب الجهاز */
function heldCardUsable(k) {
  const V = L.V, g = L.g;
  if (!V?.me) return false;
  if (k === 'nazmiyya') return true;
  if (k === 'abo_tayeb') return L.settings.map ? !!V.me.atAboTayeb : true;
  if (k === 'daya') {
    const q = g?.question;
    return !!(q && (q.answered || q.answer) && q.answer?.by
              && q.askerId !== L.holder && q.answer.by !== L.holder);
  }
  return false;
}
function heldCardHTML(k, linkable = true) {
  const d = HELP_CARDS.find(h => h.key === k);
  const usable = heldCardUsable(k);
  return `<div class="card held${usable ? ' usable' : ''}"${linkable ? ` data-help="${k}"` : ''}>`
       + `<img src="${d.img || CARD_BACKS.help}"><div class="cn">${d.name}</div></div>`;
}
function heldCardsHTML() {
  const held = L.V?.me?.heldCards || [];
  if (!held.length) return '';
  if (held.length === 1) return heldCardHTML(held[0], true);
  return `<div class="helpstack" data-help-open="1" data-count="${held.length}" role="button">`
       + held.map(k => heldCardHTML(k, false)).join('') + `</div>`;
}

/* ============================================================
   ١) الشاشة الرئيسية — دخول الطور المحلي / استئناف لعبة محفوظة
   ============================================================ */
function updateLocalHomeBtn() {
  const s = loadSave();
  const el = $('#local-saved');
  if (!el) return;
  if (s && s.g?.phase && !['over'].includes(s.g.phase)) {
    const names = (s.g.players || []).map(p => p.name).join('، ');
    el.hidden = false;
    el.innerHTML = `🕑 لديكم لعبة محلية محفوظة — الجولة <b>${s.g.round}</b> · ${esc(names)}`;
  } else {
    el.hidden = true;
  }
}

$('#btn-local').onclick = () => {
  unlockAudio();
  const s = loadSave();
  if (s && s.g?.phase && s.g.phase !== 'over') {
    modal(`<h3>🎮 لعب محلي</h3>
      <p class="hint">لديكم لعبة محلية محفوظة على هذا الجهاز<br>
      اللاعبون: <b style="color:#f0d67a">${esc((s.g.players || []).map(p => p.name).join('، '))}</b><br>
      الجولة <b style="color:#f0d67a">${s.g.round}</b></p>
      <button class="btn big alt" id="lc-resume">تابعوا من حيث توقفتم ▶️</button>
      <button class="btn big" id="lc-new">بدء لعبة جديدة 🆕</button>
      <button class="btn ghost" id="lc-cancel">إلغاء</button>`, () => {
      $('#lc-resume').onclick = () => { closeModal(true); resumeLocal(s); };
      $('#lc-new').onclick = () => { clearSave(); closeModal(true); startSetup(); };
      $('#lc-cancel').onclick = () => closeModal();
    });
  } else {
    startSetup();
  }
};

function startSetup() {
  L.count = 4;
  L.settings = { map: true, dice: true, notes: true, deal: true, help: true, accuse: true, orderDice: true };
  L.cardsKnown = false;
  renderSetup();
}

function resumeLocal(s) {
  resetModals();
  L.g = s.g;
  L.settings = s.settings;
  L.cardsKnown = s.cardsKnown || s.settings?.deal || s.g?.cardsKnown || false;
  L.count = s.count || s.g.players.length;
  L.names = s.names || s.g.players.map(p => p.name);
  L.holder = null;                       // بوابة خصوصية قبل كشف أي كرت
  L.justRevealed = false;
  L.teleportMode = false;
  L.dispDice = null;
  L.afterAnswerFor = null;
  attachLocalHooks();
  L.trk = freshTrk(L.g);
  updateLocalHomeBtn();
  show('scr-local-game');
  commit();
  toast('عُدتم إلى اللعبة المحلية ✅');
}

/* ============================================================
   ٢) شاشة الإعداد: عدد اللاعبين + ماذا يُلعب على الجهاز
   ============================================================ */
const FEATURES = [
  { key: 'map',       icon: '🗺️', name: 'الخريطة',                 desc: 'التنقّل على خريطة الحارة داخل الجهاز' },
  { key: 'dice',      icon: '🎲', name: 'النرد',                   desc: 'رمي زوج النرد على الجهاز' },
  { key: 'notes',     icon: '📋', name: 'المحضر',                  desc: 'مذكرة تحقيق لكل لاعب على الجهاز' },
  { key: 'deal',      icon: '🃏', name: 'توزيع كروت اللعب',        desc: 'توزيع الكروت وكشف الزائدة والأيدي على الجهاز' },
  { key: 'help',      icon: '🎁', name: 'كروت المساعدة',           desc: 'سحب كروت المساعدة وتطبيق مفاعيلها' },
  { key: 'accuse',    icon: '🔍', name: 'كشف الجريمة',             desc: 'التحقق من التوقع وإعلان زعيم الحارة' },
  { key: 'orderDice', icon: '🎲', name: 'رمي النرد لتحديد الدور',  desc: 'تحديد اللاعب الأول برمي حجري النرد' },
];

function setFeat(k, v) {
  L.settings[k] = v;
  renderFeats();
}

function renderFeats() {
  $('#ls-feats').innerHTML = FEATURES.map(f => `
    <div class="feat${L.settings[f.key] ? ' on' : ''}" data-f="${f.key}">
      <span class="fi">${f.icon}</span>
      <span class="ft"><span class="fn">${f.name}</span><br><span class="fd">${f.desc}</span></span>
      <span class="fk">✓</span>
    </div>`).join('');
  $('#ls-feats').querySelectorAll('.feat').forEach(el =>
    el.onclick = () => setFeat(el.dataset.f, !L.settings[el.dataset.f]));

  const needWarn = (!L.settings.deal && (L.settings.help || L.settings.accuse));
  const warnEl = $('#ls-need');
  if (warnEl) {
    warnEl.hidden = !needWarn;
  }
}

function renderSetup() {
  show('scr-local-setup');
  $('#ls-count').textContent = L.count;
  renderFeats();
}

$('#ls-minus').onclick = () => { L.count = Math.max(3, L.count - 1); $('#ls-count').textContent = L.count; };
$('#ls-plus').onclick  = () => { L.count = Math.min(9, L.count + 1); $('#ls-count').textContent = L.count; };
$('#ls-back').onclick  = () => show('scr-home');
$('#ls-next').onclick  = () => {
  if (!Object.values(L.settings).some(Boolean))
    return toast('اختاروا خاصية واحدة على الأقل لتُلعب على الجهاز');
  L.names = []; L.nameIdx = 0;
  renderNames();
};

/* ============================================================
   ٣) شاشة الأسماء — يكتب كل لاعب اسمه ويناول الجهاز لمن بعده
   ============================================================ */
function renderNames() {
  show('scr-local-names');
  const i = L.nameIdx;
  $('#ln-hint').textContent = `اللاعب ${i + 1} من ${L.count}`;
  const willNeedCards = !L.settings.deal && (L.settings.help || L.settings.accuse);
  $('#ln-next').textContent = i + 1 === L.count
    ? (willNeedCards ? 'متابعة — إدخال الكروت 🃏' : 'بدء تحديد الدور 🎲')
    : 'حفظ وناول الجهاز ✋';
  const inp = $('#ln-name');
  inp.value = '';
  inp.placeholder = `اسم اللاعب ${i + 1}`;
  $('#ln-chips').innerHTML = L.names.map((n, k) =>
    `<span class="chip"><i>${k + 1}</i>${esc(n)}</span>`).join('');
  setTimeout(() => inp.focus(), 250);
}

function submitName() {
  const i = L.nameIdx;
  const inp = $('#ln-name');
  let n = inp.value.trim() || `لاعب ${i + 1}`;
  if (n.length > 14) n = n.slice(0, 14);
  L.names.push(n);
  L.nameIdx++;
  if (L.nameIdx >= L.count) {
    createLocalGame();
    return;
  }
  renderNames();
}
$('#ln-next').onclick = submitName;
$('#ln-name').addEventListener('keydown', e => { if (e.key === 'Enter') submitName(); });
$('#ln-back').onclick = () => renderSetup();

/* ٤) إنشاء اللعبة: توزيع الكروت على المحرك ثم تحديد من يبدأ */
function createLocalGame() {
  resetModals();
  const g = E.createGame('LOCAL');
  L.names.forEach((n, i) => E.addPlayer(g, `P${i + 1}`, n));
  const r = E.startGame(g);
  if (r?.err) { toast(r.err); return renderSetup(); }
  L.g = g;
  attachLocalHooks();
  L.holder = null;
  L.trk = freshTrk();
  L.teleportMode = false;
  L.dispDice = null;
  L.afterAnswerFor = null;

  const needManualCards = !L.settings.deal && (L.settings.help || L.settings.accuse);
  if (needManualCards) {
    L.cardsKnown = false;
    startManualCardFlow();
    return;
  }

  L.cardsKnown = L.settings.deal;
  renderOrder();
  saveGame();
}

/* ---------------- إدخال الكروت يدوياً للطور المحلي ---------------- */
let manualState = {
  playerIdx: 0,
  hands: {},
  pending: { character: null, weapon: null, place: null },
  canceled: { character: [], weapon: [], place: [] },
};

function startManualCardFlow() {
  manualState = {
    playerIdx: 0,
    hands: {},
    pending: { character: null, weapon: null, place: null },
    canceled: { character: [], weapon: [], place: [] },
  };
  renderManualPlayerGate();
}

function renderManualPlayerGate() {
  show('scr-local-manual');
  const g = L.g;
  const p = g.players[manualState.playerIdx];
  const idx = manualState.playerIdx;
  const container = $('#lm-container');
  if (!container || !p) return;

  container.innerHTML = `
    <div class="gatebox">
      <div class="lock">🔒</div>
      <h2>ناولوا الجهاز إلى <b>${esc(p.name)}</b> ✋</h2>
      <p class="hint" style="color:#f0d67a;font-weight:bold;margin-top:6px">اللاعب ${idx + 1} من ${g.players.length}</p>
      <p class="gsub">انتهى دور اللاعب السابق.<br>خذ الجهاز وحدك لإدخال كروتك التي بيدك (شخصية + سلاح + مكان).<br>لا تُري الشاشة لأي لاعب آخر!</p>
      <button class="btn big" id="lm-gate-start">أنا ${esc(p.name)} — إدخال كروتي 🃏</button>
      ${idx === 0 ? '<button class="btn ghost" id="lm-gate-back" style="margin-top:12px">رجوع لتعديل الأسماء</button>' : ''}
    </div>
  `;

  $('#lm-gate-start').onclick = () => {
    manualState.pending = { character: null, weapon: null, place: null };
    renderManualPlayerCards();
  };
  const b = $('#lm-gate-back');
  if (b) b.onclick = () => renderNames();
}

function renderManualPlayerCards() {
  show('scr-local-manual');
  const g = L.g;
  const p = g.players[manualState.playerIdx];
  const idx = manualState.playerIdx;
  const isLast = idx === g.players.length - 1;
  const container = $('#lm-container');
  if (!container || !p) return;

  // تظهر قائمة الكروت كاملة ومتاحة لكل لاعب دون كشف أو تعطيل كروت اللاعبين الآخرين
  const renderGrid = list => list.map(c => {
    const isSel = manualState.pending[catOf(c.id)] === c.id;
    return `<div class="card${isSel ? ' sel' : ''}" data-id="${c.id}">
      <img src="${c.img}" alt="">
      <div class="cn">${c.name}</div>
    </div>`;
  }).join('');

  const pChar = manualState.pending.character;
  const pWeap = manualState.pending.weapon;
  const pPlace = manualState.pending.place;
  const isComplete = !!(pChar && pWeap && pPlace);

  container.innerHTML = `
    <div style="text-align:center;margin-bottom:14px">
      <div class="hint" style="color:#f0d67a;font-weight:bold">اللاعب ${idx + 1} من ${g.players.length}</div>
      <h2 style="margin:4px 0 8px">كروت اللاعب: <b style="color:#f0d67a">${esc(p.name)}</b> 🃏</h2>
      <p class="hint">اختر الكروت الثلاثة التي بيدك واقعياً (كرت واحد من كل فئة):</p>
    </div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>1. الشخصية</span>
      <span style="font-size:12px;color:${pChar ? '#2ecc71' : '#a68f68'}">${pChar ? `✅ ${item(pChar)?.name}` : 'اختر كرت شخصية'}</span>
    </div>
    <div class="grid3">${renderGrid(CHARACTERS)}</div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>2. السلاح</span>
      <span style="font-size:12px;color:${pWeap ? '#2ecc71' : '#a68f68'}">${pWeap ? `✅ ${item(pWeap)?.name}` : 'اختر كرت سلاح'}</span>
    </div>
    <div class="grid3">${renderGrid(WEAPONS)}</div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>3. المكان</span>
      <span style="font-size:12px;color:${pPlace ? '#2ecc71' : '#a68f68'}">${pPlace ? `✅ ${item(pPlace)?.name}` : 'اختر كرت مكان'}</span>
    </div>
    <div class="grid3">${renderGrid(PLACES)}</div>

    <div style="margin-top:20px;position:sticky;bottom:8px;background:rgba(20,12,6,0.94);padding:10px;border-radius:12px;border:1px solid #7a5a2a">
      <button class="btn big alt" id="mc-btn-next" style="width:100%" ${isComplete ? '' : 'disabled'}>
        ${isLast ? 'حفظ والانتقال لإدخال الكروت الملغية ⬅' : 'إنهاء دوري وناول الجهاز لمن بعدك ✋'}
      </button>
    </div>
  `;

  container.querySelectorAll('.card').forEach(cardEl => {
    cardEl.onclick = () => {
      const id = cardEl.dataset.id;
      const cat = catOf(id);
      manualState.pending[cat] = id;
      playSound('click');
      renderManualPlayerCards();
    };
  });

  $('#mc-btn-next').onclick = () => {
    const { character, weapon, place } = manualState.pending;
    if (!character || !weapon || !place) return;
    manualState.hands[p.id] = [character, weapon, place];
    p.hand = [character, weapon, place];
    playSound('click');

    if (!isLast) {
      manualState.playerIdx++;
      manualState.pending = { character: null, weapon: null, place: null };
      renderManualPlayerGate();
    } else {
      // فحص أمان: التأكد من عدم اختيار نفس الكرت لأكثر من لاعب بالخطأ
      const seenCards = new Map();
      let duplicate = null;
      for (const [pid, hand] of Object.entries(manualState.hands)) {
        for (const cid of hand) {
          if (seenCards.has(cid)) {
            duplicate = { cid, p1: seenCards.get(cid), p2: pid };
            break;
          }
          seenCards.set(cid, pid);
        }
        if (duplicate) break;
      }
      if (duplicate) {
        const p1Name = g.players.find(pl => pl.id === duplicate.p1)?.name || 'لاعب';
        const p2Name = g.players.find(pl => pl.id === duplicate.p2)?.name || 'لاعب';
        toast(`⚠️ تنبيه: كرت «${item(duplicate.cid)?.name}» تم اختياره لكل من ${p1Name} و${p2Name}. يرجى إعادة إدخال الكروت.`);
        manualState.playerIdx = 0;
        manualState.hands = {};
        manualState.pending = { character: null, weapon: null, place: null };
        renderManualPlayerGate();
        return;
      }
      startManualCanceledCards();
    }
  };
}

function startManualCanceledCards() {
  manualState.canceled = { character: [], weapon: [], place: [] };
  renderManualCanceledCards();
}

function renderManualCanceledCards() {
  show('scr-local-manual');
  const g = L.g;
  const n = g.players.length;
  const needed = 10 - n;   // عدد الكروت الملغية المطلوبة لكل فئة (11 - 1 للحل - عدد اللاعبين)
  const container = $('#lm-container');
  if (!container) return;

  const allHands = new Set();
  for (const h of Object.values(manualState.hands)) {
    if (h) h.forEach(c => allHands.add(c));
  }

  const availChars = CHARACTERS.filter(c => !allHands.has(c.id));
  const availWeaps = WEAPONS.filter(w => !allHands.has(w.id));
  const availPlaces = PLACES.filter(p => !allHands.has(p.id));

  const countC = manualState.canceled.character.length;
  const countW = manualState.canceled.weapon.length;
  const countP = manualState.canceled.place.length;
  const isComplete = countC === needed && countW === needed && countP === needed;

  const renderCanceledGrid = (list, cat) => list.map(c => {
    const isCanceled = manualState.canceled[cat].includes(c.id);
    let badge = '';
    let cls = '';
    if (isCanceled) {
      cls = ' sel';
      badge = '<span class="cbadge out">❌ ملغي</span>';
    } else if (manualState.canceled[cat].length === needed) {
      cls = ' ownc';
      badge = '<span class="cbadge own">✉️ الجريمة</span>';
    }
    return `<div class="card${cls}" data-id="${c.id}" data-cat="${cat}">
      ${badge}
      <img src="${c.img}" alt="">
      <div class="cn">${c.name}</div>
    </div>`;
  }).join('');

  const remChar = availChars.find(c => !manualState.canceled.character.includes(c.id));
  const remWeap = availWeaps.find(w => !manualState.canceled.weapon.includes(w.id));
  const remPlace = availPlaces.find(p => !manualState.canceled.place.includes(p.id));

  container.innerHTML = `
    <div style="text-align:center;margin-bottom:16px">
      <h2 style="margin:4px 0 8px">إدخال الكروت الملغية (الزائدة) 🚫</h2>
      <p class="hint" style="line-height:1.8">
        اختاروا الكروت الملغية المستبعدة لديكم واقعياً (${needed} كروت من كل فئة).<br>
        <span style="color:#f0d67a">الكرت الوحيد المتبقي الذي لا تختارونه سيكون هو كرت الجريمة في الظرف تلقائياً 🔍</span>
      </p>
    </div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>1. الشخصيات الملغية (${countC}/${needed})</span>
      <span style="font-size:12px;color:${countC === needed ? '#2ecc71' : '#f0d67a'}">
        ${countC === needed ? `✅ الجريمة: ${remChar?.name || ''}` : `المتبقي للاختيار: ${needed - countC}`}
      </span>
    </div>
    <div class="grid3">${renderCanceledGrid(availChars, 'character')}</div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>2. الأسلحة الملغية (${countW}/${needed})</span>
      <span style="font-size:12px;color:${countW === needed ? '#2ecc71' : '#f0d67a'}">
        ${countW === needed ? `✅ الجريمة: ${remWeap?.name || ''}` : `المتبقي للاختيار: ${needed - countW}`}
      </span>
    </div>
    <div class="grid3">${renderCanceledGrid(availWeaps, 'weapon')}</div>

    <div class="cat-h" style="display:flex;justify-content:space-between;align-items:center">
      <span>3. الأماكن الملغية (${countP}/${needed})</span>
      <span style="font-size:12px;color:${countP === needed ? '#2ecc71' : '#f0d67a'}">
        ${countP === needed ? `✅ الجريمة: ${remPlace?.name || ''}` : `المتبقي للاختيار: ${needed - countP}`}
      </span>
    </div>
    <div class="grid3">${renderCanceledGrid(availPlaces, 'place')}</div>

    <div style="margin-top:20px;position:sticky;bottom:8px;background:rgba(20,12,6,0.94);padding:10px;border-radius:12px;border:1px solid #7a5a2a">
      <button class="btn big alt" id="mc-btn-finish" style="width:100%" ${isComplete ? '' : 'disabled'}>
        تأكيد وبدء اللعبة 🎮
      </button>
    </div>
  `;

  container.querySelectorAll('.card').forEach(cardEl => {
    cardEl.onclick = () => {
      const id = cardEl.dataset.id;
      const cat = cardEl.dataset.cat;
      const list = manualState.canceled[cat];
      const idx = list.indexOf(id);
      if (idx >= 0) {
        list.splice(idx, 1);
      } else {
        if (list.length >= needed) {
          toast(`تم اختيار الحد الأقصى (${needed}) لهذه الفئة — ألغِ تحديد كرت أولاً للتبديل`);
          return;
        }
        list.push(id);
      }
      playSound('click');
      renderManualCanceledCards();
    };
  });

  $('#mc-btn-finish').onclick = () => {
    if (!isComplete) return;

    const crimeChar = availChars.find(c => !manualState.canceled.character.includes(c.id))?.id;
    const crimeWeap = availWeaps.find(w => !manualState.canceled.weapon.includes(w.id))?.id;
    const crimePlace = availPlaces.find(p => !manualState.canceled.place.includes(p.id))?.id;

    if (!crimeChar || !crimeWeap || !crimePlace) {
      toast('حدث خطأ في تحديد كروت الجريمة');
      return;
    }

    g.solution = {
      character: crimeChar,
      weapon: crimeWeap,
      place: crimePlace,
    };
    g.extras = [
      ...manualState.canceled.character,
      ...manualState.canceled.weapon,
      ...manualState.canceled.place,
    ];
    L.cardsKnown = true;
    g.cardsKnown = true;
    saveGame();
    toast('تم تعيين الكروت والجريمة بنجاح! 🎯');
    renderOrder();
  };
}

/** خطّاف طور «بلا خريطة»: بعد كرت المساعدة يعود اللاعب لقائمة إجراءاته
    بدل أن ينهي المحرك دوره آلياً كما يفعل على الخريطة. */
function attachLocalHooks() {
  const g = L.g;
  if (!g) return;
  if (L.settings.map) { g.afterHelpHook = null; return; }
  g.afterHelpHook = gg => {
    if (gg.phase === E.PHASE.OVER || gg.phase === E.PHASE.FINAL) return false;
    const p = E.cur(gg);
    if (!p || ['muabbad', 'edam', 'dead', 'out'].includes(p.status)) return false;
    gg.phase = E.PHASE.ROLL;          // قائمة إجراءات الدور (واقعياً يكملون لعبهم)
    return true;
  };
}

/* ============================================================
   ٥) شاشة تحديد الدور — نرد الجهاز أو اختيار البادئ يدوياً
   ============================================================ */
function renderOrder() {
  const g = L.g;
  show('scr-local-order');
  const allRolled = g.players.every(p => p.orderRoll !== null);
  const done = g.phase !== E.PHASE.ORDER || allRolled;

  $('#lo-list').innerHTML = g.players.map((p, i) => `
    <li><span><span style="display:inline-block;width:11px;height:11px;border-radius:50%;
      background:${COLORS[i % 10]};margin-left:7px"></span>${esc(p.name)}</span>
      <span>${p.orderRoll === null ? '<span class="badge">…</span>'
        : `<span class="die mini-die">${p.orderRoll}</span>`}</span></li>`).join('');

  const go = $('#lo-go');
  if (done) {
    const starter = g.players.find(p => p.id === g.order[0]);
    $('#lo-stage').innerHTML = `
      <div class="turncard">
        <div class="who">صاحب أكبر مجموع يبدأ اللعب</div>
        <div class="nm">🏁 ${esc(starter?.name || '—')} يبدأ!</div>
        <p class="hint">ثم يكمل الدور بترتيب الجلوس عكس عقارب الساعة.</p>
      </div>`;
    go.hidden = false;
    go.textContent = L.settings.deal ? 'متابعة — كشف الكروت الزائدة ⬅' : 'بدء اللعب 🎮';
    saveGame();
    return;
  }
  go.hidden = true;

  if (L.settings.orderDice) {
    const next = g.players.find(p => p.orderRoll === null);
    $('#lo-stage').innerHTML = `
      <p class="hint">بالطريقة التقليدية: كل لاعب يرمي حجري النرد، وصاحب أكبر مجموع يبدأ.</p>
      <div class="turncard">
        <div class="who">ناولوا الجهاز إلى</div>
        <div class="nm">${esc(next.name)}</div>
        <button class="btn big" id="lo-roll">ارمِ حجري النرد 🎲🎲</button>
      </div>`;
    $('#lo-roll').onclick = () => {
      playSound('dice');
      E.rollForOrder(g, next.id);
      renderOrder();
      saveGame();
    };
  } else {
    $('#lo-stage').innerHTML = `
      <p class="hint">رميتم النرد واقعياً — اختاروا صاحب أكبر مجموع ليبدأ اللعب:</p>
      <div class="grid3" style="grid-template-columns:1fr 1fr">
        ${g.players.map(p => `<button class="btn" data-s="${p.id}">${esc(p.name)}</button>`).join('')}
      </div>`;
    $('#lo-stage').querySelectorAll('[data-s]').forEach(b => b.onclick = () => {
      E.setStarter(g, b.dataset.s);
      renderOrder();
    });
  }
}

$('#lo-go').onclick = () => {
  if (L.settings.deal) { renderExtras(); return; }
  beginGame();
};
$('#lo-back').onclick = () => { L.names = []; L.nameIdx = 0; L.g = null; clearSave(); renderNames(); };

/* ============================================================
   ٦) شاشة الكروت الزائدة — تُكشف للجميع ليشطبوها من المحضر
   ============================================================ */
function renderExtras() {
  const g = L.g;
  show('scr-local-extras');
  $('#le-grid').innerHTML = g.extras.map(c => cardHTML(c)).join('');
}

$('#le-go').onclick = () => beginGame();

function beginGame() {
  playSound('gamestart');
  show('scr-local-game');
  L.holder = null;
  commit();
}

/* ============================================================
   ٧) بوابة الخصوصية — «ناول الجهاز إلى فلان» + «كشف كروتي»
   ============================================================ */
let shownGateFor = null;

function gateKind(pid) {
  const g = L.g, pd = g.pending;
  if (pd) {
    if (pd.type === 'roll_off') return 'roll';
    if (pd.type === 'vote') return 'vote';
    return 'pending';
  }
  if (g.phase === E.PHASE.FINAL) return 'final';
  if (g.phase === E.PHASE.ANSWER && g.question && !g.question.open
      && !g.question.answer && g.question.answerer === pid) return 'answer';
  if (L.afterAnswerFor === pid && g.phase === E.PHASE.NOTES) return 'reveal';
  return 'turn';
}

function gateTo(pid, force = false) {
  const g = L.g;
  const p = g.players.find(x => x.id === pid);
  if (!p) return;
  if (!force && shownGateFor === pid + '|' + gateKind(pid) && modalOpen) return;
  shownGateFor = pid + '|' + gateKind(pid);
  const kind = gateKind(pid);
  const hasCards = L.settings.deal || L.cardsKnown;
  const backs = hasCards
    ? `<div class="fcards-row">${backcardHTML('character')}${backcardHTML('weapon')}${backcardHTML('place')}</div>`
    : '';
  const T = {
    turn: hasCards
      ? { h: `دورك يا <b>${esc(p.name)}</b>`, s: 'انتهى دور اللاعب السابق وقُلبت الكروت.<br>خذ الجهاز وحدك ثم اكشف كروتك — لا تُريها لأحد!', b: 'كشف كروتي 👁️' }
      : { h: `دورك يا <b>${esc(p.name)}</b>`, s: 'انتهى دور اللاعب السابق.<br>خذ الجهاز وابدأ دورك.', b: 'ابدأ دوري ▶️' },
    answer: { h: `<b>${esc(p.name)}</b><br>أنت تملك إجابة على السؤال!`, s: 'ناولوا الجهاز إليه سراً — لا يراه أحد غيره.<br>سيختار الكرت الذي يكشفه للسائل.', b: 'اختيار جواب 🃏' },
    reveal: { h: `أُجيب على السؤال ✅`, s: `أعيدوا الجهاز إلى <b style="color:#f0d67a">${esc(p.name)}</b> (السائل)<br>ليشاهد الإجابة وحده دون بقية اللاعبين.`, b: 'عرض الإجابة 👁️' },
    roll:   { h: `<b>${esc(p.name)}</b>`, s: 'مبارزة نرد — خذ الجهاز وارمِ نردك دون أن يراه خصمك.', b: 'ارمِ نردك 🎲' },
    vote:   { h: `<b>${esc(p.name)}</b>`, s: 'أنت من عضاوات الحارة — خذ الجهاز وصوّت بسرّية.', b: 'التصويت 🗳️' },
    pending:{ h: `<b>${esc(p.name)}</b>`, s: 'مطلوب منك إجراء — خذ الجهاز وتابع.', b: 'اتخاذ الإجراء ⚡' },
    final:  { h: `<b>${esc(p.name)}</b>`, s: 'التوقع النهائي — خذ الجهاز وسجّل توقعك بسرّية.', b: 'سجّل توقعي 📝' },
  }[kind] || { h: `<b>${esc(p.name)}</b>`, s: 'خذ الجهاز.', b: 'متابعة' };

  // يحق لحامل كرت الداية كشف الإجابة قبل عرضها للسائل (اختياري)
  let dayaBtn = '';
  if (kind === 'reveal' && L.settings.help) {
    const q = g.question;
    const holders = E.alive(g).filter(x => x.id !== q?.askerId && x.id !== q?.answer?.by
      && (x.heldCards || []).includes('daya'));
    if (holders.length && q?.answer?.by) {
      dayaBtn = `<button class="btn ghost" id="gate-daya" style="margin-top:8px">👁️ أولاً: ${esc(holders[0].name)} يستعمل كرت الداية ليرى الإجابة</button>`;
    }
  }

  modal(`<div class="gatebox">
    <div class="lock">🔒</div>
    <h2>${T.h}</h2>
    <p class="gsub">${T.s}</p>
    ${backs}
    <button class="btn big" id="gate-go">${T.b}</button>
    ${dayaBtn}
  </div>`, () => {
    $('#gate-go').onclick = () => {
      L.holder = pid;
      L.justRevealed = true;
      shownGateFor = null;
      if (kind === 'turn') playSound('myturn');
      closeLocked();
      deferModal(() => renderGame(), 60);
    };
    const db = $('#gate-daya');
    if (db) db.onclick = () => {
      const q = g.question;
      const h = E.alive(g).find(x => x.id !== q?.askerId && x.id !== q?.answer?.by
        && (x.heldCards || []).includes('daya'));
      if (!h) return;
      L.holder = h.id;                 // يمسك الجهاز مؤقتاً ليستعمل الداية
      shownGateFor = null;
      closeLocked();
      deferModal(() => { renderGame(); useHeldCard('daya'); }, 60);
    };
  }, { locked: true, privacy: true });
}

/* ============================================================
   ٨) قلب الكروت عند نهاية الدور ثم بوابة اللاعب التالي
   ============================================================ */
function endTurnFlow() {
  const g = L.g, pid = L.holder;
  if (!g || !pid) return;
  const r = g.phase === E.PHASE.NOTES ? E.continueTurn(g, pid) : E.forceEndTurn(g, pid);
  if (r?.err) return toast(r.err);
  L.afterAnswerFor = null;
  L.dispDice = null;
  if (L.settings.deal || L.cardsKnown) {
    // اقلب الكروت لتُظهر ظهرها قبل بوابة اللاعب التالي
    document.querySelectorAll('#lg-myhand .flipcard').forEach(el => el.classList.add('flipped'));
    setTimeout(() => commit(), 640);
  } else {
    commit();
  }
}

/* ============================================================
   ٩) الموجّه الرئيسي: من يجب أن يمسك الجهاز الآن؟
   ============================================================ */
function requiredActor() {
  const g = L.g;
  if (!g || g.phase === E.PHASE.OVER) return null;
  const pd = g.pending;
  if (pd) {
    if (pd.type === 'roll_off') return pd.waiting.find(id => pd.rolls[id] == null) || null;
    if (pd.type === 'vote') {
      const v = g.vote || { yes: [], no: [] };
      return pd.voters.find(id => !v.yes.includes(id) && !v.no.includes(id)) || null;
    }
    return pd.playerId;
  }
  if (g.phase === E.PHASE.FINAL)
    return g.final?.voters.find(id => !g.final.guesses[id]) || null;
  if (g.phase === E.PHASE.ANSWER && g.question && !g.question.open
      && !g.question.answer && g.question.answerer)
    return g.question.answerer;
  const c = E.cur(g);
  return c?.id || E.alive(g)[0]?.id || null;
}

/** يستدعى بعد كل تغيير في الحالة: حفظ + رسم + توجيه الجهاز لمن يلزمه */
function commit({ skipGate = false } = {}) {
  if (!L.g) return;
  saveGame();
  updateLocalHomeBtn();
  renderGame();
  if (skipGate) return;
  if (showPublicEvents()) return;      // لها أولوية على بوابة التناوب
  routeTurn();
}

function routeTurn() {
  const g = L.g;
  if (!g) return;
  if (g.phase === E.PHASE.OVER) { showGameOver(); return; }
  const actor = requiredActor();
  if (!actor) { renderGame(); return; }
  if (L.holder !== actor) {
    // اقلب الكروت فوراً إن كان ظاهراً منها شيء قبل تغيير اليد
    if (L.holder && (L.settings.deal || L.cardsKnown))
      document.querySelectorAll('#lg-myhand .flipcard').forEach(el => el.classList.add('flipped'));
    setTimeout(() => { if (L.g) gateTo(actor); }, L.holder ? 480 : 0);
    return;
  }
  renderGame();
}

/** أحداث علنية (خروج لاعب / نقل جثة) تُعرض قبل بوابة تناوب الجهاز */
function showPublicEvents() {
  const g = L.g, t = L.trk;
  if (!g || !t) return false;
  if (g.elimination && g.elimination.at !== t.elimAt) {
    t.elimAt = g.elimination.at;
    const e = g.elimination;
    const isMe = e.id === L.holder;
    const why = { accuse: 'توقّع خطأً وخرج من اللعبة', satour: 'قُتل بكرت أبو ساطور',
                  revenge: 'مات في الثأر', edam: 'نُفّذ فيه حكم الإعدام' }[e.reason] || 'خرج من اللعبة';
    const hasCards = L.settings.deal || L.cardsKnown;
    playSound(e.reason === 'accuse' ? 'wrong' : 'death');
    modal(`<h3>${isMe ? '🚪 خرجتَ من اللعبة!' : `🚪 خرج ${esc(e.name)}`}</h3>
      <p class="hint">${why} — وهذه بطاقاته، وقد شُطبت من محضركم:</p>
      <div class="grid3">${(hasCards ? e.hand : []).map(c => cardHTML(c, 'known')).join('')}</div>
      ${hasCards ? '<p class="hint" style="color:#9fd8ae">استبعِدوا هذه الثلاث من الجريمة.</p>' : ''}`,
      null, { onClose: () => deferModal(() => commit(), 30) });
    return true;
  }
  if (g.bodyMoved && g.bodyMoved.at !== t.bodyAt) {
    t.bodyAt = g.bodyMoved.at;
    const bm = g.bodyMoved;
    if (bm.success) {
      playSound('card_naql_jutha');
      modal(`<h3>🚨 نُقلت الجثة!</h3>
        <div class="helpcard"><img src="assets/help/naql_jutha.jpg" alt=""></div>
        <p class="hint" style="font-size:15px;line-height:1.85;color:#f0d67a">
          قام <b>${esc(bm.byName)}</b> بنقل الجثة إلى اللاعب <b style="color:#7fd99a">${esc(bm.targetName)}</b>!<br>
          مكان الجريمة الحقيقي أصبح الآن أحد الأماكن التي بحوزة <b style="color:#7fd99a">${esc(bm.targetName)}</b>.
        </p>`, null, { onClose: () => deferModal(() => commit(), 30) });
      toast(`🚨 نُقلت الجثة إلى كرت مكان بحوزة ${bm.targetName}`);
    } else {
      modal(`<h3>⚠️ كرت نقل الجثة</h3>
        <p class="hint" style="font-size:15px;line-height:1.8;color:#f4e7c4">
          حاول <b style="color:#f0d67a">${esc(bm.byName)}</b> نقل الجثة إلى <b style="color:#f0d67a">${esc(bm.targetName)}</b>،
          لكنه لا يحمل أي كرت مكان، فأُلغي مفعول الكرت وبقي مسرح الجريمة دون تغيير.</p>`,
        null, { onClose: () => deferModal(() => commit(), 30) });
    }
    return true;
  }
  return false;
}

/* ============================================================
   ١٠) رسم شاشة اللعب
   ============================================================ */
function renderGame() {
  const g = L.g;
  if (!g) return;
  const holderId = L.holder || g.order[g.turnIdx] || g.players[0]?.id;
  const V = E.viewFor(g, holderId);
  L.V = V;
  const meC = E.cur(g);
  const myTurn = !!L.holder && meC?.id === L.holder;

  $('#lg-round').textContent = 'الجولة ' + g.round;
  $('#lg-turn').textContent = myTurn ? '⭐ دورك — أنت المستجوب' : `دور: ${meC?.name || '—'}`;

  // النرد المعروض: من المحرك (وضع الخريطة) أو العرض المحلي (بلا خريطة)
  const dice = (L.settings.map ? V.dice : null) || L.dispDice;
  $('#lg-dicebox').innerHTML = dice ? dice.map(d => `<div class="die">${d}</div>`).join('') : '';

  renderQBanner(V);

  if (L.settings.map) {
    $('#lg-mapframe').hidden = false;
    $('#lg-zoomctl').style.display = '';
    $('#lg-nomap').hidden = true;
    drawMapL(V);
  } else {
    $('#lg-mapframe').hidden = true;
    $('#lg-zoomctl').style.display = 'none';
    $('#lg-nomap').hidden = false;
    renderNoMap(g);
  }

  renderHand(V);
  syncButtons(V, myTurn);
  renderPrompt(V, myTurn);
  processNotices(V);
}

/* لوحة السؤال المعلن للجميع */
function renderQBanner(V) {
  const el = $('#lg-qbanner');
  const g = L.g, q = g.question;
  if (!q || !['answer', 'notes'].includes(g.phase)) { el.hidden = true; return; }
  el.hidden = false;
  const asker = g.players.find(p => p.id === q.askerId);
  const names = (q.items || [q.character, q.weapon, q.place]).map(i => item(i)?.name || '—');
  let line;
  const answerBy = q.answer?.by || q.answerBy;
  if (answerBy) {
    const by = g.players.find(p => p.id === answerBy);
    line = `<span class="ok">✅ ${esc(by?.name || '—')} كشف كرتاً</span>`;
  } else if (g.phase === 'notes' || q.done) {
    line = `<span class="no">❗ لا يوجد إجابة — لا أحد يملك أياً من العناصر</span>`;
  } else if (q.open) {
    line = `⏳ السؤال مطروح على الجميع — سجّلوا النتيجة عند السائل`;
  } else {
    const a = g.players.find(p => p.id === q.answerer);
    line = `⏳ بانتظار إجابة <b>${esc(a?.name || '…')}</b>`;
  }
  const passed = (q.passed || []).length ? `<br>مرّوا بلا إجابة: ${q.passed.map(esc).join('، ')}` : '';
  el.innerHTML = `<div class="qt">❓ سؤال ${esc(asker?.name || '—')}</div>`
    + `<div class="qi"><b>${names[0]}</b> + <b>${names[1]}</b> + <b>${names[2]}</b></div>`
    + `<div class="qs">${line}${passed}</div>`;
}

/* لوحة اللاعبين وحالاتهم عند اللعب بلا خريطة */
function renderNoMap(g) {
  const cur = E.cur(g);
  const st = s => ({ active: '', farari: '🏃 فراري', muabbad: '🔒 مؤبد', edam: '⚖️ إعدام', dead: '💀', out: '👁️ خارج' }[s] ?? '');
  $('#lg-nomap').innerHTML = `
    <div class="nm-title">🗺️ <b>الخريطة واقعية</b> — تتبّعوا حركتكم على لوحتكم، وسجّلوا هنا ما يخصّ الجهاز فقط</div>
    <div class="nm-players">${g.players.map((p, i) => `
      <span class="nm-p${p.id === cur?.id ? ' on' : ''}${['dead', 'out'].includes(p.status) ? ' off' : ''}">
        <span class="dot" style="background:${COLORS[i % 10]}"></span>${esc(p.name)}
        <span class="st">${st(p.status)}</span>
      </span>`).join('')}
    </div>`;
}

/* كروت صاحب الجهاز — مقلوبة أو مكشوفة */
function renderHand(V) {
  const box = $('#lg-myhand');
  if (!L.settings.deal && !L.cardsKnown) { box.innerHTML = ''; return; }
  if (!L.holder || !V?.me || ['dead', 'out'].includes(V.me.status)) {
    // قبل البوابة الأولى أو متفرّج: لا كروت ظاهرة
    box.innerHTML = L.holder ? '' :
      `<div class="fcards-row" style="display:flex;gap:10px">${backcardHTML('character')}${backcardHTML('weapon')}${backcardHTML('place')}</div>`;
    return;
  }
  const reveal = L.justRevealed;
  L.justRevealed = false;
  box.innerHTML = (V.me.hand || []).map((c, i) => flipcardHTML(c, reveal, i * 110)).join('')
    + heldCardsHTML();
  // حركة كشف الكروت بعد البوابة: تُرسم مقلوبة ثم تُقلب للوجه بالتتابع
  if (reveal) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      box.querySelectorAll('.flipcard').forEach(el => el.classList.remove('flipped'));
    }));
  }
  // كروت المساعدة المحفوظة
  box.querySelectorAll('.helpstack').forEach(el => el.onclick = () => openHeldCards());
  box.querySelectorAll('[data-help]').forEach(el => {
    if (el.parentElement?.classList.contains('helpstack')) return;
    el.onclick = () => useHeldCard(el.dataset.help);
  });
}

function openHeldCards() {
  const held = L.V?.me?.heldCards || [];
  if (!held.length) return;
  modal(`<h3>كروت المساعدة المحفوظة</h3>
    <p class="hint">اضغط على الكرت الذي تريد استخدامه.</p>
    <div class="grid3 held-tray">${held.map(k => heldCardHTML(k, true)).join('')}</div>`, () => {
    $('#m-body').querySelectorAll('[data-help]').forEach(el => {
      el.onclick = () => { const k = el.dataset.help; closeModal(); deferModal(() => useHeldCard(k), 60); };
    });
  });
}

/* ---------------- الأزرار حسب السياق والميزات المفعّلة ---------------- */
function syncButtons(V, myTurn) {
  const g = L.g, S = L.settings;
  const phase = g.phase;
  const spect = V?.me && ['dead', 'out'].includes(V.me.status);
  const inPlay = ['roll', 'move', 'help', 'ask', 'answer', 'notes'].includes(phase);

  const show = (id, on) => { $(id).hidden = !on; };

  // زر رمي النرد: على الجهاز (خريطة أو بلا خريطة) متى كانت خاصية النرد مفعّلة
  show('#lg-roll', myTurn && phase === 'roll' && !spect && S.dice);
  show('#lg-dicein', myTurn && phase === 'roll' && !spect && S.map && !S.dice);
  show('#lg-place', myTurn && phase === 'roll' && !spect && !S.map);
  show('#lg-drawhelp', myTurn && phase === 'roll' && !spect && !S.map && S.help);
  const canAsk = myTurn && phase === 'ask' && V.question?.askerId === L.holder;
  show('#lg-ask', canAsk);
  $('#lg-ask').disabled = !canAsk;
  show('#lg-mahdar', S.notes && !spect);
  const F = V.final;
  const accuseOn = S.accuse && !['lobby', 'order', 'over'].includes(phase);
  show('#lg-accuse', accuseOn);
  $('#lg-accuse').disabled = !accuseOn
    || (phase === 'final' ? (!F?.mine || F?.done) : false);
  $('#lg-accuse').textContent = phase === 'final' ? 'التوقع النهائي 📝' : 'كشف الجريمة 🔍';
  $('#lg-accuse').classList.toggle('urgent', !!V?.me?.mustAccuse);

  const myPending = !!V.pending && V.pending.playerId === L.holder;
  const iAsked = V.question?.askerId === L.holder;
  const canEnd = !!L.holder && !spect && inPlay && phase !== 'final'
    && (myTurn || myPending || iAsked);
  $('#lg-end').disabled = !canEnd;
  $('#lg-end').textContent = phase === 'notes' ? 'التالي ⏭️' : 'إنهاء دوري ⏭️';
  $('#lg-end').classList.toggle('urgent', phase === 'notes' && canEnd);
}

function renderPrompt(V, myTurn) {
  const g = L.g, S = L.settings;
  const phase = g.phase;
  const me = V.me;
  const turnP = g.players.find(p => p.id === V.turnPlayerId);
  let msg = '';

  if (!L.holder) msg = 'جهّزوا الجهاز — ستظهر بوابة اللاعب الأول';
  else if (phase === 'roll' && myTurn)
    msg = S.map
      ? (S.dice ? 'ارمِ زوج النرد للتحرك على الخريطة' : 'ارموا النرد واقعياً ثم سجّلوا قيمتيه هنا')
      : 'دورك — تصرّفوا على لوحتكم الواقعية، وسجّلوا هنا ما تريدون تشغيله على الجهاز، ثم «إنهاء دوري»';
  else if (phase === 'move' && myTurn)
    msg = `تحرّك حتى ${V.moveBudget} خطوة — اضغط مربعاً أخضر، أو مربعك الأزرق للبقاء مكانك`;
  else if (phase === 'ask')
    msg = V.question?.askerId === L.holder ? 'اختر عناصر السؤال (شخصية + سلاح)' : `${turnP?.name || '—'} يجهّز سؤاله…`;
  else if (phase === 'answer') {
    if (g.question?.open) msg = 'السؤال معروض للجميع — أجيبوا واقعياً ثم سجّل السائل النتيجة';
    else if (V.question?.answererId === L.holder) msg = 'تملك إجابة — اختر الكرت الذي تكشفه للسائل';
    else {
      const a = g.players.find(p => p.id === g.question?.answererId);
      msg = `بانتظار إجابة ${a?.name || '…'}`;
    }
  }
  else if (phase === 'notes') {
    const q = g.question;
    msg = q?.answer?.by
      ? `${g.players.find(p => p.id === q.answer.by)?.name || '—'} كشف بطاقة${q.askerId === L.holder ? ' لك' : ' للسائل'}`
      : 'لا يوجد إجابة!';
    msg += V.question?.askerId === L.holder || myTurn ? ' — اضغط «التالي» للمتابعة' : '';
  }
  else if (phase === 'final') {
    msg = V.final?.mine
      ? (V.final.done ? `✅ سُجّل توقعك — بانتظار البقية (${V.final.submitted}/${V.final.total})`
                      : '📝 التوقع النهائي — اختر عناصر الجريمة')
      : '⏳ التوقع النهائي جارٍ — ناولوا الجهاز لمن يتوقع';
  }
  else if (phase === 'over') msg = '';
  else if (!myTurn) msg = `بانتظار ${turnP?.name || '…'}…`;

  if (me && ['dead', 'out'].includes(me.status))
    msg = me.status === 'dead' ? '💀 قُتلت — أنت متفرّج الآن' : '👁️ خرجتَ من اللعبة — أنت متفرّج';
  if (me?.status === 'farari') msg = '🏃 أنت «فراري» — تتنقل في الطريق الترابي فقط. ' + msg;
  if (me?.doubleSteps > 0 && myTurn) msg = '🐎 خطواتك مضاعفة ×2. ' + msg;
  if (g.endAfterRound && phase !== 'final') msg = '⏳ قرّبت: تنتهي اللعبة بعد هذه الجولة — ' + msg;
  $('#lg-prompt').textContent = msg;
}

/* ---------------- إشعارات صاحب الجهاز الحالي ---------------- */
function processNotices(V) {
  const g = L.g, t = L.trk, S = L.settings;
  if (!V?.me || !t) return;
  const pid = L.holder;
  if (!pid || V.me.id !== pid) return;

  // الكرت المسحوب من صندوق المساعدة
  if (S.help && V.me.lastDrawn && V.me.lastDrawn.at !== t.drawnAt[pid]) {
    t.drawnAt[pid] = V.me.lastDrawn.at;
    const dk = V.me.lastDrawn.key;
    const d = HELP_CARDS.find(h => h.key === dk);
    if (d) {
      const held = (V.me.heldCards || []).includes(d.key);
      const ignored = V.me.lastDrawn.ignored;
      modal(`<h3>${ignored ? '⚖️ كرت مُهمَل' : '🎁 صندوق المساعدة'}</h3>
        <p class="hint">سحبتَ كرت <b style="color:#f0d67a">${d.name}</b></p>
        <div class="helpcard">${d.img ? `<img src="${d.img}" alt="${d.name}">` : ''}<p>${d.text}</p></div>
        <p class="hint" style="color:${ignored ? '#e88b7d' : '#9fd8ae'}">
          ${ignored ? '❌ أنت محكوم بالإعدام — يُكشف الكرت ويُهمَل. لا ينقذك إلا «العفو العام».'
                    : (held ? '📌 الكرت محفوظ معك — استخدمه لاحقاً من بطاقاتك.' : '✅ طُبّقت قاعدة الكرت.')}
        </p>`, () => cardDrawnSound(dk, ignored));
    }
  }

  // كُشفت لك بطاقة
  if (V.me.notice && V.me.notice.at !== t.noticeAt[pid]) {
    t.noticeAt[pid] = V.me.notice.at;
    const nt = V.me.notice, it = item(nt.card);
    const fromTayeb = nt.via === 'أبو الطيب';
    if (it) modal(`<h3>${fromTayeb ? '🕵️ أبو الطيب كشف لك' : '🔍 كُشفت لك بطاقة'}</h3>
      ${fromTayeb ? '<p class="hint" style="color:#f0d67a">هذا أحد عناصر الجريمة الحقيقية!</p>' : ''}
      <div class="reveal">
        <img src="${it.img}" alt="${it.name}">
        <p class="who"><b style="color:#f0d67a">${it.name}</b><br>
        ${fromTayeb ? '<span style="color:#7fd99a">عنصر مؤكَّد من الجريمة</span>'
                    : `من <b>${esc(nt.from)}</b> · <span style="opacity:.75">${esc(nt.via)}</span>`}</p>
      </div>
      <p class="hint">${fromTayeb ? 'سُجِّل في محضرك. والآن عليك التصريح بتوقعك للجريمة.'
                                   : 'سُجِّلت في محضرك تلقائياً — لا يعرفها أحد سواك.'}</p>`,
      () => (nt.via === 'صطيف' ? playSoundQueued : playSound)('reveal'));
  }

  // نتيجة الممر المختصر (السهم الأصفر)
  if (V.me.lastYellow && V.me.lastYellow.at !== t.yellowAt[pid]) {
    t.yellowAt[pid] = V.me.lastYellow.at;
    const y = V.me.lastYellow;
    modal(`<h3>${y.hit ? '✅ عبرت الممر!' : '❌ لم تعبر'}</h3>
      <p class="hint">اخترت <b style="color:#f0d67a">${y.picks.join(' و ')}</b> · جاء النرد <b style="color:#f0d67a">${y.roll}</b></p>
      <div class="dice-row"><div class="die">${y.roll}</div></div>
      <p class="hint">${y.hit ? 'انتقلت إلى الطريق الترابي ولك رمية جديدة.' : 'فرصة العبور 2 من 6 — حاول لاحقاً.'}</p>`);
  }

  // أبو الطيب: التصريح الإجباري بالتوقع بعد الكشف
  if (V.me.mustAccuse && !t.mustShown) {
    t.mustShown = true;
    toast('أبو الطيب كشف لك — عليك التصريح بتوقعك الآن');
    const waitThenAccuse = () => {
      if (!L.V?.me?.mustAccuse) return;
      if (modalOpen || modalQueue.length) return deferModal(waitThenAccuse, 400);
      openAccuse();
    };
    deferModal(waitThenAccuse, 650);
  }
  if (!V.me.mustAccuse) t.mustShown = false;

  // إجراءات كروت المساعدة المعلّقة
  if (V.pending) {
    const key = JSON.stringify(V.pending);
    if (key !== t.pendingKey) {
      t.pendingKey = key;
      // نافذة إجراء جديدة تستبدل الحالية فوراً (تحديث لحظي لنافذة المبارزة)
      if (modalOpen) { modalQueue = []; closeModal(true); deferModal(() => openPending(V.pending), 60); }
      else openPending(V.pending);
    }
  } else {
    t.pendingKey = null;
    if (modalOpen && modalKind === 'pending') closeLocked();
  }

  // نافذة الإجابة (كروت الجهاز)
  if (g.phase === 'answer' && g.question && !g.question.open
      && g.question.answerer === pid && !g.question.answer && V.question?.options) {
    const key = `${g.question.askedAt}|${pid}`;
    if (t.answerKey !== key) {
      t.answerKey = key;
      openAnswer(V.question.options);
    }
  } else if (g.phase !== 'answer') t.answerKey = null;

  // التوقع النهائي (كرت قرّبت)
  if (g.phase === 'final' && V.final?.mine && !V.final.done) {
    const key = `${V.final.round}|${pid}`;
    if (t.finalShown !== key && !modalOpen) {
      t.finalShown = key;
      openAccuse();
    }
  }
}

/* أصوات كرت مسحوب من صندوق المساعدة */
const CARD_SOUNDS = ['mino_inte', 'abo_diab', 'abo_tayeb', 'qarrabat', 'stayf', 'afw', 'naql_jutha'];
const BAD_CARDS = ['edam', 'muabbad', 'farari'];
const NEUTRAL_CARDS = ['nufous', 'baladiya', 'darak', 'abo_satour', ...CARD_SOUNDS];
function cardDrawnSound(k, ignored) {
  playSound('helpbox');
  if (ignored) return;
  const play = (k === 'stayf') ? playSoundQueued : playSound;
  if (CARD_SOUNDS.includes(k)) play('card_' + k);
  else if (k === 'abo_satour') play('card_abo_satour');
  else if (BAD_CARDS.includes(k)) play('cardbad');
  else if (!NEUTRAL_CARDS.includes(k)) play('cardgood');
}

/* ============================================================
   ١١) الخريطة: الرسم + التكبير + التحريك (نسخة الطور المحلي)
   ============================================================ */
function pxPerUnit() {
  const svg = $('#lg-map');
  const w = svg?.getBoundingClientRect().width || 0;
  return w > 0 ? w / M.IMG_W : 0.4;
}

function drawMapL(V) {
  const svg = $('#lg-map');
  if (!svg) return;
  let h = '';
  const reach = new Set(V?.me?.reachable || []);
  const W = M.IMG_W, H = M.IMG_H;
  const vw = W / view.z, vh = H / view.z;
  view.x = Math.max(0, Math.min(W - vw, view.x));
  view.y = Math.max(0, Math.min(H - vh, view.y));
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${vw} ${vh}`);

  h += `<image href="assets/map_bg.jpg" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>`;

  const tp = L.teleportMode;
  const farariTp = tp && V.me?.status === 'farari';
  const myTurn = L.holder && V.turnPlayerId === L.holder;
  const canStay = V.phase === 'move' && myTurn && !tp;
  M.CELLS.forEach((c, i) => {
    const isMe = canStay && i === V.me.pos;
    const isTpHint = tp && (!farariTp || M.DIRT.has(i));
    const cls = 'cell' + ((isTpHint || reach.has(i)) ? ' hint' : '') + (isMe ? ' stay' : '');
    h += `<rect class="${cls}" x="${c.x0}" y="${c.y0}" `
       + `width="${c.x1 - c.x0}" height="${c.y1 - c.y0}" rx="3" data-i="${i}"/>`;
  });

  const mark = (i, cls, sym) => {
    const c = M.CELLS[i]; if (!c) return '';
    const w = c.x1 - c.x0, hh = c.y1 - c.y0;
    const r = Math.min(w, hh) * 0.30;
    const cx = c.x0 + w / 2, cy = c.y0 + hh / 2;
    return `<circle class="mk-bg ${cls}" cx="${cx}" cy="${cy}" r="${r}"/>`
         + `<text class="mk-tx" x="${cx}" y="${cy + r * 0.62}" style="font-size:${r * 1.25}px">${sym}</text>`;
  };
  M.HELP_BOXES.forEach(i => { h += mark(i, 'mk-box', '🎁'); });
  for (const [i] of M.DOORS) h += mark(i, 'mk-door', '🚪');
  for (const t of M.TUNNELS) for (const i of t) h += mark(i, 'mk-tun', '↕');
  M.YELLOW.forEach(i => { h += mark(i, 'mk-yel', '➜'); });
  h += mark(M.ABO_TAYEB, 'mk-tayeb', '🕵');

  {
    const c = M.CELLS[M.START];
    h += `<rect class="startc" x="${c.x0 + 3}" y="${c.y0 + 3}" `
       + `width="${c.x1 - c.x0 - 6}" height="${c.y1 - c.y0 - 6}" rx="4"/>`;
  }

  // قطع اللاعبين + أسماؤهم
  const at = {};
  L.g.players.filter(p => p.status !== 'out' && p.status !== 'dead')
    .forEach(p => { (at[p.pos] ||= []).push(p); });
  let labels = '';
  for (const [ci, list] of Object.entries(at)) {
    const c = M.CELLS[ci]; if (!c) continue;
    const cx0 = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
    const r = Math.min(13, (c.x1 - c.x0) / 2.6);
    const fs = 12 / (pxPerUnit() * view.z);
    list.forEach((p, k) => {
      const i0 = L.g.players.findIndex(q => q.id === p.id);
      const off = list.length > 1 ? (k - (list.length - 1) / 2) * (r * 1.05) : 0;
      const cx = cx0 + off;
      h += `<circle class="tokshadow" cx="${cx}" cy="${cy + 2}" r="${r + 1}"/>`;
      h += `<circle class="tok" cx="${cx}" cy="${cy}" r="${r}" fill="${COLORS[i0 % 10]}"/>`;
      if (p.id === L.holder) h += `<circle class="tokme" cx="${cx}" cy="${cy}" r="${r + 4}"/>`;
      const nm = esc(p.name.length > 9 ? p.name.slice(0, 8) + '…' : p.name);
      const ty = cy - r - 5 - (list.length - 1 - k) * (fs + 3);
      const wBox = nm.length * fs * 0.62 + fs * 0.7;
      const hBox = fs * 1.35;
      labels += `<rect class="tnbg" x="${cx - wBox / 2}" y="${ty - hBox + fs * 0.28}"`
              + ` width="${wBox}" height="${hBox}" rx="${hBox * 0.34}"`
              + ` style="stroke:${COLORS[i0 % 10]};stroke-width:${Math.max(0.8, 1.4 / view.z)}"/>`
             + `<text class="tname${p.id === L.holder ? ' me' : ''}" x="${cx}" y="${ty}" style="font-size:${fs}px">${nm}</text>`;
    });
  }
  h += labels;

  svg.innerHTML = h;
  const zl = $('#lg-zlevel');
  if (zl) zl.textContent = Math.round(view.z * 100) + '%';
  initMapGestures();

  // النقر على الخلايا: الانتقال، أو اختيار وجهة النمس
  svg.querySelectorAll('.cell.stay').forEach(el => el.onclick = () => onCellTap(+el.dataset.i));
  svg.querySelectorAll('.cell.hint').forEach(el => el.onclick = () => onCellTap(+el.dataset.i));
}

function onCellTap(i) {
  const g = L.g, pid = L.holder;
  if (!g || !pid) return;
  if (L.teleportMode) {
    const r = E.resolvePending(g, pid, { to: i });
    if (r?.err) return toast(r.err);
    L.teleportMode = false;
    closeModal();
    playSound('move');
    commit();
    return;
  }
  if (g.phase !== 'move' || E.cur(g)?.id !== pid) return;
  const before = E.cur(g).pos;
  const r = E.movePlayer(g, pid, i);
  if (r?.err) return toast(r.err);
  playSound(M.TUNNELS.some(t => t.includes(E.cur(g)?.pos)) && before !== E.cur(g)?.pos ? 'tunnel' : 'move');
  commit();
}

/* التكبير والتحريك (مطابق لسلوك طور الشبكة) */
function svgPoint(e) {
  const svg = $('#lg-map'), r = svg.getBoundingClientRect();
  const W = M.IMG_W, H = M.IMG_H;
  const vw = W / view.z, vh = H / view.z;
  return {
    x: view.x + ((e.clientX - r.left) / r.width) * vw,
    y: view.y + ((e.clientY - r.top) / r.height) * vh,
  };
}
function zoomAt(factor, px, py) {
  const W = M.IMG_W, H = M.IMG_H;
  const z0 = view.z;
  const z1 = Math.max(Z_MIN, Math.min(Z_MAX, z0 * factor));
  if (z1 === z0) return;
  const rx = (px - view.x) / (W / z0);
  const ry = (py - view.y) / (H / z0);
  view.z = z1;
  view.x = px - rx * (W / z1);
  view.y = py - ry * (H / z1);
  if (L.V) drawMapL(L.V);
}
function zoomButtons(f) {
  const W = M.IMG_W, H = M.IMG_H;
  zoomAt(f, view.x + (W / view.z) / 2, view.y + (H / view.z) / 2);
}
function resetZoom() { view.z = 1; view.x = 0; view.y = 0; if (L.V) drawMapL(L.V); }

$('#lg-zin').onclick = () => zoomButtons(1.35);
$('#lg-zout').onclick = () => zoomButtons(1 / 1.35);
$('#lg-zfit').onclick = resetZoom;

function initMapGestures() {
  const svg = $('#lg-map');
  if (!svg || svg._gestures) return;
  svg._gestures = true;

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const p = svgPoint(e);
    zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
  }, { passive: false });

  for (const ev of ['gesturestart', 'gesturechange', 'gestureend'])
    svg.addEventListener(ev, e => e.preventDefault(), { passive: false });

  if ('ontouchstart' in window) {
    let tDist = 0, tZoom = 1, tPan = null;
    svg.addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        tDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        tZoom = view.z; tPan = null;
        e.preventDefault();
      } else if (e.touches.length === 1 && view.z > 1) {
        const t = e.touches[0];
        tPan = { ...svgPoint(t), vx: view.x, vy: view.y, sx: t.clientX, sy: t.clientY, on: false };
      }
    }, { passive: false });
    svg.addEventListener('touchmove', e => {
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (tDist > 0) {
          const mid = { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 };
          const p = svgPoint(mid);
          const target = Math.max(Z_MIN, Math.min(Z_MAX, tZoom * (d / tDist)));
          zoomAt(target / view.z, p.x, p.y);
        }
        e.preventDefault();
        return;
      }
      if (e.touches.length === 1 && tPan) {
        const t = e.touches[0];
        const far = Math.abs(t.clientX - tPan.sx) + Math.abs(t.clientY - tPan.sy);
        if (!tPan.on && far > 10) tPan.on = true;
        if (tPan.on) {
          const p = svgPoint(t);
          view.x = tPan.vx + (tPan.x - p.x);
          view.y = tPan.vy + (tPan.y - p.y);
          if (L.V) drawMapL(L.V);
          e.preventDefault();
        }
      }
    }, { passive: false });
    const tEnd = e => {
      if (e.touches.length === 0) { tDist = 0; tPan = null; }
      else if (e.touches.length < 2) tDist = 0;
    };
    svg.addEventListener('touchend', tEnd);
    svg.addEventListener('touchcancel', tEnd);
  }

  let pts = new Map(), startDist = 0, startZ = 1, panFrom = null, moved = 0, captured = false;
  const PAN_THRESHOLD = 10;
  svg.addEventListener('pointerdown', e => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    moved = 0;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      startDist = Math.hypot(a.x - b.x, a.y - b.y);
      startZ = view.z;
      panFrom = null;
    }
  });
  svg.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    moved += Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y);
    prev.x = e.clientX; prev.y = e.clientY;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (startDist > 0) {
        const p = svgPoint({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
        const target = Math.max(Z_MIN, Math.min(Z_MAX, startZ * (dist / startDist)));
        zoomAt(target / view.z, p.x, p.y);
      }
      e.preventDefault();
      return;
    }
    if (pts.size === 1 && view.z > 1) {
      const far = Math.abs(e.clientX - prev.x0) + Math.abs(e.clientY - prev.y0);
      if (!panFrom && far > PAN_THRESHOLD) {
        panFrom = { ...svgPoint(e), vx: view.x, vy: view.y };
        if (!captured) { try { svg.setPointerCapture(e.pointerId); captured = true; } catch {} }
      }
      if (panFrom) {
        const p = svgPoint(e);
        view.x = panFrom.vx + (panFrom.x - p.x);
        view.y = panFrom.vy + (panFrom.y - p.y);
        if (L.V) drawMapL(L.V);
        e.preventDefault();
      }
    }
  });
  const end = e => {
    if (captured) { try { svg.releasePointerCapture(e.pointerId); } catch {} captured = false; }
    pts.delete(e.pointerId);
    if (pts.size < 2) startDist = 0;
    if (pts.size === 0) panFrom = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('click', e => {
    if (moved > 24) { e.stopPropagation(); e.preventDefault(); }
    moved = 0;
  }, true);
}

/* ============================================================
   ١٢) أزرار شاشة اللعب
   ============================================================ */
// رمي النرد على الجهاز (في وضع الخريطة يطبّقه المحرك؛ وبلا خريطة عرض فقط)
$('#lg-roll').onclick = () => {
  const g = L.g, pid = L.holder;
  if (!g || !pid) return;
  if (L.settings.map) {
    const r = E.rollDice(g, pid);
    if (r?.err) return toast(r.err);
    playSound('dice');
    commit();
  } else {
    L.dispDice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
    playSound('dice');
    renderGame();
    saveGame();
  }
};

// نرد واقعي مع خريطة الجهاز: إدخال قيمتي النرد يدوياً
$('#lg-dicein').onclick = () => {
  const g = L.g, pid = L.holder;
  if (!g || !pid) return;
  const picks = [];
  modal(`<h3>سجّل رميتك الواقعية 🎲</h3>
    <p class="hint">ما قيمة كل حجر من حجري النرد اللذين رميتهما واقعياً؟</p>
    <div class="cat-h">النرد الأول</div>
    <div class="dicepick">${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn numb" data-d0="${n}">${n}</button>`).join('')}</div>
    <div class="cat-h">النرد الثاني</div>
    <div class="dicepick">${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn numb" data-d1="${n}">${n}</button>`).join('')}</div>
    <div class="dp-sum">المجموع: <b id="dp-total">—</b></div>
    <button class="btn big" id="dp-go" disabled>تأكيد والتحرك ⬅</button>`, () => {
    const upd = () => {
      $('#dp-total').textContent = picks.length === 2 ? picks[0] + picks[1] : '—';
      $('#dp-go').disabled = picks.length !== 2;
    };
    $('#m-body').querySelectorAll('[data-d0],[data-d1]').forEach(b => b.onclick = () => {
      const idx = b.dataset.d0 ? 0 : 1;
      picks[idx] = +(b.dataset.d0 || b.dataset.d1);
      b.parentElement.querySelectorAll('.numb').forEach(x => x.classList.remove('alt'));
      b.classList.add('alt');
      upd();
    });
    $('#dp-go').onclick = () => {
      const r = E.rollDiceManual(g, pid, picks[0], picks[1]);
      if (r?.err) return toast(r.err);
      playSound('dice');
      closeModal();
      commit();
    };
  });
};

// بلا خريطة: «دخلت مكاناً» — اختيار المكان ثم شاشة السؤال
$('#lg-place').onclick = () => {
  modal(`<h3>أي مكان دخلت واقعياً؟ 🚪</h3>
    <p class="hint">سيطرح سؤالك عن هذا المكان.</p>
    <div class="grid3">${PLACES.map(p => `<button class="btn" data-p="${p.id}">${p.name}</button>`).join('')}</div>`, () => {
    $('#m-body').querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
      const place = b.dataset.p;
      closeModal();
      deferModal(() => openAsk(place), 60);
    });
  });
};

// بلا خريطة: سحب كرت مساعدة (وقفت واقعياً على صندوق مساعدة)
$('#lg-drawhelp').onclick = () => {
  const g = L.g, pid = L.holder;
  if (!g || !pid) return;
  const p = E.cur(g);
  if (!p || p.id !== pid) return toast('ليس دورك');
  E.drawHelp(g, p);
  commit();
};

$('#lg-ask').onclick = () => openAsk(L.V?.question?.place);
$('#lg-mahdar').onclick = () => openMahdar();
$('#lg-accuse').onclick = () => openAccuse();
$('#lg-end').onclick = endTurnFlow;

/* الصوت */
function updateSoundBtn() {
  const b = $('#lg-sound');
  if (!b) return;
  b.textContent = soundOn() ? '🔊' : '🔇';
  b.classList.toggle('off', !soundOn());
}
$('#lg-sound').onclick = () => {
  modal(`<h3>🔊 إعدادات الصوت</h3>
    <div class="volrow" style="justify-content:center">
      <button class="btn ghost" id="snd-toggle" style="flex:0 0 auto;padding:12px 24px">
        ${soundOn() ? '🔊 الصوت مفعّل' : '🔇 الصوت مكتوم'}</button>
    </div>
    <div class="volrow">
      <span style="color:#a68f68;font-size:12.5px">مستوى الصوت</span>
      <input type="range" id="snd-vol" min="0" max="100" value="${Math.round(soundVol() * 100)}">
      <span id="snd-volv" style="color:var(--gold);font-weight:800;min-width:42px">${Math.round(soundVol() * 100)}%</span>
    </div>`, () => {
    $('#snd-toggle').onclick = () => {
      setSoundOn(!soundOn());
      $('#snd-toggle').textContent = soundOn() ? '🔊 الصوت مفعّل' : '🔇 الصوت مكتوم';
      updateSoundBtn();
      if (soundOn()) playSound('click');
    };
    const v = $('#snd-vol');
    v.oninput = () => { setSoundVol(v.value / 100); $('#snd-volv').textContent = v.value + '%'; };
    v.onchange = () => playSound('click');
  });
};
updateSoundBtn();

/* السجل (الأسئلة والأجوبة) */
$('#lg-log').onclick = () => {
  const qa = L.g?.qaLog || [];
  modal(`<h3>سجل الأسئلة والأجوبة</h3>`
    + (qa.length ? [...qa].reverse().map(l => `<div class="logline">${esc(l.text)}</div>`).join('')
                 : `<p class="hint">لم يُطرح أي سؤال بعد.</p>`));
};

/* قائمة ☰: القوانين — إنهاء اللعبة — حفظ وخروج */
$('#lg-menu').onclick = () => {
  modal(`<h3>☰ قائمة اللعبة المحلية</h3>
    <button class="btn" id="lm-rules">📜 قوانين اللعبة</button>
    ${!L.settings.accuse ? '<button class="btn danger" id="lm-finish">🏁 إنهاء اللعبة وإعلان الفائز</button>'
                         : '<button class="btn danger" id="lm-finish">🏁 إنهاء اللعبة</button>'}
    <button class="btn ghost" id="lm-exit">🚪 حفظ اللعبة والخروج للرئيسية</button>`, () => {
    $('#lm-rules').onclick = () => { closeModal(); deferModal(showRulesL, 100); };
    $('#lm-finish').onclick = () => { closeModal(); deferModal(confirmFinishLocal, 100); };
    $('#lm-exit').onclick = () => {
      saveGame();
      toast('حُفظت اللعبة — يمكنكم متابعتها لاحقاً من «لعب محلي»');
      setTimeout(() => location.reload(), 700);
    };
  });
};

function showRulesL() {
  modal(`<h3>قوانين اللعبة</h3>
  <div style="font-size:13.5px;line-height:2;color:#d8c9a4">
  <b style="color:#f0d67a">🎯 الهدف:</b> اكشف عناصر الجريمة الثلاثة (شخصية + سلاح + مكان) قبل الجميع، وتصبح زعيم الحارة.<br><br>
  <b style="color:#f0d67a">🎮 الطور المحلي:</b> يلعب الجميع على هذا الجهاز بالتناوب. عند نهاية دورك اضغط «إنهاء دوري» فتُقلب الكروت، ثم ناول الجهاز لمن بعده، وهو يضغط «كشف كروتي» ليرى كروته وحده.<br><br>
  <b style="color:#f0d67a">❓ السؤال:</b> عند السؤال يظهر اسم أول لاعب يملك عنصراً من السؤال مع زر «اختيار جواب» — ناولوه الجهاز ليختار الكرت الذي يكشفه لك، ثم يعود الجهاز إليك لتشاهد الإجابة وحدك.<br><br>
  <b style="color:#f0d67a">🃏 ما فعّلتموه من الإعداد يُلعب هنا</b> (خريطة، نرد، محضر، توزيع كروت، كروت مساعدة، كشف جريمة، نرد تحديد الدور)، وما لم تفعّلوه يُلعب واقعياً بينكم.<br>
  </div>`);
}

function confirmFinishLocal() {
  modal(`<h3>🏁 إنهاء اللعبة</h3>
    <p class="hint" style="color:#f4e7c4">هل تريد بالتأكيد إنهاء هذه اللعبة المحلية؟<br>ستُحذف البيانات المحفوظة.</p>
    ${!L.settings.accuse ? `<div class="cat-h">من كشف الجريمة؟ (اختياري)</div>
      <div class="grid3" style="grid-template-columns:1fr 1fr" id="lf-winner">
        ${L.g.players.map(p => `<button class="btn" data-w="${p.id}">${esc(p.name)}</button>`).join('')}
      </div>` : ''}
    <button class="btn danger" id="lf-yes">إنهاء اللعبة نهائياً</button>
    <button class="btn ghost" id="lf-no">إلغاء</button>`, () => {
    let winner = null;
    $('#m-body').querySelectorAll('[data-w]').forEach(b => b.onclick = () => {
      winner = b.dataset.w;
      $('#lf-yes').click();
    });
    $('#lf-yes').onclick = () => {
      const w = L.g.players.find(p => p.id === winner);
      clearSave();
      modal(`<h3>انتهت اللعبة</h3>
        <p style="text-align:center;font-size:20px;color:#f0d67a">${w ? `🏆 ${esc(w.name)} هو زعيم الحارة!` : 'انتهت اللعبة المحلية.'}</p>
        <button class="btn big" id="lf-home">العودة للرئيسية 🏠</button>`, () => {
        $('#lf-home').onclick = () => location.reload();
      }, { locked: true });
    };
    $('#lf-no').onclick = () => closeModal();
  });
}

/* ============================================================
   ١٣) شاشة اختيار السؤال (شخصية + سلاح)
   ============================================================ */
function currentAskKey(placeId) {
  const g = L.g;
  if (!g || !L.holder || g.phase !== E.PHASE.ASK) return null;
  return `${g.round}|${L.holder}|${placeId}`;
}

function openAsk(placeId) {
  const g = L.g, S = L.settings;
  if (!g || !placeId) return;
  const key = currentAskKey(placeId) || `${g.round}|${L.holder}|${placeId}`;
  if (L.askDraftKey !== key) {
    L.askDraftKey = key;
    L.pendingSel = { character: null, weapon: null };
  }
  const markDeal = S.deal || L.cardsKnown;
  const grid = list => list.map(c => (markDeal ? markedCard(c.id) : cardHTML(c.id))
    .replace('class="card', `class="card${L.pendingSel[catOf(c.id)] === c.id ? ' sel' : ''}`)).join('');
  const manual = !S.map;

  modal(`<h3>شاشة اختيار السؤال</h3>
  <p class="hint">المكان ${manual ? 'الذي دخلته واقعياً' : 'محدد تلقائياً'}: <b style="color:#f0d67a">${item(placeId).name}</b>
  ${markDeal ? '<br><span style="font-size:12px">❌ = مكشوفة للجميع · ✅ = بحوزتك</span>' : ''}</p>
  <div class="cat-h">اختر شخصية</div><div class="grid3" id="g-c">${grid(CHARACTERS)}</div>
  <div class="cat-h">اختر سلاحاً</div><div class="grid3" id="g-w">${grid(WEAPONS)}</div>
  <button class="btn" id="ask-go" ${L.pendingSel.character && L.pendingSel.weapon ? '' : 'disabled'}>اطرح السؤال ❓</button>
  ${manual ? '<button class="btn ghost" id="ask-cancel" style="margin-top:8px">تراجع</button>' : ''}`, () => {
    const upd = () => $('#ask-go').disabled = !(L.pendingSel.character && L.pendingSel.weapon);
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const id = el.dataset.id, cat = catOf(id);
      el.parentElement.querySelectorAll('.card').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel');
      L.pendingSel[cat] = id;
      upd();
    });
    const cancel = $('#ask-cancel');
    if (cancel) cancel.onclick = () => { closeModal(); };
    $('#ask-go').onclick = () => {
      const { character, weapon } = L.pendingSel;
      if (!character || !weapon) return;
      closeModal();
      if (!S.deal && !L.cardsKnown) {
        askOpenFlow(character, weapon, placeId);
        return;
      }
      // طور ASK جاهز (دخل الباب على الخريطة أو بالنمس) ⟵ المحرك يعرف المكان
      const r = (g.phase === E.PHASE.ASK && g.question?.askerId === L.holder)
        ? E.ask(g, L.holder, character, weapon)
        : E.askDirect(g, L.holder, character, weapon, placeId);
      if (r?.err) return toast(r.err);
      L.askDraftKey = null;
      L.pendingSel = { character: null, weapon: null };
      playSound(r.noAnswer ? 'noanswer' : 'ask');
      commit();
    };
  });
}

/* سؤال بأيادٍ واقعية: الجهاز لا يعرف كروت أحد، فيسجّل السائل النتيجة */
function askOpenFlow(character, weapon, placeId) {
  const g = L.g;
  const r = E.askOpen(g, L.holder, character, weapon, placeId);
  if (r?.err) return toast(r.err);
  L.askDraftKey = null;
  L.pendingSel = { character: null, weapon: null };
  playSound('ask');
  saveGame();
  renderGame();

  const names = [item(character)?.name, item(weapon)?.name, item(placeId)?.name];
  modal(`<h3>السؤال مطروح ❓</h3>
    <p class="hint">اقرؤوا السؤال بصوت عالٍ:</p>
    <div class="qi" style="text-align:center;font-size:17px;color:#f4e7c4;font-weight:800;line-height:2">
      <b style="color:#f0d67a">${names[0]}</b> + <b style="color:#f0d67a">${names[1]}</b> + <b style="color:#f0d67a">${names[2]}</b>
    </div>
    <p class="hint">يردّ اللاعبون بالتتابع عكس عقارب الساعة — أول من يملك عنصراً يكشف كرتاً للسائل وحده.<br>هل كشف أحد اللاعبين كرتاً؟</p>
    <button class="btn alt" id="oa-yes">نعم — سجّل الجواب ✅</button>
    <button class="btn danger" id="oa-no" style="margin-top:8px">لا أحد يملك أياً منها ❗</button>`, () => {
    $('#oa-no').onclick = () => {
      E.recordOpenAnswer(g, null, null);
      playSound('noanswer');
      closeModal();
      toast('سُجّل: لا يوجد إجابة');
      commit();
    };
    $('#oa-yes').onclick = () => {
      const others = g.players.filter(p => p.id !== L.holder && !['dead', 'out'].includes(p.status));
      modal(`<h3>من كشف الكرت؟</h3>
        <p class="hint">اختاروا اللاعب الذي أظهر كرتاً للسائل.</p>
        <div class="grid3" style="grid-template-columns:1fr">${others.map(p =>
          `<button class="btn" data-a="${p.id}">${esc(p.name)}</button>`).join('')}</div>`,
        () => {
          $('#m-body').querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
            const byId = b.dataset.a;
            pickShownCard(byId, { character, weapon, placeId });
          });
        });
    };
  }, { locked: true });
}

/* بعد اختيار المجيب: تسجيل الكرت المكشوف (اختياري — لمحضر السائل) */
function pickShownCard(byId, q) {
  const g = L.g;
  const by = g.players.find(p => p.id === byId);
  const ids = [q.character, q.weapon, q.placeId];   // الكرت المكشوف يكون دائماً من عناصر السؤال
  const dim = c => ids.includes(c.id) ? '' : ' dim';
  modal(`<h3>أي كرت كشفه ${esc(by?.name || '—')}؟</h3>
    <p class="hint">السائل رأى الكرت واقعياً — سجّلوه هنا ليُشطب في محضره تلقائياً (اختياري).<br>
    الكرت المكشوف يكون دائماً أحد عناصر السؤال الثلاثة.</p>
    <div class="cat-h">الشخصيات</div><div class="grid3">${CHARACTERS.map(c => cardHTML(c.id, dim(c))).join('')}</div>
    <div class="cat-h">الأسلحة</div><div class="grid3">${WEAPONS.map(c => cardHTML(c.id, dim(c))).join('')}</div>
    <div class="cat-h">الأماكن</div><div class="grid3">${PLACES.map(c => cardHTML(c.id, dim(c))).join('')}</div>
    <button class="btn ghost" id="psc-skip">تخطّي — سجّل «كشف كرتاً» دون تحديده</button>`, () => {
    const done = cardId => {
      const r = E.recordOpenAnswer(g, byId, cardId || null);
      if (r?.err) return toast(r.err);
      playSound('answer');
      closeLocked();
      commit();
    };
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const id = el.dataset.id;
      if (!ids.includes(id)) return toast('الكرت المكشوف يكون من عناصر السؤال الثلاثة فقط');
      el.parentElement.querySelectorAll('.card').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel');
      deferModal(() => done(id), 180);
    });
    $('#psc-skip').onclick = () => done(null);
  }, { locked: true });
}

/* ============================================================
   ١٤) شاشة الإجابة — كروت المجيب المطابقة فقط
   ============================================================ */
function openAnswer(opts) {
  const g = L.g, q = g.question;
  modal(`<h3>اختيار الجواب 🃏</h3>
  <p class="hint">تملك ${opts.length > 1 ? 'عناصر من السؤال' : 'عنصراً من السؤال'}.<br>
    اكشف كرتاً واحداً فقط للسائل <b style="color:#f0d67a">${esc(g.players.find(p => p.id === q.askerId)?.name || '')}</b>.</p>
  <div class="grid3">${opts.map(c => cardHTML(c)).join('')}</div>`, () => {
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const r = E.answer(g, L.holder, el.dataset.id);
      if (r?.err) return toast(r.err);
      L.afterAnswerFor = q.askerId;
      playSound('answer');
      closeLocked();
      commit();
    });
  }, { locked: true, kind: 'answer' });
}

/* ============================================================
   ١٥) شاشة كشف الجريمة / التوقع النهائي
   ============================================================ */
function openAccuse(sel) {
  const g = L.g;
  if (!g) return;

  // إذا كنا في جولة التوقع النهائي، يملأ اللاعب صاحب الدور توقعه
  if (g.phase === E.PHASE.FINAL) {
    if (L.holder) openAccuseForm(L.holder, sel);
    return;
  }

  // في اللعب العادي: يمكن لأي لاعب أن يكشف الجريمة في أي وقت
  const activePlayers = g.players.filter(p => p.status !== 'dead' && p.status !== 'out');
  if (!activePlayers.length) return toast('لا يوجد لاعبون متاحون');

  modal(`<h3>🔍 كشف الجريمة</h3>
    <p class="hint">يمكن لأي لاعب أن يكشف الجريمة في أي وقت.<br>
    اختر اسم اللاعب الذي يريد كشف الجريمة الآن:</p>
    <div class="plist" style="display:flex;flex-direction:column;gap:8px;margin:14px 0">
      ${activePlayers.map(p => {
        const isBlocked = p.blockedAccuse >= g.round;
        const isCur = p.id === L.holder;
        const pIdx = g.players.indexOf(p);
        return `<button class="btn" data-acc="${p.id}" ${isBlocked ? 'disabled' : ''} style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;text-align:right">
          <span style="display:flex;align-items:center;gap:8px">
            <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${COLORS[pIdx % 10]}"></span>
            <b style="font-size:14px">${esc(p.name)}</b>
            ${isCur ? '<span class="badge" style="background:#4a3b1a;color:#f0d67a;font-size:11px;padding:2px 6px;border-radius:4px">صاحب الدور</span>' : ''}
          </span>
          ${isBlocked ? '<span style="color:#e88b7d;font-size:11px">محجوب هذا الدور (نظمية)</span>' : '<span style="color:#f0d67a;font-weight:bold">كشف الجريمة ⬅</span>'}
        </button>`;
      }).join('')}
    </div>
    <button class="btn ghost" id="ac-pick-cancel">إلغاء والتراجع</button>`, () => {
    $('#ac-pick-cancel').onclick = () => closeModal();
    $('#m-body').querySelectorAll('[data-acc]').forEach(btn => {
      btn.onclick = () => {
        const accuserId = btn.dataset.acc;
        const accuser = g.players.find(p => p.id === accuserId);
        if (!accuser) return;
        closeModal();

        // إذا كان اللاعب هو نفسه صاحب الجهاز حالياً
        if (accuserId === L.holder) {
          deferModal(() => openAccuseForm(accuserId, sel, L.holder), 60);
          return;
        }

        // إذا كان لاعباً آخر، مناولة الجهاز بسرّية تامة
        deferModal(() => {
          modal(`<div class="gatebox">
            <div class="lock">🔒</div>
            <h2>ناولوا الجهاز إلى <b>${esc(accuser.name)}</b> ✋</h2>
            <p class="gsub">أنت على وشك كشف الجريمة.<br>خذ الجهاز وحدك لتسجيل توقعك بسرّية تامة دون أن يراه أحد!</p>
            <button class="btn big" id="ac-gate-start">أنا ${esc(accuser.name)} — فتح شاشة كشف الجريمة 🔍</button>
            <button class="btn ghost" id="ac-gate-back">تراجع</button>
          </div>`, () => {
            $('#ac-gate-start').onclick = () => {
              closeLocked();
              deferModal(() => openAccuseForm(accuserId, sel, L.holder), 60);
            };
            $('#ac-gate-back').onclick = () => {
              closeLocked();
              const orig = g.players.find(p => p.id === L.holder);
              toast(`أعيدوا الجهاز إلى ${orig?.name || 'صاحب الدور'}`);
            };
          }, { locked: true, privacy: true });
        }, 60);
      };
    });
  });
}

function openAccuseForm(accuserId, sel = null, originalHolder = null) {
  const g = L.g;
  const p = g.players.find(x => x.id === accuserId);
  if (!p) return;
  const d = { character: null, weapon: null, place: null, ...(sel || {}) };
  const mark = id => d[catOf(id)] === id ? ' sel' : '';
  const useMarked = L.settings.deal || L.cardsKnown;

  function markedCardFor(id, player) {
    if (!useMarked) return cardHTML(id);
    const shown = new Set(g?.extras || []);
    for (const pl of (g?.players || []))
      if (pl.revealed) (pl.hand || []).forEach(c => shown.add(c));
    const mine = new Set(player?.hand || []);
    let cls = '', tag = '';
    if (shown.has(id)) { cls = ' known'; tag = '<span class="cbadge out">❌ مكشوفة</span>'; }
    else if (mine.has(id)) { cls = ' ownc'; tag = '<span class="cbadge own">✅ معك</span>'; }
    return `<div class="card${cls}" data-id="${id}">${tag}`
         + `<img src="${item(id).img}" alt=""><div class="cn">${item(id).name}</div></div>`;
  }

  const grid = list => list.map(x => markedCardFor(x.id, p)
    .replace('class="card', `class="card${mark(x.id)}`)).join('');

  const F = L.V?.final;
  const isFinal = g.phase === 'final' && F?.mine;
  const head = isFinal
    ? `<h3>${F.round > 1 ? '🔁 توقّع الحسم' : '⏳ التوقع النهائي'}</h3>
       ${F.round > 1
         ? `<p class="hint" style="color:#f0d67a">تعادلتَ مع لاعبين في أعلى نسبة — توقّعوا مرة أخرى.</p>`
         : `<p class="hint">انتهت اللعبة بكرت «قرّبت» — سجّل توقعك، والفائز صاحب أعلى نسبة عناصر صحيحة.</p>`}
       <p class="hint" style="color:#9fd8ae">لا خسارة هنا — التوقع إجباري ولا يُخرجك من اللعبة.</p>`
    : `<h3>كشف الجريمة — ${esc(p.name)}</h3>
       <p class="hint" style="color:#e88b7d">تحذير: إذا أخطأت تخرج من اللعبة وتُكشف كروتك للجميع.</p>`;

  modal(`${head}
  <div class="cat-h">الشخصية</div><div class="grid3">${grid(CHARACTERS)}</div>
  <div class="cat-h">السلاح</div><div class="grid3">${grid(WEAPONS)}</div>
  <div class="cat-h">المكان</div><div class="grid3">${grid(PLACES)}</div>
  <button class="btn ${isFinal ? '' : 'danger'}" id="ac-go" ${d.character && d.weapon && d.place ? '' : 'disabled'}>${
    isFinal ? 'سجّل توقعي النهائي ✅' : 'أعلن التهمة 🔍'}</button>
  ${!isFinal ? '<button class="btn ghost" id="ac-form-cancel" style="margin-top:8px">تراجع</button>' : ''}`, () => {
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const id = el.dataset.id;
      el.parentElement.querySelectorAll('.card').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel');
      d[catOf(id)] = id;
      $('#ac-go').disabled = !(d.character && d.weapon && d.place);
    });
    const cancelBtn = $('#ac-form-cancel');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        closeModal();
        if (originalHolder && originalHolder !== accuserId) {
          const orig = g.players.find(x => x.id === originalHolder);
          toast(`أعيدوا الجهاز إلى ${orig?.name || 'صاحب الدور'}`);
        }
      };
    }
    $('#ac-go').onclick = () => {
      playSound('accuse');
      const r = E.accuse(g, accuserId, d);
      if (r?.err) { toast(r.err); return; }
      closeModal(true);
      if (originalHolder && originalHolder !== accuserId && g.phase !== E.PHASE.OVER) {
        // إذا أخطأ لاعب آخر غير صاحب الدور، بعد عرض الخروج نطلب إعادة الجهاز لصاحب الدور
        deferModal(() => {
          const orig = g.players.find(x => x.id === originalHolder);
          modal(`<h3>أعيدوا الجهاز إلى صاحب الدور ✋</h3>
            <p class="hint" style="font-size:15px;line-height:1.8">خرج <b style="color:#e88b7d">${esc(p.name)}</b> من اللعبة بعد كشف خاطئ.<br>ناولوا الجهاز إلى <b style="color:#f0d67a">${esc(orig?.name || 'صاحب الدور')}</b> لمتابعة دوره.</p>
            <button class="btn big" id="ac-return-btn">أنا ${esc(orig?.name || 'صاحب الدور')} — متابعة اللعب ▶️</button>`, () => {
            $('#ac-return-btn').onclick = () => {
              L.holder = originalHolder;
              closeLocked();
              commit();
            };
          }, { locked: true });
        }, 300);
      }
      commit();
    };
  }, isFinal ? { locked: true } : {});
}

/* ============================================================
   ١٦) إجراءات كروت المساعدة المعلّقة
   ============================================================ */
/** يوسم دالة تهيئة النافذة بأنها نافذة إجراء معلّق (يُقرأ في modal()) */
function kindPending(init) { init.__kind = 'pending'; return init; }

function openPending(pd) {
  if (pd.playerId && pd.playerId !== L.holder && pd.type !== 'roll_off') return;
  if (pd.type === 'roll_off' && !pd.waiting.includes(L.holder) && !pd.done) return;

  if (pd.type === 'teleport') {
    if (L.settings.map) {
      L.teleportMode = true;
      modal(`<h3>كرت النمس</h3>
        <p class="hint">اضغط أي مربع على الخريطة للانتقال إليه فوراً — بلا حدود للخطوات.<br>
        أُغلقت النافذة؟ كل المربعات مضاءة على الخريطة.</p>
        <button class="btn" id="tp-map">اختر من الخريطة</button>`,
        () => { $('#tp-map').onclick = () => { closeModal(); if (L.V) drawMapL(L.V); }; },
        { kind: 'pending' });
      if (L.V) drawMapL(L.V);
    } else {
      modal(`<h3>كرت النمس</h3>
        <p class="hint">انتقلوا واقعياً إلى أي مكان، وسجّل هنا المكان الذي دخلته لتطرح سؤالاً عنه.</p>
        <div class="grid3">${PLACES.map(p => `<button class="btn" data-p="${M.PLACE_NODE.get(p.id)}">${p.name}</button>`).join('')}</div>
        <button class="btn ghost" id="tp-skip">أهمل الكرت</button>`, kindPending(() => {
        $('#m-body').querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
          const r = E.resolvePending(L.g, L.holder, { to: +b.dataset.p });
          if (r?.err) return toast(r.err);
          closeModal();
          commit();
        });
        $('#tp-skip').onclick = () => {
          const r = E.forceEndTurn(L.g, L.holder);   // إهمال الكرت = إنهاء الدور بأمان
          if (r?.err) return toast(r.err);
          closeModal();
          commit();
        };
      }));
    }
    return;
  }

  if (pd.type === 'pick_player') {
    const g = L.g;
    const t = { mino_inte: 'منو انتي — اكشف كرتاً عشوائياً',
                abo_satour: 'أبو ساطور — اختر ضحية',
                naql_jutha: 'نقل الجثة — اختر لاعباً' }[pd.card] || 'اختر لاعباً';
    modal(`<h3>${t}</h3><div class="grid3" style="grid-template-columns:1fr">
      ${pd.targets.map(id => { const p = g.players.find(x => x.id === id);
        return `<button class="btn" data-t="${id}">${esc(p?.name || '—')}</button>`; }).join('')}</div>
      ${pd.card === 'abo_satour' ? `<button class="btn ghost" id="satour-skip">إهمال الكرت</button>` : ''}`,
      kindPending(() => {
        $('#m-body').querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
          const r = E.resolvePending(g, L.holder, { targetId: b.dataset.t });
          if (r?.err) return toast(r.err);
          closeModal();
          commit();
        });
        const skip = $('#satour-skip');
        if (skip) skip.onclick = () => {
          const r = E.resolvePending(g, L.holder, { skip: true });
          if (r?.err) return toast(r.err);
          closeModal();
          commit();
        };
      }));
    return;
  }

  if (pd.type === 'yellow') {
    const chosen = [];
    modal(`<h3>الممر المختصر</h3>
      <p class="hint">اختر رقمين من 1 إلى 6، ثم ارمِ النرد.<br>إن جاء النرد بأحدهما عبرت للطريق الترابي.</p>
      <div class="grid3" style="grid-template-columns:repeat(6,1fr)">
        ${[1, 2, 3, 4, 5, 6].map(n => `<button class="btn numb" data-n="${n}" style="padding:16px 0;font-size:19px">${n}</button>`).join('')}</div>
      <button class="btn" id="yl-go" disabled style="margin-top:14px">ارمِ النرد 🎲</button>
      <button class="btn ghost" id="yl-skip">تجاهل الممر</button>`, kindPending(() => {
      $('#m-body').querySelectorAll('.numb').forEach(b => b.onclick = () => {
        const n = +b.dataset.n, i = chosen.indexOf(n);
        if (i >= 0) { chosen.splice(i, 1); b.classList.remove('alt'); }
        else if (chosen.length < 2) { chosen.push(n); b.classList.add('alt'); }
        $('#yl-go').disabled = chosen.length !== 2;
      });
      $('#yl-go').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { numbers: chosen });
        if (r?.err) return toast(r.err);
        playSound('dice');
        closeModal();
        commit();
      };
      $('#yl-skip').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { numbers: [] });
        if (r?.err) return toast(r.err);
        closeModal();
        commit();
      };
    }));
    return;
  }

  if (pd.type === 'roll_off') { openRollOff(pd); return; }

  if (pd.type === 'revenge') {
    const att = L.g.players.find(x => x.id === pd.attackerId);
    modal(`<h3>نجوت من أبو ساطور!</h3>
      <p class="hint">حاول <b>${esc(att?.name || 'أحدهم')}</b> قتلك ونجوت.<br>
      إن ثأرت فموت أحدكما حتمي: تشابه النردين يقتل المهاجم الأصلي، واختلافهما يقتلك أنت.<br>وإن سامحت تستمر اللعبة دون قتل.</p>
      <button class="btn danger" id="rv-yes">الثأر ⚔️</button>
      <button class="btn alt" id="rv-no" style="margin-top:8px">المسامحة</button>`, () => {
      $('#rv-yes').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { revenge: true });
        if (r?.err) return toast(r.err);
        closeLocked();
        commit();
      };
      $('#rv-no').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { revenge: false });
        if (r?.err) return toast(r.err);
        closeLocked();
        commit();
      };
    }, { locked: true, kind: 'pending' });
    return;
  }

  if (pd.type === 'vote') {
    modal(`<h3>قرّبت — تصويت العضاوات</h3>
      <p class="hint">أنت من عضاوات الحارة. هل تريد إنهاء اللعبة بعد جولة واحدة؟<br>
      عندها يضع الجميع توقعاتهم، ويفوز صاحب أقرب توقع.</p>
      <button class="btn" id="vt-yes">نعم، أنهوها</button>
      <button class="btn ghost" id="vt-no" style="margin-top:8px">لا، أكملوا</button>`, () => {
      $('#vt-yes').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { yes: true });
        if (r?.err) return toast(r.err);
        closeModal();
        commit();
      };
      $('#vt-no').onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { yes: false });
        if (r?.err) return toast(r.err);
        closeModal();
        commit();
      };
    }, { kind: 'pending' });
    return;
  }
}

/* مبارزة النرد — كل لاعب يرمي سرّاً على الجهاز */
function openRollOff(pd) {
  const iAmA = pd.aId === L.holder;
  const inDuel = iAmA || pd.bId === L.holder;
  const foeId = iAmA ? pd.bId : pd.aId;
  const foeName = iAmA ? pd.bName : pd.aName;
  const myRoll = pd.rolls[L.holder];
  const foeRoll = pd.rolls[foeId];
  const par = n => (n % 2 === 0 ? 'زوجي' : 'فردي');

  const title = pd.kind === 'satour' ? '⚔️ أبو ساطور'
              : pd.kind === 'revenge' ? '⚔️ الثأر'
              : `🎲 ${pd.cardName || 'مبارزة النرد'}`;
  const meName = L.g.players.find(p => p.id === L.holder)?.name || 'أنت';
  const desc = pd.kind === 'satour'
    ? (iAmA ? `تحاول قتل <b style="color:#f0d67a">${esc(foeName)}</b>. إن تشابه النردان (فردي/زوجي) يموت.`
            : `<b style="color:#e88b7d">${esc(foeName)}</b> يحاول قتلك! إن تشابه النردان تموت.`)
    : pd.kind === 'revenge'
      ? (iAmA ? `تثأر من <b style="color:#f0d67a">${esc(foeName)}</b>. التشابه يقتله، والاختلاف يقتلك.`
              : `<b style="color:#e88b7d">${esc(foeName)}</b> يثأر منك! التشابه يقتلك، والاختلاف يقتله.`)
      : (iAmA ? `تتحدّى <b style="color:#f0d67a">${esc(foeName)}</b>. إن تشابه النردان يكشف لك كرتاً.`
              : `<b style="color:#f0d67a">${esc(foeName)}</b> يتحدّاك — إن تشابه النردان تكشف له كرتاً.`);

  modal(`<h3>${title}</h3>
    <p class="hint">${desc}</p>
    <div class="duelbox">
      <div class="side${myRoll != null ? ' done' : ''}">
        <div class="nm">${esc(meName)}</div>
        <div class="die big">${myRoll != null ? myRoll : '؟'}</div>
        <div class="pr">${myRoll != null ? par(myRoll) : 'لم يَرمِ بعد'}</div>
      </div>
      <div class="vs">ضد</div>
      <div class="side${foeRoll != null && pd.done ? ' done' : ''}">
        <div class="nm">${esc(foeName)}</div>
        <div class="die big">${foeRoll != null && pd.done ? foeRoll : '؟'}</div>
        <div class="pr">${foeRoll != null && pd.done ? par(foeRoll) : 'لم يَرمِ بعد'}</div>
      </div>
    </div>
    ${pd.done
      ? `<p class="hint" style="font-size:16px;color:${pd.same ? '#7fd99a' : '#e88b7d'}">
           ${pd.same ? '✅ تشابه النردان!' : '❌ اختلف النردان'}</p>
         <button class="btn" id="ro-apply">تطبيق قاعدة الكرت ⚖️</button>`
      : (inDuel && myRoll == null
          ? `<button class="btn urgent" id="ro-go">ارمِ نردك 🎲</button>`
          : `<p class="hint" style="color:#9fd8ae">✅ رميتَ نردك — ناول الجهاز لخصمك…</p>`)}`,
    () => {
      const go = $('#ro-go');
      if (go) go.onclick = () => {
        const r = E.resolvePending(L.g, L.holder, { roll: true });
        if (r?.err) return toast(r.err);
        playSound('dice');
        commit();
      };
      const ap = $('#ro-apply');
      if (ap) ap.onclick = () => {
        E.finishRollOff(L.g);
        closeLocked();
        commit();
      };
    }, { locked: true, kind: 'pending' });
  if (!pd.done) playSound('duel');
  else playSound(pd.same ? 'duelwin' : 'duellose');
}

/* ============================================================
   ١٧) استخدام الكروت المحتفَظ بها (مساعدة)
   ============================================================ */
function useHeldCard(k) {
  const g = L.g, V = L.V;
  const d = HELP_CARDS.find(h => h.key === k);
  if (!d || !V?.me) return;

  if (k === 'daya') {
    if (!heldCardUsable(k)) {
      modal(`<h3>${d.name}</h3>
        <div class="helpcard">${d.img ? `<img src="${d.img}" alt="">` : ''}<p>${d.text}</p></div>
        <p class="hint" style="color:#e88b7d">لا توجد إجابة مكشوفة الآن.<br>
        انتظر حتى يكشف أحد اللاعبين كرتاً رداً على سؤال لاعبٍ آخر، ثم استعمل الكرت.</p>`);
      return;
    }
    const by = g.players.find(x => x.id === g.question?.answer?.by);
    const asker = g.players.find(x => x.id === g.question?.askerId);
    modal(`<h3>${d.name}</h3>
      <p class="hint">كشف <b style="color:#f0d67a">${esc(by?.name || '—')}</b> كرتاً لـ<b>${esc(asker?.name || '—')}</b>.<br>
      هل تستعمل الداية لترى هذا الكرت؟</p>
      <p class="hint" style="color:#e88b7d">يُهمَل الكرت بعد الاستعمال — مرة واحدة فقط.</p>
      <button class="btn" id="dy-yes">اكشف الكرت 👁️</button>
      <button class="btn ghost" id="dy-no" style="margin-top:8px">لاحقاً</button>`, () => {
      $('#dy-yes').onclick = () => {
        const r = E.useHeld(g, L.holder, 'daya', {});
        if (r?.err) return toast(r.err);
        closeModal();
        commit();
      };
      $('#dy-no').onclick = () => { closeModal(); commit({ skipGate: false }); };
    });
    return;
  }

  if (k === 'nazmiyya') {
    const others = E.alive(g).filter(p => p.id !== L.holder);
    modal(`<h3>${d.name}</h3>
      ${d.img ? `<div class="helpcard"><img src="${d.img}" alt=""></div>` : ''}
      <p class="hint">${d.text}</p>
      <div class="grid3" style="grid-template-columns:1fr">
        ${others.map(p => `<button class="btn" data-t="${p.id}">${esc(p.name)}</button>`).join('')}</div>`, () => {
      $('#m-body').querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
        const r = E.useHeld(g, L.holder, k, { targetId: b.dataset.t });
        if (r?.err) return toast(r.err);
        closeModal();
        commit();
      });
    });
    return;
  }

  if (k === 'abo_tayeb') {
    const pickCat = () => modal(`<h3>${d.name}</h3>
      <p class="hint">اختر الفئة التي تريد أن يكشفها لك أبو الطيب.<br>
      <b style="color:#e88b7d">تنبيه: بعدها عليك التصريح بتوقعك فوراً.</b></p>
      <button class="btn" data-cat="character">الشخصية</button>
      <button class="btn" data-cat="weapon">السلاح</button>
      <button class="btn" data-cat="place">المكان</button>`, () => {
      $('#m-body').querySelectorAll('[data-cat]').forEach(b => b.onclick = () => {
        const cat = b.dataset.cat;
        if (L.settings.map) {
          const r = E.useHeld(g, L.holder, k, { category: cat });
          if (r?.err) return toast(r.err);
          closeModal();
          commit();
        } else {
          // بلا خريطة: نصدّق اللاعب — يكشف عنصراً من الجريمة ويُجبَر على التوقع
          const p = g.players.find(x => x.id === L.holder);
          const idx = (p.heldCards || []).indexOf('abo_tayeb');
          if (idx < 0) return toast('لا تملك هذا الكرت');
          p.heldCards.splice(idx, 1);
          g.helpDiscard.push('abo_tayeb');
          E.reveal(g, p, g.solution[cat], 'أبو الطيب', 'أبو الطيب');
          p.mustAccuse = true;
          E.log(g, `${p.name} التقى أبو الطيب — وعليه الآن أن يصرّح بتوقعه للجريمة.`);
          closeModal();
          commit();
        }
      });
    });
    if (!L.settings.map) {
      // تحقق وجدي: هل يقف عند أبو الطيب فعلاً على لوحتكم الواقعية؟
      modal(`<h3>${d.name}</h3><p class="hint">${d.text}</p>
        <p style="text-align:center;color:#f0d67a;font-size:14px;line-height:1.9">هل قطعتَ واقفة عند خانة أبو الطيب على لوحتكم الواقعية؟</p>
        <button class="btn" id="at-yes">نعم — أنا عنده</button>
        <button class="btn ghost" id="at-no" style="margin-top:8px">ليس بعد</button>`, () => {
        $('#at-yes').onclick = () => { closeModal(); deferModal(pickCat, 80); };
        $('#at-no').onclick = () => closeModal();
      });
      return;
    }
    if (!V.me.atAboTayeb) {
      modal(`<h3>${d.name}</h3><p class="hint">${d.text}</p>
        <p style="text-align:center;color:#e88b7d;font-size:13.5px">
          عليك الوصول إلى خانة أبو الطيب على الخريطة أولاً.</p>`);
      return;
    }
    pickCat();
    return;
  }

  modal(`<h3>${d.name}</h3><div class="helpcard">
    ${d.img ? `<img src="${d.img}" alt="${d.name}">` : ''}
    <p>${d.text}</p>
    <p style="color:#a68f68;font-size:12.5px">يُطبَّق هذا الكرت تلقائياً في وقته.</p></div>`);
}

/* ============================================================
   ١٨) المحضر — مذكرة التحقيق الخاصة بصاحب الجهاز
   ============================================================ */
const MARKS = ['', '✅', '❌', '؟'];
function openMahdar(onBack, backLabel = 'كشف الجريمة') {
  const V = L.V, g = L.g, S = L.settings;
  if (!V?.me || !L.holder) return;
  if (typeof onBack !== 'function') onBack = null;
  const holder = L.holder;
  const n = { ...(V.me.notes || {}) };
  const mine = new Set(S.deal ? V.me.hand : []);
  const extras = new Set(S.deal ? g.extras : []);
  const ownerOf = {};
  if (S.deal) {
    for (const p of g.players)
      if (p.revealed || g.phase === 'over') (p.hand || []).forEach(c => (ownerOf[c] = p.id));
  }
  const shown = new Set([...extras, ...Object.keys(ownerOf)]);
  const seenBy = {};
  for (const s of V.me.seen || []) (seenBy[s.card] ||= []).push(s.from);

  const ORDER = {
    'الشخصيات': ['c09', 'c08', 'c10', 'c05', 'c01', 'c07', 'c02', 'c03', 'c06', 'c04'],
    'الأسلحة': ['w09', 'w02', 'w05', 'w04', 'w10', 'w07', 'w03', 'w08', 'w01', 'w06'],
    'الأماكن': ['p08', 'p02', 'p03', 'p04', 'p09', 'p06', 'p05', 'p07', 'p01', 'p10'],
  };
  const CRIME = '__crime__';
  const ordered = [...g.players].sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  const cols = [...ordered, { id: CRIME, name: 'الجريمة' }];
  const last = cols.length - 1;
  const colHead = cols.map((p, i) =>
    i === last
      ? `<th class="pc crime"><span>🔒 الجريمة</span></th>`
      : `<th class="pc" title="${esc(p.name)}"><span style="color:${p.id === holder ? '#1d6f33' : '#5b4520'}">`
        + `${esc(p.name)}${p.id === holder ? ' (أنت)' : ''}</span></th>`).join('');

  const section = (title, ids) =>
    `<tr class="sec"><td class="n">${title}</td><td colspan="${cols.length}"></td></tr>` +
    ids.map(id => {
      const it = item(id);
      const cells = cols.map((p, ci) => {
        if (ci === last) {
          if (mine.has(id) || shown.has(id) || seenBy[id]) return `<td class="fx out crime">❌</td>`;
          const v = n[`${id}|${CRIME}`] || '';
          return `<td class="crime"><button class="mk" data-c="${id}" data-p="${CRIME}">${v || '·'}</button></td>`;
        }
        const isMineCol = p.id === holder;
        if (S.deal && mine.has(id)) return isMineCol ? `<td class="fx own">✅</td>` : `<td class="fx out">❌</td>`;
        if (extras.has(id)) return `<td class="fx out">❌</td>`;
        if (ownerOf[id]) return ownerOf[id] === p.id ? `<td class="fx own">✅</td>` : `<td class="fx out">❌</td>`;
        if (!isMineCol && seenBy[id]?.includes(p.name)) return `<td class="fx own">✅</td>`;
        if (isMineCol && seenBy[id]) return `<td class="fx out">❌</td>`;
        const v = n[`${id}|${p.id}`] || '';
        return `<td><button class="mk" data-c="${id}" data-p="${p.id}">${v || '·'}</button></td>`;
      }).join('');
      const cls = shown.has(id) ? ' class="known"' : '';
      return `<tr${cls}><td class="n">${it.name}</td>${cells}</tr>`;
    }).join('');

  modal(`<h3>المحضر — ${esc(V.me.name)}</h3>
  <div class="mwrap">
    <table class="mahdar">
      <tr><th class="n">&nbsp;</th>${colHead}</tr>
      ${section('الشخصيات', ORDER['الشخصيات'])}
      ${section('الأسلحة', ORDER['الأسلحة'])}
      ${section('الأماكن', ORDER['الأماكن'])}
    </table>
  </div>
  <p class="legend">اضغط أي خانة للتبديل: · ← ✅ ← ❌ ← ؟ ← ·<br>
    العمود الأخير <b>🔒 الجريمة</b> — علّم فيه ما تشكّ أنه من عناصر الجريمة.<br>
    هذه مذكرتك وحدك — لا تُرى إلا عندما تكون أنت صاحب الجهاز.</p>
  ${S.deal && g.extras.length ? `<div class="cat-h">بطاقات مكشوفة للجميع (خارج الجريمة)</div>
    <div class="grid3">${g.extras.map(c => cardHTML(c, 'known')).join('')}</div>` : ''}
  ${(V.me.seen || []).length ? `<div class="cat-h">ما كُشف لك</div>
    <div style="font-size:12.5px;line-height:2;color:#d8c9a4">${V.me.seen.map(s =>
      `• <b>${item(s.card)?.name}</b> من ${esc(s.from)} <span style="opacity:.6">(${esc(s.via)})</span>`).join('<br>')}</div>` : ''}
  ${onBack ? `<button class="btn danger" id="mk-back" style="margin-top:14px">↩︎ رجوع إلى ${esc(backLabel)}</button>` : ''}
  <button class="btn" id="mk-ready" style="margin-top:${onBack ? '8' : '16'}px">حفظ المحضر</button>`,
  initMahdar, { onClose: onBack });

  function initMahdar() {
    $('#m-body').querySelectorAll('.mk').forEach(b => {
      const v = b.textContent.trim();
      if (v === '✅') b.classList.add('yes');
      else if (v === '❌') b.classList.add('no');
      else if (v === '؟') b.classList.add('may');
      b.onclick = () => {
        const k2 = `${b.dataset.c}|${b.dataset.p}`;
        const cur = n[k2] || '';
        const nx = MARKS[(MARKS.indexOf(cur) + 1) % 4];
        if (nx) n[k2] = nx; else delete n[k2];
        b.textContent = nx || '·';
        b.className = 'mk' + (nx === '✅' ? ' yes' : nx === '❌' ? ' no' : nx === '؟' ? ' may' : '');
        E.saveNotes(g, holder, n);
        saveGame();
      };
    });
    const bk = $('#mk-back');
    if (bk) bk.onclick = () => closeModal();
    const r = $('#mk-ready');
    if (r) r.onclick = () => {
      E.saveNotes(g, holder, n);
      saveGame();
      r.disabled = true;
      r.textContent = '✅ حُفظ — يمكنك متابعة التعديل';
      setTimeout(() => { r.disabled = false; r.textContent = 'حفظ المحضر'; }, 1500);
    };
  }
}

/* ============================================================
   ١٩) نهاية اللعبة
   ============================================================ */
function showGameOver() {
  const g = L.g, t = L.trk;
  if (!g) return;
  if (t?.overShown && modalOpen) return;
  if (t) t.overShown = true;
  const w = g.players.find(p => p.id === g.winner);
  const fs = g.finalScores;
  const S = L.settings;
  const table = fs && fs.length
    ? `<div class="cat-h">نتائج التوقع النهائي</div>
       <table class="fscore">${[...fs].sort((a, b) => b.score - a.score).map(r => {
        const gsn = r.guess ? [r.guess.character, r.guess.weapon, r.guess.place].map(c => item(c)?.name || '—').join(' · ') : 'لم يتوقّع';
        return `<tr${r.name === w?.name ? ' class="win"' : ''}>
          <td class="nm">${esc(r.name)}</td><td class="sc">${r.score}/3</td><td class="gs">${esc(gsn)}</td></tr>`;
      }).join('')}</table>` : '';
    const hasCards = S.deal || L.cardsKnown;
    if (w) playSound('win');
    clearSave();
    modal(`<h3>انتهت اللعبة</h3>
      <p style="text-align:center;font-size:20px;color:#f0d67a">${w ? `🏆 ${esc(w.name)} هو زعيم الحارة!` : 'انتهت اللعبة — لم يبقَ فائز.'}</p>
      ${hasCards && g.solution ? `<div class="cat-h">الجريمة كانت</div>
        <div class="grid3">${[g.solution.character, g.solution.weapon, g.solution.place].map(c => cardHTML(c)).join('')}</div>` : ''}
    ${table}
    <button class="btn big" id="btn-again">لعبة جديدة 🏠</button>`,
    () => { $('#btn-again').onclick = () => location.reload(); }, { locked: true });
}

/* ============================================================
   ٢٠) الإقلاع
   ============================================================ */
window.addEventListener('beforeunload', saveGame);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });

updateLocalHomeBtn();

// مقابض للاختبار الآلي فقط (لا تؤثر على اللعب)
if (typeof window !== 'undefined') {
  window.__LOCAL__ = {
    get L() { return L; }, E,
    gateTo, commit,
  };
}
