// ============================================================
//  محرك اللعبة — كل المنطق على السيرفر (server-authoritative)
//  العميل لا يعرف أبداً كروت الآخرين ولا حل الجريمة
// ============================================================
import { CHARACTERS, WEAPONS, PLACES, HELP_CARDS, MAFIA_CARDS } from './data.js';
import * as M from './map.js';

const rnd = n => Math.floor(Math.random() * n);
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1);[a[i], a[j]] = [a[j], a[i]]; } return a; };
export const die = () => 1 + rnd(6);
export const parity = n => (n % 2 === 0 ? 'even' : 'odd');

export const PHASE = {
  LOBBY: 'lobby', ORDER: 'order', ROLL: 'roll', MOVE: 'move',
  HELP: 'help', ASK: 'ask', ANSWER: ' answer'.trim(), NOTES: 'notes',
  ACCUSE: 'accuse', OVER: 'over',
  FINAL: 'final',        // توقع نهائي جماعي بعد كرت «قرّبت»
  MAFIA_VOTE: 'mafia_vote',
  MAFIA_NIGHT: 'mafia_night',
};

export const mafiaRoleName = r => MAFIA_CARDS.find(c => c.key === r)?.name || r;
export const aliveSpies = g => alive(g).filter(p => p.mafiaRole === 'spy');
export const aliveNonSpies = g => alive(g).filter(p => p.mafiaRole !== 'spy');

// عضاوات الحارة: من يحمل إحدى هذه الشخصيات هو وحده المخوّل بالتصويت
// في كرت «قرّبت». (معتز · الزعيم ابو صالح · العقيد ابو شهاب ·
//  ابو عصام · مأمون بيك · ابو حاتم)
export const COUNCIL_CHARS = ['c02', 'c09', 'c10', 'c08', 'c01', 'c05'];

/** لاعبو المجلس الأحياء — أصحاب بطاقات العضاوات */
export const councilOf = g =>
  alive(g).filter(p => p.hand.some(c => COUNCIL_CHARS.includes(c)));

export function buildHelpDeck(mode = 'classic') {
  const deck = [];
  for (const c of HELP_CARDS) {
    if (c.mafiaOnly && mode !== 'mafia') continue;
    for (let i = 0; i < c.copies; i++) deck.push(c.key);
  }
  return shuffle(deck);
}

export function normalizeMafiaStartRound(val) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(10, n);
}

export function createGame(roomCode, mode = 'classic', opts = {}) {
  return {
    code: roomCode,
    mode: mode === 'mafia' ? 'mafia' : 'classic',
    mafiaStartRound: normalizeMafiaStartRound(opts?.mafiaStartRound),
    phase: PHASE.LOBBY, players: [], order: [], turnIdx: 0, round: 1,
    solution: null, extras: [], helpDeck: [], helpDiscard: [],
    dice: null, moveBudget: 0, movedThisTurn: false, helpUsedThisTurn: false,
    pending: null,   // إجراء يحتاج إدخال من لاعب
    question: null,  // السؤال الجاري
    mafia: null, mafiaResolved: false, mafiaWin: false, mafiaWinners: null, mafiaReport: null,
    spyRevealAlert: null,
    log: [], winner: null, createdAt: Date.now(),
  };
}

export function setGameMode(g, pid, mode) {
  if (g.phase !== PHASE.LOBBY) return { err: 'لا يمكن تغيير الطور بعد بدء اللعبة' };
  const p = g.players.find(x => x.id === pid);
  if (!p?.isHost) return { err: 'المضيف فقط يغيّر الطور' };
  g.mode = mode === 'mafia' ? 'mafia' : 'classic';
  return { ok: true, mode: g.mode };
}

export function setMafiaStartRound(g, pid, rounds) {
  if (g.phase !== PHASE.LOBBY) return { err: 'لا يمكن تغيير إعدادات المافيا بعد بدء اللعبة' };
  const p = g.players.find(x => x.id === pid);
  if (!p?.isHost) return { err: 'المضيف فقط يغيّر إعدادات اللعبة' };
  const n = Math.floor(Number(rounds));
  if (!Number.isFinite(n) || n < 1 || n > 10) return { err: 'اختر عدداً بين 1 و 10 جولات' };
  g.mafiaStartRound = n;
  return { ok: true, mafiaStartRound: g.mafiaStartRound };
}

// كل فئة فيها 10 بطاقات، تُسحب منها واحدة للجريمة ⟶ 9 بطاقات للتوزيع
// وبما أن كل لاعب يأخذ بطاقة واحدة من كل فئة، فالحد الأقصى 9 لاعبين
export const MAX_PLAYERS = 9;

export function addPlayer(g, id, name) {
  if (g.players.length >= MAX_PLAYERS) return { err: `الغرفة ممتلئة (${MAX_PLAYERS} لاعبين كحد أقصى)` };
  if (g.phase !== PHASE.LOBBY) return { err: 'اللعبة بدأت بالفعل' };
  const p = {
    id, name, hand: [], pos: M.START, connected: true,
    seat: g.seatSeq = (g.seatSeq || 0) + 1,   // ترتيب الدخول — ثابت للجميع
    isHost: g.players.length === 0, notes: {}, heldCards: [],
    status: 'active',      // active | farari | muabbad | edam | dead | out
    statusUntil: 0, doubleSteps: 0, blockedAccuse: 0,
    orderRoll: null, seen: [], notesReady: false, revealed: false,
    mafiaRole: null, mafiaInspects: [], mafiaPrivateMsg: null,
    spyReveal: null, spyReveals: [],
  };
  g.players.push(p);
  return { player: p };
}

export function dealMafiaRoles(g) {
  const n = g.players.length;
  const indices = shuffle(g.players.map((_, i) => i));
  const guaranteedSpyIdx = indices[0];
  const restIndices = indices.slice(1);

  const pool = [];
  for (let i = 0; i < n; i++) pool.push('citizen');
  pool.push('doctor', 'detective', 'sniper');
  if (n > 5) pool.push('spy'); // أكثر من 5 لاعبين ⟵ كرت جاسوس ثانٍ ضمن القرعة العشوائية

  const drawnPool = shuffle(pool);
  g.players.forEach(p => {
    p.mafiaRole = null;
    p.mafiaInspects = [];
    p.mafiaPrivateMsg = null;
    p.spyReveal = null;
    p.spyReveals = [];
  });
  g.players[guaranteedSpyIdx].mafiaRole = 'spy';
  restIndices.forEach((pIdx, k) => {
    g.players[pIdx].mafiaRole = drawnPool[k];
  });
  g.mafia = null;
  g.mafiaResolved = false;
  g.mafiaWin = false;
  g.mafiaWinners = null;
  g.mafiaReport = null;
  g.spyRevealAlert = null;
}

export function startGame(g) {
  if (g.players.length < 3) return { err: 'يلزم 3 لاعبين على الأقل (المصمم يوصي بـ 4-9)' };
  const sol = {
    character: CHARACTERS[rnd(CHARACTERS.length)].id,
    weapon: WEAPONS[rnd(WEAPONS.length)].id,
    place: PLACES[rnd(PLACES.length)].id,
  };
  g.solution = sol;

  // كل لاعب يأخذ بطاقة واحدة من كل فئة (شخصية + سلاح + مكان) = 3 بطاقات بالضبط
  const n = g.players.length;
  const pools = {
    character: shuffle(CHARACTERS.filter(c => c.id !== sol.character).map(c => c.id)),
    weapon:    shuffle(WEAPONS.filter(w => w.id !== sol.weapon).map(w => w.id)),
    place:     shuffle(PLACES.filter(p => p.id !== sol.place).map(p => p.id)),
  };
  g.players.forEach((p, i) => {
    p.hand = [pools.character[i], pools.weapon[i], pools.place[i]];
  });
  // بقية بطاقات كل فئة تُكشف للجميع ليشطبوها من المحضر
  g.extras = [...pools.character.slice(n), ...pools.weapon.slice(n), ...pools.place.slice(n)];
  g.helpDeck = buildHelpDeck(g.mode);
  if (g.mode === 'mafia') dealMafiaRoles(g);
  g.phase = PHASE.ORDER;
  g.players.forEach(p => { p.orderRoll = null; p.pos = M.START; });
  log(g, g.mode === 'mafia'
    ? '🎭 بدأت لعبة مافيا زعيم الحارة — ارموا النرد لتحديد من يبدأ.'
    : 'بدأت اللعبة — ارموا النرد لتحديد من يبدأ.');
  return { ok: true };
}

export function log(g, text) {
  g.log.push({ t: Date.now(), text });
  if (g.log.length > 120) g.log.shift();
}

/** سجل الأسئلة والأجوبة فقط — هو ما يُعرض في نافذة «السجل» */
export function logQA(g, text) {
  (g.qaLog ||= []).push({ t: Date.now(), text });
  if (g.qaLog.length > 60) g.qaLog.shift();
  log(g, text);   // يبقى في السجل الداخلي لأغراض التنبيهات
}

export const cur = g => g.players.find(p => p.id === g.order[g.turnIdx]);
export const alive = g => g.players.filter(p => p.status !== 'dead' && p.status !== 'out');

export function rollForOrder(g, pid) {
  const p = g.players.find(x => x.id === pid);
  if (!p || p.orderRoll !== null || g.phase !== PHASE.ORDER) return;
  const d = [die(), die()];
  p.orderRoll = d[0] + d[1];
  log(g, `${p.name} رمى ${d[0]}+${d[1]} = ${p.orderRoll}`);
  if (g.players.every(x => x.orderRoll !== null)) {
    // ترتيب تنازلي حسب الرمية، ثم عكس عقارب الساعة = ترتيب الجلوس
    const sorted = [...g.players].sort((a, b) => b.orderRoll - a.orderRoll);
    const startId = sorted[0].id;
    const seat = g.players.map(x => x.id);
    const i0 = seat.indexOf(startId);
    g.order = [...seat.slice(i0), ...seat.slice(0, i0)];
    g.turnIdx = 0; g.phase = PHASE.ROLL;
    log(g, `${sorted[0].name} يبدأ اللعب كـ"المستجوب".`);
  }
}

// ---------------- الدور ----------------
/** يطبّق نتيجة رمية نرد على الدور الحالي (المنطق المشترك للرمي العادي واليدوي) */
function applyDice(g, p, d) {
  g.dice = d;
  let steps = d[0] + d[1];
  if (p.doubleSteps > 0) steps *= 2;
  g.moveBudget = steps;
  g.phase = PHASE.MOVE;
  log(g, `${p.name} رمى ${d[0]} و ${d[1]} — ${steps} خطوة.`);

  // حماية: الفراري يجب أن يكون دائماً على الطريق الترابي كي لا يعلق بلا وجهة
  if (p.status === 'farari' && !M.DIRT.has(p.pos)) {
    p.pos = M.nearestDirtCell(p.pos);
  }

  // لا وجهات متاحة (مثلاً فراري محاصر) → أنهِ الدور بدل تجميد اللعبة
  if (M.reachable(p.pos, steps, p.status === 'farari').size === 0) {
    log(g, `${p.name} لا يملك وجهة متاحة — انتهى دوره.`);
    endTurn(g);
    return { ok: true, dice: d, steps, stuck: true };
  }
  return { ok: true, dice: d, steps };
}

