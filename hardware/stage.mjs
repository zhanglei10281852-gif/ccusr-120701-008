import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import { Bus } from './bus.mjs';

export class Stage {
  constructor(bus,config){this.bus=bus;this.config=config;this.relay=0;this.jack=null;this.trims=new Map();this.fired=new Set();this.events=[];this.frames=[];}
  move({at,jack,contact}){
    if(!Object.hasOwn(this.config.jacks,jack)||contact!=='seated')throw Error('no physical connection');
    this.bus.advance(at);this.jack=jack;this.relay++;this.trims.clear();
    this.events.push({kind:'move',relay:this.relay,jack,at});return {relay:this.relay,jack};
  }
  trim({at,station,route,boot,rev}){
    if(!this.jack||!['straight','cross'].includes(route))throw Error('direction');
    const observed=this.bus.state(station,at);
    if(observed.boot!==boot||observed.rev!==rev)throw Error('stale endpoint');
    this.trims.set(station,{route,boot,rev});this.events.push({kind:'trim',relay:this.relay,station,route,at,boot,rev});
    return {relay:this.relay,station,boot,rev};
  }
  anchor({at,station}){
    this.bus.advance(at);const {origin,drift}=this.config.sensors[station];
    return {station,at,tick:(origin+at*drift)&65535,step:drift,relay:this.relay};
  }
  pulse({at,lesson,beats}){
    if(!this.jack||!Number.isInteger(lesson)||lesson<1||lesson>65535||this.fired.has(lesson)||!Number.isInteger(beats)||beats<1||beats>8)throw Error('lesson already fired or invalid');
    this.bus.advance(at);this.fired.add(lesson);this.events.push({kind:'pulse',at,relay:this.relay,lesson,beats});
    for(let beat=0;beat<beats;beat++){
      const start=at+beat*this.config.pairedPulsePeriod;this.bus.advance(start);
      for(const [station,sensor] of Object.entries(this.config.sensors)){
        const t=this.trims.get(station),d=this.bus.state(station,start);
        if(!t||t.boot!==d.boot||t.rev!==d.rev||beat>=d.values.length){this.events.push({kind:'missing',station,at:start,lesson,beat});continue;}
        const actual=start+(t.route===this.config.jacks[this.jack][station]?sensor.delayGood:sensor.delayWrong);
        const b=Buffer.alloc(16);b.writeUInt16BE(0x4c);b[2]=sensor.code;b[3]=d.boot;b[4]=d.rev;b[5]=this.relay;b.writeUInt16LE(lesson,6);b[8]=beat;b.writeUInt16LE((sensor.origin+actual*sensor.drift)&65535,9);b[11]=d.values[beat];b.writeUInt32LE(crc32(b.subarray(0,12)),12);
        this.frames.push({station,at:actual,hex:b.toString('hex')});
      }
    }
    return {lesson,relay:this.relay};
  }
  hostPowerLoss(at){this.bus.hostReset(at);this.events.push({kind:'host-power-loss',at,relay:this.relay});}
  read(){return {relay:this.relay,jack:this.jack,events:structuredClone(this.events),frames:structuredClone(this.frames.filter(f=>f.at<=this.bus.time))};}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const bus=new Bus(JSON.parse(fs.readFileSync(process.argv[2],'utf8')));
  const stage=new Stage(bus,JSON.parse(fs.readFileSync(process.argv[3],'utf8')));
  console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(({device,op,args=[]})=>{try{return (device==='stage'?stage:bus)[op](...args);}catch(e){return {error:e.message};}}),null,2));
}
