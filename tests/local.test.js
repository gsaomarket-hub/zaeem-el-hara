import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../server/engine.js';
import { makeGame } from './helpers/game.js';
import { browserHarness, settle } from './helpers/browser.js';

// ============================================================
//  أدوات المحرك الخاصة بالطور المحلي
// ============================================================

test('rollDiceManual يطبّق القيم اليدوية ويرفض غير الصالحة', () => {
  const g = makeGame();
  assert.equal(E.rollDiceManual(g, 'a', 0, 3).err, 'قيمة كل نرد من 1 إلى 6');
  assert.equal(E.rollDiceManual(g, 'a', 2, 7).err, 'قيمة كل نرد من 1 إلى 6');
  assert.equal(E.rollDiceManual(g, 'b', 2, 3).err, 'ليس دورك');   // ليس دوره
  const r = E.rollDiceManual(g, 'a', 3, 4);
  assert.equal(r.ok, true);
  assert.deepEqual(g.dice, [3, 4]);
  assert.equal(g.moveBudget, 7);
  assert.equal(g.phase, E.PHASE.MOVE);
});

test('setStarter يدوّر الأدوار من المختار ويبدأ اللعب', () => {
  const g = E.createGame('T2');
  ['a', 'b', 'c', 'd'].forEach((id, i) =>
    E.addPlayer(g, id, ['أحمد', 'باسل', 'جمال', 'ديمة'][i]));
  E.startGame(g);
  assert.equal(g.phase, E.PHASE.ORDER);
  const r = E.setStarter(g, 'c');
  assert.equal(r.ok, true);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.deepEqual(g.order, ['c', 'd', 'a', 'b']);
});

test('askDirect يسأل عن مكان من طور الرمي (بلا خريطة) ويجد المجيب', () => {
  const g = makeGame();   // phase=ROLL ، دور 'a'
  const char = g.players[1].hand.find(c => c.startsWith('c'));
  const weap = g.players[1].hand.find(c => c.startsWith('w'));
  const r = E.askDirect(g, 'a', char, weap, 'p05');
  assert.equal(r.ok, true);
  assert.equal(r.answerer, 'b');
  assert.equal(g.phase, E.PHASE.ANSWER);
  assert.deepEqual(new Set(g.question.options), new Set([char, weap]));
  // الخصوصية: الخيارات تظهر للمجيب فقط
  assert.equal(E.viewFor(g, 'a').question.options, null);
  assert.deepEqual(new Set(E.viewFor(g, 'b').question.options), new Set([char, weap]));
});

test('askOpen + recordOpenAnswer يسجّلان سؤالاً وجواباً بأيادٍ واقعية', () => {
  const g = makeGame();
  const r = E.askOpen(g, 'a', 'c05', 'w09', 'p01');
  assert.equal(r.ok, true);
  assert.equal(g.question.open, true);
  assert.equal(g.phase, E.PHASE.ANSWER);

  // لا أحد يملك
  const r2 = E.recordOpenAnswer(g, null, null);
  assert.equal(r2.noAnswer, true);
  assert.equal(g.phase, E.PHASE.NOTES);

  // سؤال آخر: لاعب كشف كرتاً محدداً ⟵ يُسجّل في مذكرة السائل
  g.phase = E.PHASE.ROLL;
  E.askOpen(g, 'a', 'c07', 'w01', 'p03');
  const r3 = E.recordOpenAnswer(g, 'c', 'c07');
  assert.equal(r3.ok, true);
  assert.equal(g.question.answer.by, 'c');
  const fromName = g.players.find(p => p.id === 'c').name;
  assert.deepEqual(g.players[0].seen.at(-1), { card: 'c07', from: fromName, via: 'إجابة' });
  assert.equal(g.phase, E.PHASE.NOTES);
});

test('askOpen يرفض التكرار ولاعب غير صاحب الدور', () => {
  const g = makeGame();
  assert.equal(E.askOpen(g, 'b', 'c05', 'w09', 'p01').err, 'ليس دورك');
  assert.equal(E.askOpen(g, 'a', 'c05', 'w09', 'p01').ok, true);
  assert.equal(E.askOpen(g, 'a', 'c05', 'w09', 'p01').err, 'لا يمكنك السؤال الآن');
});

