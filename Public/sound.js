// ============================================================
//  نظام المؤثرات الصوتية — زعيم الحارة
//  ------------------------------------------------------------
//  لإضافة صوت: ضع الملف في  public/assets/sounds/
//  باسم الحدث المطلوب، بأي صيغة من: mp3 / ogg / wav / m4a
//  مثال:  public/assets/sounds/dice.mp3
//
//  لا يلزم تعديل هذا الملف إطلاقاً. أي صوت غير موجود يُتجاهل بصمت.
//  قائمة الأحداث كاملة في ملف: كيف-أضيف-أصوات.md
// ============================================================

/** كل أحداث اللعبة التي يمكن ربط صوت بها */
export const SOUND_EVENTS = {
  // — عام —
  click:      'ضغط زر',
  modal:      'فتح نافذة',
  toast:      'تنبيه سريع',
  // — بداية اللعبة —
  gamestart:  'بداية اللعبة',
  myturn:     'حان دورك',
  // — الحركة —
  dice:       'رمي النرد',
  move:       'تحرّك على الخريطة',
  tunnel:     'دخول السرداب',
  // — الأسئلة —
  ask:        'طرح سؤال',
  answer:     'كشف كرت للسائل',
  noanswer:   'لا يوجد إجابة',
  reveal:     'كُشفت لك بطاقة',
  // — كروت المساعدة —
  helpbox:    'صندوق المساعدة',
  cardgood:   'كرت في صالحك',
  cardbad:    'كرت ضدك (إعدام/مؤبد/فراري)',
  // — كروت لها صوتها الخاص —
  card_mino_inte:  'كرت منو انتي',
  card_abo_diab:   'كرت أبو دياب',
  card_abo_tayeb:  'كرت أبو الطيب',
  card_qarrabat:   'كرت قرّبت',
  card_stayf:      'كرت صطيف',
  card_afw:        'كرت العفو العام',
  card_naql_jutha: 'كرت نقل الجثة',
  card_abo_satour: 'كرت أبو ساطور — اختيار الضحية',
  revenge:         'اختيار الثأر',
  // — المبارزات —
  duel:       'بدء مبارزة نرد',
  duelwin:    'تشابه النردان',
  duellose:   'اختلف النردان',
  death:      'مقتل لاعب',
  // — النهاية —
  accuse:     'إعلان التهمة',
  wrong:      'توقع خاطئ — خروج',
  win:        'الفوز بلقب زعيم الحارة',
};

const BASE = 'assets/sounds/';

const KNOWN_FILES = {
  ask: 'Ask.mp3',
  accuse: 'accuse.mp3',
  answer: 'answer.mp3',
  card_abo_diab: 'card_abo_diab.mp3',
  card_abo_satour: 'card_abo_satour.mp3',
  card_abo_tayeb: 'card_abo_tayeb.mp3',
  card_afw: 'card_afw.mp3',
  card_mino_inte: 'card_mino_inte.mp3',
  card_naql_jutha: 'card_naql_jutha.mp3',
  card_qarrabat: 'card_qarrabat.mp3',
  card_stayf: 'card_stayf.mp3',
  cardbad: 'cardbad.mp3',
  cardgood: 'cardgood.mp3',
  click: 'click.mp3',
  death: 'death.mp3',
  dice: 'dice.mp3',
  duel: 'duel.mp3',
  duellose: 'duellose.mp3',
  duelwin: 'duelwin.mp3',
  gamestart: 'gamestart.mp3',
  helpbox: 'helpbox.mp3',
  modal: 'modal.mp3',
  move: 'move.mp3',
  myturn: 'myturn.mp3',
  noanswer: 'noanswer.mp3',
  revenge: 'revenge.mp3',
  toast: 'toast.mp3',
  win: 'win.mp3',
  wrong: 'wrong.mp3',
};

const state = {
  on: localStorage.getItem('zh_sound') !== 'off',
  vol: Number(localStorage.getItem('zh_vol') ?? 0.7),
  cache: {},      // اسم الحدث → عنصر Audio جاهز
  unlocked: false,
};