export function rollDice(g, pid) {
  if (g.phase === PHASE.FINAL) return { err: 'التوقع النهائي جارٍ' };
  const p = cur(g);
  if (!p || p.id !== pid || g.phase !== PHASE.ROLL) return { err: 'ليس دورك' };
  if (p.status === 'muabbad') return { err: 'أنت محكوم بالمؤبد — لا يمكنك التنقل' };
  return applyDice(g, p, [die(), die()]);
}

export function movePlayer(g, pid, to) {
  const p = cur(g);
  if (!p || p.id !== pid || g.phase !== PHASE.MOVE) return { err: 'ليس دورك' };
  if (!M.isCell(to)) return { err: 'وجهة غير صالحة' };

  // (١) البقاء في المكان: يُعامل كأنه وصل إليه من جديد
  if (to === p.pos) {
    log(g, `${p.name} بقي في مكانه.`);
    return arriveAt(g, p, { stayed: true });
  }

  const dirtOnly = p.status === 'farari';
  const reach = M.reachable(p.pos, g.moveBudget, dirtOnly);
  if (!reach.has(to)) return { err: 'وجهة غير صالحة' };

  const used = reach.get(to);            // الخطوات المستهلكة فعلياً
  p.pos = to;
  g.moveBudget = Math.max(0, g.moveBudget - used);
  log(g, `${p.name} تحرّك.`);
  return arriveAt(g, p);
}

/** ما يحدث عند الوصول إلى خلية: سرداب، بوابة صفراء، صندوق، باب مكان */
function arriveAt(g, p, opt = {}) {
  // (٣) السرداب: النقل تمّ ضمن حساب الخطوات، فيبقى الرصيد للمتابعة
  const ex = M.tunnelExit(p.pos);
  if (ex !== null && !opt.stayed) {
    // البحث نقلَه أصلاً؛ هذه الحالة للاحتياط فقط
  }

  // (٢) السهم الأصفر: بوابة لا تُعبر إلا بشرط النرد
  if (M.YELLOW.includes(p.pos) && !g.yellowUsedThisTurn) {
    g.yellowUsedThisTurn = true;
    g.pending = { type: 'yellow', playerId: p.id };
    g.phase = PHASE.HELP;
    return { ok: true, yellow: true };
  }

  // صندوق مساعدة: يسحب كرتاً في كل وقفة
  if (M.HELP_BOXES.includes(p.pos)) {
    const extraRoll = !g.helpUsedThisTurn;
    g.helpUsedThisTurn = true;
    g.grantExtraRoll = extraRoll;
    drawHelp(g, p);
    return { ok: true, drewHelp: true };
  }

  // دخول مكان → السؤال
  if (M.DOORS.has(p.pos)) {
    g.phase = PHASE.ASK;
    g.question = { askerId: p.id, place: M.DOORS.get(p.pos), character: null, weapon: null };
    return { ok: true, canAsk: true };
  }

  // بقيت خطوات؟ تابع التحرك
  if (g.moveBudget > 0 && !opt.stayed) {
    const more = M.reachable(p.pos, g.moveBudget, p.status === 'farari');
    if (more.size) { g.phase = PHASE.MOVE; return { ok: true, more: true }; }
  }

  endTurn(g);
  return { ok: true };
}

// ---------------- استخدام كرت محتفَظ به ----------------
export function useHeld(g, pid, cardKey, payload = {}) {
  const p = g.players.find(x => x.id === pid);
  if (!p) return { err: 'لاعب غير موجود' };
  const idx = p.heldCards.indexOf(cardKey);
  if (idx < 0) return { err: 'لا تملك هذا الكرت' };
  if (g.pending) return { err: 'أنهِ الإجراء الحالي أولاً' };

  if (cardKey === 'nazmiyya') {
    const t = g.players.find(x => x.id === payload.targetId);
    if (!t || t.id === pid) return { err: 'اختر لاعباً آخر' };
    t.blockedAccuse = g.round + 1;
    p.heldCards.splice(idx, 1);
    log(g, `نظمية: حُجب "كشف الجريمة" عن ${t.name} لجولة كاملة.`);
    return { ok: true };
  }

  if (cardKey === 'daya') {
    const q = g.question;
    if (!q || !q.answer) return { err: 'لا توجد إجابة مكشوفة الآن' };
    if (q.askerId === pid) return { err: 'أنت السائل — رأيت الإجابة أصلاً' };
    if (q.answer.by === pid) return { err: 'أنت من كشف هذا الكرت' };
    const by = g.players.find(x => x.id === q.answer.by);
    reveal(g, p, q.answer.card, by?.name || '—', 'الداية');
    p.heldCards.splice(idx, 1);            // يُهمل الكرت بعد الاستعمال
    p.dayaUntilTurn = null;
    g.helpDiscard.push('daya');
    log(g, `${p.name} استعمل كرت الداية وكشف الإجابة لنفسه.`);
    return { ok: true };
  }

  if (cardKey === 'abo_tayeb') {
    // يجب أن يكون دورك وأن تكون واقفاً عند أبو الطيب
    if (cur(g)?.id !== pid) return { err: 'استخدمه في دورك' };
    if (p.pos !== M.ABO_TAYEB) return { err: 'يجب الوقوف عند أبو الطيب أولاً' };
    const cat = payload.category;
    if (!['character', 'weapon', 'place'].includes(cat)) return { err: 'اختر فئة' };
    reveal(g, p, g.solution[cat], 'أبو الطيب', 'أبو الطيب');
    p.heldCards.splice(idx, 1);
    p.mustAccuse = true;   // عليه التصريح بتوقعه فوراً
    log(g, `${p.name} التقى أبو الطيب — وعليه الآن أن يصرّح بتوقعه للجريمة.`);
    return { ok: true, mustAccuse: true };
  }

  return { err: 'هذا الكرت يُطبَّق تلقائياً' };
}

export function skipToQuestion(g, pid) {
  // بعد سحب كرت مساعدة: يرمي النرد مرة أخرى
  const p = cur(g);
  if (!p || p.id !== pid) return { err: 'ليس دورك' };
  g.phase = PHASE.ROLL;
  return { ok: true };
}

// ---------------- كروت المساعدة ----------------
export function drawHelp(g, p) {
  // (٢) لا يُسحب نسخة أخرى من كرت مساعدة محفوظ مع اللاعب ما دام يملكه.
  // إذا ظهرت نسخة محفوظة في السحب، تُبعد جانباً ويُسحب كرت آخر — مع
  // حماية من الدوران غير المتناهي إذا كانت كل المتبقّي نسخاً محفوظة.
  const heldKeys = new Set(p.heldCards.filter(k => HELP_CARDS.find(c => c.key === k)?.hold));
  let keyc = null, guard = 0;
  while (guard++ < 200) {
    if (!g.helpDeck.length) {
      if (!g.helpDiscard.length) break;
      g.helpDeck = shuffle(g.helpDiscard.splice(0));
    }
    const k = g.helpDeck.pop();
    if (heldKeys.has(k)) {
      g.helpDiscard.push(k);
      log(g, `${p.name} لم يسحب نسخة من كرت مساعدة محفوظ معه — أُبعدت من السحب.`);
      continue;
    }
    keyc = k;
    break;
  }

  // حالة نادرة جداً: كل ما تبقّى نسخ محفوظة. أعِد المزج كي لا تتعطل اللعبة.
  if (!keyc) {
    const all = [...g.helpDeck, ...g.helpDiscard];
    if (all.length) {
      g.helpDeck = shuffle(all);
      g.helpDiscard = [];
      keyc = g.helpDeck.pop();
    }
    log(g, '⚠️ لا توجد كروت مساعدة أخرى — أُعيد مزجها.');
  }

  const def = HELP_CARDS.find(c => c.key === keyc);
  if (!def) {
    // احتياط نظري: لا توجد بطاقات إطلاقاً — أكمل الدور بأمان.
    log(g, `⚠️ ${p.name} لم يجد أي كرت في صندوق المساعدة.`);
    afterHelp(g);
    return null;
  }
  log(g, `${p.name} سحب كرت "${def.name}".`);

  // المحكوم بالإعدام: يُكشف الكرت ويُهمل — ولا يُطبَّق إلا "العفو العام"
  if (p.status === 'edam' && def.key !== 'afw') {
    p.lastDrawn = { key: def.key, at: Date.now(), ignored: true };
    log(g, `⚖️ ${p.name} محكوم بالإعدام — أُهمل الكرت ولم يُطبَّق.`);
    g.helpDiscard.push(def.key);
    return def;
  }

  p.lastDrawn = { key: def.key, at: Date.now() };
  applyHelp(g, p, def);
  return def;
}

function applyHelp(g, p, def) {
  const others = alive(g).filter(x => x.id !== p.id);
  switch (def.key) {
    case 'nams':
      g.pending = { type: 'teleport', playerId: p.id, card: def.key }; g.phase = PHASE.HELP; return;
    case 'mino_inte':
      g.pending = { type: 'pick_player', playerId: p.id, card: def.key, targets: others.map(o => o.id) }; g.phase = PHASE.HELP; return;
    case 'farari':
      p.status = 'farari'; p.statusUntil = g.round + 2;
      p.pos = M.nearestDirtHelpBox(p.pos);
      log(g, `${p.name} أصبح فرارياً — لن يتنقل إلا في الطريق الترابي لجولتين.`);
      break;
    case 'muabbad':
      p.status = 'muabbad'; log(g, `${p.name} حُكم عليه بالمؤبد.`); break;
    case 'edam':
      p.status = 'edam'; p.statusUntil = g.round + 3; log(g, `${p.name} حُكم عليه بالإعدام — 3 جولات.`); break;
    case 'afw':
      for (const x of g.players) if (['farari', 'muabbad', 'edam'].includes(x.status)) { x.status = 'active'; x.statusUntil = 0; }
      log(g, 'عفو عام! أُزيلت أحكام الإعدام والمؤبد والفراري.'); break;
    case 'khayyal':
      p.doubleSteps = 2; log(g, `${p.name} خطواته مضروبة بـ2 لجولتين.`); break;
    case 'stayf': {
      const pool = others.flatMap(o => o.hand.map(c => ({ card: c, from: o.name })));
      if (pool.length) { const s = pool[rnd(pool.length)]; reveal(g, p, s.card, s.from, 'صطيف'); }
      break;
    }
    case 'abo_diab': {
      const holder = g.players.find(x => x.hand.includes('c01'));
      if (holder && holder.id !== p.id) reveal(g, p, 'c01', holder.name, 'أبو دياب');
      else log(g, 'لا يوجد لاعب يحمل "مأمون بيك".');
      break;
    }
    case 'abo_satour':
      g.pending = { type: 'pick_player', playerId: p.id, card: def.key, targets: others.map(o => o.id) }; g.phase = PHASE.HELP; return;
    case 'naql_jutha':
      g.pending = { type: 'pick_player', playerId: p.id, card: def.key, targets: alive(g).map(o => o.id) }; g.phase = PHASE.HELP; return;
    case 'baladiya': case 'nufous': case 'darak': {
      const cat = def.key === 'baladiya' ? 'place' : def.key === 'nufous' ? 'character' : 'weapon';
      if (!others.length) break;
      // تحدٍّ تفاعلي: يرمي صاحب الكرت النرد ضد كل لاعب على حدة
      g.duel = { cat, cardName: def.name, queue: others.map(o => o.id), idx: 0 };
      nextDuel(g, p);
      return;
    }
    case 'abo_tayeb': case 'daya': case 'nazmiyya':
      p.heldCards.push(def.key);
      // الداية: صالحة حتى يعود دور صاحبها — يكشف بها إجابةً واحدة
      if (def.key === 'daya') p.dayaUntilTurn = g.turnIdx;
      log(g, `${p.name} يحتفظ بكرت "${def.name}".`); break;
    case 'qarrabat': {
      // العضاوات = من يحمل إحدى شخصيات المجلس (لا اختيار عشوائياً)
      const memb = councilOf(g);
      log(g, `قرّبت! عضاوات الحارة: ${memb.map(x => x.name).join('، ') || 'لا أحد — بطاقات العضاوات ليست بيد أحد'}`);
      if (memb.length) {
        g.vote = { voters: memb.map(x => x.id), yes: [], no: [] };
        g.pending = { type: 'vote', playerId: memb[0].id, card: 'qarrabat',
                      voters: memb.map(x => x.id) };
        g.phase = PHASE.HELP;
        return;
      }
      break;
    }
    case 'kashf_jasous': {
      if (g.mode === 'mafia') {
        const spies = aliveSpies(g);
        const rev = {
          spies: spies.map(s => ({ id: s.id, name: s.name, isSelf: s.id === p.id })),
          round: g.round,
          at: Date.now(),
        };
        p.spyReveal = rev;
        (p.spyReveals ||= []).push(rev);
        g.spyRevealAlert = {
          byId: p.id,
          byName: p.name,
          round: g.round,
          at: rev.at,
        };
        log(g, `🕵️ سحب ${p.name} كرت "كشف الجاسوس" — كُشف له من يحمل كرت الجاسوس!`);
      }
      break;
    }
  }
  g.helpDiscard.push(def.key);
  afterHelp(g);
}

