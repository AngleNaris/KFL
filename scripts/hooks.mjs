import fs from 'node:fs';
import path from 'node:path';
import { need, readJSON, writeJSON, version, nonempty, inside } from './lib.mjs';
import { contract, densityReviewQuestions } from './checks.mjs';

const output = ctx => path.join(ctx.dir, 'report.json');
const index = ctx => path.join(ctx.dir, 'inputs.json');
const artifact = ctx => path.resolve(ctx.base, ctx.input.artifact);
const rule = contract.rule;
const issue = (id, message) => ({ rule: id, message });

export function profile(base, input) {
  const extra = contract.evidence?.[input.mode] ?? [];
  if (!extra.length) return base;
  const spec = structuredClone(base);
  spec.steps.at(-1).evidence.push(...extra);
  spec.reflection.questions[0].evidence.push(...extra);
  return spec;
}

export function validateInput(input, base, dir) {
  need(nonempty(input.artifact), 'artifact 必须是本轮实物路径（可先填预期位置）');
  need(contract.modes.includes(input.mode), 'mode: ' + contract.modes.join(' | '));
  for (const [key, value] of Object.entries(input.files ?? {})) {
    need(/^[a-z][a-zA-Z0-9_-]*$/.test(key) && nonempty(value), 'files 需要证据名到实际路径的映射');
  }
  need(!inside(dir, path.resolve(base, input.artifact)), '实物不可放入运行器状态目录');
}

function sourcePaths(ctx) {
  const files = Object.fromEntries(Object.entries(ctx.input.files ?? {}).map(([id, file]) => [id, path.resolve(ctx.base, file)]));
  const entries = { ...files, ...contract.sources?.(ctx, artifact(ctx), files), artifact: artifact(ctx) };
  // Only user-listed evidence and files referenced directly by the native spec.
  for (const file of Object.values(entries)) {
    need(!inside(ctx.dir, file) && !inside(file, ctx.dir), '被审实物与运行目录必须分离：' + file);
  }
  return entries;
}

function inventory(ctx) {
  return Object.fromEntries(Object.entries(sourcePaths(ctx)).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([id, file]) => [id, { path: file, version: version(file) }]));
}

export function artifacts(ctx) {
  const out = { artifact: artifact(ctx), inputs: index(ctx), report: output(ctx) };
  // Missing/broken source declarations are reported by the gate, not a reason
  // to prevent finish from producing a blocked review request.
  try {
    Object.entries(sourcePaths(ctx)).forEach(([k, p]) => { out['source_' + k] = p; });
  } catch {}
  const generated = path.join(ctx.dir, 'proof');
  if (fs.existsSync(generated)) out.proof = generated;
  return out;
}

export function reviewQuestions(ctx, evidence) {
  if (ctx.input.mode !== 'audit' || !evidence.report?.version) return [];
  let report;
  try { report = readJSON(output(ctx)); } catch { return []; }
  if (report.runId !== ctx.state.id) return [];
  return densityReviewQuestions(report.result);
}

export function act(ctx, id) {
  if (id === 'inspect') {
    writeJSON(index(ctx), inventory(ctx));
    return;
  }
  const frozen = readJSON(index(ctx));
  const present = inventory(ctx);
  need(JSON.stringify(frozen) === JSON.stringify(present), '输入已变化，请重跑 inspect');
  try {
    const result = contract.run(ctx, artifact(ctx), frozen);
    writeJSON(output(ctx), { ...result, runId: ctx.state.id, inputs: frozen,
      proofVersion: version(path.join(ctx.dir, 'proof')) });
  } catch (err) {
    writeJSON(output(ctx), { ok: false, diagnostics: [err.message], inputs: frozen,
      runId: ctx.state.id, proofVersion: version(path.join(ctx.dir, 'proof')) });
  }
}

export function checks(ctx, id) {
  try {
    const live = inventory(ctx);
    const missing = Object.entries(live).filter(([, value]) => !value.version).map(([key, value]) => key + ' ' + value.path);
    if (missing.length) return [issue('KSL-INPUT', '缺少实物：' + missing.join('，') + '；补齐后重跑 inspect')];
    if (!fs.existsSync(index(ctx))) return [issue('KSL-INPUT', '尚未登记本轮实物，先跑 inspect')];
    const frozen = readJSON(index(ctx));
    if (JSON.stringify(live) !== JSON.stringify(frozen)) return [issue('KSL-INPUT', '实物版本已变化，重跑 inspect、validate')];
    if (id === 'inspect') return [];
    if (!fs.existsSync(output(ctx))) return [issue(rule, '未运行原生检查，请跑 validate')];
    const report = readJSON(output(ctx));
    if (report.runId !== ctx.state.id || JSON.stringify(report.inputs) !== JSON.stringify(live) ||
        report.proofVersion !== version(path.join(ctx.dir, 'proof'))) {
      return [issue(rule, '原生检查与当前实物或产出版本不匹配，重跑 validate')];
    }
    return report.ok === true ? [] : [issue(rule, '修复 ' + artifact(ctx) + ' 后重跑 inspect、validate。' +
      JSON.stringify(report.diagnostics ?? report.result ?? '原生检查未通过').slice(0, 1800))];
  } catch (err) {
    return [issue(id === 'inspect' ? 'KSL-INPUT' : rule, err.message + '；核对文件位置后重跑 ' + id)];
  }
}
