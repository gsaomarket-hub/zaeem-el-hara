import { CHARACTERS, WEAPONS, PLACES, HELP_CARDS, CARD_BACKS, MAFIA_CARDS, MAFIA_CARD_BACK } from './shared/data.js';
import * as M from './shared/map.js';
import { playSound, playSoundQueued, preloadSounds, unlockAudio, stopSounds,
         soundOn, soundVol, setSoundOn, setSoundVol,
         SOUND_EVENTS } from './sound.js';

const $ = s => document.querySelector(s);

// خادم اللعبة: يعمل محلياً في المتصفح أو يتصل بالسيرفر السحابي عند تشغيل الـ APK
const IS_NATIVE_OR_STANDALONE = location.protocol === 'capacitor:' || location.protocol === 'file:' || (location.hostname === 'localhost' && !location.port);
const BACKEND_URL = IS_NATIVE_OR_STANDALONE ? 'https://zaeem-el-hara.onrender.com' : '';
const socket = (typeof io !== 'undefined') ? (BACKEND_URL ? io(BACKEND_URL, { transports: ['websocket', 'polling'], timeout: 5000 }) : io({ timeout: 5000 })) : null;
let S = null, myId = null, pendingSel = { character: null, weapon: null };
let askDraftKey = null, needsStateBaseline = true;
let answeredFor = null, shownAnswerFor = null;
let finalSubmitted = null;
let lastPhase = null, lastLogLen = 0, shownPending = null, mustAccuseShown = false, shownDrawn = null, spectatorShown = false, spectatorShownState = false, shownNotice = null, shownYellow = null, shownElim = null, shownBodyMoved = null;
let shownMafiaRole = null, shownMafiaReport = null, shownMafiaPrivate = null, shownMafiaInspectCount = 0, mafiaModalSig = null, shownSpyReveal = null, shownSpyRevealAlert = null;
const mafiaCard = r => MAFIA_CARDS.find(c => c.key === r);

/* ---------------- شاشة البداية الافتتاحية (Splash Screen) السريعة والخفيفة ---------------- */
let splashDismissed = false;
const splashStartTime = Date.now();
let isSocketReady = false;

function initSplashScreen() {
  const splash = $('#splash-screen');
  if (!splash) return;

  const dismiss = () => {
    if (splashDismissed) return;
    splashDismissed = true;
    splash.classList.add('fade-out');
    setTimeout(() => { try { splash.remove(); } catch {} }, 450);
  };

  window.__checkSplash = () => {
    const elapsed = Date.now() - splashStartTime;
    const minWait = 350; // انتقال فوري وناعم بدون تأخير طويل
    if (elapsed < minWait) {
      setTimeout(dismiss, minWait - elapsed);
      return;
    }
    dismiss();
  };

  // إذا كان الاتصال جاهزاً أو تم فتح الصفحة مسبقاً
  if (socket && socket.connected) {
    window.__checkSplash();
  }

  // حد أقصى خفيف لتجاوز شاشة التحميل إن تأخر الخادم
  setTimeout(dismiss, 1600);
}
initSplashScreen();

// ربط مبكر لأحداث الاتصال لتسريع شاشة البداية فوراً
if (socket) {
  socket.on('connect', () => {
    isSocketReady = true;
    if (typeof window.__checkSplash === 'function') window.__checkSplash();
  });
  socket.on('connect_error', () => {
    if (typeof window.__checkSplash === 'function') window.__checkSplash();
  });
}

/* ---------------- جلسة اللاعب: تُحفظ محلياً لتبقى بعد تحديث الصفحة ---------------- */
const SES_KEY = 'zaeem.session';
function getSes() { try { return JSON.parse(localStorage.getItem(SES_KEY)) || null; } catch { return null; } }
function setSes(s) {
  try { s ? localStorage.setItem(SES_KEY, JSON.stringify(s)) : localStorage.removeItem(SES_KEY); }
  catch { /* وضع خاص بلا تخزين — الاستئناف غير متاح */ }
}
function leaveToHome() { setSes(null); location.hash = ''; location.reload(); }

function updateResumeBtn() {
  const ses = getSes();
  const btn = $('#btn-resume');
  if (!btn) return;
  if (ses?.code && ses?.pid && ses?.token) {
    btn.innerHTML = `العودة للغرفة السابقة (<b>${esc(ses.code)}</b>) ↩️`;
    btn.classList.add('has-ses');
    btn.classList.remove('no-ses');
    if (ses.name && !$('#name').value) $('#name').value = ses.name;
  } else {
    btn.innerHTML = `العودة للغرفة السابقة ↩️`;
    btn.classList.remove('has-ses');
    btn.classList.add('no-ses');
  }
}

// تهريب النصوص التي يكتبها اللاعبون قبل وضعها في HTML/SVG
const esc = t => String(t ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ALL = [...CHARACTERS, ...WEAPONS, ...PLACES];
const item = id => ALL.find(x => x.id === id);
const catOf = id => id[0] === 'c' ? 'character' : id[0] === 'w' ? 'weapon' : 'place';

/* ---------------- أدوات واجهة ---------------- */
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.remove('active')); $('#' + id).classList.add('active'); }
function toast(t) { playSound('toast'); const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('show'), 2600); }
// طابور النوافذ: لا تُلغي نافذةٌ سابقتها — تُعرض بالتتابع.
// init: دالة تُنفَّذ بعد عرض المحتوى فعلياً (لربط الأزرار) — ضرورية لأن
// النافذة قد تنتظر في الطابور، فلا يصحّ ربط الأزرار قبل عرضها.
let modalQueue = [], modalOpen = false, teleportMode = false;
let modalGeneration = 0, modalIsCurrent = null, modalKey = null;
// نافذة مُلزِمة: لا تُغلق بزر × ولا بالضغط خارجها — تُغلق برمجياً فقط
// (شاشة الإجابة ومبارزات النرد)
let modalLocked = false;
// معرّف النافذة المُلزِمة المفتوحة: 'answer' أو 'pending' — لتحرير الصحيحة منها
let lockedKind = null;
// دالة تُنفَّذ مرة واحدة بعد إغلاق النافذة الحالية (للعودة لشاشة سابقة)
let onCloseOnce = null;
// تكبير الخريطة وتحريكها (خاصةً على الجوال)
const view = { z: 1, x: 0, y: 0 };
const Z_MIN = 1, Z_MAX = 4;
// كل مهمة مؤجلة تتبع الغرفة الحالية؛ لا تعود نوافذ غرفة غادرناها.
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
  lockedKind = opts.locked ? (opts.kind || null) : null;
  playSound('modal');
  $('#m-body').innerHTML = html;
  $('#modal').classList.toggle('locked', modalLocked);
  $('#modal').classList.add('open');
  $('#modal .sheet').scrollTop = 0;
  if (typeof init === 'function') { try { init(); } catch (e) { console.error(e); } }
}
/** force: تجاوز القفل — يُستخدم عند إغلاق النافذة برمجياً بعد اكتمال الإجراء */
function closeModal(force = false) {
  if (modalLocked && !force) return;
  modalLocked = false; lockedKind = null; modalIsCurrent = null; modalKey = null;
  $('#modal').classList.remove('open', 'locked');
  modalOpen = false;
  const back = onCloseOnce; onCloseOnce = null;
  deferModal(() => {
    // لا نفقد العودة من المحضر إذا وصلت إشعارات أثناء مراجعته.
    if (back) back();
    while (!modalOpen && modalQueue.length) {
      const [h, i, o] = modalQueue.shift();
      modal(h, i, o);
    }
  }, 120);
}

/** يمسح النوافذ والطابور ومهام العودة عند مغادرة الغرفة أو استعادة حالتها. */
function resetModals() {
  modalGeneration++;
  modalQueue = [];
  onCloseOnce = null;
  modalLocked = false; lockedKind = null; modalIsCurrent = null; modalKey = null;
  modalOpen = false;
  $('#modal').classList.remove('open', 'locked');
  $('#m-body').innerHTML = '';
  stopSounds();
}
/** يغلق نافذة مُلزِمة بعد اكتمال إجراءها */
const closeLocked = () => closeModal(true);
// ===== منع تكبير الصفحة على iPhone/iPad =====
// سفاري يتجاهل user-scalable=no، فنمنع القرص والنقر المزدوج يدوياً.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend'])
  document.addEventListener(ev, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => {
  if (e.touches.length > 1) e.preventDefault();       // قرص بإصبعين
}, { passive: false });
let lastTouchEnd = 0;
document.addEventListener('touchend', e => {
  const now = Date.now();
  if (now - lastTouchEnd < 300) e.preventDefault();   // نقر مزدوج
  lastTouchEnd = now;
}, { passive: false });

preloadSounds();
// المتصفحات تمنع تشغيل الصوت قبل أول لمسة من المستخدم
for (const ev of ['pointerdown', 'keydown'])
  window.addEventListener(ev, unlockAudio, { once: true });
// نقرة أي زر → صوت الضغط
document.addEventListener('click', e => {
  if (e.target.closest('button')) playSound('click', { volume: .6 });
}, true);

