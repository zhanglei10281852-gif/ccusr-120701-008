import {createServer} from 'node:net';import {readFileSync,writeFileSync,renameSync} from 'node:fs';import {crc32} from 'node:zlib';
const [station,port='0',disk,adoptedDisk]=process.argv.slice(2);if(!['ring','sound'].includes(station))throw Error('actual performer');
let s={station,boot:1,tick:0,link:null,parts:[],pending:[]};
try{s=JSON.parse(readFileSync(disk));if(s.station!==station)throw Error('station');s.boot++;s.tick=0;s.link=null;s.pending=[];}catch(e){if(e.code!=='ENOENT')throw e;}
const save=()=>{writeFileSync(disk+'.tmp',JSON.stringify(s));renameSync(disk+'.tmp',disk);};
function settle(at){
   for(const p of s.pending.filter(p=>p.planned<=at)){
      if(p.relay!==s.link)continue;
      const live=JSON.parse(readFileSync(adoptedDisk));
      if(live.station!==station||live.boot!==p.deviceBoot||live.rev!==p.deviceRev||live.at>p.planned||!Number.isInteger(live.values[p.beat]))continue;
      const z=Buffer.alloc(16);z.writeUInt16BE(0x4cd0);z[2]=station==='ring'?1:2;z[3]=s.boot;
      z.writeUInt16LE(p.lesson,4);z[6]=p.beat;z[7]=live.values[p.beat];z.writeUInt32LE(p.planned,8);z.writeUInt32LE(crc32(z.subarray(0,12)),12);
      s.parts.push({lesson:p.lesson,beat:p.beat,at:p.planned,relay:p.relay,physical:z.toString('hex')});
   }s.pending=s.pending.filter(p=>p.planned>at);
}
function apply(x){if(x.op==='read')return s;if(x.boot!==s.boot||!Number.isInteger(x.at)||x.at<s.tick)return {error:'boot/tick'};
 settle(x.at);s.tick=x.at;save();
 if(x.op==='wire'&&typeof x.relay==='string'&&x.witness==='seated-contact'){s.link=x.relay;}
 else if(x.op==='arm'&&s.link===x.relay&&Number.isInteger(x.lesson)&&Number.isInteger(x.beat)&&Number.isInteger(x.planned)&&x.planned>=x.at&&
         adoptedDisk&&Number.isInteger(x.deviceBoot)&&Number.isInteger(x.deviceRev)&&!s.parts.some(r=>r.lesson===x.lesson&&r.beat===x.beat)&&
         !s.pending.some(r=>r.lesson===x.lesson&&r.beat===x.beat))s.pending.push({...x});
 else if(x.op==='pause'&&s.link===x.relay&&x.witness==='physical-mute')s.pending=[];
 else if(x.op==='advance'){

 }else return {error:'unavailable or played'};s.tick=x.at;save();return s;
}
const server=createServer(c=>{c.setEncoding('utf8');let b='';c.on('data',p=>{b+=p;if(!b.includes('\n'))return;try{c.end(JSON.stringify(apply(JSON.parse(b.split('\n',1)[0])))+'\n');}catch{c.end('{"error":"frame"}\n');}});});save();server.listen(+port,'127.0.0.1',()=>console.log(server.address().port));
