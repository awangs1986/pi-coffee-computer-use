import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
try{
 const page=await browser.newPage({viewport:{width:390,height:866}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(pathToFileURL(resolve('../Tickets.html')).href);
 const count=()=>page.locator('#count').textContent();
 assert.equal(await count(),'显示 30 张工单，124 条验收标准');
 await page.locator('#state').selectOption('open');
 assert.equal(await count(),'显示 26 张工单，84 条验收标准');
 await page.locator('#toggle').click();
 assert.equal(await page.locator('article:visible').count(),84);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('#q').fill('#235');
 assert.equal(await count(),'显示 1 张工单，4 条验收标准');
 assert.deepEqual(errors,[]);
 console.log('REPORT_OK tickets=30 criteria=124 pending=84 viewport=390 filter=235');
}finally{await browser.close();}