$('#m-x').onclick = () => closeModal();
$('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };

const cardHTML = (id, cls = '') =>
  `<div class="card ${cls}" data-id="${id}"><img src="${item(id).img}" alt=""><div class="cn">${item(id).name}</div></div>`;

/* ---------------- الشاشة الرئيسية ---------------- */
$('#btn-create').onclick = () => {
  const n = $('#name').value.trim(); if (!n) return toast('اكتب اسمك أولاً');
  modal(`<h3>اختر طور اللعبة</h3>
    <p class="hint">حدد طريقة اللعب لهذه الغرفة (يمكن للمضيف تغييرها أيضاً داخل غرفة الانتظار):</p>
    <div class="modepick">
      <button class="modeopt" id="md-classic">
        <span class="mi">🕵️</span>
        <div>
          <div class="mt">الطور العادي</div>
          <div class="md">اللعبة الأصلية: تنقّل على الخريطة واسأل واكشف عناصر الجريمة قبل الجميع.</div>
        </div>
      </button>
      <button class="modeopt" id="md-mafia">
        <span class="mi">🎭</span>
        <div>
          <div class="mt">مافيا زعيم الحارة</div>
          <div class="md">نفس اللعب الطبيعي مع كروت المافيا السرية (جاسوس، دكتور، محقق، قناص، مواطن)، تصويت ومحاولات اغتيال بعد كل جولة!</div>
        </div>
      </button>
    </div>`, () => {
      const startCreate = mode => {
        closeModal();
        socket.emit('create', { name: n, mode }, r => {
          if (r?.err) return toast(r.err);
          if (r?.code) {
            myId = r.pid;
            setSes({ code: r.code, pid: r.pid, token: r.token, name: n });
            location.hash = r.code;
            updateResumeBtn();
          }
        });
      };
      $('#md-classic').onclick = () => startCreate('classic');
      $('#md-mafia').onclick = () => startCreate('mafia');
    });
};
const mafiaQuickBtn = $('#btn-create-mafia');
if (mafiaQuickBtn) mafiaQuickBtn.onclick = () => {
  const n = $('#name').value.trim(); if (!n) return toast('اكتب اسمك أولاً');
  socket.emit('create', { name: n, mode: 'mafia' }, r => {
    if (r?.err) return toast(r.err);
    if (r?.code) {
      myId = r.pid;
      setSes({ code: r.code, pid: r.pid, token: r.token, name: n });
      location.hash = r.code;
      updateResumeBtn();
    }
  });
};
$('#btn-join').onclick = () => {
  const n = $('#name').value.trim(), c = $('#code').value.toUpperCase().trim();
  if (!n) return toast('اكتب اسمك أولاً');
  if (c.length < 4) return toast('أدخل رمز الغرفة');
  const ses = getSes();
  const pid = (ses?.code === c) ? ses.pid : null;
  const token = (ses?.code === c) ? ses.token : null;
  socket.emit('join', { code: c, name: n, pid, token }, r => {
    if (r?.err) return toast(r.err);
    if (r?.code) {
      myId = r.pid;
      setSes({ code: r.code, pid: r.pid, token: r.token, name: n });
      location.hash = r.code;
      updateResumeBtn();
    }
  });
};

$('#btn-resume').onclick = () => {
  const ses = getSes();
  const c = (ses?.code || $('#code').value || '').toUpperCase().trim();
  const n = $('#name').value.trim() || ses?.name || 'لاعب';
  const pid = ses?.pid || null;
  const token = ses?.token || null;

  if (!c || c.length < 4) {
    return toast('لا توجد غرفة سابقة — أدخل رمز الغرفة أو أنشئ لعبة جديدة');
  }

  $('#reconn').hidden = false;
  socket.emit('resume', { code: c, pid, token, name: n }, r => {
    if (r?.err) {
      // محاولة احتياطية: الانضمام بالاسم والهوية
      socket.emit('join', { code: c, name: n, pid, token }, r2 => {
        $('#reconn').hidden = true;
        if (r2?.err) {
          setSes(null);
          myId = null;
          S = null;
          updateResumeBtn();
          show('scr-home');
          return toast(r2.err);
        }
        if (r2?.code) {
          myId = r2.pid;
          setSes({ code: r2.code, pid: r2.pid, token: r2.token, name: n });
          location.hash = r2.code;
          updateResumeBtn();
          toast('عُدت إلى اللعبة ✅');
        }
      });
      return;
    }
    if (r?.code) {
      myId = r.pid || pid;
      setSes({ code: r.code, pid: myId, token: r.token || token, name: n });
      location.hash = r.code;
      updateResumeBtn();
      toast('عُدت إلى اللعبة ✅');
    }
  });
};

$('#btn-rules').onclick = () => modal(`<h3>قوانين اللعبة</h3>
<div style="font-size:13.5px;line-height:2;color:#d8c9a4">
<b style="color:#f0d67a">🎯 الهدف:</b> اكشف عناصر الجريمة الثلاثة (شخصية + سلاح + مكان) قبل الجميع، وتصبح زعيم الحارة.<br><br>

<b style="color:#f0d67a">🃏 الإعداد:</b> يُسحب كرت من كل فئة ويوضع جانباً سرّاً — هذه هي الجريمة. ثم يأخذ كل لاعب ثلاث بطاقات: واحدة من كل فئة. وبقية البطاقات تُكشف للجميع لشطبها من المحضر.<br><br>

<b style="color:#f0d67a">🎲 الدور:</b> ارمِ زوج النرد، ثم تحرّك على الخريطة. الانتقال من أي مربع أو مستطيل إلى المجاور له = خطوة واحدة.<br><br>

<b style="color:#f0d67a">عناصر الخريطة</b><br>
🟥 <b>صندوق المساعدة:</b> الوقوف عليه يسحب لك كرت مساعدة — في كل مرة. وترمي النرد مرة إضافية واحدة في الدور.<br>
🟩 <b>السهم الأخضر:</b> يدخلك المكان فتطرح سؤالاً.<br>
🟦 <b>السرداب:</b> ينقلك للطرف الآخر.<br>
🟨 <b>السهم الأصفر:</b> اختر رقمين من 1 إلى 6 وارمِ النرد — إن أصبت أحدهما عبرت للطريق الترابي (فرصتك 2 من 6).<br>
🟪 <b>أبو الطيب:</b> أسفل يمين الخريطة، في نهاية الطريق الترابي.<br><br>

<b style="color:#f0d67a">❓ السؤال:</b> تسأل عن شخصية وسلاح والمكان الذي دخلته. يجيب اللاعبون بالتتابع عكس عقارب الساعة؛ أول من يملك عنصراً يكشف واحداً فقط <b>لك وحدك</b>.<br><br>

<b style="color:#f0d67a">⏭️ انتقال الدور:</b> بعد السؤال يرى الجميع النتيجة، ثم يضغط صاحب الدور <b>«التالي»</b>. وزر <b>«إنهاء دوري»</b> متاح في أي وقت.<br><br>

<b style="color:#f0d67a">📋 المحضر:</b> مذكرتك الخاصة — افتحه متى شئت. عمود لكل لاعب، وكل خانة تتنقل بالضغط: ✅ ثم ❌ ثم ؟ — وما تعرفه يقيناً يُعلَّم تلقائياً.<br><br>

<b style="color:#f0d67a">⚔️ مبارزة النرد:</b> في أبو ساطور وكروت التحدي، <b>يرمي كل لاعب نرده بنفسه</b>، ثم تُقارن النتيجتان (زوجي/فردي) وتُطبَّق قاعدة الكرت.<br><br>

<b style="color:#f0d67a">🏆 كشف الجريمة:</b> في أي وقت. إن أصبت فزت بلقب زعيم الحارة، وإن أخطأت خرجت من اللعبة وكُشفت كروتك للجميع وصرت متفرّجاً.<br><br>

<b style="color:#f0d67a">🎭 طور مافيا زعيم الحارة:</b><br>
• يحصل كل لاعب على كرت مافيا سرّي إضافي: <b>الجاسوس</b> (100% في اللعبة، وقد يوجد جاسوس ثانٍ عند أكثر من 5 لاعبين)، <b>الدكتور</b>، <b>المحقق</b>، <b>قناص الصالحين</b>، أو <b>مواطن صالح</b>.<br>
• بعد إكمال عدد الجولات المحدد في الإعدادات تبدأ أول <b>جلسة مافيا</b> (ثم بعد كل جولة تالية): تصويت جماعي (مع إمكانية الامتناع أو إعادة التصويت أو التأكيد)، ثم ينفّذ الجاسوس والدكتور والمحقق والقناص قدراتهم.<br>
• عند غياب الدكتور (لم يُوزّع أو قُتل) تجري أي محاولة اغتيال عبر <b>مبارزة نرد</b> (تشابه الزوجي/الفردي يقتل الضحية).<br>
• يُضاف لصندوق المساعدة في طور المافيا كرت <b>«كشف الجاسوس»</b> (3 نسخ): يكشف لصاحبه وحده حامل كرت الجاسوس، ويُشعر بقية اللاعبين بأنه سحبه.<br>
• يفوز الجاسوس إذا قُضي على بقية اللاعبين، وإذا كُشف الجاسوس وقُتل تُكمل اللعبة بشكل طبيعي بدون جلسات مافيا.
</div>`);

if (location.hash.length === 6) $('#code').value = location.hash.slice(1);
updateResumeBtn();

/* ---------------- تأكيد مغادرة الغرفة ---------------- */
function confirmLeaveRoom() {
  modal(`<h3>🚪 مغادرة الغرفة</h3>
    <p class="hint" style="color:#f4e7c4">هل تريد بالتأكيد مغادرة هذه الغرفة والعودة إلى الشاشة الرئيسية؟</p>
    <div style="display:flex;gap:10px;margin-top:16px">
      <button class="btn danger" id="cf-leave-yes" style="margin:0">نعم، مغادرة</button>
      <button class="btn ghost" id="cf-leave-no" style="margin:0">إلغاء</button>
    </div>`, () => {
      $('#cf-leave-yes').onclick = () => {
        resetRoomPresentation();
        needsStateBaseline = true;
        if (socket) socket.emit('leaveRoom');
        // نحتفظ بالجلسة في localStorage لكي يتمكن اللاعب/المضيف من العودة متى شاء
        myId = null;
        S = null;
        location.hash = '';
        updateResumeBtn();
        show('scr-home');
        toast('تمت مغادرة الغرفة — يمكنك العودة إليها في أي وقت');
      };
      $('#cf-leave-no').onclick = () => closeModal();
    });
}

/* ---------------- غرفة الانتظار ---------------- */
$('#btn-copy').onclick = () => { navigator.clipboard?.writeText(S.code); toast('نُسخ الرمز'); };
$('#btn-start').onclick = () => socket.emit('start');
$('#btn-roll-order').onclick = () => socket.emit('rollOrder');
$('#btn-leave').onclick = confirmLeaveRoom;
$('#btn-order-leave').onclick = confirmLeaveRoom;

/* ---------------- اللعب ---------------- */
$('#btn-roll').onclick = () => socket.emit('roll');
$('#btn-ask').onclick = () => openAsk();
$('#btn-mahdar').onclick = () => openMahdar();   // بلا وسيط: حدث النقر ليس onBack
$('#btn-accuse').onclick = openAccuse;
$('#btn-game-leave').onclick = confirmLeaveRoom;
$('#btn-end').onclick = () => {
  if (S.phase === 'notes') socket.emit('continueTurn');
  else socket.emit('endTurn');
};
$('#zin').onclick  = () => zoomButtons(1.35);
$('#zout').onclick = () => zoomButtons(1 / 1.35);
$('#zfit').onclick = resetZoom;
/* ---------------- إعدادات الصوت ---------------- */
function updateSoundBtn() {
  const b = $('#btn-sound');
  if (!b) return;
  b.textContent = soundOn() ? '🔊' : '🔇';
  b.classList.toggle('off', !soundOn());
}

$('#btn-sound').onclick = () => {
  modal(`<h3>🔊 إعدادات الصوت</h3>
    <div class="volrow" style="justify-content:center">
      <button class="btn ghost" id="snd-toggle" style="flex:0 0 auto;padding:12px 24px">
        ${soundOn() ? '🔊 الصوت مفعّل' : '🔇 الصوت مكتوم'}</button>
    </div>
    <div class="volrow">
      <span style="color:#a68f68;font-size:12.5px">مستوى الصوت</span>
      <input type="range" id="snd-vol" min="0" max="100" value="${Math.round(soundVol() * 100)}">
      <span id="snd-volv" style="color:var(--gold);font-weight:800;min-width:42px">${Math.round(soundVol() * 100)}%</span>
    </div>`,
    () => {
      $('#snd-toggle').onclick = () => {
        setSoundOn(!soundOn());
        $('#snd-toggle').textContent = soundOn() ? '🔊 الصوت مفعّل' : '🔇 الصوت مكتوم';
        updateSoundBtn();
        if (soundOn()) playSound('click');
      };
      const v = $('#snd-vol');
      v.oninput = () => {
        setSoundVol(v.value / 100);
        $('#snd-volv').textContent = v.value + '%';
      };
      v.onchange = () => playSound('click');
    });
};
updateSoundBtn();

$('#btn-log').onclick = () => {
  // السجل يحفظ الأسئلة والأجوبة فقط — بنفس صيغة عرضها في اللعبة
  const qa = S.qaLog || [];
  modal(`<h3>سجل الأسئلة والأجوبة</h3>`
    + (qa.length ? [...qa].reverse().map(l => `<div class="logline">${l.text}</div>`).join('')
                 : `<p class="hint">لم يُطرح أي سؤال بعد.</p>`));
};

/* ---------------- رسم الخريطة ---------------- */
const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ec407a', '#95a5a6', '#00bcd4'];

/** كم بكسل شاشة تساوي وحدةَ SVG واحدة عند التكبير 1 */
function pxPerUnit() {
  const svg = $('#map');
  const w = svg?.getBoundingClientRect().width || 0;
  return w > 0 ? w / M.IMG_W : 0.4;
}

function drawMap() {
  const svg = $('#map'); let h = '';
  const reach = new Set(S.me?.reachable || []);
  const W = M.IMG_W, H = M.IMG_H;
  // viewBox يعكس مستوى التكبير وموضع التحريك
  const vw = W / view.z, vh = H / view.z;
  view.x = Math.max(0, Math.min(W - vw, view.x));
  view.y = Math.max(0, Math.min(H - vh, view.y));
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${vw} ${vh}`);

  // 1) الخريطة الفنية الملوّنة
  h += `<image href="assets/map_bg.jpg" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="none"/>`;

  // 2) طبقة الشبكة الشفافة — مربعات ومستطيلات الخريطة الأصلية
  const tp = teleportMode;
  const farariTp = tp && S.me?.status === 'farari';
  const canStay = S.phase === 'move' && S.turnPlayerId === myId && !tp;
  M.CELLS.forEach((c, i) => {
    const isMe = canStay && i === S.me.pos;
    const isTpHint = tp && (!farariTp || M.DIRT.has(i));
    const cls = 'cell' + ((isTpHint || reach.has(i)) ? ' hint' : '') + (isMe ? ' stay' : '');
    h += `<rect class="${cls}" x="${c.x0}" y="${c.y0}" `
       + `width="${c.x1 - c.x0}" height="${c.y1 - c.y0}" rx="3" data-i="${i}"/>`;
  });

  // 3) علامات العناصر: صناديق، أبواب، سرداب، ممر أصفر، أبو الطيب
  const mark = (i, cls, sym) => {
    const c = M.CELLS[i]; if (!c) return '';
    const w = c.x1 - c.x0, h = c.y1 - c.y0;
    const r = Math.min(w, h) * 0.30;
    const cx = c.x0 + w / 2, cy = c.y0 + h / 2;
    return `<circle class="mk-bg ${cls}" cx="${cx}" cy="${cy}" r="${r}"/>`
         + `<text class="mk-tx" x="${cx}" y="${cy + r * 0.62}"
              style="font-size:${r * 1.25}px">${sym}</text>`;
  };
  M.HELP_BOXES.forEach(i => { h += mark(i, 'mk-box', '🎁'); });
  for (const [i] of M.DOORS)   h += mark(i, 'mk-door', '🚪');
  for (const t of M.TUNNELS)   for (const i of t) h += mark(i, 'mk-tun', '↕');
  M.YELLOW.forEach(i => { h += mark(i, 'mk-yel', '➜'); });
  h += mark(M.ABO_TAYEB, 'mk-tayeb', '🕵');

  // 4) علامة البداية
  {
    const c = M.CELLS[M.START];
    h += `<rect class="startc" x="${c.x0 + 3}" y="${c.y0 + 3}" `
       + `width="${c.x1 - c.x0 - 6}" height="${c.y1 - c.y0 - 6}" rx="4"/>`;
  }

  // 4) قطع اللاعبين + أسماؤهم فوقها
  const at = {};
  S.players.filter(p => p.status !== 'out' && p.status !== 'dead')
    .forEach(p => { (at[p.pos] ||= []).push(p); });
  // الأسماء تُرسم بعد كل القطع كي لا تختفي خلف قطعة مجاورة
  let labels = '';
  for (const [ci, list] of Object.entries(at)) {
    const c = M.CELLS[ci]; if (!c) continue;
    const cx0 = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
    const r = Math.min(13, (c.x1 - c.x0) / 2.6);
    // حجم الاسم محسوب ليظهر ~12 بكسل حقيقية على الشاشة مهما كان
    // التكبير أو حجم الجهاز (وحدات الـSVG تختلف عن بكسلات الشاشة).
    const fs = 12 / (pxPerUnit() * view.z);
    list.forEach((p, k) => {
      const i0 = S.players.findIndex(q => q.id === p.id);
      const off = list.length > 1 ? (k - (list.length - 1) / 2) * (r * 1.05) : 0;
      const cx = cx0 + off;
      h += `<circle class="tokshadow" cx="${cx}" cy="${cy + 2}" r="${r + 1}"/>`;
      h += `<circle class="tok" cx="${cx}" cy="${cy}" r="${r}" fill="${COLORS[i0 % 10]}"/>`;
      if (p.id === myId) h += `<circle class="tokme" cx="${cx}" cy="${cy}" r="${r + 4}"/>`;

      // اسم اللاعب فوق دائرته — ولوحة صغيرة خلفه ليقرأ فوق أي خلفية.
      // عند اجتماع أكثر من لاعب في خلية، تُرصّ الأسماء فوق بعضها.
      const nm = esc(p.name.length > 9 ? p.name.slice(0, 8) + '…' : p.name);
      const ty = cy - r - 5 - (list.length - 1 - k) * (fs + 3);
      const wBox = nm.length * fs * 0.62 + fs * 0.7;
      const hBox = fs * 1.35;
      labels += `<rect class="tnbg" x="${cx - wBox / 2}" y="${ty - hBox + fs * 0.28}"`
              + ` width="${wBox}" height="${hBox}" rx="${hBox * 0.34}"`
              + ` style="stroke:${COLORS[i0 % 10]};stroke-width:${Math.max(0.8, 1.4 / view.z)}"/>`
             + `<text class="tname${p.id === myId ? ' me' : ''}" x="${cx}" y="${ty}"`
              + ` style="font-size:${fs}px">${nm}</text>`;
    });
  }
  h += labels;

  svg.innerHTML = h;
  updateZoomLabel();
  initMapGestures();
  svg.querySelectorAll('.cell.stay').forEach(e =>
    e.onclick = () => socket.emit('move', +e.dataset.i));
  svg.querySelectorAll('.cell.hint').forEach(e =>
    e.onclick = () => {
      const i = +e.dataset.i;
      if (tp) { socket.emit('resolve', { to: i }); teleportMode = false; closeModal(); }
      else socket.emit('move', i);
    });
}

/* ---------------- تكبير الخريطة وتحريكها ---------------- */
function svgPoint(e) {
  const svg = $('#map'), r = svg.getBoundingClientRect();
  const W = M.IMG_W, H = M.IMG_H;
  const vw = W / view.z, vh = H / view.z;
  return {
    x: view.x + ((e.clientX - r.left) / r.width) * vw,
    y: view.y + ((e.clientY - r.top) / r.height) * vh,
  };
}

/** يكبّر/يصغّر مع تثبيت النقطة تحت الإصبع */
function zoomAt(factor, px, py) {
  const W = M.IMG_W, H = M.IMG_H;
  const z0 = view.z;
  const z1 = Math.max(Z_MIN, Math.min(Z_MAX, z0 * factor));
  if (z1 === z0) return;
  // أبقِ (px,py) في موضعها النسبي
  const rx = (px - view.x) / (W / z0);
  const ry = (py - view.y) / (H / z0);
  view.z = z1;
  view.x = px - rx * (W / z1);
  view.y = py - ry * (H / z1);
  drawMap();
}

function zoomButtons(f) {
  const W = M.IMG_W, H = M.IMG_H;
  zoomAt(f, view.x + (W / view.z) / 2, view.y + (H / view.z) / 2);
}

function resetZoom() { view.z = 1; view.x = 0; view.y = 0; drawMap(); }

/** يحدّث نسبة التكبير المعروضة في الشريط أسفل الخريطة */
function updateZoomLabel() {
  const el = $('#zlevel');
  if (el) el.textContent = Math.round(view.z * 100) + '%';
}

function initMapGestures() {
  const svg = $('#map');
  if (!svg || svg._gestures) return;
  svg._gestures = true;

  // عجلة الفأرة على الحاسوب
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const p = svgPoint(e);
    zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
  }, { passive: false });

  // ===== دعم iPhone/iPad (Safari) =====
  // (١) سفاري يتجاهل user-scalable=no، فالقرص يكبّر الصفحة كلها.
  //     نمنع تكبير الصفحة فوق الخريطة عبر أحداث gesture الخاصة بآبل.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend'])
    svg.addEventListener(ev, e => e.preventDefault(), { passive: false });

  // (٢) سفاري القديم لا يدعم Pointer Events دعماً كاملاً على الـSVG،
  //     فنضيف مسار لمس مستقلاً بأحداث touch الأصلية.
  if ('ontouchstart' in window) {
    let tDist = 0, tZoom = 1, tPan = null, tMoved = 0;

    svg.addEventListener('touchstart', e => {
      tMoved = 0;
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        tDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        tZoom = view.z;
        tPan = null;
        e.preventDefault();                 // امنع تكبير الصفحة
      } else if (e.touches.length === 1 && view.z > 1) {
        const t = e.touches[0];
        tPan = { ...svgPoint(t), vx: view.x, vy: view.y,
                 sx: t.clientX, sy: t.clientY, on: false };
      }
    }, { passive: false });

    svg.addEventListener('touchmove', e => {
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (tDist > 0) {
          const mid = { clientX: (a.clientX + b.clientX) / 2,
                        clientY: (a.clientY + b.clientY) / 2 };
          const p = svgPoint(mid);
          const target = Math.max(Z_MIN, Math.min(Z_MAX, tZoom * (d / tDist)));
          zoomAt(target / view.z, p.x, p.y);
        }
        tMoved = 999;                       // قرص = ليس نقرة
        e.preventDefault();
        return;
      }
      if (e.touches.length === 1 && tPan) {
        const t = e.touches[0];
        const far = Math.abs(t.clientX - tPan.sx) + Math.abs(t.clientY - tPan.sy);
        tMoved = far;
        if (!tPan.on && far > 10) tPan.on = true;   // عتبة السحب
        if (tPan.on) {
          const p = svgPoint(t);
          view.x = tPan.vx + (tPan.x - p.x);
          view.y = tPan.vy + (tPan.y - p.y);
          drawMap();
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

  let pts = new Map();          // الأصابع الملامسة
  let startDist = 0, startZ = 1;
  let panFrom = null;           // يُفعَّل فقط بعد تجاوز عتبة السحب
  let moved = 0, captured = false;
  const PAN_THRESHOLD = 10;     // بكسل — أقل منها يُعتبر نقرة

  svg.addEventListener('pointerdown', e => {
    // ملاحظة مهمة: لا نلتقط المؤشر هنا (setPointerCapture) لأن ذلك
    // يحوّل حدث النقر إلى الـsvg بدل المربع، فيتعطّل التنقل.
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
      // قرص بإصبعين للتكبير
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

    // سحب بإصبع واحد — يبدأ فقط بعد تجاوز العتبة، وعند التكبير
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
        drawMap();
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

  // امنع النقر العرضي بعد سحب حقيقي فقط
  svg.addEventListener('click', e => {
    if (moved > 24) { e.stopPropagation(); e.preventDefault(); }
    moved = 0;
  }, true);
}



/* ---------------- ربط الأصوات بأحداث اللعبة ---------------- */
const freshSfx = () => ({ phase: null, dice: null, myTurn: false, pos: null,
                        elim: null, duel: null,
                        started: false, revenge: null, over: false });
const sfx = freshSfx();

/** أول حالة عند الدخول/الاستئناف مرجع فقط، وليست أحداث سحب وكشف جديدة. */
function resetRoomPresentation(st = null) {
  resetModals();
  Object.assign(sfx, freshSfx());
  lastPhase = null;
  lastLogLen = st?.log?.length || 0;
  shownDrawn = st?.me?.lastDrawn?.at ?? null;
  shownNotice = st?.me?.notice?.at ?? null;
  shownYellow = st?.me?.lastYellow?.at ?? null;
  shownElim = st?.elimination?.at ?? null;
  shownBodyMoved = st?.bodyMoved?.at ?? null;
  shownMafiaRole = (st?.me?.mafiaRole && !['lobby', 'order'].includes(st?.phase)) ? st.code : null;
  shownMafiaReport = st?.mafiaReport?.at ?? null;
  shownMafiaPrivate = st?.me?.mafiaPrivateMsg?.at ?? null;
  shownMafiaInspectCount = st?.me?.mafiaInspects?.length || 0;
  shownSpyReveal = st?.me?.spyReveal?.at ?? null;
  shownSpyRevealAlert = st?.spyRevealAlert?.at ?? null;
  mafiaModalSig = null;
  shownPending = answeredFor = shownAnswerFor = finalSubmitted = null;
  mustAccuseShown = false;
  spectatorShown = ['dead', 'out'].includes(st?.me?.status);
  teleportMode = false;
  askDraftKey = null;
  pendingSel = { character: null, weapon: null };
}

// كروت لها صوتها الخاص (المفتاح: اسم ملف الصوت = card_<key>)
const CARD_SOUNDS = ['mino_inte', 'abo_diab', 'abo_tayeb', 'qarrabat',
                     'stayf', 'afw', 'naql_jutha'];
// كروت ضدك
const BAD_CARDS  = ['edam', 'muabbad', 'farari'];
// كروت لا تُصنَّف «في صالحك» — لها منطقها الخاص أو نتيجتها غير مضمونة
const NEUTRAL_CARDS = ['nufous', 'baladiya', 'darak', 'abo_satour', ...CARD_SOUNDS];

/**
 * صوت صندوق المساعدة ثم صوت الكرت المسحوب — بالتتابع لا معاً.
 * تُستدعى لحظة ظهور نافذة الكرت، فيصير الترتيب المسموع:
 *   صندوق ← صوت الكرت (صطيف) ← [تغلق النافذة] ← صوت الكرت المكشوف.
 */
function cardDrawnSound(k, ignored) {
  playSound('helpbox');                      // فوري دائماً كبقية الكروت
  if (ignored) return;                       // كرت مُهمَل (إعدام) — لا صوت للقاعدة
  // صطيف وحده: صوت كرته يدخل طابوراً كي يسبق صوت البطاقة المكشوفة
  // ولا يتداخل معها. ما عدا ذلك فوري تماماً.
  const play = (k === 'stayf') ? playSoundQueued : playSound;
  if (CARD_SOUNDS.includes(k)) play('card_' + k);
  else if (k === 'abo_satour') play('card_abo_satour');
  else if (BAD_CARDS.includes(k)) play('cardbad');
  // (٩) النفوس والبلدية والدرك مستثناة من cardgood
  else if (!NEUTRAL_CARDS.includes(k)) play('cardgood');
}

function soundCues(meTurn, { silent = false } = {}) {
  const cue = silent ? () => {} : playSound;
  // بداية اللعبة
  if (!sfx.started && S.phase !== 'lobby' && S.phase !== 'order') {
    sfx.started = true; cue('gamestart');
  }
  // حان دورك
  if (meTurn && !sfx.myTurn && S.phase === 'roll') cue('myturn');
  sfx.myTurn = meTurn;

  // رمي النرد
  const dk = S.dice ? S.dice.join('-') + '|' + S.round + '|' + S.turnPlayerId : null;
  if (dk && dk !== sfx.dice) cue('dice');
  sfx.dice = dk;

  // حركة اللاعب على الخريطة
  const me = S.me;
  if (me && sfx.pos !== null && me.pos !== sfx.pos) {
    cue(M.TUNNELS.some(t => t.includes(me.pos)) ? 'tunnel' : 'move');
  }
  if (me) sfx.pos = me.pos;

  // طرح السؤال — يسمعه الجميع
  if (S.phase !== sfx.phase) {
    if (S.phase === 'answer') cue('ask');
    // (٣) صوت كشف الكرت للسائل: عند السائل والمُجيب فقط
    if (S.phase === 'notes') {
      const q = S.question;
      if (q?.answerBy) {
        if (q.askerId === myId || q.answerBy === myId) cue('answer');
      } else {
        if (q?.askerId === myId) cue('noanswer');
      }
    }
    sfx.phase = S.phase;
  }

  // ملاحظة: صوتا «الكرت المسحوب» و«كُشفت لك بطاقة» لا يُشغَّلان هنا،
  // بل عند ظهور نافذة كلٍّ منهما فعلياً (انظر cardDrawnSound)، وفي
  // طابور صوتي — كي لا يتداخل صوتان أبداً عند كرت صطيف.

  // (٤) نافذة اختيار الثأر — عند الضحية الناجية
  const pd = S.pending;
  if (pd?.type === 'revenge' && sfx.revenge !== pd.attackerId + '|' + S.round) {
    sfx.revenge = pd.attackerId + '|' + S.round;
    cue('revenge');
  }
  if (!pd || pd.type !== 'revenge') { if (!pd) sfx.revenge = null; }

  // مبارزة النرد
  if (pd?.type === 'roll_off') {
    const key = pd.aId + '|' + pd.bId + '|' + pd.startedAt;
    if (sfx.duel !== key && sfx.duel !== key + '|done') {
      sfx.duel = key; cue('duel');
    }
    if (pd.done && sfx.duel !== key + '|done') {
      sfx.duel = key + '|done';
      cue(pd.same ? 'duelwin' : 'duellose');
    }
  } else if (!pd) sfx.duel = null;

  // خروج لاعب
  if (S.elimination && S.elimination.at !== sfx.elim) {
    sfx.elim = S.elimination.at;
    if (S.elimination.reason === 'accuse') {
      // توقع خاطئ: صوت الخسارة لصاحبه وحده
      if (S.elimination.id === myId) cue('wrong');
    } else {
      cue('death');          // مقتل لاعب — يسمعه الجميع
    }
  }

  // نهاية اللعبة — مرة واحدة فقط مهما توالت تحديثات الحالة
  if (S.phase === 'over' && !sfx.over) {
    sfx.over = true;
    // فوزٌ بكشف الجريمة: يسمع الجميع صوت الفوز — ولا صوت خسارة معه.
    // صوت wrong مخصّص لمن خرج بتوقع خاطئ (يُشغَّل في كتلة الخروج).
    if (S.winner) cue('win');
  }
}

/* ---------------- لوحة السؤال — يراها جميع اللاعبين ---------------- */
function renderQuestionBanner() {
  const el = $('#qbanner');
  if (!el) return;
  const q = S.question;
  // تُعرض من لحظة طرح السؤال حتى نهاية طور الكشف
  if (!q || !q.items || !['answer', 'notes'].includes(S.phase)) { el.hidden = true; return; }
  el.hidden = false;

  const asker = S.players.find(p => p.id === q.askerId);
  const names = q.items.map(i => item(i)?.name || '—');
  const answerer = S.players.find(p => p.id === q.answererId);

  let line;
  if (q.answerBy) {
    const by = S.players.find(p => p.id === q.answerBy);
    const card = q.answerCard ? item(q.answerCard)?.name : null;
    line = `<span class="ok">✅ ${by?.name || '—'} كشف كرتاً</span>`
         + (card ? ` — <b>${card}</b> (لك وحدك)` : ` لـ${asker?.name || '—'}`);
  } else if (S.phase === 'notes') {
    line = `<span class="no">❗ لا يوجد إجابة — لا أحد يملك أياً من العناصر</span>`;
  } else {
    line = `⏳ بانتظار إجابة <b>${answerer?.name || '…'}</b>`;
  }
  const passed = (q.passed || []).length
    ? `<br>مرّوا بلا إجابة: ${q.passed.join('، ')}` : '';

  el.innerHTML = `<div class="qt">❓ سؤال ${asker?.name || '—'}</div>`
    + `<div class="qi"><b>${names[0]}</b> + <b>${names[1]}</b> + <b>${names[2]}</b></div>`
    + `<div class="qs">${line}${passed}</div>`;
}

/* ---------------- المحضر ---------------- */
const MARKS = ['', '✗', '✓', '?'];
/** onBack: العودة للشاشة السابقة بعد إغلاق المحضر بأي طريقة. */
function openMahdar(onBack, backLabel = 'كشف الجريمة') {
  if (!S?.me) return;
  if (typeof onBack !== 'function') onBack = null;
  const n = S.me.notes || {};
  // ما نعرفه يقيناً: بطاقاتي + المكشوف للجميع + ما كُشف لي
  const mine   = new Set(S.me.hand);
  // الكروت الزائدة: لا أحد يملكها — ❌ في كل الأعمدة
  const extras = new Set(S.extras);
  // كروت من خرج من اللعبة: نعرف صاحبها بالضبط → ✅ في عموده و❌ عند البقية
  const ownerOf = {};                       // معرّف البطاقة → معرّف اللاعب الذي كُشفت كروته
  for (const p of S.players)
    if (p.hand) p.hand.forEach(c => (ownerOf[c] = p.id));
  // صفّ مشطوب لكل بطاقة صار الجميع يعرف أنها خارج الجريمة
  const shown  = new Set([...extras, ...Object.keys(ownerOf)]);
  const seenBy = {};
  for (const s of S.me.seen) (seenBy[s.card] ||= []).push(s.from);

  // ترتيب صفوف المحضر كما في الورقة الأصلية
  const ORDER = {
    'الشخصيات': ['c09','c08','c10','c05','c01','c07','c02','c03','c06','c04'],
    'الأسلحة':  ['w09','w02','w05','w04','w10','w07','w03','w08','w01','w06'],
    'الأماكن':  ['p08','p02','p03','p04','p09','p06','p05','p07','p01','p10'],
  };

  // أعمدة اللاعبين — بترتيب دخولهم الغرفة، وهو ترتيب واحد يراه الجميع
  // بنفس الشكل. ثم عمود «الجريمة» دائماً في النهاية.
  const CRIME = '__crime__';
  const ordered = [...S.players].sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  const cols = [...ordered, { id: CRIME, name: 'الجريمة' }];
  const last = cols.length - 1;
  const colHead = cols.map((p, i) =>
    i === last
      ? `<th class="pc crime" title="الجريمة"><span>🔒 الجريمة</span></th>`
      : `<th class="pc" title="${esc(p.name)}"><span style="color:${p.id === myId ? '#1d6f33' : '#5b4520'}">`
        + `${esc(p.name)}${p.id === myId ? ' (أنت)' : ''}</span></th>`
  ).join('');

  const section = (title, ids) =>
    `<tr class="sec"><td class="n">${title}</td><td colspan="${cols.length}"></td></tr>` +
    ids.map(id => {
      const it = item(id);
      const cells = cols.map((p, ci) => {
        // عمود الجريمة: كل بطاقة معروفة لأي أحد = ليست الجريمة (❌)
        if (ci === last) {
          if (mine.has(id) || shown.has(id) || seenBy[id])
            return `<td class="fx out crime">❌</td>`;
          const v = n[`${id}|${CRIME}`] || '';
          return `<td class="crime"><button class="mk" data-c="${id}" data-p="${CRIME}">${v || '·'}</button></td>`;
        }
        const isMineCol = p.id === myId;      // عمودي أنا، أياً كان موضعه
        // بطاقاتي: ✅ في عمودي و❌ عند بقية اللاعبين
        if (mine.has(id)) return isMineCol
          ? `<td class="fx own">✅</td>` : `<td class="fx out">❌</td>`;
        // بطاقة زائدة مكشوفة للجميع: لا أحد يملكها → ❌ في كل الأعمدة
        if (extras.has(id)) return `<td class="fx out">❌</td>`;
        // بطاقة لاعبٍ كُشفت كروته: ✅ في عموده هو، و❌ عند البقية
        if (ownerOf[id])
          return ownerOf[id] === p.id ? `<td class="fx own">✅</td>` : `<td class="fx out">❌</td>`;
        // بطاقة كُشفت لي من لاعب معيّن
        if (!isMineCol && seenBy[id]?.includes(p.name)) return `<td class="fx own">✅</td>`;
        if (isMineCol && seenBy[id]) return `<td class="fx out">❌</td>`;
        const v = n[`${id}|${p.id}`] || '';
        return `<td><button class="mk" data-c="${id}" data-p="${p.id}">${v || '·'}</button></td>`;
      }).join('');
      // البطاقات المكشوفة للجميع: صفّها مظلَّل ومشطوب
      const cls = shown.has(id) ? ' class="known"' : '';
      return `<tr${cls}><td class="n">${it.name}</td>${cells}</tr>`;
    }).join('');

  modal(`<h3>المحضر</h3>
  <div class="mwrap">
    <table class="mahdar">
      <tr><th class="n">&nbsp;</th>${colHead}</tr>
      ${section('الشخصيات', ORDER['الشخصيات'])}
      ${section('الأسلحة',  ORDER['الأسلحة'])}
      ${section('الأماكن',  ORDER['الأماكن'])}
    </table>
  </div>
  <p class="legend">اضغط أي خانة للتبديل: · ← ✅ ← ❌ ← ؟ ← ·<br>
    العمود الأخير <b>🔒 الجريمة</b> — علّم فيه ما تشكّ أنه من عناصر الجريمة<br>
    عند خروج لاعب وكشف كروته: ✅ في عموده و❌ عند بقية اللاعبين<br>
    يمكنك تعديل ملاحظاتك في أي وقت — حتى بعد تحديث المحضر<br>
    الصفوف المظلَّلة بطاقات مكشوفة للجميع (مستبعدة من الجريمة)</p>
  ${S.extras.length ? `<div class="cat-h">بطاقات مكشوفة للجميع (خارج الجريمة)</div>
    <div class="grid3">${S.extras.map(c => cardHTML(c, 'known')).join('')}</div>` : ''}
  ${S.me.seen.length ? `<div class="cat-h">ما كُشف لك</div>
    <div style="font-size:12.5px;line-height:2;color:#d8c9a4">${S.me.seen.map(s =>
      `• <b>${item(s.card)?.name}</b> من ${s.from} <span style="opacity:.6">(${s.via})</span>`).join('<br>')}</div>` : ''}
  ${onBack ? `<button class="btn danger" id="mk-back" style="margin-top:16px">
       ↩︎ رجوع إلى ${esc(backLabel)}</button>` : ''}
  <button class="btn" id="mk-ready" style="margin-top:${onBack ? '8' : '16'}px">حفظ المحضر</button>`,
  initMahdar, { onClose: onBack });

  const MARKS = ['', '✅', '❌', '؟'];
  function initMahdar() {
  $('#m-body').querySelectorAll('.mk').forEach(b => b.onclick = () => {
    const k = `${b.dataset.c}|${b.dataset.p}`;
    const cur = n[k] || '';
    const nx = MARKS[(MARKS.indexOf(cur) + 1) % 4];
    if (nx) n[k] = nx; else delete n[k];
    b.textContent = nx || '·';
    b.className = 'mk' + (nx === '✅' ? ' yes' : nx === '❌' ? ' no' : nx === '؟' ? ' may' : '');
    socket.emit('notes', n);
  });
  $('#m-body').querySelectorAll('.mk').forEach(b => {
    const v = b.textContent.trim();
    if (v === '✅') b.classList.add('yes');
    else if (v === '❌') b.classList.add('no');
    else if (v === '؟') b.classList.add('may');
  });
  const bk = $('#mk-back');
  if (bk) bk.onclick = () => closeModal();     // onCloseOnce يتكفّل بالعودة
  const r = $('#mk-ready');
  if (r) r.onclick = () => {
    socket.emit('notesReady');
    r.disabled = true;
    r.textContent = '✅ حُفظ — يمكنك متابعة التعديل';
    setTimeout(() => { r.disabled = false; r.textContent = 'حفظ المحضر'; }, 1500);
  };
  }
}


/* بطاقة مع تمييز: المكشوفة للجميع (❌) وبطاقاتي (✅) */
function markedCard(id) {
  const shown = new Set(S?.extras || []);
  // أضف كروت من خرج من اللعبة — صارت معروفة للجميع
  for (const p of (S?.players || []))
    if (p.hand && p.id !== myId) p.hand.forEach(c => shown.add(c));
  const mine  = new Set(S?.me?.hand || []);
  let cls = '', tag = '';
  if (shown.has(id)) { cls = ' known'; tag = '<span class="cbadge out">❌ مكشوفة</span>'; }
  else if (mine.has(id)) { cls = ' ownc'; tag = '<span class="cbadge own">✅ معك</span>'; }
  return `<div class="card${cls}" data-id="${id}">${tag}`
       + `<img src="${item(id).img}" alt=""><div class="cn">${item(id).name}</div></div>`;
}

/* ---------------- شاشة اختيار السؤال ---------------- */
function currentAskKey() {
  if (!S?.me || S.phase !== 'ask' || S.turnPlayerId !== myId
      || S.question?.askerId !== myId || ['dead', 'out'].includes(S.me.status)) return null;
  return `${S.code}|${myId}|${S.round}|${S.question.place}`;
}

function openAsk(placeId = S?.question?.place) {
  const key = currentAskKey();
  if (!key || S.question.place !== placeId) return;
  if (askDraftKey !== key) {
    askDraftKey = key;
    pendingSel = { character: null, weapon: null };
  }
  const grid = list => list.map(c => markedCard(c.id).replace('class="card',
    `class="card${pendingSel[catOf(c.id)] === c.id ? ' sel' : ''}`)).join('');
  modal(`<h3>شاشة اختيار السؤال</h3>
  <p class="hint">المكان محدد تلقائياً: <b style="color:#f0d67a">${item(placeId).name}</b><br><span style="font-size:12px">❌ = مكشوفة للجميع (خارج الجريمة) &nbsp;·&nbsp; ✅ = بحوزتك</span></p>
  <button class="btn alt" id="ask-mahdar">📋 افتح المحضر للمراجعة</button>
  <div class="cat-h">اختر شخصية</div><div class="grid3" id="g-c">${grid(CHARACTERS)}</div>
  <div class="cat-h">اختر سلاحاً</div><div class="grid3" id="g-w">${grid(WEAPONS)}</div>
  <button class="btn" id="ask-go" ${pendingSel.character && pendingSel.weapon ? '' : 'disabled'}>اطرح السؤال</button>`, () => {
    const upd = () => $('#ask-go').disabled = !(pendingSel.character && pendingSel.weapon);
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const id = el.dataset.id, cat = catOf(id);
      el.parentElement.querySelectorAll('.card').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel'); pendingSel[cat] = id; upd();
    });
    $('#ask-mahdar').onclick = () => {
      closeModal();
      deferModal(() => openMahdar(() => {
        if (currentAskKey() === key) openAsk(placeId);
      }, 'شاشة طرح السؤال'), 130);
    };
    $('#ask-go').onclick = () => {
      if (currentAskKey() !== key) return;
      socket.emit('ask', { ...pendingSel });
      closeModal();
    };
  }, { key: `ask:${key}`, isCurrent: () => currentAskKey() === key });
}

