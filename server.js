const express=require('express'),webpush=require('web-push'),fs=require('fs'),path=require('path'),zlib=require('zlib');
const DIR=process.env.DATA_DIR||'/data',FILE=path.join(DIR,'db.json');
fs.mkdirSync(DIR,{recursive:true});
const DEF={appId:'',certId:'',marketplace:'EBAY_IT',pollSec:300,fastPollSec:20,quiet:{on:false,from:'23:00',to:'07:00'},
 defaults:{onAnyRise:true,minRise:0,aboveThreshold:null,repeatAbove:false,maxPrice:null,onBidCount:false,endingMinutes:[60,15,5],onEnd:true}};
let db={settings:DEF,auctions:[],subs:[],vapid:null};
try{const d=JSON.parse(fs.readFileSync(FILE));db={...db,...d,settings:{...DEF,...d.settings,quiet:{...DEF.quiet,...(d.settings||{}).quiet},defaults:{...DEF.defaults,...(d.settings||{}).defaults}}}}catch{}
if(!db.vapid)db.vapid=webpush.generateVAPIDKeys();
const save=()=>{const t=FILE+'.tmp';fs.writeFileSync(t,JSON.stringify(db));fs.renameSync(t,FILE)};save();
webpush.setVapidDetails('mailto:ebay-aste@example.com',db.vapid.publicKey,db.vapid.privateKey);

// ---------- eBay Browse API ----------
let tok={v:null,exp:0};
async function token(){
 if(tok.v&&Date.now()<tok.exp)return tok.v;
 const{appId,certId}=db.settings;if(!appId||!certId)throw new Error('Inserisci App ID e Cert ID eBay nelle impostazioni');
 const r=await fetch('https://api.ebay.com/identity/v1/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+Buffer.from(appId+':'+certId).toString('base64')},body:'grant_type=client_credentials&scope='+encodeURIComponent('https://api.ebay.com/oauth/api_scope')});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error('Token eBay: '+(j.error_description||r.status));
 tok={v:j.access_token,exp:Date.now()+(j.expires_in-120)*1000};return tok.v}
// ---------- modalità senza chiavi: Chromium reale ----------
const puppeteer=require('puppeteer-core');
const TLD={EBAY_IT:'it',EBAY_DE:'de',EBAY_FR:'fr',EBAY_ES:'es',EBAY_GB:'co.uk',EBAY_US:'com'},CUR={EBAY_IT:'EUR',EBAY_DE:'EUR',EBAY_FR:'EUR',EBAY_ES:'EUR',EBAY_GB:'GBP',EBAY_US:'USD'};
const num=s=>{s=String(s||'').replace(/[^\d.,]/g,'');s=/^\d{1,3}(\.\d{3})+$/.test(s)?s.replace(/\./g,''):/,\d{1,2}$/.test(s)?s.replace(/\./g,'').replace(',','.'):s.replace(/,/g,'');return +s};
const rel=t=>{t=String(t||'').replace(/\(.*?\)/g,'');const g=x=>{const m=t.match(x);return m?+m[1]:0};
 return(((g(/(\d+)\s*(?:giorn[oi]|days?|Tage?|g|d|T)\b/)*24+g(/(\d+)\s*(?:ore|ora|hrs?|Std|h)\b/))*60+g(/(\d+)\s*(?:minut[oi]|mins?|m)\b/))*60+g(/(\d+)\s*(?:secondi|sec|s)\b/))*1000};
let browser=null,lock=Promise.resolve(),lastScrape=null;
async function getBrowser(){
 if(browser&&browser.connected)return browser;
 for(const f of['SingletonLock','SingletonCookie','SingletonSocket'])fs.rmSync(path.join(DIR,'chrome',f),{force:true});
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true,userDataDir:path.join(DIR,'chrome'),ignoreDefaultArgs:['--enable-automation'],
  args:['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-blink-features=AutomationControlled','--lang=it-IT','--window-size=1366,900']});
 browser.on('disconnected',()=>{browser=null});return browser}
