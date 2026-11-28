import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../shared/engine.js';
import { MAFIA_CARDS, MAFIA_CARD_BACK } from '../shared/data.js';
import { browserHarness, settle } from './helpers/browser.js';

function makeMafiaGame(roles = ['spy', 'doctor', 'detective', 'sniper'], code = 'MAFIA1') {
  const g = E.createGame(code, 'mafia');
  const names = ['أبو شهاب', 'معتز', 'أبو عصام', 'أبو حاتم', 'خاطر', 'شريفة', 'بشير'];
  roles.forEach((r, i) => {
    const id = 'p' + (i + 1);
    const { player } = E.addPlayer(g, id, names[i] || `لاعب ${i + 1}`);
    player.hand = [`c0${i + 1}`, `w0${i + 1}`, `p0${i + 1}`];
    player.mafiaRole = r;
  });
  g.order = g.players.map(p => p.id);
  g.turnIdx = 0;
  g.phase = E.PHASE.ROLL;
  g.solution = { character: 'c10', weapon: 'w10', place: 'p10' };
  g.helpDeck = ['afw', 'khayyal'];
  return g;
}

test('Mafia card dealing obeys pool sizes and Spy probabilities for N=3..5 and N=6..9', () => {
  for (const n of [3, 4, 5]) {
    for (let trial = 0; trial < 80; trial++) {
      const g = E.createGame('POOL' + n, 'mafia');
      for (let i = 0; i < n; i++) E.addPlayer(g, 'u' + i, 'لاعب ' + i);
      E.startGame(g);
      const roles = g.players.map(p => p.mafiaRole);
      assert.equal(roles.length, n);
      assert.ok(roles.every(r => MAFIA_CARDS.some(c => c.key === r)));
      assert.equal(roles.filter(r => r === 'spy').length, 1, `N=${n} must always have exactly 1 spy`);
      assert.ok(roles.filter(r => r === 'doctor').length <= 1);
      assert.ok(roles.filter(r => r === 'detective').length <= 1);
      assert.ok(roles.filter(r => r === 'sniper').length <= 1);
      // Clue cards remain intact
      for (const p of g.players) assert.equal(p.hand.length, 3);
      assert.equal(g.extras.length, (10 - 1 - n) * 3);
    }
  }

  let sawTwoSpies = false;
  let sawOneSpy = false;
  for (const n of [6, 7, 9]) {
    for (let trial = 0; trial < 200; trial++) {
      const g = E.createGame('POOL' + n, 'mafia');
      for (let i = 0; i < n; i++) E.addPlayer(g, 'u' + i, 'لاعب ' + i);
      E.startGame(g);
      const spyCount = g.players.filter(p => p.mafiaRole === 'spy').length;
      assert.ok(spyCount >= 1 && spyCount <= 2, `N=${n} spy count=${spyCount}`);
      if (spyCount === 2) sawTwoSpies = true;
      if (spyCount === 1) sawOneSpy = true;
    }
  }
  assert.ok(sawOneSpy && sawTwoSpies, 'N>5 should allow either 1 or 2 spies');
});

test('Mode switching in lobby is host-only and locked once game starts', () => {
  const g = E.createGame('MODE1', 'classic');
  E.addPlayer(g, 'h', 'المضيف');
  E.addPlayer(g, 'p2', 'لاعب 2');
  E.addPlayer(g, 'p3', 'لاعب 3');

  assert.ok(E.setGameMode(g, 'p2', 'mafia').err);
  assert.equal(E.setGameMode(g, 'h', 'mafia').ok, true);
  assert.equal(g.mode, 'mafia');

  E.startGame(g);
  assert.ok(E.setGameMode(g, 'h', 'classic').err);
});