/* ---------------- شاشة الإجابة ---------------- */
function openAnswer(opts) {
  const q = S?.question;
  const key = q ? `${q.askedAt}|${myId}` : null;
  modal(`<h3>شاشة الإجابة</h3>
  <p class="hint">لديك عنصر أو أكثر من عناصر السؤال. اكشف كرتاً واحداً فقط للسائل.</p>
  <div class="grid3">${opts.map(c => cardHTML(c)).join('')}</div>`, () => {
    $('#m-body').querySelectorAll('.card').forEach(el =>
      el.onclick = () => {
        if (answeredFor === key) return;          // نقرة مكررة
        answeredFor = key;                        // لا تُفتح النافذة ثانية لهذا السؤال
        socket.emit('answer', el.dataset.id);
        // أزل أي نسخة عالقة من نافذة الإجابة في الطابور
        modalQueue = modalQueue.filter(([h]) => !h.includes('شاشة الإجابة'));
        closeLocked();                            // الإغلاق الوحيد المسموح
      });
  }, { locked: true, kind: 'answer' });   // لا تُغلق إلا باختيار كرت
}

/* ---------------- شاشة كشف الجريمة ---------------- */
/**
 * شاشة كشف الجريمة.
 * sel: اختيارات محفوظة — تُمرَّر عند العودة من المحضر كي لا يفقدها اللاعب.
 */