test('خطّاف afterHelpHook في وضع «بلا خريطة» يعيد اللاعب للقائمة بدل إنهاء الدور', () => {
  const g = makeGame();
  g.helpDeck = ['khayyal'];
  g.afterHelpHook = gg => {
    const p = E.cur(gg);
    if (!p || ['muabbad', 'edam', 'dead', 'out'].includes(p.status)) return false;
    gg.phase = E.PHASE.ROLL;
    return true;
  };
  E.drawHelp(g, g.players[0]);
  assert.equal(g.phase, E.PHASE.ROLL);        // بقي في دوره (قائمة الإجراءات)
  assert.equal(E.cur(g).id, 'a');             // الدور لم ينتقل
  assert.equal(g.players[0].doubleSteps, 2);  // مفعول الكرت طُبّق
});

// ============================================================
//  جولة المتصفح الكاملة (jsdom) — إعداد → أسماء → دور → لعب
// ============================================================

const gateText = h => h.$('#m-body')?.textContent || '';
const gateOpen = h => h.$('#modal').classList.contains('open');
const playerName = (g, id) => g.players.find(p => p.id === id)?.name;

/** يشغّل لعبة محلية ويوصلنا إلى بوابة اللاعب الأول */
async function bootLocal(t, { off = [], orderDice = true } = {}) {
  const h = await browserHarness(t, 'local/local.js');
  const $ = h.$;
  $('#btn-local').click();
  assert.ok($('#scr-local-setup').classList.contains('active'), 'شاشة الإعداد تظهر');

  // ثلاثة لاعبين
  $('#ls-minus').click();
  assert.equal($('#ls-count').textContent, '3');

  for (const f of off) $(`#ls-feats [data-f="${f}"]`)?.click();
  if (!orderDice) $('#ls-feats [data-f="orderDice"]').click();
  $('#ls-next').click();
  assert.ok($('#scr-local-names').classList.contains('active'), 'شاشة الأسماء تظهر');

  // كتابة الأسماء بالتناوب
  for (let i = 1; i <= 3; i++) {
    $('#ln-name').value = ['غسان', 'سامر', 'ليث'][i - 1];
    $('#ln-next').click();
  }
  assert.ok($('#scr-local-order').classList.contains('active'), 'شاشة تحديد الدور تظهر');

  const L = h.window.__LOCAL__.L;
  if (orderDice) {
    for (let i = 0; i < 3; i++) {
      const btn = $('#lo-roll');
      assert.ok(btn, `زر رمي النرد للاعب ${i + 1} موجود`);
      btn.click();
      await settle(30);
    }
  } else {
    $('#lo-stage [data-s]').click();   // اختيار البادئ يدوياً
  }
  await settle(60);
  assert.equal(L.g.phase, 'roll', 'المحرك جاهز للعب');
  assert.ok(!$('#lo-go').hidden, 'زر المتابعة يظهر');

  $('#lo-go').click();
  if (!off.includes('deal')) {
    assert.ok($('#scr-local-extras').classList.contains('active'), 'شاشة الكروت الزائدة تظهر');
    assert.equal($('#le-grid').children.length, L.g.extras.length);
    $('#le-go').click();
  }
  assert.ok($('#scr-local-game').classList.contains('active'), 'شاشة اللعب تظهر');
  await settle(120);
  return h;
}