function getOrCreateAudio(name) {
  if (state.cache[name] !== undefined) return state.cache[name];
  const filename = KNOWN_FILES[name] || `${name}.mp3`;
  try {
    const a = new Audio(`${BASE}${filename}`);
    a.preload = 'auto';
    a.autoplay = false;
    state.cache[name] = a;
    return a;
  } catch {
    state.cache[name] = null;
    return null;
  }
}

/** يجهّز عناصر الصوت في الخلفية فوراً وبلا تعطيل لتحميل الصفحة */
export function preloadSounds() {
  for (const name of Object.keys(SOUND_EVENTS)) {
    getOrCreateAudio(name);
  }
}

// الأصوات الجارية والطابور يخصّان الأحداث الحالية فقط؛ يُلغيان عند مغادرة الغرفة.
const activeSounds = new Map();
let chain = Promise.resolve();
let queueGeneration = 0;
const GAP = 110;

function startSound(name, volume, onFinish) {
  if (!state.on || !state.unlocked) { onFinish?.(); return; }
  const src = getOrCreateAudio(name);
  if (!src) { onFinish?.(); return; }
  let a, timer, done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    activeSounds.delete(a);
    a?.removeEventListener('ended', finish);
    a?.removeEventListener('error', finish);
    onFinish?.();
  };
  try {
    a = src.cloneNode();
    a.volume = Math.max(0, Math.min(1, state.vol * volume));
    activeSounds.set(a, finish);
    a.addEventListener('ended', finish, { once: true });
    a.addEventListener('error', finish, { once: true });
    if (onFinish) {
      // حماية طابور صطيف من ملف مفقود أو حدث انتهاء لم يصل.
      const ms = Number.isFinite(src.duration) && src.duration > 0
        ? src.duration * 1000 + 400 : 6000;
      timer = setTimeout(finish, ms);
    }
    const pr = a.play();
    if (pr?.catch) pr.catch(finish);
  } catch { finish(); }
}

/** يشغّل صوت حدث جديد فقط — لا نخزّن أحداثاً سبقت أول تفاعل لإعادتها لاحقاً. */
export function playSound(name, { volume = 1 } = {}) {
  startSound(name, volume);
}

/** طابور صطيف: صوت الكرت ثم البطاقة المكشوفة، دون تأخير بقية المؤثرات. */
export function playSoundQueued(name, { volume = 1 } = {}) {
  if (!state.on || !state.unlocked) return Promise.resolve();
  const generation = queueGeneration;
  chain = chain.then(() => {
    if (!state.on || !state.unlocked || generation !== queueGeneration) return;
    return new Promise(resolve => {
      startSound(name, volume, () => setTimeout(resolve, GAP));
    });
  });
  return chain;
}

/** إيقاف الأصوات الحالية وإلغاء ما تبقّى في الطابور، دون تغيير تفضيل الصوت. */
export function stopSounds() {
  queueGeneration++;
  chain = Promise.resolve();
  for (const [a, finish] of activeSounds) {
    try { a.pause(); a.currentTime = 0; } catch { /* تجاهل */ }
    finish();
  }
}

export const soundOn    = () => state.on;
export const soundVol   = () => state.vol;

export function setSoundOn(v) {
  state.on = !!v;
  localStorage.setItem('zh_sound', state.on ? 'on' : 'off');
  if (!state.on) stopSounds();
}

export function setSoundVol(v) {
  state.vol = Math.max(0, Math.min(1, Number(v) || 0));
  localStorage.setItem('zh_vol', String(state.vol));
}

/** أي الأحداث لها ملف صوتي فعلاً — لأجل نافذة الإعدادات */
export function soundStatus() {
  return Object.entries(SOUND_EVENTS).map(([key, label]) => ({
    key, label, has: !!state.cache[key],
  }));
}

/** السماح بالمؤثرات بعد أول تفاعل، دون تشغيل أي ملف لمجرد تهيئته. */
export function unlockAudio() {
  // لا نستعمل play() على ملفات الأحداث هنا، حتى بمستوى صوت صفر:
  // بعض الهواتف تتجاهل volume فتشغّل جميع الملفات بصوت مسموع.
  // أول play() يكون لحدث حقيقي (مثل نقرة الزر) بعد تفاعل المستخدم.
  state.unlocked = true;
}