function openAccuse(sel) {
  const g = { character: null, weapon: null, place: null, ...(sel || {}) };
  const mark = id => g[catOf(id)] === id ? ' sel' : '';
  const grid = list => list.map(x =>
    markedCard(x.id).replace('class="card', `class="card${mark(x.id)}`)).join('');

  // التوقع النهائي بعد كرت «قرّبت»: شاشة إلزامية لكل اللاعبين
  const F = S?.final;
  const isFinal = S?.phase === 'final' && F?.mine;
  const head = isFinal
    ? `<h3>${F.round > 1 ? '🔁 توقّع الحسم' : '⏳ التوقع النهائي'}</h3>
       ${F.round > 1
         ? `<p class="hint" style="color:#f0d67a">تعادلتَ مع ${F.total - 1}
              ${F.total - 1 === 1 ? 'لاعب آخر' : 'لاعبين آخرين'} في أعلى نسبة توقّع.<br>
              توقّعوا مرة أخرى — الفائز صاحب أعلى نسبة.</p>`
         : `<p class="hint">انتهت اللعبة بكرت «قرّبت».<br>
              على الجميع التصريح بتوقعهم، والفائز صاحب أعلى نسبة عناصر صحيحة.</p>`}
       <p class="hint" style="color:#9fd8ae">لا خسارة هنا — التوقع إجباري ولا يُخرجك من اللعبة.</p>`
    : `<h3>كشف الجريمة</h3>
       <p class="hint" style="color:#e88b7d">تحذير: إذا أخطأت تخرج من اللعبة وتُكشف كروتك للجميع.</p>`;

  modal(`${head}
  <button class="btn alt" id="ac-mahdar" style="margin-bottom:6px">📋 افتح المحضر للمراجعة</button>
  <div class="cat-h">الشخصية</div><div class="grid3">${grid(CHARACTERS)}</div>
  <div class="cat-h">السلاح</div><div class="grid3">${grid(WEAPONS)}</div>
  <div class="cat-h">المكان</div><div class="grid3">${grid(PLACES)}</div>
  <button class="btn ${isFinal ? '' : 'danger'}" id="ac-go" ${g.character && g.weapon && g.place ? '' : 'disabled'}>${
    isFinal ? 'سجّل توقعي النهائي ✅' : 'أعلن التهمة'}</button>`,
  () => {
    $('#m-body').querySelectorAll('.card').forEach(el => el.onclick = () => {
      const id = el.dataset.id;
      el.parentElement.querySelectorAll('.card').forEach(x => x.classList.remove('sel'));
      el.classList.add('sel'); g[catOf(id)] = id;
      $('#ac-go').disabled = !(g.character && g.weapon && g.place);
    });
    // مراجعة المحضر ثم العودة تلقائياً لهذه الشاشة باختياراتها محفوظة
    $('#ac-mahdar').onclick = () => {
      const keep = { ...g };
      closeModal(true);          // اسمح بالخروج المؤقت حتى لو كانت مُلزِمة
      deferModal(() => openMahdar(() => openAccuse(keep)), 130);
    };
    $('#ac-go').onclick = () => {
      playSound('accuse');
      socket.emit('accuse', g);
      finalSubmitted = isFinal ? (S.final?.round || 1) : null;
      closeModal(true);
      if (isFinal) showFinalWait();
    };
  }, isFinal ? { locked: true, kind: 'final' } : {});
}

/** شاشة انتظار بقية اللاعبين بعد تسجيل التوقع النهائي */
function showFinalWait() {
  const F = S?.final;
  modal(`<h3>✅ سُجّل توقعك</h3>
    <p class="hint">بانتظار بقية اللاعبين…</p>
    <p class="hint" style="color:#f0d67a;font-size:16px">
      ${F ? `${F.submitted} من ${F.total}` : ''}</p>
    <p class="hint" style="color:#a68f68">تُعلَن النتيجة فور اكتمال التوقعات.</p>`,
    null, { locked: true, kind: 'final' });
}