test('الطور المحلي: الإعداد إلى بوابة الخصوصية ورمي النرد وإنهاء الدور', async t => {
  const h = await bootLocal(t);
  const $ = h.$;
  const { L } = h.window.__LOCAL__;

  // بوابة الخصوصية الأولى: مقفلة + خاصة (خلفية مصمتة) مع 3 ظهور كروت
  assert.ok(gateOpen(h));
  assert.ok($('#modal').classList.contains('privacy'));
  assert.ok($('#modal').classList.contains('locked'));
  const firstName = playerName(L.g, L.g.order[0]);
  assert.ok(gateText(h).includes(firstName));
  assert.ok(gateText(h).includes('كشف كروتي'));
  assert.equal($('#m-body').querySelectorAll('.backcard').length, 3);

  // كشف الكروت
  $('#gate-go').click();
  await settle(220);
  assert.equal(L.holder, L.g.order[0]);
  assert.equal($('#lg-myhand').querySelectorAll('.flipcard').length, 3);
  assert.ok($('#lg-turn').textContent.includes('دورك'));

  // رمي النرد على الجهاز ⟵ قيمتان ملونتان
  $('#lg-roll').click();
  await settle(60);
  assert.equal($('#lg-dicebox').children.length, 2);
  const sum = [...$('#lg-dicebox').children].reduce((n, el) => n + +el.textContent, 0);
  assert.ok(sum >= 2 && sum <= 12);

  // إنهاء الدور ⟵ بوابة اللاعب التالي
  $('#lg-end').click();
  await settle(1300);
  assert.ok(gateOpen(h));
  const nextName = playerName(L.g, L.g.order[1]);
  assert.ok(gateText(h).includes(nextName));
  assert.ok(!gateText(h).includes(firstName + ' '), 'اسم اللاعب السابق ليس عنوان البوابة');
  assert.ok(gateText(h).includes('كشف كروتي'));
});

test('الطور المحلي: الإجابة الخاصة على السؤال (بوابتان ذهاباً وإياباً)', async t => {
  const h = await bootLocal(t);
  const $ = h.$;
  const { L, E } = h.window.__LOCAL__;
  const commit = h.window.__LOCAL__.commit;
  const g = L.g;

  // كشف كروت اللاعب الأول
  $('#gate-go').click();
  await settle(220);
  assert.equal(L.holder, g.order[0]);

  // جهّز سؤالاً يطابق كروت اللاعب التالي (المجيب المتوقع)
  const asker = g.players.find(p => p.id === g.order[0]);
  const answerer = g.players.find(p => p.id === g.order[1]);
  const char = answerer.hand.find(c => c.startsWith('c'));
  const weap = answerer.hand.find(c => c.startsWith('w'));
  const place = ['p01', 'p02', 'p03', 'p04', 'p05', 'p06', 'p07', 'p08', 'p09', 'p10', 'p11'].find(p => !answerer.hand.includes(p));
  const r = E.askDirect(g, asker.id, char, weap, place);
  assert.equal(r.answerer, answerer.id);
  commit();
  await settle(900);

  // بوابة «اختيار جواب» باسم المجيب
  assert.ok(gateOpen(h));
  assert.ok(gateText(h).includes(answerer.name));
  assert.ok(gateText(h).includes('اختيار جواب'));
  $('#gate-go').click();
  await settle(250);

  // نافذة الإجابة: كروتا المجيب المطابقان فقط
  const opts = [...$('#m-body').querySelectorAll('.card')];
  assert.equal(opts.length, 2);
  const chosen = opts[1].dataset.id;
  opts[1].click();
  await settle(900);
  assert.equal(g.question.answer.by, answerer.id);
  assert.equal(g.question.answer.card, chosen);

  // بوابة العودة للسائل ليشاهد الإجابة وحده
  assert.ok(gateOpen(h));
  assert.ok(gateText(h).includes('عرض الإجابة'));
  assert.ok(gateText(h).includes(asker.name));
  $('#gate-go').click();
  await settle(250);

  // نافذة الكشف عند السائل: اسم الكرت ظاهر له وحده
  assert.ok(gateOpen(h));
  assert.ok($('#m-body').textContent.includes('كُشفت لك بطاقة'));
  assert.ok($('#m-body').textContent.includes(E.nameOf(chosen)));
  assert.ok(asker.seen.some(s => s.card === chosen && s.from === answerer.name));

  // إغلاق نافذة الكشف ثم إنهاء الدور
  $('#m-x').click();
  await settle(250);
  $('#lg-end').click();
  await settle(1300);
  assert.ok(gateOpen(h));
});