// بعد تطبيق كرت المساعدة: رمية إضافية — إلا إذا كان دوراً تلقائياً (إعدام)
function afterHelp(g) {
  if (g.autoTurn) { g.turnDone = true; return; }  // دور تلقائي (إعدام) — يتولاه endTurn
  // خطّاف الطور المحلي (يُعيَّن فقط من مشغّل اللعب المحلي، والسيرفر لا يستخدمه):
  // إن أعاد true فقد تولّى هو متابعة الدور — تستعمله اللعبة المحلية «بلا خريطة»
  // كي يعود اللاعب لقائمة إجراءاته بدل إنهاء الدور آلياً بعد كرت المساعدة.
  if (typeof g.afterHelpHook === 'function' && g.afterHelpHook(g)) return;
  const p = cur(g);
  // إذا أوقع الكرت حكماً يمنع اللاعب من متابعة دوره، ينتهي دوره فوراً
  if (p && ['muabbad', 'edam', 'dead', 'out'].includes(p.status)) { endTurn(g); return; }
  // الرمية الإضافية مرة واحدة في الدور؛ بعدها ينتهي الدور
  if (g.grantExtraRoll) {
    g.grantExtraRoll = false;
    g.dice = null;
    g.moveBudget = 0;
    g.phase = PHASE.ROLL;
    return;
  }
  endTurn(g);
}

/**
 * يبدأ مبارزة نرد بين لاعبين: كلٌّ يرمي نرداً واحداً بنفسه.
 * kind: 'satour' (محاولة قتل) | 'revenge' (ثأر) | 'duel' (البلدية/النفوس/الدرك)
 */
export function startRollOff(g, kind, aId, bId, extra = {}) {
  const A = g.players.find(x => x.id === aId);
  const B = g.players.find(x => x.id === bId);
  g.pending = {
    type: 'roll_off', kind,
    aId, bId, aName: A?.name || '—', bName: B?.name || '—',
    waiting: [aId, bId], rolls: {}, startedAt: Date.now(),
    ...extra,
  };
  g.phase = PHASE.HELP;
  // من لا يستطيع الرمي (خرج أو انقطع) يُرمى عنه تلقائياً كي لا تتجمّد اللعبة
  for (const x of [A, B]) {
    if (!x || x.status === 'dead' || x.status === 'out' || !x.connected) {
      autoRoll(g, x?.id);
    }
  }
}

/** يرمي نرداً تلقائياً نيابةً عن لاعب غائب */
export function autoRoll(g, pid) {
  const pd = g.pending;
  if (!pd || pd.type !== 'roll_off' || !pid) return;
  if (pd.done || pd.rolls[pid] != null) return;
  const d = die();
  pd.rolls[pid] = d;
  const who = g.players.find(x => x.id === pid);
  log(g, `🎲 ${who?.name || 'لاعب'} رمى ${d} (تلقائياً).`);
  if (pd.waiting.every(id => pd.rolls[id] != null)) showRollOffResult(g);
}

/** يُظهر نتيجة المبارزة للطرفين قبل تطبيق القاعدة */
function showRollOffResult(g) {
  const pd = g.pending;
  const a = pd.rolls[pd.aId], b = pd.rolls[pd.bId];
  const same = parity(a) === parity(b);
  pd.done = true;
  pd.same = same;
  pd.finishAt = Date.now() + 3500;     // مهلة لرؤية النردين قبل تطبيق القاعدة
  // ملاحظة: لا نفرّغ waiting هنا — فهي التي تحدد من يرى النافذة.
  // منع الرمي مرة أخرى مضمون بـ pd.done وبوجود rolls[pid].
}

/** يُنهي المبارزة بعد عرض النتيجة ويطبّق قاعدة الكرت */
export function finishRollOff(g, force = false) {
  const pd = g.pending;
  if (!pd || pd.type !== 'roll_off' || pd.applied) return;
  try { return finishRollOffInner(g, pd, force); }
  catch (e) {
    console.error('finishRollOff error:', e);
    g.pending = null; g.duel = null;
    endTurn(g);
  }
}

function finishRollOffInner(g, pd, force) {
  if (!pd.done) {
    if (!force) return;
    pd.done = true;
    pd.same = parity(pd.rolls[pd.aId]) === parity(pd.rolls[pd.bId]);
    pd.finishAt = Date.now();
  }
  pd.applied = true;
  const a = pd.rolls[pd.aId], b = pd.rolls[pd.bId];
  const same = parity(a) === parity(b);
  const A = g.players.find(x => x.id === pd.aId);
  const B = g.players.find(x => x.id === pd.bId);
  const par = n => (n % 2 === 0 ? 'زوجي' : 'فردي');
  const head = `${A?.name} رمى ${a} (${par(a)}) و${B?.name} رمى ${b} (${par(b)})`;
  g.pending = null;

  if (pd.kind === 'satour') {
    // A هو صاحب الكرت، B الضحية
    if (same) {
      eliminate(g, B, 'satour');
      log(g, `أبو ساطور — ${head}: تشابها، فقُتل ${B.name} وكُشفت كروته.`);
      if (checkEndAfterElimination(g)) return;
    } else {
      log(g, `أبو ساطور — ${head}: اختلفا، فنجا ${B.name} وله خيار الثأر.`);
      g.pending = { type: 'revenge', playerId: B.id, card: 'abo_satour', attackerId: A.id };
      g.phase = PHASE.HELP;
      return;
    }
  } else if (pd.kind === 'revenge') {
    // A هو الثائر (الضحية الناجية)، B صاحب الكرت الذي هاجمه أولاً.
    // التشابه يقتل المهاجم الأصلي، والاختلاف يقتل الثائر.
    const victim = same ? B : A;
    eliminate(g, victim, 'revenge');
    log(g, `الثأر — ${head}: مات ${victim.name} وكُشفت كروته.`);
    if (checkEndAfterElimination(g)) return;
  } else if (pd.kind === 'mafia_kill') {
    const roleLabel = mafiaRoleName(pd.mafiaRole);
    if (same) {
      eliminate(g, B, pd.mafiaRole === 'spy' ? 'mafia_spy' : 'mafia_sniper');
      g.mafia?.nightOutcomes.push({
        type: 'killed', role: pd.mafiaRole,
        targetId: B.id, targetName: B.name, mafiaRole: B.mafiaRole,
      });
      log(g, `💀 ${roleLabel} اغتال ${B.name} (${head}) — وكُشفت كروته.`);
      if (checkMafiaWinOnly(g)) {
        g.mafiaReport = {
          round: g.mafia?.round || g.round - 1,
          voteOutcome: g.mafia?.voteOutcome || null,
          nightOutcomes: g.mafia?.nightOutcomes || [],
          spiesDefeated: false,
          at: Date.now(),
        };
        g.mafia = null;
        return;
      }
    } else {
      g.mafia?.nightOutcomes.push({
        type: 'survived_duel', role: pd.mafiaRole,
        targetId: B.id, targetName: B.name,
      });
      if (B) {
        B.mafiaPrivateMsg = {
          text: `🛡️ حاول ${roleLabel} اغتيالك، لكنك نجوت باختلاف النرد!`,
          at: Date.now(),
        };
      }
      log(g, `🛡️ نجا ${B.name} من محاولة اغتيال (${roleLabel}) (${head}).`);
    }
    startNextMafiaDuel(g);
    return;
  } else if (pd.kind === 'duel') {
    // A صاحب الكرت، B المتحدَّى
    if (same) {
      const has = (B?.hand || []).filter(c => catOf(c) === pd.cat);
      if (has.length) {
        const c = has[rnd(has.length)];
        reveal(g, A, c, B.name, pd.cardName);
        log(g, `${pd.cardName} — ${head}: تشابها، فكشف ${B.name} كرتاً لـ${A.name}.`);
      } else {
        log(g, `${pd.cardName} — ${head}: تشابها، لكن ${B.name} لا يحمل من هذه الفئة.`);
      }
    } else {
      log(g, `${pd.cardName} — ${head}: اختلفا، فنجا ${B.name}.`);
    }
    // حماية: قد يكون طابور التحدي قد أُلغي (خروج صاحب الكرت مثلاً)
    if (!g.duel) { g.pending = null; afterHelp(g); return; }
    g.duel.idx++;
    nextDuel(g, A);
    return;
  }

  // بعد ساطور/الثأر: يعود الدور لصاحبه — بلا رمية إضافية إن كان استهلكها
  afterHelp(g);
}

/** يجهّز التحدي التالي في كروت البلدية/النفوس/دورية الدرك */
export function nextDuel(g, p) {
  const d = g.duel;
  if (!d || d.idx >= d.queue.length) {
    g.duel = null; g.pending = null;
    afterHelp(g);
    return;
  }
  // تخطَّ من خرج من اللعبة (مات أو أُقصي) أو انقطع اتصاله
  while (d.idx < d.queue.length) {
    const f = g.players.find(x => x.id === d.queue[d.idx]);
    if (f && f.status !== 'dead' && f.status !== 'out') break;
    d.idx++;
  }
  if (d.idx >= d.queue.length) { g.duel = null; g.pending = null; afterHelp(g); return; }
  const foeId = d.queue[d.idx];
  startRollOff(g, 'duel', p.id, foeId, {
    card: 'duel', cat: d.cat, cardName: d.cardName,
    remaining: d.queue.length - d.idx - 1,
  });
}

