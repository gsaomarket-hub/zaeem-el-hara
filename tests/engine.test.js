import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../server/engine.js';
import * as M from '../shared/map.js';
import { makeGame } from './helpers/game.js';

function attack(g) {
  g.grantExtraRoll = true;
  E.drawHelp(g, g.players[0]);
  assert.equal(g.pending.type, 'pick_player');
  assert.deepEqual(g.pending.targets, ['b', 'c']);
  assert.equal(E.resolvePending(g, 'a', { targetId: 'b' }).ok, true);
  assert.equal(g.pending.kind, 'satour');
}

function rollBoth(t, g, aRoll, bRoll, { auto = false } = {}) {
  const pd = g.pending;
  const values = [aRoll, bRoll];
  const random = t.mock.method(Math, 'random', () => (values.shift() - 0.5) / 6);
  for (const id of pd.waiting) {
    if (auto) E.autoRoll(g, id);
    else assert.equal(E.resolvePending(g, id, { roll: true }).ok, true);
  }
  random.mock.restore();
  assert.equal(pd.done, true);
  assert.equal(pd.same, aRoll % 2 === bRoll % 2);
  // Showing the result does not eliminate a player until the server applies it.
  assert.equal(E.alive(g).length, g.players.length);
  E.finishRollOff(g);
}

for (let a = 1; a <= 6; a++) {
  for (let b = 1; b <= 6; b++) {
    test(`Abu Satour ${a}/${b}: matching parity kills B, otherwise offers revenge`, t => {
      const g = makeGame();
      attack(g);
      rollBoth(t, g, a, b);
      assert.equal(g.players[0].status, 'active');
      if (a % 2 === b % 2) {
        assert.equal(g.players[1].status, 'dead');
        assert.equal(g.elimination.id, 'b');
        assert.equal(g.elimination.reason, 'satour');
        assert.equal(g.pending, null);
        assert.equal(E.cur(g).id, 'a');
        assert.equal(g.phase, E.PHASE.ROLL);
      } else {
        assert.equal(g.players[1].status, 'active');
        assert.equal(g.pending.type, 'revenge');
        assert.equal(g.pending.playerId, 'b');
        assert.equal(g.pending.attackerId, 'a');
        assert.equal(E.viewFor(g, 'a').pending, null);
        assert.equal(E.viewFor(g, 'b').pending.type, 'revenge');
      }
    });

    test(`Revenge ${a}/${b}: matching parity kills original attacker A, otherwise B`, t => {
      const g = makeGame();
      attack(g);
      rollBoth(t, g, 1, 2);
      assert.equal(E.resolvePending(g, 'b', { revenge: true }).ok, true);
      assert.equal(g.pending.kind, 'revenge');
      // In the second roll-off the engine's A/B slots are reversed.
      assert.equal(g.pending.aId, 'b');
      assert.equal(g.pending.bId, 'a');
      rollBoth(t, g, a, b);

      const victim = a % 2 === b % 2 ? 'a' : 'b';
      const survivor = victim === 'a' ? 'b' : 'a';
      assert.equal(g.players.find(p => p.id === victim).status, 'dead');
      assert.equal(g.players.find(p => p.id === survivor).status, 'active');
      assert.equal(g.elimination.id, victim);
      assert.equal(g.elimination.reason, 'revenge');
      assert.equal(g.pending, null);
      assert.equal(E.cur(g).id, survivor);
      assert.equal(g.phase, E.PHASE.ROLL);
      assert.equal(E.alive(g).length, 2);
      assert.deepEqual(g.elimination.hand, g.players.find(p => p.id === victim).hand);
      for (const viewer of g.players) {
        const view = E.viewFor(g, viewer.id);
        assert.deepEqual(view.players.find(p => p.id === victim).hand, g.elimination.hand);
        assert.equal(view.players.find(p => p.id === survivor).hand, null);
      }
      const before = JSON.stringify(g);
      E.finishRollOff(g);
      assert.equal(JSON.stringify(g), before, 'repeated application must be a no-op');
    });
  }
}

test('Discarding Abu Satour does not start a duel or kill anyone', () => {
  const g = makeGame();
  g.grantExtraRoll = true;
  E.drawHelp(g, g.players[0]);
  assert.equal(E.resolvePending(g, 'a', { skip: true }).ok, true);
  assert.equal(g.pending, null);
  assert.equal(E.alive(g).length, 3);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(E.cur(g).id, 'a');
  assert.deepEqual(g.helpDiscard, ['abo_satour']);
});

test('Forgiving after a failed attack keeps both players alive', t => {
  const g = makeGame();
  attack(g);
  rollBoth(t, g, 3, 6);
  assert.equal(E.resolvePending(g, 'b', { revenge: false }).ok, true);
  assert.equal(g.pending, null);
  assert.equal(E.alive(g).length, 3);
  assert.equal(g.phase, E.PHASE.ROLL);
  assert.equal(E.cur(g).id, 'a');
  assert.equal(g.elimination, undefined);
});

test('Automatic revenge rolls use the same rule for absent players', t => {
  const g = makeGame();
  attack(g);
  rollBoth(t, g, 3, 4);
  E.resolvePending(g, 'b', { revenge: true });
  rollBoth(t, g, 2, 6, { auto: true });
  assert.equal(g.elimination.id, 'a');
  assert.equal(g.players[1].status, 'active');
});