test('Full round wrap triggers MAFIA_VOTE; voting supports abstain, individual revote, tie, and elimination', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'sniper']);

  // Advance turns 0 -> 1 -> 2 -> 3 -> wrap to 0 (end of Round 1)
  E.endTurn(g);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(g.turnIdx, 1);
  E.endTurn(g);
  E.endTurn(g);
  assert.equal(g.turnIdx, 3);
  E.endTurn(g);

  assert.equal(g.phase, E.PHASE.MAFIA_VOTE);
  assert.equal(g.mafia.voteStage, 'casting');
  assert.equal(g.mafia.round, 1);

  // Accuse and forceEndTurn are blocked during Mafia session
  assert.ok(E.accuse(g, 'p1', { character: 'c10', weapon: 'w10', place: 'p10' }).err);
  assert.ok(E.forceEndTurn(g, 'p1').err);

  // Self vote rejected
  assert.ok(E.mafiaVote(g, 'p1', 'p1').err);

  // Cast initial votes: p1->p2, p2->p3, p3->p2, p4->abstain
  assert.equal(E.mafiaVote(g, 'p1', 'p2').ok, true);
  assert.equal(E.mafiaVote(g, 'p2', 'p3').ok, true);
  assert.equal(E.mafiaVote(g, 'p3', 'p2').ok, true);
  assert.equal(g.mafia.voteStage, 'casting');
  assert.equal(E.mafiaVote(g, 'p4', 'abstain').ok, true);
  assert.equal(g.mafia.voteStage, 'review');

  // Check percentages in viewFor
  let v1 = E.viewFor(g, 'p1');
  assert.equal(v1.mafia.tally.totalVoters, 4);
  assert.equal(v1.mafia.tally.abstainCount, 1);
  assert.equal(v1.mafia.tally.abstainPct, 25);
  assert.equal(v1.mafia.tally.candidates.find(c => c.id === 'p2').pct, 50);
  // Secret mafia roles of others are NOT leaked before elimination
  assert.equal(v1.players.find(x => x.id === 'p2').mafiaRole, null);
  assert.equal(v1.me.mafiaRole, 'spy');

  // p1 and p4 confirm, then p3 individually revotes to create a tie (p2=1, p3=1, abstain=2)
  E.mafiaConfirmVote(g, 'p1');
  E.mafiaConfirmVote(g, 'p4');
  assert.equal(E.mafiaRevote(g, 'p3').ok, true);
  let v3 = E.viewFor(g, 'p3');
  assert.equal(v3.mafia.myRevoting, true);
  assert.equal(E.viewFor(g, 'p1').mafia.myConfirmed, true, 'other players stay confirmed on individual revote');
  assert.equal(E.viewFor(g, 'p1').mafia.myRevoting, false);

  // p3 switches vote to abstain -> tie between p2 (1 vote) and p3 (1 vote)
  E.mafiaVote(g, 'p3', 'abstain');
  v1 = E.viewFor(g, 'p1');
  assert.equal(v1.mafia.tally.candidates.find(c => c.id === 'p2').pct, 25);
  assert.equal(v1.mafia.tally.candidates.find(c => c.id === 'p3').pct, 25);
  assert.equal(v1.mafia.tally.abstainPct, 50);

  // Remaining players confirm -> tie moves to MAFIA_NIGHT without killing anyone
  E.mafiaConfirmVote(g, 'p2');
  assert.equal(g.phase, E.PHASE.MAFIA_VOTE);
  E.mafiaConfirmVote(g, 'p3');
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);
  assert.ok(g.players.every(p => p.status === 'active'));
  assert.equal(g.mafia.voteOutcome.tied, true);
});

test('Vote majority eliminates target, reveals all clue cards & Mafia card, and ends Mafia sessions if last Spy', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'citizen', 'citizen']);
  E.startMafiaVote(g);
  E.mafiaVote(g, 'p1', 'p2');
  E.mafiaVote(g, 'p2', 'p1');
  E.mafiaVote(g, 'p3', 'p1');
  E.mafiaVote(g, 'p4', 'p1');
  for (const id of ['p1', 'p2', 'p3', 'p4']) E.mafiaConfirmVote(g, id);

  assert.equal(g.players[0].status, 'dead');
  assert.equal(g.players[0].revealed, true);
  assert.equal(g.mafiaResolved, true);
  assert.equal(g.phase, E.PHASE.ROLL, 'game resumes normal play once last Spy is killed');

  const v2 = E.viewFor(g, 'p2');
  const elimP1 = v2.players.find(p => p.id === 'p1');
  assert.deepEqual(elimP1.hand, ['c01', 'w01', 'p01']);
  assert.equal(elimP1.mafiaRole, 'spy');
  assert.equal(v2.mafiaReport.spiesDefeated, true);

  // Subsequent full round must NOT trigger another Mafia session
  E.endTurn(g);
  E.endTurn(g);
  E.endTurn(g);
  assert.notEqual(g.phase, E.PHASE.MAFIA_VOTE);
});

