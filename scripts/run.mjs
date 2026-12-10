import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { need, readJSON, writeJSON, hash, version, inside, nonempty, validateSpec } from './lib.mjs';
import * as work from './hooks.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseSpec = readJSON(path.join(root, 'spec.json'));
let spec = baseSpec;
const [action, runPath, argument, ticketPath, caseName] = process.argv.slice(2);
const usage = 'node scripts/run.mjs start RUN INPUT.json [BINDING.json CASE] | step RUN ID | finish RUN | reply RUN RECEIPT.json | status RUN';
const print = value => console.log(JSON.stringify(value, null, 2));

function selectProfile(input) {
  spec = work.profile?.(baseSpec, input) ?? baseSpec;
  validateSpec(spec);
}

function trialBinding() {
  if (!ticketPath && !caseName) return null;
  need(ticketPath && ['happy','program','semantic'].includes(caseName), '请提供制作绑定文件和正确的试用类别');
  const b = readJSON(path.resolve(ticketPath));
  need(nonempty(b.runId) && nonempty(b.ticket) && path.relative(root, b.target) === '' &&
    b.designHash === hash(JSON.stringify(baseSpec)), '制作凭据与当前工作包不匹配');
  return { authorRun: b.runId, ticket: b.ticket, case: caseName };
}

function snapshot(ctx) {
  const evidence = {};
  for (const [ref, file] of Object.entries(work.artifacts(ctx))) {
    try {
      evidence[ref] = { path: file, version: version(file) };
    } catch (err) {
      evidence[ref] = { path: file, version: null, error: err.message };
    }
  }
  const stages = {};
  for (const step of spec.steps) {
    const issues = [];
    for (const ref of step.evidence) {
      if (!evidence[ref]?.version) issues.push({ rule: 'evidence', message: '缺少或无法读取 ' + ref });
    }
    try {
      issues.push(...work.checks(ctx, step.id));
    } catch (err) {
      issues.push({ rule: 'input', message: err.message });
    }
    const parents = step.after.map(id => stages[id]);
    const stamp = hash(JSON.stringify([ctx.skillVersion, parents.map(p => p.stamp), step.evidence.map(k => evidence[k]?.version)]));
    const waiting = step.after.filter(id => !stages[id].current);
    const recorded = ctx.state.steps[step.id] === stamp;
    stages[step.id] = { stamp, current: !waiting.length && !issues.length && recorded, recorded, waiting, issues };
  }
  const revision = hash(JSON.stringify([ctx.state.id, ctx.input, evidence, stages, ctx.skillVersion]));
  return { revision, evidence, stages };
}

function request(ctx, snap) {
  if (ctx.state.pending?.revision === snap.revision) return ctx.state.pending;
  return {
    state: 'review_required', requestId: randomUUID(), runId: ctx.state.id, revision: snap.revision,
    goal: ctx.input.goal, input: ctx.input, skillVersion: ctx.skillVersion,
    reviewer: spec.reflection.reviewer, questions: [...spec.reflection.questions, ...work.reviewQuestions(ctx, snap.evidence)], rules: spec.rules,
    repairSteps: spec.steps.map(s => s.id), evidence: snap.evidence, gates: snap.stages,
  };
}

function validateAnswers(receipt, req) {
  need(['pass', 'revise', 'blocked'].includes(receipt.decision), '结论须为 pass、revise 或 blocked');
  for (const question of req.questions) {
    const a = receipt.answers?.[question.id];
    need(nonempty(a?.observation) && Array.isArray(a.evidence) && a.evidence.length, '缺少观察或证据：' + question.id);
    for (const ref of a.evidence) {
      need(['goal', 'gates'].includes(ref) || Object.hasOwn(req.evidence, ref), '未知证据：' + ref);
    }
    if (receipt.decision === 'pass') {
      for (const ref of question.evidence) {
        need(a.evidence.includes(ref) && req.evidence[ref]?.version, '通过结论缺少当前实物：' + ref);
      }
    }
  }
  if (receipt.decision !== 'pass') need(nonempty(receipt.reason), '请说明返修原因或受阻条件');
  if (receipt.decision === 'revise') need(req.repairSteps.includes(receipt.repairStep), '请选择有效的返修步骤');
}