/* ---------------- إجراءات كروت المساعدة ---------------- */
function openPending(pd) {
  // مبارزة النرد تُحدَّث لحظياً: أغلق النسخة الحالية لتُرسم من جديد
  if (pd.type === 'roll_off' && modalOpen) { modalOpen = false; modalLocked = false; lockedKind = null; }
  if (pd.type === 'teleport') {
    // النمس: انتقال حرّ إلى أي نقطة على الخريطة (خطوات غير محدودة)
    modal(`<h3>كرت النمس</h3>
      <p class="hint">اضغط أي مربع على الخريطة للانتقال إليه فوراً — بلا حدود للخطوات.</p>
      <p class="hint" style="color:#9fd8ae">أُغلقت هذه النافذة؟ المربعات كلها مضاءة على الخريطة.</p>
      <button class="btn" id="tp-map">اختر من الخريطة</button>`,
      () => { $('#tp-map').onclick = () => { closeModal(); drawMap(); }; });
    teleportMode = true;
    drawMap();

  } else if (pd.type === 'pick_player') {
    const t = { mino_inte: 'منو انتي — اكشف كرتاً عشوائياً',
                abo_satour: 'أبو ساطور — اختر ضحية',
                naql_jutha: 'نقل الجثة — اختر لاعباً' }[pd.card] || 'اختر لاعباً';
    modal(`<h3>${t}</h3><div class="grid3" style="grid-template-columns:1fr">
      ${pd.targets.map(id => { const p = S.players.find(x => x.id === id);
        return `<button class="btn" data-t="${id}">${p?.name || '—'}</button>`; }).join('')}</div>
      ${pd.card === 'abo_satour' ? '<button class="btn ghost" id="satour-skip">إهمال الكرت</button>' : ''}`,
      () => {
        $('#m-body').querySelectorAll('[data-t]').forEach(b =>
          b.onclick = () => { socket.emit('resolve', { targetId: b.dataset.t }); closeModal(); });
        const skip = $('#satour-skip');
        if (skip) skip.onclick = () => { socket.emit('resolve', { skip: true }); closeModal(); };
      });

  } else if (pd.type === 'yellow') {
    // السهم الأصفر: اختر رقمين من 1 إلى 6 ثم ارمِ النرد
    const chosen = [];
    modal(`<h3>الممر المختصر</h3>
      <p class="hint">اختر رقمين من 1 إلى 6، ثم ارمِ النرد.<br>
      إن جاء النرد بأحدهما عبرت مباشرة للطريق الترابي.</p>
      <div class="grid3" style="grid-template-columns:repeat(6,1fr)">
        ${[1,2,3,4,5,6].map(n => `<button class="btn numb" data-n="${n}"
          style="padding:16px 0;font-size:19px">${n}</button>`).join('')}</div>
      <button class="btn" id="yl-go" disabled style="margin-top:14px">ارمِ النرد 🎲</button>
      <button class="btn ghost" id="yl-skip">تجاهل الممر</button>`,
      () => {
        $('#m-body').querySelectorAll('.numb').forEach(b => b.onclick = () => {
          const n = +b.dataset.n, i = chosen.indexOf(n);
          if (i >= 0) { chosen.splice(i, 1); b.classList.remove('alt'); }
          else if (chosen.length < 2) { chosen.push(n); b.classList.add('alt'); }
          $('#yl-go').disabled = chosen.length !== 2;
        });
        $('#yl-go').onclick = () => { socket.emit('resolve', { numbers: chosen }); closeModal(); };
        $('#yl-skip').onclick = () => { socket.emit('resolve', { numbers: [] }); closeModal(); };
      });

  } else if (pd.type === 'roll_off') {
    const iRolled  = pd.rolls[myId] != null;
    const iAmA     = pd.aId === myId;
    const foeId    = iAmA ? pd.bId : pd.aId;
    const foeName  = iAmA ? pd.bName : pd.aName;
    const foeRoll  = pd.rolls[foeId];
    const myRoll   = pd.rolls[myId];
    const par = n => (n % 2 === 0 ? 'زوجي' : 'فردي');

    const killRoleName = pd.mafiaRole === 'spy' ? 'الجاسوس' : 'قناص الصالحين';
    const title = pd.kind === 'satour'     ? '⚔️ أبو ساطور'
                : pd.kind === 'revenge'    ? '⚔️ الثأر'
                : pd.kind === 'mafia_kill' ? '🗡️ محاولة اغتيال'
                : `🎲 ${pd.cardName}`;
    const desc  = pd.kind === 'satour'
        ? (iAmA ? `تحاول قتل <b style="color:#f0d67a">${esc(foeName)}</b>.<br>إن تشابه النردان (زوجي/فردي) يموت.`
                : `<b style="color:#e88b7d">${esc(foeName)}</b> يحاول قتلك!<br>إن تشابه النردان تموت.`)
      : pd.kind === 'revenge'
        ? (iAmA ? `تثأر من <b style="color:#f0d67a">${esc(foeName)}</b>.<br>إن تشابه النردان <b>يموت هو</b>، وإن اختلفا تموت أنت.`
                : `<b style="color:#e88b7d">${esc(foeName)}</b> يثأر منك!<br>إن تشابه النردان <b>تموت أنت</b>، وإن اختلفا يموت هو.`)
      : pd.kind === 'mafia_kill'
        ? (iAmA ? `تحاول اغتيال <b style="color:#f0d67a">${esc(foeName)}</b> (${killRoleName}).<br>إن تشابه النردان (زوجي/فردي) يموت، وإن اختلفا ينجو.`
                : `حاول <b style="color:#e88b7d">${killRoleName}</b> اغتيالك!<br>إن تشابه النردان (زوجي/فردي) تموت، وإن اختلفا تنجو.`)
        : (iAmA ? `تتحدّى <b style="color:#f0d67a">${esc(foeName)}</b>.<br>إن تشابه النردان يكشف لك كرت <b>${
              {place:'المكان',character:'الشخصية',weapon:'السلاح'}[pd.cat]}</b>.`
                : `<b style="color:#f0d67a">${esc(foeName)}</b> يتحدّاك.<br>إن تشابه النردان تكشف له كرت <b>${
              {place:'المكان',character:'الشخصية',weapon:'السلاح'}[pd.cat]}</b>.`);

    modal(`<h3>${title}</h3>
      <p class="hint">${desc}</p>
      <div class="duelbox">
        <div class="side${myRoll != null ? ' done' : ''}">
          <div class="nm">أنت</div>
          <div class="die big">${myRoll != null ? myRoll : '؟'}</div>
          <div class="pr">${myRoll != null ? par(myRoll) : 'لم تَرمِ بعد'}</div>
        </div>
        <div class="vs">ضد</div>
        <div class="side${foeRoll != null ? ' done' : ''}">
          <div class="nm">${foeName}</div>
          <div class="die big">${foeRoll != null ? foeRoll : '؟'}</div>
          <div class="pr">${foeRoll != null ? par(foeRoll) : 'لم يَرمِ بعد'}</div>
        </div>
      </div>
      ${pd.remaining ? `<p class="hint" style="color:#a68f68">المتبقّون بعده: ${pd.remaining}</p>` : ''}
      ${pd.done
        ? `<p class="hint" style="font-size:16px;color:${pd.same ? '#7fd99a' : '#e88b7d'}">
             ${pd.same ? '✅ تشابه النردان!' : '❌ اختلف النردان'}
           </p>
           <p class="hint" style="color:#a68f68">جارٍ تطبيق قاعدة الكرت…</p>`
        : iRolled
          ? `<p class="hint" style="color:#9fd8ae">✅ رميتَ نردك — بانتظار ${foeName}…</p>`
          : `<button class="btn urgent" id="ro-go">ارمِ نردك 🎲</button>`}`,
      () => {
        const g = $('#ro-go');
        if (g) g.onclick = () => { socket.emit('resolve', { roll: true }); };
      }, { locked: true, kind: 'pending' });   // لا تُغلق إلا بانتهاء المبارزة كاملةً

  } else if (pd.type === 'revenge') {
    const att = S.players.find(x => x.id === pd.attackerId);
    modal(`<h3>نجوت من أبو ساطور!</h3>
      <p class="hint">حاول <b>${att?.name || 'أحدهم'}</b> قتلك ونجوت.<br>
      إن ثأرت فموت أحدكما حتمي: تشابه النردين (فردي/زوجي) يقتل المهاجم الأصلي، واختلافهما يقتلك أنت.<br>وإن سامحت تستمر اللعبة دون قتل.</p>
      <button class="btn danger" id="rv-yes">الثأر ⚔️</button>
      <button class="btn alt" id="rv-no">المسامحة</button>`,
      () => {
        $('#rv-yes').onclick = () => { socket.emit('resolve', { revenge: true }); closeLocked(); };
        $('#rv-no').onclick  = () => { socket.emit('resolve', { revenge: false }); closeLocked(); };
      }, { locked: true, kind: 'pending' });   // قرار لا بدّ منه

  } else if (pd.type === 'vote') {
    modal(`<h3>قرّبت — تصويت العضاوات</h3>
      <p class="hint">أنت من عضاوات الحارة. هل تريد إنهاء اللعبة بعد جولة واحدة؟<br>
      عندها يضع الجميع توقعاتهم، ويفوز صاحب أقرب توقع.</p>
      <button class="btn" id="vt-yes">نعم، أنهوها</button>
      <button class="btn ghost" id="vt-no">لا، أكملوا</button>`,
      () => {
        $('#vt-yes').onclick = () => { socket.emit('resolve', { yes: true }); closeModal(); };
        $('#vt-no').onclick  = () => { socket.emit('resolve', { yes: false }); closeModal(); };
      });
  }
}

/* ---------------- استخدام الكروت المحتفَظ بها ---------------- */
/** هل توجد إجابة مكشوفة الآن يصحّ لحامل الداية كشفها؟ */
function dayaReady() {
  const q = S?.question;
  return !!(q && q.answered && q.answerBy
            && q.askerId !== myId && q.answerBy !== myId);
}

/** هل كرت المساعدة المحفوظ قابل للاستعمال الآن؟ */
function heldCardUsable(k) {
  return (k === 'nazmiyya')
      || (k === 'abo_tayeb' && S.me.atAboTayeb)
      || (k === 'daya' && dayaReady());
}

/** بطاقة مساعدة محفوظة — تُستعمل في الصف الكبير أو داخل نافذة الاختيار */
function heldCardHTML(k, linkable = true) {
  const d = HELP_CARDS.find(h => h.key === k);
  const usable = heldCardUsable(k);
  return `<div class="card held${usable ? ' usable' : ''}"${linkable ? ` data-help="${k}"` : ''}>`
       + `<img src="${d.img || CARD_BACKS.help}"><div class="cn">${d.name}</div></div>`;
}

/**
 * عرض كروت المساعدة المحفوظة: إذا كانت أكثر من كرت تجمع في «رزمة»
 * ثابتة الحجم فوق/بجانب كروتي، فلا تتسع الشاشةُ لتقليص الخريطة.
 * الضغط على الرزمة يفتح قائمة الكروت ثم يختار اللاعب ما يستعمله.
 */
function heldCardsHTML() {
  const held = S.me?.heldCards || [];
  if (!held.length) return '';
  if (held.length === 1) return heldCardHTML(held[0], true);
  return `<div class="helpstack" data-help-open="1" data-count="${held.length}"`
       + ` role="button" title="كروت المساعدة (${held.length})">`
       + held.map(k => heldCardHTML(k, false)).join('')
       + `</div>`;
}

/** فتح نافذة اختيار كرت مساعدة من بين المحفوظات عند وجود أكثر من كرت */
function openHeldCards() {
  const held = S.me?.heldCards || [];
  if (!held.length) return;
  modal(`<h3>كروت المساعدة المحفوظة</h3>
    <p class="hint">اضغط على الكرت الذي تريد استخدامه.</p>
    <div class="grid3 held-tray">${held.map(k => heldCardHTML(k, true)).join('')}</div>`, () => {
      $('#m-body').querySelectorAll('[data-help]').forEach(el => {
        el.onclick = () => {
          const k = el.dataset.help;
          closeModal();
          deferModal(() => useHeldCard(k), 60);
        };
      });
    });
}

function useHeldCard(k) {
  const d = HELP_CARDS.find(h => h.key === k);
  if (k === 'daya') {
    if (!dayaReady()) {
      modal(`<h3>${d.name}</h3>
        <div class="helpcard">${d.img ? `<img src="${d.img}" alt="">` : ''}
          <p>${d.text}</p></div>
        <p class="hint" style="color:#e88b7d">لا توجد إجابة مكشوفة الآن.<br>
        انتظر حتى يكشف أحد اللاعبين كرتاً رداً على سؤال، ثم استعمل الكرت.</p>
        <p class="hint" style="color:#a68f68">تنبيه: يُهمَل الكرت إذا جاء دورك ولم تستعمله.</p>`);
      return;
    }
    const by = S.players.find(x => x.id === S.question.answerBy);
    const asker = S.players.find(x => x.id === S.question.askerId);
    modal(`<h3>${d.name}</h3>
      <p class="hint">كشف <b style="color:#f0d67a">${esc(by?.name || '—')}</b>
      كرتاً لـ<b>${esc(asker?.name || '—')}</b>.<br>
      هل تستعمل الداية لترى هذا الكرت؟</p>
      <p class="hint" style="color:#e88b7d">يُهمَل الكرت بعد الاستعمال — مرة واحدة فقط.</p>
      <button class="btn" id="dy-yes">اكشف الكرت 👁️</button>
      <button class="btn ghost" id="dy-no">لاحقاً</button>`, () => {
      $('#dy-yes').onclick = () => { socket.emit('useHeld', { card: 'daya' }); closeModal(); };
      $('#dy-no').onclick  = () => closeModal();
    });
    return;
  }
  if (k === 'nazmiyya') {
    const others = S.players.filter(p => p.id !== myId && p.status !== 'out' && p.status !== 'dead');
    modal(`<h3>${d.name}</h3>
      ${d.img ? `<div class="helpcard"><img src="${d.img}" alt=""></div>` : ''}
      <p class="hint">${d.text}</p>
      <div class="grid3" style="grid-template-columns:1fr">
        ${others.map(p => `<button class="btn" data-t="${p.id}">${p.name}</button>`).join('')}</div>`, () => {
      $('#m-body').querySelectorAll('[data-t]').forEach(b =>
        b.onclick = () => { socket.emit('useHeld', { card: k, targetId: b.dataset.t }); closeModal(); });
    });
    return;
  }
  if (k === 'abo_tayeb') {
    if (!S.me.atAboTayeb) {
      modal(`<h3>${d.name}</h3><p class="hint">${d.text}</p>
        <p style="text-align:center;color:#e88b7d;font-size:13.5px">
          عليك الوصول إلى خانة أبو الطيب (أسفل يمين الخريطة) أولاً.</p>`);
      return;
    }
    modal(`<h3>${d.name}</h3>
      <p class="hint">اختر الفئة التي تريد أن يكشفها لك أبو الطيب.<br>
      <b style="color:#e88b7d">تنبيه: بعدها عليك التصريح بتوقعك فوراً.</b></p>
      <button class="btn" data-cat="character">الشخصية</button>
      <button class="btn" data-cat="weapon">السلاح</button>
      <button class="btn" data-cat="place">المكان</button>`, () => {
      $('#m-body').querySelectorAll('[data-cat]').forEach(b =>
        b.onclick = () => { socket.emit('useHeld', { card: k, category: b.dataset.cat }); closeModal(); });
    });
    return;
  }
  modal(`<h3>${d.name}</h3><div class="helpcard">
    ${d.img ? `<img src="${d.img}" alt="${d.name}">` : ''}
    <p>${d.text}</p>
    <p style="color:#a68f68;font-size:12.5px">يُطبَّق هذا الكرت تلقائياً في وقته.</p></div>`);
}

// كشف مقابض للاختبار الآلي فقط (لا تؤثر على اللعب)
if (typeof window !== 'undefined') {
  window.__dbg = { openPending, useHeldCard, openAccuse, openMahdar, openAsk, socket,
                   get S() { return S; }, get myId() { return myId; } };
}

/* ---------------- التحديث الرئيسي ---------------- */
if (socket) {
  socket.on('connect', () => {
    isSocketReady = true;
    if (typeof window.__checkSplash === 'function') window.__checkSplash();

    // إذا كان اللاعب داخل غرفة نشطة مسبقاً وانقطع اتصاله لحظياً، نستأنف له تلقائياً
    if (S && myId) {
      needsStateBaseline = true;
      const ses = getSes();
      if (ses?.token) {
        socket.emit('resume', { code: S.code, pid: myId, token: ses.token }, r => {
          if (r?.err) {
            resetRoomPresentation();
            setSes(null); myId = null; S = null;
            $('#reconn').hidden = true;
            updateResumeBtn();
            show('scr-home');
            toast(r.err);
          }
        });
      }
    }
  });

  socket.on('connect_error', () => {
    if (typeof window.__checkSplash === 'function') window.__checkSplash();
  });

  // انقطاع مؤقت أثناء اللعب النشط فقط
  socket.on('disconnect', () => {
    if (S && myId) {
      needsStateBaseline = true;
      resetModals();
      $('#reconn').hidden = false;
      toast('انقطع الاتصال… جارٍ إعادتك إلى اللعبة');
    }
  });

  socket.on('err', toast);

  socket.on('bodyMoved', bm => {
    triggerBodyMovedAlert(bm);
  });

  socket.on('state', st => {
    // تجاهل رزمة قديمة وصلت بعد المغادرة أو تخص مقعداً آخر.
    if (!myId || st.me?.id !== myId) return;
    $('#reconn').hidden = true;
    const initial = needsStateBaseline || !S || S.code !== st.code || S.me?.id !== st.me.id;
    S = st;
    if (initial) resetRoomPresentation(st);
    needsStateBaseline = false;
    render({ initial });
  });
}

function triggerBodyMovedAlert(bm) {
  if (!S || !myId) return;
  if (!bm || bm.at === shownBodyMoved) return;
  shownBodyMoved = bm.at;
  const isMover = (bm.byId === myId);
  const isTarget = (bm.targetId === myId);

  if (bm.success) {
    playSound('card_naql_jutha');
    modal(`<h3>🚨 نُقلت الجثة!</h3>
      <div style="text-align:center;margin:10px 0">
        <img src="assets/help/naql_jutha.jpg" alt="نقل الجثة" style="width:110px;border-radius:10px;box-shadow:0 4px 14px rgba(0,0,0,0.6);border:1px solid #c9a227">
      </div>
      <p class="hint" style="font-size:15.5px;line-height:1.85;color:#f0d67a">
        ${isMover
          ? `قمتَ بنقل الجثة إلى المكان الموجود بحوزة اللاعب <b style="color:#fff">${esc(bm.targetName)}</b>!`
          : isTarget
            ? `قام <b style="color:#f0d67a">${esc(bm.byName)}</b> بنقل الجثة إليك!<br>مكان الجريمة الحقيقي أصبح الآن أحد بطاقات الأماكن الموجودة في يدك.`
            : `قام <b style="color:#f0d67a">${esc(bm.byName)}</b> بنقل الجثة إلى اللاعب <b style="color:#7fd99a">${esc(bm.targetName)}</b>!<br>مكان الجريمة الحقيقي أصبح الآن أحد الأماكن التي بحوزة <b style="color:#7fd99a">${esc(bm.targetName)}</b>.`}
      </p>
      <p class="hint" style="color:#d8c9a4;font-size:13.5px">تغيّر مسرح الجريمة الحقيقي بناءً على كرت نقل الجثة.</p>`);
    toast(`🚨 نُقلت الجثة إلى كرت مكان بحوزة ${bm.targetName}`);
  } else {
    modal(`<h3>⚠️ كرت نقل الجثة</h3>
      <p class="hint" style="font-size:15px;line-height:1.8;color:#f4e7c4">
        حاول <b style="color:#f0d67a">${esc(bm.byName)}</b> نقل الجثة إلى اللاعب <b style="color:#f0d67a">${esc(bm.targetName)}</b>، لكن <b style="color:#f0d67a">${esc(bm.targetName)}</b> لا يحمل أي كرت مكان، لذا أُلغي مفعول الكرت وبقي مسرح الجريمة دون تغيير.
      </p>`);
    toast(`لم تُنقل الجثة — ${bm.targetName} لا يحمل كرت مكان`);
  }
}

