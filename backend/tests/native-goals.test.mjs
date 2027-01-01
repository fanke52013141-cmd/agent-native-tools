// Place in backend/tests/ next to agent.test.ts. Node 24, Vitest 3. No network.
// Tests assert TARGET behaviour. The baseline is intentionally red. Do not invert assertions.
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import api from '../src/index';
import { issueToken, resolveAuthSecrets } from '../src/auth';
import { executeAgentTool } from '../src/agent/tools/index';
import * as model from '../src/agent/gemini';
import { getTaskCardStats, getBillStats } from '../src/services/stats';
import { getTaskCycleKey } from '../src/utils/time';

const files = import.meta.glob('../src/analytics/build.ts');
// SQLite uses a separate clock. Freeze its 'now' literal too, including column defaults.
const fixedSql = sql => sql.replace(/'now'/gi, "'2026-03-10 04:00:00'");
const NOW = '2026-03-10';
const ct = { date: NOW, time: '12:00', weekday: '周二', timezone: 'Asia/Shanghai' };
const meal = { flow_type:'expense', major_category:'食品酒水', minor_category:'早午晚餐', amount:32, note:'午餐' };
const call = (name, args) => ({ name, args });
const lunch = call('add_bill', meal);
const query = call('query_bills_stats', {period:'month'});
const turn = (...calls) => ({
  text:'', modelUsed:'offline-test', finishReason:'STOP',
  functionCalls:calls, rawModelParts:calls.map(functionCall=>({functionCall})),
});
let db, sqlite, env, token, queries, llm;
const pending = [];
const row = (sql,...args) => sqlite.prepare(sql).get(...args);
const many = (sql,...args) => sqlite.prepare(sql).all(...args);
const run = (sql,...args) => sqlite.prepare(sql).run(...args);
const tool = (name,args,raw='测试',time=ct) => executeAgentTool(name,args,env,time,raw);
const countBills = () => row("SELECT COUNT(*) n FROM bills WHERE status!='deleted'").n;
const countHits = () => row('SELECT COUNT(*) n FROM task_checkins WHERE is_deleted=0').n;
const flush = async () => { while(pending.length) await Promise.all(pending.splice(0)); };
function stmt(sql,args=[]) {
  function exec(mode){
    queries.push(sql);
    const ps = sqlite.prepare(fixedSql(sql));
    if(mode==='run') {
      const info=ps.run(...args);
      return {success:true,results:[],meta:{last_row_id:Number(info.lastInsertRowid),changes:Number(info.changes)}};
    }
    if(mode==='first') return ps.get(...args)??null;
    if(mode==='raw') { ps.setReturnArrays(true); return ps.all(...args); }
    const results=ps.all(...args);
    const meta=row('SELECT last_insert_rowid() last_row_id, changes() changes');
    return {success:true,results,meta};
  }
  return {
    bind:(...values)=>stmt(sql,values), run:async()=>exec('run'), all:async()=>exec('all'),
    first:async key=>{ const value=exec('first');return key===undefined?value:value?.[key]??null; },
    raw:async()=>exec('raw'), _exec:()=>exec('all'),
  };
}
async function request(path,method='GET',body){
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const req=new Request('https://test.invalid/api/'+path,{method,headers,body:body?JSON.stringify(body):undefined});
  const res=await api.fetch(req,env,{waitUntil:p=>pending.push(p)});
  const text=await res.text();
  let data;
  try { data=JSON.parse(text); } catch { data={text}; }
  return {status:res.status,data};
}
const chat=(message,requestId='qa-request-0001')=>request('chat','POST',{message,clientTime:ct,requestId});
beforeEach(async()=>{
  queries=[];
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-03-10T04:00:00Z'));
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('禁止真实网络访问');}));
  llm=vi.spyOn(model,'callGeminiWithRetry').mockRejectedValue(new Error('未设置模拟模型响应'));
  sqlite=new DatabaseSync(':memory:');
  for(const f of ['schema.sql','seed_categories.sql']) sqlite.exec(fixedSql(readFileSync(resolve('src/db',f),'utf8')));
  db={
    prepare:sql=>stmt(sql),
    exec:async sql=>{queries.push(sql);sqlite.exec(fixedSql(sql));return {count:1,duration:0};},
    batch:async statements=>{
      sqlite.exec('BEGIN');
      try {const out=statements.map(s=>s._exec());sqlite.exec('COMMIT');return out;}
      catch(e){sqlite.exec('ROLLBACK');throw e;}
    }
  };
  env={DB:db,ALLOW_DEV_DEFAULTS:'true',TIMEZONE:'Asia/Shanghai'};
  const cfg=resolveAuthSecrets(env);
  if(!cfg.ok)throw Error(cfg.error);
  token=await issueToken(cfg.username,cfg.signingKey);
});
afterEach(async()=>{
  try{await flush();}finally{sqlite.close();vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();}
});

