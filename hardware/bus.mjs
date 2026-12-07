import fs from 'node:fs';import {pathToFileURL} from 'node:url';
export function xor(b){return [...b].reduce((a,v)=>a^v,0);}
export function crc16(b){let c=65535;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c&1)?(c>>>1)^0xa001:c>>>1;}return c;}
export function oldFrame(addr,op,data=[]){const b=Buffer.from([0xa1,addr,op,data.length,...data]);return Buffer.concat([b,Buffer.from([xor(b)])]);}
export function newFrame(addr,op,txn,data=[]){const b=Buffer.from([0xb2,addr,op,txn,data.length,...data]);const c=crc16(b);return Buffer.concat([b,Buffer.from([c&255,c>>>8])]);}
export function parse(b){if(b[0]===0xa1&&b.length===5+b[3]&&xor(b)===0)return {version:1,addr:b[1],op:b[2],data:[...b.subarray(4,-1)]};if(b[0]===0xb2&&b.length===7+b[4]&&crc16(b.subarray(0,-2))===b.readUInt16LE(b.length-2))return {version:2,addr:b[1],op:b[2],txn:b[3],data:[...b.subarray(5,-2)]};throw Error('invalid frame');}
export class Bus {
 constructor(cfg){this.cfg=cfg;this.time=0;this.cursor=0;this.events=[];this.received=[];this.line=[];this.targets=Object.fromEntries(Object.entries(cfg.devices).map(([s,c])=>[s,{...c,values:[...c.initial],boot:1,rev:0,pending:null,seen:new Map()}]));}
 byte(s){return Math.ceil(10000/this.targets[s].baud);}
 intersects(a,b,c,d){return a<d&&c<b;}
 advance(t){if(t<this.time)throw Error('time regressed');for(const d of Object.values(this.targets)){if(d.pending&&d.pending.at<=t){d.values=d.pending.values;d.rev=d.pending.rev;d.pending=null;}}this.time=t;}
 reply(s,at,release,frame,wireTicks=this.byte(s)){const end=at+frame.length*wireTicks;const collision=this.line.some(x=>this.intersects(at,end,x.start,x.end));this.line.push({start:at,end,kind:'device',station:s});const available=[];for(let i=0;i<frame.length;i++){const a=at+i*wireTicks,b=a+wireTicks;const window=this.cfg.windows.some(([first,last])=>a>=first&&b<=last);if(!collision&&window&&a>=release+this.cfg.hostRelease)available.push({at:b,byte:frame[i]});else this.events.push({type:'lost-byte',station:s,at:a});}for(let i=0;i<available.length;i+=3){const part=available.slice(i,i+3);this.received.push({station:s,at:part.at(-1).at,hex:Buffer.from(part.map(x=>x.byte)).toString('hex')});}return end;}
 send(s,start,hex,release,txTicks=this.byte(s)){this.advance(start);const d=this.targets[s],raw=Buffer.from(hex,'hex'),end=start+raw.length*txTicks;if(!this.cfg.windows.some(([a,b])=>start>=a&&end<=b))throw Error('outside adjustment window');if(release<end)this.events.push({type:'short-tx',station:s,start,end,release});const collision=this.line.some(x=>this.intersects(start,end,x.start,x.end));this.line.push({start,end,kind:'host',station:s});if(collision){this.events.push({type:'collision',station:s,at:start});this.received=this.received.filter(x=>x.at<=start||x.at>end);return {start,end,collision:true};}if(release<end)return {start,end};let f;try{f=parse(raw);}catch(e){this.events.push({type:'invalid-frame',station:s,at:end});return {start,end};}if(f.addr!==d.address||f.version!==(s==='ring'?1:2))return {start,end};this.advance(end);const replyAt=end+d.turn;
   if(s==='ring'&&f.op===0x11&&f.data.length){d.values=f.data;d.rev=(d.rev+1)&255;}
   else if(s==='ring'&&f.op===0x12)this.reply(s,replyAt,release,oldFrame(d.address,0x92,[d.boot,d.rev,...d.values]),txTicks);
   else if(s==='sound'&&f.op===0x21&&f.data.length){let v=d.seen.get(f.txn);if(v===undefined){v=((d.pending?.rev??d.rev)+1)&255;if(v===0)v=1;d.pending={rev:v,values:f.data,at:end+d.apply};d.seen.set(f.txn,v);}this.reply(s,replyAt,release,newFrame(d.address,0xa1,f.txn,[d.boot,v,1]),txTicks);}
   else if(s==='sound'&&f.op===0x22){this.advance(replyAt);this.reply(s,replyAt,release,newFrame(d.address,0xa2,f.txn,[d.boot,d.rev,d.pending?.rev??0,...d.values]),txTicks);}return {start,end};
 }
 read(t){this.advance(t);const chunks=this.received.filter(x=>x.at<=t);this.received=this.received.filter(x=>x.at>t);const events=this.events.splice(0);return {chunks,events};}
 deviceReset(s,t){this.advance(t);const d=this.targets[s];d.boot=(d.boot+1)&255;d.rev=0;d.pending=null;d.seen.clear();return {station:s,boot:d.boot};}
 hostReset(t){this.advance(t);return {time:t};}
 state(s,t){this.advance(t);const {boot,rev,values,pending}=this.targets[s];return {boot,rev,values,pending};}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const bus=new Bus(JSON.parse(fs.readFileSync(process.argv[2],'utf8')));console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(({op,args=[]})=>{try{return bus[op](...args);}catch(e){return {error:e.message};}}),null,2));}
