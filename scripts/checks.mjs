import fs from 'node:fs';
import path from 'node:path';
import { readJSON, need, inside } from './lib.mjs';
import { invoke, proofDir, pngDigest, textContent } from './work-tools.mjs';
import { densityBaselinePath, mergeDensity, validateDensity } from '../tools/lib/manifest.mjs';
import { MAX_SOURCE_PIXELS } from '../tools/lib/density-pixels.mjs';
function localRoutes(ctx, file) {
  if (ctx.input.mode !== 'audit' || !fs.existsSync(file)) return {};
  const out = {}, root = path.dirname(file);
  const doc = readJSON(file);
  const validate = (value, label) => validateDensity(value, label, MAX_SOURCE_PIXELS);
  const defaults = validate(doc.density, 'manifest.density'), baselines = new Set();
  for (const component of doc.components ?? []) {
    const base = mergeDensity(defaults, validate(component.density, 'component.density'));
    for (const state of component.states ?? []) {
      const route = state.route;
      if (typeof route === 'string' && !/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(route)) {
        const target = path.resolve(root, route.split(/[?#]/)[0]);
        if (inside(root, target) && fs.existsSync(target) && fs.statSync(target).isFile()) out['route' + Object.keys(out).length] = target;
      }
      const density = mergeDensity(base, validate(state.density, 'state.density'));
      if (density?.baseline) baselines.add(density.baseline);
    }
  }
  [...baselines].forEach((name, i) => { out['densityBaseline' + i] = densityBaselinePath(root, name); });
  return out;
}
export const contract = {
  rule: 'KFL-AUDIT', modes: ['audit', 'design'], evidence: { audit: ['proof'] }, sources: localRoutes,
  run(ctx, file) {
    if (ctx.input.mode === 'design') return { ok: !!textContent(file), scope: '仅设计稿；未验证界面、交互与像素' };
    const out = proofDir(ctx);
    fs.mkdirSync(out, { recursive: true });
    const { code, data } = invoke(ctx, 'tools/audit.mjs', ['--manifest', file, '--output-root', out, '--allow-overwrite']);
    const diagnostics = [];
    if (code !== 0 || data.exitCode !== 0 || !data.states?.length) diagnostics.push(data.diagnostic?.message ?? '原生审计未通过或没有实测状态');
    for (const row of data.states ?? []) {
      if (row.exitCode !== 0 || !row.assertions?.length || !row.assertions.every(a => a.pass === true)) diagnostics.push(row);
      const shot = row.screenshot;
      if (!shot?.path || !inside(out, shot.path) || pngDigest(shot.path) !== shot.sha256) diagnostics.push('缺少当前状态截图或截图摘要不匹配：' + (row.name ?? row.state));
      if (shot && row.probes?.density && row.probes.density.evidence.screenshotSha256 !== shot.sha256) {
        diagnostics.push('密度读数与当前截图不一致：' + row.state);
      }
    }
    return { ok: !diagnostics.length, diagnostics, result: data, scope: '只覆盖清单所列状态；不代替手动交互、1:1/3×目视及完整范围判断' };
  },
};

export function densityReviewQuestions(nativeReport) {
  return (nativeReport?.states ?? []).flatMap((row, i) => (row.probes?.density?.review ?? []).map((finding, j) => ({
    id: 'density-' + i + '-' + j,
    prompt: `DEN-6 · ${row.component}/${row.state} · ${finding.check}. ${finding.detail}. 对照报告中的 DOM、像素与配对证据，说明实际原因与处置（修复、现有豁免或有范围的非缺陷依据）。`,
    evidence: ['report'],
  })));
}
