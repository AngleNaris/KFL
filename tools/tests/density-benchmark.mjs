// Real headless Chromium CSS-scale viewport PNG, then repeated in-process pixel probes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium, getBrowserMeta } from '../lib/browser.mjs';
import { measurePixels } from '../lib/density-pixels.mjs';

const [w = '1440', h = '900', n = '40'] = process.argv.slice(2);
const [width, height, repeats] = [w,h,n].map(Number);
assert([width,height,repeats].every(Number.isSafeInteger) && width>0 && height>0 && repeats>=30 && repeats<=100 && width*height<=5_000_000);
const launched = [];
const spawn = childProcess.spawn;
childProcess.spawn = function(command,args,options) {
  const child = spawn.call(this,command,args,options);
  if (args.includes('--remote-debugging-pipe') && child.pid) {
    const identity = { pid:child.pid, command, purpose:'KFL benchmark Chromium via debugging pipe', ports:[], started:new Date().toISOString() };
    console.error(JSON.stringify(identity));
    launched.push(child);
  }
  return child;
};
console.error(JSON.stringify({pid:process.pid,command:'KFL density-benchmark.mjs',viewport:[width,height],ports:[],started:new Date().toISOString()}));
let browser;
try {
  browser = await launchChromium('density-benchmark');
  const page = await browser.newPage({ viewport:{width,height},deviceScaleFactor:1 });
  await page.goto(new URL('./fixtures/density/dense-good.html',import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);
  const tsShot = performance.now();
  const png = await page.screenshot({type:'png',scale:'css'});
  const capture = performance.now()-tsShot;
  const times = [];
  let reading;
  for (let i=0;i<=repeats;i++) {
    const start = performance.now();
    reading = measurePixels(png);
    times.push(performance.now()-start);
  }
  if (width*height<=4_000_000) assert.equal(reading.basis,'measured');
  else assert.equal(reading.reason,'oversize');
  const first = times.shift();
  times.sort((a,b)=>a-b);
  const r = value => Math.round(value*100)/100;
  const p = q => r(times[Math.ceil(q*times.length)-1]);
  console.log(JSON.stringify({
    fixture:fileURLToPath(new URL('./fixtures/density/dense-good.html',import.meta.url)).split(/[\\/]/).at(-1),
    node:process.version, browser:getBrowserMeta(browser).version, cpu:cpus()[0].model, sourcePx:reading.sourcePx,
    basis:reading.basis, reason:reading.reason ?? null, sha256:createHash('sha256').update(png).digest('hex'),
    pngBytes:png.length,repeats,ms:{capture:r(capture),first:r(first),p50:p(0.50),p95:p(0.95),max:p(1)},
  }));
} finally {
  childProcess.spawn = spawn;
  await browser?.close();
  for (const child of launched) assert(child.exitCode !== null || child.signalCode !== null, 'Owned Chromium still running: '+child.pid);
}