const scrapeItem=id=>{const p=lock.then(()=>scrapeOnce(id));lock=p.catch(()=>{});return p};
async function scrapeOnce(id){
 const mk=db.settings.marketplace,url='https://www.ebay.'+(TLD[mk]||'it')+'/itm/'+id,dbg=lastScrape={id,at:new Date().toISOString(),url};
 const b=await getBrowser(),page=await b.newPage();
 try{
  const ver=(await b.version()).split('/')[1];
  await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/'+ver+' Safari/537.36');
  await page.setExtraHTTPHeaders({'Accept-Language':'it-IT,it;q=0.9,en;q=0.8'});
  await page.setViewport({width:1366,height:900});
  await page.evaluateOnNewDocument(()=>{Object.defineProperty(navigator,'webdriver',{get:()=>undefined});Object.defineProperty(navigator,'languages',{get:()=>['it-IT','it','en']});window.chrome=window.chrome||{runtime:{}}});
  await page.setRequestInterception(true);
  page.on('request',r=>['image','media','font'].includes(r.resourceType())?r.abort():r.continue());
  const resp=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
  dbg.status=resp&&resp.status();
  await page.waitForSelector('.x-price-primary,.d-statusmessage,h1',{timeout:8000}).catch(()=>{});
  await page.click('#gdpr-banner-accept',{timeout:1000}).catch(()=>{});
  const d=await page.evaluate(()=>{
   const t=q=>{const e=document.querySelector(q);return e?e.textContent.replace(/\s+/g,' ').trim():null};
   const m=p=>{const e=document.querySelector('meta[property="'+p+'"],meta[itemprop="'+p+'"],meta[name="'+p+'"]');return e?e.content:null};
   const em=document.documentElement.outerHTML.match(/"(?:endTime|itemEndDate|validThrough)"\s*:\s*"(\d{4}-[^"]+)"/);
   return{title:t('h1.x-item-title__mainTitle')||t('h1')||m('og:title'),price:t('.x-price-primary')||m('price'),bids:t('.x-bid-count')||t('[data-testid="x-bid-count"]'),
    timer:t('.x-timer-module .ux-timer__text')||t('.ux-timer__text')||t('.x-end-time'),status:t('.d-statusmessage'),image:m('og:image'),curMeta:m('priceCurrency'),iso:em&&em[1],
    pageTitle:document.title,body:document.body?document.body.innerText.replace(/\s+/g,' ').slice(0,300):''}});
  Object.assign(dbg,{finalUrl:page.url(),pageTitle:d.pageTitle,found:{title:d.title,price:d.price,bids:d.bids,timer:d.timer,iso:d.iso,status:d.status},body:d.body});
  if(d.status&&/terminata|has ended|beendet|termin[ée]e|finalizad/i.test(d.status))return{gone:true};
  const price=num((String(d.price||'').match(/\d[\d.,]*/)||[''])[0]);
  if(!(price>0)){
   const blocked=[403,429,503].includes(dbg.status)||/splashui|captcha|challenge/i.test(page.url())||/pardon|robot|access denied|security|verific|blocked/i.test(d.pageTitle||'');
   throw new Error(blocked?'eBay ha bloccato la lettura (apri /api/debug per i dettagli)':'Pagina letta ma prezzo non trovato (apri /api/debug per i dettagli)')}
  const txt=String(d.price||''),bm=String(d.bids||'').match(/(\d+)/);
  let end=d.iso?Date.parse(d.iso):null,rough=false;if(!end){const ms=rel(d.timer);if(ms){end=Date.now()+ms;rough=true}}
  return{title:d.title||'Oggetto '+id,url:page.url().split('?')[0],image:d.image,price,cur:/£|GBP/.test(txt)?'GBP':/US\s*\$|\$|USD/.test(txt)?'USD':/€|EUR/.test(txt)?'EUR':d.curMeta||CUR[mk],bids:bm?+bm[1]:0,endsAt:end||null,rough,auction:!!(d.bids||d.timer)}
 }catch(e){dbg.error=e.message;await page.screenshot({path:path.join(DIR,'debug.png')}).catch(()=>{});throw e}
 finally{await page.close().catch(()=>{})}}

async function fetchItem(id){
 if(!db.settings.appId||!db.settings.certId)return scrapeItem(id);
 const r=await fetch('https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id?legacy_item_id='+id,{headers:{Authorization:'Bearer '+await token(),'X-EBAY-C-MARKETPLACE-ID':db.settings.marketplace}});
 const j=await r.json().catch(()=>({}));
 if(r.status===404||(j.errors||[]).some(e=>e.errorId===11001))return{gone:true};
 if(r.status===401)tok.v=null;
 if(!r.ok)throw new Error((j.errors&&j.errors[0]&&j.errors[0].message)||'eBay '+r.status);
 const p=j.currentBidPrice||j.price||{};
 return{title:j.title,url:j.itemWebUrl,image:j.image&&j.image.imageUrl,price:+p.value,cur:p.currency,bids:j.bidCount||0,endsAt:j.itemEndDate?Date.parse(j.itemEndDate):null,auction:(j.buyingOptions||[]).includes('AUCTION')}}