export function resolvePending(g, pid, payload) {
  const pd = g.pending;
  if (!pd) return { err: 'لا يوجد إجراء معلّق' };
  // التصويت: يشارك فيه كل العضاوات لا صاحب الكرت وحده
  if (pd.type === 'vote') {
    if (!pd.voters.includes(pid)) return { err: 'لست من عضاوات الحارة' };
    const v = g.vote;
    if (v.yes.includes(pid) || v.no.includes(pid)) return { err: 'صوّتَّ بالفعل' };
    (payload.yes ? v.yes : v.no).push(pid);
    // احسب الناخبين القادرين فعلاً (استبعِد من خرج أو انقطع اتصاله)
    const able = pd.voters.filter(id => {
      const x = g.players.find(y => y.id === id);
      return x && x.status !== 'dead' && x.status !== 'out' && x.connected;
    });
    const need = Math.max(1, able.length);
    if (v.yes.length + v.no.length < need) return { ok: true };
    g.pending = null; g.vote = null;
    if (v.yes.length > v.no.length) {
      g.endAfterRound = g.round + 1;
      log(g, `قرّبت: صوّت العضاوات على إنهاء اللعبة بعد جولة واحدة (${v.yes.length} مقابل ${v.no.length}).`);
    } else if (v.yes.length === v.no.length) {
      log(g, 'قرّبت: تعادلت الأصوات — أُلغي الكرت وتستمر اللعبة.');
    } else {
      log(g, 'قرّبت: رفض العضاوات إنهاء اللعبة.');
    }
    afterHelp(g);
    return { ok: true };
  }
  if (pd.type === 'roll_off') {
    if (!pd.waiting.includes(pid)) return { err: 'لست طرفاً في هذه المبارزة' };
    if (pd.done) return { err: 'انتهت المبارزة' };
    if (pd.rolls[pid] != null) return { err: 'رميتَ نردك بالفعل — بانتظار الطرف الآخر' };
    const d = die();
    pd.rolls[pid] = d;
    const me = g.players.find(x => x.id === pid);
    log(g, `🎲 ${me?.name} رمى ${d}.`);
    // عند اكتمال الرميتين: اعرض النتيجة أولاً، ويطبّقها الحارس بعد المهلة
    if (pd.waiting.every(id => pd.rolls[id] != null)) showRollOffResult(g);
    return { ok: true, roll: d };
  }
  if (pd.playerId !== pid) return { err: 'لا يوجد إجراء معلّق لك' };
  const p = g.players.find(x => x.id === pid);
  if (pd.type === 'revenge') {
    // الضحية نجت: إما تسامح، أو تثأر فيموت أحد الطرفين حتماً
    const attacker = g.players.find(x => x.id === pd.attackerId);
    if (!payload.revenge) {
      log(g, `${p.name} سامح ${attacker?.name} — تستمر اللعبة.`);
    } else {
      // الثأر: يرمي كل طرف نرده بنفسه — موت أحدهما حتمي
      startRollOff(g, 'revenge', p.id, attacker.id, { card: 'abo_satour' });
      return { ok: true };
    }
    g.pending = null;
    // الدور يعود لصاحب الدور الأصلي — والرمية الإضافية مرة واحدة فقط في الدور
    afterHelp(g);
    return { ok: true };
  }
  if (pd.type === 'yellow') {
    // اختر رقمين من 1-6 وارمِ النرد؛ إن أصبت أحدهما عبرت للطريق الترابي
    const picks = (payload.numbers || []).map(Number).filter(n => n >= 1 && n <= 6);
    // تجاهل الممر: قائمة فارغة
    if (!picks.length) {
      g.pending = null;
      log(g, `${p.name} تجاهل الممر المختصر.`);
      endTurn(g);
      return { ok: true };
    }
    if (new Set(picks).size !== 2) return { err: 'اختر رقمين مختلفين من 1 إلى 6' };
    const d = die();
    g.pending = null;
    const hit = picks.includes(d);
    p.lastYellow = { picks, roll: d, hit, at: Date.now() };
    if (hit) {
      // نجح الشرط: يعبر البوابة إلى الطريق الترابي، ثم يرمي النرد مرة أخرى
      const dest = M.GATES.get(p.pos);
      if (dest != null) p.pos = dest;
      log(g, `${p.name} اختار ${picks.join(' و ')} ورمى ${d} — عبر الممر إلى الطريق الترابي! وله رمية جديدة.`);
      // صندوق أو باب في نقطة الوصول؟
      if (M.HELP_BOXES.includes(p.pos)) {
        // رمية إضافية واحدة فقط في الدور — إن كان استهلكها فلا رمية ثانية
        g.grantExtraRoll = !g.helpUsedThisTurn;
        g.helpUsedThisTurn = true;
        drawHelp(g, p); return { ok: true };
      }
      if (M.DOORS.has(p.pos)) {
        g.phase = PHASE.ASK;
        g.question = { askerId: p.id, place: M.DOORS.get(p.pos), character: null, weapon: null };
        return { ok: true };
      }
      g.dice = null;
      g.moveBudget = 0;
      g.phase = PHASE.ROLL;          // رمية جديدة بعد العبور
      return { ok: true };
    }
    log(g, `${p.name} اختار ${picks.join(' و ')} ورمى ${d} — لم يعبر الممر.`);
    // لم يعبر: يبقى مكانه ويكمل خطواته المتبقية إن وُجدت
    if (g.moveBudget > 0) {
      const more = M.reachable(p.pos, g.moveBudget, p.status === 'farari');
      if (more.size) { g.phase = PHASE.MOVE; return { ok: true }; }
    }
    endTurn(g);
    return { ok: true };
  }
  if (pd.type === 'teleport') {
    if (!M.isCell(payload.to)) return { err: 'وجهة غير صالحة' };
    if (p.status === 'farari' && !M.DIRT.has(payload.to))
      return { err: 'أنت فراري — يمكنك الانتقال داخل الطريق الترابي فقط' };
    p.pos = payload.to;
    log(g, `${p.name} انتقل بالنمس إلى أي نقطة على الخريطة.`);
    // إن هبط على باب مكان، يسأل مباشرة
    if (M.DOORS.has(p.pos)) {
      g.pending = null;
      g.phase = PHASE.ASK;
      g.question = { askerId: p.id, place: M.DOORS.get(p.pos), character: null, weapon: null };
      g.helpDiscard.push(pd.card);
      return { ok: true };
    }
  } else if (pd.type === 'pick_player') {
    // إهمال كرت أبو ساطور (زر ×): لا قتل — ثم الرمية الإضافية إن كانت أول صندوق في الدور
    if (payload.skip) {
      if (pd.card !== 'abo_satour') return { err: 'لا يمكن إهمال هذا الكرت' };
      log(g, `${p.name} أهمل كرت أبو ساطور ولم يختر ضحية.`);
      g.pending = null;
      g.helpDiscard.push(pd.card);
      afterHelp(g);
      return { ok: true };
    }
    const t = g.players.find(x => x.id === payload.targetId);
    if (!t) return { err: 'لاعب غير موجود' };
    if (pd.card === 'mino_inte') {
      if (t.hand.length) { const c = t.hand[rnd(t.hand.length)]; reveal(g, p, c, t.name, 'منو انتي'); }
      log(g, `${p.name} كشف كرتاً عشوائياً من ${t.name}.`);
    } else if (pd.card === 'abo_satour') {
      g.helpDiscard.push(pd.card);
      startRollOff(g, 'satour', p.id, t.id, { card: 'abo_satour' });
      return { ok: true };
    } else if (pd.card === 'naql_jutha') {
      const pl = t.hand.filter(c => catOf(c) === 'place');
      if (pl.length) {
        g.solution.place = pl[rnd(pl.length)];
        g.bodyMoved = {
          byId: p.id,
          byName: p.name,
          targetId: t.id,
          targetName: t.name,
          success: true,
          at: Date.now(),
        };
        log(g, `🚨 نُقلت الجثة! نقل ${p.name} الجثة إلى كرت مكان بحوزة ${t.name}.`);
      } else {
        g.bodyMoved = {
          byId: p.id,
          byName: p.name,
          targetId: t.id,
          targetName: t.name,
          success: false,
          at: Date.now(),
        };
        log(g, `⚠️ حاول ${p.name} نقل الجثة إلى ${t.name}، لكن ${t.name} لا يحمل أي كرت مكان.`);
      }
    }
  }
  g.pending = null;
  g.helpDiscard.push(pd.card);
  afterHelp(g);
  return { ok: true };
}

/** يكشف بطاقة للاعب ويُنشئ له إشعاراً فورياً يراه في الواجهة */
/** يُخرج لاعباً من اللعبة ويُعلن كروته لجميع اللاعبين */
export function eliminate(g, player, reason) {
  if (!player || player.status === 'dead' || player.status === 'out') return;
  player.status = reason === 'accuse' ? 'out' : 'dead';
  player.revealed = true;
  g.elimination = {
    id: player.id, name: player.name, hand: [...player.hand],
    reason, at: Date.now(),
  };
}

export function reveal(g, player, card, from, via) {
  player.seen.push({ card, from, via });
  player.notice = { card, from, via, at: Date.now() };
}

export const catOf = id => id[0] === 'c' ? 'character' : id[0] === 'w' ? 'weapon' : 'place';

// ---------------- السؤال والإجابة ----------------
export function ask(g, pid, character, weapon) {
  const p = cur(g);
  if (!p || p.id !== pid || g.phase !== PHASE.ASK) return { err: 'لا يمكنك السؤال الآن' };
  const q = g.question;
  q.character = character; q.weapon = weapon;
  const items = [character, weapon, q.place];
  const seat = g.order;
  const i0 = seat.indexOf(pid);
  q.queue = [];
  for (let i = 1; i < seat.length; i++) {
    const rid = seat[(i0 + i) % seat.length];
    const r = g.players.find(x => x.id === rid);
    if (r && r.status !== 'dead' && r.status !== 'out') q.queue.push(rid);
  }
  q.items = items; q.answerer = null; q.answer = null; q.idx = 0;
  q.askedAt = Date.now();
  q.passed = [];
  g.phase = PHASE.ANSWER;
  logQA(g, `❓ ${p.name} سأل عن: ${items.map(nameOf).join(' + ')}`);
  return advanceAnswer(g);
}

function advanceAnswer(g) {
  const q = g.question;
  while (q.idx < q.queue.length) {
    const r = g.players.find(x => x.id === q.queue[q.idx]);
    const match = r.hand.filter(c => q.items.includes(c));
    if (match.length) { q.answerer = r.id; q.options = match; return { ok: true, answerer: r.id }; }
    logQA(g, `— ${r.name} لا يملك أياً منها.`);
    (q.passed ||= []).push(r.name);
    q.idx++;
  }
  q.answerer = null;
  logQA(g, '❗ لا يوجد إجابة على السؤال!');
  toNotes(g);
  return { ok: true, noAnswer: true };
}

