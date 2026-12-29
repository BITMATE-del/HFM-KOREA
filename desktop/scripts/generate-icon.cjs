"use strict";
const sharp=require("sharp");
const fs=require("node:fs");
const path=require("node:path");
// The red HFM symbol is reconstructed from the site's official assets/hfm-korea-logo.svg.
// The same icon is used for the installer, executable, taskbar and desktop shortcut.
const mark='<path d="M0 22 L21 9 V57 L46 42 V65 L21 80 V59 L0 72 Z" fill="#f01529"/><path d="M21 58 L63 32 V53 L21 80 Z" fill="#e4001b"/><path d="M48 32 L75 16 V35 L48 51 Z" fill="#fc0b1e"/><path d="M48 58 L75 42 V61 L48 77 Z" fill="#cf0015"/><path d="M80 33 L104 50 L133 17 V70 H116 V43 L104 57 L80 40 Z" fill="#ee1125"/>';
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="42" fill="#182541"/><g transform="translate(20 14) scale(1.6)">'+mark+'</g><text x="128" y="229" text-anchor="middle" font-family="Arial,sans-serif" font-size="60" font-weight="900" letter-spacing="6" fill="#fff">HFM</text></svg>';
async function main(){
 const out=path.join(__dirname,"..","build");fs.mkdirSync(out,{recursive:true});
 const sizes=[16,24,32,48,64,128,256];
 const pngs=await Promise.all(sizes.map(size=>sharp(Buffer.from(svg)).resize(size,size).png().toBuffer()));
 const header=Buffer.alloc(6+16*sizes.length);
 header.writeUInt16LE(0,0);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
 let offset=header.length;
 for(let i=0;i<sizes.length;i++){
  const pos=6+i*16,size=sizes[i],png=pngs[i];
  header.writeUInt8(size===256?0:size,pos);
  header.writeUInt8(size===256?0:size,pos+1);
  header.writeUInt8(0,pos+2);header.writeUInt8(0,pos+3);
  header.writeUInt16LE(1,pos+4);header.writeUInt16LE(32,pos+6);
  header.writeUInt32LE(png.length,pos+8);header.writeUInt32LE(offset,pos+12);
  offset+=png.length;
 }
 fs.writeFileSync(path.join(out,"icon.ico"),Buffer.concat([header,...pngs]));
 fs.writeFileSync(path.join(out,"icon.png"),pngs[pngs.length-1]);
 console.log("HFM brand icon generated: 7 Windows sizes");
}
main().catch(e=>{console.error(e);process.exitCode=1});