it('B01 种子目录为支出 15/50、收入 4/5，二级组合不重复',()=>{
  const result=many('SELECT flow_type,COUNT(DISTINCT major_name) majors,COUNT(*) leaves FROM categories WHERE is_active=1 GROUP BY flow_type ORDER BY flow_type');
  expect(result).toEqual([{flow_type:'expense',majors:15,leaves:50},{flow_type:'income',majors:4,leaves:5}]);
  expect(many('SELECT 1 FROM categories GROUP BY flow_type,major_name,minor_name HAVING COUNT(*)>1')).toHaveLength(0);
});
it('B02 缺金额待补，不计入支出，按 ID 补金额后仅一笔',async()=>{
  await tool('add_bill',{...meal,amount:undefined},'午餐吃了面');
  const stats=()=>getBillStats(db,NOW,NOW,'expense',NOW);
  expect(await stats()).toMatchObject({totalAmount:0,totalCount:0,pendingAmountCount:1});
  await tool('update_bill',{bill_id:1,amount:18.5},'18.5');
  expect(await stats()).toMatchObject({totalAmount:18.5,totalCount:1,pendingAmountCount:0});
  expect(countBills()).toBe(1);
});
it('B03 多意图缺失备注时只取本项，不串入第二笔或待办',async()=>{
  const input='中午吃了牛肉面32元，打车18元，明天寄快递';
  const r=await tool('add_bill',{...meal,note:'',source_text:'中午吃了牛肉面32元'},input);
  expect(r.success).toBe(true);
  const b=row('SELECT note FROM bills WHERE id=1');
  expect(b.note).toContain('牛肉面');
  expect(b.note).not.toMatch(/打车|寄快递|32元|18元/);
  expect([...b.note].length).toBeLessThanOrEqual(32);
});
it('B04 明示非法金额与完全没报金额分开，非法值不写入',async()=>{
  const r=await tool('add_bill',{...meal,amount:-5},'午餐负五元');
  expect([r.success,countBills()]).toEqual([false,0]);
});
it('B05 无目标且多候选时，删除不得默认最后一笔',async()=>{
  await tool('add_bill',meal);await tool('add_bill',{...meal,amount:38});
  const r=await tool('delete_bill',{},'删除那笔午餐');
  expect([r.success,countBills()]).toEqual([false,2]);
});
it('B06 旧版本保存返回冲突，保留看板上新金额',async()=>{
  await tool('add_bill',meal);
  const a=await request('bills/1','PATCH',{amount:38,expectedVersion:1,actionId:'qa-patch-1'});
  expect(a.status).toBe(200);
  const b=await request('bills/1','PATCH',{amount:32,note:'工作餐',expectedVersion:1,actionId:'qa-patch-2'});
  expect([b.status,row('SELECT amount FROM bills WHERE id=1').amount]).toEqual([409,38]);
});

