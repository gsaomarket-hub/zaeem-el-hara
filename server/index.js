import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import * as E from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });

// إعداد التخزين المؤقت الذكي: تخزين الوسائط والصوتيات والصور لتحميل فوري، مع التحقق السريع من ملفات الكود
app.use((req, res, next) => {
  if (req.url.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  }
  next();
});

app.use(express.static(path.join(__dirname, '..', 'public'), { etag: true, maxAge: 0 }));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared'), { etag: true, maxAge: 0 }));

const rooms = new Map();
const CODE = () => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)];
  return rooms.has(s) ? CODE() : s;
};
const newToken = () => crypto.randomBytes(16).toString('hex');   // 128 بت — سرّ الاستئناف

// مهلات الحراس (قابلة للضبط عبر البيئة لتسريع الاختبارات)
const ORDER_AUTO_MS  = +process.env.ORDER_AUTO_MS  || 45e3;   // رمي تلقائي عن المنقطعين في طور الترتيب
const OFF_TURN_MS    = +process.env.OFF_TURN_MS    || 60e3;   // تجاوز دور اللاعب المنقطع
const LOBBY_GHOST_MS = +process.env.LOBBY_GHOST_MS || 10 * 60e3; // بقاء مقعد المنقطع في الردهة

function push(code) {
  const g = rooms.get(code); if (!g) return;
  for (const p of g.players)
    if (p.connected && p.sid) io.to(p.sid).emit('state', E.viewFor(g, p.id));
}

// إن كان المضيف منقطعاً، انقل رتبة المضيف لأول لاعب متصل
function transferHost(g) {
  const host = g.players.find(p => p.isHost);
  if (host?.connected) return;
  if (host) host.isHost = false;
  const next = g.players.find(p => p.connected);
  if (next) next.isHost = true;
}