test('Night actions: Detective inspects privately, Doctor saves protected target and unprotected target dies directly', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'sniper', 'citizen']);
  E.startMafiaVote(g);
  // All abstain -> tie -> MAFIA_NIGHT
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);

  // Citizen has no night role
  assert.ok(E.mafiaNightAction(g, 'p5', { targetId: 'p1' }).err);

  // Spy targets p5 (citizen); Doctor protects p5; Detective inspects p1 (spy); Sniper targets p3 (detective)
  assert.equal(E.mafiaNightAction(g, 'p1', { targetId: 'p5' }).ok, true);
  assert.equal(E.mafiaNightAction(g, 'p2', { targetId: 'p5' }).ok, true);
  assert.equal(E.mafiaNightAction(g, 'p3', { targetId: 'p1' }).ok, true);

  // Detective sees inspection result privately; Spy does NOT
  assert.equal(E.viewFor(g, 'p3').mafia.detectiveResult.role, 'spy');
  assert.equal(E.viewFor(g, 'p1').mafia.detectiveResult, null);

  // Sniper submits -> night resolves directly because Doctor is alive
  assert.equal(E.mafiaNightAction(g, 'p4', { targetId: 'p3' }).ok, true);

  // p5 was saved by Doctor; p3 was unprotected and assassinated by Sniper
  assert.equal(g.players[4].status, 'active');
  assert.match(g.players[4].mafiaPrivateMsg.text, /الدكتور أنقذك/);
  assert.match(g.players[1].mafiaPrivateMsg.text, /نجحت في حماية/);
  assert.equal(g.players[2].status, 'dead');
  assert.equal(g.players[2].revealed, true);
  assert.equal(E.viewFor(g, 'p3').me.mafiaInspects[0].role, 'spy');
  assert.equal(g.phase, E.PHASE.ROLL);
});

test('Two Spies failing to coordinate get miscoordination notice and no assassination occurs', () => {
  const g = makeMafiaGame(['spy', 'spy', 'doctor', 'detective', 'sniper', 'citizen']);
  E.startMafiaVote(g);
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);

  E.mafiaNightAction(g, 'p1', { targetId: 'p5' });
  E.mafiaNightAction(g, 'p2', { targetId: 'p6' }); // Different targets -> fails!
  E.mafiaNightAction(g, 'p3', { targetId: 'p3' });
  E.mafiaNightAction(g, 'p4', { targetId: 'p1' });
  E.mafiaNightAction(g, 'p5', { skip: true });

  assert.equal(g.players[4].status, 'active');
  assert.equal(g.players[5].status, 'active');
  assert.match(g.players[0].mafiaPrivateMsg.text, /سوء التنسيق/);
  assert.match(g.players[1].mafiaPrivateMsg.text, /سوء التنسيق/);
});

test('Without Doctor: assassinations trigger anonymized roll_off duels; matching parity kills, differing parity saves', () => {
  // No doctor in game at all (only spy, sniper, citizen, citizen)
  const g = makeMafiaGame(['spy', 'sniper', 'citizen', 'citizen']);
  E.startMafiaVote(g);
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);

  E.mafiaNightAction(g, 'p1', { targetId: 'p3' }); // Spy attacks p3
  E.mafiaNightAction(g, 'p2', { targetId: 'p4' }); // Sniper attacks p4

  assert.equal(g.phase, E.PHASE.HELP);
  assert.equal(g.pending.type, 'roll_off');
  assert.equal(g.pending.kind, 'mafia_kill');

  // Victim p3 MUST NOT see Spy's real ID or real player name!
  const victimView = E.viewFor(g, 'p3');
  assert.equal(victimView.pending.aId, '__attacker__');
  assert.equal(victimView.pending.aName, 'الجاسوس');
  assert.notEqual(victimView.pending.aName, g.players[0].name);

  // Victim rolls (even vs even -> matching parity -> victim p3 dies)
  E.resolvePending(g, 'p1', { roll: true });
  E.resolvePending(g, 'p3', { roll: true });
  g.pending.rolls.p1 = 2;
  g.pending.rolls.p3 = 4;
  g.pending.done = true;
  g.pending.same = true;
  E.finishRollOff(g, true);

  assert.equal(g.players[2].status, 'dead');
  // Next duel automatically starts: Sniper (p2) vs p4
  assert.equal(g.pending.type, 'roll_off');
  assert.equal(g.pending.kind, 'mafia_kill');
  assert.equal(E.viewFor(g, 'p4').pending.aId, '__attacker__');
  assert.equal(E.viewFor(g, 'p4').pending.aName, 'قناص الصالحين');

  // Differing parity -> p4 survives duel and receives private survival message
  g.pending.rolls.p2 = 2;
  g.pending.rolls.p4 = 3;
  g.pending.done = true;
  g.pending.same = false;
  E.finishRollOff(g, true);

  assert.equal(g.players[3].status, 'active');
  assert.match(g.players[3].mafiaPrivateMsg.text, /نجوت باختلاف النرد/);
  assert.equal(g.phase, E.PHASE.ROLL);
});