it('M01 同一轮可执行两笔账、两条待办和一条提醒',async()=>{
  llm.mockResolvedValueOnce(turn(lunch,call('add_bill',{...meal,minor_category:'早午晚餐',amount:68,note:'晚餐'}),
    call('add_todos',{titles:['买菜','寄快递'],todo_date:'2026-03-11'}),call('add_reminder',{content:'交房租',target_date:'2026-03-13',remind_time:'09:00'})));
  const r=await chat('午餐32，晚餐68，明天买菜并寄快递，周五9点提醒我交房租');
  await flush();
  expect(r.status).toBe(200);
  expect(row('SELECT COUNT(*) n,SUM(amount) total FROM bills')).toMatchObject({n:2,total:100});
  expect(row("SELECT COUNT(*) n FROM todos WHERE todo_date='2026-03-11'").n).toBe(2);
  expect(row("SELECT COUNT(*) n FROM todos WHERE reminder_status='pending' AND remind_at='2026-03-13 09:00'").n).toBe(1);
});
it('M02 同 requestId 重放一次，另一个新 requestId 可再记同一笔',async()=>{
  llm.mockResolvedValue(turn(lunch));
  await chat('午餐32元','qa-replay-0001'); await flush();
  await chat('午餐32元','qa-replay-0001'); await flush();
  const first=countBills();
  await chat('午餐32元','qa-replay-0002'); await flush();
  expect([first,countBills()]).toEqual([1,2]);
});
it('M03 记账已提交后分析服务异常，按原请求重试不重复入账',async()=>{
  const runChat=()=>chat('午餐32元，分析本月支出','qa-failure-0001');
  llm.mockResolvedValueOnce(turn(lunch,query)).mockRejectedValueOnce(Error('分析超时'))
    .mockResolvedValueOnce(turn(lunch,query)).mockResolvedValue({...turn(),text:'分析完成'});
  const first=await runChat();await flush();
  expect(countBills()).toBe(1);
  await runChat();await flush();
  expect([first.status,countBills(),row('SELECT SUM(amount) amt FROM bills').amt]).toEqual([200,1,32]);
  expect(first.data.actions).toEqual(expect.arrayContaining([expect.objectContaining({status:'succeeded',tool:'add_bill'})]));
});
it('M04 模型截断时不执行残缺批次，也不宣布全部完成',async()=>{
  llm.mockResolvedValue({...turn(lunch),finishReason:'MAX_TOKENS'});
  const result=await chat('午餐32元，晚餐68元');
  await flush();
  expect(countBills()).toBe(0);
  expect(['needs_input','incomplete','processing']).toContain(result.data.status);
});
it('M05 100 项执行器压力样例，单轮已解析动作不得只取前两项',async()=>{
  const args=Array.from({length:100},(_,i)=>({...meal,note:'午餐'+(i+1),amount:1}));
  llm.mockResolvedValueOnce(turn(...args.map(a=>call('add_bill',a))));
  await chat(args.map(a=>a.note+'花了1元').join('，'));await flush();
  expect(row('SELECT COUNT(*) n,COUNT(DISTINCT note) kinds,SUM(amount) total FROM bills')).toMatchObject({n:100,kinds:100,total:100});
},20000);
it('M06 同一请求 ID 改成另一笔内容必须报冲突',async()=>{
  llm.mockResolvedValueOnce(turn(lunch)).mockResolvedValueOnce(turn(call('add_bill',{...meal,amount:38})));
  await chat('午餐32元','qa-collision-0001');await flush();
  const next=await chat('午餐38元','qa-collision-0001');await flush();
  expect([next.status,countBills()]).toEqual([409,1]);
});

it('T01 日目标 3 次，真实进度随每次打卡和撤销更新',async()=>{
  await tool('create_task_card',{name:'喝水',cycle_type:'daily',target_count:3});
  const seq=[];
  for(const action of ['checkin','checkin','checkin','undo']){
    await tool('checkin_task_card',{task_card_id:1,action});
    const c=(await getTaskCardStats(db,NOW,NOW,NOW)).cards[0];
    seq.push([c.currentCycleDone,c.currentCycleAchieved]);
  }
  expect(seq).toEqual([[1,false],[2,false],[3,true],[2,false]]);
});
it('T02 新日、新周和新月均自动开启新周期，周一开周',()=>{
  expect(getTaskCycleKey('daily','2026-03-10')).not.toBe(getTaskCycleKey('daily','2026-03-11'));
  expect(getTaskCycleKey('weekly','2026-03-08')).toBe('W:2026-03-02');
  expect(getTaskCycleKey('weekly','2026-03-09')).toBe('W:2026-03-09');
  expect(getTaskCycleKey('monthly','2026-02-28')).toBe('M:2026-02');
  expect(getTaskCycleKey('monthly','2026-03-01')).toBe('M:2026-03');
});
it('T03 不支持年度任务，不得悄悄转成每周',async()=>{
  const r=await tool('create_task_card',{name:'阅读',cycle_type:'yearly',target_count:3});
  expect([r.success,row('SELECT COUNT(*) n FROM task_cards').n]).toEqual([false,0]);
});
it('T04 目标提高后上周仍为 3/3，不按 3/5 重算',async()=>{
  const start={...ct,date:'2026-03-02',weekday:'周一'};
  await tool('create_task_card',{name:'跑步',cycle_type:'weekly',target_count:3},'每周跑步三次',start);
  run("UPDATE task_cards SET created_at='2026-03-02 00:00:00' WHERE id=1");
  for(const day of ['02','04','06'])await tool('checkin_task_card',{task_card_id:1,checkin_date:'2026-03-'+day});
  const past=async()=> (await getTaskCardStats(db,'2026-03-02','2026-03-08',NOW)).cards[0];
  expect(await past()).toMatchObject({periodCheckins:3,periodTarget:3,completionRate:100});
  await tool('update_or_archive_task_card',{task_card_id:1,action:'update',target_count:5},'下周起每周跑5次');
  expect(await past()).toMatchObject({periodCheckins:3,periodTarget:3,completionRate:100});
});
it('T05 恢复父卡不会复活主动撤销的打卡',async()=>{
  await tool('create_task_card',{name:'喝水',cycle_type:'daily',target_count:3,checkin_today:true});
  await tool('checkin_task_card',{task_card_id:1,action:'undo'});
  expect(countHits()).toBe(0);
  expect((await request('task-cards/1','DELETE')).status).toBe(200);
  expect((await request('restore/task/1','POST',{})).status).toBe(200);
  expect(countHits()).toBe(0);
});
it('T06 重发同一次点击仅加一，新点击可以继续加一',async()=>{
  await tool('create_task_card',{name:'喝水',cycle_type:'daily',target_count:3});
  const hit=id=>request('task-cards/1/checkins','POST',{date:NOW,actionId:id});
  await hit('qa-click-0001');await hit('qa-click-0001');
  const afterReplay=countHits();
  await hit('qa-click-0002');
  expect([afterReplay,countHits()]).toEqual([1,2]);
});
it('T07 单周期超额不抵下一周期，达标次数和实际次数分离',async()=>{
  await tool('create_task_card',{name:'阅读',cycle_type:'daily',target_count:2},'每天阅读两次',{...ct,date:'2026-03-09',weekday:'周一'});
  run("UPDATE task_cards SET created_at='2026-03-09 00:00:00' WHERE id=1");
  for(let i=0;i<4;i++)await request('task-cards/1/checkins','POST',{date:'2026-03-09',expectedDone:i,extra:i>=2});
  const stats=await getTaskCardStats(db,'2026-03-09',NOW,NOW);
  expect(stats.cards[0]).toMatchObject({periodCheckins:4,periodTarget:4,currentCycleDone:0,completionRate:50});
});

