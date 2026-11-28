import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGameServer } from '../server/index.js';
import * as D from '../shared/data.js';
import * as E from '../shared/engine.js';
import { browserHarness, settle } from './helpers/browser.js';

const ONE_HOUR = 60 * 60 * 1000;

/**
 * عميل Socket.IO v4 خفيف عبر HTTP polling بدون تبعيات خارجية،
 * لاختبار الخادم الحقيقي (Express + Socket.IO) في الاختبارات الآلية.
 */
async function connectSocketClient(baseUrl) {
  const eioRes = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`);
  assert.equal(eioRes.status, 200);
  const eioText = await eioRes.text();
  assert.equal(eioText[0], '0');
  const { sid } = JSON.parse(eioText.slice(1));

  const postPacket = async pkt => {
    const res = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: pkt,
    });
    assert.equal(res.status, 200);
  };

  await postPacket('40');

  let connected = false;
  let closed = false;
  let nextAckId = 0;
  const ackWaiters = new Map();
  const eventQueues = new Map();
  const eventWaiters = new Map();

  const pushEvent = (name, data) => {
    const waiters = eventWaiters.get(name);
    if (waiters && waiters.length) {
      waiters.shift()(data);
      return;
    }
    if (!eventQueues.has(name)) eventQueues.set(name, []);
    eventQueues.get(name).push(data);
  };

  const handleSioPayload = payload => {
    if (payload.startsWith('40')) {
      connected = true;
      pushEvent('connect', null);
      return;
    }
    if (payload.startsWith('42')) {
      const [ev, data] = JSON.parse(payload.slice(2));
      pushEvent(ev, data);
      return;
    }
    if (payload.startsWith('43')) {
      const m = /^43(\d+)(.*)$/.exec(payload);
      if (!m) return;
      const id = Number(m[1]);
      const args = JSON.parse(m[2]);
      const resolve = ackWaiters.get(id);
      if (resolve) {
        ackWaiters.delete(id);
        resolve(args.length <= 1 ? args[0] : args);
      }
    }
  };

  const abortCtrl = new AbortController();
  const pollLoop = (async () => {
    while (!closed) {
      try {
        const res = await fetch(
          `${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`,
          { signal: abortCtrl.signal },
        );
        if (!res.ok) break;
        const body = await res.text();
        for (const frame of body.split('\x1e')) {
          if (!frame) continue;
          if (frame === '2') {
            if (!closed) await postPacket('3').catch(() => {});
          } else if (frame === '6') {
            // noop
          } else if (frame.startsWith('4')) {
            handleSioPayload(frame);
          }
        }
      } catch {
        break;
      }
    }
  })();

  const waitFor = (eventName, timeoutMs = 4000) => {
    const q = eventQueues.get(eventName);
    if (q && q.length) return Promise.resolve(q.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const arr = eventWaiters.get(eventName) || [];
        const idx = arr.indexOf(onEvent);
        if (idx >= 0) arr.splice(idx, 1);
        reject(new Error(`Timeout waiting for event "${eventName}"`));
      }, timeoutMs);
      const onEvent = data => {
        clearTimeout(timer);
        resolve(data);
      };
      if (!eventWaiters.has(eventName)) eventWaiters.set(eventName, []);
      eventWaiters.get(eventName).push(onEvent);
    });
  };

  if (!connected) await waitFor('connect');

  return {
    emitAck(eventName, payload, timeoutMs = 4000) {
      const id = nextAckId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          ackWaiters.delete(id);
          reject(new Error(`Timeout waiting for ack "${eventName}"`));
        }, timeoutMs);
        ackWaiters.set(id, data => {
          clearTimeout(timer);
          resolve(data);
        });
        const args = payload === undefined ? [eventName] : [eventName, payload];
        postPacket(`42${id}${JSON.stringify(args)}`).catch(err => {
          clearTimeout(timer);
          ackWaiters.delete(id);
          reject(err);
        });
      });
    },
    emit(eventName, payload) {
      const args = payload === undefined ? [eventName] : [eventName, payload];
      return postPacket(`42${JSON.stringify(args)}`);
    },
    waitFor,
    async close() {
      closed = true;
      await postPacket('41').catch(() => {});
      abortCtrl.abort();
      await pollLoop.catch(() => {});
    },
  };
}

async function startTestServer(t, opts = {}) {
  let fakeNow = opts.initialNow ?? 1_700_000_000_000;
  const serverOpts = {
    roomTtlMs: opts.roomTtlMs ?? ONE_HOUR,
    now: () => fakeNow,
  };
  if (!opts.useEnvPassword) {
    serverOpts.roomCreatePassword = opts.roomCreatePassword ?? 'zaeem-secret-2026';
  }
  const srv = createGameServer(serverOpts);
  await new Promise(resolve => srv.http.listen(0, '127.0.0.1', resolve));
  const { port } = srv.http.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => { await srv.close(); });
  return {
    srv,
    baseUrl,
    getNow: () => fakeNow,
    advanceTime: ms => { fakeNow += ms; },
  };
}

test('1 & 2 & 3. Create requires server-verified process.env.ROOM_CREATE_PASSWORD; wrong password fails; join by code needs NO password', async t => {
  const prevEnv = process.env.ROOM_CREATE_PASSWORD;
  process.env.ROOM_CREATE_PASSWORD = 'HaraPassword#1';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.ROOM_CREATE_PASSWORD;
    else process.env.ROOM_CREATE_PASSWORD = prevEnv;
  });

  const { srv, baseUrl } = await startTestServer(t, { useEnvPassword: true });

  // حالة التهيئة لا تكشف كلمة المرور إطلاقاً
  const stRes = await fetch(`${baseUrl}/api/room-auth/status`);
  const stJson = await stRes.json();
  assert.equal(stJson.configured, true);
  assert.equal(stJson.ttlMs, ONE_HOUR);
  assert.equal('password' in stJson, false);

  const host = await connectSocketClient(baseUrl);
  t.after(() => host.close());

  // 2. رفض كلمة المرور الخاطئة أو الفارغة وعدم إنشاء أي غرفة
  const bad1 = await host.emitAck('create', { name: 'المضيف', password: 'wrong-password' });
  assert.match(bad1.err, /كلمة المرور غير صحيحة/);
  assert.equal(bad1.code, undefined);
  assert.equal(srv.rooms.size, 0);

  const bad2 = await host.emitAck('create', { name: 'المضيف', password: '' });
  assert.match(bad2.err, /كلمة المرور غير صحيحة/);
  assert.equal(srv.rooms.size, 0);

  // 1. إنشاء الغرفة بكلمة المرور الصحيحة من process.env.ROOM_CREATE_PASSWORD
  const created = await host.emitAck('create', { name: 'أبو شهاب', password: 'HaraPassword#1' });
  assert.ok(created.code && created.code.length === 5);
  assert.ok(created.pid && created.token);
  assert.ok(created.roomExpiresAt - created.roomCreatedAt === ONE_HOUR);
  assert.equal(srv.rooms.size, 1);

  const hostState = await host.waitFor('state');
  assert.equal(hostState.code, created.code);
  assert.equal(hostState.phase, 'lobby');

  // 3. انضمام لاعب آخر باستخدام رمز الغرفة فقط بدون أي كلمة مرور
  const guest = await connectSocketClient(baseUrl);
  t.after(() => guest.close());
  const joined = await guest.emitAck('join', { code: created.code, name: 'عصام' });
  assert.equal(joined.err, undefined);
  assert.equal(joined.code, created.code);
  assert.ok(joined.pid && joined.token);

  const guestState = await guest.waitFor('state');
  assert.equal(guestState.players.length, 2);
  assert.deepEqual(guestState.players.map(p => p.name), ['أبو شهاب', 'عصام']);
});

test('Missing or empty ROOM_CREATE_PASSWORD rejects room creation and /api/room-auth/setup is completely removed', async t => {
  const prevEnv = process.env.ROOM_CREATE_PASSWORD;
  t.after(() => {
    if (prevEnv === undefined) delete process.env.ROOM_CREATE_PASSWORD;
    else process.env.ROOM_CREATE_PASSWORD = prevEnv;
  });

  for (const val of [undefined, '']) {
    if (val === undefined) delete process.env.ROOM_CREATE_PASSWORD;
    else process.env.ROOM_CREATE_PASSWORD = val;

    const { srv, baseUrl } = await startTestServer(t, { useEnvPassword: true });

    const st1 = await (await fetch(`${baseUrl}/api/room-auth/status`)).json();
    assert.equal(st1.configured, false);

    // مسار الإعداد محذوف بالكامل ولا يسمح لأي زائر بتعيين كلمة مرور
    const setupRes = await fetch(`${baseUrl}/api/room-auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'VisitorPass99' }),
    });
    assert.equal(setupRes.status, 404);

    const host = await connectSocketClient(baseUrl);
    const rej1 = await host.emitAck('create', { name: 'مضيف', password: 'VisitorPass99' });
    assert.equal(rej1.notConfigured, true);
    assert.match(rej1.err, /غير مهيّأة/);
    assert.equal(rej1.code, undefined);
    assert.equal(srv.rooms.size, 0);

    const rej2 = await host.emitAck('create', { name: 'مضيف', password: '' });
    assert.equal(rej2.notConfigured, true);
    assert.equal(srv.rooms.size, 0);

    await host.close();
  }

  // التحقق من عدم وجود أي واجهة أو مسار إعداد لكلمة المرور في app.js أو server/index.js
  const [appJs, serverJs] = await Promise.all([
    readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../server/index.js', import.meta.url), 'utf8'),
  ]);
  assert.equal(appJs.includes('/api/room-auth/setup'), false);
  assert.equal(appJs.includes('cp-setup'), false);
  assert.equal(serverJs.includes('/api/room-auth/setup'), false);
  assert.equal(serverJs.includes('claimedAuth'), false);

  // التحقق من رسالة الواجهة عند عودة configured: false
  const h = await browserHarness(t);
  h.window.fetch = async () => ({ ok: true, json: async () => ({ configured: false, ttlMs: ONE_HOUR }) });
  h.$('#name').value = 'زائر';
  h.$('#btn-create').click();
  await settle(30);
  assert.equal(h.$('#modal').classList.contains('open'), true);
  assert.match(h.$('#m-body').textContent, /غير مهيّأة/);
  assert.equal(h.$('#cp-setup'), null);
  assert.equal(h.$('#cp-pass'), null);
});

