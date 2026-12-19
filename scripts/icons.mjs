import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
function crc(buf) { let c=0xffffffff; for(const b of buf){c^=b; for(let i=0;i<8;i++) c=(c>>>1)^((c&1)?0xedb88320:0);} return (c^0xffffffff)>>>0; }
function chunk(type,data){const t=Buffer.from(type), n=Buffer.alloc(4), sum=Buffer.alloc(4); n.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t,data]))); return Buffer.concat([n,t,data,sum]);}
mkdirSync('public/icons',{recursive:true});
for(const s of [192,512]){
 const raw=Buffer.alloc((s*4+1)*s);
 for(let y=0;y<s;y++)for(let x=0;x<s;x++){
  const u=x/s,v=y/s; let rgb=[20,33,40];
  if(v>0.24&&v<0.76&&u>0.24&&u<0.76) {
   const stem=Math.abs(u-0.5)<0.025&&v>0.36;
   const leaf=(v>0.34&&v<0.58&&Math.abs(Math.abs(u-0.5)-(0.58-v)*0.8)<0.07);
   if(stem||leaf) rgb=[107,190,131];
  }
  const i=y*(s*4+1)+1+x*4; raw[i]=rgb[0];raw[i+1]=rgb[1];raw[i+2]=rgb[2];raw[i+3]=255;
 }
 const h=Buffer.alloc(13);h.writeUInt32BE(s,0);h.writeUInt32BE(s,4);h[8]=8;h[9]=6;
 writeFileSync('public/icons/icon-'+s+'.png',Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));
}
