import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TEAM_SPORTS,SPORT_LABELS} from '../js/app-config.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('handball is an approved team sport with tournament creation option',()=>{
 assert.ok(TEAM_SPORTS.includes('pallamano'));
 assert.equal(SPORT_LABELS.pallamano,'Pallamano');
 assert.match(read('admin/index.html'), /<option value="pallamano">Pallamano<\/option>/);
});
test('handball live follows the regolamento: one period in eliminatorie, two in the final, no timeouts',async()=>{
 const live=read('js/main-live.js');
 const {getSportRules,applyMatchRegulation}=await import('../js/sport-rules.js');
 const rules=getSportRules('pallamano');
 assert.equal(rules.period.count,1);
 assert.equal(rules.period.label,'Tempo');
 assert.equal(rules.timeouts,0);
 assert.equal(applyMatchRegulation({sport:{sport_type:'pallamano',name:'Pallamano F'},round_name:'Finale 1°-2°'}).quarters_count,2);
 assert.match(live,/function isHandballMatch/);
 assert.match(live,/\['calcio', 'basket', 'pallavolo', 'pallamano'\]/);
});
test('dashboard hero links to the actual admin routes',()=>{
 const html=read('admin/index.html');
 assert.match(html,/href="\/admin\?view=matches"/);
 assert.match(html,/href="\/admin\?view=operations"/);
});

test('handball 7-meter events are captured; 2-minute exclusion removed per regolamento',()=>{
 const ui=read('live.html'),live=read('js/main-live.js'),report=read('js/match-report.js');
 assert.doesNotMatch(ui,/value="two_minute"/);assert.match(ui,/value="seven_meter"/);
 assert.match(live,/option.hidden=!isHandballMatch/);
 assert.match(live,/isHandballMatch\(\) \|\| Boolean\(state.config/);
 assert.match(report,/two_minutes/);
 assert.match(report,/Esclusione 2 minuti/);
});