io.on('connection', sock => {
  let room = null;    // رمز الغرفة التي ينتمي إليها هذا الاتصال
  let myPid = null;   // هوية اللاعب الدائمة — تبقى ثابتة مهما تحدّثت الصفحة

  const me = () => rooms.get(room)?.players.find(p => p.id === myPid) || null;

  // افصل هذا الاتصال عن أي غرفة كان مرتبطاً بها (تبويب/غرفة سابقة)
  const detach = () => {
    const g = rooms.get(room);
    if (g) {
      const p = g.players.find(x => x.id === myPid && x.sid === sock.id);
      if (p) {
        p.connected = false; p.sid = null; p.offAt = Date.now();
        transferHost(g);
        push(room);
      }
      sock.leave(room);
    }
    room = null; myPid = null;
  };

  const guard = fn => (...a) => {
    const g = rooms.get(room);
    if (!g || !me()) return sock.emit('err', 'لست في غرفة');
    try { const r = fn(g, ...a); if (r?.err) sock.emit('err', r.err); } catch (e) { console.error(e); sock.emit('err', 'خطأ في الخادم'); }
    push(room);
  };

  const attach = (code, p) => {
    p.sid = sock.id; p.connected = true; p.offAt = null;
    room = code; myPid = p.id; sock.join(code);
  };

  sock.on('create', (arg, cb) => {
    const isObj = arg && typeof arg === 'object';
    const name = isObj ? arg.name : arg;
    const mode = isObj ? arg.mode : 'classic';
    const mafiaStartRound = isObj ? arg.mafiaStartRound : undefined;
    detach();
    const pid = newToken();
    const g = E.createGame(CODE(), mode, { mafiaStartRound });
    const r = E.addPlayer(g, pid, name || 'لاعب');
    if (r.err) return cb?.({ err: r.err });
    rooms.set(g.code, g);
    r.player.token = newToken();
    attach(g.code, r.player);
    cb?.({ code: g.code, pid, token: r.player.token }); push(g.code);
  });

  sock.on('join', ({ code, name, pid, token }, cb) => {
    code = (code || '').toUpperCase().trim();
    const g = rooms.get(code);
    if (!g) return cb?.({ err: 'رمز الغرفة غير صحيح' });

    // إن كانت اللعبة بدأت بالفعل: هل هذا لاعب عائد يستأنف مقعده؟
    if (g.phase !== 'lobby') {
      let existing = null;
      if (pid && token) existing = g.players.find(p => p.id === pid && p.token === token);
      if (!existing && pid) existing = g.players.find(p => p.id === pid);
      if (!existing && name) existing = g.players.find(p => p.name === name.trim() && !p.connected);

      if (existing) {
        detach();
        attach(code, existing);
        if (!g.players.some(x => x.isHost && x.connected)) {
          g.players.forEach(x => x.isHost = false);
          existing.isHost = true;
        }
        cb?.({ code, pid: existing.id, token: existing.token, resumed: true });
        push(code);
        return;
      }
      return cb?.({ err: 'اللعبة بدأت بالفعل ولا يمكن للاعب جديد الدخول' });
    }

    // طور الردهة (Lobby): هل هو نفس اللاعب يعود؟
    let existing = null;
    if (pid && token) existing = g.players.find(p => p.id === pid && p.token === token);
    if (!existing && pid) existing = g.players.find(p => p.id === pid);
    if (existing) {
      existing.name = name || existing.name;
      detach();
      attach(code, existing);
      if (!g.players.some(x => x.isHost && x.connected)) {
        g.players.forEach(x => x.isHost = false);
        existing.isHost = true;
      }
      cb?.({ code, pid: existing.id, token: existing.token });
      push(code);
      return;
    }

    const newPid = pid || newToken();
    const r = E.addPlayer(g, newPid, name || 'لاعب');
    if (r.err) return cb?.({ err: r.err });
    detach();
    r.player.token = token || newToken();
    attach(code, r.player);
    cb?.({ code, pid: newPid, token: r.player.token }); push(code);
  });

  // استئناف جلسة سابقة بعد تحديث الصفحة، الخروج للشاشة الرئيسية، أو عودة الاتصال.
  // نتعرّف على اللاعب بهويته وسره الدائم ليستعيد مقعده وكروته ومحضر تحقيقه ودوره.
  sock.on('resume', (d = {}, cb) => {
    const code = (d.code || '').toUpperCase().trim();
    const g = rooms.get(code);
    if (!g)
      return cb?.({ err: 'لم تعد هذه الغرفة موجودة — أنشئ لعبة جديدة أو انضم برمزها' });

    let p = null;
    if (d.pid && d.token) p = g.players.find(x => x.id === d.pid && x.token === d.token);
    if (!p && d.pid) p = g.players.find(x => x.id === d.pid);
    if (!p && d.name) p = g.players.find(x => x.name === d.name.trim() && !x.connected);

    if (!p) {
      if (g.phase === 'lobby') {
        const pid = d.pid || newToken();
        const r = E.addPlayer(g, pid, d.name || 'لاعب');
        if (r.err) return cb?.({ err: r.err });
        p = r.player;
        p.token = d.token || newToken();
      } else {
        return cb?.({ err: 'لم نتمكن من استعادة مقعدك في هذه الغرفة (ربما بدأت اللعبة بلاعبين آخرين)' });
      }
    }

    detach();
    attach(code, p);
    // استعادة رتبة المضيف إن لم يكن هناك مضيف متصل
    if (!g.players.some(x => x.isHost && x.connected)) {
      g.players.forEach(x => x.isHost = false);
      p.isHost = true;
    }

    cb?.({ ok: true, code, pid: p.id, token: p.token, isHost: p.isHost });
    push(code);
  });

  sock.on('setMode',            guard((g, mode) => E.setGameMode(g, myPid, mode)));
  sock.on('setMafiaStartRound', guard((g, rounds) => E.setMafiaStartRound(g, myPid, rounds)));
  sock.on('start', guard(g => {
    if (!me()?.isHost) return { err: 'المضيف فقط يبدأ اللعبة' };
    g.orderStartedAt = Date.now();
    return E.startGame(g);
  }));
  sock.on('rollOrder',       guard(g => E.rollForOrder(g, myPid)));
  sock.on('roll',            guard(g => E.rollDice(g, myPid)));
  sock.on('move',            guard((g, to) => E.movePlayer(g, myPid, to)));
  sock.on('ask',             guard((g, d) => E.ask(g, myPid, d.character, d.weapon)));
  sock.on('answer',          guard((g, c) => E.answer(g, myPid, c)));
  sock.on('notes',           guard((g, n) => E.saveNotes(g, myPid, n)));
  sock.on('notesReady',      guard(g => E.notesReady(g, myPid)));
  sock.on('accuse',          guard((g, d) => E.accuse(g, myPid, d)));
  sock.on('resolve',         guard((g, d) => {
    const r = E.resolvePending(g, myPid, d);
    if (g.bodyMoved && room) io.to(room).emit('bodyMoved', g.bodyMoved);
    return r;
  }));
  sock.on('useHeld',         guard((g, d) => E.useHeld(g, myPid, d.card, d)));
  sock.on('endTurn',         guard(g => E.forceEndTurn(g, myPid)));
  sock.on('continueTurn',    guard(g => E.continueTurn(g, myPid)));
  sock.on('mafiaVote',       guard((g, targetId) => E.mafiaVote(g, myPid, targetId)));
  sock.on('mafiaRevote',     guard(g => E.mafiaRevote(g, myPid)));
  sock.on('mafiaConfirmVote',guard(g => E.mafiaConfirmVote(g, myPid)));
  sock.on('mafiaNightAction',guard((g, payload) => E.mafiaNightAction(g, myPid, payload)));

  sock.on('leaveRoom', () => {
    const g = rooms.get(room);
    if (g) {
      const p = g.players.find(p => p.id === myPid);
      if (p) {
        p.connected = false;
        p.sid = null;
        p.offAt = Date.now();
        transferHost(g);
        push(room);
      }
    }
    detach();
  });

  sock.on('disconnect', () => {
    const g = rooms.get(room);
    if (g) {
      const match = p => p.id === myPid && p.sid === sock.id;
      const p = g.players.find(match);
      if (p) {
        // اللاعب يبقى في مكانه (كروته ودوره محفوظان) ليستأنف متى عاد —
        // حتى لو حدّث الصفحة في منتصف دوره. تنظيف الردهة يتكفل بمن لا يعود.
        p.connected = false; p.sid = null; p.offAt = Date.now();
        transferHost(g);
        push(room);
      }
    }
    room = null; myPid = null;
  });
});