export function answer(g, pid, cardId) {
  const q = g.question;
  if (!q || q.answerer !== pid) return { err: 'ليس دورك للإجابة' };
  if (q.answer) return { err: 'أجبتَ بالفعل' };
  const r = g.players.find(x => x.id === pid);
  if (!r.hand.includes(cardId) || !q.items.includes(cardId)) return { err: 'كرت غير صالح' };
  q.answer = { by: pid, card: cardId };
  const asker = g.players.find(x => x.id === q.askerId);
  reveal(g, asker, cardId, r.name, 'إجابة');
  // كرت الداية: لا يُكشف تلقائياً — صاحبه يختار متى يستعمله (useHeld)
  logQA(g, `✅ ${r.name} كشف كرتاً لـ${asker.name}.`);
  toNotes(g);
  return { ok: true };
}

// طور "الكشف": يرى الجميع نتيجة السؤال، وينتقل الدور تلقائياً بعد مهلة قصيرة.
// المحضر لم يعد شرطاً — يفتحه كل لاعب متى شاء.
function toNotes(g) {
  g.phase = PHASE.NOTES;
  g.players.forEach(p => p.notesReady = false);
  g.revealAt = Date.now();
}

// تحديث المحضر صار مستقلاً تماماً — لا يؤثر على انتقال الدور
export function notesReady(g, pid) {
  const p = g.players.find(x => x.id === pid);
  if (p) p.notesReady = true;
}

/** إنهاء الدور يدوياً في أي وقت — صمّام أمان ضد أي تعليق */
export function forceEndTurn(g, pid) {
  if ([PHASE.LOBBY, PHASE.ORDER, PHASE.OVER, PHASE.FINAL, PHASE.MAFIA_VOTE, PHASE.MAFIA_NIGHT].includes(g.phase))
    return { err: 'لا يمكن إنهاء الدور الآن' };
  const isTurn = g.order[g.turnIdx] === pid;
  const myPending = g.pending && g.pending.playerId === pid;
  if (!isTurn && !myPending) return { err: 'ليس دورك' };
  if (g.pending) {
    log(g, `${g.players.find(p => p.id === pid)?.name} تخطّى إجراء الكرت.`);
    if (g.pending.card) g.helpDiscard.push(g.pending.card);
    g.pending = null;
  }
  // سؤال معلّق بلا إجابة → أنهه بأمان
  if (g.phase === PHASE.ANSWER && g.question && !g.question.answer) {
    log(g, '⏭️ أُنهي السؤال دون إجابة.');
  }
  endTurn(g);
  return { ok: true };
}

/** ينهي طور الكشف وينتقل للاعب التالي (يستدعيه صاحب الدور أو المؤقّت) */
export function continueTurn(g, pid) {
  if (g.phase !== PHASE.NOTES) return { err: 'لا شيء لإنهائه' };
  // صاحب الدور فقط، أو أي لاعب بعد مرور 20 ثانية (حماية من التعليق)
  const asker = g.question?.askerId;
  const isTurn = pid === g.order[g.turnIdx] || pid === asker;
  if (!isTurn && Date.now() - (g.revealAt || 0) < 8000)
    return { err: 'بانتظار صاحب الدور' };
  endTurn(g);
  return { ok: true };
}

export function saveNotes(g, pid, notes) {
  const p = g.players.find(x => x.id === pid);
  if (p) p.notes = notes;
}

// ---------------- فحص الفوز في طور المافيا / العادي ----------------
function checkMafiaWinOnly(g) {
  if (g.mode !== 'mafia' || g.phase === PHASE.OVER) return false;
  const spies = aliveSpies(g);
  const nonSpies = aliveNonSpies(g);
  if (spies.length > 0 && nonSpies.length === 0) {
    g.phase = PHASE.OVER;
    g.winner = spies[0].id;
    g.mafiaWin = true;
    g.mafiaWinners = spies.map(s => s.id);
    log(g, `🎭 فاز ${spies.length > 1 ? 'الجاسوسان' : 'الجاسوس'}! تم القضاء على جميع اللاعبين الآخرين.`);
    return true;
  }
  return false;
}

export function checkEndAfterElimination(g) {
  if (g.phase === PHASE.OVER) return true;
  if (g.mode === 'mafia') {
    if (checkMafiaWinOnly(g)) return true;
    const spies = aliveSpies(g);
    if (spies.length === 0 && !g.mafiaResolved) {
      g.mafiaResolved = true;
      log(g, '🎉 تم كشف وقتل الجاسوس! تُستكمل اللعبة بشكل طبيعي الآن دون جلسات مافيا.');
    }
  }
  const living = alive(g);
  if (living.length <= 1) {
    g.phase = PHASE.OVER;
    g.winner = living[0]?.id || null;
    return true;
  }
  return false;
}

// ---------------- كشف الجريمة ----------------
export function accuse(g, pid, guess) {
  if (g.phase === PHASE.FINAL) return finalGuess(g, pid, guess);   // التوقع النهائي
  if ([PHASE.LOBBY, PHASE.ORDER, PHASE.OVER, PHASE.MAFIA_VOTE, PHASE.MAFIA_NIGHT].includes(g.phase))
    return { err: 'لا يمكنك كشف الجريمة الآن' };
  const p = g.players.find(x => x.id === pid);
  if (!p || p.status === 'dead' || p.status === 'out') return { err: 'خارج اللعبة' };
  if (p.blockedAccuse >= g.round) return { err: 'محجوب عنك كشف الجريمة (نظمية)' };
  const s = g.solution;
  p.finalGuess = { ...guess };          // يُستخدم لحساب "أقرب توقع" في كرت قرّبت
  p.mustAccuse = false;
  const correct = guess.character === s.character && guess.weapon === s.weapon && guess.place === s.place;
  if (correct) {
    g.winner = pid; g.phase = PHASE.OVER;
    log(g, `🏆 ${p.name} كشف الجريمة وأصبح زعيم الحارة!`);
    return { ok: true, correct: true };
  }
  const wasTurn = g.order[g.turnIdx] === pid;
  eliminate(g, p, 'accuse');
  log(g, `❌ توقع ${p.name} كان خاطئاً — خرج من اللعبة وكُشفت كروته.`);
  if (checkEndAfterElimination(g)) return { ok: true, correct: false };
  if (wasTurn) endTurn(g);
  // ليس صاحب الدور: لا نلمس طور اللعب — صاحب الدور يكمل رميته وحركته.
  // الاستثناء الوحيد: لو كان الخارجُ هو المطلوبَ منه الجواب، ننتقل للتالي.
  else if (g.phase === PHASE.ANSWER && g.question && g.question.answerer === pid) {
    g.question.answerer = null; g.question.options = null;
    g.question.idx++;
    advanceAnswer(g);
  }
  return { ok: true, correct: false };
}

// ---------------- إنهاء الدور ----------------
export function endTurn(g) {
  if (g.phase === PHASE.FINAL) return;      // التوقع النهائي لا يُقطع
  g.dice = null; g.moveBudget = 0; g.helpUsedThisTurn = false; g.grantExtraRoll = false;
  g.yellowUsedThisTurn = false;
  g.question = null; g.pending = null;
  if (g.phase === PHASE.OVER) return;

  if (checkEndAfterElimination(g)) return;

  const prev = g.turnIdx;
  g.turnIdx = (g.turnIdx + 1) % g.order.length;
  if (g.turnIdx <= prev) {
    const finishedRound = g.round;
    g.round++; onNewRound(g);
    if (g.phase === PHASE.OVER || g.phase === PHASE.FINAL) return;
    // نهاية جولة كاملة في طور المافيا ⟵ تبدأ أول جلسة بعد العدد المحدد من الجولات ثم بعد كل جولة
    const startAfter = Math.max(1, Number(g.mafiaStartRound) || 1);
    if (g.mode === 'mafia' && !g.mafiaResolved && finishedRound >= startAfter && aliveSpies(g).length > 0) {
      startMafiaVote(g);
      return;
    }
  }
  advanceToNextTurnPlayer(g, true);
}

/** يختار اللاعب الحي التالي للدور بدءاً من turnIdx الحالي (مع تخطي الموتى والمؤبد وتطبيق الإعدام) */
function advanceToNextTurnPlayer(g, alreadyStepped = false) {
  if (g.phase === PHASE.OVER || g.phase === PHASE.FINAL) return;
  const living = alive(g);
  if (checkEndAfterElimination(g)) return;

  // حماية من الجمود: إذا لم يبقَ لاعب قادر على التحرك (الجميع مؤبد) → عفو عام تلقائي
  if (!living.some(p => p.status === 'active' || p.status === 'farari' || p.status === 'edam')) {
    for (const p of living) if (p.status === 'muabbad') { p.status = 'active'; p.statusUntil = 0; }
    log(g, '⚖️ صدر عفو عام تلقائي — لم يبقَ لاعب قادر على اللعب.');
  }

  for (let hop = 0; hop < g.order.length * 3; hop++) {
    if (hop > 0 || !alreadyStepped) {
      if (hop > 0) {
        const prev = g.turnIdx;
        g.turnIdx = (g.turnIdx + 1) % g.order.length;
        if (g.turnIdx <= prev) {
          const finishedRound = g.round;
          g.round++; onNewRound(g);
          if (g.phase === PHASE.OVER || g.phase === PHASE.FINAL) return;
          const startAfter = Math.max(1, Number(g.mafiaStartRound) || 1);
          if (g.mode === 'mafia' && !g.mafiaResolved && finishedRound >= startAfter && aliveSpies(g).length > 0) {
            startMafiaVote(g);
            return;
          }
        }
      }
    }

    const p = cur(g);
    if (!p || p.status === 'dead' || p.status === 'out') continue;   // خارج اللعبة → تخطَّ
    // كرت الداية: صلاحيته حتى يعود دور صاحبه — فإن جاء دوره ولم يستعمله يُهمَل
    if (p.heldCards.includes('daya') && p.dayaUntilTurn != null) {
      p.heldCards.splice(p.heldCards.indexOf('daya'), 1);
      p.dayaUntilTurn = null;
      g.helpDiscard.push('daya');
      log(g, `انتهت صلاحية كرت الداية عند ${p.name} — أُهمل دون استعمال.`);
    }
    if (p.status === 'muabbad') {                                     // مؤبد: لا تنقل ولا سؤال
      log(g, `${p.name} محكوم بالمؤبد — يُتخطّى دوره.`);
      continue;
    }
    if (p.status === 'edam') {          // إعدام: يسحب كرتاً فقط ويُهمَل إلا العفو العام
      log(g, `${p.name} محكوم بالإعدام — يسحب كرت مساعدة.`);
      g.autoTurn = true; g.turnDone = false;
      drawHelp(g, p);
      g.autoTurn = false;
      // سحب العفو العام ⟵ عاد لاعباً طبيعياً، فيُكمل دوره ويرمي النرد مباشرة
      if (p.status === 'active') {
        log(g, `🕊️ ${p.name} سحب العفو العام — عاد للعبة ويرمي النرد الآن.`);
        g.phase = PHASE.ROLL;
        return;
      }
      if (g.pending) { g.phase = PHASE.HELP; return; }  // ينتظر إدخال اللاعب
      continue;                                          // وإلا ينتقل الدور
    }
    g.phase = PHASE.ROLL;
    return;
  }
  g.phase = PHASE.ROLL;
}

