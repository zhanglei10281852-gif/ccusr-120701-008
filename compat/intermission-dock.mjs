import {readFileSync} from 'node:fs';import {crc32} from 'node:zlib';import assert from 'node:assert/strict';
const [request,ringDisk,soundDisk]=process.argv.slice(2);
const x=JSON.parse(readFileSync(request));
const sources=[ringDisk,soundDisk].map(f=>JSON.parse(readFileSync(f)));
assert.ok(Array.isArray(x.received)&&x.received.length===2);
const result=x.received.map((rows,i)=>{
 const site=i===0?'ring':'sound';const actual=sources[i];assert.equal(actual.station,site);
 assert.ok(Array.isArray(rows));return rows.map((row)=>{
   const q=actual.parts.find(p=>p.lesson===x.lesson&&p.relay===row.relay&&p.physical===row.hex);
   assert.ok(q);const b=Buffer.from(row.hex,'hex');assert.equal(b.length,16);assert.equal(b.readUInt16BE(0),0x4cd0);
   assert.equal(b[2],i+1);assert.equal(crc32(b.subarray(0,12)),b.readUInt32LE(12));
   return {station:site,beat:b[6],at:b.readUInt32LE(8),wire:q.relay,value:b[7]};
 });
});
console.log(JSON.stringify({lesson:x.lesson,acceptedPhysicalRecords:result}));
