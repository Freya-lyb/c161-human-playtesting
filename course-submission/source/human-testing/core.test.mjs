// Offline engineering fixtures only; never participant responses or files under data/human/.
import test from 'node:test';
import assert from 'node:assert/strict';
import {participantId,checkRatings,currentCondition,addRating,interrupted,csv} from './web/core.mjs';
test('Only the six assigned IDs are accepted',()=>{
  assert.equal(participantId(' p01 '),'P01');for(const id of ['P00','P07','Alice','PREVIEW',''])assert.throws(()=>participantId(id));
});
test('Missing/out-of-range/noninteger ratings or missing justifications are rejected',()=>{
  const v={engagement:1,functionality:5,willingness_to_continue:10,engagement_reason:'unit fixture',functionality_reason:'unit fixture',willingness_to_continue_reason:'unit fixture'};
  checkRatings(v);for(const score of ['',0,11,1.5,'NaN'])assert.throws(()=>checkRatings({...v,engagement:score}));
  assert.throws(()=>checkRatings({...v,functionality_reason:''}));
});
test('Completed conditions cannot be overwritten and repeated-measure identity is preserved',()=>{
  const state={records:[],active:null},active={participant_id:'PREVIEW',condition_id:'unit-A',attempt_id:'offline-only',action_count:1,end_utc:'2026-01-01T00:00:01Z'};
  const values={engagement:1,functionality:5,willingness_to_continue:10,engagement_reason:'unit fixture',functionality_reason:'unit fixture',willingness_to_continue_reason:'unit fixture',played_confirmation:true};
  assert.equal(addRating(state,active,values).total_score,16);
  assert.throws(()=>addRating(state,active,values));
  assert.equal(currentCondition(state,[{condition_id:'unit-A'},{condition_id:'unit-B'}]).condition_id,'unit-B');
});
test('Interrupted attempts are retained without inventing ratings',()=>{
  const state={records:[],active:{participant_id:'PREVIEW',condition_id:'unit-A',start_utc:'2026-01-01T00:00:00Z'}};
  interrupted(state,'2026-01-01T00:00:01Z');assert.equal(state.records[0].engagement,'');assert.equal(state.records[0].status,'interrupted');
  assert.equal(currentCondition(state,[{condition_id:'unit-A'}]).condition_id,'unit-A');
});
test('CSV retains quotes/newlines and defuses spreadsheet formula text',()=>{
  const text=csv([{participant_id:'PREVIEW',engagement_reason:'=1+1',functionality_reason:'a,"b"\nc'}]);
  assert.ok(text.startsWith('\ufeffschema_version,data_kind,study_id,'));assert.ok(text.includes("'=1+1"));assert.ok(text.includes('"a,""b""\nc"'));
});
test('Ratings cannot bypass game input, ending or per-trial participation confirmation',()=>{
  const s={records:[]},a={condition_id:'unit-A',action_count:0,end_utc:'2026-01-01T00:00:01Z'};
  assert.throws(()=>addRating(s,a,{played_confirmation:true}));
  assert.throws(()=>addRating(s,{...a,action_count:1},{played_confirmation:false}));
  assert.throws(()=>addRating(s,{...a,action_count:1,end_utc:null},{played_confirmation:true}));
});
test('CSV includes the full willingness-to-continue reason field',()=>{
  const s=csv([{participant_id:'PREVIEW',willingness_to_continue_reason:'UNSCORED_QA_REASON'}]);
  assert.ok(s.includes('willingness_to_continue_reason'));assert.ok(s.includes('UNSCORED_QA_REASON'));
});