test('4. Rooms expire and are deleted after 60 minutes (both active and empty/disconnected rooms)', async t => {
  const { srv, baseUrl, advanceTime } = await startTestServer(t, { roomCreatePassword: 'p1234' });

  const host = await connectSocketClient(baseUrl);
  t.after(() => host.close());
  const r1 = await host.emitAck('create', { name: 'أحمد', password: 'p1234' });
  await host.waitFor('state');

  const guest = await connectSocketClient(baseUrl);
  t.after(() => guest.close());
  const j1 = await guest.emitAck('join', { code: r1.code, name: 'سالم' });
  await guest.waitFor('state');

  // إنشاء غرفة ثانية ثم مغادرة اللاعب الوحيد منها لاختبار حذف الغرف الفارغة بعد ساعة
  const host2 = await connectSocketClient(baseUrl);
  t.after(() => host2.close());
  const r2 = await host2.emitAck('create', { name: 'منفرد', password: 'p1234' });
  await host2.waitFor('state');
  await host2.emit('leaveRoom');
  await settle(50);
  assert.equal(srv.rooms.size, 2);

  // بعد 59 دقيقة: الغرفتان ما زالتا صالحتين
  advanceTime(59 * 60 * 1000);
  assert.equal(srv.cleanupExpiredRooms(), 0);
  assert.equal(srv.rooms.size, 2);

  // الاستئناف قبل مرور الساعة ينجح للغرفة الفارغة أيضاً
  const earlyResume = await host2.emitAck('resume', { code: r2.code, pid: r2.pid, token: r2.token, name: 'منفرد' });
  assert.equal(earlyResume.ok, true);
  await host2.emit('leaveRoom');
  await settle(50);

  // عند الدقيقة 60: تُحذف الغرفتان تلقائياً (النشطة والفارغة) ويصل إشعار للمتصلين
  advanceTime(60 * 1000);
  const expiredPromise = guest.waitFor('roomExpired');
  const removed = srv.cleanupExpiredRooms();
  assert.equal(removed, 2);
  assert.equal(srv.rooms.size, 0);

  const expiredMsg = await expiredPromise;
  assert.equal(expiredMsg.code, r1.code);
  assert.match(expiredMsg.msg, /60 دقيقة/);

  // أي محاولة انضمام أو استئناف لاحقاً ببيانات محفوظة تُرفض من الخادم
  const joinExpired = await guest.emitAck('join', { code: r1.code, name: 'سالم', pid: j1.pid, token: j1.token });
  assert.ok(joinExpired.err);

  const resumeExpired = await host.emitAck('resume', { code: r1.code, pid: r1.pid, token: r1.token, name: 'أحمد' });
  assert.equal(resumeExpired.expired, true);
  assert.ok(resumeExpired.err);
});

