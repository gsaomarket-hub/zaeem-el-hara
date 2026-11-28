import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../server/engine.js';
import { makeGame, prepareQuestion } from './helpers/game.js';
import { browserHarness, settle } from './helpers/browser.js';

const isOpen = h => h.$('#modal').classList.contains('open');
const heading = h => h.$('#m-body h3')?.textContent;
const selected = h => [...h.window.document.querySelectorAll('#m-body .card.sel')].map(c => c.dataset.id);

for (const close of ['#mk-back', '#m-x', '#modal']) {
  test(`Question → notebook → question via ${close} preserves selections and notes`, async t => {
    const h = await browserHarness(t);
    const g = makeGame();
    prepareQuestion(g);
    h.join(g);
    assert.equal(heading(h), 'شاشة اختيار السؤال');
    assert.equal(h.$('#btn-ask').hidden, false);
    h.$('#g-c [data-id="c02"]').click();
    h.$('#g-w [data-id="w03"]').click();
    h.$('#ask-mahdar').click();
    await settle();
    assert.equal(heading(h), 'المحضر');
    assert.match(h.$('#mk-back').textContent, /شاشة طرح السؤال/);
    h.$('.mk[data-c="c10"][data-p="__crime__"]').click();
    const notes = h.emitted.findLast(e => e.name === 'notes').args[0];
    E.saveNotes(g, 'a', notes);
    h.push(g); // Saving notes broadcasts a state update while the notebook is open.
    h.$('#mk-ready').click();
    h.$(close).click();
    await settle();
    assert.equal(heading(h), 'شاشة اختيار السؤال');
    assert.deepEqual(selected(h), ['c02', 'w03']);
    assert.equal(h.$('#ask-go').disabled, false);
    assert.equal(g.question.place, 'p01');
    assert.equal(g.players[0].notes['c10|__crime__'], '✅');
    h.$('#ask-go').click();
    const sent = h.emitted.findLast(e => e.name === 'ask');
    assert.deepEqual({ ...sent.args[0] }, { character: 'c02', weapon: 'w03' });
    assert.equal(isOpen(h), false);
  });
}

test('Main question button restores a partial draft; new questions start with an empty draft', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  h.join(g);
  h.$('#g-c [data-id="c03"]').click();
  h.$('#m-x').click();
  await settle();
  h.push(g);
  assert.equal(isOpen(h), false, 'unrelated state updates must not reopen a dismissed form');
  assert.equal(h.$('#btn-ask').disabled, false);
  assert.equal(h.$('#btn-roll').hidden, true);
  h.$('#btn-ask').click();
  assert.deepEqual(selected(h), ['c03']);
  assert.equal(h.$('#ask-go').disabled, true);

  E.endTurn(g);
  h.push(g);
  assert.equal(isOpen(h), false, 'the old question closes when its turn ends');
  assert.equal(h.$('#btn-ask').hidden, true);
  assert.equal(h.$('#btn-ask').disabled, true);
  h.window.__dbg.openAsk('p01');
  assert.equal(isOpen(h), false, 'a non-question phase cannot open the form');

  g.round++;
  prepareQuestion(g, 'a', 'p02');
  h.push(g);
  assert.deepEqual(selected(h), []);
  assert.equal(h.$('#ask-go').disabled, true);
});

test('Question button is unavailable to other players and spectators', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g, 'b');
  h.join(g);
  assert.equal(h.$('#btn-ask').hidden, true);
  assert.equal(h.$('#btn-ask').disabled, true);
  assert.equal(isOpen(h), false);
  g.players[0].status = 'dead';
  prepareQuestion(g, 'a');
  h.push(g);
  assert.equal(h.$('#btn-ask').hidden, true);
  assert.notEqual(heading(h), 'شاشة اختيار السؤال');
});

test('Closing the notebook does not reopen an expired question', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  h.join(g);
  h.$('#ask-mahdar').click();
  await settle();
  E.endTurn(g);
  h.push(g);
  h.$('#mk-back').click();
  await settle();
  assert.equal(isOpen(h), false);
  assert.equal(h.$('#btn-ask').hidden, true);
});

test('A queued notification does not swallow the return from the notebook', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  h.join(g);
  h.$('#g-c [data-id="c02"]').click();
  h.$('#ask-mahdar').click();
  await settle();
  E.reveal(g, g.players[0], 'c03', g.players[2].name, 'الداية');
  h.push(g);
  assert.equal(heading(h), 'المحضر');
  h.$('#m-x').click();
  await settle();
  assert.equal(heading(h), 'شاشة اختيار السؤال');
  assert.deepEqual(selected(h), ['c02']);
  h.$('#m-x').click();
  await settle();
  assert.match(heading(h), /كُشفت لك بطاقة/);
  h.$('#m-x').click();
  await settle();
  assert.equal(isOpen(h), false, 'the return callback runs only once');
});