test('Spy wins immediately whenever all non-Spy players are eliminated', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'citizen']);
  // Doctor dead earlier, now citizen accuses wrongly -> only Spy remains alive
  g.players[1].status = 'dead';
  g.players[1].revealed = true;
  g.turnIdx = 2; // p3's turn
  E.accuse(g, 'p3', { character: 'c01', weapon: 'w01', place: 'p01' });

  assert.equal(g.phase, E.PHASE.OVER);
  assert.equal(g.mafiaWin, true);
  assert.equal(g.winner, 'p1');
  assert.deepEqual(g.mafiaWinners, ['p1']);
});

test('Browser UI: mode picker, secret Mafia card display, voting/revote UI, night UI, and anonymous kill duel', async t => {
  const h = await browserHarness(t);

  // Home screen mode picker & quick Mafia button
  h.$('#name').value = 'أبو شهاب';
  h.$('#btn-create-mafia').click();
  let createCall = h.emitted.findLast(e => e.name === 'create');
  assert.deepEqual({ ...createCall.args[0] }, { name: 'أبو شهاب', mode: 'mafia' });

  h.$('#btn-create').click();
  await settle();
  assert.equal(h.$('#m-body h3').textContent, 'اختر طور اللعبة');
  h.$('#md-mafia').click();
  createCall = h.emitted.findLast(e => e.name === 'create');
  assert.deepEqual({ ...createCall.args[0] }, { name: 'أبو شهاب', mode: 'mafia' });

  // Lobby shows Mafia mode toggle for host
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'sniper'], 'MAFIAUI');
  g.phase = E.PHASE.LOBBY;
  g.players[0].isHost = true;
  h.join(g, 'p1');
  assert.match(h.$('#lb-modebar').textContent, /مافيا زعيم الحارة/);
  h.$('#btn-toggle-mode').click();
  assert.equal(h.emitted.findLast(e => e.name === 'setMode').args[0], 'classic');

  // Playing phase shows secret Mafia card without showing others' roles
  g.phase = E.PHASE.ROLL;
  h.push(g);
  await settle();
  assert.equal(h.$('#g-mode').hidden, false);
  assert.ok(h.$('#myhand [data-mafia-role]'));
  assert.match(h.$('#myhand [data-mafia-role] .cn').textContent, /الجاسوس/);
  // Dismiss initial Mafia card reveal popup
  h.$('#m-x').click();
  await settle();

  // Mafia vote phase UI
  E.startMafiaVote(g);
  h.push(g);
  assert.equal(h.$('#modal').classList.contains('locked'), true);
  assert.ok(h.$('[data-mv="p2"]'));
  assert.ok(h.$('[data-mv="abstain"]'));
  h.$('[data-mv="p2"]').click();
  assert.equal(h.emitted.findLast(e => e.name === 'mafiaVote').args[0], 'p2');

  // Review stage UI with tally percentages + revote + confirm
  E.mafiaVote(g, 'p1', 'p2');
  E.mafiaVote(g, 'p2', 'p3');
  E.mafiaVote(g, 'p3', 'p2');
  E.mafiaVote(g, 'p4', 'abstain');
  h.push(g);
  assert.equal(h.$('#m-body h3').textContent, '📊 نتيجة التصويت');
  assert.match(h.$('#m-body').textContent, /50%/);
  h.$('#mv-revote').click();
  assert.ok(h.emitted.some(e => e.name === 'mafiaRevote'));
  h.$('#mv-confirm').click();
  assert.ok(h.emitted.some(e => e.name === 'mafiaConfirmVote'));

  // Victim perspective on anonymized mafia_kill duel
  const g2 = makeMafiaGame(['spy', 'sniper', 'citizen', 'citizen'], 'MAFIAUI2');
  E.startMafiaVote(g2);
  for (const p of g2.players) E.mafiaVote(g2, p.id, 'abstain');
  for (const p of g2.players) E.mafiaConfirmVote(g2, p.id);
  E.mafiaNightAction(g2, 'p1', { targetId: 'p3' });
  E.mafiaNightAction(g2, 'p2', { skip: true });

  const hv = await browserHarness(t);
  hv.join(g2, 'p3');
  assert.equal(hv.$('#m-body h3').textContent, '🗡️ محاولة اغتيال');
  assert.match(hv.$('#m-body').textContent, /الجاسوس/);
  assert.doesNotMatch(hv.$('#m-body').textContent, /أبو شهاب/);
  assert.equal(MAFIA_CARD_BACK, 'assets/mafia/back.png');
});