test('5. UI "العودة للغرفة السابقة" is valid only within 1 hour and hidden after expiry', async t => {
  const h = await browserHarness(t);

  // افتراضياً بلا جلسة محفوظة: الزر مخفي
  assert.equal(h.$('#btn-resume').hidden, true);

  // نافذة إنشاء الغرفة تطلب كلمة المرور ولا تغلق عند الخطأ
  h.$('#name').value = 'أبو بدر';
  h.$('#btn-create').click();
  await settle(30);
  assert.equal(h.$('#modal').classList.contains('open'), true);
  assert.ok(h.$('#cp-pass'));

  const origEmit = h.socket.emit.bind(h.socket);
  h.socket.emit = (name, payload, cb) => {
    origEmit(name, payload, cb);
    if (name === 'create') {
      if (payload.password !== 'ok-pass') {
        cb({ err: 'كلمة المرور غير صحيحة' });
      } else {
        const createdAt = Date.now();
        cb({
          code: 'HARA9',
          pid: 'p-host',
          token: 'tok-host',
          roomCreatedAt: createdAt,
          roomExpiresAt: createdAt + ONE_HOUR,
        });
      }
    }
  };

  h.$('#cp-pass').value = 'bad-pass';
  h.$('#cp-go').click();
  assert.equal(h.$('#modal').classList.contains('open'), true);
  assert.equal(h.$('#cp-err').hidden, false);
  assert.match(h.$('#cp-err').textContent, /غير صحيحة/);
  assert.equal(h.$('#btn-resume').hidden, true);

  h.$('#cp-pass').value = 'ok-pass';
  h.$('#cp-go').click();
  await settle(30);
  assert.equal(h.$('#modal').classList.contains('open'), false);
  assert.equal(h.$('#btn-resume').hidden, false);
  assert.match(h.$('#btn-resume').textContent, /HARA9/);

  // الانضمام بكود الغرفة لا يفتح نافذة كلمة مرور
  h.$('#code').value = 'JOIN1';
  h.$('#btn-join').click();
  const joinEmit = h.emitted.findLast(e => e.name === 'join');
  assert.equal(joinEmit.args[0].code, 'JOIN1');
  assert.equal('password' in joinEmit.args[0], false);

  // محاكاة مرور أكثر من ساعة على الجلسة المحفوظة في المتصفح
  const stale = {
    code: 'OLD99',
    pid: 'p1',
    token: 't1',
    name: 'قديم',
    roomCreatedAt: Date.now() - ONE_HOUR - 5000,
    roomExpiresAt: Date.now() - 5000,
  };
  h.window.localStorage.setItem('zaeem.session', JSON.stringify(stale));
  h.window.__dbg.updateResumeBtn();
  assert.equal(h.$('#btn-resume').hidden, true);
  assert.equal(h.window.__dbg.getSes(), null);
  assert.equal(h.window.localStorage.getItem('zaeem.session'), null);

  // حتى لو بقيت بيانات صالحة ظاهرياً ورفضها الخادم بانتهاء الصلاحية: يُمسح الزر وتُمسح الجلسة
  const validLooking = {
    code: 'EXP88',
    pid: 'p2',
    token: 't2',
    name: 'مستخدم',
    roomCreatedAt: Date.now(),
    roomExpiresAt: Date.now() + ONE_HOUR,
  };
  h.window.localStorage.setItem('zaeem.session', JSON.stringify(validLooking));
  h.window.__dbg.updateResumeBtn();
  assert.equal(h.$('#btn-resume').hidden, false);

  h.socket.emit = (name, payload, cb) => {
    origEmit(name, payload, cb);
    if (name === 'resume') cb({ err: 'انتهت صلاحية هذه الغرفة', expired: true });
  };
  h.$('#btn-resume').click();
  assert.equal(h.$('#btn-resume').hidden, true);
  assert.equal(h.window.localStorage.getItem('zaeem.session'), null);
});

