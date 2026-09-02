import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

test('source contains no persistent broker secret/token reads or writes', () => {
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : /\.tsx?$/.test(file) ? [file] : [];
  });
  for (const file of walk('src')) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /localStorage\.(?:getItem|setItem)\(['"]zerodha_(?:access_token|api_secret)['"]/, file);
  }
});
