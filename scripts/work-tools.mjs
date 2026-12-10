import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { need, nonempty, hash } from './lib.mjs';

export const rooted = (ctx, rel) => path.join(ctx.root, rel);
export const proofDir = ctx => path.join(ctx.dir, 'proof');
export const evidenceFile = (files, key) => {
  const p = files[key]?.path;
  need(p && fs.statSync(p).isFile(), '缺少 files.' + key);
  return p;
};
export function invoke(ctx, file, args, options = {}) {
  const program = options.python ? (process.env.KPL_PYTHON || 'python') : process.execPath;
  const prefix = options.python ? ['-B', '-X', 'utf8'] : [];
  const result = spawnSync(program, [...prefix, rooted(ctx, file), ...args], {
    cwd: options.cwd ?? ctx.base, encoding: 'utf8', timeout: 300_000, maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  let data;
  try { data = JSON.parse(result.stdout); }
  catch { throw Error(file + ' did not return JSON (exit ' + result.status + '): ' + result.stderr.slice(0, 1800)); }
  return { code: result.status, data };
}
export const textContent = file => {
  const text = fs.readFileSync(file, 'utf8');
  need(nonempty(text), '文件无有效正文：' + file);
  return text;
};
export function pngDigest(file) {
  const data = fs.readFileSync(file);
  need(data.length >= 45 && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    data.toString('ascii', 12, 16) === 'IHDR' && data.readUInt32BE(16) > 0 && data.readUInt32BE(20) > 0 &&
    data.toString('ascii', data.length - 8, data.length - 4) === 'IEND', '无有效 PNG 实物：' + file);
  return hash(data);
}
export function checkPngs(files, keys) {
  const observed = keys.map(key => [key, pngDigest(evidenceFile(files, key))]);
  need(new Set(observed.map(([, digest]) => digest)).size === observed.length, '同一 PNG 不可冒充不同取证画面');
  return Object.fromEntries(observed);
}
