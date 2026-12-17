import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright');
const origin = new URL(process.argv[2]).origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:[0-9]+$/);
const set = { id:'sv03.5', name:'Benchmark set', cardCount:{total:141,official:141},
  releaseDate:'2023-09-22',serie:{id:'sv',name:'Scarlet & Violet'} };
const briefs = Array.from({length:141},(_,index) => {
  const localId=String(index+1);
  return {id:set.id+'-'+localId,localId,name:'Runtime Benchmark Card '+localId,
    image:'https://assets.tcgdex.net/en/sv/'+set.id+'/'+localId};
});
const sample = [];
const browser = await chromium.launch();
try {
  for (let run=1;run<=5;run++) {
    const context=await browser.newContext({locale:'en-US',serviceWorkers:'block',viewport:{width:1280,height:800}});
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    const calls={pages:0,sets:0,details:0,filterOptions:0};
    let active=0, peak=0;
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin===origin) return u.pathname==='/_next/image'?route.abort():route.continue();
      if(u.hostname!=='api.tcgdex.net') return route.abort();
      const reply=async(json, latency)=>{
        await new Promise(resolve=>setTimeout(resolve,latency));
        await route.fulfill({json,headers:{'Access-Control-Allow-Origin':origin}}).catch(()=>{});
      };
      if(u.pathname.endsWith('/sets/'+set.id)){calls.sets++;return reply({...set,cards:briefs},35);}
      if(u.pathname.endsWith('/sets')){calls.filterOptions++;return reply([set],35);}
      if(u.pathname.endsWith('/cards')){
        calls.pages++;
        const size=Number(u.searchParams.get('pagination:itemsPerPage')||25);
        const offset=(Number(u.searchParams.get('pagination:page')||1)-1)*size;
        return reply(briefs.slice(offset,offset+size),35);
      }
      const card=briefs.find(x=>u.pathname.endsWith('/cards/'+x.id));
      if(card){
        calls.details++;
        active++;
        peak=Math.max(peak,active);
        try { return await reply({...card,set,category:'Pokemon',rarity:'Common',stage:'Basic',types:['Fire'],hp:80},60); }
        finally { active--; }
      }
      return route.abort();
    });
    const start=performance.now();
    const response=await page.goto(origin+'/en/tcg?set='+set.id,{waitUntil:'domcontentloaded'});
    assert.equal(response.status(),200);
    await page.locator('.tcg-results-grid').getByText('Runtime Benchmark Card 1',{exact:true}).first().waitFor();
    const firstTileMs=performance.now()-start;
    const beforeTile={...calls};
    await page.waitForTimeout(500);
    sample.push({run,firstTileMs,beforeTile,initialViewport:{...calls},peak});
    await context.close();
  }
  console.log(JSON.stringify({profile:'desktop',size:141,listLatency:35,detailLatency:60,sample},null,2));
} finally { await browser.close(); }
