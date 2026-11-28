import * as E from '../../server/engine.js';

export function makeGame(code = 'TEST1') {
  const g = E.createGame(code);
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    const { player } = E.addPlayer(g, id, ['اللاعب أ', 'اللاعب ب', 'اللاعب ج'][i]);
    player.hand = [`c0${i + 1}`, `w0${i + 1}`, `p0${i + 1}`];
  }
  g.order = g.players.map(p => p.id);
  g.phase = E.PHASE.ROLL;
  g.solution = { character: 'c10', weapon: 'w10', place: 'p10' };
  g.helpDeck = ['abo_satour'];
  return g;
}

export function prepareQuestion(g, pid = 'a', place = 'p01') {
  g.turnIdx = g.order.indexOf(pid);
  g.phase = E.PHASE.ASK;
  g.question = { askerId: pid, place, character: null, weapon: null };
}