function openMyMafiaCard() {
  const r = S?.me?.mafiaRole;
  const mc = mafiaCard(r);
  if (!mc) return;
  const inspects = S.me?.mafiaInspects || [];
  const inspectHTML = r === 'detective' && inspects.length
    ? `<div class="mafia-inspect-list"><b style="color:#f0d67a">🔍 سجل تحقيقاتك:</b><br>`
      + inspects.map(i => `• الجولة ${i.round}: <b>${esc(i.targetName)}</b> ← <b style="color:#9fd8ae">${mafiaCard(i.role)?.name || i.role}</b>`).join('<br>')
      + `</div>`
    : '';
  const spyReveals = S.me?.spyReveals || [];
  const spyRevealHTML = spyReveals.length
    ? `<div class="mafia-inspect-list"><b style="color:#ff8f80">🕵️ نتائج كرت «كشف الجاسوس»:</b><br>`
      + spyReveals.map(sr => {
        const list = sr.spies || [];
        const names = !list.length
          ? 'لا يوجد جاسوس حي'
          : list.map(s => s.isSelf ? `${esc(s.name)} (أنت)` : esc(s.name)).join(' و ');
        return `• الجولة ${sr.round}: <b style="color:#ff8f80">${names}</b>`;
      }).join('<br>')
      + `</div>`
    : '';
  modal(`<h3>🎭 كرت المافيا الخاص بك</h3>
    <div class="mafia-role-hero">
      <img src="${mc.img}" alt="${mc.name}">
      <div class="rn">${mc.name}</div>
      <div class="rt">${mc.text}</div>
    </div>
    ${inspectHTML}
    ${spyRevealHTML}
    <p class="hint" style="color:#a68f68">هذا الكرت سرّي — لا يراه غيرك.</p>`);
}

function showMafiaModalInPlace(kind, html, init) {
  if (modalOpen && lockedKind === kind) {
    $('#m-body').innerHTML = html;
    $('#modal').classList.add('open', 'locked');
    if (typeof init === 'function') { try { init(); } catch (e) { console.error(e); } }
    return;
  }
  if (modalOpen) {
    modalOpen = false;
    modalLocked = false;
    lockedKind = null;
  }
  modal(html, init, { locked: true, kind });
}

function renderMafiaVoteModal() {
  const Mf = S.mafia;
  if (!Mf) return;
  const spectator = S.me.status === 'dead' || S.me.status === 'out';
  const voters = Mf.voters || [];
  const pName = id => S.players.find(x => x.id === id)?.name || '—';

  if (spectator) {
    const tallyHtml = Mf.tally ? renderTallyHTML(Mf.tally) : '';
    showMafiaModalInPlace('mafia_vote', `<h3>🎭 جلسة المافيا — التصويت</h3>
      <p class="hint">أنت متفرّج — يصوّت اللاعبون الأحياء على من يشكون أنه الجاسوس.</p>
      ${tallyHtml}
      <p class="hint" style="color:#f0d67a">${Mf.voteStage === 'casting'
        ? `صوّت ${Mf.votedCount} من ${voters.length}`
        : `أكّد التصويت ${Mf.confirmedCount} من ${voters.length}`}</p>`);
    return;
  }

  if (Mf.voteStage === 'casting' || Mf.myRevoting) {
    const others = voters.filter(id => id !== myId);
    const hasVoted = Mf.myVote != null;
    const html = `<h3>${Mf.myRevoting ? '🔄 إعادة التصويت' : `🎭 جلسة المافيا (الجولة ${Mf.round})`}</h3>
      <p class="hint">صوّت على اللاعب الذي تشكّ أنه الجاسوس، أو اختر الامتناع عن التصويت.</p>
      <div class="grid3" style="grid-template-columns:1fr">
        ${others.map(id => `<button class="btn${Mf.myVote === id ? ' alt' : ''}" data-mv="${id}">
          ${esc(pName(id))}${Mf.myVote === id ? ' ✓' : ''}</button>`).join('')}
        <button class="btn ${Mf.myVote === 'abstain' ? 'alt' : 'ghost'}" data-mv="abstain">
          ${Mf.myRevoting ? '🚫 سحب الصوت / امتناع عن التصويت' : '🚫 امتناع عن التصويت'}${Mf.myVote === 'abstain' ? ' ✓' : ''}
        </button>
      </div>
      <p class="hint" style="color:#f0d67a">${hasVoted
        ? (Mf.myRevoting ? 'اختر تصويتك الجديد — تُعاد النسب فوراً.' : `✅ تم تسجيل صوتك — بانتظار البقية (${Mf.votedCount} من ${voters.length})`)
        : `صوّت ${Mf.votedCount} من ${voters.length}`}</p>`;
    showMafiaModalInPlace('mafia_vote', html, () => {
      $('#m-body').querySelectorAll('[data-mv]').forEach(b =>
        b.onclick = () => socket.emit('mafiaVote', b.dataset.mv));
    });
    return;
  }

  // voteStage === 'review'
  const myChoiceLabel = Mf.myVote === 'abstain' ? 'امتناع عن التصويت' : esc(pName(Mf.myVote));
  const html = `<h3>📊 نتيجة التصويت</h3>
    <p class="hint">تصويتك الحالي: <b style="color:#f0d67a">${myChoiceLabel}</b></p>
    ${renderTallyHTML(Mf.tally)}
    <p class="hint" style="color:#9fd8ae">أكّد ${Mf.confirmedCount} من ${voters.length} لاعبين · عند تعادل أعلى الأصوات لا يُقتل أحد.</p>
    <div class="mafia-btns">
      ${Mf.myConfirmed
        ? `<button class="btn alt" disabled>✅ أكّدت تصويتك (بانتظار البقية…)</button>`
        : `<button class="btn" id="mv-confirm">تأكيد التصويت ✅</button>`}
      <button class="btn ghost" id="mv-revote">🔄 إعادة التصويت (سحب أو تغيير صوتي)</button>
    </div>`;
  showMafiaModalInPlace('mafia_vote', html, () => {
    const cf = $('#mv-confirm');
    if (cf) cf.onclick = () => socket.emit('mafiaConfirmVote');
    const rv = $('#mv-revote');
    if (rv) rv.onclick = () => socket.emit('mafiaRevote');
  });
}

function renderTallyHTML(tally) {
  if (!tally) return '';
  const topVotes = tally.candidates.length ? Math.max(...tally.candidates.map(c => c.votes)) : 0;
  return `<div class="tally-list">
    ${tally.candidates.map(c => `<div class="tally-row${topVotes > 0 && c.votes === topVotes ? ' lead' : ''}">
      <div class="tally-top"><span>${esc(c.name)}</span><span class="pct">${c.votes} صوت (${c.pct}%)</span></div>
      <div class="tally-bar"><div class="tally-fill" style="width:${c.pct}%"></div></div>
    </div>`).join('')}
    <div class="tally-row">
      <div class="tally-top"><span>🚫 ممتنعون عن التصويت</span><span class="pct">${tally.abstainCount} (${tally.abstainPct}%)</span></div>
      <div class="tally-bar"><div class="tally-fill" style="width:${tally.abstainPct}%;opacity:.55"></div></div>
    </div>
  </div>`;
}

function renderMafiaNightModal() {
  const Mf = S.mafia;
  if (!Mf) return;
  const spectator = S.me.status === 'dead' || S.me.status === 'out';
  const role = S.me.mafiaRole;
  const mc = mafiaCard(role);
  const living = S.players.filter(p => p.status !== 'dead' && p.status !== 'out');

  const vo = Mf.voteOutcome;
  const voteBanner = vo?.eliminatedName
    ? `<p class="hint" style="color:#e88b7d;margin-bottom:8px">🗳️ أُقصي <b>${esc(vo.eliminatedName)}</b> بالتصويت — كان كرته: <b style="color:#f0d67a">${mafiaCard(vo.mafiaRole)?.name || vo.mafiaRole}</b></p>`
    : vo?.tied
      ? `<p class="hint" style="color:#a68f68;margin-bottom:8px">⚖️ تعادلت الأصوات في التصويت — لم يُقصى أحد.</p>`
      : '';

  if (spectator) {
    showMafiaModalInPlace('mafia_night', `<h3>🌙 جلسة المافيا</h3>
      ${voteBanner}
      <p class="hint">أنت متفرّج — ينفّذ أصحاب الأدوار مهامهم الآن في الخفاء…</p>`);
    return;
  }

  if (role === 'citizen') {
    showMafiaModalInPlace('mafia_night', `<h3>🌙 الليل في الحارة</h3>
      ${voteBanner}
      <div class="mafia-role-hero">
        <img src="${mc.img}" alt="${mc.name}">
        <div class="rn">${mc.name}</div>
      </div>
      <p class="hint">أنت مواطن صالح — انتظر حتى يُنهي أصحاب الأدوار مهامهم في الخفاء…</p>`);
    return;
  }

  if (Mf.nightDone) {
    let extra = '';
    if (role === 'detective' && Mf.detectiveResult) {
      const dr = Mf.detectiveResult;
      const dmc = mafiaCard(dr.role);
      extra = `<div class="mafia-role-hero">
        <img src="${dmc?.img || MAFIA_CARD_BACK}" alt="">
        <div class="rn">🔍 ${esc(dr.targetName)} ← ${dmc?.name || dr.role}</div>
        <div class="rt">${dr.role === 'spy' ? '⚠️ هذا اللاعب جاسوس!' : '✅ هذا اللاعب ليس جاسوساً.'}</div>
      </div>`;
    }
    showMafiaModalInPlace('mafia_night', `<h3>🌙 نُفّذت مهمتك</h3>
      ${extra}
      <p class="hint" style="color:#9fd8ae">✅ تم تسجيل اختيارك — بانتظار بقية أصحاب الأدوار…</p>`);
    return;
  }

  const targets = role === 'doctor' ? living : living.filter(p => p.id !== myId);
  const titleMap = {
    spy: '🔪 دور الجاسوس — محاولة الاغتيال',
    doctor: '🩺 دور الدكتور — حماية لاعب',
    detective: '🔍 دور المحقق — كشف هوية',
    sniper: '🎯 دور قناص الصالحين — اصطياد الجاسوس',
  };
  const descMap = {
    spy: 'اختر لاعباً لمحاولة اغتياله وإخراجه من اللعبة، أو اختر عدم اغتيال أحد هذه الجولة. (إن كان هناك جاسوس ثانٍ فيجب أن تتفقا على نفس الخيار)',
    doctor: 'اختر لاعباً لحمايته الليلة من محاولة الاغتيال (يمكنك حماية نفسك أيضاً).',
    detective: 'اختر لاعباً لتسأل عنه ويُكشف لك كرت المافيا الخاص به.',
    sniper: 'اختر لاعباً تشكّ أنه الجاسوس لمحاولة اغتياله، أو اختر عدم اغتيال أحد هذه الجولة.',
  };

  const html = `<h3>${titleMap[role] || '🌙 دور المافيا'}</h3>
    ${voteBanner}
    <p class="hint">${descMap[role] || ''}</p>
    <div class="grid3" style="grid-template-columns:1fr">
      ${targets.map(p => `<button class="btn" data-mn="${p.id}">${esc(p.name)}${p.id === myId ? ' (أنت)' : ''}</button>`).join('')}
      ${(role === 'spy' || role === 'sniper') ? `<button class="btn ghost" id="mn-skip">🚫 عدم اغتيال أحد</button>` : ''}
    </div>`;
  showMafiaModalInPlace('mafia_night', html, () => {
    $('#m-body').querySelectorAll('[data-mn]').forEach(b =>
      b.onclick = () => socket.emit('mafiaNightAction', { targetId: b.dataset.mn }));
    const sk = $('#mn-skip');
    if (sk) sk.onclick = () => socket.emit('mafiaNightAction', { skip: true });
  });
}

