import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness, settle } from './helpers/browser.js';

test('Preloading and unlocking audio never play any event file', async t => {
  const h = await browserHarness(t, 'sound.js');
  const sound = h.module;
  sound.preloadSounds();
  assert.equal(h.audios.length, Object.keys(sound.SOUND_EVENTS).length);
  assert.ok(h.audios.every(a => a.preload === 'auto' && a.autoplay === false));
  assert.equal(h.played.length, 0);
  sound.unlockAudio();
  sound.unlockAudio();
  await settle(0);
  assert.equal(h.played.length, 0, 'unlocking must not call play(), even at volume zero');
  assert.ok(h.audios.every(a => a.volume === 1));
  sound.playSound('dice', { volume: 0.5 });
  assert.deepEqual(h.soundNames(), ['dice']);
  assert.equal(h.played[0].volume, 0.35);
});

test('Events before the first interaction are dropped, not replayed on unlock', async t => {
  const h = await browserHarness(t, 'sound.js');
  const sound = h.module;
  sound.preloadSounds();
  sound.playSound('gamestart');
  await sound.playSoundQueued('card_stayf');
  await sound.playSoundQueued('reveal');
  assert.deepEqual(h.soundNames(), []);
  sound.unlockAudio();
  await settle(0);
  assert.deepEqual(h.soundNames(), []);
  sound.playSound('move');
  assert.deepEqual(h.soundNames(), ['move']);
});

test('Queued card and reveal sounds play in order, not simultaneously', async t => {
  const h = await browserHarness(t, 'sound.js');
  const sound = h.module;
  sound.preloadSounds();
  sound.unlockAudio();
  const first = sound.playSoundQueued('card_stayf');
  const second = sound.playSoundQueued('reveal');
  await settle(0);
  assert.deepEqual(h.soundNames(), ['card_stayf']);
  h.played[0].end();
  await first;
  await settle(0);
  assert.deepEqual(h.soundNames(), ['card_stayf', 'reveal']);
  h.played[1].end();
  await second;
});

for (const mode of ['mute', 'leave']) {
  test(`${mode} stops active sounds and discards queued events even if sound is enabled again`, async t => {
    const h = await browserHarness(t, 'sound.js');
    const sound = h.module;
    sound.preloadSounds();
    sound.unlockAudio();
    sound.playSound('helpbox');
    sound.playSoundQueued('card_stayf');
    const queued = sound.playSoundQueued('reveal');
    await settle(0);
    assert.deepEqual(h.soundNames(), ['helpbox', 'card_stayf']);
    if (mode === 'mute') sound.setSoundOn(false);
    else sound.stopSounds();
    assert.ok(h.played.every(a => a.paused));
    sound.setSoundOn(true);
    await queued;
    assert.deepEqual(h.soundNames(), ['helpbox', 'card_stayf']);
    sound.playSound('dice');
    assert.equal(h.soundNames().at(-1), 'dice', 'future real events still work');
  });
}

test('Muted events do not become audible after unmuting', async t => {
  const h = await browserHarness(t, 'sound.js');
  const sound = h.module;
  sound.preloadSounds();
  sound.unlockAudio();
  sound.setSoundOn(false);
  sound.playSound('dice');
  await sound.playSoundQueued('card_stayf');
  sound.setSoundOn(true);
  await settle(0);
  assert.deepEqual(h.soundNames(), []);
});

test('Playback rejections remain silent and do not block the queue', async t => {
  const h = await browserHarness(t, 'sound.js');
  const sound = h.module;
  sound.preloadSounds();
  sound.unlockAudio();
  h.window.Audio.prototype.play = () => Promise.reject(new Error('Playback unavailable'));
  assert.doesNotThrow(() => sound.playSound('dice'));
  await sound.playSoundQueued('card_stayf');
  await sound.playSoundQueued('reveal');
  sound.stopSounds();
});