test('Notebook callback belongs to its own modal even when the notebook itself was queued', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  h.join(g);
  E.reveal(g, g.players[0], 'c02', g.players[1].name, 'الداية');
  h.push(g); // Notification waits behind the question.
  h.$('#ask-mahdar').click();
  await settle(); // Notification opens first; the notebook is queued behind it.
  assert.match(heading(h), /كُشفت لك بطاقة/);
  h.$('#m-x').click();
  await settle();
  assert.equal(heading(h), 'المحضر');
  h.$('#m-x').click();
  await settle();
  assert.equal(heading(h), 'شاشة اختيار السؤال');
});

test('Accusation → notebook → accusation still preserves all three selections', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  h.join(g);
  h.$('#btn-accuse').click();
  for (const id of ['c02', 'w02', 'p02']) h.$(`#m-body [data-id="${id}"]`).click();
  h.$('#ac-mahdar').click();
  await settle();
  assert.match(h.$('#mk-back').textContent, /كشف الجريمة/);
  h.$('#m-x').click();
  await settle();
  assert.equal(heading(h), 'كشف الجريمة');
  assert.deepEqual(selected(h), ['c02', 'w02', 'p02']);
});

function withHistory(g) {
  const p = g.players[0];
  p.heldCards = ['nazmiyya', 'abo_tayeb'];
  p.lastDrawn = { key: 'abo_tayeb', at: 10 };
  p.lastYellow = { picks: [1, 2], roll: 4, hit: false, at: 11 };
  p.seen.push({ card: 'c02', from: g.players[1].name, via: 'صطيف' });
  p.notice = { ...p.seen[0], at: 12 };
  g.dice = [3, 6];
  g.elimination = { id: 'c', name: g.players[2].name, hand: g.players[2].hand, reason: 'satour', at: 13 };
  g.bodyMoved = { byId: 'b', byName: g.players[1].name, targetId: 'a', targetName: p.name, success: true, at: 14 };
  return g;
}

test('A restored snapshot does not replay history or sounds; held cards remain available', async t => {
  const h = await browserHarness(t);
  h.unlock();
  const g = withHistory(makeGame());
  h.join(g);
  assert.equal(isOpen(h), false);
  assert.equal(h.window.document.querySelectorAll('#myhand .held').length, 2);
  assert.deepEqual(h.soundNames(), ['click'], 'only the actual join click may play');
  h.played.length = 0;
  h.push(g);
  assert.equal(isOpen(h), false);
  assert.deepEqual(h.soundNames(), []);

  g.players[0].lastDrawn = { key: 'khayyal', at: 20 };
  h.push(g);
  assert.match(heading(h), /صندوق المساعدة/);
  assert.equal(h.soundNames().filter(x => x === 'helpbox').length, 1);
  assert.equal(h.soundNames().filter(x => x === 'cardgood').length, 1);
  h.$('#m-x').click();
  await settle();
  h.played.length = 0;
  h.push(g);
  assert.equal(isOpen(h), false);
  assert.deepEqual(h.soundNames(), []);
  E.reveal(g, g.players[0], 'w02', g.players[1].name, 'الداية');
  h.push(g);
  assert.match(heading(h), /كُشفت لك بطاقة/);
  assert.ok(h.soundNames().includes('reveal'));
});

test('Leaving clears all queued help cards and ignores late packets; resuming shows only new draws', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  h.unlock();
  h.join(g);
  h.$('#btn-game-leave').click();
  for (const [at, key] of [[1, 'khayyal'], [2, 'abo_tayeb'], [3, 'nazmiyya']]) {
    g.players[0].lastDrawn = { key, at };
    h.push(g);
  }
  h.$('#cf-leave-yes').click();
  h.push(g); // A late pre-leave state must not put the player back in the room.
  await settle();
  assert.equal(h.$('#scr-home').classList.contains('active'), true);
  assert.equal(isOpen(h), false);
  h.played.length = 0;
  h.resume(g);
  await settle();
  assert.equal(isOpen(h), false);
  assert.ok(!h.soundNames().includes('helpbox'));
  assert.ok(!h.soundNames().includes('gamestart'));

  g.players[0].lastDrawn = { key: 'khayyal', at: 4 };
  h.push(g);
  assert.match(heading(h), /صندوق المساعدة/);
  assert.equal(h.soundNames().filter(x => x === 'helpbox').length, 1);
});

test('A scheduled old modal cannot reopen after leaving and immediately resuming', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  h.join(g);
  h.$('#btn-mahdar').click();
  g.players[0].lastDrawn = { key: 'khayyal', at: 1 };
  h.push(g);
  h.$('#m-x').click(); // Queue drain is scheduled for 120 ms later.
  h.$('#btn-game-leave').click();
  h.$('#cf-leave-yes').click();
  h.resume(g);
  await settle(250);
  assert.equal(isOpen(h), false);
});

