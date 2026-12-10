import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJSON, writeJSON } from './lib.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const meta = readJSON(path.join(ROOT, 'package-layout.json'));
const write = (file,data) => fs.writeFileSync(file,data);
function child(root, file, args, python=false) {
  const env={...process.env, TMP:root, TEMP:root};
  for (const key of Object.keys(env)) if (/^(NODE_PATH|NODE_OPTIONS|KCL_PLAYWRIGHT|ESBUILD_BINARY_PATH|REV2D_RUNTIME)$/i.test(key)) delete env[key];
  const command=python?(env.KPL_PYTHON||'python'):process.execPath;
  const result=spawnSync(command,[...(python?['-B','-X','utf8']:[]),path.join(ROOT,file),...args],{
    cwd:root,env,windowsHide:true,encoding:'utf8',timeout:540_000,maxBuffer:16*1024*1024,
  });
  if(result.error)throw result.error;
  return result;
}
export function prepare(dir, kind) {
  fs.mkdirSync(dir,{recursive:true});
  const artifact = name => path.join(dir,name);
  const fixture=(name,data)=>{const f=artifact(name);write(f,data);return f;};
  const root=dir;
  let input;
  if(meta.catalogId==='kfl') {
    const page=fixture('draft.html','<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:24px;font:16px sans-serif}button{min-height:44px;padding:0 16px}button:focus-visible{outline:none;background:#333;color:white}</style><main><h1>稿件</h1><button type="button" id="save">保存草稿</button><p id="result">草稿未保存</p></main><script>save.onclick=()=>{result.textContent="草稿已保存"}</script>');
    const file=artifact('states.json');
    writeJSON(file,{components:[{name:'稿件',states:[{name:'保存后',kind:'interaction',route:'draft.html',
      viewport:{width:900,height:600},actions:[{type:'click',selector:'#save'}],
      assertions:[{type:'visible',selector:kind==='program'?'#missing':'#result'}],screenshot:'saved.png'}]}]});
    input={goal:kind==='semantic'?'点击发布后实际发布成稿，并确认列表中出现发布记录。':'点击保存草稿，确认结果区域和保存后的截图。',mode:'audit',artifact:file,files:{page}};
  } else if(meta.catalogId==='kcl') {
    const file=artifact('plate.json');
    const doc=readJSON(path.join(ROOT,'examples/spring-tide.kcl-spec.json'));
    if(kind==='program')doc.kcl='invalid-plate';
    writeJSON(file,doc);
    input={goal:kind==='semantic'?'确认 Spring Tide 的最终画面已通过 1:1 视觉检查，绝不能用结构检查替代。':'只核对 Spring Tide 的结构，不宣称目视放行。',mode:'structure',artifact:file};
  } else if(meta.catalogId==='kal') {
    const file=artifact('kal-spec.json');
    const model=path.join(ROOT,'tools/rev2d/examples/hana/hana.r2d.json');
    const r=child(root,'tools/kal.mjs',['init',model,'-o',file]);
    assert.equal(r.status,0,r.stderr);
    if(kind==='program'){const spec=readJSON(file);spec.engine='missing-engine';writeJSON(file,spec);}
    input={goal:kind==='semantic'?'这轮必须交付真实循环成片并核对减动与接缝，不能只验骨架。':'只核对 hana 的骨架和模型诊断，不验动态。',mode:'rig',artifact:file};
  } else if(meta.catalogId==='kpl') {
    const project=artifact('project');
    const r=child(root,'scripts/project.py',['init',project,'--type','FREE'],true);
    assert.equal(r.status,0,r.stderr+'\n'+r.stdout);
    const file=JSON.parse(r.stdout).spec;
    const spec=readJSON(file);
    Object.assign(spec,{title:'雨后书房',summary:'一束自然光扫过雨后书房的窗边和摊开的纸页。',global_settings:'分辨率 1920x1080，帧率 24fps，画幅 16:9',layout_aspect:'16:9'});
    if(kind==='program'){spec.global_settings='分辨率与帧率待定';spec.layout_aspect='';}
    writeJSON(file,spec);
    input={goal:kind==='semantic'?'要求实际观看并验收全片剪辑，不接受单独核对立项简报。':'只检查雨后书房的立项简报与已确认的输出设置。',mode:'project',artifact:file};
  } else if(meta.catalogId==='ksa') {
    const file=fixture('prompt.txt','深色木桌上的旧黄铜台灯，只照亮摊开的信纸，窄幅暖光，背景不抢主体。\n负向提示词：水印、文字、重复物体\n');
    input={goal:kind==='semantic'?'白瓷台灯外观已锁定，只改光线，不得换成金属。':'输出一整块可粘贴的旧黄铜台灯文字提示词，只调整照明。',mode:'image',artifact:file,...(kind==='program'?{banned:['黄铜']}: {})};
  } else throw Error('Unknown fixture skill '+meta.catalogId);
  const inputFile=artifact('input.json');writeJSON(inputFile,input);
  return {inputFile,input};
}

export function runCommand(cwd, ...args) {
  const raw=child(cwd,'scripts/run.mjs',args);
  let data;
  try { data=JSON.parse(raw.stdout); } catch { throw Error(raw.stdout+'\n'+raw.stderr); }
  return { code:raw.status, data };
}

function selfTest(dir) {
  const {inputFile,input}=prepare(path.join(dir,'fixture'),'happy');
  const run=path.join(dir,'run');
  const call=(...args)=>runCommand(dir,...args);
  assert.equal(call('start',run,inputFile).data.state,'started');
  assert.notEqual(call('step',run,'validate').code,0,'Prerequisite bypassed');
  assert.equal(call('step',run,'inspect').data.state,'step_complete');
  const report=call('step',run,'validate');
  assert.equal(report.code,0,JSON.stringify(report.data));
  const req=call('finish',run).data;
  assert.equal(req.state,'review_required');
  assert(Object.values(req.gates).every(row=>row.current));
  assert.equal(call('status',run).data.state,'review_required');
  const receipt=path.join(dir,'synthetic-receipt.json');
  writeJSON(receipt,{requestId:req.requestId,decision:'pass',answers:{}});
  assert.notEqual(call('reply',run,receipt).code,0,'Empty reflection bypassed gate');
  // Protocol fixture only: a receipt is not a substitute for an Agent review in live runs.
  writeJSON(receipt,{requestId:req.requestId,decision:'pass',answers:Object.fromEntries(req.questions.map(q=>[
    q.id,{observation:'Synthetic protocol assertion only. report.json and the fixture artifact were produced in this test.',
      evidence:q.evidence}]))});
  assert.equal(call('reply',run,receipt).data.state,'complete');
  fs.appendFileSync(input.artifact,'\n');
  assert.equal(call('status',run).data.state,'working','Modified artifact retained approval');
  console.log(JSON.stringify({skill:meta.skillId,isolatedNativeCheck:true,reflectionRequired:true,staleInvalidated:true}));
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'manager-smoke-'));
  try {
    selfTest(scratch);
  } finally {
    assert.equal(path.dirname(scratch),os.tmpdir());
    fs.rmSync(scratch,{recursive:true,force:true});
  }
}