function onNewRound(g) {
  for (const p of g.players) {
    if (p.doubleSteps > 0) p.doubleSteps--;
    if (p.status === 'farari' && g.round >= p.statusUntil) { p.status = 'active'; log(g, `${p.name} عاد للحارة.`); }
    if (p.status === 'edam' && g.round >= p.statusUntil) { eliminate(g, p, 'edam'); log(g, `⚰️ نُفّذ حكم الإعدام بـ${p.name}.`); }
  }
  if (checkEndAfterElimination(g)) return;
  // كرت "قرّبت": انتهاء اللعبة بعد جولة — صاحب أقرب توقع يفوز
  if (g.endAfterRound && g.round > g.endAfterRound) {
    g.endAfterRound = null;
    startFinalGuess(g, alive(g).map(p => p.id), 1);
  }
}

// ============================================================
//  جلسة المافيا (بعد نهاية كل جولة كاملة)
// ============================================================
export function startMafiaVote(g) {
  g.phase = PHASE.MAFIA_VOTE;
  g.pending = null;
  g.question = null;
  const voters = alive(g).map(p => p.id);
  g.mafia = {
    round: g.round - 1,
    voteStage: 'casting',   // 'casting' | 'review'
    voters,
    votes: {},              // pid → targetId | 'abstain'
    confirmed: {},          // pid → true
    revoting: {},           // pid → true (إعادة تصويت فردية)
    voteOutcome: null,
    nightActions: {},
    nightOutcomes: [],
    duels: [],
    duelIdx: 0,
    detectiveResult: null,
    stageAt: Date.now(),
  };
  log(g, `🎭 عُقدت جلسة المافيا بعد الجولة ${g.mafia.round} — صوّتوا على من تشكون أنه الجاسوس.`);
  return { ok: true };
}

function liveVoters(g, m) {
  return m.voters.filter(id => {
    const p = g.players.find(x => x.id === id);
    return p && p.status !== 'dead' && p.status !== 'out';
  });
}

export function mafiaVote(g, pid, targetId) {
  const m = g.mafia;
  if (g.phase !== PHASE.MAFIA_VOTE || !m) return { err: 'لا يوجد تصويت مافيا الآن' };
  const lv = liveVoters(g, m);
  if (!lv.includes(pid)) return { err: 'لست من المصوّتين' };
  if (targetId !== 'abstain') {
    if (targetId === pid) return { err: 'لا يمكنك التصويت على نفسك' };
    if (!lv.includes(targetId)) return { err: 'لاعب غير صالح للتصويت' };
  }
  m.votes[pid] = targetId;
  m.revoting[pid] = false;
  // إن كان قد أكّد مسبقاً ثم أعاد التصويت، يُبقي غيرَ مؤكِّد حتى يؤكّد هو اختياره الجديد
  m.confirmed[pid] = false;

  if (m.voteStage === 'casting' && lv.every(id => m.votes[id] != null)) {
    m.voteStage = 'review';
    m.stageAt = Date.now();
    log(g, '📊 اكتمل التصويت — راجعوا النتائج وأكّدوا أو أعيدوا التصويت.');
  }
  return { ok: true };
}

export function mafiaRevote(g, pid) {
  const m = g.mafia;
  if (g.phase !== PHASE.MAFIA_VOTE || !m || m.voteStage !== 'review')
    return { err: 'لا يمكن إعادة التصويت الآن' };
  const lv = liveVoters(g, m);
  if (!lv.includes(pid)) return { err: 'لست من المصوّتين' };
  m.revoting[pid] = true;
  m.confirmed[pid] = false;
  return { ok: true };
}

export function mafiaConfirmVote(g, pid) {
  const m = g.mafia;
  if (g.phase !== PHASE.MAFIA_VOTE || !m || m.voteStage !== 'review')
    return { err: 'لا يوجد تصويت للتأكيد' };
  const lv = liveVoters(g, m);
  if (!lv.includes(pid)) return { err: 'لست من المصوّتين' };
  if (m.votes[pid] == null) return { err: 'اختر تصويتك أولاً' };
  m.revoting[pid] = false;
  m.confirmed[pid] = true;

  if (!lv.every(id => m.confirmed[id])) return { ok: true, waiting: true };

  // حسم التصويت بعد تأكيد الجميع
  const counts = {};
  for (const id of lv) counts[id] = 0;
  for (const id of lv) {
    const v = m.votes[id];
    if (v && v !== 'abstain' && counts[v] != null) counts[v]++;
  }
  const max = Math.max(0, ...Object.values(counts));
  const top = max > 0 ? Object.keys(counts).filter(id => counts[id] === max) : [];

  if (top.length === 1) {
    const victim = g.players.find(p => p.id === top[0]);
    eliminate(g, victim, 'mafia_vote');
    m.voteOutcome = {
      eliminatedId: victim.id,
      eliminatedName: victim.name,
      mafiaRole: victim.mafiaRole,
      votes: max,
      at: Date.now(),
    };
    log(g, `🗳️ أُقصي ${victim.name} بتصويت المافيا (${max} صوت) — كان كرته: ${mafiaRoleName(victim.mafiaRole)}.`);

    if (checkMafiaWinOnly(g)) {
      g.mafiaReport = {
        round: m.round,
        voteOutcome: m.voteOutcome,
        nightOutcomes: [],
        spiesDefeated: false,
        at: Date.now(),
      };
      g.mafia = null;
      return { ok: true };
    }
    if (aliveSpies(g).length === 0) {
      g.mafiaResolved = true;
      log(g, '🎉 تم كشف وقتل الجاسوس بالتصويت! تُستكمل اللعبة بشكل طبيعي الآن دون جلسات مافيا.');
      g.mafiaReport = {
        round: m.round,
        voteOutcome: m.voteOutcome,
        nightOutcomes: [],
        spiesDefeated: true,
        at: Date.now(),
      };
      g.mafia = null;
      if (alive(g).length <= 1) {
        g.phase = PHASE.OVER;
        g.winner = alive(g)[0]?.id || null;
        return { ok: true };
      }
      advanceToNextTurnPlayer(g, true);
      return { ok: true };
    }
  } else {
    m.voteOutcome = {
      eliminatedId: null,
      tied: top.length > 1,
      abstained: max === 0,
      at: Date.now(),
    };
    log(g, top.length > 1
      ? '⚖️ تعادلت أصوات التصويت — لم يُقتل أحد، وتستكمل جلسة المافيا.'
      : '⚖️ امتنع الجميع عن الحسم — لم يُقتل أحد، وتستكمل جلسة المافيا.');
  }

  startMafiaNight(g);
  return { ok: true };
}

const NIGHT_ROLES = new Set(['spy', 'doctor', 'detective', 'sniper']);

export function activeNightPlayers(g) {
  return alive(g).filter(p => NIGHT_ROLES.has(p.mafiaRole));
}

export function startMafiaNight(g) {
  const m = g.mafia;
  if (!m) return;
  g.phase = PHASE.MAFIA_NIGHT;
  m.nightActions = {};
  m.nightOutcomes = [];
  m.duels = [];
  m.duelIdx = 0;
  m.detectiveResult = null;
  m.stageAt = Date.now();
  if (!activeNightPlayers(g).length) {
    finishMafiaNight(g);
  }
}

export function mafiaNightAction(g, pid, payload = {}) {
  const m = g.mafia;
  if (g.phase !== PHASE.MAFIA_NIGHT || !m) return { err: 'ليست مرحلة مهام المافيا' };
  const p = g.players.find(x => x.id === pid);
  if (!p || p.status === 'dead' || p.status === 'out') return { err: 'خارج اللعبة' };
  if (!NIGHT_ROLES.has(p.mafiaRole)) return { err: 'لا تملك خاصية ليلية' };
  if (m.nightActions[pid]) return { err: 'نفّذتَ مهمتك بالفعل لهذه الجولة' };

  const skip = !!payload.skip;
  if (skip && !['spy', 'sniper'].includes(p.mafiaRole) && !payload._auto) {
    return { err: 'يجب اختيار لاعب' };
  }

  let target = null;
  if (!skip) {
    target = g.players.find(x => x.id === payload.targetId);
    if (!target || target.status === 'dead' || target.status === 'out')
      return { err: 'اختر لاعباً حياً' };
    if (p.mafiaRole !== 'doctor' && target.id === pid)
      return { err: 'لا يمكنك اختيار نفسك' };
  }

  m.nightActions[pid] = {
    role: p.mafiaRole,
    targetId: target?.id || null,
    skip,
  };

  if (p.mafiaRole === 'detective' && target) {
    const res = {
      targetId: target.id,
      targetName: target.name,
      role: target.mafiaRole,
      round: m.round,
      at: Date.now(),
    };
    m.detectiveResult = res;
    (p.mafiaInspects ||= []).push(res);
  }

  const needed = activeNightPlayers(g);
  if (needed.every(x => m.nightActions[x.id])) {
    resolveMafiaNight(g);
  }
  return { ok: true };
}

export function resolveMafiaNight(g) {
  const m = g.mafia;
  if (!m) return;
  const spies = aliveSpies(g);
  const validSpyTargets = spies
    .map(s => m.nightActions[s.id]?.targetId)
    .filter(Boolean);

  let spyTargetId = null;
  let spyAttackerId = spies[0]?.id || null;

  if (spies.length >= 2) {
    if (validSpyTargets.length === 0) {
      // اتفق الجاسوسان على عدم اغتيال أحد هذه الجولة
      spyTargetId = null;
    } else if (validSpyTargets.length === spies.length && new Set(validSpyTargets).size === 1) {
      spyTargetId = validSpyTargets[0];
    } else {
      const reasonText = validSpyTargets.length < spies.length
        ? '❌ فشلت محاولة الاغتيال بسبب سوء التنسيق (اختار أحد الجاسوسين عدم اغتيال أحد بينما اختار الآخر هدفاً).'
        : '❌ فشلت محاولة الاغتيال بسبب سوء التنسيق (اختار الجاسوسان هدفين مختلفين).';
      for (const s of spies) {
        s.mafiaPrivateMsg = {
          text: reasonText,
          at: Date.now(),
        };
      }
      log(g, '🎭 فشلت محاولة الجاسوسين للاغتيال بسبب سوء التنسيق.');
    }
  } else if (spies.length === 1) {
    spyTargetId = validSpyTargets[0] || null;
  }

  const sniper = alive(g).find(p => p.mafiaRole === 'sniper');
  const sniperTargetId = sniper ? (m.nightActions[sniper.id]?.targetId || null) : null;

  const doctor = alive(g).find(p => p.mafiaRole === 'doctor');
  const hasDoctor = !!doctor;
  const protectedId = doctor ? (m.nightActions[doctor.id]?.targetId || null) : null;

  if (hasDoctor) {
    const applyDirectAttempt = (role, targetId) => {
      if (!targetId) return;
      const target = g.players.find(x => x.id === targetId);
      if (!target || target.status === 'dead' || target.status === 'out') return;
      if (targetId === protectedId) {
        m.nightOutcomes.push({ type: 'saved', role, targetId: target.id, targetName: target.name });
        target.mafiaPrivateMsg = {
          text: `🛡️ حاول ${mafiaRoleName(role)} اغتيالك، لكن الدكتور أنقذك!`,
          at: Date.now(),
        };
        doctor.mafiaPrivateMsg = {
          text: `🛡️ نجحت في حماية ${target.name} من محاولة اغتيال!`,
          at: Date.now(),
        };
        log(g, `🛡️ نجا ${target.name} من محاولة اغتيال بفضل حماية الدكتور.`);
      } else {
        eliminate(g, target, role === 'spy' ? 'mafia_spy' : 'mafia_sniper');
        m.nightOutcomes.push({
          type: 'killed', role, targetId: target.id, targetName: target.name, mafiaRole: target.mafiaRole,
        });
        log(g, `💀 اغتال ${mafiaRoleName(role)} اللاعب ${target.name} — وكُشفت كروته.`);
      }
    };

    applyDirectAttempt('spy', spyTargetId);
    applyDirectAttempt('sniper', sniperTargetId);
    finishMafiaNight(g);
    return;
  }

  // لا يوجد دكتور في اللعبة (لم يُوزّع أو قُتل) ⟵ مبارزة نرد لكل محاولة اغتيال
  m.duels = [];
  if (spyTargetId && spyAttackerId) {
    m.duels.push({ role: 'spy', attackerId: spyAttackerId, targetId: spyTargetId });
  }
  if (sniperTargetId && sniper) {
    m.duels.push({ role: 'sniper', attackerId: sniper.id, targetId: sniperTargetId });
  }
  m.duelIdx = 0;
  startNextMafiaDuel(g);
}