test('mafiaStartRound: host configures first Mafia session round and engine delays first session accordingly', () => {
  const g = E.createGame('MSR1', 'mafia');
  E.addPlayer(g, 'p1', 'أبو شهاب');
  E.addPlayer(g, 'p2', 'معتز');
  E.addPlayer(g, 'p3', 'أبو عصام');
  E.addPlayer(g, 'p4', 'أبو حاتم');

  assert.equal(g.mafiaStartRound, 1);
  // Non-host rejected
  assert.ok(E.setMafiaStartRound(g, 'p2', 3).err);
  // Out-of-range rejected
  assert.ok(E.setMafiaStartRound(g, 'p1', 0).err);
  assert.ok(E.setMafiaStartRound(g, 'p1', 11).err);
  // Host sets start round to 3
  assert.deepEqual(E.setMafiaStartRound(g, 'p1', 3), { ok: true, mafiaStartRound: 3 });
  assert.equal(E.viewFor(g, 'p1').mafiaStartRound, 3);

  E.startGame(g);
  // Cannot change after game starts
  assert.ok(E.setMafiaStartRound(g, 'p1', 2).err);

  g.players[0].mafiaRole = 'spy';
  g.players[1].mafiaRole = 'doctor';
  g.players[2].mafiaRole = 'detective';
  g.players[3].mafiaRole = 'citizen';
  g.order = ['p1', 'p2', 'p3', 'p4'];
  g.turnIdx = 0;
  g.phase = E.PHASE.ROLL;

  // End Round 1: should NOT trigger Mafia session yet
  for (let i = 0; i < 4; i++) E.endTurn(g);
  assert.equal(g.round, 2);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(g.mafia, null);

  // End Round 2: still NOT yet (< 3)
  for (let i = 0; i < 4; i++) E.endTurn(g);
  assert.equal(g.round, 3);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(g.mafia, null);

  // End Round 3: FIRST Mafia session triggers!
  for (let i = 0; i < 4; i++) E.endTurn(g);
  assert.equal(g.round, 4);
  assert.equal(g.phase, E.PHASE.MAFIA_VOTE);
  assert.equal(g.mafia.round, 3);

  // Finish session with abstain + skip/protect -> Round 4 resumes
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  E.mafiaNightAction(g, 'p1', { targetId: 'p2' });
  E.mafiaNightAction(g, 'p2', { targetId: 'p2' });
  E.mafiaNightAction(g, 'p3', { targetId: 'p4' });
  assert.equal(g.phase, E.PHASE.ROLL);

  // End Round 4: subsequent Mafia sessions trigger after EVERY round
  for (let i = 0; i < 4; i++) E.endTurn(g);
  assert.equal(g.round, 5);
  assert.equal(g.phase, E.PHASE.MAFIA_VOTE);
  assert.equal(g.mafia.round, 4);
});

