
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {Bus,oldFrame,newFrame,parse} from '../hardware/bus.mjs';import {LineRelay} from '../hardware/line-relay.mjs';
import {Stage} from '../hardware/stage.mjs';import {paired} from '../compat/paired.mjs';
const load=n=>JSON.parse(fs.readFileSync(new URL('../fixtures/'+n,import.meta.url)));
const ringQuery=oldFrame(1,0x12).toString('hex');
const readFrames=result=>Buffer.from(result.chunks.map(x=>x.hex).join(''),'hex');
test('差分电平、线路实际转向延迟以及新老代片段隔离',()=>{
 const b=new Bus(load('bench.json')),relay=new LineRelay(b,load('relay-walk.json'));const contact={witness:'locked-contact'};
 const r=relay.move({at:1120,jack:'splice-R',...contact});
 assert.throws(()=>relay.enable({at:1125,station:'ring',...r,drive:'straight',until:1250}),/owned/);
 const wrong=relay.measure({at:1138,station:'ring',drive:'cross'});assert.ok(wrong.p_mV<wrong.n_mV);
 const correct=relay.measure({at:1139,station:'ring',drive:'straight'});assert.ok(correct.p_mV>correct.n_mV);
 relay.enable({at:1140,station:'ring',...r,drive:'straight',until:1230});
 let actual=relay.send({station:'ring',at:1141,hex:ringQuery,release:1156,revision:r.revision});assert.equal(actual.measuredRelease,1160);
 const loss=relay.read(1200);assert.ok(loss.events.some(x=>x.type==='lost-byte'));
 assert.throws(()=>parse(readFrames(loss)),/invalid/);
 relay.disable({at:1201,witness:'driver-disabled'});relay.powerLoss(1202);
 assert.throws(()=>relay.enable({at:1203,station:'ring',...r,drive:'straight',until:1270}),/owned/);
 const refreshed={...r,boot:2};relay.enable({at:1205,station:'ring',...refreshed,drive:'straight',until:1295});
 actual=relay.send({station:'ring',at:1205,hex:ringQuery,release:1216,revision:r.revision});assert.equal(actual.measuredRelease,1220);
 const valid=relay.read(1270);assert.equal(parse(readFrames(valid)).op,0x92);
 assert.ok(valid.chunks.every(c=>c.emission.boot===2&&c.revision===1));
});
test('换线后硬件接点争用与预算夹断，原基本内容仍可读',()=>{
 const b=new Bus(load('bench.json')),w=new LineRelay(b,load('relay-walk.json'));
 const r=w.move({at:1320,jack:'splice-L',witness:'locked-contact'});
 const early=w.measure({at:1326,station:'sound',drive:'cross'});const late=w.measure({at:1332,station:'sound',drive:'cross'});
 assert.ok(early.p_mV-early.n_mV<2*load('relay-walk.json').minimum_diff_half_mV);
 assert.ok(late.p_mV-late.n_mV>=2*load('relay-walk.json').minimum_diff_half_mV);
 w.enable({at:1332,station:'sound',...r,drive:'cross',until:1344});
 assert.throws(()=>w.enable({at:1333,station:'ring',...r,drive:'straight',until:1460}),/owned/);
 const frame=newFrame(2,0x21,18,[71,73,75,77]).toString('hex');
 const attempt=w.send({station:'sound',at:1334,hex:frame,release:1355,revision:r.revision});
 assert.equal(attempt.physical,5);assert.equal(attempt.attempted,11);
 assert.deepEqual(b.state('sound',1356).values,[2,4,6,8]);w.disable({at:1357,witness:'driver-disabled'});
 const moved=w.move({at:1360,jack:'splice-R',witness:'locked-contact'});
 assert.equal(moved.revision,2);assert.throws(()=>w.enable({at:1380,station:'sound',...r,drive:'cross',until:1420}),/owned/);
 w.enable({at:1380,station:'sound',...moved,drive:'cross',until:1490});
 const set=w.send({station:'sound',at:1381,hex:frame,release:1402,revision:moved.revision});assert.equal(set.measuredRelease,1403);
 const accepted=parse(readFrames(w.read(1435)));assert.equal(accepted.op,0xa1);
 const next=newFrame(2,0x22,19).toString('hex');
 w.send({station:'sound',at:1436,hex:next,release:1449,revision:moved.revision});
 const soundRead=readFrames(w.read(1490));assert.deepEqual(parse(soundRead).data.slice(3),[71,73,75,77]);
 assert.equal(w.status().rx.at(-1).emission.revision,2);
 w.disable({at:1500,witness:'driver-disabled'});
 w.enable({at:1520,station:'ring',...moved,drive:'straight',until:1630});
 w.send({station:'ring',at:1521,hex:ringQuery,release:1532,revision:moved.revision});
 const ringRead=readFrames(w.read(1600));assert.deepEqual(parse(ringRead).data.slice(2),[1,2,3,4]);
 w.disable({at:1601,witness:'driver-disabled'});const stage=new Stage(b,load('stage.json'));
 assert.throws(()=>w.couple(stage,{at:1602,boot:1,revision:1,witness:'stage-seat'}),/physical link/);
 const joint=w.couple(stage,{at:1602,boot:1,revision:moved.revision,witness:'stage-seat'});
 assert.equal(joint.lineRevision,2);assert.equal(joint.stageJack,'east');
 stage.trim({at:1603,station:'ring',route:'straight',boot:1,rev:0});stage.trim({at:1603,station:'sound',route:'cross',boot:1,rev:1});
 const anchors=Object.fromEntries(['ring','sound'].map(station=>[station,stage.anchor({at:1604,station})]));
 stage.pulse({at:1605,lesson:71,beats:3});stage.hostPowerLoss(1640);const physical=stage.read();
 assert.deepEqual(paired({lesson:71,relay:joint.stageRelay,jack:'east',expected:{ring:[1,2,3,4],sound:[71,73,75,77]},
  channels:[{station:'ring',frames:physical.frames.filter(x=>x.station==='ring').map(x=>x.hex),anchor:anchors.ring,readback:ringRead.toString('hex')},
    {station:'sound',frames:physical.frames.filter(x=>x.station==='sound').map(x=>x.hex),anchor:anchors.sound,readback:soundRead.toString('hex')}]}).differences,[1,1,1]);
});
test('旧线路回包可在新接点信号稳定后到达，但来源不随接点改变',()=>{
 const b=new Bus(load('bench.json')),w=new LineRelay(b,load('relay-walk.json'));
 const old=w.move({at:1120,jack:'splice-R',witness:'locked-contact'});w.enable({at:1140,station:'ring',...old,drive:'straight',until:1200});
 w.send({station:'ring',at:1140,hex:ringQuery,release:1151,revision:old.revision});
 const moved=w.move({at:1165,jack:'splice-L',witness:'locked-contact'});
 w.enable({at:1176,station:'ring',...moved,drive:'cross',until:1230});
 const delayed=w.read(1200);assert.ok(delayed.chunks.length>0);assert.ok(delayed.chunks.every(c=>c.revision===2&&c.emission.revision===1));
});

test('现场位时长同时约束慢线的命令和返回',()=>{
 const b=new Bus(load('bench.json')),config=load('relay-walk.json');
 Object.assign(config.jacks['splice-R'].ring,{bit_us:365,latency_us:410});
 const relay=new LineRelay(b,config);
 const r=relay.move({at:1120,jack:'splice-R',witness:'locked-contact'});
 const m=relay.measure({at:1139,station:'ring',drive:'straight'});
 const slot=Math.ceil(((m.lastEdge_us-m.firstEdge_us)/32*10+(m.firstEdge_us-m.at*1000))/1000);
 assert.equal(slot,5);
 relay.enable({at:1140,station:'ring',...r,drive:'straight',until:1240});
 const tx=relay.send({station:'ring',at:1140,hex:ringQuery,release:1161,revision:r.revision});
 assert.equal(tx.end,1165);
 assert.equal(relay.read(1230).chunks[0].at,1184);
});