async function queryWhenReady(name,args){
  const first=await tool(name,args);
  if(first.llmPayload?.status!=='pending')return first;
  await refresh('incremental');
  return tool(name,args);
}
it('Q01 筛选提醒后，卡片、模型总数和明细条数一致',async()=>{
  await tool('add_note',{content:'买书'});await tool('add_reminder',{content:'交房租'});await tool('add_reminder',{content:'晨跑'});
  const r=await queryWhenReady('query_notes',{period:'month',note_type:'reminder',keyword:'房租'});
  expect(r.llmPayload).toMatchObject({totalCount:1,pureNoteCount:0,reminderCount:1});
  expect(r.llmPayload.items).toHaveLength(1);
  expect(r.cards[0].data.totalCount).toBe(1);
});
it('Q02 35 笔搜索只展示部分，汇总仍按全量 35 笔',async()=>{
  for(let i=0;i<35;i++)await tool('add_bill',{...meal,amount:1,note:'午餐面条'});
  const r=await queryWhenReady('search_records',{domain:'bill',query:'面条',limit:12});
  expect(r.llmPayload).toMatchObject({totalMatched:35,bills:{count:35,expenseSum:35}});
});

// Fixture rows use yuan at the legacy API boundary. Published amounts must be in fen.
async function seedMetrics(){
  for(const [bill_date,amount] of [['2025-01-15',64],['2025-03-06',16],['2026-01-10',50],
    ['2026-02-06',20],['2026-02-23',70],['2026-03-02',8],['2026-03-09',10],['2026-03-10',14]]){
    const r=await tool('add_bill',{...meal,bill_date,amount},'午餐'+amount+'元');
    expect(r.success).toBe(true);
  }
  await tool('add_bill',{...meal,amount:68,minor_category:'水果零食',note:'水果',bill_date:'2026-03-09'});
  await tool('add_bill',{...meal,amount:undefined,bill_date:NOW},'午餐没说金额');
  await tool('add_bill',{...meal,amount:99,bill_date:NOW});
  await tool('delete_bill',{bill_id:11},'删除刚记的99元');
  await tool('add_bill',{flow_type:'income',major_category:'工资收入',minor_category:'基本工资',amount:999,bill_date:NOW,note:'工资'});
}
async function refresh(mode='rebuild'){
  const load=files['../src/analytics/build.ts'];
  expect(load,'缺少 backend/src/analytics/build.ts 的 refreshAnalytics 实现').toBeTypeOf('function');
  const mod=await load();
  await mod.refreshAnalytics(env,{asOf:NOW,mode});
  await flush();
}
function readMetric(period='mtd',more={}){
  return request('analytics/query','POST',{domain:'bill',period,asOf:NOW,flowType:'expense',majorCategory:'食品酒水',minorCategory:'早午晚餐',...more});
}
async function ready(period='mtd',more={}){
  const r=await readMetric(period,more);
  expect(r.status).toBe(200);
  expect(r.data.status).toBe('ready');
  expect(r.data.snapshotId).toBeTruthy();
  expect(r.data.sourceRevision).toBeDefined();
  expect(r.data.metricVersion).toBeTruthy();
  return r.data;
}
it('W00 基础事实对账，午餐 32 元，全部支出 100 元，待补 1 笔',async()=>{
  await seedMetrics();
  expect(await getBillStats(db,'2026-03-01',NOW,'expense',NOW,'食品酒水','早午晚餐')).toMatchObject({totalAmount:32,totalCount:3,pendingAmountCount:1});
  expect(await getBillStats(db,'2026-03-01',NOW,'expense',NOW)).toMatchObject({totalAmount:100,totalCount:4,pendingAmountCount:1});
});
it('W01 本月、上月同期、去年同期都已物化，禁止读取时聚合',async()=>{
  await seedMetrics();await refresh();await request('auth/me');await flush();queries.length=0;
  const r=await ready();
  expect(r.current).toMatchObject({start:'2026-03-01',end:NOW,amountFen:3200,confirmedCount:3,pendingCount:1,avgTicketFen:1067,dailyAvgFen:320});
  expect(r.comparisons.previous).toMatchObject({start:'2026-02-01',end:'2026-02-10',amountFen:2000,deltaFen:1200,changeBp:6000});
  expect(r.comparisons.yearAgo).toMatchObject({start:'2025-03-01',end:'2025-03-10',amountFen:1600,deltaFen:1600,changeBp:10000});
  expect(queries.join(' ')).not.toMatch(/\b(?:bills|task_checkins|task_cards|notes|todos|bi_day|bi_cycle)\b|\b(?:sum|avg|count)\s*\(|\bgroup\s+by\b/i);
  expect(queries.join(' ')).toMatch(/\bbi_snapshot\b/i);
  expect(llm).not.toHaveBeenCalled();
});
it('W02 本周截至今天对齐上周相同星期范围',async()=>{
  await seedMetrics();await refresh();
  const w=await ready('wtd');
  expect(w.current).toMatchObject({start:'2026-03-09',end:NOW,amountFen:2400});
  expect(w.comparisons.previous).toMatchObject({start:'2026-03-02',end:'2026-03-03',amountFen:800,deltaFen:1600,changeBp:20000});
});
it('W03 本年午餐累计对去年同期',async()=>{
  await seedMetrics();await refresh();
  const y=await ready('ytd');
  expect(y.current).toMatchObject({start:'2026-01-01',end:NOW,amountFen:17200,confirmedCount:6});
  expect(y.comparisons.yearAgo).toMatchObject({start:'2025-01-01',end:'2025-03-10',amountFen:8000,deltaFen:9200,changeBp:11500});
});
it('W04 比较期无记录不输出伪增长率',async()=>{
  await seedMetrics();await refresh();
  const r=await ready('mtd',{minorCategory:'水果零食'});
  expect(r.current.amountFen).toBe(6800);
  expect(r.comparisons.previous).toMatchObject({amountFen:0,deltaFen:6800,changeBp:null,reason:'no_base'});
});
it('W05 补账增量刷新后，重复全量重建不叠加',async()=>{
  await seedMetrics();await refresh();
  const prev=await ready();
  expect((await tool('update_bill',{bill_id:10,amount:5},'补5元')).success).toBe(true);
  await refresh('incremental');
  const after=await ready();
  expect(after.current).toMatchObject({amountFen:3700,confirmedCount:4,pendingCount:0});
  expect(after.sourceRevision).not.toEqual(prev.sourceRevision);
  await refresh();
  const rebuilt=await ready();
  expect(rebuilt.current).toEqual(after.current);
  expect(rebuilt.comparisons).toEqual(after.comparisons);
});
it('W06 修改上月历史金额后，本月未改也必须刷新对比值',async()=>{
  await seedMetrics();await refresh();
  expect((await tool('update_bill',{bill_id:4,amount:25},'2月6日午餐25元')).success).toBe(true);
  await refresh('incremental');
  const r=await ready();
  expect(r.current.amountFen).toBe(3200);
  expect(r.comparisons.previous).toMatchObject({amountFen:2500,deltaFen:700,changeBp:2800});
});


it('Loop: an analysis can use three distinct queries without writing',async()=>{
  llm.mockResolvedValueOnce(turn(query))
    .mockResolvedValueOnce(turn(call('query_bills_stats',{period:'week'})))
    .mockResolvedValueOnce(turn(call('query_bills_stats',{period:'year'})))
    .mockResolvedValueOnce({...turn(), text:'三个区间均已核对。'});
  const r=await chat('综合分析账单和习惯趋势');
  expect(r.status).toBe(200);
  expect(llm).toHaveBeenCalledTimes(4);
  expect(countBills()).toBe(0);
});

it('Loop: a model cannot replay a successful write while interpreting results',async()=>{
  llm.mockResolvedValueOnce(turn(lunch,query)).mockResolvedValueOnce(turn(lunch));
  const r=await chat('午饭32元并分析本月支出');
  expect(countBills()).toBe(1);
  expect(r.data.status).toBe('partial');
  expect(llm.mock.calls[1][0].tools.map(t=>t.name)).not.toContain('add_bill');
});

it('Loop: a second unsupported success claim does not become a receipt',async()=>{
  llm.mockResolvedValue({...turn(),text:'已记录午饭。'});
  const r=await chat('午饭32元');
  expect(r.data.status).toBe('incomplete');
  expect(countBills()).toBe(0);
  expect(r.data.reply).not.toContain('已记录');
});

it('Context: load only the needed domain, preserve ambiguity fallback',async()=>{
  const {assembleDynamicContext}=await import('../src/agent/context');
  queries.length=0;
  const prompt=await assembleDynamicContext(db,ct,'记录一篇笔记');
  expect(prompt).not.toContain('【支出基线】');
  expect(queries.join(' ')).not.toMatch(/FROM (bills|task_cards|todos)\b/i);
  expect(await assembleDynamicContext(db,ct,'修改刚才那条')).toContain('【支出基线】');
});

it('BI: an edit invalidates the old snapshot and touches both dates only',async()=>{
  await tool('add_bill',meal);
  await refresh();
  expect((await readMetric()).status).toBe(200);
  const {refreshAnalytics}=await import('../src/analytics/build');
  const {readAnalyticsSnapshot}=await import('../src/analytics/reader');
  const {updateBillRecord}=await import('../src/services/domain');
  await updateBillRecord(db,{id:1,expectedVersion:1,billDate:'2026-02-15'});
  queries.length=0;
  const inc=await refreshAnalytics(env,{asOf:NOW,mode:'incremental',deferWindows:true});
  expect(inc.snapshotsWritten).toBe(0);
  expect(queries.join(' ')).toContain('bill_date IN (SELECT value FROM json_each');
  expect(queries.join(' ')).not.toMatch(/FROM (notes|todos|task_cards)\b/i);
  expect(row("SELECT COUNT(*) n FROM bi_day WHERE domain='bill' AND business_date=?",NOW).n).toBe(0);
  expect(row("SELECT COUNT(*) n FROM bi_day WHERE domain='bill' AND business_date='2026-02-15'").n).toBeGreaterThan(0);
  expect((await readAnalyticsSnapshot(db,{domain:'bill',period:'mtd',asOf:NOW})).httpStatus).toBe(202);
  const snap=await tool('get_analytics_snapshot',{domain:'bill',period:'mtd'});
  expect(snap.llmPayload.current.amountFen).toBe(0);
  expect((await getBillStats(db,'2026-02-01','2026-02-28')).totalAmount).toBe(32);
});

it('Personal: opt-in only, aggregate-only report, clear preferences and report',async()=>{
  const {weeklyReview}=await import('../src/services/personal');
  await tool('add_note',{content:'private-marker'});
  await weeklyReview(env,NOW);
  expect(llm).not.toHaveBeenCalled();
  expect((await request('personal','PATCH',{focus:'注入任意提示词',style:'brief',weekly:true})).status).toBe(400);
  expect((await request('personal','PATCH',{focus:'消费',style:'brief',weekly:true})).status).toBe(200);
  llm.mockResolvedValue({...turn(),text:'单元测试周报'});
  await weeklyReview(env,NOW);
  await weeklyReview(env,NOW);
  expect(llm).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(llm.mock.calls[0][0].contents)).not.toContain('private-marker');
  expect((await request('personal')).data.report.text).toBe('单元测试周报');
  const history=(await request('chat/history')).data.messages;
  expect(history.filter(m=>m.isWeekly)).toHaveLength(1);
  expect(history.find(m=>m.isWeekly).content).toContain('单元测试周报');
  expect(llm.mock.calls[0][0].systemInstruction).toContain('小红书');
  await request('personal','DELETE');
  expect((await request('personal')).data).toMatchObject({weekly:false,style:'default',focus:'',report:null});
});