test('Browser UI: Mafia lobby shows start-round stepper for host, read-only for guest, hidden in classic mode', async t => {
  const h = await browserHarness(t);
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'citizen'], 'MSRU1');
  g.phase = E.PHASE.LOBBY;
  g.mafiaStartRound = 2;
  g.players[0].isHost = true;
  h.join(g, 'p1');

  assert.equal(h.$('#lb-mafia-opts').hidden, false);
  assert.equal(h.$('#lb-mafia-round-val').textContent, 'جولتين');
  h.$('#btn-mafia-round-inc').click();
  assert.equal(h.emitted.findLast(e => e.name === 'setMafiaStartRound').args[0], 3);
  h.$('#btn-mafia-round-dec').click();
  assert.equal(h.emitted.findLast(e => e.name === 'setMafiaStartRound').args[0], 1);

  // Classic mode hides Mafia options
  g.mode = 'classic';
  h.push(g);
  assert.equal(h.$('#lb-mafia-opts').hidden, true);

  // Guest sees value read-only without stepper buttons
  g.mode = 'mafia';
  g.mafiaStartRound = 4;
  const hg = await browserHarness(t);
  hg.join(g, 'p2');
  assert.equal(hg.$('#lb-mafia-opts').hidden, false);
  assert.equal(hg.$('#lb-mafia-round-val').textContent, '4 جولات');
  assert.equal(hg.$('#btn-mafia-round-inc'), null);
});

test('kashf_jasous: 3 copies in Mafia deck only, 0 copies in Classic deck', () => {
  const classicDeck = E.buildHelpDeck('classic');
  assert.equal(classicDeck.filter(k => k === 'kashf_jasous').length, 0);
  assert.equal(classicDeck.length, 30);

  const mafiaDeck = E.buildHelpDeck('mafia');
  assert.equal(mafiaDeck.filter(k => k === 'kashf_jasous').length, 3);
  assert.equal(mafiaDeck.length, 33);

  // startGame builds deck according to g.mode
  const gc = E.createGame('CLDK', 'classic');
  for (let i = 0; i < 4; i++) E.addPlayer(gc, 'u' + i, 'لاعب ' + i);
  E.startGame(gc);
  assert.equal(gc.helpDeck.filter(k => k === 'kashf_jasous').length, 0);

  const gm = E.createGame('MFDK', 'mafia');
  for (let i = 0; i < 4; i++) E.addPlayer(gm, 'u' + i, 'لاعب ' + i);
  E.startGame(gm);
  assert.equal(gm.helpDeck.filter(k => k === 'kashf_jasous').length, 3);
});

test('kashf_jasous: privately reveals living spy(ies) to drawer only, notifies others without leak, respects edam & extra roll', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'citizen'], 'KJ1');
  g.turnIdx = 1; // p2 (doctor) draws kashf_jasous
  g.helpDeck = ['kashf_jasous'];
  g.grantExtraRoll = true;

  E.drawHelp(g, g.players[1]);

  // Extra roll granted normally -> still p2's turn in ROLL
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(g.order[g.turnIdx], 'p2');

  // Drawer p2 privately receives spy identity
  const vDrawer = E.viewFor(g, 'p2');
  assert.ok(vDrawer.me.spyReveal);
  assert.equal(vDrawer.me.spyReveal.spies.length, 1);
  assert.equal(vDrawer.me.spyReveal.spies[0].id, 'p1');
  assert.equal(vDrawer.me.spyReveal.spies[0].name, 'أبو شهاب');
  assert.equal(vDrawer.me.spyReveal.spies[0].isSelf, false);
  assert.equal(vDrawer.me.spyReveals.length, 1);

  // Public alert notifies others that p2 drew it WITHOUT leaking spy id/name
  const vOther = E.viewFor(g, 'p3');
  assert.equal(vOther.me.spyReveal, null);
  assert.deepEqual(vOther.me.spyReveals, []);
  assert.ok(vOther.spyRevealAlert);
  assert.equal(vOther.spyRevealAlert.byId, 'p2');
  assert.equal(vOther.spyRevealAlert.byName, 'معتز');
  assert.equal(JSON.stringify(vOther.spyRevealAlert).includes('أبو شهاب'), false);
  assert.equal(JSON.stringify(vOther.spyRevealAlert).includes('p1'), false);

  // Two spies (and drawer is one of them)
  const g2 = makeMafiaGame(['spy', 'spy', 'doctor', 'detective', 'sniper', 'citizen'], 'KJ2');
  g2.turnIdx = 0;
  g2.helpDeck = ['kashf_jasous'];
  E.drawHelp(g2, g2.players[0]);
  const vSpyDrawer = E.viewFor(g2, 'p1');
  assert.equal(vSpyDrawer.me.spyReveal.spies.length, 2);
  assert.equal(vSpyDrawer.me.spyReveal.spies.find(s => s.id === 'p1').isSelf, true);
  assert.equal(vSpyDrawer.me.spyReveal.spies.find(s => s.id === 'p2').isSelf, false);

  // No living spies left
  g.players[0].status = 'dead';
  g.turnIdx = 2;
  g.helpDeck = ['kashf_jasous'];
  E.drawHelp(g, g.players[2]);
  assert.deepEqual(E.viewFor(g, 'p3').me.spyReveal.spies, []);

  // Under edam: card is ignored (no reveal, no alert)
  const g3 = makeMafiaGame(['spy', 'doctor', 'citizen', 'citizen'], 'KJ3');
  g3.players[1].status = 'edam';
  g3.helpDeck = ['kashf_jasous'];
  E.drawHelp(g3, g3.players[1]);
  assert.equal(g3.players[1].lastDrawn.ignored, true);
  assert.equal(E.viewFor(g3, 'p2').me.spyReveal, null);
  assert.equal(E.viewFor(g3, 'p3').spyRevealAlert, null);
});

