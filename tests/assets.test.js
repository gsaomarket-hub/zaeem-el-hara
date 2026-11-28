import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

for (const file of ['app.js', 'sound.js', 'index.html', 'shared/data.js']) {
  test(`Web and packaged Android assets stay in sync: ${file}`, async () => {
    const web = await readFile(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const android = await readFile(new URL(`../android/app/src/main/assets/public/${file}`, import.meta.url), 'utf8');
    assert.equal(android, web);
    if (file.startsWith('shared/')) {
      const server = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
      assert.equal(web, server);
    }
  });
}