test('6. Mafia mode and Local mode are completely removed from UI, data, engine, and server', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const appJs = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

  for (const removed of [
    'btn-create-mafia', 'btn-local', 'scr-local-setup', 'scr-local-game',
    'lb-modebar', 'lb-mafia-opts', 'g-mode', 'local/local.js',
  ]) {
    assert.equal(html.includes(removed), false, `index.html should not contain ${removed}`);
  }

  for (const removed of ['MAFIA_CARDS', 'mafia_vote', 'mafia_night', 'kashf_jasous']) {
    assert.equal(appJs.includes(removed), false, `app.js should not contain ${removed}`);
  }

  assert.equal('MAFIA_CARDS' in D, false);
  assert.equal(D.HELP_CARDS.some(c => c.key === 'kashf_jasous'), false);
  assert.equal('MAFIA_VOTE' in E.PHASE, false);
  assert.equal('MAFIA_NIGHT' in E.PHASE, false);
  assert.equal('setGameMode' in E, false);
  assert.equal('askDirect' in E, false);

  const g = E.createGame('CLSSC');
  assert.equal('mode' in g, false);
  assert.equal(g.phase, E.PHASE.LOBBY);
});

test('7. Full classic multiplayer flow + reconnect within 1 hour over real Socket.IO', async t => {
  const { srv, baseUrl } = await startTestServer(t, { roomCreatePassword: 'classic-pass' });

  const p1 = await connectSocketClient(baseUrl);
  const p2 = await connectSocketClient(baseUrl);
  const p3 = await connectSocketClient(baseUrl);
  t.after(() => Promise.all([p1.close(), p2.close(), p3.close()]));

  const c1 = await p1.emitAck('create', { name: 'لاعب 1', password: 'classic-pass' });
  const c2 = await p2.emitAck('join', { code: c1.code, name: 'لاعب 2' });
  const c3 = await p3.emitAck('join', { code: c1.code, name: 'لاعب 3' });
  assert.ok(c1.code && c2.pid && c3.pid);

  await p1.emit('start');
  await p1.emit('rollOrder');
  await p2.emit('rollOrder');
  await p3.emit('rollOrder');
  await settle(80);

  const g = srv.rooms.get(c1.code);
  assert.equal(g.phase, E.PHASE.ROLL);
  const turnPid = E.cur(g).id;
  const sockets = { [c1.pid]: p1, [c2.pid]: p2, [c3.pid]: p3 };

  // رمي النرد والحركة في الطور الأساسي
  await sockets[turnPid].emit('roll');
  await settle(60);
  assert.ok([E.PHASE.MOVE, E.PHASE.ROLL].includes(g.phase));
  if (g.phase === E.PHASE.MOVE) {
    const view = E.viewFor(g, turnPid);
    assert.ok(view.me.reachable.length > 0);
    await sockets[turnPid].emit('move', view.me.reachable[0]);
    await settle(60);
  }

  // اختبار الانقطاع والاستئناف ضمن ساعة واحدة (يبقى اللاعب ومقعده وكروته كما هي)
  const beforeHand = [...g.players.find(p => p.id === c2.pid).hand];
  await p2.close();
  await settle(50);
  assert.equal(g.players.find(p => p.id === c2.pid).connected, false);

  const p2Re = await connectSocketClient(baseUrl);
  t.after(() => p2Re.close());
  const res = await p2Re.emitAck('resume', {
    code: c1.code, pid: c2.pid, token: c2.token, name: 'لاعب 2',
  });
  assert.equal(res.ok, true);
  const reState = await p2Re.waitFor('state');
  assert.deepEqual(reState.me.hand, beforeHand);
  assert.equal(g.players.find(p => p.id === c2.pid).connected, true);

  // كشف الجريمة الصحيح يُنهي اللعبة ويُعلن زعيم الحارة
  await p1.emit('accuse', { ...g.solution });
  await settle(60);
  assert.equal(g.phase, E.PHASE.OVER);
  assert.equal(g.winner, c1.pid);
});