// حارس المبارزات: عرض النتيجة ثم التطبيق، ورمي تلقائي عن المتأخرين
setInterval(() => {
  for (const [code, g] of rooms) {
    const pd = g.pending;
    // حماية شاملة: طور "help" بلا إجراء معلّق = تعليق ⟵ أنهِ الدور
    if (g.phase === 'help' && !pd) {
      g.helpStuckSince = g.helpStuckSince || Date.now();
      if (Date.now() - g.helpStuckSince > 5000) {
        g.helpStuckSince = null;
        E.endTurn(g);
        push(code);
      }
      continue;
    }
    g.helpStuckSince = null;
    if (pd?.type !== 'roll_off') continue;
    // انتهت مهلة عرض النردين ⟵ طبّق قاعدة الكرت
    if (pd.done && Date.now() >= (pd.finishAt || 0)) {
      E.finishRollOff(g);
      push(code);
      continue;
    }
    // اكتملت الرميات لكن لم تُعلَّم done (سباق نادر) ⟵ أنهِ المبارزة
    if (!pd.done && pd.waiting?.every(id => pd.rolls?.[id] != null)) {
      E.finishRollOff(g, true);
      push(code);
      continue;
    }
    // لاعب متأخر عن الرمي ⟵ ارمِ عنه
    if (!pd.done && pd.startedAt && Date.now() - pd.startedAt > 30000) {
      for (const id of [...pd.waiting]) if (pd.rolls[id] == null) E.autoRoll(g, id);
      push(code);
    }
  }
}, 1000);

// حارس طور الترتيب: من انقطع قبل أن يرمي نرد البدء لا يجمّد بداية اللعبة —
// يُرمى عنه تلقائياً بعد مهلة كافية لعودته.
setInterval(() => {
  for (const [code, g] of rooms) {
    if (g.phase !== 'order') continue;
    if (Date.now() - (g.orderStartedAt || 0) < ORDER_AUTO_MS) continue;
    let changed = false;
    for (const p of g.players)
      if (p.orderRoll === null && !p.connected) {
        E.rollForOrder(g, p.id);
        E.log(g, `⏳ رُمي نرد البدء عن ${p.name} (منقطع).`);
        changed = true;
      }
    if (changed) push(code);
  }
}, 1000);

// حارس الدور: اللاعب المنقطع صاحب الدور لا يجمّد اللعبة — يُرمى عنه النرد،
// ثم يُنهى دوره إن لم يعد. مهلة كافية لمن يحدّث الصفحة (تحديث لا يستغرق ثواني).
setInterval(() => {
  for (const [code, g] of rooms) {
    if (!['roll', 'move', 'ask'].includes(g.phase)) { g.offTurn = null; continue; }
    const c = E.cur(g);
    if (!c || c.connected) { g.offTurn = null; continue; }
    if (g.offTurn?.id !== c.id) g.offTurn = { id: c.id, at: Date.now() };
    if (Date.now() - g.offTurn.at < OFF_TURN_MS) continue;
    g.offTurn = null;
    try {
      if (g.phase === 'roll') {
        E.rollDice(g, c.id);
        E.log(g, `⏳ رُمي النرد عن ${c.name} (منقطع).`);
      } else {
        E.forceEndTurn(g, c.id);
        E.log(g, `⏳ أُنهي دور ${c.name} (منقطع).`);
      }
      push(code);
    } catch (e) { console.error(e); }
  }
}, 1000);