function render({ initial = false } = {}) {
  if (!S) return;
  modalQueue = modalQueue.filter(([, , opts]) => !opts.isCurrent || opts.isCurrent());
  if (modalOpen && modalIsCurrent && !modalIsCurrent()) closeModal(true);
  if (S.phase === 'lobby') {
    show('scr-lobby'); $('#lb-code').textContent = S.code;
    const isMafia = S.mode === 'mafia';
    const mb = $('#lb-modebar');
    if (mb) {
      mb.innerHTML = `<span class="mtag">${isMafia ? '🎭 الطور: مافيا زعيم الحارة' : '🕵️ الطور: عادي'}</span>`
        + (S.me?.isHost ? `<button class="mini" id="btn-toggle-mode">${isMafia ? 'تبديل للعادي' : 'تبديل للمافيا'}</button>` : '');
      const tg = $('#btn-toggle-mode');
      if (tg) tg.onclick = () => socket.emit('setMode', isMafia ? 'classic' : 'mafia');
    }
    const mo = $('#lb-mafia-opts');
    if (mo) {
      if (isMafia) {
        const sr = Math.max(1, Math.min(10, Number(S.mafiaStartRound) || 1));
        const roundLabel = sr === 1 ? 'جولة واحدة' : sr === 2 ? 'جولتين' : `${sr} جولات`;
        mo.hidden = false;
        mo.innerHTML = `<div class="mafia-opt-row">`
          + `<span class="mafia-opt-lbl">🎭 تبدأ أول جلسة مافيا بعد:</span>`
          + (S.me?.isHost
              ? `<div class="mafia-opt-ctrl">`
                + `<button class="mafia-stp" id="btn-mafia-round-dec" ${sr <= 1 ? 'disabled' : ''} title="أقل">−</button>`
                + `<span class="mafia-opt-val" id="lb-mafia-round-val">${roundLabel}</span>`
                + `<button class="mafia-stp" id="btn-mafia-round-inc" ${sr >= 10 ? 'disabled' : ''} title="أكثر">＋</button>`
                + `</div>`
              : `<span class="mafia-opt-val" id="lb-mafia-round-val">${roundLabel}</span>`)
          + `</div>`
          + `<div class="mafia-opt-hint">تُعقد أول جلسة مافيا بعد نهاية الجولة ${sr}، ثم بعد كل جولة تالية.</div>`;
        const dec = $('#btn-mafia-round-dec');
        const inc = $('#btn-mafia-round-inc');
        if (dec) dec.onclick = () => { if (sr > 1) socket.emit('setMafiaStartRound', sr - 1); };
        if (inc) inc.onclick = () => { if (sr < 10) socket.emit('setMafiaStartRound', sr + 1); };
      } else {
        mo.hidden = true;
        mo.innerHTML = '';
      }
    }
    $('#lb-players').innerHTML = S.players.map(p =>
      `<li class="${p.connected ? '' : 'off'}"><span>${esc(p.name)}</span>${p.isHost ? '<span class="badge">المضيف</span>' : ''}</li>`).join('');
    $('#btn-start').style.display = S.me?.isHost ? '' : 'none';
    $('#btn-start').disabled = S.players.length < 3;
    return;
  }
  if (S.phase === 'order') {
    show('scr-order');
    $('#or-list').innerHTML = S.players.map(p =>
      `<li><span>${esc(p.name)}</span><span class="badge">${p.orderRoll ?? '…'}</span></li>`).join('');
    $('#btn-roll-order').disabled = S.me?.orderRoll !== null;
    return;
  }
  show('scr-game');
  const meTurn = S.turnPlayerId === myId;
  const turnP = S.players.find(p => p.id === S.turnPlayerId);
  // مؤثرات صوتية مرتبطة بتغيّر الحالة
  soundCues(meTurn, { silent: initial });

  $('#g-round').textContent = 'الجولة ' + S.round;
  const gm = $('#g-mode');
  if (gm) gm.hidden = S.mode !== 'mafia';
  $('#g-turn').textContent = S.phase === 'mafia_vote'
    ? '🎭 جلسة المافيا — التصويت'
    : S.phase === 'mafia_night'
      ? '🌙 جلسة المافيا — المهام السرية'
      : (meTurn ? '⭐ دورك — أنت المستجوب' : `دور: ${turnP?.name || '—'}`);
  $('#dicebox').innerHTML = S.dice ? S.dice.map(d => `<div class="die">${d}</div>`).join('') : '';

  renderQuestionBanner();
  drawMap();

  // كروتي + كروت المساعدة المحفوظة + كرت المافيا السري
  const mc = S.mode === 'mafia' && S.me?.mafiaRole ? mafiaCard(S.me.mafiaRole) : null;
  const mafiaCardHTML = mc
    ? `<div class="card mafia-card" data-mafia-role="1" title="اضغط لعرض تفاصيل كرت المافيا">`
      + `<img src="${mc.img}" alt="${mc.name}"><div class="cn">🎭 ${mc.name}</div></div>`
    : '';
  $('#myhand').innerHTML = (S.me?.hand || []).map(c => cardHTML(c)).join('')
    + heldCardsHTML()
    + mafiaCardHTML;
  // فتح رزمة الكروت المحفوظة — لا تستعمل أي كرت مباشرة من الرزمة
  $('#myhand').querySelectorAll('.helpstack').forEach(el =>
    el.onclick = () => openHeldCards());
  // كرت مساعدة واحد: استعمال مباشر كما سبق
  $('#myhand').querySelectorAll('[data-help]').forEach(el => {
    if (el.parentElement?.classList.contains('helpstack')) return;
    el.onclick = () => useHeldCard(el.dataset.help);
  });
  $('#myhand').querySelectorAll('[data-mafia-role]').forEach(el => {
    el.onclick = () => openMyMafiaCard();
  });

  // الأزرار
  const spectator = S.me.status === 'out' || S.me.status === 'dead';
  const finalPhase = S.phase === 'final';
  const mafiaPhase = S.phase === 'mafia_vote' || S.phase === 'mafia_night';
  const canRoll = meTurn && S.phase === 'roll' && S.me.status !== 'muabbad'
                  && !spectator && !finalPhase && !mafiaPhase;
  const canAsk = !!currentAskKey();
  $('#btn-ask').hidden = !canAsk;
  $('#btn-ask').disabled = !canAsk;
  $('#btn-roll').hidden = canAsk;
  $('#btn-roll').disabled = !canRoll;
  $('#btn-roll').classList.toggle('urgent', canRoll);
  $('#btn-roll').textContent = S.phase === 'move' && meTurn ? 'اختر وجهة على الخريطة' : 'ارمِ النرد';
  // في الطور النهائي: الزر يفتح شاشة التوقع لمن لم يسجّل بعد
  $('#btn-accuse').disabled = ['lobby', 'order', 'over', 'mafia_vote', 'mafia_night'].includes(S.phase)
    || S.me.status === 'out' || S.me.status === 'dead'
    || (finalPhase ? (!S.final?.mine || S.final?.done) : S.me.blockedAccuse);
  if (finalPhase) $('#btn-accuse').textContent = 'التوقع النهائي 📝';
  else $('#btn-accuse').textContent = 'كشف الجريمة';
  $('#btn-accuse').classList.toggle('urgent', !!S.me.mustAccuse);
  // زر إنهاء الدور: صاحب الدور، أو السائل، أو من لديه إجراء معلّق.
  // وفي طور الكشف يُتاح للجميع بعد 12 ثانية كي لا تتوقف اللعبة أبداً.
  const myPending = !!S.pending && S.pending.playerId === myId;
  const iAsked    = S.question?.askerId === myId;
  const waited    = S.phase === 'notes' && (Date.now() - (S.revealAt || 0) > 8000);
  const canEnd = !spectator && !finalPhase && !mafiaPhase
                 && !['lobby','order','over'].includes(S.phase)
                 && (meTurn || myPending || iAsked || waited);
  $('#btn-end').disabled = !canEnd;
  $('#btn-end').textContent = S.phase === 'notes' ? 'التالي ⏭️' : 'إنهاء دوري ⏭️';
  $('#btn-end').classList.toggle('urgent', S.phase === 'notes' && canEnd);
  if (S.me.blockedAccuse) $('#btn-accuse').title = 'محجوب عنك (نظمية)';

  // رسالة الحالة
  let msg = '';
  if (S.phase === 'mafia_vote') msg = '🎭 جلسة المافيا — التصويت على المشتبه به…';
  else if (S.phase === 'mafia_night') msg = '🌙 جلسة المافيا — ينفّذ أصحاب الأدوار مهامهم في الخفاء…';
  else if (S.phase === 'help' && S.mafiaInProgress) msg = '🗡️ جلسة المافيا — جارٍ حسم محاولة الاغتيال…';
  else if (S.phase === 'roll' && meTurn)
    msg = 'ارمِ النرد للتحرك على الخريطة';
  else if (S.phase === 'move' && meTurn)
    msg = `تحرّك حتى ${S.moveBudget} خطوة — اضغط مربعاً أخضر، أو مربعك الأزرق للبقاء مكانك`;
  else if (S.phase === 'ask') msg = meTurn ? 'دخلت المكان — اطرح سؤالك' : `${turnP?.name} يختار سؤاله…`;
  else if (S.phase === 'answer') {
    const a = S.players.find(p => p.id === S.question?.answererId);
    msg = S.question?.items ? `السؤال: ${S.question.items.map(i => item(i).name).join(' + ')} — بانتظار ${a?.name || '…'}` : '';
  }
  else if (S.phase === 'notes') {
    const q = S.question;
    msg = q?.answerBy
      ? `${S.players.find(p => p.id === q.answerBy)?.name || '—'} كشف بطاقة${q.askerId === myId ? ' لك' : ' للسائل'}`
      : 'لا يوجد إجابة!';
    msg += meTurn ? ' — اضغط "التالي" للمتابعة' : ' — بانتظار صاحب الدور';
  }
  else if (S.phase === 'over') msg = '';
  else if (!meTurn) msg = `بانتظار ${turnP?.name}…`;
  if (spectator) msg = S.me.status === 'dead'
    ? '💀 قُتلت — أنت متفرّج الآن'
    : '👁️ خرجتَ من اللعبة — أنت متفرّج، تابع حتى النهاية';
  if (S.me.status === 'farari' && !spectator && !finalPhase && !mafiaPhase && S.phase !== 'over') {
    msg = '🏃 أنت «فراري» — تتنقل في الطريق الترابي فقط. ' + msg;
  }
  if (S.phase === 'final') {
    msg = S.final?.mine
      ? (S.final.done
          ? `✅ سُجّل توقعك — بانتظار البقية (${S.final.submitted}/${S.final.total})`
          : '📝 التوقع النهائي — اختر عناصر الجريمة')
      : `⏳ التوقع النهائي جارٍ (${S.final?.submitted || 0}/${S.final?.total || 0})`;
  }
  else if (S.endAfterRound) msg = '⏳ قرّبت: تنتهي اللعبة بعد هذه الجولة — ' + msg;
  $('#prompt').textContent = msg;

  // إغلاق نافذة المافيا عند الخروج من طور التصويت/الليل
  if (!mafiaPhase && modalLocked && (lockedKind === 'mafia_vote' || lockedKind === 'mafia_night')) {
    mafiaModalSig = null;
    closeLocked();
  }
  if (S.phase === 'mafia_vote' && S.mafia) {
    const sig = JSON.stringify({
      p: S.phase, st: S.mafia.voteStage, vc: S.mafia.votedCount, mv: S.mafia.myVote,
      mc: S.mafia.myConfirmed, mr: S.mafia.myRevoting, cc: S.mafia.confirmedCount,
      tl: S.mafia.tally, sp: spectator,
    });
    if (sig !== mafiaModalSig || lockedKind !== 'mafia_vote') {
      mafiaModalSig = sig;
      renderMafiaVoteModal();
    }
  } else if (S.phase === 'mafia_night' && S.mafia) {
    const sig = JSON.stringify({
      p: S.phase, nd: S.mafia.nightDone, dr: S.mafia.detectiveResult,
      sp: spectator, r: S.me.mafiaRole,
    });
    if (sig !== mafiaModalSig || lockedKind !== 'mafia_night') {
      mafiaModalSig = sig;
      renderMafiaNightModal();
    }
  }

  // كشف كرت المافيا السري للاعب عند بداية اللعبة
  if (S.mode === 'mafia' && S.me?.mafiaRole && shownMafiaRole !== S.code && !['lobby', 'order'].includes(S.phase)) {
    shownMafiaRole = S.code;
    openMyMafiaCard();
  }

  // نتيجة تحقيق المحقق (تُعرض حتى لو كان المحقق آخر من نفّذ مهمته)
  const inspects = S.me?.mafiaInspects || [];
  if (inspects.length > shownMafiaInspectCount) {
    const latest = inspects[inspects.length - 1];
    shownMafiaInspectCount = inspects.length;
    if (S.phase !== 'mafia_night' && latest) {
      const dmc = mafiaCard(latest.role);
      modal(`<h3>🔍 نتيجة تحقيق المحقق</h3>
        <div class="mafia-role-hero">
          <img src="${dmc?.img || MAFIA_CARD_BACK}" alt="">
          <div class="rn">${esc(latest.targetName)} ← ${dmc?.name || latest.role}</div>
          <div class="rt">${latest.role === 'spy' ? '⚠️ هذا اللاعب جاسوس!' : '✅ هذا اللاعب ليس جاسوساً.'}</div>
        </div>
        <p class="hint" style="color:#a68f68">هذه النتيجة سرّية لك وحدك.</p>`);
    }
  }

  // إشعار خاص (فشل تنسيق الجاسوسين، أو نجاة بحماية الدكتور، إلخ)
  if (S.me?.mafiaPrivateMsg && S.me.mafiaPrivateMsg.at !== shownMafiaPrivate) {
    shownMafiaPrivate = S.me.mafiaPrivateMsg.at;
    const txt = S.me.mafiaPrivateMsg.text;
    toast(txt);
    modal(`<h3>🎭 إشعار سري</h3><p class="hint" style="font-size:15.5px;line-height:1.9;color:#f0d67a">${esc(txt)}</p>`);
  }

  // تقرير صباح المافيا (يشمل كروت كل من أُقصي في هذه الجلسة)
  if (S.mafiaReport && S.mafiaReport.at !== shownMafiaReport) {
    shownMafiaReport = S.mafiaReport.at;
    const rp = S.mafiaReport;
    const lines = [];
    const revealedPlayers = [];
    const pushRevealed = id => {
      if (!id || id === myId || revealedPlayers.some(x => x.id === id)) return;
      const pl = S.players.find(x => x.id === id);
      if (pl?.hand) revealedPlayers.push(pl);
    };
    if (rp.voteOutcome?.eliminatedName) {
      const rmc = mafiaCard(rp.voteOutcome.mafiaRole);
      lines.push(`🗳️ أُقصي <b>${esc(rp.voteOutcome.eliminatedName)}</b> بالتصويت — كان كرته: <b style="color:#f0d67a">${rmc?.name || rp.voteOutcome.mafiaRole}</b>`);
      pushRevealed(rp.voteOutcome.eliminatedId);
    } else if (rp.voteOutcome?.tied) {
      lines.push('⚖️ تعادلت الأصوات في التصويت — لم يُقصى أحد.');
    }
    const kills = (rp.nightOutcomes || []).filter(o => o.type === 'killed');
    if (kills.length) {
      for (const k of kills) {
        const kmc = mafiaCard(k.mafiaRole);
        const byTxt = k.role === 'spy' ? 'الجاسوس' : 'قناص الصالحين';
        lines.push(`💀 اغتال <b>${byTxt}</b> اللاعب <b>${esc(k.targetName)}</b> — كان كرته: <b style="color:#f0d67a">${kmc?.name || k.mafiaRole}</b>`);
        pushRevealed(k.targetId);
      }
    } else if (!rp.spiesDefeated) {
      lines.push('🌅 أشرق الصباح ولم يُقتل أحد خلال الليل!');
    }
    if (rp.spiesDefeated) {
      lines.push('<span style="color:#7fd99a">🎉 تم كشف وقتل الجاسوس! تستكمل اللعبة الآن بشكل طبيعي دون جلسات مافيا.</span>');
    }
    const revealedHTML = revealedPlayers.map(pl => {
      const pmc = mafiaCard(pl.mafiaRole);
      return `<div class="cat-h">بطاقات ${esc(pl.name)} المكشوفة (شُطبت من محضرك)</div>
        <div class="grid3">${pl.hand.map(c => cardHTML(c, 'known')).join('')}${
          pmc ? `<div class="card mafia-card"><img src="${pmc.img}" alt=""><div class="cn">🎭 ${pmc.name}</div></div>` : ''
        }</div>`;
    }).join('');
    if (lines.length && S.phase !== 'over') {
      modal(`<h3>🌅 نتائج جلسة المافيا (الجولة ${rp.round})</h3>
        <div style="font-size:14.5px;line-height:2;color:#f4e7c4;text-align:center">${lines.join('<br>')}</div>
        ${revealedHTML}`);
    }
  }

  // التوقع النهائي بعد كرت «قرّبت» — شاشة إجبارية لكل مطلوبٍ منه
  if (S.phase === 'final' && S.final?.mine) {
    const fr = S.final.round;
    const body = $('#m-body');
    const waitOpen = modalOpen && body.innerHTML.includes('سُجّل توقعك');
    const formOpen = modalOpen && body.innerHTML.includes('ac-go');

    if (S.final.done) {
      // سجّلتُ توقعي في هذه الجولة ⟵ شاشة الانتظار مع عدّاد حيّ
      finalSubmitted = fr;
      if (waitOpen) {
        const el = [...body.querySelectorAll('.hint')].find(x => /من\s+\d/.test(x.textContent));
        if (el) el.textContent = `${S.final.submitted} من ${S.final.total}`;
      } else if (!formOpen) { closeModal(true); showFinalWait(); }
    } else if (finalSubmitted !== fr) {
      // جولة جديدة (تعادل) أو أول مرة ⟵ افتح شاشة التوقع.
      // مهم: قد تكون شاشة الانتظار المُلزِمة مفتوحة من الجولة السابقة،
      // فنغلقها قسراً وإلا بقي اللاعب عالقاً فيها.
      if (!formOpen) {
        finalSubmitted = fr;          // امنع فتحها مرتين لنفس الجولة
        closeModal(true);
        modalQueue = [];              // لا تُزاحمها نوافذ قديمة
        deferModal(() => { finalSubmitted = null; openAccuse(); }, 150);
      }
    }
  }
  if (S.phase !== 'final' && modalLocked && lockedKind === 'final') closeModal(true);
  if (S.phase !== 'final') finalSubmitted = null;

  // فتح النوافذ تلقائياً
  if (canAsk && (lastPhase !== 'ask' || askDraftKey !== currentAskKey())) openAsk();
  // نافذة الإجابة: مرة واحدة فقط لكل سؤال — ولا تُفتح بعد أن أجبتَ
  if (S.phase === 'answer' && S.question?.answererId === myId && S.question.options
      && !S.question.answered) {
    const key = `${S.question.askedAt}|${myId}`;
    if (shownAnswerFor !== key && answeredFor !== key) {
      shownAnswerFor = key;
      openAnswer(S.question.options);
    }
  }
  if (S.phase !== 'answer') {
    shownAnswerFor = null;
    // انتهى طور الإجابة ⟵ حرّر شاشة الإجابة المُلزِمة إن بقيت مفتوحة
    if (modalLocked && lockedKind === 'answer') closeLocked();
  }
  // صار غيري هو المُجيب ⟵ أغلق شاشتي المُلزِمة
  if (S.phase === 'answer' && S.question?.answererId !== myId
      && modalLocked && lockedKind === 'answer') closeLocked();
  if (S.phase === 'notes' && lastPhase !== 'notes' && !spectator && !initial) {
    const q = S.question;
    if (!q?.answerCard && !q?.answerBy) toast('❗ لا يوجد إجابة');
    // تذكير لحامل الداية: هذه فرصتك لكشف الإجابة
    else if ((S.me.heldCards || []).includes('daya') && dayaReady())
      toast('👁️ معك كرت الداية — يمكنك كشف هذه الإجابة');
  }
  // الكرت الذي سحبتَه من صندوق المساعدة — يُعرض لك بصورته وقاعدته
  // ملاحظة: يجب أن تسبق كتلةَ «كُشفت لك بطاقة» كي يظهر كرت صطيف أولاً
  // ثم الكرت الذي كشفه لك، لا العكس.
  if (S.me.lastDrawn && S.me.lastDrawn.at !== shownDrawn) {
    shownDrawn = S.me.lastDrawn.at;
    const drawnKey = S.me.lastDrawn.key;
    const d = HELP_CARDS.find(h => h.key === drawnKey);
    if (d) {
      const held = (S.me.heldCards || []).includes(d.key);
      const ignored = S.me.lastDrawn.ignored;
      modal(`<h3>${ignored ? '⚖️ كرت مُهمَل' : '🎁 صندوق المساعدة'}</h3>
        <p class="hint">سحبتَ كرت <b style="color:#f0d67a">${d.name}</b></p>
        <div class="helpcard">
          ${d.img ? `<img src="${d.img}" alt="${d.name}">` : ''}
          <p>${d.text}</p>
        </div>
        <p class="hint" style="color:${ignored ? '#e88b7d' : '#9fd8ae'}">
          ${ignored
            ? '❌ أنت محكوم بالإعدام — يُكشف الكرت ويُهمَل.<br>لا ينقذك إلا كرت "العفو العام".'
            : (held ? '📌 الكرت محفوظ معك — استخدمه لاحقاً من بطاقاتك.'
                    : '✅ طُبّقت قاعدة الكرت.')}
          ${!ignored && S.turnPlayerId === myId && S.phase === 'roll' ? '<br>🎲 والآن ارمِ النرد مرة أخرى.' : ''}
        </p>`,
        // الصوت يُشغَّل لحظة ظهور هذه النافذة، وفي طابور كي لا يتداخل
        // مع صوت «كُشفت لك بطاقة» الذي يليه (حالة كرت صطيف).
        () => cardDrawnSound(drawnKey, ignored));
    }
  }

  // كرت «كشف الجاسوس»: يُكشف لصاحب الكرت وحده من يحمل كرت الجاسوس
  if (S.me.spyReveal && S.me.spyReveal.at !== shownSpyReveal) {
    shownSpyReveal = S.me.spyReveal.at;
    const spies = S.me.spyReveal.spies || [];
    const spyCard = mafiaCard('spy');
    const otherSpies = spies.filter(s => !s.isSelf);
    let msgHtml = '';
    if (!spies.length) {
      msgHtml = 'لا يوجد جاسوس حي حالياً — تم القضاء على جميع الجواسيس بالفعل.';
    } else if (spies.length === 1 && spies[0].isSelf) {
      msgHtml = 'أنت وحدك من يحمل كرت <b style="color:#ff8f80">الجاسوس</b>!';
    } else if (spies.some(s => s.isSelf)) {
      msgHtml = `أنت تحمل كرت الجاسوس، والجاسوس الآخر هو:<br><b style="color:#ff8f80;font-size:19px">${otherSpies.map(s => esc(s.name)).join(' و ')}</b>`;
    } else if (spies.length === 1) {
      msgHtml = `اللاعب الذي يحمل كرت الجاسوس هو:<br><b style="color:#ff8f80;font-size:19px">${esc(spies[0].name)}</b>`;
    } else {
      msgHtml = `اللاعبون الذين يحملون كرت الجاسوس هم:<br><b style="color:#ff8f80;font-size:18px">${spies.map(s => esc(s.name)).join(' و ')}</b>`;
    }
    modal(`<h3>🕵️ كشف الجاسوس</h3>
      <div class="mafia-role-hero">
        ${spyCard ? `<img src="${spyCard.img}" alt="${spyCard.name}">` : ''}
        <div class="rn" style="color:#ff8f80">${spies.length > 1 ? 'الجاسوسان' : 'الجاسوس'}</div>
      </div>
      <p class="hint" style="font-size:15.5px;line-height:1.9;color:#f4e7c4">${msgHtml}</p>
      <p class="hint" style="color:#9fd8ae;font-size:13px">هذه المعلومة سرّية لك وحدك — ويمكنك مراجعتها لاحقاً من بطاقة المافيا الخاصة بك.<br>تم إشعار بقية اللاعبين بأنك سحبت كرت «كشف الجاسوس».</p>`,
      () => playSound('reveal'));
  }

  // إشعار عام لبقية اللاعبين عند سحب كرت «كشف الجاسوس» (دون كشف هوية الجاسوس)
  if (S.spyRevealAlert && S.spyRevealAlert.at !== shownSpyRevealAlert) {
    shownSpyRevealAlert = S.spyRevealAlert.at;
    const sa = S.spyRevealAlert;
    if (sa.byId !== myId) {
      modal(`<h3>🕵️ كشف الجاسوس!</h3>
        <div class="helpcard">
          <img src="assets/help/kashf_jasous.png" alt="كشف الجاسوس">
          <p>سحب <b style="color:#f0d67a">${esc(sa.byName)}</b> كرت <b>«كشف الجاسوس»</b>، وكُشف له وحده من يحمل كرت الجاسوس!</p>
        </div>
        <p class="hint" style="color:#d8c9a4">لا يُكشف الجاسوس إلا لصاحب الكرت وحده.</p>`,
        () => playSound('helpbox'));
      toast(`🕵️ سحب ${sa.byName} كرت "كشف الجاسوس"!`);
    }
  }

  // إشعار: كُشفت لك بطاقة (إجابة، منو انتي، صطيف، الدرك، أبو الطيب…)
  if (S.me.notice && S.me.notice.at !== shownNotice) {
    shownNotice = S.me.notice.at;
    const nt = S.me.notice, it = item(nt.card);
    const fromTayeb = nt.via === 'أبو الطيب';
    if (it) modal(`<h3>${fromTayeb ? '🕵️ أبو الطيب كشف لك' : '🔍 كُشفت لك بطاقة'}</h3>
      ${fromTayeb ? `<p class="hint" style="color:#f0d67a">هذا أحد عناصر الجريمة الحقيقية!</p>` : ''}
      <div class="reveal">
        <img src="${it.img}" alt="${it.name}">
        <p class="who"><b style="color:#f0d67a">${it.name}</b><br>
        ${fromTayeb ? '<span style="color:#7fd99a">عنصر مؤكَّد من الجريمة</span>'
                    : `من <b>${nt.from}</b> · <span style="opacity:.75">${nt.via}</span>`}</p>
      </div>
      <p class="hint">${fromTayeb
        ? 'سُجِّل في محضرك. والآن عليك التصريح بتوقعك للجريمة.'
        : 'سُجِّلت في محضرك تلقائياً — لا يعرفها أحد سواك.'}</p>`,
      // مصدرها صطيف ⟵ في الطابور خلف صوت الكرت؛ غير ذلك ⟵ فوراً
      () => (nt.via === 'صطيف' ? playSoundQueued : playSound)('reveal'));
  }

  // إشعار خروج لاعب: كروته تُكشف للجميع (خروج المافيا يُعرض في تقرير الجلسة بدون تكرار)
  if (S.elimination && S.elimination.at !== shownElim) {
    shownElim = S.elimination.at;
    const e = S.elimination;
    const isMafiaElim = ['mafia_vote', 'mafia_spy', 'mafia_sniper'].includes(e.reason);
    if (e.id !== myId && !isMafiaElim) {
      const why = { accuse: 'توقّع خطأً وخرج من اللعبة',
                    satour: 'قُتل بكرت أبو ساطور',
                    revenge: 'مات في الثأر',
                    edam: 'نُفّذ فيه حكم الإعدام',
                    mafia_vote: 'أُقصي بتصويت المافيا',
                    mafia_spy: 'اغتاله الجاسوس في جلسة المافيا',
                    mafia_sniper: 'اغتاله قناص الصالحين' }[e.reason] || 'خرج من اللعبة';
      const emc = e.mafiaRole ? mafiaCard(e.mafiaRole) : null;
      modal(`<h3>🚪 خرج ${esc(e.name)}</h3>
        <p class="hint">${why} — وهذه بطاقاته، وقد شُطبت من محضرك تلقائياً:</p>
        <div class="grid3">${e.hand.map(c => cardHTML(c, 'known')).join('')}${
          emc ? `<div class="card mafia-card"><img src="${emc.img}" alt=""><div class="cn">🎭 ${emc.name}</div></div>` : ''
        }</div>
        <p class="hint" style="color:#9fd8ae">استبعِد هذه البطاقات من الجريمة.</p>`);
    }
  }

  // إشعار نقل الجثة لجميع اللاعبين
  if (S.bodyMoved && S.bodyMoved.at !== shownBodyMoved) {
    triggerBodyMovedAlert(S.bodyMoved);
  }

  // نتيجة الممر المختصر
  if (S.me.lastYellow && S.me.lastYellow.at !== shownYellow) {
    shownYellow = S.me.lastYellow.at;
    const y = S.me.lastYellow;
    modal(`<h3>${y.hit ? '✅ عبرت الممر!' : '❌ لم تعبر'}</h3>
      <p class="hint">اخترت <b style="color:#f0d67a">${y.picks.join(' و ')}</b>
      · جاء النرد <b style="color:#f0d67a">${y.roll}</b></p>
      <div class="dice-row"><div class="die">${y.roll}</div></div>
      <p class="hint">${y.hit ? 'انتقلت إلى الطريق الترابي.'
        : 'فرصة العبور 2 من 6 — حاول مرة أخرى لاحقاً.'}</p>`);
  }

  if (spectator && !spectatorShown) {
    spectatorShown = true;
    modal(`<h3>${S.me.status === 'dead' ? 'قُتلت!' : 'خرجتَ من اللعبة'}</h3>
      <p class="hint">${S.me.status === 'dead'
        ? 'تم قتلك وخروجك من اللعبة وكُشفت بطاقاتك لبقية اللاعبين.'
        : 'توقعك كان خاطئاً، وكُشفت بطاقاتك لبقية اللاعبين.'}<br><br>
      أنت الآن <b style="color:#f0d67a">متفرّج</b> — يمكنك متابعة اللعبة
      والاطلاع على محضرك، لكن لا دور لك.</p>
      <div class="cat-h">بطاقاتك المكشوفة</div>
      <div class="grid3">${(S.me.hand || []).map(c => cardHTML(c)).join('')}</div>`);
  }

  if (S.me.mustAccuse && !mustAccuseShown) {
    mustAccuseShown = true;
    // ضمانة: إن لم تُعرض نافذة الكشف بعد، اعرضها الآن قبل شاشة التصريح
    const nt = S.me.notice;
    if (nt && nt.via === 'أبو الطيب' && nt.at !== shownNotice) {
      shownNotice = nt.at;
      const it = item(nt.card);
      if (it) modal(`<h3>🕵️ أبو الطيب كشف لك</h3>
        <p class="hint" style="color:#f0d67a">هذا أحد عناصر الجريمة الحقيقية!</p>
        <div class="reveal"><img src="${it.img}" alt="${it.name}">
        <p class="who"><b style="color:#f0d67a">${it.name}</b><br>
        <span style="color:#7fd99a">عنصر مؤكَّد من الجريمة</span></p></div>
        <p class="hint">سُجِّل في محضرك. والآن عليك التصريح بتوقعك للجريمة.</p>`);
    }
    toast('أبو الطيب كشف لك — عليك التصريح بتوقعك الآن');
    // انتظر إغلاق نافذة الكشف أولاً كي يقرأ اللاعب العنصر المكشوف
    const waitThenAccuse = () => {
      if (!S?.me?.mustAccuse) return;
      if (modalOpen || modalQueue.length) return deferModal(waitThenAccuse, 400);
      openAccuse();
    };
    deferModal(waitThenAccuse, 600);
  }
  if (!S.me.mustAccuse) mustAccuseShown = false;

  if (S.pending && JSON.stringify(S.pending) !== shownPending) {
    shownPending = JSON.stringify(S.pending);
    // حرّر المبارزة السابقة قبل فتح قرار الثأر، لا بعده؛ وإلا أغلقنا
    // قرار الثأر نفسه عند استئناف الغرفة أو وصول تحديث غير متعلق به.
    if (S.pending.type !== 'roll_off' && modalLocked && lockedKind === 'pending') closeLocked();
    // مبارزة النرد: أعد رسم النافذة بدل فتح واحدة جديدة فوقها
    if (S.pending.type === 'roll_off' && modalOpen) { modalOpen = false; modalLocked = false; lockedKind = null; }
    openPending(S.pending);
  }
  if (!S.pending) {
    shownPending = null; teleportMode = false;
    // انتهت المبارزة/الإجراء ⟵ أغلق نافذة الإجراء المُلزِمة وحدها
    if (modalLocked && lockedKind === 'pending') closeLocked();
  }

  // آخر أحداث السجل كـ toast
  if (S.log.length && lastLogLen && S.log.length > lastLogLen) {
    const l = S.log[S.log.length - 1];
    if (/سحب كرت|عفو|قُتل|كشف الجريمة|نُقلت|أُقصي|اغتال|فاز/.test(l.text)) toast(l.text);
  }
  lastLogLen = S.log.length;

  if (S.phase === 'over' && lastPhase !== 'over') {
    const w = S.players.find(p => p.id === S.winner);
    const fs = S.finalScores;
    const table = fs && fs.length
      ? `<div class="cat-h">نتائج التوقع النهائي</div>
         <table class="fscore">${[...fs].sort((a, b) => b.score - a.score).map(r => {
            const gsn = r.guess
              ? [r.guess.character, r.guess.weapon, r.guess.place]
                  .map(c => item(c)?.name || '—').join(' · ')
              : 'لم يتوقّع';
            return `<tr${r.name === w?.name ? ' class="win"' : ''}>
              <td class="nm">${esc(r.name)}</td>
              <td class="sc">${r.score}/3</td>
              <td class="gs">${esc(gsn)}</td></tr>`;
          }).join('')}</table>`
      : '';
    const mafiaHeadline = S.mafiaWin
      ? (() => {
          const spyNames = (S.mafiaWinners || [S.winner])
            .map(id => esc(S.players.find(p => p.id === id)?.name || '—')).join(' و ');
          return `<p style="text-align:center;font-size:20px;color:#f0d67a">🎭 فاز ${spyNames} (${(S.mafiaWinners?.length || 1) > 1 ? 'الجاسوسان' : 'الجاسوس'})!</p>`;
        })()
      : `<p style="text-align:center;font-size:20px;color:#f0d67a">🏆 ${esc(w?.name || '—')} هو زعيم الحارة!</p>`;
    const mafiaRolesSummary = S.mode === 'mafia'
      ? `<div class="cat-h">أدوار المافيا</div>
         <div class="mafia-inspect-list">${S.players.map(p =>
           `• <b>${esc(p.name)}</b>: <span style="color:#f0d67a">${mafiaCard(p.mafiaRole)?.name || '—'}</span>`
         ).join('<br>')}</div>`
      : '';
    modal(`<h3>انتهت اللعبة</h3>
      ${mafiaHeadline}
      <div class="cat-h">الجريمة كانت</div>
      <div class="grid3">${S.solution ? [S.solution.character, S.solution.weapon, S.solution.place].map(c => cardHTML(c)).join('') : ''}</div>
      ${mafiaRolesSummary}
      ${table}
      <button class="btn" id="btn-again">لعبة جديدة</button>`,
      () => { $('#btn-again').onclick = leaveToHome; });
  }
  lastPhase = S.phase;
}
