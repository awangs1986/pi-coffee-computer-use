// Isolated renderer check. Serve only the shipped page, styles and desktop controller.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright';

const browserPath=[process.env.BROWSER_EXECUTABLE,chromium.executablePath(),
 ...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles].filter(Boolean).flatMap(root=>
   [join(root,'Microsoft/Edge/Application/msedge.exe'),join(root,'Google/Chrome/Application/chrome.exe')])]
 .find(p=>p&&existsSync(p));
if(!browserPath)throw Error('No local Chromium browser for isolated desktop probe');
const browser=await chromium.launch({headless:true,executablePath:browserPath});
try{
 const page=await browser.newPage({serviceWorkers:'block'});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='https://desktop.invalid')return route.abort();
  if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:`
    import {initDesktop} from './desktop.js';
    window.notices=0;
    const controller=initDesktop({context:()=>({user:'test',id:'task',opened:true}),notify:(text,ms,placement)=>{
      window.notices++;
      const notice=document.getElementById('toast');
      notice.textContent=text;
      notice.classList.remove('hidden');
      notice.classList.toggle('desktop-notice',placement==='desktop');
    }});
    const row={purpose:'testing',phase:'session',target:{alias:'abcd1234'},reason:'desktop_session_locked',
       availability:{connection:'disconnected',lock:'locked',display:'unknown',ownership:'matched',access:'none'}};
    controller.present(null,row);
    controller.present(null,row);`});
  if(['/index.html','/app.css','/login-coffee.css','/desktop.js'].includes(url.pathname))
   return route.fulfill({path:'public'+url.pathname});
  return route.abort();
 });
 for(const width of [1280,390]){
  await page.setViewportSize({width,height:800});
  await page.goto('https://desktop.invalid/index.html');
  const result=await page.evaluate(()=>{
   const status=document.querySelector('#desktop-destination'),input=document.querySelector('#prompt');
   const rect=input.getBoundingClientRect();
   return {both:/已断开/.test(status.textContent)&&/已锁定/.test(status.textContent),notices:window.notices,
    above:document.querySelector('#toast').getBoundingClientRect().bottom<=rect.top,
    inline:status.getBoundingClientRect().bottom<=rect.top&&rect.height>0&&rect.bottom<=innerHeight,
    dialog:document.querySelector('#desktop-dialog').open};
  });
  assert.deepEqual(result,{both:true,notices:1,above:true,inline:true,dialog:false});
  console.log('Desktop status passed at width',width);
 }
}finally{await browser.close();}