it('Business service: note conversion preserves tags and logs both entities',async()=>{
  const note=await tool('add_note',{content:'项目验收',tags:['项目']});
  const id=note.llmPayload.id;
  const out=await tool('update_note_or_reminder',{note_id:id,action:'convert_to_todo'});
  expect(out.success).toBe(true);
  expect(row('SELECT is_deleted FROM notes WHERE id=?',id).is_deleted).toBe(1);
  expect(row('SELECT tags FROM todos WHERE id=?',out.llmPayload.todoId).tags).toContain('项目');
  expect(row("SELECT entity_id FROM change_log WHERE domain='todo'").entity_id).toBe(out.llmPayload.todoId);
});

it('weekly prompt is separate, persists through legacy PATCH and rejects oversize input',async()=>{
  const {weeklyReview}=await import('../src/services/personal');
  const body={focus:'习惯',style:'detail',weekly:true};
  expect((await request('personal','PATCH',{...body,chatPrompt:'日常短句',reportPrompt:'每段一个表情'})).status).toBe(200);
  await request('personal','PATCH',body);
  expect((await request('personal')).data).toMatchObject({chatPrompt:'日常短句',reportPrompt:'每段一个表情'});
  expect((await request('personal','PATCH',{...body,reportPrompt:'x'.repeat(1001)})).status).toBe(400);
  llm.mockResolvedValue({...turn(),text:'本周回顾'});
  await weeklyReview(env,NOW);
  expect(llm.mock.calls[0][0].systemInstruction).toContain('每段一个表情');
  expect(llm.mock.calls[0][0].systemInstruction).not.toContain('日常短句');
});

