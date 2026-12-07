(function(g){
'use strict';
const reasons=Object.freeze({unknown:'生词不认识',unheard:'认识但没听出',logic:'逻辑误判',attention:'走神漏听'});
const markKey=(id,letter)=>id+':'+letter;
function flipExclusion(exclusions,id,letter,selected){
 if(!/^[ABCD]$/.test(letter)||letter===selected)return exclusions;
 const next={...exclusions},key=markKey(id,letter);
 if(next[key])delete next[key];else next[key]=true;
 return next;
}
function selectOption(exclusions,id,letter){
 const key=markKey(id,letter);
 if(!Object.hasOwn(exclusions,key))return exclusions;
 const next={...exclusions};delete next[key];return next;
}
function clearPassageExclusions(exclusions,questions){
 const next={...exclusions};
 for(const q of questions)for(const letter of 'ABCD')delete next[markKey(q.questionId,letter)];
 return next;
}
function firstPassageScore(questions,first){
 let correct=0,total=0;
 for(const q of questions){const chosen=first[q.questionId],answer=q.correctAnswer;if(!/^[ABCD]$/.test(chosen)||!/^[ABCD]$/.test(answer))continue;total++;if(chosen===answer)correct++;}
 return {correct,total};
}
function matchesReason(id,filter,labels){return filter==='all'||(filter==='unmarked'?!Object.hasOwn(reasons,labels[id]):labels[id]===filter);}
function wordKey(text){return String(text||'').trim().toLowerCase().replace(/’/g,"'").replace(/[‐‑]/g,'-');}
const api={reasons,markKey,flipExclusion,selectOption,clearPassageExclusions,firstPassageScore,matchesReason,wordKey};
if(typeof module!=='undefined')module.exports=api;g.CETStudy=api;
})(typeof window!=='undefined'?window:globalThis);