export function startNextMafiaDuel(g) {
  const m = g.mafia;
  if (!m) return;
  while (m.duelIdx < m.duels.length) {
    const d = m.duels[m.duelIdx++];
    const target = g.players.find(x => x.id === d.targetId);
    const attacker = g.players.find(x => x.id === d.attackerId);
    if (target && target.status !== 'dead' && target.status !== 'out' && attacker) {
      startRollOff(g, 'mafia_kill', attacker.id, target.id, {
        card: 'mafia_kill',
        mafiaRole: d.role,
      });
      return;
    }
  }
  finishMafiaNight(g);
}

export function finishMafiaNight(g) {
  const m = g.mafia;
  g.pending = null;
  if (checkMafiaWinOnly(g)) {
    g.mafiaReport = {
      round: m?.round || g.round - 1,
      voteOutcome: m?.voteOutcome || null,
      nightOutcomes: m?.nightOutcomes || [],
      spiesDefeated: false,
      at: Date.now(),
    };
    g.mafia = null;
    return;
  }
  const spies = aliveSpies(g);
  if (spies.length === 0 && !g.mafiaResolved) {
    g.mafiaResolved = true;
    log(g, '🎉 تم كشف وقتل الجاسوس! تُستكمل اللعبة بشكل طبيعي الآن دون جلسات مافيا.');
  }
  g.mafiaReport = {
    round: m?.round || g.round - 1,
    voteOutcome: m?.voteOutcome || null,
    nightOutcomes: m?.nightOutcomes || [],
    spiesDefeated: !!g.mafiaResolved,
    at: Date.now(),
  };
  g.mafia = null;
  if (alive(g).length <= 1) {
    g.phase = PHASE.OVER;
    g.winner = alive(g)[0]?.id || null;
    return;
  }
  advanceToNextTurnPlayer(g, true);
}

function buildMafiaVoteTally(g, m) {
  const lv = liveVoters(g, m);
  const totalVoters = lv.length;
  const counts = {};
  for (const id of lv) counts[id] = 0;
  let abstainCount = 0;
  for (const id of lv) {
    const v = m.votes[id];
    if (!v || v === 'abstain') abstainCount++;
    else if (counts[v] != null) counts[v]++;
  }
  const candidates = lv.map(id => {
    const p = g.players.find(x => x.id === id);
    const votes = counts[id] || 0;
    const pct = totalVoters ? Math.round((votes / totalVoters) * 100) : 0;
    return { id, name: p?.name || '—', votes, pct };
  }).sort((a, b) => b.votes - a.votes);
  return {
    totalVoters,
    abstainCount,
    abstainPct: totalVoters ? Math.round((abstainCount / totalVoters) * 100) : 0,
    candidates,
  };
}

// ============================================================
//  التوقع النهائي بعد كرت «قرّبت»
//  لا تنتهي اللعبة إلا بعد أن يتوقع كل اللاعبين. يفوز صاحب أعلى
//  نسبة عناصر صحيحة. وعند التعادل في القمة تُعاد جولة توقّع بين
//  المتعادلين وحدهم — دون إخبارهم بنتيجتهم، فقط أنهم تعادلوا.
// ============================================================

/** يفتح جولة توقع نهائي للاعبين المحدَّدين */
export function startFinalGuess(g, ids, roundNo = 1) {
  g.phase = PHASE.FINAL;
  g.pending = null;
  g.question = null;
  g.final = {
    round: roundNo,
    voters: [...ids],
    guesses: {},                    // playerId → {character, weapon, place}
    startedAt: Date.now(),
  };
  for (const id of ids) {
    const p = g.players.find(x => x.id === id);
    if (p) p.finalGuess = null;
  }
  log(g, roundNo === 1
    ? `⏳ انتهت المهلة — على الجميع (${ids.length} لاعبين) التصريح بتوقعهم النهائي.`
    : `🔁 تعادل ${ids.length} لاعبين — جولة توقّع جديدة بينهم.`);
}

/** يستقبل توقع لاعب في جولة التوقع النهائي */
export function finalGuess(g, pid, guess) {
  const f = g.final;
  if (g.phase !== PHASE.FINAL || !f) return { err: 'لا يوجد توقع نهائي الآن' };
  if (!f.voters.includes(pid)) return { err: 'لست من المطلوب منهم التوقع' };
  if (f.guesses[pid]) return { err: 'سجّلتَ توقعك بالفعل' };
  const ok = ['character', 'weapon', 'place'].every(c => typeof guess?.[c] === 'string');
  if (!ok) return { err: 'اختر ثلاثة عناصر' };

  f.guesses[pid] = { ...guess };
  const p = g.players.find(x => x.id === pid);
  if (p) p.finalGuess = { ...guess };
  log(g, `📝 ${p?.name} سجّل توقعه النهائي.`);

  // بقي أحد لم يتوقع؟ انتظره (والحارس يتكفّل بالمتأخرين)
  const able = f.voters.filter(id => {
    const x = g.players.find(y => y.id === id);
    return x && x.status !== 'dead' && x.status !== 'out';
  });
  if (able.some(id => !f.guesses[id])) return { ok: true, waiting: true };

  resolveFinalGuess(g);
  return { ok: true };
}

/** يحسم جولة التوقع: فائز، أو جولة جديدة بين المتعادلين */
export function resolveFinalGuess(g) {
  const f = g.final;
  if (!f) return;
  const s = g.solution;
  const score = gs => ['character', 'weapon', 'place']
    .reduce((n, c) => n + (gs && gs[c] === s[c] ? 1 : 0), 0);

  // من لم يتوقع (انقطع مثلاً) يُحسب صفراً
  const scored = f.voters
    .map(id => ({ id, p: g.players.find(x => x.id === id), sc: score(f.guesses[id]) }))
    .filter(x => x.p && x.p.status !== 'dead' && x.p.status !== 'out');

  if (!scored.length) { g.phase = PHASE.OVER; g.winner = null; g.final = null; return; }

  const top = Math.max(...scored.map(x => x.sc));
  const winners = scored.filter(x => x.sc === top);

  // فائز واحد ⟵ انتهت اللعبة
  if (winners.length === 1) {
    g.phase = PHASE.OVER;
    g.winner = winners[0].id;
    g.finalScores = scored.map(x => ({ name: x.p.name, score: x.sc, guess: f.guesses[x.id] || null }));
    g.final = null;
    log(g, `🏆 ${winners[0].p.name} صاحب أقرب توقع (${top}/3) — زعيم الحارة!`);
    return;
  }

  // تعادل الجميع على صفر ولا مزيد من الفائدة من الإعادة؟ نعيد أيضاً —
  // القاعدة: يُعاد التوقع بين المتعادلين في القمة مهما كانت نسبتهم.
  // حماية من دورة لا تنتهي: بعد 5 جولات يُحسم بالقرعة بين المتعادلين.
  if (f.round >= 5) {
    g.phase = PHASE.OVER;
    const w = winners[rnd(winners.length)];
    g.winner = w.id;
    g.finalScores = scored.map(x => ({ name: x.p.name, score: x.sc, guess: f.guesses[x.id] || null }));
    g.final = null;
    log(g, `🏆 بعد ${f.round} جولات تعادل — حُسمت بالقرعة لصالح ${w.p.name} (${top}/3).`);
    return;
  }

  // جولة جديدة بين المتعادلين وحدهم — بلا كشف نتائجهم
  g.tieInfo = { count: winners.length, round: f.round + 1, at: Date.now() };
  startFinalGuess(g, winners.map(x => x.id), f.round + 1);
}

export const nameOf = id => {
  const all = [...CHARACTERS, ...WEAPONS, ...PLACES];
  return all.find(x => x.id === id)?.name || id;
};