test('Reconnecting baselines old audio and still restores an unfinished dice duel', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  h.unlock();
  h.join(g);
  h.socket.receive('disconnect');
  E.startRollOff(g, 'revenge', 'b', 'a', { card: 'abo_satour' });
  g.players[0].lastDrawn = { key: 'abo_satour', at: 30 };
  h.socket.receive('connect');
  h.played.length = 0;
  h.push(g);
  assert.match(heading(h), /الثأر/);
  assert.equal(h.$('#modal').classList.contains('locked'), true);
  assert.ok(h.$('#ro-go'));
  assert.deepEqual(h.soundNames(), ['modal']);
  h.played.length = 0;
  h.push(g);
  assert.deepEqual(h.soundNames(), []);
  g.pending.rolls = { a: 2, b: 6 };
  g.pending.done = true;
  g.pending.same = true;
  h.push(g);
  assert.equal(h.soundNames().filter(x => x === 'duelwin').length, 1);
  h.push(g);
  assert.equal(h.soundNames().filter(x => x === 'duelwin').length, 1);
});

test('Restored revenge decision stays open across unrelated state updates', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  g.phase = E.PHASE.HELP;
  g.pending = { type: 'revenge', playerId: 'b', attackerId: 'a', card: 'abo_satour' };
  h.join(g, 'b');
  await settle();
  assert.equal(isOpen(h), true);
  assert.ok(h.$('#rv-yes'));
  assert.match(h.$('#m-body').textContent, /تشابه النردين.*يقتل المهاجم الأصلي/);
  h.push(g);
  assert.equal(isOpen(h), true);
  h.$('#rv-no').click();
  assert.equal(h.emitted.findLast(e => e.name === 'resolve').args[0].revenge, false);
});

test('Abu Satour has an explicit discard action', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  E.drawHelp(g, g.players[0]);
  h.join(g);
  h.$('#satour-skip').click();
  assert.equal(h.emitted.findLast(e => e.name === 'resolve').args[0].skip, true);
});

for (const [pid, description] of [
  ['a', /يثأر منك!.*إن تشابه النردان تموت أنت، وإن اختلفا يموت هو/],
  ['b', /تثأر من.*إن تشابه النردان يموت هو، وإن اختلفا تموت أنت/],
]) {
  test(`Revenge explanation is correct for player ${pid}`, async t => {
    const h = await browserHarness(t);
    const g = makeGame();
    E.startRollOff(g, 'revenge', 'b', 'a', { card: 'abo_satour' });
    h.join(g, pid);
    assert.match(h.$('#m-body .hint').textContent, description);
  });
}

test('An actual game start and later dice roll still sound once each', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  g.phase = E.PHASE.LOBBY;
  h.unlock();
  h.join(g);
  h.played.length = 0;
  g.phase = E.PHASE.ORDER;
  h.push(g);
  g.phase = E.PHASE.ROLL;
  h.push(g);
  assert.deepEqual(h.soundNames(), ['gamestart', 'myturn']);
  h.played.length = 0;
  g.phase = E.PHASE.MOVE;
  g.dice = [4, 5];
  h.push(g);
  h.push(g);
  assert.deepEqual(h.soundNames(), ['dice']);
});

test('Rapidly reopening the question does not duplicate the notebook return form', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  h.join(g);
  h.$('#ask-mahdar').click();
  await settle();
  h.$('#m-x').click();
  h.$('#btn-ask').click();
  await settle();
  assert.equal(heading(h), 'شاشة اختيار السؤال');
  h.$('#m-x').click();
  await settle();
  assert.equal(isOpen(h), false);
});

for (const phase of [E.PHASE.NOTES, E.PHASE.OVER]) {
  test(`Restoring ${phase} does not replay answer, start, death, or win sounds`, async t => {
    const h = await browserHarness(t);
    const g = withHistory(makeGame());
    g.phase = phase;
    g.question = {
      askerId: 'a', place: 'p01', items: ['c02', 'w01', 'p01'],
      character: 'c02', weapon: 'w01', askedAt: 15,
      answer: { by: 'b', card: 'c02' },
    };
    if (phase === E.PHASE.OVER) g.winner = 'a';
    h.unlock();
    h.join(g);
    assert.ok(h.soundNames().every(name => ['click', 'modal'].includes(name)));
    h.played.length = 0;
    h.push(g);
    assert.deepEqual(h.soundNames(), []);
  });
}

test('An unanswered question is restored for the player who must answer', async t => {
  const h = await browserHarness(t);
  const g = makeGame();
  prepareQuestion(g);
  E.ask(g, 'a', 'c02', 'w03');
  h.join(g, 'b');
  assert.equal(heading(h), 'شاشة الإجابة');
  assert.equal(h.$('#modal').classList.contains('locked'), true);
  h.$('#m-body [data-id="c02"]').click();
  assert.equal(h.emitted.findLast(e => e.name === 'answer').args[0], 'c02');
});
