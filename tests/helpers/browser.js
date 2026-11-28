import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceTextModule } from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as E from '../../server/engine.js';

const publicDir = fileURLToPath(new URL('../../public/', import.meta.url));
export const settle = (ms = 170) => new Promise(resolve => setTimeout(resolve, ms));

export async function browserHarness(t, entry = 'app.js') {
  const errors = [];
  const console = new VirtualConsole();
  console.on('jsdomError', e => errors.push(e));
  console.on('error', e => errors.push(e));
  const html = await readFile(path.join(publicDir, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'https://game.example/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: console,
  });
  t.after(() => {
    dom.window.close();
    if (errors.length) throw new AggregateError(errors, 'Browser errors');
  });
  const { window } = dom;
  const $ = selector => window.document.querySelector(selector);
  const audios = [], played = [];
  class Audio extends window.EventTarget {
    constructor(src) {
      super();
      this.src = src;
      this.volume = 1;
      this.duration = 1;
      this.currentTime = 0;
      this.paused = true;
      audios.push(this);
    }
    cloneNode() { return new Audio(this.src); }
    play() {
      played.push(this);
      this.paused = false;
      return Promise.resolve();
    }
    pause() { this.paused = true; }
    end() {
      this.paused = true;
      this.dispatchEvent(new window.Event('ended'));
    }
  }
  window.Audio = Audio;
  const handlers = new Map();
  const emitted = [];
  let seat = null;
  const socket = {
    connected: false,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(fn);
    },
    emit(name, ...args) {
      emitted.push({ name, args });
      if (['create', 'join', 'resume'].includes(name) && seat) {
        args.at(-1)({ code: seat.code, pid: seat.pid, token: 'test-token' });
      }
    },
    receive(name, data) {
      for (const fn of handlers.get(name) || []) fn(data);
    },
  };
  window.io = () => socket;

  const modules = new Map();
  // التخزين بوعد الوحدة المربوطة كاملةً يمنع سباق الربط (diamond imports)
  async function load(filename) {
    if (!modules.has(filename)) {
      modules.set(filename, (async () => {
        const module = new SourceTextModule(await readFile(filename, 'utf8'), {
          context: dom.getInternalVMContext(),
          identifier: filename,
        });
        await module.link(specifier => load(path.resolve(path.dirname(filename), specifier)));
        return module;
      })());
    }
    return modules.get(filename);
  }
  const module = await load(path.join(publicDir, entry));
  await module.evaluate();
  const soundNames = () => played.map(a => path.basename(a.src, '.mp3').toLowerCase());
  return {
    window, $, socket, emitted, audios, played, soundNames,
    module: module.namespace,
    unlock() { window.dispatchEvent(new window.Event('pointerdown')); },
    push(g, pid = seat?.pid) { socket.receive('state', structuredClone(E.viewFor(g, pid))); },
    join(g, pid = 'a') {
      seat = { code: g.code, pid };
      $('#name').value = g.players.find(p => p.id === pid).name;
      $('#code').value = g.code;
      $('#btn-join').click();
      this.push(g, pid);
    },
    resume(g) {
      $('#btn-resume').click();
      this.push(g);
    },
  };
}
