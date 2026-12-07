import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {crc32} from 'node:zlib';
import {parse} from '../hardware/bus.mjs';

export function paired({lesson,jack,relay,expected,channels}){
  if(!['east','west'].includes(jack)||!Number.isInteger(relay)||relay<1||!Number.isInteger(lesson)||channels.length!==2||new Set(channels.map(s=>s.station)).size!==2)throw Error('paired classroom identity');
  const observations=Object.fromEntries(channels.map(c=>{
    const code={ring:1,sound:2}[c.station];const bus=parse(Buffer.from(c.readback,'hex'));const [boot,rev]=bus.data;
    if(!code||bus.addr!==code||bus.op!==(code===1?0x92:0xa2)||c.anchor.relay!==relay||c.anchor.station!==c.station||c.anchor.step!==(code===1?2:3)||!Number.isInteger(c.anchor.at))throw Error('mismatched endpoint');
    const values=bus.data.slice(code===1?2:3);if(JSON.stringify(values)!==JSON.stringify(expected[c.station]))throw Error('stale content');
    const beats=new Map();for(const hex of c.frames){const b=Buffer.from(hex,'hex');
      if(b.length!==16||b.readUInt16BE(0)!==0x4c||b[2]!==code||b[3]!==boot||b[4]!==rev||b[5]!==relay||b.readUInt16LE(6)!==lesson||crc32(b.subarray(0,12))!==b.readUInt32LE(12)||b[11]!==values[b[8]]||beats.has(b[8]))throw Error('stale or invalid physical frame');
      const delta=(b.readUInt16LE(9)-c.anchor.tick+65536)&65535;if(delta%c.anchor.step||delta/c.anchor.step>100)throw Error('invalid timestamp');
      beats.set(b[8],c.anchor.at+delta/c.anchor.step);
    }return [c.station,beats];
  }));
  const differences=[];for(let i=0;i<3;i++){
    const a=observations.ring.get(i),b=observations.sound.get(i);
    if(a===undefined||b===undefined||Math.abs(a-b)>3||(i&&(a-observations.ring.get(i-1)!==12||b-observations.sound.get(i-1)!==12)))throw Error('incomplete physical lesson');
    differences.push(b-a);
  }return {lesson,relay,jack,beats:3,differences};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(paired(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))));