const picture={data:'/9j/QUJD/9k=',preview:'/9j/REVH/9k='};
it('image: caption authorizes bill, preview expires on Sunday and the records survive',async()=>{
  const {purgePreviews,previewExpiry}=await import('../src/agent/image');
  llm.mockResolvedValueOnce(turn(lunch)).mockResolvedValue({...turn(),text:'午餐32元'});
  const payload={message:'帮我记账',image:picture,requestId:'test-photo-01',clientTime:ct};
  const res=await request('chat','POST',payload);
  expect(res.status).toBe(200);
  expect(countBills()).toBe(1);
  expect(JSON.stringify(llm.mock.calls[0][0].contents)).toContain(picture.data);
  expect(await request('chat','POST',{...payload,image:{...picture,data:picture.preview}})).toMatchObject({status:409});
  const id=res.data.userMessageId;
  expect((await request('chat/preview/'+id)).data.preview).toBe(picture.preview);
  const deadline=previewExpiry();
  expect(new Date(deadline).toISOString()).toBe('2026-03-15T15:55:00.000Z');
  await purgePreviews(db,deadline-1);
  expect(row('SELECT count(*) n FROM chat_previews').n).toBe(1);
  await purgePreviews(db,deadline);
  expect((await request('chat/preview/'+id)).data.preview).toBeNull();
  expect(countBills()).toBe(1);
  const log=JSON.stringify((await request('chat/history')).data);
  expect(log).toContain('🖼️');
  expect(log).not.toContain(picture.data);
  expect(log).not.toContain(picture.preview);
});
it('image: uncaptioned photo cannot initiate a write, invalid photos rejected',async()=>{
  llm.mockResolvedValue(turn(lunch));
  expect((await request('chat','POST',{image:picture,clientTime:ct})).status).toBe(200);
  expect(llm.mock.calls[0][0].tools).toEqual([]);
  expect(countBills()).toBe(0);
  expect((await request('chat/stream','POST',{message:'记账',image:{...picture,preview:'x'.repeat(24001)}})).status).toBe(400);
  expect((await request('chat','POST',{image:{...picture,data:'not-a-photo'}})).status).toBe(400);
});

