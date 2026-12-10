import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export function need(condition, message) {
  if (!condition) throw new Error(message);
}
export function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
export function writeFile(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
export function writeJSON(file, data) {
  writeFile(file, JSON.stringify(data, null, 2) + '\n');
}
export function hash(data) {
  return createHash('sha256').update(data).digest('hex');
}
// Include names and contents. A renamed evidence file or changed helper invalidates its review.
export function version(file) {
  if (!fs.existsSync(file)) return null;
  const stat = fs.lstatSync(file);
  need(!stat.isSymbolicLink(), '请将此证据绑定到实际文件或目录：' + file);
  if (stat.isFile()) return hash(fs.readFileSync(file));
  need(stat.isDirectory(), '无法检查该路径：' + file);
  // Git updates its bookkeeping even when none of the working files change.
  const names = fs.readdirSync(file).filter(name => name !== '.git').sort();
  const entries = names.map(name => [name, version(path.join(file, name))]);
  return hash(JSON.stringify(entries));
}
export function inside(parent, candidate) {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
export function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
export function validateSpec(s) {
  need(nonempty(s?.id) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.id) && s.id.length <= 64, '非法的 Skill 标识');
  for (const key of ['when', 'other', 'inputs', 'example']) need(nonempty(s.use?.[key]), '缺少 use.' + key);
  need(Array.isArray(s.steps) && s.steps.length, '缺少工作步骤');
  const steps = new Set();
  const evidence = new Set();
  for (const step of s.steps) {
    need(nonempty(step.id) && !steps.has(step.id) && nonempty(step.tool), '步骤标识重复或缺少工具入口');
    need(Array.isArray(step.after) && step.after.every(p => steps.has(p)), '前置必须是已声明的步骤：' + step.id);
    need(Array.isArray(step.evidence) && step.evidence.length && step.evidence.every(nonempty), '缺少步骤证据：' + step.id);
    for (const ref of step.evidence) {
      need(ref !== 'goal' && ref !== 'gates', 'goal 和 gates 是内置证据名');
      evidence.add(ref);
    }
    steps.add(step.id);
  }
  const review = s.reflection;
  need(review?.trigger === 'always' && ['current_agent', 'independent'].includes(review.reviewer), '收尾必须主动回调，并指定审查者');
  need(Array.isArray(review.questions) && review.questions.length, '缺少自省问题');
  const questions = new Set();
  for (const q of review.questions) {
    need(nonempty(q.id) && !questions.has(q.id) && nonempty(q.prompt), '自省问题重复或为空');
    need(Array.isArray(q.evidence) && q.evidence.length && q.evidence.every(ref => evidence.has(ref)), '自省问题须绑定已声明的实物：' + q.id);
    questions.add(q.id);
  }
  need(Array.isArray(s.rules) && s.rules.length, '缺少需求条款');
  const ids = new Set();
  for (const r of s.rules) {
    need(nonempty(r.id) && !ids.has(r.id) && steps.has(r.at), '条款重复或步骤无效：' + r.id);
    need([r.source, r.accept, r.bad].every(nonempty), '条款需要依据、验收条件及反例：' + r.id);
    need(r.via === 'program' || questions.has(r.via), '未绑定条款检查：' + r.id);
    ids.add(r.id);
  }
  need(s.rules.some(r => r.via === 'program'), '缺少程序门禁条款');
}