test('Browser UI: kashf_jasous reveals spy privately to drawer and alerts other players without leak', async t => {
  const g = makeMafiaGame(['spy', 'doctor', 'citizen', 'citizen'], 'KJUI');
  const hDrawer = await browserHarness(t);
  const hOther = await browserHarness(t);

  hDrawer.join(g, 'p2');
  hOther.join(g, 'p3');
  await settle();

  // p2 draws kashf_jasous
  g.turnIdx = 1;
  g.helpDeck = ['kashf_jasous'];
  g.grantExtraRoll = true;
  E.drawHelp(g, g.players[1]);

  hDrawer.push(g);
  hOther.push(g);
  await settle();

  // Drawer sees drawn card modal first, then closes it to see private spy reveal modal
  assert.match(hDrawer.$('#m-body').textContent, /كشف الجاسوس/);
  hDrawer.$('#m-x').click();
  await settle();
  assert.equal(hDrawer.$('#m-body h3').textContent, '🕵️ كشف الجاسوس');
  assert.match(hDrawer.$('#m-body').textContent, /أبو شهاب/);
  assert.match(hDrawer.$('#m-body').textContent, /سرّية لك وحدك/);
  hDrawer.$('#m-x').click();
  await settle();

  // Drawer can also re-check reveal from their Mafia role card
  hDrawer.$('#myhand [data-mafia-role]').click();
  await settle();
  assert.match(hDrawer.$('#m-body').textContent, /أبو شهاب/);

  // Other player sees public notification modal that p2 drew kashf_jasous, WITHOUT spy's name
  assert.equal(hOther.$('#m-body h3').textContent, '🕵️ كشف الجاسوس!');
  assert.match(hOther.$('#m-body').textContent, /معتز/);
  assert.doesNotMatch(hOther.$('#m-body').textContent, /أبو شهاب/);
});