test('الطور المحلي: يمكن اختيار «كشف الجريمة» أو «المساعدة» دون «توزيع الكروت» (إدخال يدوي)', async t => {
  const h = await browserHarness(t, 'local/local.js');
  const $ = h.$;
  $('#btn-local').click();
  const L = h.window.__LOCAL__.L;
  // ألغِ التوزيع ⟵ تبقى المساعدة وكشف الجريمة مفعّلة (إدخال الكروت يدوياً)
  $('#ls-feats [data-f="deal"]').click();
  assert.equal(L.settings.deal, false);
  assert.equal(L.settings.help, true);
  assert.equal(L.settings.accuse, true);
  // يظهر تنبيه الإدخال اليدوي
  assert.equal($('#ls-need').hidden, false);
  // يمكن تفعيل وتعطيل كشف الجريمة والمساعدة بشكل مستقل
  $('#ls-feats [data-f="accuse"]').click();
  assert.equal(L.settings.accuse, false);
  assert.equal(L.settings.deal, false);
  $('#ls-feats [data-f="accuse"]').click();
  assert.equal(L.settings.accuse, true);
  assert.equal(L.settings.deal, false);
  // لا يسمح بالمتابعة بلا أي خاصية
  for (const f of Object.keys(L.settings))
    if (L.settings[f]) $(`#ls-feats [data-f="${f}"]`).click();
  $('#ls-next').click();
  assert.ok($('#scr-local-setup').classList.contains('active'), 'يبقى في الإعداد بلا خصائص');
});

test('الطور المحلي: تحديد البادئ يدوياً (نرد واقعي)', async t => {
  const h = await bootLocal(t, { orderDice: false });
  const { L } = h.window.__LOCAL__;
  assert.ok(L.g.order.length === 3);
});

test('الطور المحلي: يعمل بدون أي خاصية على الجهاز إلا تسجيل السؤال الواقعي', async t => {
  const h = await browserHarness(t, 'local/local.js');
  const $ = h.$;
  $('#btn-local').click();
  const L = h.window.__LOCAL__.L;
  $('#ls-minus').click();
  // أوقف كل شيء إلا تسجيل السؤال (التوزيع يبقى مطلوباً لحفظ الأدوار... لا: أوقف الجميع)
  for (const f of ['map', 'dice', 'notes', 'help', 'accuse', 'orderDice'])
    if (L.settings[f]) $(`#ls-feats [data-f="${f}"]`).click();
  if (L.settings.deal) $('#ls-feats [data-f="deal"]').click();
  assert.ok(!Object.values(L.settings).some(Boolean));
  $('#ls-next').click();
  assert.ok($('#scr-local-setup').classList.contains('active'), 'يرفض بلا خصائص');

  // فعّل «توزيع كروت اللعب» فقط وأكمل
  $('#ls-feats [data-f="deal"]').click();
  assert.equal(L.settings.deal, true);
  $('#ls-next').click();
  for (let i = 1; i <= 3; i++) { $('#ln-name').value = 'لاعب' + i; $('#ln-next').click(); }
  $('#lo-stage [data-s]').click();
  await settle(60);
  $('#lo-go').click();
  $('#le-grid');
  $('#le-go').click();
  assert.ok($('#scr-local-game').classList.contains('active'));
  await settle(120);
  // بلا خريطة ولا نرد: أزرار أين ذهبت/النوايا تظهر للاعب الأول
  $('#gate-go').click();
  await settle(220);
  const $2 = h.$;
  assert.equal($2('#lg-myhand').querySelectorAll('.flipcard').length, 3);
  assert.equal($2('#lg-place').hidden, false);
  assert.equal($2('#lg-dicein').hidden, true, 'لا إدخال نرد بلا خريطة');
  assert.equal($2('#lg-mahdar').hidden, true, 'لا محضر بلا صحيفة');
  assert.equal($2('#lg-mapframe').hidden, true);
  assert.equal($2('#lg-nomap').hidden, false);
});