function dispatch(ctx, stateFile) {
  const { state } = ctx;
  const save = () => writeJSON(stateFile, state);
  const snap = snapshot(ctx);
  if (action === 'status') {
    const last = state.outcome?.revision === snap.revision ? state.outcome : null;
    return { state: last?.state ?? (state.pending?.revision === snap.revision ? 'review_required' : 'working'),
      skillId: spec.id, skillVersion: ctx.skillVersion, runId: state.id, trial: state.trial,
      input: ctx.input, inputBase: ctx.base, ...snap, outcome: last };
  }
  if (action === 'step') {
    const step = spec.steps.find(s => s.id === argument);
    need(step, '未知步骤：' + argument);
    const waiting = snap.stages[step.id].waiting;
    need(!waiting.length, '先完成当前版本的前置步骤：' + waiting.join(', '));
    // Invalidate first, so a failed retry cannot reuse an earlier success.
    delete state.steps[step.id];
    delete state.pending;
    delete state.outcome;
    save();
    work.act(ctx, step.id);
    const stage = snapshot(ctx).stages[step.id];
    need(!stage.waiting.length && !stage.issues.length, JSON.stringify({ repairStep: step.id, waiting: stage.waiting, issues: stage.issues }));
    state.steps[step.id] = stage.stamp;
    save();
    return { state: 'step_complete', step: step.id, evidence: step.evidence, next: '继续后续步骤，收尾调用 finish' };
  }
  if (action === 'finish') {
    state.pending = request(ctx, snap);
    delete state.outcome;
    save();
    return state.pending;
  }
  need(action === 'reply' && argument, usage);
  const receipt = readJSON(path.resolve(argument));
  if (!state.pending && state.outcome?.requestId === receipt.requestId &&
      state.outcome.revision === snap.revision && state.outcome.receiptHash === hash(JSON.stringify(receipt))) {
    return state.outcome;
  }
  need(state.pending, '请先调用 finish 取得本次自省请求');
  if (state.pending.revision !== snap.revision) {
    state.pending = request(ctx, snap);
    save();
    process.exitCode = 2;
    return { ...state.pending, notice: '实物或门禁已变化，请对当前版本重新自省' };
  }
  const req = state.pending;
  need(receipt.requestId === req.requestId, '回执未对应当前待审请求');
  validateAnswers(receipt, req);
  if (req.reviewer === 'independent' && receipt.decision !== 'blocked') {
    need(work.verifyIndependent?.(ctx, req, receipt) === true, '该节点须由已绑定的独立审查者回传');
  }
  if (receipt.decision === 'pass') {
    need(Object.values(snap.stages).every(stage => stage.current), '程序门禁或步骤尚未通过，不能交付');
  } else if (receipt.decision === 'revise') {
    delete state.steps[receipt.repairStep];
  }
  const outcome = { state: { pass: 'complete', revise: 'needs_revision', blocked: 'blocked' }[receipt.decision],
    requestId: req.requestId, revision: receipt.decision === 'revise' ? snapshot(ctx).revision : snap.revision,
    receiptHash: hash(JSON.stringify(receipt)), review: receipt, reviewedRevision: req.revision, gates: req.gates };
  state.outcome = outcome;
  delete state.pending;
  save();
  return outcome;
}

try {
  validateSpec(spec);
  need(runPath && ['start','step','finish','reply','status'].includes(action), usage);
  const dir = path.resolve(runPath);
  need(!inside(root, dir), '运行目录必须放在 Skill 包外');
  const stateFile = path.join(dir, 'state.json');
  if (action === 'start') {
    need(argument, usage);
    const inputFile = path.resolve(argument);
    const input = readJSON(inputFile);
    need(nonempty(input?.goal), '输入 JSON 必须包含用户原话 goal');
    selectProfile(input);
    work.validateInput?.(input, path.dirname(inputFile), dir);
    const trial = trialBinding();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.mkdirSync(dir); // Exclusive creation prevents mixed runs.
    writeJSON(stateFile, { id: randomUUID(), skill: spec.id, input, base: path.dirname(inputFile), trial, steps: {} });
    print({ state: 'started', run: dir, next: spec.steps[0].id });
  } else {
    const lock = path.join(dir, '.ksl-lock');
    const fd = fs.openSync(lock, 'wx');
    try {
      fs.writeFileSync(fd, String(process.pid));
      const state = readJSON(stateFile);
      need(state.skill === spec.id, '运行目录属于其他 Skill');
      selectProfile(state.input);
      const ctx = { root, dir, state, input: state.input, base: state.base, skillVersion: version(root) };
      print(dispatch(ctx, stateFile));
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
} catch (err) {
  process.exitCode = 1;
  print({ state: 'error', message: err.message });
}
