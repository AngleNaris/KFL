import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

test('host browser, independent states, evidence and exit codes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'kfl-state-'));
 const file=join(dir,'fixture.html'), manifest=join(dir,'states.json');
 const cli=fileURLToPath(new URL('../audit.mjs',import.meta.url));
 function run(args,expected,env=process.env){
   const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,env});
   assert.equal(r.status,expected,r.stdout+r.stderr);
   const report=JSON.parse(r.stdout);assert.equal(report.exitCode,expected);return report;
 }
 const css='<!doctype html><style>*:focus{outline:none}button,input{width:100px;height:40px}html{scrollbar-color:gray white}button{box-shadow:0 0 0 1px gray}</style>';
 const state=(name,actions,assertions)=>({name,route:'fixture.html',viewport:{width:800,height:600},actions,assertions});
 try{
   writeFileSync(file,css+`<button onclick="dlg.showModal()">Open</button><dialog id="dlg"><button>Done</button></dialog>
     <input oninput="out.textContent=this.value"><output id="out"></output>
     <div draggable="true" ondragstart="event.dataTransfer.setData('text/plain','OK')">Source</div>
     <section ondragover="event.preventDefault()" ondrop="event.preventDefault();this.textContent=event.dataTransfer.getData('text/plain')">Drop</section>
     <aside onwheel="this.textContent='Wheel'">Scroll</aside>`);
   const states=[
     {...state('dialog',[{type:'click',selector:'body > button'},{type:'wait',selector:'dialog[open]'}],[{type:'visible',selector:'dialog[open]'}]),screenshot:'dialog.png'},
     state('search',[{type:'fill',selector:'input',value:'abc'},{type:'key',selector:'input',key:'Backspace'}],[{type:'text',selector:'output',equals:'ab'}]),
     state('drag',[{type:'drag',selector:'[draggable]',to:'section'}],[{type:'text',selector:'section',equals:'OK'}]),
     state('wheel',[{type:'hover',selector:'aside'},{type:'wheel',dy:10},{type:'wait',selector:'aside:text-is("Wheel")'}],[{type:'text',selector:'aside',equals:'Wheel'}])
   ];
   const save=states=>writeFileSync(manifest,JSON.stringify({components:[{name:'fixture',states}]}));
   save(states);const good=run(['--manifest',manifest],0);
   assert.equal(good.states.length,4);
   for(const row of good.states){assert.equal(row.assertionCount,1);assert.equal(Object.keys(row.probes).length,5);}
   assert.equal(good.states[0].screenshot.sha256,createHash('sha256').update(readFileSync(join(dir,'dialog.png'))).digest('hex'));
   save([state('unmet',[],[{type:'text',selector:'section',equals:'missing'}])]);
   assert.equal(run(['--manifest',manifest],1).states[0].violations[0].check,'assertion-failed');
   const group='<button>A</button><button>B</button>';
   writeFileSync(file,css+'<style>button:focus{outline:2px solid red;box-shadow:0 0 0 3px blue}</style><article>'+group+'</article><article>'+group+'</article><div role="toolbar">'+group+group+'</div><div style="width:2000px;height:1px"></div><div style="width:10px;overflow:hidden">Clipped</div><div style="position:fixed;top:0;left:0;width:110px;height:52px"></div>');
   const bad=run(['--html',file],1).states[0].probes;
   const checks=Object.values(bad).flatMap(p=>p.violations.map(v=>v.check));
   for(const check of ['focus-outline','focus-shadow','repeated-actions','button-wall','clipped','occluded','viewport-overflow']) assert.ok(checks.includes(check),check+' '+checks);
   const path=join(dir,'missing.exe');
   const absent=run(['--html',file],2,{...process.env,KFL_CHROMIUM:path});
   assert.equal(absent.diagnostic.attempts[0].path,path);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
