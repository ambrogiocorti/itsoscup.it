import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getSportRules,applySportDefaults,getPeriodCount,applyMatchRegulation,getMatchPhase} from '../js/sport-rules.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('score buttons follow the sport',()=>{
 assert.deepEqual(getSportRules('calcio').scoreSteps,[1]);
 assert.deepEqual(getSportRules('pallamano').scoreSteps,[1]);
 assert.deepEqual(getSportRules('pallavolo').scoreSteps,[1]);
 assert.deepEqual(getSportRules('basket').scoreSteps,[1,2,3]);
});

test('timeouts, fouls, cards and periods follow the sport',()=>{
 assert.equal(getSportRules('calcio').timeouts,0);
 assert.equal(getSportRules('basket').timeouts,0);
 assert.ok(getSportRules('pallavolo').timeouts>0);
 assert.equal(getSportRules('basket').fouls,true);
 assert.equal(getSportRules('calcio').fouls,true);
 assert.equal(getSportRules('calcio').foulsExpel,false);
 assert.equal(getSportRules('pallamano').foulsExpel,false);
 assert.equal(getSportRules('calcio').cards,true);
 assert.equal(getSportRules('pallavolo').cards,true);
 assert.equal(getSportRules('pallavolo').yellowExpels,false);
 assert.equal(getSportRules('pallamano').cards,true);
 assert.equal(getSportRules('pallavolo').period.label,'Set');
 assert.equal(getSportRules('basket').period.label,'Tempo');
});

test('sport periods and timeouts always follow the sport rules',()=>{
 const base={timeouts_per_team:2,quarters_count:4};
 assert.equal(applySportDefaults('calcio',base,false).timeouts_per_team,0);
 assert.equal(applySportDefaults('calcio',base,true).timeouts_per_team,0);
 assert.equal(applySportDefaults('basket',{...base,max_fouls:3},true).max_fouls,3);
 assert.equal(getPeriodCount('calcio',applySportDefaults('calcio',base,false)),1);
});

test('sport visibility does not use the class that setEditable resets',()=>{
 const live=read('js/main-live.js');
 assert.match(live,/classList\.toggle\('sport-off', delta > 0 && !rules\.scoreSteps\.includes\(delta\)\)/);
 assert.doesNotMatch(live,/\[data-score-delta="2"\], \[data-score-delta="3"\]/);
 assert.match(read('css/style.css'),/\.sport-off \{\n  display: none !important;/);
});

test('match status is automatic',()=>{
 const live=read('js/main-live.js'),admin=read('js/main-admin.js'),sql=read('sql/068_stato_automatico_e_notifiche.sql');
 assert.match(live,/clock_started: Boolean\(state\.clockStarted\)/);
 assert.match(live,/state\.phase = 'awaiting_signatures'/);
 assert.doesNotMatch(admin,/match-operational-status-select/);
 assert.doesNotMatch(admin,/Rendi ufficiale<\/button>/);
 assert.match(sql,/new\.operational_status := 'official'/);
 assert.match(sql,/itsos-match-reminders/);
});

test('volleyball sets are not timed and the period clock restarts on the next period',()=>{
 assert.equal(getSportRules('pallavolo').timedPeriods,false);
 assert.notEqual(getSportRules('basket').timedPeriods,false);
 const live=read('js/main-live.js');
 assert.match(live,/if \(next !== state\.quarter\) state\.periodStart = state\.duration;/);
 assert.match(live,/period_start: state\.periodStart/);
});

test('match chronology fills itself from live actions',()=>{
 const live=read('js/main-live.js');
 for(const type of ['score','score_correction','period','match_start','foul','yellow_card','red_card','timeout','match_end'])
  assert.match(live,new RegExp(`logAutoEvent\\('${type}'`),type);
 assert.match(read('js/main-admin.js'),/eventLog: snapshotEvents\.length \? snapshotEvents : storedEvents/);
});

test('match length follows the 2026/27 regolamento for phase and gender',()=>{
 const reg=(type,name,round)=>applyMatchRegulation({sport:{sport_type:type,name},round_name:round},{timeouts_per_team:2,max_fouls:5});
 assert.equal(getMatchPhase('Girone 18 gennaio (Ritorno)'),'eliminatorie');
 assert.equal(getMatchPhase('Girone finale'),'girone_finale');
 assert.equal(getMatchPhase('Finale 1°-2°'),'finale');
 assert.deepEqual([reg('calcio','Calcio M','Girone 18 gennaio (Andata)').quarters_count,reg('calcio','Calcio M','Girone 18 gennaio (Andata)').quarter_duration_sec],[1,420]);
 assert.equal(reg('basket','Basket F','Girone 20 gennaio (Andata)').quarter_duration_sec,360);
 assert.equal(reg('basket','Basket M','Girone 20 gennaio (Andata)').quarter_duration_sec,420);
 assert.equal(reg('basket','Basket M','Girone finale').quarter_duration_sec,600);
 assert.deepEqual([reg('basket','Basket F','Finale 1°-2°').quarters_count,reg('basket','Basket F','Finale 1°-2°').quarter_duration_sec],[2,360]);
 assert.equal(reg('basket','Basket M','x').max_fouls,3);
 assert.equal(reg('basket','Basket M','x').timeouts_per_team,0);
 assert.equal(reg('pallamano','Pallamano F','Girone finale').quarter_duration_sec,480);
 assert.equal(reg('pallavolo','Pallavolo F','Girone finale').quarters_count,3);
 assert.equal(reg('pallavolo','Pallavolo F','Girone 14 gennaio').quarter_duration_sec,undefined);
 assert.match(read('js/main-live.js'),/getPeriods\(\) > 1 \|\| state\.config\?\.period_limit_always/);
});