// ---------- notifiche ----------
async function push(title,body,url,tag){
 const data=JSON.stringify({title,body,url,tag});
 await Promise.all(db.subs.map(s=>webpush.sendNotification(s,data,{TTL:3600,urgency:'high'}).catch(e=>{if(e.statusCode===404||e.statusCode===410){db.subs=db.subs.filter(x=>x.endpoint!==s.endpoint);save()}})))}
const rule=(a,k)=>a.rules&&k in a.rules?a.rules[k]:db.settings.defaults[k];
const fmt=(p,c)=>new Intl.NumberFormat('it-IT',{style:'currency',currency:c||'EUR'}).format(p);
const short=s=>s.length>60?s.slice(0,57)+'…':s;
function inQuiet(){const q=db.settings.quiet;if(!q.on)return false;const d=new Date(),n=d.getHours()*60+d.getMinutes(),t=s=>{const[h,m]=s.split(':');return h*60+ +m},f=t(q.from),e=t(q.to);return f<=e?n>=f&&n<e:n>=f||n<e}
const apply=(a,n)=>Object.assign(a,{title:n.title,url:n.url,image:n.image,price:n.price,cur:n.cur,bids:n.bids,endsAt:n.endsAt,auction:n.auction});

// ---------- controllo di una singola asta ----------
async function check(a,pre){
 a.lastCheck=Date.now();
 try{
  const n=pre||await fetchItem(a.id);a.error=null;
  if(n.rough&&n.endsAt&&a.endsAt&&Math.abs(n.endsAt-a.endsAt)<144e5)n.endsAt=Math.max(n.endsAt,a.endsAt);
  const st=a.state=a.state||{};st.fired=st.fired||[];
  if(n.gone||(n.endsAt&&n.endsAt<Date.now()-(n.rough?120000:3000))){
   if(!n.gone)apply(a,n);
   a.status='ended';
   if(rule(a,'onEnd'))await push('Asta conclusa: '+short(a.title),'Prezzo finale '+fmt(a.price,a.cur)+' · '+a.bids+' offerte',a.url,'a'+a.id);
   return save();
  }
  const oldP=a.price,oldB=a.bids;apply(a,n);
  const msgs=[],bypass=[],th=rule(a,'aboveThreshold'),mx=rule(a,'maxPrice');
  if(oldP==null){st.lastN=n.price;st.th=th!=null&&n.price>=th;st.mx=mx!=null&&n.price>mx}
  else{
   if(n.price>oldP){
    if(rule(a,'onAnyRise')&&n.price>st.lastN&&n.price-st.lastN>=(rule(a,'minRise')||0)){msgs.push('Prezzo salito: '+fmt(oldP,n.cur)+' → '+fmt(n.price,n.cur));st.lastN=n.price}
    if(th!=null&&n.price>=th&&(!st.th||rule(a,'repeatAbove'))){msgs.push('Sopra la tua soglia di '+fmt(th,n.cur)+': ora '+fmt(n.price,n.cur));st.th=true}
    if(mx!=null&&n.price>mx&&!st.mx){msgs.push('Superato il tuo massimo di '+fmt(mx,n.cur));st.mx=true}
   }
   if(rule(a,'onBidCount')&&n.bids>oldB)msgs.push(n.bids+' offerte (+'+(n.bids-oldB)+')');
  }
  const left=n.endsAt?n.endsAt-Date.now():Infinity;
  const due=(rule(a,'endingMinutes')||[]).map(Number).filter(x=>x>0).sort((x,y)=>x-y).filter(m=>left<=m*60000),fresh=due.filter(m=>!st.fired.includes(m));
  if(fresh.length){st.fired.push(...fresh);bypass.push('Finisce tra circa '+Math.max(1,Math.round(left/60000))+' min · '+fmt(n.price,n.cur)+' ('+n.bids+' offerte)')}
  if(oldP==null||n.price!==oldP||n.bids!==oldB){a.history=(a.history||[]).concat({t:Date.now(),p:n.price,b:n.bids}).slice(-200)}
  const all=[...(inQuiet()?[]:msgs),...bypass];
  if(all.length)await push(short(a.title),all.join('\n'),a.url,'a'+a.id);
 }catch(e){a.error=e.message}
 save();
}

// ---------- ciclo di controllo con frequenza adattiva ----------
const busy=new Set();
setInterval(async()=>{
 for(const a of db.auctions){
  if(a.status==='ended'||busy.has(a.id))continue;
  const left=a.endsAt?a.endsAt-Date.now():1e12,s=db.settings;
  const noApi=!s.appId||!s.certId,iv=Math.max(noApi?45:0,left<6e5?s.fastPollSec:left<36e5?Math.min(60,s.pollSec):s.pollSec)*1000;
  if(Date.now()-(a.lastCheck||0)>=iv){busy.add(a.id);await check(a);busy.delete(a.id)}
 }
},5000);

