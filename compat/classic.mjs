import fs from 'node:fs';import {pathToFileURL} from 'node:url';
export function classic(b){if(b.length<8||b.subarray(0,4).toString()!=='CL01'||b.length!==8+b[6]||[...b].reduce((a,v)=>a^v,0)!==0)throw Error('classic data');return {boot:b[4],revision:b[5],values:[...b.subarray(7,-1)]};}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(classic(fs.readFileSync(process.argv[2]))));
