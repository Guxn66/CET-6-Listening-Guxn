'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const S=require('../dist/study-tools.js');
const P=require('../dist/progress.js');
const cloud=require('../dist/cloud-core.js');
const validate=require('../server/validate.cjs');

test('study-tools option exclusions, firstPassageScore, 4 review reasons and wordKey behave consistently',()=>{
 assert.deepEqual(Object.keys(S.reasons),['unknown','unheard','logic','attention']);
 let ex={};
 ex=S.flipExclusion(ex,'q1','B','A');
 assert.equal(ex['q1:B'],true);
 // Cannot exclude the currently selected answer
 ex=S.flipExclusion(ex,'q1','A','A');
 assert.equal(ex['q1:A'],undefined);
 // Selecting an excluded option automatically clears its exclusion
 ex=S.selectOption(ex,'q1','B');
 assert.equal(ex['q1:B'],undefined);
 ex=S.flipExclusion(ex,'q1','C','B');
 ex=S.flipExclusion(ex,'q2','D',undefined);
 ex=S.clearPassageExclusions(ex,[{questionId:'q1'}]);
 assert.deepEqual(ex,{'q2:D':true});

 const score=S.firstPassageScore([{questionId:'q1',correctAnswer:'A'},{questionId:'q2',correctAnswer:'C'}],{q1:'A',q2:'B'});
 assert.deepEqual(score,{correct:1,total:2});
 assert.equal(S.matchesReason('q1','logic',{q1:'logic'}),true);
 assert.equal(S.matchesReason('q2','unmarked',{}),true);
 assert.equal(S.wordKey('   Self‐Discipline ’s '),  "self-discipline 's");
});

test('cloud protocol and strict schema accept all 4 review reasons, savedWords, and legacy payloads without savedWords',()=>{
 const a=cloud.state({});
 const b=cloud.state({
  reviewReasons:{q1:'logic',q2:'attention',q3:'unheard',q4:'unknown'},
  savedWords:{unorthodox:{text:'unorthodox',passageId:'2017-06-1-p1',sentenceId:'2017-06-1-p1-s1',at:'2026-12-07T08:00:00.000Z'}}
 });
 const d=cloud.projectedDelta(a,b);
 assert.equal(cloud.empty(d),false);
 const owner=randomUUID();
 const parsed=validate.sync.safeParse({owner,revision:0,ops:[{id:randomUUID(),delta:d}]});
 assert.equal(parsed.success,true,parsed.error?.message);

 // Legacy client op without savedWords map in seed or delta must still pass validation and apply cleanly
 const legacySeed={answers:{q1:'A'},notes:{},reviewReasons:{q1:'unheard'},optionMarks:{},favorites:[],completed:[],history:[],studySeconds:10};
 const legacyOp={id:randomUUID(),seed:legacySeed};
 assert.equal(validate.sync.safeParse({owner,revision:-1,ops:[legacyOp]}).success,true);

 const oldServerDoc={state:{answers:{q0:'B'},notes:{},reviewReasons:{},optionMarks:{},favorites:[],completed:[],history:[],studySeconds:5},deleted:{}};
 cloud.apply(oldServerDoc,{delta:d});
 assert.equal(oldServerDoc.state.reviewReasons.q1,'logic');
 assert.equal(oldServerDoc.state.savedWords.unorthodox.text,'unorthodox');
 assert.equal(oldServerDoc.state.answers.q0,'B');
});

test('progress delta and mergeBackup preserve exclusions, savedWords, penWidth and playerStacked',()=>{
 const s1={answers:{},notes:{},optionMarks:{},reviewReasons:{},exclusions:{},savedWords:{},favorites:[],completed:[],reservedPlayed:[],history:[],inkNotes:{},penWidth:3.2,playerStacked:false};
 const s2={...s1,exclusions:{'q1:C':true},savedWords:{colleague:{text:'colleague',passageId:'p1',sentenceId:'s1'}},penWidth:4.6,playerStacked:true};
 const d=P.delta(s1,s2);
 const applied=P.apply(s1,d);
 assert.equal(applied.exclusions['q1:C'],true);
 assert.equal(applied.savedWords.colleague.text,'colleague');
 assert.equal(applied.penWidth,4.6);
 assert.equal(applied.playerStacked,true);
});
