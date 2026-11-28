import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import * as E from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOM_TTL_MS = 60 * 60 * 1000; // ساعة واحدة (60 دقيقة)

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest();
}

export function createGameServer(options = {}) {
  const roomTtlMs = Number(options.roomTtlMs) || +process.env.ROOM_TTL_MS || DEFAULT_ROOM_TTL_MS;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const getConfiguredPassword = () => {
    if (options.roomCreatePassword !== undefined) {
      return typeof options.roomCreatePassword === 'function'
        ? String(options.roomCreatePassword() || '')
        : String(options.roomCreatePassword || '');
    }
    return String(process.env.ROOM_CREATE_PASSWORD || '');
  };

  let claimedAuth = null; // { salt, hash } — يُستخدم فقط إذا لم يُحدّد ROOM_CREATE_PASSWORD في البيئة

  const hasConfiguredPassword = () => Boolean(getConfiguredPassword() || claimedAuth);

  const verifyCreatePassword = input => {
    if (typeof input !== 'string' || !input.length) return false;
    const envPw = getConfiguredPassword();
    if (envPw) {
      return crypto.timingSafeEqual(sha256(input), sha256(envPw));
    }
    if (claimedAuth) {
      const derived = crypto.scryptSync(input, claimedAuth.salt, 64);
      return crypto.timingSafeEqual(derived, claimedAuth.hash);
    }
    return false;
  };

  const app = express();
  const http = createServer(app);
  const io = new Server(http, { cors: { origin: '*' } });

  app.use(express.json());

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

  app.get('/api/room-auth/status', (_req, res) => {
    res.json({ configured: hasConfiguredPassword(), ttlMs: roomTtlMs });
  });

  app.post('/api/room-auth/setup', (req, res) => {
    if (hasConfiguredPassword()) {
      return res.status(409).json({ err: 'كلمة المرور مهيّأة بالفعل' });
    }
    const pw = req.body?.password;
    if (typeof pw !== 'string' || pw.length < 4 || pw.length > 128) {
      return res.status(400).json({ err: 'يجب أن تتكون كلمة المرور من 4 أحرف على الأقل' });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(pw, salt, 64);
    claimedAuth = { salt, hash };
    return res.json({ ok: true });
  });

  const rooms = new Map();
  const CODE = () => {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)];
    return rooms.has(s) ? CODE() : s;
  };
  const newToken = () => crypto.randomBytes(16).toString('hex');   // 128 بت — سرّ الاستئناف

  // مهلات الحراس (قابلة للضبط عبر البيئة لتسريع الاختبارات)
  const ORDER_AUTO_MS = +process.env.ORDER_AUTO_MS || 45e3;   // رمي تلقائي عن المنقطعين في طور الترتيب
  const OFF_TURN_MS   = +process.env.OFF_TURN_MS   || 60e3;   // تجاوز دور اللاعب المنقطع

  const isRoomExpired = g => !g || (now() - g.createdAt >= roomTtlMs);

  function expireRoom(code, g) {
    if (!g) { rooms.delete(code); return; }
    io.to(code).emit('roomExpired', {
      code,
      msg: 'انتهت صلاحية هذه الغرفة (مرور 60 دقيقة على إنشائها) وتم حذفها.',
    });
    io.in(code).socketsLeave(code);
    g.players = [];
    g.pending = null;
    g.question = null;
    rooms.delete(code);
  }

  function cleanupExpiredRooms() {
    let removed = 0;
    for (const [code, g] of [...rooms.entries()]) {
      if (isRoomExpired(g)) {
        expireRoom(code, g);
        removed++;
      }
    }
    return removed;
  }

  function push(code) {
    const g = rooms.get(code); if (!g) return;
    if (isRoomExpired(g)) { expireRoom(code, g); return; }
    const expiresAt = g.createdAt + roomTtlMs;
    for (const p of g.players)
      if (p.connected && p.sid) io.to(p.sid).emit('state', { ...E.viewFor(g, p.id), expiresAt });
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

    const me = () => {
      const g = rooms.get(room);
      if (!g || isRoomExpired(g)) return null;
      return g.players.find(p => p.id === myPid) || null;
    };

    // افصل هذا الاتصال عن أي غرفة كان مرتبطاً بها (تبويب/غرفة سابقة)
    const detach = () => {
      const g = rooms.get(room);
      if (g) {
        const p = g.players.find(x => x.id === myPid && x.sid === sock.id);
        if (p) {
          p.connected = false; p.sid = null; p.offAt = now();
          transferHost(g);
          push(room);
        }
        sock.leave(room);
      }
      room = null; myPid = null;
    };

    const guard = fn => (...a) => {
      const g = rooms.get(room);
      if (g && isRoomExpired(g)) {
        expireRoom(room, g);
        room = null; myPid = null;
        return;
      }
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
      const password = isObj ? arg.password : '';

      if (!hasConfiguredPassword()) {
        return cb?.({ err: 'كلمة مرور إنشاء الغرف غير مهيّأة بعد — يرجى تعيينها أولاً', needsSetup: true });
      }
      if (!verifyCreatePassword(password)) {
        return cb?.({ err: 'كلمة المرور غير صحيحة' });
      }

      detach();
      const pid = newToken();
      const g = E.createGame(CODE());
      g.createdAt = now();
      const r = E.addPlayer(g, pid, name || 'لاعب');
      if (r.err) return cb?.({ err: r.err });
      rooms.set(g.code, g);
      r.player.token = newToken();
      attach(g.code, r.player);
      cb?.({
        code: g.code,
        pid,
        token: r.player.token,
        roomCreatedAt: g.createdAt,
        roomExpiresAt: g.createdAt + roomTtlMs,
      });
      push(g.code);
    });

    sock.on('join', ({ code, name, pid, token } = {}, cb) => {
      code = (code || '').toUpperCase().trim();
      const g = rooms.get(code);
      if (!g) return cb?.({ err: 'رمز الغرفة غير صحيح أو انتهت صلاحيتها' });
      if (isRoomExpired(g)) {
        expireRoom(code, g);
        return cb?.({ err: 'انتهت صلاحية هذه الغرفة (مرور 60 دقيقة على إنشائها) وتم حذفها', expired: true });
      }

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
          cb?.({
            code,
            pid: existing.id,
            token: existing.token,
            resumed: true,
            roomCreatedAt: g.createdAt,
            roomExpiresAt: g.createdAt + roomTtlMs,
          });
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
        cb?.({
          code,
          pid: existing.id,
          token: existing.token,
          roomCreatedAt: g.createdAt,
          roomExpiresAt: g.createdAt + roomTtlMs,
        });
        push(code);
        return;
      }

      const newPid = pid || newToken();
      const r = E.addPlayer(g, newPid, name || 'لاعب');
      if (r.err) return cb?.({ err: r.err });
      detach();
      r.player.token = token || newToken();
      attach(code, r.player);
      cb?.({
        code,
        pid: newPid,
        token: r.player.token,
        roomCreatedAt: g.createdAt,
        roomExpiresAt: g.createdAt + roomTtlMs,
      });
      push(code);
    });

    // استئناف جلسة سابقة بعد تحديث الصفحة، الخروج للشاشة الرئيسية، أو عودة الاتصال.
    // نتعرّف على اللاعب بهويته وسره الدائم ليستعيد مقعده وكروته ومحضر تحقيقه ودوره.
    sock.on('resume', (d = {}, cb) => {
      const code = (d.code || '').toUpperCase().trim();
      const g = rooms.get(code);
      if (!g) {
        return cb?.({
          err: 'لم تعد هذه الغرفة موجودة أو انتهت صلاحيتها — أنشئ لعبة جديدة أو انضم برمزها',
          expired: true,
        });
      }
      if (isRoomExpired(g)) {
        expireRoom(code, g);
        return cb?.({
          err: 'انتهت صلاحية هذه الغرفة (مرور 60 دقيقة على إنشائها) وتم حذفها',
          expired: true,
        });
      }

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

      cb?.({
        ok: true,
        code,
        pid: p.id,
        token: p.token,
        isHost: p.isHost,
        roomCreatedAt: g.createdAt,
        roomExpiresAt: g.createdAt + roomTtlMs,
      });
      push(code);
    });

    sock.on('start', guard(g => {
      if (!me()?.isHost) return { err: 'المضيف فقط يبدأ اللعبة' };
      g.orderStartedAt = Date.now();
      return E.startGame(g);
    }));
    sock.on('rollOrder',    guard(g => E.rollForOrder(g, myPid)));
    sock.on('roll',         guard(g => E.rollDice(g, myPid)));
    sock.on('move',         guard((g, to) => E.movePlayer(g, myPid, to)));
    sock.on('ask',          guard((g, d) => E.ask(g, myPid, d.character, d.weapon)));
    sock.on('answer',       guard((g, c) => E.answer(g, myPid, c)));
    sock.on('notes',        guard((g, n) => E.saveNotes(g, myPid, n)));
    sock.on('notesReady',   guard(g => E.notesReady(g, myPid)));
    sock.on('accuse',       guard((g, d) => E.accuse(g, myPid, d)));
    sock.on('resolve',      guard((g, d) => {
      const r = E.resolvePending(g, myPid, d);
      if (g.bodyMoved && room) io.to(room).emit('bodyMoved', g.bodyMoved);
      return r;
    }));
    sock.on('useHeld',      guard((g, d) => E.useHeld(g, myPid, d.card, d)));
    sock.on('endTurn',      guard(g => E.forceEndTurn(g, myPid)));
    sock.on('continueTurn', guard(g => E.continueTurn(g, myPid)));

    sock.on('leaveRoom', () => {
      const g = rooms.get(room);
      if (g) {
        const p = g.players.find(p => p.id === myPid);
        if (p) {
          p.connected = false;
          p.sid = null;
          p.offAt = now();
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
          // اللاعب يبقى في مكانه (كروته ودوره محفوظان) ليستأنف متى عاد ضمن مدة صلاحية الغرفة
          p.connected = false; p.sid = null; p.offAt = now();
          transferHost(g);
          push(room);
        }
      }
      room = null; myPid = null;
    });
  });

  const intervals = [];

  // حارس المبارزات: عرض النتيجة ثم التطبيق، ورمي تلقائي عن المتأخرين
  intervals.push(setInterval(() => {
    for (const [code, g] of rooms) {
      if (isRoomExpired(g)) continue;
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
  }, 1000));

  // حارس طور الترتيب: من انقطع قبل أن يرمي نرد البدء لا يجمّد بداية اللعبة
  intervals.push(setInterval(() => {
    for (const [code, g] of rooms) {
      if (isRoomExpired(g)) continue;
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
  }, 1000));

  // حارس الدور: اللاعب المنقطع صاحب الدور لا يجمّد اللعبة
  intervals.push(setInterval(() => {
    for (const [code, g] of rooms) {
      if (isRoomExpired(g)) continue;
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
  }, 1000));

  // حارس التوقع النهائي (كرت قرّبت)
  intervals.push(setInterval(() => {
    for (const [code, g] of rooms) {
      if (isRoomExpired(g)) continue;
      const f = g.final;
      if (g.phase !== 'final' || !f) continue;
      const able = f.voters.filter(id => {
        const x = g.players.find(y => y.id === id);
        return x && x.status !== 'dead' && x.status !== 'out' && x.connected;
      });
      const allConnectedDone = able.length && able.every(id => f.guesses[id]);
      const timedOut = Date.now() - (f.startedAt || 0) > 90000;
      if (allConnectedDone || timedOut) {
        if (timedOut) E.log(g, '⏱️ انتهت مهلة التوقع النهائي — حُسمت بالتوقعات المسجّلة.');
        E.resolveFinalGuess(g);
        push(code);
      }
    }
  }, 1000));

  // حارس تلقائي: إن بقيت اللعبة في طور الكشف أكثر من 15 ثانية، انتقل تلقائياً
  intervals.push(setInterval(() => {
    for (const [code, g] of rooms) {
      if (isRoomExpired(g)) continue;
      if (g.phase === 'notes' && g.revealAt && Date.now() - g.revealAt > 15000) {
        E.endTurn(g);
        push(code);
      }
    }
  }, 1000));

  // حذف الغرف المنتهية صلاحيتها تلقائياً بعد مرور 60 دقيقة على إنشائها (تشمل المتصلين والغرف الفارغة/المنقطعة)
  intervals.push(setInterval(cleanupExpiredRooms, 1000));

  const close = () => new Promise(resolve => {
    for (const id of intervals) clearInterval(id);
    io.close(() => http.close(() => resolve()));
  });

  return { app, http, io, rooms, roomTtlMs, cleanupExpiredRooms, close };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { http } = createGameServer();
  const PORT = process.env.PORT || 3000;
  http.listen(PORT, '0.0.0.0', () => {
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
}
