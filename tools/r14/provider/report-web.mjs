// The same lookup function is embedded in V2's CoffeeTools at packaging time.
// A browser supplies an event UUID only. The server supplies both the Work
// channel and authenticated account; no desktop is opened during the lookup.
export async function findReport(channels,scope,account,eventId){
 if(typeof eventId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(eventId))return;
 const id=eventId.toLowerCase();
 const metadata=new Set(['tool','version','status','phase','code','executor','source','fallbackReason','route','dispatch','effect']);
 const annotations=new Set(['expected','actual','cause','confidence','evidence','outcome']);
 for(const [key,channel] of channels){
  const {binding:b,provider}=channel;
  if(b.scope!==scope||b.assistanceOnly||!provider?.reports||provider.accepts?.(account,b.task)===false)continue;
  if(!await b.current()||channels.get(key)!==channel)continue;
  const [event]=await provider.reports.list({scope:account,task:b.task},{eventId:id});
  if(!event||event.eventId!==id||!await b.current()||channels.get(key)!==channel)continue;
  // The store redacts annotations before persisting. Whitelist the public
  // projection separately so future internal fields never reach a browser.
  const system=Object.fromEntries(Object.entries(event.system).filter(([name,value])=>
   typeof value==='string'&&(metadata.has(name)&&/^[a-z0-9_.-]{1,64}$/i.test(value)||
   name==='at'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))));
  const notes=event.notes.map(note=>Object.fromEntries(Object.entries(note).filter(([name,value])=>
   annotations.has(name)&&typeof value==='string'&&value.length<=512)));
  return {eventId:id,system,notes};
 }
}

const html=`      <details id="runner-report">
        <summary>桌面任务错误报告</summary>
        <p class="runner-help">输入当前账号已打开的 Work 任务返回的事件号，查看系统记录和 Agent 补报。</p>
        <form id="runner-report-form" autocomplete="off">
          <label>事件号<input id="runner-report-id" required maxlength="36" spellcheck="false" /></label>
          <button class="btn small" type="submit">查询报告</button>
        </form>
        <pre id="runner-report-result" role="status" aria-live="polite" style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>
      </details>`;
const browser=` const reportForm=$('runner-report-form'),reportOut=$('runner-report-result');
 let reportController;
 dialog.addEventListener('close',()=>{
  reportController?.abort();
  $('runner-report').open=false;
  reportForm.reset();
  reportOut.textContent='';
 });
 reportForm.addEventListener('submit',async event=>{
  event.preventDefault();
  reportController?.abort();
  reportController=new AbortController();
  const {signal}=reportController;
  const eventId=$('runner-report-id').value.trim().toLowerCase();
  reportOut.textContent='查询中…';
  try{
   const {report}=await request({action:'desktopReport',eventId},signal);
   if(signal.aborted)return;
   if(!report||report.eventId!==eventId){reportOut.textContent='当前 Work 中没有找到该事件。';return;}
   const names={at:'时间',tool:'工具',version:'版本',status:'状态',phase:'阶段',code:'错误码',executor:'执行器',source:'能力来源',
    fallbackReason:'降级原因',route:'操作方式',dispatch:'派发',effect:'效果',expected:'预期',actual:'实况',cause:'原因判断',
    confidence:'可信度',evidence:'依据',outcome:'处理结果'};
   const fields=row=>Object.entries(row).filter(([name])=>Object.hasOwn(names,name)).map(([name,value])=>names[name]+'  '+value);
   const lines=['系统记录',...fields(report.system)];
   for(const [index,note] of report.notes.entries())lines.push('','Agent 补报 '+(index+1),...fields(note));
   if(!report.notes.length)lines.push('','暂无 Agent 补报。');
   reportOut.textContent=lines.join('\\n');
  }catch{if(!signal.aborted)reportOut.textContent='暂时无法查询报告。';}
 });`;
const server=`        if(!personal&&input.action==='desktopReport'){
          if(Object.keys(input).some(key=>key!=='action'&&key!=='eventId')){
            json(res,400,{error:'invalid_report_query'});return;
          }
          const report=await this.coffee.desktopReport(user??'',input.eventId);
          res.setHeader('Cache-Control','private, no-store');
          json(res,200,{report:report??null});return;
        }`;
const method=` desktopReport(scope:string,eventId:unknown){
  return findReport(this.channels,scope,desktopScope(scope),eventId);
 }`;

// Insert added lines in an existing context hunk and shift subsequent new-file
// line offsets. Do not touch old-file line numbers or the binary vendor hunk.
function insert(patch,path,anchor,body){
 const start=patch.indexOf('diff --git a/'+path+' b/'+path+'\n');
 if(start<0)throw Error('missing V2 report integration file: '+path);
 const next=patch.indexOf('\ndiff --git ',start);
 const end=next===-1?patch.length:next;
 const lines=patch.slice(start,end).split('\n');
 const at=lines.indexOf(anchor);
 if(at<0||lines.lastIndexOf(anchor)!==at)throw Error('changed V2 report integration anchor: '+path);
 const additions=body.split('\n').map(line=>'+'+line);
 let changed=false;
 for(let n=lines.length-1;n>=0;n--){
  const match=/^(@@ -\d+(?:,\d+)? \+)(\d+),(\d+)( @@.*)$/.exec(lines[n]);
  if(!match)continue;
  const [,prefix,offset,count,suffix]=match;
  lines[n]=prefix+(Number(offset)+(n>at?additions.length:0))+','+(Number(count)+(n<at?additions.length:0))+suffix;
  if(n<at){changed=true;break}
 }
 if(!changed)throw Error('invalid V2 report hunk');
 lines.splice(at,0,...additions);
 return patch.slice(0,start)+lines.join('\n')+patch.slice(end);
}

export function addReportWebPatch(patch){
 const helper=findReport.toString().replace(/^async function findReport\([^)]*\)/,
  'async function findReport(channels:Map<string,Channel>,scope:string,account:string,eventId:unknown)');
 if(!helper.includes('channels:Map<string,Channel>'))throw Error('report helper signature changed');
 const service='src/host/tool-registry/service.ts';
 patch=insert(patch,service,'+// Keep ordinary account IDs stable. Reserve @local for the legacy unnamed',helper);
 patch=insert(patch,service,'+ // No HTTP surface. The task controller knows the requested document and',method);
 patch=insert(patch,'src/host/server.ts',
  '+        const result=personal?await manager.forConversation(input.conversationId).handle(input):await manager.handleWeb(input,',server);
 patch=insert(patch,'public/index.html','       <p id="runners-status" class="runner-help" role="status" aria-live="polite"></p>',html);
 return insert(patch,'public/runners.js','+ let setupEpoch=0,stopWatch;',browser);
}