it('photo split: retry tool-shaped prose through the native tool API, not parsed JSON',async()=>{
  const message='这里面有8块钱是早饭钱，有8块钱也是早饭钱，一个早饭备注成包子，一个早饭备注成小饼，然后其他都是买菜';
  const pseudo={...turn(),text:'```json\n[{"name":"add_bill","arguments":{"amount":999}}]\n```'};
  llm.mockResolvedValueOnce(pseudo).mockResolvedValueOnce(turn(
    call('add_bill',{...meal,amount:8,note:'包子',source_text:'包子8元'}),
    call('add_bill',{...meal,amount:8,note:'小饼',source_text:'小饼8元'}),
    call('add_bill',{...meal,amount:20,note:'买菜',source_text:'买菜20元'})));
  const res=await request('chat','POST',{message,image:[picture,picture],clientTime:ct});
  expect(res.data.status).toBe('succeeded');
  expect(llm.mock.calls[0][0].tools.map(t=>t.name)).toContain('add_bill');
  expect(llm.mock.calls[0][0].contents[0].parts.filter(p=>p.inlineData)).toHaveLength(2);
  expect(countBills()).toBe(3);
  expect(row('SELECT SUM(amount) total FROM bills').total).toBe(36);
  expect(res.data.reply).not.toContain('arguments');
  expect((await request('chat/preview/'+res.data.userMessageId)).data.previews).toHaveLength(2);
});
it('photo: multiple pseudo calls cannot claim success or write, reject too many attachments',async()=>{
  llm.mockResolvedValue({...turn(),text:'[{"name":"add_bill","arguments":{"amount":999}}]'});
  const payload={message:'这笔备注成早餐8元',image:picture,clientTime:ct};
  expect((await request('chat','POST',{...payload,image:Array(5).fill(picture)})).status).toBe(400);
  const res=await request('chat','POST',payload);
  expect(res.data.status).toBe('needs_input');
  expect(res.data.reply).not.toContain('arguments');
  expect(countBills()).toBe(0);
});