// حارس التوقع النهائي (كرت قرّبت): من لم يسجّل توقعه خلال 90 ثانية
// يُحسم عنه بتوقع فارغ كي لا تتجمّد اللعبة عند لاعب منقطع.
setInterval(() => {
  for (const [code, g] of rooms) {
    const f = g.final;
    if (g.phase !== 'final' || !f) continue;
    const able = f.voters.filter(id => {
      const x = g.players.find(y => y.id === id);
      return x && x.status !== 'dead' && x.status !== 'out' && x.connected;
    });
    // كل المتصلين سجّلوا، وبقي منقطعون ⟵ احسم فوراً
    const allConnectedDone = able.length && able.every(id => f.guesses[id]);
    const timedOut = Date.now() - (f.startedAt || 0) > 90000;
    if (allConnectedDone || timedOut) {
      if (timedOut) E.log(g, '⏱️ انتهت مهلة التوقع النهائي — حُسمت بالتوقعات المسجّلة.');
      E.resolveFinalGuess(g);
      push(code);
    }
  }
}, 1000);

// حارس تلقائي: إن بقيت اللعبة في طور الكشف أكثر من 25 ثانية، انتقل تلقائياً
// (ضمانة ألا تتوقف اللعبة لو لم يضغط أحد "التالي")
setInterval(() => {
  for (const [code, g] of rooms) {
    if (g.phase === 'notes' && g.revealAt && Date.now() - g.revealAt > 15000) {
      E.endTurn(g);
      push(code);
    }
  }
}, 1000);

// حارس جلسة المافيا: المنقطعون لا يجمّدون التصويت أو مهام الليل
setInterval(() => {
  for (const [code, g] of rooms) {
    const m = g.mafia;
    if (!m) continue;
    if (g.phase === E.PHASE.MAFIA_VOTE && Date.now() - (m.stageAt || 0) > 25000) {
      let changed = false;
      for (const id of [...m.voters]) {
        const p = g.players.find(x => x.id === id);
        if (!p || p.connected || p.status === 'dead' || p.status === 'out') continue;
        if (m.voteStage === 'casting' && m.votes[id] == null) {
          E.mafiaVote(g, id, 'abstain');
          E.log(g, `⏳ امتناع تلقائي عن ${p.name} (منقطع).`);
          changed = true;
        } else if (m.voteStage === 'review' && m.revoting?.[id]) {
          E.mafiaVote(g, id, 'abstain');
          E.mafiaConfirmVote(g, id);
          E.log(g, `⏳ تأكيد تلقائي عن ${p.name} (منقطع).`);
          changed = true;
        } else if (m.voteStage === 'review' && !m.confirmed[id]) {
          E.mafiaConfirmVote(g, id);
          E.log(g, `⏳ تأكيد تلقائي عن ${p.name} (منقطع).`);
          changed = true;
        }
      }
      if (changed) push(code);
    } else if (g.phase === E.PHASE.MAFIA_NIGHT && Date.now() - (m.stageAt || 0) > 30000) {
      let changed = false;
      for (const p of E.activeNightPlayers(g)) {
        if (!p.connected && !m.nightActions[p.id]) {
          E.mafiaNightAction(g, p.id, { skip: true, _auto: true });
          E.log(g, `⏳ تخطّي مهمة الليل عن ${p.name} (منقطع).`);
          changed = true;
        }
      }
      if (changed) push(code);
    }
  }
}, 1000);

// تنظيف مقاعد الردهة: لاعب انقطع في الردهة ولم يستأنف خلال المهلة يُزال من القائمة
setInterval(() => {
  for (const [code, g] of rooms) {
    if (g.phase !== 'lobby') continue;
    const before = g.players.length;
    g.players = g.players.filter(p => p.connected || Date.now() - (p.offAt || 0) < LOBBY_GHOST_MS);
    if (g.players.length === before) continue;
    if (!g.players.length) { rooms.delete(code); continue; }
    transferHost(g);
    push(code);
  }
}, 60e3);

// تنظيف الغرف المهجورة
setInterval(() => {
  for (const [c, g] of rooms) if (Date.now() - g.createdAt > 6 * 3600e3 && !g.players.some(p => p.connected)) rooms.delete(c);
}, 600e3);

const PORT = process.env.PORT || 3000;
http.listen(PORT, '0.0.0.0', () => {
  // اطبع عناوين الشبكة المحلية ليعرف الأصدقاء بأي رابط ينضمّون
  const nets = os.networkInterfaces();
  const lan = [];
  for (const list of Object.values(nets))
    for (const n of list || [])
      if (n.family === 'IPv4' && !n.internal) lan.push(n.address);

  console.log('\n  🎲  زعيم الحارة يعمل الآن\n');
  console.log(`  على جهازك:        http://localhost:${PORT}`);
  if (lan.length)
    for (const ip of lan)
      console.log(`  لأصدقائك (واي‑فاي): http://${ip}:${PORT}`);
  else
    console.log('  (لم يُعثر على شبكة محلية — استخدم النشر على الإنترنت)');
  console.log('\n  أرسل الرابط لأصدقائك على نفس الشبكة، ثم شارك رمز الغرفة.\n');
});