// ---------- icone PNG generate al volo ----------
function png(s){
 const w=s*4+1,raw=Buffer.alloc(w*s);
 for(let y=0;y<s;y++)for(let x=0;x<s;x++){
  const u=x/s,v=y/s;let c=[20,48,58];
  if((v>.2&&v<.52&&Math.abs(u-.5)<(v-.2)*.78)||(u>.43&&u<.57&&v>=.52&&v<.76)||(v>.82&&v<.88&&u>.25&&u<.75))c=[255,196,87];
  const i=y*w+1+x*4;raw[i]=c[0];raw[i+1]=c[1];raw[i+2]=c[2];raw[i+3]=255}
 const ch=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(d.length);c.writeUInt32BE(zlib.crc32(b)>>>0);return Buffer.concat([l,b,c])};
 const h=Buffer.alloc(13);h.writeUInt32BE(s,0);h.writeUInt32BE(s,4);h[8]=8;h[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),ch('IHDR',h),ch('IDAT',zlib.deflateSync(raw)),ch('IEND',Buffer.alloc(0))])}
const icons={};

// ---------- API ----------
const app=express();app.use(express.json());
if(process.env.APP_PASSWORD)app.use((q,r,n)=>{const h=(q.headers.authorization||'').split(' ')[1]||'';const p=Buffer.from(h,'base64').toString().split(/:(.*)/s)[1];p===process.env.APP_PASSWORD?n():r.set('WWW-Authenticate','Basic').status(401).end()});
const pub=()=>({settings:{...db.settings,certId:undefined,hasCert:!!db.settings.certId},auctions:db.auctions,vapid:db.vapid.publicKey,subs:db.subs.length});
const find=(q)=>db.auctions.find(x=>x.id===q.params.id);
app.get('/icon-:s.png',(q,r)=>{const s=+q.params.s;if(![192,512].includes(s))return r.sendStatus(404);r.type('png').send(icons[s]=icons[s]||png(s))});
app.get('/api/debug',(q,r)=>r.json(lastScrape||{info:'Nessuna lettura ancora'}));
app.get('/api/debug.png',(q,r)=>r.sendFile(path.join(DIR,'debug.png'),e=>{if(e&&!r.headersSent)r.sendStatus(404)}));
app.get('/api/state',(q,r)=>r.json(pub()));
app.put('/api/settings',(q,r)=>{const b=q.body,s=db.settings;for(const k of['appId','marketplace','pollSec','fastPollSec'])if(b[k]!==undefined)s[k]=b[k];if(b.certId)s.certId=b.certId;if(b.quiet)s.quiet={...s.quiet,...b.quiet};if(b.defaults)s.defaults={...s.defaults,...b.defaults};tok.v=null;save();r.json(pub())});
app.post('/api/auctions',async(q,r)=>{
 const m=String(q.body.url||'').match(/(?:\/itm\/(?:[^\/?]+\/)?|^\s*)(\d{9,14})/);
 if(!m)return r.status(400).json({error:'Link o numero oggetto non valido'});
 if(db.auctions.some(a=>a.id===m[1]))return r.status(409).json({error:'Già nella lista'});
 let n0;try{n0=await fetchItem(m[1]);if(n0.gone)return r.status(404).json({error:'Oggetto non trovato o asta già conclusa'})}catch(e){return r.status(502).json({error:e.message})}
 const a={id:m[1],title:'…',history:[],rules:{},state:{fired:[]},addedAt:Date.now()};
 db.auctions.unshift(a);await check(a,n0);r.json(pub())});
app.patch('/api/auctions/:id',(q,r)=>{const a=find(q);if(!a)return r.sendStatus(404);if(q.body.rules)a.rules=q.body.rules;a.state.th=false;a.state.mx=false;save();r.json(pub())});
app.delete('/api/auctions/:id',(q,r)=>{db.auctions=db.auctions.filter(x=>x.id!==q.params.id);save();r.json(pub())});
app.post('/api/auctions/:id/refresh',async(q,r)=>{const a=find(q);if(!a)return r.sendStatus(404);await check(a);r.json(pub())});
app.post('/api/subscribe',(q,r)=>{db.subs=db.subs.filter(s=>s.endpoint!==q.body.endpoint);db.subs.push(q.body);save();r.sendStatus(204)});
app.post('/api/test',async(q,r)=>{await push('Notifiche attive','Se vedi questo messaggio, funziona.','/','test');r.sendStatus(204)});
app.use(express.static(path.join(__dirname,'public')));
app.listen(process.env.PORT||8080,()=>console.log('Aste eBay pronto'));