test('Night actions: Spy and Sniper can choose not to assassinate anyone; Doctor and Detective cannot skip', () => {
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'sniper', 'citizen'], 'SKIP1');
  E.startMafiaVote(g);
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);

  // Doctor & Detective cannot skip manually
  assert.ok(E.mafiaNightAction(g, 'p2', { skip: true }).err);
  assert.ok(E.mafiaNightAction(g, 'p3', { skip: true }).err);

  // Spy and Sniper both choose not to assassinate anyone
  assert.equal(E.mafiaNightAction(g, 'p1', { skip: true }).ok, true);
  assert.equal(E.mafiaNightAction(g, 'p4', { skip: true }).ok, true);
  assert.equal(E.mafiaNightAction(g, 'p2', { targetId: 'p2' }).ok, true);
  assert.equal(E.mafiaNightAction(g, 'p3', { targetId: 'p1' }).ok, true);

  // Night resolves cleanly with zero casualties
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.ok(g.players.every(p => p.status === 'active'));
  assert.deepEqual(g.mafiaReport.nightOutcomes, []);

  // Two spies both choosing skip -> no assassination and NO miscoordination notice
  const g2 = makeMafiaGame(['spy', 'spy', 'doctor', 'sniper', 'citizen', 'citizen'], 'SKIP2');
  E.startMafiaVote(g2);
  for (const p of g2.players) E.mafiaVote(g2, p.id, 'abstain');
  for (const p of g2.players) E.mafiaConfirmVote(g2, p.id);
  assert.equal(E.mafiaNightAction(g2, 'p1', { skip: true }).ok, true);
  assert.equal(E.mafiaNightAction(g2, 'p2', { skip: true }).ok, true);
  assert.equal(E.mafiaNightAction(g2, 'p3', { targetId: 'p3' }).ok, true);
  assert.equal(E.mafiaNightAction(g2, 'p4', { skip: true }).ok, true);
  assert.equal(g2.phase, E.PHASE.ROLL);
  assert.equal(g2.players[0].mafiaPrivateMsg, null);
  assert.equal(g2.players[1].mafiaPrivateMsg, null);

  // Two spies where one skips and one targets -> miscoordination notice, no kill
  const g3 = makeMafiaGame(['spy', 'spy', 'doctor', 'sniper', 'citizen', 'citizen'], 'SKIP3');
  E.startMafiaVote(g3);
  for (const p of g3.players) E.mafiaVote(g3, p.id, 'abstain');
  for (const p of g3.players) E.mafiaConfirmVote(g3, p.id);
  assert.equal(E.mafiaNightAction(g3, 'p1', { skip: true }).ok, true);
  assert.equal(E.mafiaNightAction(g3, 'p2', { targetId: 'p5' }).ok, true);
  assert.equal(E.mafiaNightAction(g3, 'p3', { targetId: 'p3' }).ok, true);
  assert.equal(E.mafiaNightAction(g3, 'p4', { skip: true }).ok, true);
  assert.equal(g3.phase, E.PHASE.ROLL);
  assert.equal(g3.players[4].status, 'active');
  assert.match(g3.players[0].mafiaPrivateMsg.text, /سوء التنسيق/);
  assert.match(g3.players[1].mafiaPrivateMsg.text, /سوء التنسيق/);
});

test('Browser UI: Spy and Sniper night modal shows "عدم اغتيال أحد" button and emits skip', async t => {
  const g = makeMafiaGame(['spy', 'doctor', 'detective', 'sniper'], 'SKIPUI');
  E.startMafiaVote(g);
  for (const p of g.players) E.mafiaVote(g, p.id, 'abstain');
  for (const p of g.players) E.mafiaConfirmVote(g, p.id);
  assert.equal(g.phase, E.PHASE.MAFIA_NIGHT);

  // Spy sees the button and clicking emits { skip: true }
  const hSpy = await browserHarness(t);
  hSpy.join(g, 'p1');
  await settle();
  assert.ok(hSpy.$('#mn-skip'));
  assert.match(hSpy.$('#mn-skip').textContent, /عدم اغتيال أحد/);
  hSpy.$('#mn-skip').click();
  assert.deepEqual({ ...hSpy.emitted.findLast(e => e.name === 'mafiaNightAction').args[0] }, { skip: true });

  // Sniper sees the button and clicking emits { skip: true }
  const hSniper = await browserHarness(t);
  hSniper.join(g, 'p4');
  await settle();
  assert.ok(hSniper.$('#mn-skip'));
  assert.match(hSniper.$('#mn-skip').textContent, /عدم اغتيال أحد/);
  hSniper.$('#mn-skip').click();
  assert.deepEqual({ ...hSniper.emitted.findLast(e => e.name === 'mafiaNightAction').args[0] }, { skip: true });

  // Doctor does NOT see the skip button
  const hDoc = await browserHarness(t);
  hDoc.join(g, 'p2');
  await settle();
  assert.equal(hDoc.$('#mn-skip'), null);
});



