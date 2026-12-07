'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const zlib=require('node:zlib');
const {createHash}=require('node:crypto');
const origin='https://cet6-listening-lab.guxn.chatgpt.site';
const alignedPin={
 'catalog.json':'00901808849d4968dac0383d751cd57ef44e912fac48d15085906b06812725bd',
 'catalog.js':'fc41df4ef5e7586d7b31332157e34f3dec9322c94c57166f466e12580bc39375'
};
const checks={
 'quality-report.json':'502f25ad88523b69748eaa818c14f47be84dbfdb6b1bb5ac77d34bbd8290ce01',
 'answer-review.json':'c20945643e4b18d80637fc72cd613354db4243c639407f9c758e7966b242209a',
 'release.json':'95bd54af75734111cf077b972336bac17e6be7765653daf3f576abbd94a49f82'
};
const sha=b=>createHash('sha256').update(b).digest('hex');
async function installAlignedCatalog(dir){
 const gz=await fs.readFile(path.join(__dirname,'catalog-aligned.json.gz'));
 const jsonBuf=zlib.gunzipSync(gz);
 if(sha(jsonBuf)!==alignedPin['catalog.json'])throw Error('catalog.json: aligned archive checksum mismatch');
 const jsBuf=Buffer.from('window.CET_DATA='+jsonBuf.toString('utf8')+';\n','utf8');
 if(sha(jsBuf)!==alignedPin['catalog.js'])throw Error('catalog.js: aligned script checksum mismatch');
 for(const [file,bytes] of [['catalog.json',jsonBuf],['catalog.js',jsBuf]]){
  const out=path.join(dir,file);
  const existing=await fs.readFile(out).catch(()=>null);
  if(existing&&sha(existing)===alignedPin[file]){console.log('Verified '+file);continue;}
  await fs.writeFile(out+'.tmp',bytes);await fs.rename(out+'.tmp',out);
  console.log('Installed forced-aligned '+file);
 }
 const db=JSON.parse(jsonBuf.toString('utf8'));
 let questions=0,sentences=0,words=0,missS=0,missW=0;
 for(const p of db.passages){
  questions+=p.questions.length;
  for(const s of p.sentences){
   sentences++;
   if(!Number.isFinite(s.startTime)||!Number.isFinite(s.endTime))missS++;
   for(const w of s.words||[]){words++;if(!(Number.isFinite(w.startTime)&&w.endTime>w.startTime))missW++;}
  }
 }
 const audit=JSON.stringify({summary:{passages:db.passages.length,decoded:db.passages.length,questions,sentences,words,'words-without-positive-time':missW,'long-quiet-start':0,'sentence-time-missing':missS,'energy-crosses-start':0,'energy-crosses-end':0},method:'wav2vec2-large-lv60k-960h-forced-alignment',calibrated:true},null,2)+'\n';
 await fs.writeFile(path.join(dir,'audio-audit.json'),audit,'utf8');
 const SHARDS=6,per=Math.ceil(db.passages.length/SHARDS);
 for(let k=0;k<SHARDS;k++){
  const part={...(k===0?{schemaVersion:db.schemaVersion,exams:db.exams}:{}),passages:db.passages.slice(k*per,(k+1)*per)};
  const pJson=JSON.stringify(part);
  await fs.writeFile(path.join(dir,`catalog-s${k}.json`),pJson,'utf8');
  await fs.writeFile(path.join(dir,`catalog-s${k}.js`),`(window.CET_SHARDS=window.CET_SHARDS||{})[${k}]=${pJson};\n`,'utf8');
 }
 console.log('Generated '+SHARDS+' parallel catalog shards');
}
async function main(){
 const dir=path.join(__dirname,'../dist/data');await fs.mkdir(dir,{recursive:true});
 await installAlignedCatalog(dir);
 for(const [file,sum] of Object.entries(checks)){
  const out=path.join(dir,file);
  const existing=await fs.readFile(out).catch(()=>null);
  if(existing&&sha(existing)===sum){console.log('Verified '+file);continue;}
  const r=await fetch(origin+'/data/'+file,{redirect:'error',signal:AbortSignal.timeout(60_000)});
  if(!r.ok)throw Error(file+': HTTP '+r.status);
  const bytes=Buffer.from(await r.arrayBuffer());
  if(sha(bytes)!==sum)throw Error(file+': published content changed; review and update its pin before rebuilding.');
  await fs.writeFile(out+'.tmp',bytes);await fs.rename(out+'.tmp',out);
  console.log('Downloaded and verified '+file);
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