// ---------------- إسقاط الحالة لكل لاعب (بدون تسريب) ----------------
export function viewFor(g, pid) {
  const me = g.players.find(p => p.id === pid);
  let pendingView = null;
  const meAlive = me && me.status !== 'dead' && me.status !== 'out';
  if (meAlive && g.pending && (g.pending.playerId === pid ||
      (g.pending.type === 'vote' && g.pending.voters?.includes(pid)) ||
      (g.pending.type === 'roll_off' && g.pending.waiting?.includes(pid)))) {
    if (g.pending.type === 'roll_off' && g.pending.kind === 'mafia_kill' && pid === g.pending.bId) {
      // إخفاء هوية المهاجم تماماً عن الضحية — يُخبر بنوع كرت المافيا فقط
      const roleLabel = mafiaRoleName(g.pending.mafiaRole);
      pendingView = {
        ...g.pending,
        aId: '__attacker__',
        aName: roleLabel,
        waiting: ['__attacker__', pid],
        rolls: {
          ...(g.pending.rolls?.[g.pending.aId] != null ? { __attacker__: g.pending.rolls[g.pending.aId] } : {}),
          ...(g.pending.rolls?.[pid] != null ? { [pid]: g.pending.rolls[pid] } : {}),
        },
      };
    } else {
      pendingView = g.pending;
    }
  }

  const m = g.mafia;
  const mafiaView = m ? {
    round: m.round,
    voteStage: m.voteStage,
    voters: liveVoters(g, m),
    votedCount: liveVoters(g, m).filter(id => m.votes[id] != null).length,
    myVote: m.votes[pid] ?? null,
    myConfirmed: !!m.confirmed[pid],
    myRevoting: !!m.revoting[pid],
    confirmedCount: liveVoters(g, m).filter(id => m.confirmed[id]).length,
    tally: m.voteStage === 'review' ? buildMafiaVoteTally(g, m) : null,
    voteOutcome: m.voteOutcome || null,
    nightDone: g.phase === PHASE.MAFIA_NIGHT ? !!m.nightActions[pid] : false,
    detectiveResult: me?.mafiaRole === 'detective' ? (m.detectiveResult || null) : null,
  } : null;

  return {
    code: g.code, mode: g.mode || 'classic', mafiaStartRound: g.mafiaStartRound || 1,
    phase: g.phase, round: g.round, log: g.log.slice(-25),
    qaLog: (g.qaLog || []).slice(-40),
    turnPlayerId: g.order[g.turnIdx] || null, dice: g.dice, moveBudget: g.moveBudget,
    extras: g.extras, winner: g.winner,
    mafiaResolved: !!g.mafiaResolved,
    mafiaWin: !!g.mafiaWin,
    mafiaWinners: g.phase === PHASE.OVER ? (g.mafiaWinners || null) : null,
    mafiaInProgress: !!m,
    mafia: mafiaView,
    mafiaReport: g.mafiaReport || null,
    spyRevealAlert: g.mode === 'mafia' ? (g.spyRevealAlert || null) : null,
    solution: g.phase === PHASE.OVER ? g.solution : null,
    pending: pendingView,
    endAfterRound: g.endAfterRound || null,
    // التوقع النهائي (كرت قرّبت): من المطلوب منهم، ومن سجّل، وهل أنا منهم
    final: g.final ? {
      round: g.final.round,
      voters: g.final.voters,
      mine: g.final.voters.includes(pid),
      done: !!g.final.guesses[pid],
      submitted: g.final.voters.filter(id => g.final.guesses[id]).length,
      total: g.final.voters.length,
      names: g.final.voters.map(id => g.players.find(x => x.id === id)?.name || '—'),
    } : null,
    finalScores: g.phase === PHASE.OVER ? (g.finalScores || null) : null,
    revealAt: g.revealAt || null,
    elimination: g.elimination ? {
      ...g.elimination,
      mafiaRole: g.players.find(x => x.id === g.elimination.id)?.mafiaRole || null,
    } : null,
    bodyMoved: g.bodyMoved || null,
    question: g.question ? {
      askerId: g.question.askerId, place: g.question.place, items: g.question.items || null,
      answererId: g.question.answerer,
      options: g.question.answerer === pid ? g.question.options : null,
      answered: !!g.question.answer,
      askedAt: g.question.askedAt || null,
      character: g.question.character, weapon: g.question.weapon,
      answerCard: g.question.answer && (g.question.answer.by === pid || g.question.askerId === pid)
        ? g.question.answer.card : null,
      answerBy: g.question.answer?.by || null,
      passed: g.question.passed || [],
    } : null,
    me: me ? {
      id: me.id, name: me.name, hand: me.hand, pos: me.pos, notes: me.notes,
      seat: me.seat,
      seen: me.seen, heldCards: me.heldCards, status: me.status,
      isHost: me.isHost, orderRoll: me.orderRoll, notesReady: me.notesReady,
      mustAccuse: !!me.mustAccuse,
      lastDrawn: me.lastDrawn || null,
      lastYellow: me.lastYellow || null,
      notice: me.notice || null,
      atAboTayeb: me.pos === M.ABO_TAYEB,
      blockedAccuse: me.blockedAccuse >= g.round,
      mafiaRole: g.mode === 'mafia' ? (me.mafiaRole || null) : null,
      mafiaPrivateMsg: me.mafiaPrivateMsg || null,
      mafiaInspects: me.mafiaRole === 'detective' ? (me.mafiaInspects || []) : [],
      spyReveal: g.mode === 'mafia' ? (me.spyReveal || null) : null,
      spyReveals: g.mode === 'mafia' ? (me.spyReveals || []) : [],
      reachable: g.phase === PHASE.MOVE && g.order[g.turnIdx] === pid
        ? [...M.reachable(me.pos, g.moveBudget, me.status === 'farari').keys()] : [],
    } : null,
    players: g.players.map(p => ({
      id: p.id, name: p.name, pos: p.pos, status: p.status, connected: p.connected,
      seat: p.seat,
      isHost: p.isHost, orderRoll: p.orderRoll, notesReady: p.notesReady,
      handCount: p.hand.length, heldCount: p.heldCards.length,
      hand: (p.revealed || g.phase === PHASE.OVER) ? p.hand : null,
      mafiaRole: (g.mode === 'mafia' && (p.revealed || g.phase === PHASE.OVER)) ? (p.mafiaRole || null) : null,
    })),
  };
}

// ============================================================
//  أدوات الطور المحلي (جهاز واحد، بلا إنترنت)
//  ------------------------------------------------------------
//  هذه الدوال لا يستدعيها السيرفر إطلاقاً؛ يستعملها فقط مشغّل
//  اللعب المحلي في المتصفح (public/local/local.js) حين يريد
//  اللاعبون تشغيل بعض عناصر اللعبة واقعياً وبعضها على الجهاز:
//   • rollDiceManual  — نرد واقعي: تُدخَل قيمتا النرد يدوياً.
//   • setStarter      — تحديد الدور واقعياً: اختيار من يبدأ بلا رمي على الجهاز.
//   • askDirect       — خريطة واقعية: السؤال عن مكان دون دخول بابه على الخريطة.
//   • askOpen/recordOpenAnswer — كروت واقعية: سؤال وجواب بلا معرفة أيادي اللاعبين.
// ============================================================

/** رمية نرد واقعية: اللاعب أدخل القيمتين بنفسه (1–6). */
export function rollDiceManual(g, pid, d1, d2) {
  if (g.phase === PHASE.FINAL) return { err: 'التوقع النهائي جارٍ' };
  const p = cur(g);
  if (!p || p.id !== pid || g.phase !== PHASE.ROLL) return { err: 'ليس دورك' };
  if (p.status === 'muabbad') return { err: 'أنت محكوم بالمؤبد — لا يمكنك التنقل' };
  const ok = n => Number.isInteger(n) && n >= 1 && n <= 6;
  if (!ok(d1) || !ok(d2)) return { err: 'قيمة كل نرد من 1 إلى 6' };
  return applyDice(g, p, [d1, d2]);
}

/**
 * تحديد الدور واقعياً (دون رمي نرد على الجهاز): يُختار صاحب أكبر
 * مجموع، ويكمل الدور بترتيب الجلوس عكس عقارب الساعة منه.
 */
export function setStarter(g, pid) {
  if (g.phase !== PHASE.ORDER) return { err: 'انتهى طور تحديد الدور' };
  const seat = g.players.map(x => x.id);
  const i0 = seat.indexOf(pid);
  if (i0 < 0) return { err: 'لاعب غير موجود' };
  g.order = [...seat.slice(i0), ...seat.slice(0, i0)];
  g.turnIdx = 0;
  g.phase = PHASE.ROLL;
  const p = g.players[i0];
  log(g, `${p.name} يبدأ اللعب كـ"المستجوب" (حسب رميتكم الواقعية).`);
  return { ok: true };
}

/**
 * سؤال مع خريطة واقعية (الخريطة غير مفعّلة على الجهاز): اللاعب الواقف
 * في دوره يختار المكان الذي دخله واقعياً ويطرح سؤاله مباشرة، دون أن
 * يكون قد دخل باب المكان على خريطة الجهاز.
 */
export function askDirect(g, pid, character, weapon, place) {
  const p = cur(g);
  if (!p || p.id !== pid) return { err: 'ليس دورك' };
  if (![PHASE.ROLL, PHASE.MOVE, PHASE.ASK].includes(g.phase)) return { err: 'لا يمكنك السؤال الآن' };
  if (p.status !== 'active' && p.status !== 'farari') return { err: 'لا يمكنك السؤال الآن' };
  if (!PLACES.find(x => x.id === place)) return { err: 'مكان غير صالح' };
  g.phase = PHASE.ASK;
  g.question = { askerId: pid, place, character: null, weapon: null };
  return ask(g, pid, character, weapon);
}

/** إلغاء سؤالٍ قبل طرحه (خريطة واقعية) والعودة لقائمة إجراءات الدور */
export function cancelDirectAsk(g, pid) {
  const p = cur(g);
  if (!p || p.id !== pid || g.phase !== PHASE.ASK) return { err: 'لا شيء لإلغائه' };
  if (g.question?.character || g.question?.weapon) return { err: 'طُرح السؤال بالفعل' };
  log(g, `${p.name} عدل عن طرح السؤال.`);
  g.question = null;
  g.phase = PHASE.ROLL;
  return { ok: true };
}

/**
 * سؤال مع كروت واقعية (توزيع الكروت غير مفعّل على الجهاز): لا يعرف
 * المحرك أيادي اللاعبين، فيكتفي بتسجيل السؤال، ويُترك تحديد المجيب
 * والكرت المكشوف للاعبين أنفسهم (انظر recordOpenAnswer).
 */
export function askOpen(g, pid, character, weapon, place) {
  const p = cur(g);
  if (!p || p.id !== pid) return { err: 'ليس دورك' };
  if (![PHASE.ROLL, PHASE.MOVE, PHASE.ASK].includes(g.phase)) return { err: 'لا يمكنك السؤال الآن' };
  if (p.status !== 'active' && p.status !== 'farari') return { err: 'لا يمكنك السؤال الآن' };
  if (!PLACES.find(x => x.id === place)) return { err: 'مكان غير صالح' };
  if (!CHARACTERS.find(x => x.id === character) || !WEAPONS.find(x => x.id === weapon))
    return { err: 'اختر شخصية وسلاحاً' };
  const items = [character, weapon, place];
  g.question = {
    askerId: pid, place, character, weapon, items,
    queue: [], idx: 0, answerer: null, answer: null, askedAt: Date.now(), passed: [],
    open: true,           // سؤال «بأيادٍ واقعية» — لا جولة إجابة آلية
  };
  g.phase = PHASE.ANSWER;
  logQA(g, `❓ ${p.name} سأل عن: ${items.map(nameOf).join(' + ')}`);
  return { ok: true };
}

/**
 * تسجيل نتيجة سؤال «بأيادٍ واقعية» بعد أن أجاب اللاعبون وجهياً:
 *  - byId = null: لا أحد يملك أياً من العناصر.
 *  - byId: من كشف كرتاً للسائل. وcardId (اختياري) يسجّل الكرت الذي
 *    كُشف فعلاً ليظهر في «ما كُشف لك» عند السائل وفي محضره تلقائياً.
 */
export function recordOpenAnswer(g, byId = null, cardId = null) {
  const q = g.question;
  if (!q || !q.open || g.phase !== PHASE.ANSWER) return { err: 'لا يوجد سؤال مفتوح' };
  if (q.answer || q.done) return { err: 'سُجّلت الإجابة بالفعل' };
  const asker = g.players.find(x => x.id === q.askerId);
  q.done = true;
  if (!byId) {
    q.passed = alive(g).filter(x => x.id !== q.askerId).map(x => x.name);
    logQA(g, '❗ لا يوجد إجابة على السؤال!');
    toNotes(g);
    return { ok: true, noAnswer: true };
  }
  const by = g.players.find(x => x.id === byId);
  if (!by || by.id === q.askerId) return { err: 'اختر لاعباً آخر' };
  q.passed = [];
  q.answer = { by: byId, card: cardId || null };
  if (cardId) reveal(g, asker, cardId, by.name, 'إجابة');
  logQA(g, `✅ ${by.name} كشف كرتاً لـ${asker.name}.`);
  toNotes(g);
  return { ok: true };
}