test('A successful revenge against the last opponent awards the survivor the game', t => {
  const g = makeGame();
  g.players.pop();
  g.order.pop();
  g.grantExtraRoll = true;
  E.drawHelp(g, g.players[0]);
  E.resolvePending(g, 'a', { targetId: 'b' });
  rollBoth(t, g, 2, 3);
  E.resolvePending(g, 'b', { revenge: true });
  rollBoth(t, g, 1, 5);
  assert.equal(g.elimination.id, 'a');
  assert.equal(g.phase, E.PHASE.OVER);
  assert.equal(g.winner, 'b');
});

test('Top-right corner cells near المغارة (13, 0, 18, 19, 14, 23) are walkable steps while stone-wall crossings stay blocked', () => {
  // Normal player walking from cell 13 around the top-right corner onto cells 0, 18, 19, 14, 23
  const reachFrom13 = M.reachable(13, 4, false);
  for (const cell of [0, 18, 19, 14, 23]) {
    assert.ok(reachFrom13.has(cell), `cell ${cell} must be reachable from 13`);
  }
  assert.equal(reachFrom13.get(0), 1);
  assert.equal(reachFrom13.get(18), 1);
  assert.equal(reachFrom13.get(19), 2);
  assert.equal(reachFrom13.get(14), 3);
  assert.equal(reachFrom13.get(23), 4);

  // Bidirectional: walking back up from cell 23 to 14, 19, 0, 18, 13
  const reachFrom23 = M.reachable(23, 4, false);
  for (const cell of [14, 19, 0, 18, 13]) {
    assert.ok(reachFrom23.has(cell), `cell ${cell} must be reachable from 23`);
  }

  // Stone-wall crossings from inside الحارة into TAYEB_LANE remain blocked for normal players
  assert.equal(M.entersTayebLane(134, 120), true);
  assert.equal(M.entersTayebLane(142, 140), true);
  assert.equal(M.reachable(134, 1, false).has(120), false);
  assert.equal(M.reachable(142, 1, false).has(140), false);
  // Dirt-to-dirt transition 19 -> 14 is allowed
  assert.equal(M.entersTayebLane(19, 14), false);
});

test('Farari teleports to nearest dirt help box, resets stale dice for extra roll, and allows full dirt movement', t => {
  const g = makeGame();
  const p1 = g.players[0];
  p1.pos = 81; // adjacent to help box 86 inside الحارة
  g.helpDeck = ['farari'];
  g.phase = E.PHASE.MOVE;
  g.dice = [4, 5];
  g.moveBudget = 9;

  const mv = E.movePlayer(g, 'a', 86);
  assert.equal(mv.ok, true);
  assert.equal(p1.status, 'farari');
  assert.equal(M.DIRT.has(p1.pos), true);
  assert.equal(g.phase, E.PHASE.ROLL);
  // Stale dice and moveBudget are cleared so player gets a clean extra roll
  assert.equal(g.dice, null);
  assert.equal(g.moveBudget, 0);

  // Rolling after farari lets the player move along the dirt road
  const rng = t.mock.method(Math, 'random', () => 0.4); // die = 3 -> steps = 6
  const rl = E.rollDice(g, 'a');
  rng.mock.restore();
  assert.equal(rl.ok, true);
  assert.equal(rl.stuck, undefined);
  assert.equal(g.phase, E.PHASE.MOVE);
  const v = E.viewFor(g, 'a');
  assert.ok(v.me.reachable.length > 0);
  assert.ok(v.me.reachable.every(c => M.DIRT.has(c)));

  // Moving to a reachable dirt cell succeeds
  const target = v.me.reachable[0];
  const mv2 = E.movePlayer(g, 'a', target);
  assert.equal(mv2.ok, true);
  assert.equal(p1.pos, target);
});

test('Farari cannot teleport off dirt with Nams and is auto-recovered if ever off dirt on roll', t => {
  const g = makeGame();
  const p1 = g.players[0];
  p1.status = 'farari';
  p1.statusUntil = g.round + 2;
  p1.pos = 6;
  g.pending = { type: 'teleport', playerId: 'a', card: 'nams' };
  g.phase = E.PHASE.HELP;

  // Non-dirt target rejected
  assert.ok(E.resolvePending(g, 'a', { to: 86 }).err);
  // Dirt target accepted
  assert.equal(E.resolvePending(g, 'a', { to: 14 }).ok, true);
  assert.equal(p1.pos, 14);

  // Defensive recovery: if a farari player were ever off dirt, rollDice snaps them to nearest dirt cell
  p1.pos = 86;
  g.turnIdx = 0;
  g.phase = E.PHASE.ROLL;
  const rng = t.mock.method(Math, 'random', () => 0.4);
  const rl = E.rollDice(g, 'a');
  rng.mock.restore();
  assert.equal(rl.ok, true);
  assert.equal(rl.stuck, undefined);
  assert.equal(M.DIRT.has(p1.pos), true);
  assert.equal(g.phase, E.PHASE.MOVE);
});