it('checkins: stale concurrent clicks, replay and undo are isolated by card and date',async()=>{
  await tool('create_task_card',{name:'喝水',cycle_type:'daily',target_count:3});
  const hit=(actionId,expectedDone,date=NOW)=>request('task-cards/1/checkins','POST',{date,actionId,expectedDone});
  const results=await Promise.all([hit('multi-device-1',0),hit('multi-device-2',0)]);
  expect(results.map(r=>r.status).sort()).toEqual([200,409]);
  const saved=results.find(r=>r.status===200).data;
  expect((await hit(saved.requestId,0)).data.replayed).toBe(true);
  expect((await hit(saved.requestId,0,'2026-03-09')).status).toBe(409);
  expect(countHits()).toBe(1);
  expect(row("SELECT COUNT(*) n FROM change_log WHERE entity_type='task_checkin'").n).toBe(1);
  await request('task-cards/1/checkins/'+saved.checkinId,'DELETE');
  expect((await hit(saved.requestId,0)).status).toBe(409);
  expect(countHits()).toBe(0);
  expect((await hit('after-undo',0)).data.done).toBe(1);
});
it('checkins: atomic target cap covers Agent and API, extra needs current count',async()=>{
  await tool('create_task_card',{name:'刷牙',cycle_type:'daily',target_count:1});
  const url='task-cards/1/checkins';
  expect((await request(url,'POST',{date:'2026-02-30'})).status).toBe(400);
  expect((await request(url,'POST',{date:'2026-03-11'})).status).toBe(400);
  expect((await request(url,'POST',{date:NOW})).data.achieved).toBe(true);
  expect((await tool('checkin_task_card',{task_card_id:1})).success).toBe(false);
  expect((await request(url,'POST',{date:NOW,extra:true})).status).toBe(409);
  expect((await request(url,'POST',{date:NOW,expectedDone:1,extra:true})).data.done).toBe(2);
  expect((await request(url,'POST',{date:NOW,expectedDone:1,extra:true})).status).toBe(409);
  const detail=(await request('views/task-cards/1?today='+NOW)).data;
  expect(detail.checkins[0].suspected).toBe(1);
  expect(detail.stat.completionRate).toBeLessThanOrEqual(100);
});
it.each([['daily',0],['monthly',0],['weekly',1]])('checkins: %s progress across New Year, schedule and detail agree',async(cycle,next)=>{
  await tool('create_task_card',{name:'阅读',cycle_type:cycle,target_count:1});
  const date='2025-12-31';
  const hit=await request('task-cards/1/checkins','POST',{date,expectedDone:0});
  expect(hit.data.done).toBe(1);
  const schedule=async day=>(await request('views/schedule?date=2026-01-01&range=week&cycleDate='+day)).data.taskCards[0];
  expect((await schedule(date)).currentCycleDone).toBe(1);
  expect((await schedule('2026-01-01')).currentCycleDone).toBe(next);
  expect((await request('views/task-cards/1?today='+date)).data.stat.currentCycleDone).toBe(1);
  await request('task-cards/1/checkins/'+hit.data.checkinId,'DELETE');
  expect((await schedule(date)).currentCycleDone).toBe(0);
});

it('checkins: failed change log rolls back the hit and the same operation can retry',async()=>{
  await tool('create_task_card',{name:'测试',cycle_type:'daily',target_count:2});
  const {checkinTaskCardRecord}=await import('../src/services/domain');
  const body={taskCardId:1,checkinDate:NOW,today:NOW,actionId:'retry-atomic',expectedDone:0};
  sqlite.exec("CREATE TRIGGER fail_event BEFORE INSERT ON change_log BEGIN SELECT RAISE(ABORT,'test'); END;");
  await expect(checkinTaskCardRecord(db,body)).rejects.toThrow();
  expect(countHits()).toBe(0);
  sqlite.exec('DROP TRIGGER fail_event');
  expect((await checkinTaskCardRecord(db,body)).data.done).toBe(1);
  expect((await checkinTaskCardRecord(db,body)).replayed).toBe(true);
  expect(countHits()).toBe(1);
});
