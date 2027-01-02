/* รายรับรายจ่าย: PWA + Google Sheets (เฟส 1) */
(() => {
'use strict';
const CFG = window.APP_CONFIG || {};
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const T_EXP = 'รายจ่าย', T_INC = 'รายรับ', T_TRF = 'โอน', T_ADJ = 'ปรับยอด';
// ให้คนอื่นยืม / เขาคืนมา: อยู่ใต้ปุ่ม "โอน" ไม่นับเป็นรายรับรายจ่าย ชื่อคนเก็บในคอลัมน์หมวด
const T_LEND = 'ให้ยืม', T_BACK = 'ได้คืน';
// ขาดทุนที่เกิดจริงในกระเป๋าออม/ลงทุน: ลดยอดกระเป๋า แต่ไม่นับเป็นรายจ่าย (กำไรและดอกเบี้ย = รายรับหมวดที่ตรงกับ RET_RE)
const T_LOSS = 'ขาดทุน', RET_RE = /ดอกเบี้ย|ปันผล|ผลตอบแทน|กำไร|interest|dividend|profit|利息|分红/i;
// เรายืมคนอื่น / เราคืนเขา: ไม่นับเป็นรายรับรายจ่าย ชื่อคนเก็บในช่องหมวด ไม่มีกระเป๋า = ยืมมาก่อนเริ่มใช้แอป
const T_BOR = 'ยืมมา', T_REP = 'คืนหนี้', isBor = ty => ty === T_BOR || ty === T_REP;
const isLoan = ty => ty === T_LEND || ty === T_BACK, isMove = ty => ty === T_TRF || isLoan(ty);
// ให้ยืมแล้วไม่ได้คืน = รายจ่ายที่ไม่มีกระเป๋า (เงินออกไปตั้งแต่ตอนให้ยืมแล้ว) ผูกกับคนยืมด้วย recId
const BAD_ID = 'ไม่ได้คืน:', BAD_NAME = 'ให้ยืมที่ไม่ได้คืน', badOf = t => t.type === T_EXP && String(t.recId || '').startsWith(BAD_ID) ? t.recId.slice(BAD_ID.length) : '';
const T_GRP = 'กลุ่ม'; // แถวในแท็บหมวดที่เก็บชื่อ ไอคอน สี ของกลุ่มใหญ่ (คอลัมน์กลุ่ม = ชื่อเดิมของกลุ่ม)
const COLORS = ['#e8452c','#f08a24','#d6a400','#1f9d6b','#2aa7ad','#3b6fd8','#6b4fd8','#b5479b','#7a5c3e','#5a6390','#0b8f8f','#c2185b'];

/* ---------- ชีต: ชื่อแท็บและคอลัมน์ ---------- */
const CARD_HEAD = ['วงเงินบัตร','วันตัดรอบ','วันจ่ายบิล','จ่ายบิลจากกระเป๋า','หักเองตั้งแต่วันที่'];
const INV_COL = 'ชีตการลงทุน'; // รหัสไฟล์|ชื่อการลงทุนในหน้า เชื่อมแอป
const monthDay = v => { const n = Math.floor(num(v)); return n >= 1 && n <= 31 ? n : 0; };
const TABS = {
  tx: { title: 'รายการ', last: 'N',
    head: ['id','วันที่','ประเภท','จำนวนเงิน','หมวด','กระเป๋า','กระเป๋าปลายทาง','โน้ต','สถานะ','มาจากรายการประจำ','บันทึกเมื่อ','แก้ไขเมื่อ','ลบแล้ว','เวลา'],
    toRow: o => [o.id,o.date,o.type,o.amount,o.cat||'',o.wallet||'',o.toWallet||'',o.note||'',o.status||'บันทึกแล้ว',o.recId||'',o.createdAt||'',o.updatedAt||'',o.deleted?1:0,o.time||''],
    fromRow: r => ({id:s(r[0]),date:toDate(r[1]),type:s(r[2]),amount:num(r[3]),cat:s(r[4]),wallet:s(r[5]),toWallet:s(r[6]),note:s(r[7]),status:s(r[8])||'บันทึกแล้ว',recId:s(r[9]),createdAt:s(r[10]),updatedAt:s(r[11]),deleted:num(r[12])===1,time:toTime(r[13])}) },
  cats: { title: 'หมวด', last: 'J',
    head: ['id','ชื่อหมวด','ประเภท','สี','ลำดับ','ซ่อน','งบต่อเดือน','ไอคอน','กลุ่ม','งบต่อปี'],
    toRow: o => [o.id,o.name,o.type,o.color||'',o.order||0,o.hidden?1:0,o.budget||'',o.icon||'',o.group||'',o.budgetY||''],
    fromRow: r => ({id:s(r[0]),name:s(r[1]),type:s(r[2])||T_EXP,color:s(r[3]),order:num(r[4]),hidden:num(r[5])===1,budget:Math.max(0,num(r[6])),icon:s(r[7]).trim(),group:s(r[8]).trim(),budgetY:Math.max(0,num(r[9]))}) },
  // คอลัมน์ G เป็นสูตรยอดปัจจุบัน ห้ามเขียนทับ (null = ให้ Sheets ข้ามช่องนั้น)
  wallets: { title: 'กระเป๋า', last: 'M',
    head: ['id','ชื่อกระเป๋า','ประเภท','ยอดยกมา','ลำดับ','ซ่อน',null,...CARD_HEAD,INV_COL],
    toRow: o => [o.id,o.name,o.type||'',o.opening||0,o.order||0,o.hidden?1:0,null,o.limit||'',o.close||'',o.due||'',o.payer||'',o.auto||'',o.inv||''],
    fromRow: r => ({id:s(r[0]),name:s(r[1]),type:s(r[2]),opening:num(r[3]),order:num(r[4]),hidden:num(r[5])===1,limit:Math.max(0,num(r[7])),close:monthDay(r[8]),due:monthDay(r[9]),payer:s(r[10]),auto:s(r[11])?toDate(r[11]):'',inv:s(r[12]).trim()}) }
};
const REC_HEAD = ['id','รายการ','ประเภท','จำนวนเงิน','หมวด','กระเป๋า','รอบ','ทุกกี่','เริ่ม','สิ้นสุด','จำนวนงวด','โหมด','ครั้งถัดไป','ปิดใช้','กระเป๋าปลายทาง','โน้ต','จ่ายไปแล้วกี่งวด'];
const ST_OK = 'บันทึกแล้ว', ST_WAIT = 'รอยืนยัน';
const SK_DEBT = 'หนี้', SK_POOL = 'กองกลาง';
const SHARED_TAB = 'กระเป๋าส่วนกลาง';
TABS.shared = { title: SHARED_TAB, last: 'E', head: ['id ชีต','ชื่อ','ชนิด','เข้าร่วมเมื่อ','ซ่อน'],
  toRow: o => [o.id,o.name,o.kind,o.at||'',o.hidden?1:0],
  fromRow: r => ({id:s(r[0]),name:s(r[1]),kind:s(r[2]),at:s(r[3]),hidden:num(r[4])===1}) };
const GOAL_TAB = 'เป้าหมาย';
TABS.goals = { title: GOAL_TAB, last: 'F', head: ['id','ชื่อเป้าหมาย','ยอดเป้าหมาย','กระเป๋า','ภายในวันที่','ซ่อน'],
  toRow: o => [o.id,o.name,o.target||0,o.wallet||'',o.due||'',o.hidden?1:0],
  fromRow: r => ({id:s(r[0]),name:s(r[1]),target:num(r[2]),wallet:s(r[3]),due:s(r[4])?toDate(r[4]):'',hidden:num(r[5])===1}) };
const M_ASK = 'ถามก่อน', M_AUTO = 'บันทึกให้เลย';
const UNITS = ['วัน','สัปดาห์','เดือน','ปี','ครั้งเดียว'];
TABS.rec = { title: 'รายการประจำ', last: 'Q', head: REC_HEAD,
  toRow: o => [o.id,o.name,o.type,o.amount,o.cat||'',o.wallet||'',o.unit,o.every||1,o.start,o.end||'',o.count||'',o.mode||M_ASK,o.next||'',o.off?1:0,o.toWallet||'',o.note||'',o.before||''],
  fromRow: r => ({id:s(r[0]),name:s(r[1]),type:s(r[2])||T_EXP,amount:num(r[3]),cat:s(r[4]),wallet:s(r[5]),unit:UNITS.includes(s(r[6]))?s(r[6]):'เดือน',every:Math.max(1,Math.floor(num(r[7]))||1),start:toDate(r[8])||today(),end:s(r[9])?toDate(r[9]):'',count:Math.floor(num(r[10]))||0,mode:s(r[11])===M_AUTO?M_AUTO:M_ASK,next:s(r[12])?toDate(r[12]):'',off:num(r[13])===1,toWallet:s(r[14]),note:s(r[15]),before:Math.max(0,Math.floor(num(r[16])))}) };

const SEED_CATS = [
  [T_EXP,'อาหาร'],[T_EXP,'เครื่องดื่ม'],[T_EXP,'เดินทาง'],[T_EXP,'ของใช้'],[T_EXP,'ช้อปปิ้ง'],[T_EXP,'บิล/ค่าน้ำไฟ'],
  [T_EXP,'ที่พัก'],[T_EXP,'สุขภาพ'],[T_EXP,'บันเทิง'],[T_EXP,'การศึกษา'],[T_EXP,'ครอบครัว'],[T_EXP,'ทำบุญ/ให้'],[T_EXP,'อื่นๆ'],
  [T_INC,'เงินเดือน'],[T_INC,'รายได้เสริม'],[T_INC,'โบนัส'],[T_INC,'ดอกเบี้ย/ปันผล'],[T_INC,'ได้เงินคืน'],[T_INC,'อื่นๆ']
];
const SEED_WALLETS = [['เงินสด','เงินสด'],['บัญชีธนาคาร','ธนาคาร'],['บัตรเครดิต','บัตรเครดิต']];

/* ---------- ตัวช่วย ---------- */
function s(v){ return v == null ? '' : String(v); }
function num(v){ const n = typeof v === 'number' ? v : parseFloat(String(v||'').replace(/,/g,'')); return isFinite(n) ? n : 0; }
function pad(n){ return String(n).padStart(2,'0'); }
function ymd(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
function today(){ return ymd(new Date()); }
function nowStamp(){ const d=new Date(); return ymd(d)+' '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds()); }
function toDate(v){
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 86400000)); return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate()); }
  const t = s(v).trim(); const m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1]+'-'+pad(m[2])+'-'+pad(m[3]);
  const m2 = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // d/m/yyyy
  if (m2) { let y = +m2[3]; if (y > 2400) y -= 543; return y+'-'+pad(m2[2])+'-'+pad(m2[1]); }
  return t;
}
function uid(){ return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)+Math.random().toString(36).slice(2)).replace(/-/g,'').slice(0,16); }
const esc = v => s(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = new Intl.NumberFormat('th-TH',{maximumFractionDigits:2});
const baht = n => (n < 0 ? '−฿' : '฿') + nf.format(Math.abs(n));
const $ = id => document.getElementById(id);
const initial = n => (s(n).replace(/^[เแโใไ]/,'').trim() || '?').slice(0,1);
const I18 = window.I18N || { LANG: 'th', T: x => x, rev: () => '', months: ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'], weekdays: ['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'], yearOffset: 543, locale: 'th-TH', speech: 'th-TH', LANGS: { th: 'ไทย' }, setLang(){} };
const TH_MONTHS = I18.months, WD = I18.weekdays, YO = I18.yearOffset;
const dm = (d, m) => I18.LANG === 'zh' ? m + '月' + d + '日' : d + ' ' + TH_MONTHS[m - 1]; // วัน + เดือน ตามภาษา (m = 1-12)
const monthLabel = ym => { const [y,m] = ym.split('-'); return TH_MONTHS[+m-1]+' '+(+y+YO); };
const dayLabel = d => { const [y,m,dd] = d.split('-'); const w = WD[new Date(+y,+m-1,+dd).getDay()]; return w+' '+dm(+dd, +m)+' '+(+y+YO); };
function parseAmount(str){
  const t = s(str).replace(/,/g,'').replace(/\s/g,'');
  if (!/^\d+(\.\d+)?([+\-]\d+(\.\d+)?)*$/.test(t)) return NaN;
  return Math.round(t.match(/[+\-]?\d+(\.\d+)?/g).reduce((a,b)=>a+parseFloat(b),0)*100)/100;
}

/* ---------- หลายบัญชี (แต่ละบัญชีมีชีตและข้อมูลในเครื่องแยกกัน) ---------- */
const books = () => { try { const l = JSON.parse(localStorage.getItem('books') || 'null'); if (Array.isArray(l) && l.length) return l; } catch {} return [{ id: 'main', name: 'บัญชีหลัก' }]; };
const saveBooks = l => localStorage.setItem('books', JSON.stringify(l));
const curBookId = () => { const id = localStorage.getItem('book') || 'main'; return books().some(b => b.id === id) ? id : 'main'; };
const curBook = () => books().find(b => b.id === curBookId()) || books()[0];
const dbName = id => id === 'main' ? 'rairub' : 'rairub-' + id;

/* ---------- IndexedDB ---------- */
const idb = {
  db: null,
  open(){ return new Promise((res,rej) => {
    const r = indexedDB.open(dbName(curBookId()), 4);
    r.onupgradeneeded = () => { const d = r.result; const has = n => d.objectStoreNames.contains(n);
      if (!has('kv')) d.createObjectStore('kv');
      ['tx','cats','wallets','rec','shared','sh','goals'].forEach(n => { if (!has(n)) d.createObjectStore(n,{keyPath:'id'}); });
      if (!has('queue')) d.createObjectStore('queue',{keyPath:'seq',autoIncrement:true}); };
    r.onsuccess = () => { this.db = r.result; res(); }; r.onerror = () => rej(r.error);
  }); },
  run(store, mode, fn){ return new Promise((res,rej) => {
    const t = this.db.transaction(store, mode); const st = t.objectStore(store); let out;
    const rq = fn(st); if (rq) rq.onsuccess = () => { out = rq.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }); },
  all(st){ return this.run(st,'readonly',x=>x.getAll()); },
  get(st,k){ return this.run(st,'readonly',x=>x.get(k)); },
  put(st,v,k){ return this.run(st,'readwrite',x=>k===undefined?x.put(v):x.put(v,k)); },
  del(st,k){ return this.run(st,'readwrite',x=>x.delete(k)); },
  replace(st, items){ return this.run(st,'readwrite',x=>{ x.clear(); items.forEach(i=>x.put(i)); }); },
  clearAll(){ return Promise.all(['kv','tx','cats','wallets','rec','shared','sh','goals','queue'].map(st=>this.run(st,'readwrite',x=>x.clear()))); }
};
// สำรอง: ถ้าเบราว์เซอร์เปิด IndexedDB ไม่ได้ (เช่นโหมดส่วนตัว) เก็บไว้ในหน่วยความจำแทน ปิดแอปแล้วหาย
function memoryStore(){
  const m = { kv:new Map(), tx:new Map(), cats:new Map(), wallets:new Map(), rec:new Map(), shared:new Map(), sh:new Map(), goals:new Map(), queue:new Map() }; let seq = 0;
  const key = (st,v,k) => k !== undefined ? k : st === 'queue' ? (v.seq || (v.seq = ++seq)) : v.id;
  return { memory: true,
    async all(st){ return [...m[st].values()].map(v => structuredClone(v)); },
    async get(st,k){ const v = m[st].get(k); return v === undefined ? undefined : structuredClone(v); },
    async put(st,v,k){ const kk = key(st,v,k); m[st].set(kk, structuredClone(v)); return kk; },
    async del(st,k){ m[st].delete(k); },
    async replace(st,items){ m[st].clear(); items.forEach(i => m[st].set(key(st,i), structuredClone(i))); },
    async clearAll(){ Object.values(m).forEach(x => x.clear()); } };
}
const kv = { get: k => idb.get('kv',k), set: (k,v) => idb.put('kv',v,k) };

/* ---------- สถานะในหน่วยความจำ ---------- */
const S = { mode:null, email:'', sheetId:'', tx:new Map(), cats:new Map(), wallets:new Map(), rec:new Map(), shared:new Map(), sh:new Map(), goals:new Map(), shOpen:'', shTab:'tx', queue:[],
  histCal:false, histDay:'', type:T_EXP, cat:'', person:'', wallet:'', toWallet:'', editing:null, view:'home', backTo:'home', homeWal: localStorage.getItem('homeWal') || '', month:today().slice(0,7),
  syncing:false, syncErr:'', needLogin:false, lastSync:0, inv:{} };

async function loadLocal(){
  const [tx,cats,wallets,rec,shared,sh,goals,queue] = await Promise.all(['tx','cats','wallets','rec','shared','sh','goals','queue'].map(st=>idb.all(st)));
  S.goals = new Map(goals.map(o=>[o.id,o]));
  S.shared = new Map(shared.map(o=>[o.id,o])); S.sh = new Map(sh.map(o=>[o.id, shFromStore(o)]));
  S.tx = new Map(tx.map(o=>[o.id,o])); S.cats = new Map(cats.map(o=>[o.id,o])); S.rec = new Map(rec.map(o=>[o.id,o]));
  S.wallets = new Map(wallets.map(o=>[o.id,o])); S.queue = queue;
  S.mode = await kv.get('mode') || null; S.email = await kv.get('email') || ''; S.sheetId = await kv.get('sheetId') || '';
  S.lastSync = await kv.get('lastSync') || 0; S.histCal = !!(await kv.get('histCal')); S.inv = await kv.get('inv') || {};
}
const storeOf = kind => kind; // ชื่อ store ตรงกับ kind
async function saveObj(kind, obj){
  S[kind].set(obj.id, obj);
  await idb.put(storeOf(kind), obj);
  if (S.mode === 'google') {
    const item = { kind, id: obj.id, row: TABS[kind].toRow(obj), ts: Date.now() };
    item.seq = await idb.put('queue', item);
    S.queue.push(item);
    scheduleSync(600);
  }
  renderBadge();
}

/* ---------- ล็อกอิน Google (OAuth redirect, ไม่ต้องโหลดสคริปต์ภายนอก) ---------- */
const auth = {
  get(){ try { return JSON.parse(localStorage.getItem('auth')||'null'); } catch { return null; } },
  token(){ const a = this.get(); return a && a.exp > Date.now() + 60000 ? a.token : null; },
  clear(){ try { localStorage.removeItem('auth'); } catch {} },
  redirectUri(){ return location.origin + location.pathname; },
  login(silent, opt = {}){
    const st = uid(); sessionStorage.setItem('oauthState', st);
    const p = new URLSearchParams({ client_id: CFG.GOOGLE_CLIENT_ID, redirect_uri: this.redirectUri(), response_type: 'token',
      scope: SCOPE, include_granted_scopes: 'true', state: st });
    // ใส่อีเมลให้ Google เติมให้เลย (แอปบนหน้าโฮมของ iPhone แยกการล็อกอินจาก Safari จึงไม่มีรายชื่อบัญชีให้เลือก)
    const hint = opt.choose ? '' : (opt.hint || S.email); if (hint) p.set('login_hint', hint);
    if (opt.choose) p.set('prompt', 'select_account');
    if (silent) p.set('prompt', 'none'); // ถ้าเคยอนุญาตแล้ว Google จะส่งกลับมาทันทีโดยไม่ถาม
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
  },
  // อ่าน token จาก #access_token=... หลัง Google ส่งกลับมา
  consumeRedirect(){
    if (!location.hash.includes('access_token') && !location.hash.includes('error=')) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search);
    const expect = sessionStorage.getItem('oauthState'); sessionStorage.removeItem('oauthState');
    if (p.get('error')) return { error: p.get('error') };
    if (!expect || p.get('state') !== expect) return { error: 'state' };
    if (!s(p.get('scope')).includes('drive.file')) return { error: 'scope' };
    const a = { token: p.get('access_token'), exp: Date.now() + (+p.get('expires_in')||3600)*1000 };
    localStorage.setItem('auth', JSON.stringify(a));
    return { ok: true };
  }
};
class AuthError extends Error {}
async function api(url, opt = {}){
  const tok = auth.token(); if (!tok) throw new AuthError('no token');
  const r = await fetch(url, { ...opt, headers: { 'Authorization': 'Bearer '+tok, 'Content-Type': 'application/json', ...(opt.headers||{}) } });
  if (r.status === 401) { auth.clear(); throw new AuthError('expired'); }
  if (!r.ok) { const t = await r.text(); throw new Error('HTTP '+r.status+': '+t.slice(0,300)); }
  return r.status === 204 ? null : r.json();
}
const rng = (title, a1) => encodeURIComponent("'"+title+"'!"+a1);

/* ---------- สร้าง / หาชีตของผู้ใช้ ---------- */
async function ensureEmail(){
  if (S.email) return;
  const u = await api('https://openidconnect.googleapis.com/v1/userinfo');
  S.email = u.email || ''; await kv.set('email', S.email); if (S.email) rememberEmail(S.email);
}
async function ensureSheet(){
  if (S.sheetId) return S.sheetId;
  const bid = curBookId();
  const q = encodeURIComponent((bid === 'main' ? "appProperties has { key='rairub' and value='main' }" : "appProperties has { key='book' and value='" + bid + "' }") + " and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id,name,appProperties)&spaces=drive');
  const found = f.files && f.files[0];
  let id = found && found.id;
  // เวอร์ชันโครงสร้างเก็บไว้ที่ไฟล์เอง เครื่องใหม่จะได้ไม่อัปเดตซ้ำ
  if (found) await kv.set('schema', +((found.appProperties || {}).schema) || 1);
  if (!id) id = await createSheet();
  S.sheetId = id; await kv.set('sheetId', id);
  return id;
}
async function createSheet(){
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Bangkok';
  const titles = [TABS.tx.title, TABS.cats.title, TABS.wallets.title, 'รายการประจำ', 'สรุป', SHARED_TAB, GOAL_TAB];
  const sh = await api(SHEETS_API, { method:'POST', body: JSON.stringify({
    properties: { title: (CFG.SHEET_NAME || 'รายรับรายจ่าย') + (curBookId() === 'main' ? '' : ' - ' + curBook().name), locale: 'en_US', timeZone: tz },
    sheets: titles.map((t,i) => ({ properties: { title: t, index: i, gridProperties: { frozenRowCount: 1 } } }))
  }) });
  const id = sh.spreadsheetId;
  await api(DRIVE_API + '/' + id + '?fields=id', { method:'PATCH', body: JSON.stringify({ appProperties: curBookId() === 'main' ? { rairub: 'main', schema: String(SCHEMA) } : { rairub: 'book', book: curBookId(), bookName: curBook().name.slice(0, 40), schema: String(SCHEMA) } }) });
  const cats = seedCats(), wallets = seedWallets();
  const F = formulas();
  await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: [
    { range: "'รายการ'!A1", values: [TABS.tx.head] },
    { range: "'หมวด'!A1", values: [TABS.cats.head, ...cats.map(TABS.cats.toRow)] },
    { range: "'กระเป๋า'!A1", values: [TABS.wallets.head, ...wallets.map(TABS.wallets.toRow)] },
    { range: "'" + SHARED_TAB + "'!A1", values: [TABS.shared.head] },
    { range: "'" + GOAL_TAB + "'!A1", values: [TABS.goals.head] },
    ...F
  ] }) });
  await kv.set('schema', SCHEMA);
  return id;
}
// สูตรในชีต (ไม่นับรายการที่ลบแล้วหรือยังรอยืนยัน)
function formulas(){
  const X = "'รายการ'!";
  const sum = (col, crit) => `SUMIFS(${X}D:D,${X}${col}:${col},B2:B,${X}C:C,"${crit}",${X}M:M,0,${X}I:I,"<>${ST_WAIT}")`;
  const balance = `={"ยอดปัจจุบัน";ARRAYFORMULA(IF(B2:B="","",D2:D+${sum('F',T_INC)}-${sum('F',T_EXP)}-${sum('F',T_TRF)}+${sum('G',T_TRF)}+${sum('F',T_ADJ)}-${sum('F',T_LEND)}+${sum('F',T_BACK)}+${sum('F',T_BOR)}-${sum('F',T_REP)}-${sum('F',T_LOSS)}))}`;
  const okRow = `Col4 = 0 and (Col5 is null or Col5 <> '${ST_WAIT}')`;
  const monthly = `=QUERY({ARRAYFORMULA(LEFT(${X}B2:B,7)),${X}C2:C,${X}D2:D,${X}M2:M,${X}I2:I},"select Col1, sum(Col3) where Col1 <> '' and ${okRow} and (Col2 = '${T_INC}' or Col2 = '${T_EXP}') group by Col1 pivot Col2 order by Col1 desc label Col1 'เดือน'",0)`;
  const bycat = `=QUERY({ARRAYFORMULA(LEFT(${X}B2:B,7)),${X}E2:E,${X}D2:D,${X}M2:M,${X}I2:I,${X}C2:C},"select Col1, Col2, sum(Col3) where Col1 <> '' and ${okRow} and Col6 = '${T_EXP}' group by Col1, Col2 order by Col1 desc, sum(Col3) desc label Col1 'เดือน', Col2 'หมวดรายจ่าย', sum(Col3) 'รวม'",0)`;
  return [
    { range: "'กระเป๋า'!G1", values: [[balance]] },
    { range: "'รายการประจำ'!A1", values: [REC_HEAD] },
    { range: "'สรุป'!A1", values: [[monthly]] },
    { range: "'สรุป'!F1", values: [[bycat]] }
  ];
}
// อัปเดตชีตที่สร้างด้วยเวอร์ชันก่อน (ทำซ้ำได้โดยไม่เสียข้อมูล)
const SCHEMA = 12;
async function migrate(id){
  const cur = await kv.get('schema') || 1;
  if (cur >= SCHEMA) return;
  if (cur < 2) {
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'USER_ENTERED', data: formulas() }) });
    const r2 = await api(SHEETS_API + '/' + id + '/values/' + rng('รายการประจำ', 'A2:B2'));
    const row = (r2.values || [])[0] || [];
    if (!s(row[0]) && s(row[1]).startsWith('(เฟส 2'))
      await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'รายการประจำ'!A2:B2", values: [['','']] }] }) });
  }
  if (cur < 3) {
    const meta = await api(SHEETS_API + '/' + id + '?fields=sheets.properties.title');
    if (!(meta.sheets || []).some(x => x.properties.title === SHARED_TAB))
      await api(SHEETS_API + '/' + id + ':batchUpdate', { method:'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: SHARED_TAB, gridProperties: { frozenRowCount: 1 } } } }] }) });
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + SHARED_TAB + "'!A1", values: [TABS.shared.head] }] }) });
  }
  if (cur < 4) {
    const meta = await api(SHEETS_API + '/' + id + '?fields=sheets.properties.title');
    if (!(meta.sheets || []).some(x => x.properties.title === GOAL_TAB))
      await api(SHEETS_API + '/' + id + ':batchUpdate', { method:'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: GOAL_TAB, gridProperties: { frozenRowCount: 1 } } } }] }) });
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [
      { range: "'" + GOAL_TAB + "'!A1", values: [TABS.goals.head] }, { range: "'หมวด'!G1", values: [['งบต่อเดือน']] } ] }) });
  }
  if (cur < 5)
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'หมวด'!H1", values: [['ไอคอน']] }] }) });
  if (cur < 6)
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'รายการ'!N1", values: [['เวลา']] }] }) });
  if (cur < 7)
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'หมวด'!I1", values: [['กลุ่ม']] }] }) });
  if (cur < 8) // สูตรยอดปัจจุบันนับ ให้ยืม / ได้คืน ด้วย และเพิ่มคอลัมน์งบต่อปี
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'USER_ENTERED', data: [...formulas().slice(0, 1), { range: "'หมวด'!J1", values: [['งบต่อปี']] }] }) });
  if (cur < 10) // วงเงิน รอบบิล (9) และการหักบัญชีเอง (10) ของบัตรเครดิต
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'กระเป๋า'!H1", values: [CARD_HEAD] }] }) });
  if (cur < 11) // ยืมมา / คืนหนี้ ในสูตรยอดปัจจุบัน และจำนวนงวดที่จ่ายก่อนเริ่มใช้แอป
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'USER_ENTERED', data: formulas().slice(0, 2) }) });
  if (cur < 12) // ชีตการลงทุนที่เชื่อมไว้ของกระเป๋าลงทุน
    await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'กระเป๋า'!M1", values: [[INV_COL]] }] }) });
  await api(DRIVE_API + '/' + id + '?fields=id', { method:'PATCH', body: JSON.stringify({ appProperties: { schema: String(SCHEMA) } }) });
  await kv.set('schema', SCHEMA);
}
function seedCats(){ let i = 0; return SEED_CATS.map(([type,name]) => ({ id: uid(), name, type, color: COLORS[(i) % COLORS.length], order: ++i, hidden: false, icon: iconPreset() === 'li' ? guessIcon(name) : '' })); }
function seedWallets(){ return SEED_WALLETS.map(([name,type],i) => ({ id: uid(), name, type, opening: 0, order: i+1, hidden: false })); }

/* ---------- ซิงค์ ---------- */
let syncTimer = null;
function scheduleSync(ms = 0){ clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }
async function sync(){
  if (S.mode !== 'google' || S.syncing) return;
  if (!navigator.onLine) { renderBadge(); return; }
  if (!auth.token()) { S.needLogin = true; renderBadge(); renderBanners(); return; }
  S.syncing = true; S.syncErr = ''; renderBadge();
  const maxSeq = S.queue.reduce((m, q) => Math.max(m, q.seq || 0), 0);
  try {
    await ensureEmail();
    if (pendingJoin() && !joinTried) { joinTried = true; setTimeout(handleJoin, 0); } // ไม่รอซิงค์เสร็จ คนถูกชวนจะได้เข้าร่วมต่อทันที
    const id = await ensureSheet();
    await migrate(id);
    await carryLocal(id);
    await push(id);
    await pull(id);
    await runRecurring();
    for (const sid of S.shared.keys()) if (!S.shared.get(sid).hidden) await syncShared(sid);
    notifyNews();
    await pullInv();
    await autoBackup();
    S.lastSync = Date.now(); await kv.set('lastSync', S.lastSync);
    S.needLogin = false;
  } catch (e) {
    if (e instanceof AuthError) S.needLogin = true;
    else { S.syncErr = e.message || String(e); console.error(e); }
  } finally {
    S.syncing = false; renderBadge(); renderBanners();
  }
  if (S.queue.some(q => (q.seq || 0) > maxSeq) && !S.needLogin && !S.syncErr) scheduleSync(500); // มีรายการใหม่ระหว่างซิงค์
}
// รวมข้อมูลที่บันทึกก่อนล็อกอินเข้ากับชีต (หมวด/กระเป๋าที่ชื่อซ้ำใช้ของในชีต)
async function carryLocal(id){
  if (!(await kv.get('carry'))) return;
  let snap = await kv.get('carrySnap');
  if (!snap) { snap = {}; for (const k of ['tx','cats','wallets','rec','goals']) snap[k] = [...S[k].values()]; await kv.set('carrySnap', snap); }
  await pull(id);
  const ck = o => o.type + '|' + o.name, rc = new Map([...S.cats.values()].map(c => [ck(c), c]));
  for (const c of snap.cats) { const ex = rc.get(ck(c));
    if (!ex) await saveObj('cats', c);
    else { const ic = c.icon === guessIcon(c.name, 'li') ? '' : c.icon; // ไอคอนจากชุดเริ่มต้นไม่ทับหน้าตาเดิมในชีต
      if ((!ex.budget && c.budget) || (!ex.budgetY && c.budgetY) || (!ex.icon && ic) || (!ex.group && c.group)) await saveObj('cats', { ...ex, budget: ex.budget || c.budget || 0, budgetY: ex.budgetY || c.budgetY || 0, icon: ex.icon || ic || '', group: ex.group || c.group || '' }); } }
  const rw = new Map([...S.wallets.values()].map(w => [w.name, w]));
  for (const w of snap.wallets) { const ex = rw.get(w.name);
    if (!ex) await saveObj('wallets', w); else if ((!ex.opening && w.opening) || (!ex.limit && w.limit) || (!ex.close && w.close) || (!ex.due && w.due) || (!ex.payer && w.payer)) await saveObj('wallets', { ...ex, opening: ex.opening || w.opening, limit: ex.limit || w.limit || 0, close: ex.close || w.close || 0, due: ex.due || w.due || 0, payer: ex.payer || w.payer || '', auto: ex.auto || w.auto || '' }); }
  for (const k of ['tx','rec','goals']) for (const o of snap[k]) if (!S[k].has(o.id)) await saveObj(k, o);
  await kv.set('carry', 0); await kv.set('carrySnap', null);
}
// เขียนแถวลงแท็บ: id มีอยู่แล้ว = แก้แถวเดิม, ยังไม่มี = ต่อท้าย แล้วเอาออกจากคิว
async function pushRows(id, T, items){
  if (!items.length) return;
  const latest = new Map(); items.forEach(q => latest.set(q.id, q.row));
  const col = await api(SHEETS_API + '/' + id + '/values/' + rng(T.title, 'A2:A'));
  const rowOf = new Map(); (col.values||[]).forEach((r,i) => { if (r[0]) rowOf.set(String(r[0]).toLowerCase(), i+2); });
  const updates = [], appends = [];
  latest.forEach((row, rid) => { const n = rowOf.get(String(rid).toLowerCase());
    if (n) updates.push({ range: "'"+T.title+"'!A"+n+':'+T.last+n, values: [row] }); else appends.push(row); });
  if (updates.length) await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: updates }) });
  if (appends.length) await api(SHEETS_API + '/' + id + '/values/' + rng(T.title,'A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { method:'POST', body: JSON.stringify({ values: appends }) });
  for (const q of items) await idb.del('queue', q.seq);
  const done = new Set(items.map(q => q.seq));
  S.queue = S.queue.filter(q => !done.has(q.seq));
}
async function push(id){
  const snap = S.queue.slice(); if (!snap.length) return;
  for (const kind of Object.keys(TABS)) await pushRows(id, TABS[kind], snap.filter(q => q.kind === kind));
}
async function pull(id){
  const kinds = Object.keys(TABS);
  const qs = kinds.map(k => 'ranges=' + rng(TABS[k].title, 'A2:' + TABS[k].last)).join('&');
  const res = await api(SHEETS_API + '/' + id + '/values:batchGet?' + qs + '&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER');
  const fixes = [];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i], T = TABS[kind];
    const rows = (res.valueRanges[i] && res.valueRanges[i].values) || [];
    const items = [];
    rows.forEach((r, j) => {
      if (!r.some(c => s(c).trim() !== '')) return;
      if (kind === 'rec' && !s(r[0]) && s(r[1]).startsWith('(เฟส 2')) return;
      const o = T.fromRow(r);
      if (!o.id && kind !== 'shared') { o.id = uid(); fixes.push({ range: "'"+T.title+"'!A"+(j+2), values: [[o.id]] }); }
      if (kind !== 'tx' && !o.name) return;
      if (kind === 'shared' && !o.id) return;
      items.push(o);
    });
    const pendingIds = new Set(S.queue.filter(q => q.kind === kind).map(q => q.id));
    const merged = items.filter(o => !pendingIds.has(o.id));
    pendingIds.forEach(pid => { const local = S[kind].get(pid); if (local) merged.push(local); });
    S[kind] = new Map(merged.map(o => [o.id, o]));
    await idb.replace(kind, merged);
  }
  if (fixes.length) await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: fixes }) });
  renderAll();
}

/* ---------- ข้อมูลที่ใช้แสดงผล ---------- */
// งวดผ่อนที่ยังไม่ถึงวัน ยังไม่นับเป็นรายจ่ายหรือหนี้ที่ต้องจ่าย (ดู instPlans)
const liveTx = () => { const td = today(); return [...S.tx.values()].filter(t => !t.deleted && t.status !== ST_WAIT && !(t.date > td && instOf(t))); };
// รวมงวดผ่อนล่วงหน้าด้วย ใช้กับหน้าที่ดูเป็นช่วงเวลา (ประวัติ ปฏิทิน สรุป งบ รายงาน) เหมือนรายการที่จดลงวันล่วงหน้า  ยอดเงินและบิลใช้ liveTx
const planTx = () => [...S.tx.values()].filter(t => !t.deleted && t.status !== ST_WAIT);
const waitingTx = () => [...S.tx.values()].filter(t => !t.deleted && t.status === ST_WAIT).sort((a,b) => a.date.localeCompare(b.date));
const catList = type => [...S.cats.values()].filter(c => c.type === type && !c.hidden).sort((a,b) => a.order - b.order);
const walletList = () => [...S.wallets.values()].filter(w => !w.hidden).sort((a,b) => a.order - b.order);
// ไอคอนหมวด: ใช้ที่ผู้ใช้ตั้งเองก่อน ไม่มีก็เดาจากชื่อ ไม่เจอก็ใช้ตัวอักษรแรก
const ICON_GUESS = [[/อาหาร|ข้าว|กิน/,'steaming-bowl'],[/เครื่องดื่ม|ชานม|น้ำดื่ม/,'bubble-tea'],[/กาแฟ/,'hot-beverage'],[/น้ำมัน|เติมน้ำ/,'fuel-pump'],[/เดินทาง|แท็กซี่/,'taxi'],[/รถไฟ|bts|mrt/i,'metro'],[/ของใช้|ในบ้าน/,'lotion-bottle'],[/ช้อป|ซื้อของ/,'shopping-bags'],[/บิล|ค่าไฟ|ค่าน้ำ/,'light-bulb'],[/เน็ต|โทรศัพท์|มือถือ/,'mobile-phone'],[/ที่พัก|บ้าน|ห้อง|เช่า|คอนโด/,'house-with-garden'],[/สุขภาพ|ยา|หมอ|รักษา/,'pill'],[/บันเทิง|หนัง|เพลง/,'popcorn'],[/เกม/,'video-game'],[/เที่ยว/,'airplane'],[/การศึกษา|เรียน|หนังสือ/,'books'],[/ครอบครัว|ลูก|พ่อ|แม่/,'people-hugging'],[/ทำบุญ|บริจาค|ให้/,'folded-hands'],[/ของขวัญ/,'wrapped-gift'],[/โบนัส/,'party-popper'],[/เสื้อ|ผ้า/,'t-shirt'],[/ตัดผม|ความงาม|ดูแลตัว/,'lipstick'],[/สัตว์|แมว/,'cat-face'],[/หมา/,'dog-face'],[/มอไซ/,'motor-scooter'],[/รถ/,'automobile'],[/หนี้|ผ่อน|บัตร/,'credit-card'],[/ประกัน/,'hospital'],[/ภาษี/,'receipt'],[/ลงทุน|หุ้น/,'chart-increasing'],[/ปันผล|ดอกเบี้ย/,'coin'],[/เงินเดือน|ค่าจ้าง/,'briefcase'],[/เสริม|ฟรีแลนซ์/,'laptop'],[/คืน/,'money-with-wings'],[/ออม/,'money-bag'],[/อื่น/,'sparkles']].map(([re, k]) => [re, 'fe:' + k]);
const FE_GROUPS = [{"id":"fest","name":"คริสต์มาส/ปีใหม่","icons":["christmas-tree","santa-claus","mrs-claus","snowman","deer","sled","snowflake","fireworks","sparkler","firecracker","champagne","clinking-glasses"]},{"id":"food","name":"อาหาร/เครื่องดื่ม","icons":["steaming-bowl","cooked-rice","curry-rice","spaghetti","pizza","hamburger","french-fries","hot-dog","sandwich","sushi","bento-box","fried-shrimp","dumpling","poultry-leg","cut-of-meat","bread","croissant","shortcake","birthday-cake","doughnut","cookie","soft-ice-cream","shaved-ice","candy","chocolate-bar","red-apple","banana","watermelon","mango","pineapple","grapes","strawberry","broccoli","carrot","hot-beverage","bubble-tea","beverage-box","cup-with-straw","tropical-drink","beer-mug","wine-glass","baby-bottle","fork-and-knife-with-plate","ice","spoon","cooking"]},{"id":"travel","name":"เดินทาง/ท่องเที่ยว","icons":["airplane","automobile","taxi","bus","motor-scooter","motorcycle","bicycle","kick-scooter","train","metro","ship","fuel-pump","ticket","luggage","beach-with-umbrella","camping","tent","world-map","hotel","ferris-wheel","compass","desert-island","pickup-truck","racing-car","oncoming-taxi","helicopter","rocket","high-speed-train","snow-capped-mountain"]},{"id":"home","name":"บ้าน/บิล/ของใช้","icons":["house","house-with-garden","light-bulb","electric-plug","droplet","fire","mobile-phone","laptop","television","satellite-antenna","antenna-bars","bed","couch-and-lamp","bathtub","toilet","broom","basket","soap","lotion-bottle","roll-of-paper","sponge","key","hammer-and-wrench","toolbox","package","receipt","battery","bucket","door","chair","hammer"]},{"id":"shop","name":"ช้อปปิ้ง/แฟชั่น","icons":["shopping-bags","shopping-cart","dress","jeans","running-shoe","handbag","backpack","glasses","sunglasses","lipstick","ring","gem-stone","watch","wrapped-gift","ribbon","necktie","billed-cap","nail-polish","barber-pole","scissors","socks","womans-hat","purse","shorts","bikini","coat","gloves","scarf","t-shirt","high-heeled-shoe"]},{"id":"health","name":"สุขภาพ/ความงาม","icons":["pill","syringe","stethoscope","hospital","adhesive-bandage","tooth","anatomical-heart","drop-of-blood","thermometer","microbe","flexed-biceps","person-in-lotus-position","person-running","person-lifting-weights","bone","lungs","brain","petri-dish","test-tube","dna","crutch","herb","leafy-green","sweat-droplets","manual-wheelchair"]},{"id":"work","name":"งาน/การเงิน","icons":["briefcase","office-building","money-bag","money-with-wings","dollar-banknote","yen-banknote","coin","credit-card","bank","chart-increasing","chart-decreasing","bar-chart","calendar","spiral-calendar","memo","clipboard","pushpin","envelope","inbox-tray","trophy","handshake","gem-stone","light-bulb","desktop-computer","printer","telephone","file-folder","open-file-folder","card-index","paperclip","pen","abacus","classical-building","balance-scale"]},{"id":"fun","name":"เรียน/บันเทิง","icons":["books","open-book","graduation-cap","pencil","school","video-game","joystick","musical-note","headphone","guitar","clapper-board","popcorn","performing-arts","microphone","soccer-ball","basketball","badminton","bowling","artist-palette","camera","puzzle-piece","teddy-bear","balloon","party-popper","confetti-ball","pool-8-ball","game-die","movie-camera","radio","saxophone","ping-pong","tennis","fishing-pole","person-swimming"]},{"id":"family","name":"ครอบครัว/สัตว์/บุญ","icons":["baby","people-hugging","cat-face","dog-face","paw-prints","tropical-fish","bird","rabbit-face","hamster","pig-face","turtle","seedling","potted-plant","sunflower","bouquet","rose","folded-hands","red-heart","love-letter","heart-with-ribbon","place-of-worship","hindu-temple","candle","diya-lamp","lotus","cow-face","chicken","elephant","monkey-face","unicorn"]},{"id":"mood","name":"อารมณ์","icons":["grinning-face","face-with-tears-of-joy","smiling-face-with-sunglasses","partying-face","hugging-face","thinking-face","neutral-face","pensive-face","crying-face","loudly-crying-face","pouting-face","exploding-head","face-screaming-in-fear","sleeping-face","nauseated-face","hot-face","cold-face","zany-face","relieved-face","face-with-rolling-eyes","smiling-face-with-halo","face-with-hand-over-mouth","pleading-face","yawning-face","skull","ghost","pile-of-poo","clown-face","alien","robot","smiling-face-with-heart-eyes","star-struck","money-mouth-face","upside-down-face"]},{"id":"misc","name":"สัญลักษณ์อื่นๆ","icons":["sparkles","star","glowing-star","high-voltage","rainbow","sun","cloud-with-rain","crown","bell","locked","check-mark-button","cross-mark","red-question-mark","warning","hundred-points","stop-sign","four-leaf-clover","hourglass-done","alarm-clock","recycling-symbol","pig-nose","bomb","magic-wand","crystal-ball","red-envelope","shopping-bags","label","bookmark","round-pushpin"]}];
const FE_SET = new Set(FE_GROUPS.flatMap(x => x.icons));
// ไอคอน: "fe:ชื่อ" = รูป Fluent Emoji 3D ในแอป, "li:ชื่อ" = ลายเส้นมินิมอล (line-icons.js), อย่างอื่น = อีโมจิ/ตัวอักษรที่พิมพ์เอง
// ลายเส้นใส่สีเองได้: "li:ชื่อ:#rrggbb" ไม่ใส่สี = สีเข้มอัตโนมัติ
function liParse(k){ const m = /^li:([a-z0-9-]+)(?::(#[0-9a-f]{6}))?$/i.exec(s(k)); return m && Object.hasOwn(LI_PATHS, m[1]) ? { name: m[1], col: m[2] || '' } : null; }
function iconHtml(ic){ const k = s(ic); if (k.startsWith('fe:') && FE_SET.has(k.slice(3))) return `<img src="icons/fe/${k.slice(3)}.webp" alt="" width="96" height="96" loading="lazy" draggable="false">`;
  const li = liParse(k); if (li) return `<svg class="li" viewBox="0 0 24 24" aria-hidden="true"${li.col ? ` style="color:${li.col}"` : ''}>${LI_PATHS[li.name]}</svg>`;
  return esc(k); }
const catOf = (name, type) => [...S.cats.values()].find(c => c.name === name && c.type === type);
// ชุดไอคอนเริ่มต้น: ปกติ (3D) หรือมินิมอล (ลายเส้น) คู่ของแต่ละรูป
const FE_LI = Object.fromEntries('steaming-bowl:soup bubble-tea:cup-soda hot-beverage:coffee fuel-pump:fuel taxi:car-taxi-front metro:train-front lotion-bottle:spray-can shopping-bags:shopping-bag light-bulb:lightbulb mobile-phone:smartphone house-with-garden:house pill:pill popcorn:popcorn video-game:gamepad-2 airplane:plane books:book-open people-hugging:users-round folded-hands:hand-heart wrapped-gift:gift party-popper:party-popper t-shirt:shirt lipstick:scissors cat-face:cat dog-face:dog motor-scooter:motorbike automobile:car credit-card:credit-card hospital:shield-check receipt:receipt-text chart-increasing:trending-up coin:coins briefcase:briefcase laptop:laptop money-with-wings:undo-2 money-bag:piggy-bank sparkles:sparkles'.split(' ').map(x => x.split(':')));
const iconPreset = () => localStorage.getItem('iconPreset') === 'li' ? 'li' : 'fe';
const guessIcon = (name, set = iconPreset()) => { const g = ICON_GUESS.find(([re]) => re.test(name || '')); return !g ? '' : set === 'li' && FE_LI[g[1].slice(3)] ? 'li:' + FE_LI[g[1].slice(3)] : g[1]; };
const setIconPreset = v => { localStorage.setItem('iconPreset', v); localStorage.setItem('iconStyle', v); };
// first = เปิดแอปครั้งแรก (หมวดเพิ่งสร้าง) ไม่ใช่ครั้งแรก = เปลี่ยนไอคอนของทุกหมวดที่แอปรู้จักชื่อ
function iconPresetDialog(first){
  const demo = ['อาหาร', 'เครื่องดื่ม', 'เดินทาง', 'ที่พัก', 'สุขภาพ', 'ช้อปปิ้ง'], cur = iconPreset();
  const opt = (k, n) => `<label class="ips"><input type="radio" name="set" value="${k}"${k === cur ? ' checked' : ''}><b>${n}</b><span class="ipg">${demo.map((d, i) => `<i class="ic" style="${tint(COLORS[i])}">${iconHtml(guessIcon(d, k))}</i>`).join('')}</span></label>`;
  dialog(`<h3>${first ? 'เลือกแบบไอคอน' : 'ชุดไอคอนหมวด'}</h3><p>${first ? 'เปลี่ยนทีหลังได้ในตั้งค่า ถ้าเคยใช้แอปแล้ว เข้าสู่ระบบแล้วไอคอนเดิมของคุณจะกลับมา' : 'หมวดที่แอปรู้จักชื่อจะเปลี่ยนเป็นชุดที่เลือกทั้งหมด รวมถึงไอคอนที่เคยเลือกเอง'}</p>
    <div class="ipl">${opt('fe', 'ไอคอนปกติ')}${opt('li', 'มินิมอล')}</div>
    <div class="dact">${first ? '' : '<button class="btn" value="no" formnovalidate>ยกเลิก</button>'}<button class="btn primary" value="ok">${first ? 'เริ่มใช้เลย' : 'ใช้ชุดนี้'}</button></div>`, async (v, f) => {
    if (first) localStorage.setItem('iconAsked', '1');
    if (v !== 'ok') return;
    const set = f.querySelector('[name=set]:checked').value; setIconPreset(set);
    for (const c of [...S.cats.values()].filter(c => c.type !== T_GRP)) { const g = guessIcon(c.name, set), icon = !g ? c.icon || '' : set === 'li' ? g : ''; if (icon !== (c.icon || '')) await saveObj('cats', { ...c, icon }); }
    renderAll(); if (!first) toast('เปลี่ยนชุดไอคอนแล้ว');
  });
}
function catIconKey(name, type){ const c = catOf(name, type); if (c && c.icon) return c.icon; const g = ICON_GUESS.find(([re]) => re.test(name || '')); return g ? g[1] : initial(name); }
const catIcon = (name, type) => iconHtml(catIconKey(name, type));
const catColor = (name, type) => { const c = [...S.cats.values()].find(c => c.name === name && c.type === type); return (c && c.color) || '#5a6390'; };
// กลุ่มใหญ่ในหน้าสรุป: เดาจากชื่อหมวด (กฎในแอป ไม่ใช้ AI) ผู้ใช้ย้ายกลุ่มเองได้ เก็บที่ cat.group ('' = เดาให้, '-' = ไม่รวมกลุ่ม)
// ลำดับสำคัญ: กฎบนชนะ เช่น "ค่าน้ำมัน" เป็นเดินทาง ไม่ใช่ค่าน้ำ
const NO_GROUP = '-';
const CAT_GROUPS = [
  ['เดินทางและรถ', /น้ำมันรถ|ค่าน้ำมัน|^น้ำมัน|เติมน้ำมัน|ชาร์จรถ|เดินทาง|แท็กซี่|วินมอ|มอไซ|ยางรถ|รถไฟ|รถเมล์|ทางด่วน|ที่จอด|จอดรถ|ซ่อมรถ|ล้างรถ|bts|mrt|grab(?!\s*food)|taxi|fuel|transport|parking/i],
  ['อาหารและเครื่องดื่ม', /อาหาร(?!เสริม|แมว|หมา|สัตว์)|ข้าว|ของกิน|กินข้าว|มื้อ|เครื่องดื่ม|น้ำดื่ม|น้ำเปล่า|น้ำอัดลม|ชานม|ชาเย็น|กาแฟ|ขนม|ของหวาน|ผลไม้|เบเกอรี่|ไอติม|ไอศกรีม|บุฟเฟ่|ชาบู|หมูกระทะ|เหล้า|เบียร์|food|drink|coffee|snack|餐|饮|咖啡|零食/i],
  ['ช้อปปิ้งและของใช้', /ของใช้|ช้อป|ซื้อของ|เสื้อ|ผ้า|รองเท้า|กระเป๋า|เครื่องสำอาง|ซักรีด|เฟอร์นิเจอร์|shopping|clothes|购物/i],
  ['ค่าใช้จ่ายจำเป็น', /บิล|ค่าน้ำ|ค่าไฟ|น้ำไฟ|ค่าเน็ต|เน็ต|อินเทอร์เน็ต|โทรศัพท์|มือถือ|ที่พัก|เช่า|ค่าบ้าน|ผ่อน|ค่าห้อง|คอนโด|ส่วนกลาง|ประกัน|ภาษี|หนี้|rent|bill|internet|phone|insurance|房租|水电/i],
  ['สุขภาพและดูแลตัวเอง', /สุขภาพ|ยา(?![งวม])|หมอ|รักษา|โรงพยาบาล|คลินิก|ทำฟัน|อาหารเสริม|วิตามิน|ฟิตเนส|ออกกำลัง|ตัดผม|ความงาม|ดูแลตัว|นวด|health|medical|gym/i],
  ['บันเทิงและท่องเที่ยว', /บันเทิง|หนัง(?!สือ)|เพลง|เกม|เที่ยว|คอนเสิร์ต|โรงแรม|ตั๋ว|netflix|youtube|spotify|game|movie|travel|hotel/i],
  ['ครอบครัวและการให้', /ครอบครัว|ลูก|พ่อ|แม่|ทำบุญ|บริจาค|ของขวัญ|ให้|งานแต่ง|ใส่ซอง|สัตว์|แมว|หมา|family|gift|donat|pet/i]
];
// กลุ่มของรายรับ: คีย์ขึ้นต้นด้วย INC_KEY เพื่อแยกจากกลุ่มรายจ่ายที่ชื่อเหมือนกัน (ชีตเดิมไม่ต้องเพิ่มคอลัมน์)
const INC_KEY = 'รับ:';
const INC_GROUPS = [
  ['ดอกเบี้ยและเงินลงทุน', RET_RE],
  ['งานประจำและงานเสริม', /เงินเดือน|ค่าจ้าง|ค่าแรง|โบนัส|โอที|ล่วงเวลา|คอมมิช|ค่าคอม|ทิป|ฟรีแลนซ์|งานเสริม|รายได้เสริม|อาชีพเสริม|salary|wage|bonus|freelance|overtime|工资|奖金/i],
  ['ค้าขายและธุรกิจ', /ขาย|ค้า|ธุรกิจ|ค่าเช่า|business|sales?\b|rental|生意/i],
  ['เงินให้และเงินคืน', /ของขวัญ|ให้|อั่งเปา|แต๊ะเอีย|คืน|รางวัล|หวย|gift|refund|cashback|红包|退款/i]
].map(([n, re]) => [INC_KEY + n, re]);
const keyType = key => s(key).startsWith(INC_KEY) ? T_INC : T_EXP;
const keyName = key => keyType(key) === T_INC ? key.slice(INC_KEY.length) : key;
const mkKey = (name, type) => (type === T_INC ? INC_KEY : '') + name;
const autoGroups = type => type === T_INC ? INC_GROUPS : CAT_GROUPS;
const guessGroup = (name, type = T_EXP) => (autoGroups(type).find(([, re]) => re.test(name || '')) || [''])[0];
// กลุ่มที่ผู้ใช้ลบ: แถวกลุ่มถูกซ่อนและลำดับเป็น -1 (ซ่อนเฉยๆ = กลับเป็นค่าเริ่มต้น) หมวดข้างในไม่ถูกแก้ คืนกลุ่มแล้วจึงกลับมาเหมือนเดิม
const groupGone = key => { const g = groupRec(key); return !!g && g.hidden && g.order < 0; };
const groupRaw = c => c.group === NO_GROUP ? '' : (keyType(c.group) === c.type && c.group) || guessGroup(c.name, c.type);
const groupOf = (name, type = T_EXP) => { const g = groupRaw(catOf(name, type) || { name, type }); return g && !groupGone(g) ? g : ''; };
const groupRec = key => [...S.cats.values()].find(c => c.type === T_GRP && c.group === key);
const groupCfg = key => { const g = groupRec(key); return g && !g.hidden ? g : null; };
const groupName = key => (groupCfg(key) || {}).name || keyName(key);
const groupKeys = (type = T_EXP) => [...new Set([...autoGroups(type).map(x => x[0]), ...[...S.cats.values()].filter(c => c.type !== T_GRP || !c.hidden).map(c => c.group).filter(x => x && x !== NO_GROUP && keyType(x) === type)])].filter(k => !groupGone(k));
const goneGroups = type => [...S.cats.values()].filter(c => c.type === T_GRP && keyType(c.group) === type && groupGone(c.group));
const removeGroup = key => saveObj('cats', { ...(groupRec(key) || { id: uid(), type: T_GRP, budget: 0, icon: '', color: '', group: key, name: keyName(key) }), hidden: true, order: -1 });
const restoreGroup = g => saveObj('cats', { ...g, hidden: false, order: 0 });
const groupMembers = key => catList(keyType(key)).filter(c => groupOf(c.name, c.type) === key);
// หน้าตาของกลุ่ม: ที่ผู้ใช้ตั้งเอง ไม่ได้ตั้งก็ใช้ของหมวดลำดับแรกในกลุ่ม
function groupLook(key, rep){ const ty = keyType(key), g = groupCfg(key) || {}, r = rep || (groupMembers(key)[0] || {}).name || ''; return { icon: g.icon || catIconKey(r || keyName(key), ty), color: g.color || (r ? catColor(r, ty) : '#5a6390') }; }
// Map(หมวด ยอด) เป็นรายการกลุ่ม เรียงมากไปน้อย กลุ่มที่มียอดหมวดเดียวแสดงเป็นหมวดนั้นตรงๆ
function groupCats(map, type){
  const out = new Map();
  [...map].forEach(([k, v]) => { const g = groupOf(k, type), key = g ? 'g:' + g : 'c:' + k; if (!out.has(key)) out.set(key, { key: g, name: g ? groupName(g) : k, v: 0, subs: [] }); const o = out.get(key); o.v += v; o.subs.push([k, v]); });
  const ord = k => { const c = catOf(k, type); return c ? c.order : 1e9; };
  return [...out.values()].map(o => { o.subs.sort((a, b) => b[1] - a[1]); o.v = Math.round(o.v * 100) / 100;
    o.rep = [...o.subs].sort((a, b) => ord(a[0]) - ord(b[0]))[0][0]; // สีและไอคอนของกลุ่ม = หมวดที่อยู่ลำดับแรก (ไม่เปลี่ยนตามยอด)
    if (o.subs.length === 1 && !groupCfg(o.key)) { o.name = o.subs[0][0]; o.subs = []; o.key = ''; }
    Object.assign(o, o.key ? groupLook(o.key, o.rep) : { icon: catIconKey(o.rep, type), color: catColor(o.rep, type) }); return o; }).sort((a, b) => b.v - a.v);
}
const NEW_GROUP = '+';
const groupKeyOf = (name, type) => groupKeys(type).find(k => groupName(k) === name) || (!name || name === NO_GROUP ? '' : mkKey(name, type)); // พิมพ์ชื่อกลุ่มที่มีอยู่ = ใช้กลุ่มเดิม
// แก้กลุ่มใหญ่: ชื่อ ไอคอน สี และหมวดที่อยู่ในกลุ่ม (key ว่าง = สร้างกลุ่มใหม่)
function groupDialog(key, type = keyType(key)){
  const look = key ? groupLook(key) : { icon: '', color: COLORS[groupKeys(type).length % COLORS.length] }, cfg = key && groupCfg(key);
  dialog(`<h3>${key ? `แก้กลุ่ม “${esc(groupName(key))}”` : 'ตั้งกลุ่มใหม่'}</h3>
    <label><span>ชื่อกลุ่ม</span><input name="name" required maxlength="30" value="${esc(key ? groupName(key) : '')}"></label>
    <div><span class="lbl">หมวดที่อยู่ในกลุ่มนี้</span><div class="gmem">${catList(type).map(c => `<label class="gm"><input type="checkbox" name="mem" value="${esc(c.id)}"${key && groupOf(c.name, type) === key ? ' checked' : ''}><i class="ic" style="${tint(c.color)}">${catIcon(c.name, type)}</i><span>${esc(c.name)}</span></label>`).join('')}</div></div>
    ${pickerHtml(look.icon, look.color, { name: key ? groupName(key) : '' })}
    <div><span class="lbl">สีของกลุ่ม</span>${colorPickerHtml('color', look.color)}</div>
    <div class="dact">${key ? '<button class="btn danger" value="del" formnovalidate>ลบกลุ่ม</button>' : ''}${cfg ? '<button class="btn" value="reset" formnovalidate>ค่าเริ่มต้น</button>' : ''}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v === 'del') { await removeGroup(key); renderAll(); toast('ลบกลุ่มแล้ว หมวดข้างในยังอยู่ครบ'); return; }
    if (v === 'reset') { await saveObj('cats', { ...cfg, hidden: true }); renderAll(); toast('กลับเป็นค่าเริ่มต้นแล้ว'); return; }
    if (v !== 'ok') return;
    const name = f.name.value.trim(); if (!name) return;
    const same = groupKeys(type).find(k => k !== key && groupName(k) === name); if (same) { toast('มีกลุ่มชื่อนี้แล้ว', true); return; }
    const k = key || mkKey(name === NO_GROUP || groupKeys(type).includes(mkKey(name, type)) ? name + ' 2' : name, type), on = new Set([...f.querySelectorAll('[name=mem]:checked')].map(x => x.value)), old = groupRec(k);
    const was = new Map(catList(type).map(c => [c.id, groupRaw(c) === k]));
    const icon = f.icon.value.trim(), color = f.color.value;
    // เก็บเฉพาะที่เปลี่ยน ไอคอนหรือสีที่ไม่ได้แตะยังตามหมวดแรกในกลุ่มเหมือนเดิม
    if (!key || cfg || name !== keyName(k) || icon !== look.icon || color !== look.color)
      await saveObj('cats', { ...(old || { id: uid(), type: T_GRP, order: 0, budget: 0 }), group: k, name, hidden: false, order: 0, icon: icon === look.icon && !(cfg && cfg.icon) ? '' : icon, color: color === look.color && !(cfg && cfg.color) ? (key ? '' : color) : color });
    for (const c of catList(type)) if (on.has(c.id) !== was.get(c.id)) await saveObj('cats', { ...c, group: on.has(c.id) ? k : guessGroup(c.name, type) === k ? NO_GROUP : '' });
    openGroups.add(k); renderAll(); toast('บันทึกแล้ว');
  });
  const f = $('dlgForm'); bindPicker(f); bindColorPicker(f, pvTint); f.name.oninput = () => pvName(f.name.value);
  if (key) confirmDel(() => askDelGroup(key));
}
function groupsDialog(type = T_EXP){
  dialog(`<h3>กลุ่มในหน้าสรุป</h3><p>แตะกลุ่มเพื่อเปลี่ยนชื่อ ไอคอน สี หรือหมวดในกลุ่ม ลบกลุ่มแล้วหมวดข้างในยังอยู่ครบ แค่แสดงแยกกัน</p>
    <div class="seg two" id="gtype">${[T_EXP, T_INC].map(x => `<button type="button" data-type="${x}">${x}</button>`).join('')}</div>
    <div class="mcats" id="glist"></div>
    <div class="dact"><button class="btn" value="add" formnovalidate>+ ตั้งกลุ่มใหม่</button><button class="btn primary" value="no" formnovalidate>เสร็จ</button></div>`, v => { if (v === 'add') groupDialog('', type); if (s(v).startsWith('eg:')) groupDialog(v.slice(3)); });
  const draw = () => {
    const ks = groupKeys(type).map(k => [k, groupMembers(k)]).sort((a, b) => !a[1].length - !b[1].length), gone = goneGroups(type);
    $('gtype').querySelectorAll('button').forEach(b => { const on = b.dataset.type === type; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('glist').innerHTML = ks.map(([k, m]) => { const l = groupLook(k); return `<div class="mcat grow"><button class="mname gname" value="eg:${esc(k)}" formnovalidate><i class="ic" style="${tint(l.color)}">${iconHtml(l.icon)}</i><span><b>${esc(groupName(k))}</b><small>${m.length ? m.map(c => `<span>${esc(c.name)}</span>`).join('') : 'ยังไม่มีหมวด'}</small></span></button>${delBtn(k)}</div>`; }).join('')
      + (gone.length ? `<div class="gback"><small>กลุ่มที่ลบไว้ แตะเพื่อเอากลับมา</small>${gone.map(g => `<button type="button" data-gback="${esc(g.id)}">↺ <span>${esc(g.name)}</span></button>`).join('')}</div>` : ''); };
  draw();
  $('gtype').onclick = e => { const b = e.target.closest('[data-type]'); if (b) { type = b.dataset.type; draw(); } };
  $('glist').onclick = async e => {
    const d = e.target.closest('[data-del]'), b = e.target.closest('[data-gback]');
    if (d) { if (!await askDelGroup(d.dataset.del)) return; await removeGroup(d.dataset.del); } else if (b) await restoreGroup(S.cats.get(b.dataset.gback)); else return;
    draw(); renderAll();
  };
}
// ปุ่มลบท้ายแถว: ถามยืนยันก่อนเสมอ (askDelete)
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
const delBtn = id => `<button type="button" class="rdel" data-del="${esc(id)}" aria-label="ลบ">${TRASH}</button>`;
// หน้าต่างยืนยันลบ เปิดซ้อนบนหน้าต่างเดิมได้ กดยกเลิกแล้วกลับมาที่เดิม
function askDelete(title, text){
  return new Promise(done => {
    const d = document.createElement('dialog'); d.className = 'ask';
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div></form>`;
    d.addEventListener('close', () => { d.remove(); done(d.returnValue === 'yes'); });
    document.body.append(d); d.showModal();
  });
}
const askDelCat = c => { const n = [...S.tx.values()].filter(t => !t.deleted && t.cat === c.name && t.type === c.type).length;
  return askDelete(`ลบหมวด “${I18.T(c.name)}”?`, n ? `มี ${n} รายการที่ใช้หมวดนี้ รายการเก่ายังอยู่ครบและยังนับในสรุป` : 'ยังไม่มีรายการที่ใช้หมวดนี้'); };
const askDelGroup = key => askDelete(`ลบกลุ่ม “${I18.T(groupName(key))}”?`, 'หมวดข้างในยังอยู่ครบ แค่แสดงแยกกัน เอากลุ่มกลับมาทีหลังได้');
// ปุ่มลบในหน้าต่างแก้ไข: ถามก่อน ถ้ายกเลิก หน้าต่างเดิมและสิ่งที่แก้ไว้ยังอยู่
const confirmDel = ask => { $('dlgForm').querySelector('[value=del]').onclick = async e => { e.preventDefault(); if (await ask()) $('dlg').close('del'); }; };
function groupField(c, type){
  const g = (c && c.group) || '', names = groupKeys(type), ag = c && guessGroup(c.name, type), au = ag && !groupGone(ag) ? ag : '';
  return `<label><span>รวมกลุ่มในหน้าสรุป</span><select name="grp"><option value="">อัตโนมัติ${au ? ' (' + esc(groupName(au)) + ')' : ''}</option>${names.map(n => `<option value="${esc(n)}"${g === n ? ' selected' : ''}>${esc(groupName(n))}</option>`).join('')}<option value="${NO_GROUP}"${g === NO_GROUP ? ' selected' : ''}>ไม่รวมกลุ่ม</option><option value="${NEW_GROUP}">+ ตั้งกลุ่มใหม่</option></select></label>
    <label id="grpNew" hidden><span>ชื่อกลุ่มใหม่</span><input name="grpname" maxlength="30"></label>`;
}
const bindGroup = f => { if (f.grp) f.grp.onchange = () => { $('grpNew').hidden = f.grp.value !== NEW_GROUP; if (f.grp.value === NEW_GROUP) f.grpname.focus(); }; };
// เลือกหมวดเข้ากลุ่มชื่อเดียวกับที่เคยลบ = เอากลุ่มนั้นกลับมา
const reviveGroup = async key => { if (key && groupGone(key)) await restoreGroup({ ...groupRec(key), name: keyName(key) }); };
const groupVal = (f, type) => !f.grp ? '' : f.grp.value === NEW_GROUP ? groupKeyOf(f.grpname.value.trim(), type) : f.grp.value;
/* ---------- กติกากลาง: ทุกหน้าใช้ชุดนี้ อย่าคิดเครื่องหมายหรือบวกยอดเองในหน้าอื่น ----------
   moves(t)      รายการนี้ทำให้กระเป๋าไหนเพิ่มหรือลดเท่าไร (สูตรยอดปัจจุบันในชีต formulas() ต้องตรงกับชุดนี้)
   sumOf(ts, ty) ยอดรวมของประเภทหนึ่ง  catSums(ts, ty) ยอดแยกตามหมวด  flows(ts) ภาพรวมของช่วงเวลา */
const PLUS = [T_INC, T_BACK, T_BOR, T_ADJ], MINUS = [T_EXP, T_LEND, T_LOSS, T_REP];
const moves = t => (t.type === T_TRF ? [[t.wallet, -t.amount], [t.toWallet, t.amount]] : PLUS.includes(t.type) ? [[t.wallet, t.amount]] : MINUS.includes(t.type) ? [[t.wallet, -t.amount]] : []).filter(([n]) => n);
const sumOf = (ts, type) => Math.round(ts.reduce((a, t) => a + (t.type === type ? t.amount : 0), 0) * 100) / 100;
const catSums = (ts, type) => { const m = new Map(); ts.forEach(t => { if (t.type === type) m.set(t.cat, Math.round(((m.get(t.cat) || 0) + t.amount) * 100) / 100); }); return m; };
const pendingIds = () => new Set(S.queue.filter(q => q.kind === 'tx').map(q => q.id));
function balances(){
  const b = new Map(); walletList().forEach(w => b.set(w.name, w.opening||0));
  [...S.wallets.values()].forEach(w => { if (!b.has(w.name)) b.set(w.name, w.opening||0); });
  liveTx().forEach(t => moves(t).forEach(([n, v]) => b.set(n, (b.get(n) || 0) + v)));
  return b;
}
/* ---------- เงินออม ลงทุน และให้ยืม ----------
   กระเป๋าประเภท ออม/ลงทุน: เงินเข้า = เงินต้น (โอนเข้า หรือรายรับที่ลงกระเป๋านี้ตรงๆ), เงินออก = ถอนเงินต้น
   รายรับหมวดดอกเบี้ย/ปันผลที่ลงกระเป๋านี้ = ผลตอบแทน แยกจากเงินต้น
   ปรับยอดในกระเป๋าเหล่านี้ = แก้เงินต้นยกมา (เงินที่มีอยู่ก่อนแล้ว) ไม่ใช่รายรับรายจ่าย และไม่ใช่เงินที่เพิ่งออม */
const SAVE_TYPES = { 'ออม': /^(ออม|savings?|储蓄|存钱|存款)$/i, 'ลงทุน': /^(ลงทุน|investments?|投资)$/i }; // รุ่นก่อนเก็บชื่อประเภทตามภาษาของแอป
const saveType = w => Object.keys(SAVE_TYPES).find(k => SAVE_TYPES[k].test(s(w && w.type).trim())) || '';
const isOldMoney = t => t.type === T_ADJ && !!saveType([...S.wallets.values()].find(w => w.name === t.wallet));
const isRet = t => t.type === T_INC && RET_RE.test(t.cat);
// รวมยอดของรายการชุดหนึ่ง: save/invest = เงินต้น, ret = ผลตอบแทน, saved = เงินต้น + ผลตอบแทน
// left = รายรับ − รายจ่าย − ออม/ลงทุน − ให้ยืม + ได้คืน + ยืมมา − คืนหนี้ (ขาดทุนไม่เกี่ยว เพราะหักจากเงินที่ออมไปแล้ว)
function flows(ts){
  const ty = new Map([...S.wallets.values()].map(w => [w.name, saveType(w)]));
  const f = { inc: 0, exp: 0, save: 0, invest: 0, lend: 0, back: 0, bor: 0, rep: 0, bad: 0, saveRet: 0, investRet: 0, saveLoss: 0, investLoss: 0, loss: 0 };
  const add = (name, v, part = '') => { const k = ty.get(name); if (k) f[(k === 'ออม' ? 'save' : 'invest') + part] += v; };
  ts.forEach(t => {
    if (t.type === T_INC) { f.inc += t.amount; add(t.wallet, t.amount, isRet(t) ? 'Ret' : ''); }
    else if (t.type === T_EXP) { f.exp += t.amount; if (badOf(t)) f.bad += t.amount; else add(t.wallet, -t.amount); }
    else if (t.type === T_LEND) { f.lend += t.amount; add(t.wallet, -t.amount); }
    else if (t.type === T_BACK) { f.back += t.amount; add(t.wallet, t.amount); }
    else if (isBor(t.type)) { if (!t.wallet) return; const k = t.type === T_BOR; f[k ? 'bor' : 'rep'] += t.amount; add(t.wallet, k ? t.amount : -t.amount); }
    else if (t.type === T_LOSS) { f.loss += t.amount; add(t.wallet, t.amount, 'Loss'); }
    else if (t.type === T_TRF) { add(t.wallet, -t.amount); add(t.toWallet, t.amount); }
  });
  for (const k in f) f[k] = Math.round(f[k] * 100) / 100;
  f.ret = Math.round((f.saveRet + f.investRet) * 100) / 100; f.saved = f.save + f.invest + f.ret;
  f.usable = f.inc - f.saved - f.lend + f.back + f.bor - f.rep + f.bad; f.left = f.usable - f.exp;
  return f;
}
// เงินออมและลงทุนของช่วงหนึ่ง (วันที่ from ถึง to) เฉพาะกระเป๋าที่ยังใช้อยู่ ให้ตรงกับกราฟสะสมเสมอ
// old = เงินเก่ายกมา (ยอดตั้งต้น + ปรับยอด + ที่เก็บก่อนช่วงนี้), add = เก็บเพิ่มในช่วงนี้รวมผลตอบแทน, loss = ขาดทุน, all = old + add − loss
function stash(from, to){
  const ty = new Map(walletList().filter(saveType).map(w => [w.name, saveType(w)])), r = { old: 0, add: 0, loss: 0, 'ออม': 0, 'ลงทุน': 0 };
  const put = (name, v, part) => { const k = ty.get(name); if (k) { r[part] += part === 'loss' ? -v : v; r[k] += v; } };
  walletList().forEach(w => put(w.name, w.opening || 0, 'old'));
  liveTx().forEach(t => {
    if (t.type === T_ADJ) return put(t.wallet, t.amount, 'old'); // เงินที่มีอยู่ก่อนแล้ว ไม่ว่าจะปรับยอดวันไหน
    if (t.date > to) return;
    const part = t.date < from ? 'old' : t.type === T_LOSS ? 'loss' : 'add';
    moves(t).forEach(([n, v]) => put(n, v, part));
  });
  for (const k in r) r[k] = Math.round(r[k] * 100) / 100;
  r.all = Math.round((r.old + r.add - r.loss) * 100) / 100;
  r.name = !r['ลงทุน'] && r['ออม'] ? 'เงินออมทั้งหมด' : !r['ออม'] && r['ลงทุน'] ? 'เงินลงทุนทั้งหมด' : 'ออม/ลงทุนทั้งหมด';
  return r;
}
/* ---------- บัตรเครดิต ----------
   ยอดกระเป๋าบัตร = ลบเท่ากับหนี้ที่ค้าง รูดซื้อของ = รายจ่ายของวันที่ซื้อ จ่ายบิล = โอนจากธนาคารเข้าบัตร (ไม่นับเป็นรายจ่ายซ้ำ)
   วงเงินเก็บแยกที่ w.limit ไม่ใช่เงินของเรา จึงไม่อยู่ในยอดรวมหรือเงินใช้ได้จริง */
const isCard = w => /^(บัตรเครดิต|credit ?cards?|信用卡)$/i.test(s(w && w.type).trim());
const dayIn = (y, m, d) => ymd(new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate()))); // วันที่ 31 ในเดือนสั้น = วันสิ้นเดือน
const shortDay = d => dm(+d.slice(8), +d.slice(5, 7));
const cardList = () => walletList().filter(isCard);
// owe = ค้างทั้งหมด, bill = บิลที่ออกแล้วและยังไม่ได้จ่าย, next = รูดหลังตัดรอบ ไปอยู่บิลถัดไป, left = วงเงินเหลือ
// ของที่ซื้อในวันตัดรอบอยู่ในบิลรอบนั้น บิลออกวันถัดไป  เงินที่จ่ายเข้าหลังตัดรอบหักจากบิลก่อน
// บิลที่ตัดรอบวัน close และยังไม่ได้จ่าย: ยอดค้าง ณ วันตัดรอบ ลบเงินที่เข้าบัตรหลังจากนั้น
function billLeft(w, close){
  let at = w.opening || 0, paid = 0;
  liveTx().forEach(t => { const v = moves(t).reduce((a, [n, x]) => a + (n === w.name ? x : 0), 0); if (t.date <= close) at += v; else if (v > 0) paid += v; });
  return Math.round(Math.max(0, -at - paid) * 100) / 100;
}
function cardFigs(w, bal){
  const td = today(), y = +td.slice(0, 4), m = +td.slice(5, 7) - 1, r2 = v => Math.round(v * 100) / 100;
  if (bal == null) bal = balances().get(w.name) || 0;
  const o = { owe: r2(Math.max(0, -bal)), bill: 0, next: 0, left: 0, inst: 0, instN: 0, close: '', nextClose: '', due: '', late: false };
  let li = 0; instPlans(w.name).forEach(p => { o.inst += p.left; o.instN += p.leftN; li += p.leftInt; }); // ผ่อนที่ยังไม่ถึงงวด: กินวงเงินแล้ว แต่ยังไม่อยู่ในบิล
  o.inst = r2(o.inst); o.used = r2(o.owe + o.inst - li); o.left = r2((w.limit || 0) + bal - o.inst + li); // วงเงินถูกกันไว้เท่าราคาของ ดอกเบี้ยมาทีละงวด
  o.bill = o.owe;
  if (w.close) {
    o.nextClose = dayIn(y, m, w.close); o.close = dayIn(y, m - 1, w.close);
    if (o.nextClose < td) { o.close = o.nextClose; o.nextClose = dayIn(y, m + 1, w.close); }
    o.bill = Math.min(o.owe, billLeft(w, o.close)); o.next = r2(o.owe - o.bill);
  }
  if (w.due) {
    const from = o.close || td, fy = +from.slice(0, 4), fm = +from.slice(5, 7) - 1;
    o.due = dayIn(fy, fm, w.due); if (o.close ? o.due <= o.close : o.due < td) o.due = dayIn(fy, fm + 1, w.due);
    o.late = o.bill > 0 && o.due < td;
  }
  return o;
}
/* ผ่อน 0%: ซื้อครั้งเดียวสร้างรายจ่ายไว้ครบทุกงวด งวดละเดือน ผูกกันด้วย recId = "ผ่อน:รหัส:งวดที่/จำนวนงวด:ดอกเบี้ยในงวด"
   งวดที่ถึงวันแล้ว = รายจ่ายปกติของเดือนนั้น งวดที่ยังไม่ถึง = หักวงเงินอย่างเดียว */
const INST_MAX = 60;
const instOf = t => { const m = /^ผ่อน:([^:]+):(\d+)\/(\d+)(?::(\d+(?:\.\d+)?))?$/.exec(s(t.recId)); return m ? { id: m[1], k: +m[2], n: +m[3], int: +m[4] || 0 } : null; };
function instDates(date, n, close){
  const y = +date.slice(0, 4), m = +date.slice(5, 7) - 1, d = +date.slice(8), out = [date];
  const closeOf = x => { const a = +x.slice(0, 4), b = +x.slice(5, 7) - 1, c = dayIn(a, b, close); return c < x ? dayIn(a, b + 1, close) : c; };
  for (let k = 1; k < n; k++) { let x = dayIn(y, m + k, d);
    if (close) { const c = closeOf(out[k - 1]); if (x <= c) x = ymd(new Date(+c.slice(0, 4), +c.slice(5, 7) - 1, +c.slice(8) + 1)); } // เดือนสั้น: ไม่ให้ 2 งวดตกบิลเดียวกัน
    out.push(x); }
  return out;
}
// แบ่งยอดเป็นงวดเท่ากัน เศษสตางค์อยู่งวดแรก
function instSplit(total, n){ const c = Math.round(total * 100), e = Math.floor(c / n); return Array.from({ length: n }, (_, i) => (i ? e : c - e * (n - 1)) / 100); }
// ค่างวดทุกงวด: ใส่ค่างวดจริงจากธนาคาร (pay) ใช้ตามนั้น ไม่ได้ใส่ = (ราคา + ราคา × ดอกเบี้ยต่อเดือน × จำนวนเดือน) ÷ จำนวนเดือน
function instCalc(price, n, rate = 0, pay = 0){
  const total = pay > 0 ? pay * n : price * (1 + rate / 100 * n);
  return { as: instSplit(total, n), ints: instSplit(Math.max(0, total - price), n), int: Math.round(Math.max(0, total - price) * 100) / 100 };
}
// before = งวดที่จ่ายไปแล้วก่อนเริ่มจด สร้างเฉพาะงวดที่เหลือ
async function saveInst(base, n, rate, pay, before = 0){
  const w = [...S.wallets.values()].find(x => x.name === base.wallet) || {}, ds = instDates(base.date, n - before, w.close), { as, ints } = instCalc(base.amount, n, rate, pay), pid = uid();
  for (let i = 0; i < n - before; i++) { const k = before + i; await saveObj('tx', { ...base, id: i ? uid() : base.id, date: ds[i], amount: as[k], recId: `ผ่อน:${pid}:${k + 1}/${n}${ints[k] ? ':' + ints[k] : ''}` }); }
}
function instPlans(wallet){
  const m = new Map(), td = today();
  [...S.tx.values()].forEach(t => { const i = !t.deleted && instOf(t); if (!i || (wallet && t.wallet !== wallet)) return;
    if (!m.has(i.id)) m.set(i.id, { id: i.id, n: i.n, total: 0, left: 0, leftN: 0, int: 0, leftInt: 0, txs: [] });
    const o = m.get(i.id); o.txs.push(t); o.total += t.amount; o.int += i.int; if (t.date > td) { o.left += t.amount; o.leftInt += i.int; o.leftN++; } });
  return [...m.values()].map(o => { o.txs.sort((a, b) => a.date.localeCompare(b.date)); const f = o.txs[0], fi = instOf(f), lt = o.txs[o.txs.length - 1], bf = fi.k - 1; o.total += bf * lt.amount; o.int += bf * instOf(lt).int; o.total = Math.round(o.total * 100) / 100; o.left = Math.round(o.left * 100) / 100; o.int = Math.round(o.int * 100) / 100;
    return Object.assign(o, { name: f.note || f.cat, cat: f.cat, wallet: f.wallet, next: o.txs.find(t => t.date > td) }); }).sort((a, b) => (b.left > 0) - (a.left > 0) || b.txs[0].date.localeCompare(a.txs[0].date));
}
// ยอดของบัตรที่นับเป็นเงินเรา: ยังไม่ได้ตั้งวงเงินแต่ยอดเป็นบวก = น่าจะใส่วงเงินเป็นยอดเงินไว้ ไม่นับ
const ownBal = (w, v) => isCard(w) && !w.limit ? Math.min(0, v) : v;
// เงินใช้ได้จริง = เงินสดและธนาคาร − หนี้บัตรทั้งหมด (ไม่รวมเงินออม ลงทุน และวงเงินบัตร)
function freeMoney(b = balances()){
  const r = { cash: 0, owe: 0, wallets: [], cards: [] };
  walletList().forEach(w => { const v = b.get(w.name) || 0;
    if (isCard(w)) { const f = cardFigs(w, v); r.cards.push([w, f]); r.owe -= ownBal(w, v); }
    else if (!saveType(w)) { r.wallets.push([w, v]); r.cash += v; } });
  r.cash = Math.round(r.cash * 100) / 100; r.owe = Math.round(r.owe * 100) / 100; r.free = Math.round((r.cash - r.owe) * 100) / 100;
  return r;
}
// กระเป๋าที่ใช้จ่ายบิล: ใบที่เคยจ่ายบัตรนี้ล่าสุด ไม่มีก็ธนาคารใบแรก
function payFrom(card){
  if (card.payer && walletList().some(w => w.name === card.payer && !isCard(w))) return card.payer;
  const ws = walletList().filter(w => !isCard(w)), last = sortTx(liveTx().filter(t => t.type === T_TRF && t.toWallet === card.name)).find(t => ws.some(w => w.name === t.wallet));
  return last ? last.wallet : (ws.find(w => /ธนาคาร|บัญชี|bank/i.test(w.name + w.type)) || ws.find(w => !saveType(w)) || ws[0] || {}).name || '';
}
// เงินที่ต้องกันไว้จ่ายบัตร แยกตามกระเป๋าที่ใช้จ่าย: ยอดค้างที่รูดไปแล้ว + งวดผ่อนของเดือนนี้ที่ยังไม่ถึงวัน
// งวดที่ถึงวันแล้วย้ายไปอยู่ในยอดค้างเอง จึงไม่นับซ้ำ งวดของเดือนต่อ ๆ ไปยังไม่กัน  .inst = ค่างวดเดือนนี้ที่รวมอยู่ในยอดกัน
// ใช้แค่ตอนแสดงผล ยอดจริงในกระเป๋าและการปรับยอดไม่เปลี่ยน จ่ายบิลแล้วยอดจริงกับยอดกันลดพร้อมกัน ตัวเลขใหญ่จึงไม่ลดซ้ำ
function cardHolds(b = balances()){
  const m = new Map(), td = today(), mo = td.slice(0, 7), r2 = v => Math.round(v * 100) / 100; m.inst = new Map();
  cardList().forEach(w => {
    let all = 0, soon = 0; instPlans(w.name).forEach(p => p.txs.forEach(t => { if (!t.date.startsWith(mo)) return; all += t.amount; if (t.date > td) soon += t.amount; }));
    const o = Math.max(0, soon - (b.get(w.name) || 0)), n = o && payFrom(w); if (!n) return;
    m.set(n, r2((m.get(n) || 0) + o)); m.inst.set(n, r2((m.inst.get(n) || 0) + Math.min(all, o)));
  });
  return m;
}
// หักบัญชีเอง: w.auto = วันที่เปิดใช้ รอบที่ครบกำหนดก่อนวันนั้นไม่ย้อนหักให้
const autoOn = w => !!(w.auto && w.due && w.payer && payFrom(w) === w.payer);
// ยอดบิลของรอบที่ครบกำหนดวัน due: ยอดค้าง ณ วันตัดรอบก่อนหน้า ลบเงินที่จ่ายเข้าหลังจากนั้น
function billAt(w, due){
  const y = +due.slice(0, 4), m = +due.slice(5, 7) - 1; let close = due;
  if (w.close) { close = dayIn(y, m, w.close); if (close >= due) close = dayIn(y, m - 1, w.close); }
  return billLeft(w, close);
}
// ถึงวันจ่ายแล้วบันทึกโอนจากกระเป๋าที่ตั้งไว้เข้าบัตร รอบละครั้ง (id คงที่ต่อรอบ) เงินไม่พอ = ไม่หัก ปล่อยให้เตือนต่อ
async function runAutoPay(){
  const td = today(), done = [];
  for (const w of cardList().filter(autoOn)) {
    let y = +w.auto.slice(0, 4), m = +w.auto.slice(5, 7) - 1;
    for (let k = 0; k < 600; k++, m++) {
      const due = dayIn(y, m, w.due); if (due > td) break;
      const id = 'pay-' + w.id + '-' + due.replace(/-/g, ''); if (due < w.auto || S.tx.has(id)) continue;
      const bill = billAt(w, due); if (!(bill > 0) || (balances().get(w.payer) || 0) < bill) continue;
      await saveObj('tx', { id, date: due, type: T_TRF, amount: bill, cat: '', wallet: w.payer, toWallet: w.name, note: 'จ่ายบิลบัตร', status: ST_OK, recId: '', createdAt: nowStamp(), updatedAt: nowStamp(), deleted: false });
      done.push([w, bill]);
    }
  }
  if (done.length) toast(done.length === 1 ? `หัก ${baht(done[0][1])} จาก ${done[0][0].payer} จ่ายบิล ${done[0][0].name} แล้ว` : `หักจ่ายบิลบัตรแล้ว ${done.length} รายการ`);
  return done.length;
}
// ตัวเลขของกระเป๋าแต่ละใบบนการ์ดหน้าแรก (เดือนนี้ = เดือนปัจจุบัน)
// mi/mx/dx/tr = รับ จ่าย จ่ายวันนี้ โอนเข้าสุทธิ, op = ยอดยกมา, pr = เงินต้น, add = เงินต้นที่ใส่เพิ่มเดือนนี้, rt/rm = กำไรดอกเบี้ยหักขาดทุน ทั้งหมด/เดือนนี้
function walletFigs(){
  const td = today(), mo = td.slice(0, 7);
  const m = new Map(walletList().map(w => [w.name, { kind: saveType(w), mi: 0, mx: 0, dx: 0, tr: 0, op: w.opening || 0, pr: w.opening || 0, add: 0, rt: 0, rm: 0 }]));
  planTx().forEach(t => {
    const now = t.date.startsWith(mo), p = m.get(t.wallet), a = t.amount;
    if (p && now) { if (t.type === T_INC) p.mi += a; if (t.type === T_EXP) { p.mx += a; if (t.date === td) p.dx += a; } }
    if (t.date > td && instOf(t)) return; // งวดผ่อนล่วงหน้า: นับเป็นรายจ่ายของเดือนเหมือนหน้าสรุป แต่ยังไม่กระทบยอดเงิน
    if (p && (isRet(t) || t.type === T_LOSS)) { const v = t.type === T_LOSS ? -a : a; p.rt += v; if (now) p.rm += v; return; }
    if (t.type === T_ADJ) { if (p && p.kind) { p.op += a; p.pr += a; } return; }
    moves(t).forEach(([n, v]) => { const o = m.get(n); if (!o) return; o.pr += v; if (now) { o.add += v; if (t.type === T_TRF) o.tr += v; } });
  });
  m.forEach(p => { for (const k in p) if (k !== 'kind') p[k] = Math.round(p[k] * 100) / 100; p.net = Math.round((p.mi - p.mx) * 100) / 100; });
  return m;
}
// ใครยืมไปเท่าไร คืนแล้วเท่าไร (skip = ไม่นับรายการที่กำลังแก้)
function loans(skip){
  const m = new Map();
  liveTx().forEach(t => { const bad = badOf(t), who = bad || t.cat; if ((!bad && !isLoan(t.type)) || t.id === skip) return;
    const o = m.get(who) || { name: who, lent: 0, back: 0, bad: 0, last: '', wallet: '' };
    if (bad) o.bad += t.amount; else if (t.type === T_LEND) { o.lent += t.amount; o.wallet = t.wallet; } else o.back += t.amount;
    if (t.date > o.last) o.last = t.date; m.set(who, o); });
  m.forEach(o => { o.left = Math.round((o.lent - o.back - o.bad) * 100) / 100; });
  return m;
}
// แก้หรือลบรายการให้ยืมแล้วยอดจะน้อยกว่าที่เขาคืนมาแล้วไหม: คืนข้อความเตือน ('' = ทำได้)  next = รายการหลังแก้ ไม่ใส่ = ลบ
function loanShort(old, next){
  if (!old || old.type !== T_LEND || old.deleted) return '';
  const o = loans(old.id).get(old.cat) || { left: 0, back: 0, bad: 0 }, same = next && next.type === T_LEND && next.cat === old.cat ? next.amount : 0;
  if (same >= old.amount || Math.round((o.left + same) * 100) >= 0) return '';
  if (o.bad) return old.cat + ' มียอดที่ไม่ได้คืน ' + baht(o.bad) + ' ยกเลิกยอดนั้นก่อน';
  return old.cat + ' คืนมาแล้ว ' + baht(o.back) + (next ? ' ยอดให้ยืมต้องไม่น้อยกว่าที่คืน' : ' ลบรายการได้คืนก่อน');
}
// ชื่อเดิมที่ต่างแค่ตัวพิมพ์เล็กใหญ่ (Max / max) = คนเดียวกัน
const samePerson = (name, skip) => { const m = loans(skip); return m.has(name) ? name : [...m.keys()].find(k => k.toLowerCase() === name.toLowerCase()) || name; };
const loanList = () => [...loans().values()].sort((a, b) => (b.left > 0) - (a.left > 0) || b.last.localeCompare(a.last));
const owing = () => loanList().filter(o => o.left > 0);
const sumLeft = ls => ls.reduce((a, o) => a + o.left, 0);
// ลำดับใหม่สุดก่อน ถ้าเวลาเท่ากันใช้ลำดับที่บันทึก (sort แบบ stable)
const txTime = t => t.time || s(t.createdAt).slice(11, 16);
const sortTx = arr => arr.reverse().sort((a,b) => (b.date+txTime(b)+b.createdAt).localeCompare(a.date+txTime(a)+a.createdAt));
// เวลาในชีตอาจมาเป็นเศษส่วนของวัน (ถ้ามีคนพิมพ์ในชีตเอง)
function toTime(v){ if (typeof v === 'number' && v < 1) { const m = Math.round(v * 1440); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); } const x = s(v).match(/^(\d{1,2}):(\d{2})/); return x ? pad(+x[1]) + ':' + x[2] : ''; }

/* ---------- UI: บันทึก ---------- */
// ไอคอนกระเป๋า: อันเดียวกันทุกที่ (การ์ดหน้าแรก หน้าบันทึก หน้ากระเป๋า) ตั้งที่ฟันเฟืองบนการ์ด ถ้าไม่ตั้งเดาจากประเภท
const walletIcon = w => cardCfg(w.id).icon || walletIconAuto(w);
const wicHtml = w => cardCfg(w.id).noIcon ? '' : `<i class="wic">${iconHtml(walletIcon(w))}</i>`; // ปิดไอคอนได้รายกระเป๋า
const walletIconAuto = w => { const t = s(w.type) + ' ' + s(w.name); return 'li:' + (/บัตร|เครดิต|card/i.test(t) ? 'credit-card' : /ธนาคาร|bank/i.test(t) ? 'landmark' : /ลงทุน|invest|投资/i.test(t) ? 'trending-up' : /ออม|sav/i.test(t) ? 'piggy-bank' : /เงินสด|cash/i.test(t) ? 'banknote' : 'wallet'); };
// แก้รายการของกระเป๋าที่ลบไปแล้ว: ให้กระเป๋านั้นยังอยู่ให้เลือก เงินจะได้ไม่ย้ายไปกระเป๋าอื่นเอง
function entryWallets(){
  const ws = walletList(), t = S.editing && S.tx.get(S.editing); if (!t) return ws;
  const names = [t.wallet, t.type === T_TRF ? t.toWallet : ''].filter((n, i, a) => n && a.indexOf(n) === i && !ws.some(w => w.name === n));
  return [...ws, ...names.map(n => [...S.wallets.values()].find(w => w.name === n) || { id: n, name: n, type: '' })];
}
function renderEntry(){
  document.querySelectorAll('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.type === (isMove(S.type) ? T_TRF : S.type)));
  const isTrf = isMove(S.type), loan = isLoan(S.type);
  $('catBlock').hidden = isTrf; $('trfBlock').hidden = !isTrf; $('walletChips').hidden = isTrf;
  if (!isTrf) {
    const cats = catList(S.type);
    $('cats').innerHTML = cats.map(c => `<button type="button" class="cat${c.name===S.cat?' on':''}" data-cat="${esc(c.name)}" style="${tint(c.color)};--fg:${inkOn(c.color||'#5a6390')}"><i>${catIcon(c.name, c.type)}</i><span>${esc(c.name)}</span></button>`).join('')
      + `<button type="button" class="cat add" data-mcat="1"><i>${iconHtml('li:pen-line')}</i><span>เพิ่ม/แก้หมวด</span></button>`;
  }
  const ws = entryWallets();
  if (!ws.some(w => w.name === S.wallet)) S.wallet = (ws[0]||{}).name || '';
  const wbtn = (w, attr, on) => `<button type="button" data-${attr}="${esc(w.name)}" class="${on?'on':''}">${wicHtml(w)}<span>${esc(w.name)}</span></button>`;
  $('walletChips').innerHTML = ws.map(w => `<button type="button" data-w="${esc(w.name)}" class="${w.name === S.wallet ? 'on' : ''}" aria-pressed="${w.name === S.wallet}">${wicHtml(w)}<span>${esc(w.name)}</span></button>`).join('');
  requestAnimationFrame(() => { const box = $('walletChips'), on = box.querySelector('.on'); if (on && (on.offsetLeft < box.scrollLeft || on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth - 14)) box.scrollLeft = on.offsetLeft < box.scrollLeft ? on.offsetLeft - 14 : Math.min(on.offsetLeft - 14, on.offsetLeft + on.offsetWidth - box.clientWidth + 14); }); // หลายกระเป๋า: ให้เห็นใบที่เลือกเสมอ (รอแปลภาษาเสร็จก่อนวัด)
  if (isTrf) {
    document.querySelectorAll('#trfSeg button').forEach(b => { const on = b.dataset.trf === S.type; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('personBlock').hidden = !loan; $('toBlock').hidden = loan;
    $('fromLbl').textContent = S.type === T_BACK ? 'เข้ากระเป๋า' : 'จากกระเป๋า';
    if (loan) renderPerson();
    if (!ws.some(w => w.name === S.toWallet) || S.toWallet === S.wallet) S.toWallet = (ws.find(w => w.name !== S.wallet)||{}).name || '';
    $('fromGrid').innerHTML = ws.map(w => wbtn(w, 'w', w.name === S.wallet)).join('');
    $('toWalletChips').innerHTML = ws.filter(w => w.name !== S.wallet).map(w => wbtn(w, 'tw', w.name === S.toWallet)).join('') + '<button type="button" class="wnew" data-neww="1">+ สร้างกระเป๋า</button>';
  }
  const editing = !!S.editing;
  $('editBar').hidden = !editing;
  $('editNote').textContent = editing && (S.tx.get(S.editing)||{}).status === ST_WAIT ? 'ตรวจยอดแล้วกด ✓ เพื่อยืนยัน' : 'กำลังแก้ไขรายการ';
  $('btnSave').setAttribute('aria-label', editing ? 'บันทึกการแก้ไข' : 'บันทึก');
  $('amtCat').innerHTML = loan ? loanLbl() : isTrf ? esc(S.toWallet ? S.wallet + ' → ' + S.toWallet : S.wallet) : S.cat ? `<i style="${tint(catColor(S.cat, S.type))}">${catIcon(S.cat, S.type)}</i>` + esc(S.cat) : 'เลือกหมวด';
  $('pad').dataset.type = isTrf ? T_TRF : S.type;
  const d = $('date').value || today(), tm = $('time').value;
  $('dateLbl').textContent = (d === today() ? 'วันนี้' : dm(+d.slice(8), +d.slice(5,7))) + (tm ? ' ' + tm : '');
  updateAmt();
}
// ให้ยืม / ได้คืน: ชื่อคนพิมพ์เองหรือแตะจากคนที่เคยยืม
const loanLbl = () => { const p = `<span data-raw>${esc(S.person || '…')}</span>`, w = esc(S.wallet); return S.type === T_LEND ? w + ' → ' + p : p + ' → ' + w; };
function renderPerson(){
  const back = S.type === T_BACK, ls = [...loans(S.editing).values()].filter(o => !back || o.left > 0).sort((a, b) => b.last.localeCompare(a.last));
  $('personLbl').textContent = back ? 'ใครคืน' : 'ให้ใครยืม';
  $('person').hidden = back; if ($('person').value !== S.person) $('person').value = S.person;
  $('personChips').innerHTML = ls.map(o => `<button type="button" data-person="${esc(o.name)}" class="${o.name === S.person ? 'on' : ''}" aria-pressed="${o.name === S.person}"><span data-raw>${esc(o.name)}</span>${o.left > 0 ? ` <small>ค้าง ${esc(baht(o.left))}</small>` : ''}</button>`).join('')
    || (back ? '<p class="muted small">ยังไม่มีใครค้างเงิน กด “ให้ยืม” เพื่อบันทึกก่อน</p>' : '');
}
// แป้นตัวเลขในแอป: บวกลบได้ เช่น 120+35-10
function updateAmt(){
  const v = $('amount').value, n = parseAmount(v.replace(/[+\-]$/, ''));
  $('amtEq').textContent = /\d[+\-]\d/.test(v) && isFinite(n) ? '= ' + baht(n) : '';
}
function pressKey(k){
  const el = $('amount'); let v = el.value.replace(/[^\d.+\-]/g, ''); const last = v.split(/[+\-]/).pop();
  if (k === 'back') v = v.slice(0, -1);
  else if (k === 'clear') v = '';
  else if (k === '+' || k === '-') { if (!v || v === '.') return; v = v.replace(/[+\-.]$/, '') + k; }
  else if (k === '.') { if (last.includes('.')) return; v += last ? '.' : '0.'; }
  else { if (/\.\d\d$/.test(last) || last.replace('.', '').length >= 9) return; if (last === '0') v = v.slice(0, -1); v += k; }
  el.value = v; updateAmt();
}
function itemHtml(t, pend){
  const isTrf = t.type === T_TRF, isAdj = t.type === T_ADJ, loan = isLoan(t.type) || isBor(t.type), loss = t.type === T_LOSS;
  const title = loan ? '' : isTrf ? `โอน ${t.wallet} → ${t.toWallet}` : isAdj ? 'ปรับยอด' : loss ? 'ขาดทุน' : t.cat || '(ไม่มีหมวด)';
  const color = loan ? '#6b4fd8' : isTrf ? '#2aa7ad' : isAdj ? '#5a6390' : loss ? '#8b2be2' : catColor(t.cat, t.type);
  const sign = t.type === T_INC || (isAdj && t.amount > 0) ? 'inc' : isTrf || loan ? '' : 'exp';
  const amt = isAdj ? baht(t.amount) : (t.type === T_INC ? '+' : t.type === T_EXP || loss ? '−' : '') + '฿' + nf.format(t.amount);
  const ins = instOf(t), sub = [isTrf || isAdj ? '' : t.wallet, t.note, isAdj ? t.wallet : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="item" data-tx="${esc(t.id)}"><i class="ic" style="${tint(color)}">${loan?iconHtml(t.type===T_LEND||t.type===T_BOR?'li:hand-coins':'li:undo-2'):isTrf?'⇄':isAdj?'±':loss?iconHtml('li:trending-down'):catIcon(t.cat, t.type)}</i><span class="mid${isTrf ? ' trfn' : ''}"><b>${loan ? `${t.type} · <span data-raw>${esc(t.cat)}</span>` : esc(title)}${pend.has(t.id)?'<span class="pend">รอซิงค์</span>':''}</b><small>${esc(sub)}</small>${ins ? `<small class="instag"><em><span>ผ่อน งวดที่</span> ${ins.k}/${ins.n}</em>${t.date > today() ? '<i>ล่วงหน้า</i>' : ''}</small>` : ''}</span><span class="amt ${sign}">${esc(amt)}</span></button>`;
}
function resetForm(){
  S.editing = null; $('amount').value = ''; $('note').value = ''; $('date').value = today(); $('time').value = ''; S.cat = ''; S.person = ''; updateAmt();
}
function startEdit(id){
  const t = S.tx.get(id); if (!t) return;
  if (t.type === T_ADJ) { askDeleteAdj(t); return; }
  if (t.type === T_LOSS) return retDialog(t.wallet, t);
  if (instOf(t)) return instDialog(instOf(t).id);
  if (isBor(t.type)) return borDialog(t.type, t.cat, t);
  if (badOf(t)) return badUndoDialog(badOf(t), t);
  if ($('dlg').open) $('dlg').close();
  S.editing = id; S.type = t.type; S.cat = isLoan(t.type) ? '' : t.cat; S.person = isLoan(t.type) ? t.cat : ''; S.wallet = t.wallet; S.toWallet = t.toWallet;
  $('amount').value = String(t.amount); $('note').value = t.note; $('date').value = t.date; $('time').value = t.time || '';
  openEntry(); renderEntry();
}
// เปิดหน้าบันทึก (จากปุ่ม + หรือแตะรายการเพื่อแก้) แล้วกลับไปหน้าเดิมเมื่อบันทึกเสร็จ
function openEntry(){
  if (S.view !== 'entry') { S.backTo = S.view === 'shared' ? 'wallets' : S.view; S.backY = S.view === 'summary' ? window.scrollY : 0; } // หน้าสรุป: กลับมาตรงรายการที่แตะ
  S.entryGen = (S.entryGen || 0) + 1;
  showView('entry'); window.scrollTo(0,0);
}
function closeEntry(){ showView(S.backTo || 'home'); window.scrollTo(0, S.backY || 0); }
let savingEntry = false;
async function saveEntry(){
  if (savingEntry) return; savingEntry = true;
  try { await saveEntry_(); } finally { savingEntry = false; }
}
// จดเองแล้วตรงกับรอบของรายการประจำหรือค่างวดที่ยังไม่ได้จ่าย: หารอบที่ใกล้วันที่จดที่สุด จะได้นับเป็นรอบนั้น ไม่ขึ้นให้จ่ายซ้ำ
// ตรง = ประเภทและหมวดเดียวกัน (โอน = กระเป๋าต้นทางปลายทางเดียวกัน) และชื่อรายการอยู่ในโน้ต หรือยอดต่างกันไม่เกิน 10%
function dueMatch(t){
  if (![T_EXP, T_INC, T_TRF].includes(t.type)) return null;
  const note = s(t.note).trim().toLowerCase(), far = (x, y) => Math.abs(Date.parse(x) - Date.parse(y)) / 864e5; let best = null;
  [...S.rec.values()].forEach(rc => {
    if (rc.off || rc.type !== t.type || (t.type === T_TRF ? rc.wallet !== t.wallet || rc.toWallet !== t.toWallet : rc.cat !== t.cat)) return;
    const name = s(rc.name).trim().toLowerCase(), named = !!name && note.includes(name); if (!named && Math.abs(rc.amount - t.amount) > rc.amount * .1) return;
    const cyc = rc.unit === 'วัน' ? rc.every : rc.unit === 'สัปดาห์' ? rc.every * 7 : 30, near = Math.min(15, Math.floor(cyc / 2)); // ไม่เกินครึ่งรอบ จะได้ไม่ไปตรงกับรอบอื่น
    for (let k = 0; k < 5000; k++) { const d = occ(rc, k); if (!inRange(rc, k, d)) break; const n = far(d, t.date); if (n > near) { if (d > t.date) break; continue; }
      const old = occTx(rc, d); if (old && (old.deleted || txPaid(old))) continue;
      if (!best || named > best.named || (named === best.named && n < best.n)) best = { rc, d, n, named, old }; }
  });
  return best;
}
// หน้าต่างถาม 2 ทาง: คืน 'yes' / 'no' ปิดไปเฉยๆ = ''
function askTwo(html, no, yes){
  return new Promise(done => { const d = document.createElement('dialog'); d.className = 'ask';
    d.innerHTML = `<form method="dialog">${html}<div class="dact"><button class="btn" value="no">${no}</button><button class="btn primary" value="yes">${yes}</button></div></form>`;
    d.addEventListener('close', () => { d.remove(); done(d.returnValue); }); document.body.append(d); d.showModal(); });
}
async function saveEntry_(){
  const gen = S.entryGen;
  const amount = parseAmount($('amount').value.replace(/[+\-]$/, ''));
  if (!(amount > 0)) { toast('ใส่จำนวนเงินก่อน'); $('amount').focus(); return; }
  const loan = isLoan(S.type), person = loan ? samePerson(S.person.replace(/\s+/g, ' ').trim(), S.editing) : '';
  if (!isMove(S.type) && !S.cat) { toast('เลือกหมวดก่อน'); return; }
  if (!S.wallet) { toast('ยังไม่มีกระเป๋า เพิ่มที่แท็บกระเป๋า'); return; }
  if (S.type === T_TRF && (!S.toWallet || S.toWallet === S.wallet)) { toast('เลือกกระเป๋าปลายทาง'); return; }
  if (loan && !person) { toast(S.type === T_BACK ? 'เลือกคนที่คืนเงิน' : 'ใส่ชื่อคนที่ยืม'); return; }
  if (S.type === T_BACK) { const left = (loans(S.editing).get(person) || { left: 0 }).left;
    if (amount > left) { toast(left > 0 ? 'ค้างอยู่ ' + baht(left) + ' ส่วนที่เกินให้บันทึกเป็นรายรับ' : 'คนนี้ไม่มียอดค้าง', true); return; } }
  const base = S.editing ? { ...S.tx.get(S.editing) } : { id: uid(), createdAt: nowStamp(), status: 'บันทึกแล้ว', recId: '', deleted: false };
  Object.assign(base, { status: ST_OK, date: $('date').value || today(), type: S.type, amount, cat: loan ? person : S.type === T_TRF ? '' : S.cat,
    wallet: S.wallet, toWallet: S.type === T_TRF ? S.toWallet : '', note: $('note').value.trim(), time: $('time').value || (S.editing ? base.time || '' : nowStamp().slice(11, 16)), updatedAt: nowStamp() });
  const short = S.editing && loanShort(S.tx.get(S.editing), base); if (short) { toast(short, true); return; }
  const was = !!S.editing && S.tx.get(S.editing).status !== ST_WAIT, hit = S.editing ? null : dueMatch(base);
  if (hit) {
    const v = await askTwo(`<h3>${base.type === T_INC ? 'รายรับประจำรอบนี้ใช่ไหม' : base.type === T_TRF ? 'โอนประจำรอบนี้ใช่ไหม' : 'จ่ายรอบนี้ใช่ไหม'}</h3><p><b data-raw>${esc(hit.rc.name)}</b> · <span data-raw>${esc(dayLabel(hit.d))}</span></p><p>ถ้าใช่ จะนับเป็นรอบนี้เลย แอปไม่บันทึกหรือเตือนซ้ำ</p>`, 'ไม่ใช่ แยกกัน', 'ใช่');
    if (!v) return; // ปิดไปเฉยๆ: กลับไปหน้าบันทึก ยังไม่บันทึก
    if (v === 'yes') { const cur = occTx(hit.rc, hit.d); if (!txPaid(cur)) Object.assign(base, { id: occId(hit.rc, hit.d), recId: hit.rc.id, createdAt: (cur && cur.createdAt) || base.createdAt, note: base.note || hit.rc.note || hit.rc.name }); }
  }
  await saveObj('tx', base);
  if (base.recId && !S.editing) { const rc = S.rec.get(base.recId), nx = rc && nextOcc(rc, today()); if (rc && nx !== rc.next) await saveObj('rec', { ...rc, next: nx }); }
  if (!isMove(base.type) && base.note && (S.quickNote || !S.editing)) qRemember(base.note, base.type, base.cat);
  S.quickNote = ''; $('quickHint').hidden = true;
  resetForm(); renderAll(); if (S.view === 'entry' && S.entryGen === gen) closeEntry();
  const bw = base.type === T_EXP ? budgetWarn(base.cat, base.date.slice(0,7)) : '';
  toast((was ? 'แก้ไขแล้ว' : 'บันทึกแล้ว ' + baht(amount)) + (bw ? ' · ' + bw : ''), !!bw);
}
/* ---------- บันทึกด่วน: พิมพ์หรือพูดเป็นประโยค ----------
   แบบฟรี (ทำในเครื่อง ไม่ต้องมีเน็ต): แยกจำนวนเงิน หมวด กระเป๋า วันที่ จากคำในประโยค และจำคำที่เคยใช้กับหมวดไว้
   แบบ Gemini (ไม่บังคับ): ใช้ key ของผู้ใช้เอง เก็บในเครื่องเท่านั้น */
const QK = [
  [/ข้าว|ไข่(?!มุก)|สเต็ก|สลัด|เค้ก|ครัวซองต์|แซนด์วิช|พิซซ่า|steak|salad|cake|croissant|sandwich|pizza|bread|ก๋วยเตี๋ยว|ป๊อปคอร์น|ขนมปัง|ผลไม้|หมูปิ้ง|ไก่ย่าง|โรตี|ส้มตำ|กะเพรา|ผัด|ต้ม|แกง|ขนม|บุฟเฟ่|ชาบู|หมูกระทะ|ปิ้งย่าง|ซูชิ|ราเมง|พิซซ่า|เบอร์เกอร์|kfc|mk|อาหาร|กับข้าว|มื้อ|มื้อเช้า|มื้อเที่ยง|มื้อเย็น|อาหารเช้า|อาหารเย็น|ไก่ทอด|โจ๊ก|ข้าวมันไก่|ก๋วยจั๊บ|สุกี้|food|meal|lunch|dinner|breakfast|rice|noodle|pizza|burger|sushi|ramen|snack|吃|饭|餐|面|早餐|午饭|午餐|晚饭|晚餐|小吃|火锅|外卖/i, /อาหาร|food/i],
  [/กาแฟ|ชานม|ชาไทย|ชาเขียว|ชาเย็น|ชามะนาว|ไข่มุก|โค้ก|เป๊ปซี่|สไปรท์|น้ำอัดลม|น้ำส้ม|น้ำแข็ง|โกโก้|มัทฉะ|ชา|coke|pepsi|น้ำดื่ม|น้ำเปล่า|โกโก้|สตาร์บัค|starbucks|amazon|อเมซอน|นม|น้ำปั่น|เบียร์|โซดา|coffee|\btea\b|latte|milk|juice|beer|drink|water|soda|咖啡|奶茶|茶|饮料|啤酒|水|果汁/i, /เครื่องดื่ม|อาหาร|drink|food/i],
  [/bts|mrt|รถไฟ|grab|แกร็บ|bolt|taxi|แท็กซี่|วิน|มอไซ|รถเมล์|เรือ|ทางด่วน|ที่จอด|น้ำมัน|เติมน้ำมัน|ค่ารถ|เดินทาง|ตั๋ว|bus|train|fuel|gas|petrol|parking|toll|ticket|fare|uber|metro|subway|打车|出租车|地铁|公交|火车|油|加油|停车|车费|机票|交通/i, /เดินทาง|น้ำมัน|transport|travel/i],
  [/ค่าไฟ|ค่าน้ำ|บิล|ค่าเน็ต|อินเทอร์เน็ต|ค่าโทร|ทรู|เอไอเอส|ais|dtac|electric|electricity|water bill|internet|wifi|phone bill|bill|电费|水费|网费|话费|账单/i, /บิล|ค่าน้ำ|เน็ต|bill|utilit/i],
  [/ค่าเช่า|ค่าห้อง|คอนโด|หอ|ที่พัก|โรงแรม|rent|hotel|condo|apartment|房租|租金|酒店|住宿/i, /ที่พัก|เช่า|hous|rent/i],
  [/(?<!น้ำ)ยา(?!สีฟัน|สระ)|หมอ|โรงพยาบาล|คลินิก|ทำฟัน|ตรวจ|วิตามิน|doctor|hospital|clinic|medicine|pharmacy|dentist|药|医院|看病|诊所|牙医/i, /สุขภาพ|รักษา|health/i],
  [/หนัง(?!สือ)|ดูหนัง|ป๊อปคอร์น|ฟิตเนส|ยิม|คาราโอเกะ|คอนเสิร์ต|netflix|spotify|youtube|เกม|steam|movie|cinema|game|concert|电影|游戏|演唱会|娱乐/i, /บันเทิง|เกม|entertain|fun/i],
  [/สบู่|แชมพู|น้ำยา|ยาสีฟัน|shampoo|ผงซักฟอก|ทิชชู่|ของใช้|เซเว่น|7-11|7-eleven|seven eleven|โลตัส|lotus|แฟมิลี่มาร์ท|family\s?mart|tops|ท็อปส์|บิ๊กซี|แม็คโคร|soap|tissue|toothpaste|detergent|grocer|supermarket|超市|日用品|纸巾|牙膏/i, /ของใช้|ช้อป|household|shop/i],
  [/ช้อป|ซื้อของ|เสื้อ|กางเกง|รองเท้า|กระเป๋า|shopee|lazada|ช้อปปี้|ลาซาด้า|shopping|clothes|shirt|shoes|bag|衣服|鞋|购物|网购|淘宝/i, /ช้อป|เสื้อ|shop/i],
  [/ทำบุญ|บริจาค|ใส่ซอง|ซองงาน|ให้แม่|ให้พ่อ|donat|gift|charity|temple|红包|捐|礼物/i, /ทำบุญ|ครอบครัว|ให้|donat|gift|famil/i],
  [/เรียน|หนังสือ|คอร์ส|ค่าเทอม|course|tuition|book|school|学费|书|课程/i, /การศึกษา|เรียน|educat|study/i],
  [/เงินเดือน|ค่าจ้าง|salary|wage|paycheck|工资|薪水/i, /เงินเดือน|salary/i],
  [/โบนัส|bonus|奖金/i, /โบนัส|bonus/i],
  [/ขายได้|ขายของ|ฟรีแลนซ์|งานเสริม|รายได้เสริม|freelance|side job|sold|兼职|副业|卖/i, /เสริม|side/i],
  [/ปันผล|ดอกเบี้ย|dividend|interest|利息|分红/i, /ปันผล|ดอกเบี้ย|interest|dividend/i],
  [/คืนเงิน|ได้คืน|เงินคืน|refund|cashback|退款|返现/i, /คืน|refund/i]
];
const INC_RE = /เงินเดือน|รายรับ|ได้เงิน|รับเงิน|ขาย\S*ได้|เก็บเงิน\S*ได้|เก็บได้|เงินตก|ถูกหวย|ถูกรางวัล|ถูกลอตเตอรี่|ได้รางวัล|ได้รับ|ได้มา|ได้ทิป|ค่าคอม|คอมมิชชั่น|แม่ให้|พ่อให้|\S+ให้มา|ให้เงินมา|มีคนให้|คนโอนมา|โอนมาให้|เข้าบัญชี|ยืมคืน|คืนมา|found|won|prize|lottery|got paid|got a tip|gift from|捡到|中奖|收到|红包收入|โบนัส|ขายได้|ปันผล|ดอกเบี้ย|ได้คืน|\S+คืนเงิน|เงินคืน|ค่าจ้าง|รายได้|salary|income|wage|bonus|dividend|interest|refund|cashback|received|earned|sold|收入|工资|薪水|奖金|利息|分红|退款|收到|赚/i;
const qLearn = () => { try { return JSON.parse(localStorage.getItem('qlearn:' + curBookId()) || '{}'); } catch { return {}; } };
function qRemember(note, type, cat){
  const k = s(note).toLowerCase().replace(/\s+/g, ' ').trim(); if (!k || !cat || k.length > 40) return;
  const m = qLearn(); m[k] = type + '|' + cat; const ks = Object.keys(m); if (ks.length > 400) delete m[ks[0]];
  localStorage.setItem('qlearn:' + curBookId(), JSON.stringify(m));
}
const TH_D = { 'ศูนย์': 0, 'หนึ่ง': 1, 'เอ็ด': 1, 'สอง': 2, 'ยี่': 2, 'สาม': 3, 'สี่': 4, 'ห้า': 5, 'หก': 6, 'เจ็ด': 7, 'แปด': 8, 'เก้า': 9 };
const TH_M = { 'สิบ': 10, 'ร้อย': 100, 'พัน': 1e3, 'หมื่น': 1e4, 'แสน': 1e5, 'ล้าน': 1e6 };
const TH_NUM = new RegExp('(?:' + [...Object.keys(TH_D), ...Object.keys(TH_M)].sort((a, b) => b.length - a.length).join('|') + ')+', 'g');
// คำบอกจำนวนแบบไทย เช่น ห้าร้อยบาท สองพันห้า แปลงเป็นตัวเลข (ไม่แตะ "สองชาม")
function thaiWordsToNum(t){
  return t.replace(TH_NUM, (w, at, all) => {
    const hasMul = Object.keys(TH_M).some(k => w.includes(k)), baht = /^\s*บาท/.test(all.slice(at + w.length));
    if (!hasMul && !baht) return w;
    let total = 0, cur = 0, last = 0, i = 0, tailDigit = false;
    while (i < w.length) { const d = Object.keys(TH_D).find(k => w.startsWith(k, i)), m = !d && Object.keys(TH_M).find(k => w.startsWith(k, i));
      if (d) { cur = TH_D[d]; i += d.length; tailDigit = true; }
      else if (m) { const v = TH_M[m]; total = v === 1e6 ? (total + (cur || 1)) * v : total + (cur || 1) * v; last = v; cur = 0; i += m.length; tailDigit = false; }
      else break; }
    if (cur) total += tailDigit && last >= 1000 ? cur * last / 10 : cur; // "สองพันห้า" = 2500
    return ' ' + total + ' ';
  });
}
function parseQuick(text){
  let t = thaiWordsToNum(s(text).replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c))).replace(/\s+/g, ' ').trim(); const low = t.toLowerCase();
  const out = { type: '', amount: 0, cat: '', wallet: '', toWallet: '', date: '', time: '', note: '' };
  let rest = t;
  const cut = re => { rest = rest.replace(re, ' '); };
  // วันที่
  const dd = n => { const x = new Date(); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); };
  const D2 = /เมื่อวานซืน|day before yesterday|前天/i, D1 = /เมื่อวาน|yesterday|昨天/i, DP = /พรุ่งนี้|tomorrow|明天/i, D0 = /วันนี้|today|今天/i;
  if (D2.test(t)) { out.date = dd(-2); cut(D2); } else if (D1.test(t)) { out.date = dd(-1); cut(D1); }
  else if (DP.test(t)) { out.date = dd(1); cut(DP); } else if (D0.test(t)) cut(D0);
  const tm = rest.match(/(?:^|\s)(\d{1,2})[:.](\d{2})\s*(?:น\.?|นาฬิกา)?(?=\s|$)/);
  if (tm && +tm[1] < 24 && +tm[2] < 60) { out.time = pad(+tm[1]) + ':' + tm[2]; cut(tm[0]); }
  // จำนวนเงิน
  const am = rest.replace(/(\d),(\d{3})/g, '$1$2').match(/(\d+(?:\.\d+)?)\s*(k|K|พัน|หมื่น|แสน|千|万)?\s*(?:บาท|฿|บ\.|baht|thb|块|元|铢)?/i);
  if (am) { let v = parseFloat(am[1]); v *= { k: 1e3, K: 1e3, 'พัน': 1e3, 'หมื่น': 1e4, 'แสน': 1e5, '千': 1e3, '万': 1e4 }[am[2]] || 1; out.amount = Math.round(v * 100) / 100;
    rest = rest.replace(/(\d),(\d{3})/g, '$1$2').replace(am[0], ' '); }
  rest = rest.replace(/บาท|฿|\bbaht\b|\bthb\b|块|元|铢/gi, ' ');
  // กระเป๋า
  const ws = walletList().slice().sort((a, b) => b.name.length - a.name.length);
  const found = [];
  ws.forEach(w => { for (const nm of [w.name, I18.T(w.name)]) { const i = rest.toLowerCase().indexOf(nm.toLowerCase()); if (nm && i >= 0) { found.push([i, w.name]); rest = rest.slice(0, i) + ' ' + rest.slice(i + nm.length); break; } } });
  if (!found.length) { const alias = [[/เงินสด|สด|\bcash\b|现金/i, x => /สด/.test(x.name) || x.type === 'เงินสด'], [/บัตร|เครดิต|รูด|\bcard\b|credit|信用卡|刷卡/i, x => /บัตร|เครดิต/.test(x.name + x.type)], [/ธนาคาร|โอนจ่าย|สแกน|แอป|พร้อมเพย์|scb|kbank|กสิกร|ไทยพาณิชย์|กรุงเทพ|กรุงไทย|กรุงศรี|ออมสิน|ttb|\bbank\b|qr|银行|转账|扫码/i, x => /ธนาคาร|บัญชี/.test(x.name + x.type)]];
    for (const [re, fn] of alias) { const m = rest.match(re); const w = m && ws.find(fn); if (w) { found.push([m.index, w.name]); cut(new RegExp(re.source, 'gi')); break; } } }
  found.sort((a, b) => a[0] - b[0]);
  // ฝากเงิน = เงินสด → ธนาคาร  ถอนเงิน = ธนาคาร → เงินสด
  const DEP = /ฝากเงิน|ฝาก(?!ซื้อ|ของ)|เอาเงินเข้า|deposit|存钱|存入|存款/i, WDR = /ถอนเงิน|ถอน|กดเงิน|กดตังค์|กดเอทีเอ็ม|withdraw|\batm\b|取钱|取款|提现/i;
  const isCash = w => /สด/.test(w.name) || w.type === 'เงินสด', isBank = w => /ธนาคาร|บัญชี/.test(w.name + w.type);
  // "จ่ายบิลบัตรเครดิต 3000" = โอนจากธนาคารเข้าบัตร ไม่ใช่รายจ่าย (ของที่ซื้อจดไปแล้ว)
  const cards = ws.filter(isCard), payCard = cards.find(w => found.some(x => x[1] === w.name)) || cards[0], names = cards.flatMap(w => [w.name, I18.T(w.name)]).concat('บัตรเครดิต', 'credit card', '信用卡').map(x => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const bare = rest.replace(/จ่าย|ชำระ|บัตร|เครดิต|แล้ว|\bpay\b|\bpaid\b|credit|card|还|付/gi, '').trim();
  if (payCard && (new RegExp('(?:ค่า|บิล|หนี้|ยอด|ชำระ|\\bpay off|\\brepay|还)\\s*(?:' + names + ')(?!\\s*รายปี)|(?:บิล|หนี้|ค่า|ยอด)บัตร(?=\\s|\\d|$)|(?:' + names + ')\\s*bill|card bill', 'i').test(low) || (!bare && new RegExp('(?:จ่าย|\\bpay|付)\\s*(?:' + names + ')', 'i').test(low)))) {
    const from = found.map(x => x[1]).find(n => !cards.some(w => w.name === n));
    out.type = T_TRF; out.wallet = from || payFrom(payCard); out.toWallet = payCard.name; rest = 'จ่ายบิลบัตร';
  }
  else if (/โอน|transfer|move|转/i.test(low) && found.length >= 2) { out.type = T_TRF; out.wallet = found[0][1]; out.toWallet = found[1][1]; cut(/โอน|ไป|เข้า|จาก|transfer|move|\bto\b|\bfrom\b|转账|转到|转|到|从/gi); }
  else if (DEP.test(low) || WDR.test(low)) {
    const named = found.map(x => ws.find(w => w.name === x[1])).filter(Boolean);
    const cash = named.find(isCash) || ws.find(isCash), bank = named.find(w => !isCash(w)) || ws.find(isBank);
    out.type = T_TRF; const dep = DEP.test(low);
    out.wallet = ((dep ? cash : bank) || {}).name || ''; out.toWallet = ((dep ? bank : cash) || {}).name || '';
  }
  else if (found.length) out.wallet = found[0][1];
  rest = rest.replace(/\s+/g, ' ').trim(); for (let k = 0; k < 4; k++) rest = rest.replace(/\s*(จ่ายด้วย|จ่าย|ด้วย|ใช้|โดย|ใน|ที่|เข้า|จาก|ไป|ผ่าน|โอน|สแกน|รูด|แอป|app|pay|paid|by|with|in|into|to|from|用|付|在|到)$/i, '').trim(); rest = rest.replace(/^(จ่าย|ซื้อ|ค่า)\s/, m => m).trim();
  out.note = rest;
  if (out.type !== T_TRF) {
    // หมวด: คำที่เคยใช้ > ชื่อหมวดในประโยค > คำที่รู้จัก
    const L = qLearn(), key = rest.toLowerCase();
    const hit = L[key] || Object.entries(L).filter(([k]) => k.length >= 2 && key.includes(k)).sort((a, b) => b[0].length - a[0].length).map(x => x[1])[0];
    if (hit) { const [ty, c] = hit.split('|'); if (catOf(c, ty)) { out.type = ty; out.cat = c; } }
    if (!out.cat) { const cs = [...S.cats.values()].filter(c => !c.hidden && c.type !== T_GRP).sort((a, b) => b.name.length - a.name.length);
      const c = cs.find(c => [c.name, I18.T(c.name)].some(n => n.length >= 2 && low.includes(n.toLowerCase()))); if (c) { out.type = c.type; out.cat = c.name; } }
    if (!out.cat) for (const [re, cre] of QK) { if (!re.test(low)) continue;
      const ty = INC_RE.test(low) ? T_INC : T_EXP; let c = null; for (const alt of cre.source.split('|')) { const ar = new RegExp(alt, 'i'); c = catList(ty).find(c => ar.test(c.name) || ar.test(I18.T(c.name))); if (c) break; } // ตามลำดับคำที่ให้ไว้ เช่น กาแฟ ไปหมวดเครื่องดื่มก่อนอาหาร
      if (c) { out.type = ty; out.cat = c.name; break; } }
    if (!out.type) out.type = INC_RE.test(low) ? T_INC : T_EXP;
    if (!out.cat) { const o = catList(out.type).find(c => /อื่น|other|其他/i.test(c.name)); if (o) out.cat = o.name; }
  }
  return out;
}
function applyQuick(q, src){
  if (q.type) { S.type = q.type; }
  if (isLoan(q.type)) { S.person = q.person || ''; if (q.wallet) S.wallet = q.wallet; }
  else if (q.type === T_TRF) { if (q.wallet) S.wallet = q.wallet; if (q.toWallet) S.toWallet = q.toWallet; }
  else { if (q.cat) S.cat = q.cat; if (q.wallet) S.wallet = q.wallet; }
  if (q.amount) $('amount').value = String(q.amount);
  if (q.note) $('note').value = q.note;
  if (S.editing) { if (q.date) $('date').value = q.date; if (q.time) $('time').value = q.time; }
  else { $('date').value = q.date || today(); $('time').value = q.time || ''; }
  S.quickNote = q.note || '';
  renderEntry(); updateAmt();
  const miss = [!q.amount && 'จำนวนเงิน', !isMove(q.type) && !q.cat && 'หมวด', isLoan(q.type) && !q.person && 'ชื่อคน'].filter(Boolean);
  const h = $('quickHint'); h.hidden = false;
  h.textContent = (src === 'ai' ? 'Gemini กรอกให้แล้ว' : 'กรอกให้แล้ว') + (miss.length ? ' · ยังขาด ' + miss.join(' และ ') : ' ตรวจดูแล้วกด ✓ เพื่อบันทึก');
  h.className = 'quickhint' + (miss.length ? ' warn' : '');
}
// ปุ่มกล้อง: ถ่ายรูปหรือเลือกรูปสลิป แล้วอ่านตัวหนังสือในเครื่องด้วย Tesseract (ไม่ใช้ AI ไม่อัปโหลดรูป)
// ตัวอ่านและไฟล์ภาษาไทย/อังกฤษ (~8 MB) โหลดครั้งแรกครั้งเดียว แล้วเก็บไว้ในเครื่อง ใช้ตอนไม่มีเน็ตได้
const OCR_DIR = 'vendor/tesseract/';
let ocrWorker = null, ocrIdle = 0, ocrBusy = false;
function loadScript(src){ return new Promise((ok, no) => { if (window.Tesseract) return ok(); const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => no(new Error('load ' + src)); document.head.appendChild(el); }); }
async function ocrGet(progress){
  clearTimeout(ocrIdle);
  if (ocrWorker) return ocrWorker;
  await loadScript(OCR_DIR + 'tesseract.min.js');
  const base = new URL(OCR_DIR, location.href).href;
  ocrWorker = await Tesseract.createWorker(['tha', 'eng'], 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang', workerBlobURL: false,
    logger: m => { if (m && typeof m.progress === 'number') progress(m.status, m.progress); } });
  return ocrWorker;
}
function ocrRelease(){ clearTimeout(ocrIdle); ocrIdle = setTimeout(() => { if (ocrWorker && !ocrBusy) { ocrWorker.terminate(); ocrWorker = null; } }, 90000); }
// ย่อรูปและทำเป็นขาวดำ ให้อ่านเร็วและแม่นขึ้น
async function ocrPrep(file){
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const img = bmp || await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); });
  const w0 = img.width, h0 = img.height, k = Math.min(1, 2000 / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data; let lo = 255, hi = 0;
  for (let i = 0; i < px.length; i += 4) { const y = px[i] * .299 + px[i + 1] * .587 + px[i + 2] * .114; px[i] = y; if (y < lo) lo = y; if (y > hi) hi = y; }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < px.length; i += 4) { const y = Math.max(0, Math.min(255, (px[i] - lo) * 255 / span)); px[i] = px[i + 1] = px[i + 2] = y; }
  g.putImageData(d, 0, 0); return c;
}
// Tesseract ใส่ช่องว่างระหว่างตัวอักษรไทย ตัดออก (คงช่องว่างระหว่างคำกับตัวเลข)
const ocrTidy = t => s(t).normalize('NFC').replace(/\u0E4D\u0E32/g, '\u0E33').replace(/([฀-๿]) (?=[฀-๿])/g, '$1').replace(/(^|[^ก-ฮ])น้า(?=[ก-ฮเ-ไ])/g, '$1น้ำ').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
// สร้างช่องเลือกรูปตอนกดปุ่มเท่านั้น และลบทิ้งหลังใช้ หน้าเว็บจึงไม่มีอะไรเกี่ยวกับกล้องค้างอยู่ตอนเปิดแอป
function scanStart(){
  if (ocrBusy) return;
  const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.hidden = true;
  f.onchange = () => { const file = f.files && f.files[0]; f.remove(); scanFile(file); };
  f.addEventListener('cancel', () => f.remove());
  document.body.appendChild(f); f.click();
}
async function scanFile(file){
  if (!file) return; ocrBusy = true; $('btnScan').classList.add('rec');
  const first = !(await kv.get('ocrReady'));
  micHint(first ? 'กำลังโหลดตัวอ่านสลิปครั้งแรก (ประมาณ 8 MB) ครั้งต่อไปจะเร็วขึ้น…' : 'กำลังอ่านสลิป…');
  try {
    const w = await ocrGet((st, p) => { const pc = Math.round(p * 100); micHint((/recogniz/i.test(st) ? 'กำลังอ่านสลิป… ' : first ? 'กำลังโหลดตัวอ่านสลิปครั้งแรก… ' : 'กำลังเตรียม… ') + pc + '%'); });
    const cv = await ocrPrep(file);
    const { data } = await w.recognize(cv);
    await kv.set('ocrReady', 1);
    const text = ocrTidy(data && data.text);
    if (!text || !/\d/.test(text)) { micHint('อ่านตัวเลขในรูปไม่ได้ ลองถ่ายให้ตรง ชัด และมีแสงพอ', true); return; }
    const q = $('quick'); q.value = text; q.dispatchEvent(new Event('input')); $('quickHint').hidden = true;
    runQuick();
  } catch (e) {
    console.warn(e); micHint(navigator.onLine ? 'อ่านสลิปไม่ได้ ' + errText(e) : 'ครั้งแรกต้องใช้เน็ตเพื่อโหลดตัวอ่านสลิป', true);
    if (ocrWorker) { try { ocrWorker.terminate(); } catch {} ocrWorker = null; }
  } finally { ocrBusy = false; $('btnScan').classList.remove('rec'); ocrRelease(); }
}
// "ให้แม่ยืม 3000" = ให้ยืม, "แม่คืน 500" = ได้คืน (เฉพาะคนที่ยังค้างอยู่)
function loanQuick(text){
  const m = text.match(/ให้\s*(\S.{0,30}?)\s*ยืม(?:เงิน|ตังค์|ตัง)?(?:ไป)?/), who = !m && /คืน/.test(text) && owing().find(o => o.name && text.includes(o.name));
  if (!m && !who) return null;
  const q = parseQuick(m ? text.replace(m[0], ' ') : text.replace(who.name, ' ').replace(/(?:ได้|ให้)?คืน(?:เงิน|ตังค์|ตัง)?(?:มา|ให้|แล้ว)*/, ' '));
  return { ...q, type: m ? T_LEND : T_BACK, person: m ? m[1] : who.name, cat: '', toWallet: '' };
}
async function runQuick(){
  let text = $('quick').value.trim(); if (!text) return;
  // "โทรศัพท์ 12000 ผ่อน 10 เดือน" = ผ่อนบัตรเครดิต
  const im = text.match(/ผ่อน\s*(?:0\s*%|ศูนย์เปอร์เซ็นต์)?\s*(\d{1,2})\s*(?:เดือน|งวด)|(?:0%\s*)?installments?\s*(\d{1,2})\s*months?/i), months = im ? +(im[1] || im[2]) : 0, crd = cardList();
  if (months >= 2 && months <= INST_MAX && crd.length) {
    const q = parseQuick(text.replace(im[0], ' ').replace(/\b0\s*%/, ' ')); q.type = T_EXP; if (!crd.some(w => w.name === q.wallet)) q.wallet = (crd.find(w => w.name === S.wallet) || crd[0]).name;
    if (!catOf(q.cat, T_EXP)) q.cat = (catList(T_EXP).find(c => /อื่น|other/i.test(c.name)) || {}).name || '';
    $('quick').value = ''; $('quick').style.height = ''; return debtDialog(null, { name: q.note, price: q.amount, n: months, wallet: q.wallet, cat: q.cat });
  }
  if (isReceipt(text)) { const rc = parseReceipt(text); if (rc.items.length) { multiDialog(rc.items, rc.store || text.split('\n')[0], rc); return; } }
  const items = splitQuick(text);
  if (items.length > 1) { multiDialog(items, text); return; }
  applyQuick(loanQuick(text) || items[0] || parseQuick(text), 'local'); $('quick').value = ''; $('quick').style.height = '';
}
/* ---------- ใบเสร็จ: ข้อความหลายบรรทัดจากการสแกน ---------- */
const RC_SKIP = /รวม|ยอด|สุทธิ|total|subtotal|amount\s*due|balance|vat|ภาษี|ภ\.พ|ทอน|change|เงินสด|cash|รับเงิน|รับมา|ชำระ|paid|tender|ส่วนลด|discount|ปัดเศษ|round|service|เซอร์วิส|วันที่|date|time|เวลา|เลขที่|เลขประจำ|no\.|#|tax|โทร|tel|pos|ใบเสร็จ|ใบกำกับ|receipt|invoice|สาขา|branch|สมาชิก|member|แต้ม|point|ขอบคุณ|thank|card|บัตร|visa|master|promptpay|พร้อมเพย์|qr|ref|อ้างอิง|cashier|พนักงาน|table|โต๊ะ|items?\b|ชิ้น\s*$|qty|จำนวน/i;
const RC_TOTAL = /ยอดสุทธิ|รวมทั้งสิ้น|สุทธิ|grand\s*total|net\s*total|amount\s*due|ยอดรวม|ยอดชำระ|รวมเงิน|total|รวม/i;
const RC_NOT_TOTAL = /เงินสด|cash|รับเงิน|ทอน|change|ส่วนลด|discount|vat|ภาษี|ก่อน|before|ชิ้น|items?|qty|จำนวน|แต้ม|point|sub/i;
const rcNum = l => { const m = [...l.replace(/(\d),(\d{3})/g, '$1$2').matchAll(/-?\d+(?:\.\d{1,2})?/g)].map(x => x[0]); return m.length ? m : null; };
function isReceipt(t){
  const ls = t.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  return ls.length >= 3 && ls.filter(l => /\d/.test(l)).length >= 2;
}
function rcDate(ls){
  for (const l of ls) { const m = l.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/); if (!m) continue;
    let [d, mo, y] = [+m[1], +m[2], +m[3]]; if (y < 100) y += y >= 50 ? 2500 : 2000; if (y > 2400) y -= 543;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, age = (Date.parse(today()) - Date.parse(iso)) / 864e5;
    if (age >= 0 && age <= 400) return iso; }
  return '';
}
function parseReceipt(text){
  const raw = s(text).replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c));
  const ls = raw.split(/\r?\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let total = 0, store = '';
  const named = [], prices = [], items = [];
  const hasDec = ls.some(l => /\d\.\d{2}\b/.test(l)); // ใบเสร็จส่วนใหญ่ใส่ราคาแบบ 45.00 ถ้ามี ใช้เฉพาะตัวเลขแบบนี้เป็นราคา
  ls.forEach((l, i) => {
    let ns = rcNum(l); if (ns && hasDec) { ns = ns.filter(n => /\.\d{2}$/.test(n)); if (!ns.length) ns = null; }
    const word = l.replace(/-?\d+(?:[.,]\d+)*%?/g, ' ').replace(/(^|\s)(?:x|×|@|\*)(?=\s|$)/gi, ' ').replace(/[฿:\/]+|(^|\s)-+(?=\s|$)/g, ' ').replace(/(^|\s)(?:บาท|baht|thb)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
    if (RC_SKIP.test(l)) { if (ns && RC_TOTAL.test(l) && !RC_NOT_TOTAL.test(l)) total = Math.max(total, ...ns.map(Number).filter(n => n > 0)); return; }
    if (!store && !ns && /[A-Za-z฀-๿一-龥]{2,}/.test(l) && i < 3 && !items.length) { store = l; return; }
    if (!ns) { if (/[A-Za-z฀-๿一-龥]{2,}/.test(word)) named.push({ i, name: word }); return; }
    const price = +ns[ns.length - 1];
    if (!(price > 0)) return;
    if (word.length >= 2 && /[A-Za-z฀-๿一-龥]/.test(word)) items.push({ name: word.replace(/^\d{5,}\s*/, '').replace(/^(?:x\s*)?\d+\s*(?:x|×|ชิ้น|pcs)?\s+/i, '').trim(), price });
    else prices.push({ i, price });
  });
  // สแกนแล้วชื่อสินค้ากับราคาแยกเป็นคนละคอลัมน์: จับคู่ตามลำดับ
  if (!items.length && named.length && prices.length) named.slice(0, prices.length).forEach((n, k) => items.push({ name: n.name, price: prices[k].price }));
  else if (named.length && prices.length) { const free = named.filter(n => !items.some(x => x.name === n.name)); free.slice(0, prices.length).forEach((n, k) => items.push({ name: n.name, price: prices[k].price })); }
  const date = rcDate(ls), sq = store ? parseQuick(store + ' 1') : null, storeCat = sq && !/อื่น|other/i.test(sq.cat || '') ? sq.cat : '';
  const qs = items.map(it => { const q = parseQuick(it.name + ' ' + it.price); q.amount = it.price; q.note = it.name; q.type = T_EXP; q.toWallet = '';
    if (storeCat && (!q.cat || /อื่น|other/i.test(q.cat))) q.cat = storeCat; if (date) q.date = date; return q; });
  const sum = Math.round(qs.reduce((a, q) => a + q.amount, 0) * 100) / 100;
  return { items: qs, store, total: total || sum, sum, date, storeCat };
}
if (localStorage.getItem('qtest')) window.__parseReceipt = t => parseReceipt(t);
/* ---------- หลายรายการในประโยคเดียว เช่น "ข้าว 50 กาแฟ 65 เงินสด" ---------- */
const AMT_G = /(\d+(?:\.\d+)?)\s*(?:k|K|พัน|หมื่น|แสน|千|万)?\s*(?:บาท|฿|บ\.|baht|thb|块|元|铢)?/gi;
function walletLead(seg){
  const lead = (seg.match(/^\s*(?:(?:จ่าย|ด้วย|ใช้|รูด|โอน|สแกน|ผ่าน|ทาง|เป็น|by|with|pay(?:ing)?|用|付)\s*)*/i) || [''])[0], t = seg.slice(lead.length), low = t.toLowerCase();
  for (const w of walletList()) for (const nm of [w.name, I18.T(w.name)]) if (nm && low.startsWith(nm.toLowerCase())) return lead.length + nm.length;
  const m = t.match(/^(?:แอป|app\s*)?(เงินสด|บัตรเครดิต|บัตร|ธนาคาร|พร้อมเพย์|qr|cash|card|bank|现金|信用卡|银行)/i); return m ? lead.length + m[0].length : 0;
}
function splitQuick(text){
  let t = thaiWordsToNum(s(text).replace(/[๐-๙]/g, c => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c))).replace(/(\d),(\d{3})/g, '$1$2').replace(/\s+/g, ' ').trim();
  // ตัดตามคำเชื่อมก่อน แล้วตัดหลังจำนวนเงินแต่ละตัว
  const parts = t.split(/\n|[;；，、]|,(?!\d)|\s+(?:และ|แล้วก็|แล้ว|กับ|and|then|plus|还有|和)\s+|(?<=\d\s*(?:บาท|฿|baht|块|元)?)\s*(?:และ|แล้วก็|还有)\s*/i).map(x => x && x.trim()).filter(Boolean);
  let segs = [];
  for (const p of parts) {
    const ms = [...p.matchAll(AMT_G)].filter(m => { const a = m.index, b = a + m[0].length; return !/[:.]\d*$/.test(p.slice(Math.max(0, a - 3), a)) && !/^[:.]\d/.test(p.slice(a + m[1].length)); });
    if (ms.length < 2) { segs.push(p); continue; }
    let from = 0;
    ms.forEach((m, k) => { if (k === ms.length - 1) return; let end = m.index + m[0].length; end += walletLead(p.slice(end)); segs.push(p.slice(from, end)); from = end; });
    segs.push(p.slice(from));
  }
  segs = segs.map(x => x.trim()).filter(Boolean);
  // ชิ้นที่ไม่มีตัวเลข (เช่น "เงินสด" ท้ายประโยค) ต่อเข้ากับชิ้นก่อนหน้า
  const merged = []; segs.forEach(x => { if (!/\d/.test(x) && merged.length) merged[merged.length - 1] += ' ' + x; else if (merged.length && !/\d/.test(merged[merged.length - 1])) merged[merged.length - 1] += ' ' + x; else merged.push(x); });
  const qs = merged.map(parseQuick);
  if (qs.length > 1) { // วันที่หรือกระเป๋าที่พูดครั้งเดียว ใช้กับทุกรายการ
    const ds = [...new Set(qs.map(q => q.date).filter(Boolean))];
    qs.forEach(q => { if (!q.date && ds.length === 1) q.date = ds[0]; }); // กระเป๋าใช้เฉพาะรายการของตัวเอง
  }
  return qs.filter(q => q.amount > 0).length > 1 ? qs : [parseQuick(t)];
}
if (localStorage.getItem('qtest')) window.__splitQuick = t => splitQuick(t); // ใช้ทดสอบตัวแยกประโยค
function multiDialog(items, text, rc){
  const ws = walletList(), wn = ws.map(w => w.name), defW = S.wallet || wn[0] || '';
  const opt = (list, cur) => list.map(n => `<option value="${esc(n)}"${n === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
  const tyOf = q => q.type === T_INC ? T_INC : q.type === T_TRF ? T_TRF : T_EXP, cls = ty => ty === T_INC ? 'inc' : ty === T_TRF ? 'trf' : 'exp';
  // โอน: ช่องที่สองเป็นกระเป๋าปลายทางแทนหมวด
  const second = (ty, q) => ty === T_TRF ? opt(wn, q.toWallet || wn.find(n => n !== (q.wallet || defW)) || '') : opt(catList(ty).map(c => c.name), q.cat);
  // หมวดตอนรวมเป็นรายการเดียว: หมวดของร้าน ถ้าไม่รู้ ใช้หมวดที่ยอดเงินมากที่สุดในใบ
  const rcCat = !rc ? '' : rc.storeCat || Object.entries(items.reduce((m, q) => (m[q.cat] = (m[q.cat] || 0) + q.amount, m), {})).sort((a, b) => b[1] - a[1]).map(x => x[0])[0] || '';
  const rcHead = rc ? `<div class="seg rcseg"><label><input type="radio" name="rcmode" value="split" checked><span>แยกทีละรายการ</span></label><label><input type="radio" name="rcmode" value="one"><span>รวมเป็นรายการเดียว</span></label></div>
    ${Math.abs(rc.total - rc.sum) >= 0.01 ? `<p class="small rcdiff">รวมรายการที่อ่านได้ <b>${esc(baht(rc.sum))}</b> · ยอดในสลิป <b>${esc(baht(rc.total))}</b></p>` : ''}
    <div class="rcone" hidden><div class="mrow"><span class="mchk"><span class="cic" id="rcic">${catIcon(rcCat, T_EXP)}</span></span><div class="mmain"><input name="rcnote" value="${esc(rc.store)}" placeholder="โน้ต (ไม่ใส่ก็ได้)" aria-label="โน้ต">
      <div class="mopts"><select name="rcwal" aria-label="กระเป๋า">${opt(wn, defW)}</select><select name="rccat" aria-label="หมวด">${opt(catList(T_EXP).map(c => c.name), rcCat)}</select></div></div>
      <input class="mamt" name="rctot" inputmode="decimal" value="${rc.total || ''}" aria-label="จำนวนเงิน"></div></div>` : '';
  dialog(`<h3>${rc ? 'ใบเสร็จ' + (rc.store ? ' ' + esc(rc.store) : '') : 'พบ ' + items.length + ' รายการ'}</h3>${rc ? '' : `<p class="small muted">“${esc(text)}”</p>`}${rcHead}
    <div class="mlist">${items.map((q, i) => { const ty = tyOf(q);
      return `<div class="mrow"><label class="mchk"><input type="checkbox" name="on${i}" checked><span class="cic" id="mic${i}">${ty === T_TRF ? '⇄' : catIcon(q.cat, ty)}</span></label>
        <div class="mmain"><input name="note${i}" value="${esc(q.note)}" placeholder="โน้ต (ไม่ใส่ก็ได้)" aria-label="โน้ต">
          <div class="mopts"><select name="wal${i}" aria-label="กระเป๋า">${opt(wn, q.wallet || defW)}</select><span class="marr" id="marr${i}"${ty === T_TRF ? '' : ' hidden'}>→</span><select name="cat${i}" aria-label="${ty === T_TRF ? 'ไปกระเป๋า' : 'หมวด'}">${second(ty, q)}</select></div>
          <div class="mopts"><select name="ty${i}" data-mty="${i}" aria-label="ประเภท" class="${cls(ty)}">${[T_EXP, T_INC, T_TRF].map(t => `<option value="${t}"${t === ty ? ' selected' : ''}>${t}</option>`).join('')}</select>${q.date && q.date !== today() ? `<small>${esc(q.date)}</small>` : ''}</div></div>
        <input class="mamt" name="amt${i}" inputmode="decimal" value="${q.amount || ''}" aria-label="จำนวนเงิน"></div>`; }).join('')}</div>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">บันทึกทั้งหมด</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const now = nowStamp(); let n = 0, warn = '';
    if (rc && f.rcmode.value === 'one') { // รวมทั้งใบเป็นรายการเดียว
      const amt = parseAmount(f.rctot.value); if (!(amt > 0)) { toast('ใส่จำนวนเงิน'); return; }
      const o = { id: uid(), createdAt: now, status: ST_OK, recId: '', deleted: false, date: rc.date || today(), type: T_EXP, amount: amt, cat: f.rccat.value,
        wallet: f.rcwal.value || defW, toWallet: '', note: f.rcnote.value.trim(), time: now.slice(11, 16), updatedAt: now };
      await saveObj('tx', o); n = 1; warn = budgetWarn(o.cat, o.date.slice(0, 7)) || '';
    } else
    for (let i = 0; i < items.length; i++) { const q = items[i], amt = parseAmount(f['amt' + i].value);
      if (!f['on' + i].checked || !(amt > 0)) continue; const ty = [T_INC, T_TRF].includes(f['ty' + i].value) ? f['ty' + i].value : T_EXP;
      const wal = f['wal' + i].value || defW, sec = f['cat' + i].value;
      if (ty === T_TRF && (!sec || sec === wal)) { toast(I18.T('เลือกกระเป๋าปลายทาง') + ': ' + (f['note' + i].value || amt)); continue; }
      const o = { id: uid(), createdAt: now, status: ST_OK, recId: '', deleted: false, date: q.date || today(), type: ty, amount: amt, cat: ty === T_TRF ? '' : sec,
        wallet: wal, toWallet: ty === T_TRF ? sec : '', note: f['note' + i].value.trim(), time: q.time || now.slice(11, 16), updatedAt: now };
      await saveObj('tx', o); if (o.note && ty !== T_TRF) qRemember(o.note, ty, o.cat); n++;
      if (ty === T_EXP && !warn) warn = budgetWarn(o.cat, o.date.slice(0, 7)) || '';
    }
    if (!n) return; $('quick').value = ''; $('quick').style.height = ''; $('quickHint').hidden = true;
    resetForm(); renderAll(); if (S.view === 'entry') closeEntry();
    toast(I18.T('บันทึกแล้ว') + ` ${n} ` + I18.T('รายการ') + (warn ? ' · ' + warn : ''), !!warn);
  });
  const F = $('dlgForm');
  if (rc) F.rccat.onchange = () => { $('rcic').innerHTML = catIcon(F.rccat.value, T_EXP); };
  if (rc) F.querySelectorAll('[name=rcmode]').forEach(x => x.onchange = () => { const one = F.rcmode.value === 'one'; F.querySelector('.rcone').hidden = !one; F.querySelector('.mlist').hidden = one; });
  F.querySelectorAll('[data-mty]').forEach(sel => (sel._ty = sel.value), 0); F.querySelectorAll('[data-mty]').forEach(sel => sel.onchange = () => { const i = sel.dataset.mty, ty = sel.value, cs = F['cat' + i], mem = sel._mem || (sel._mem = {});
    if (sel._ty) mem[sel._ty] = cs.value; sel._ty = ty; // จำหมวดที่เลือกไว้ของแต่ละประเภท สลับกลับแล้วได้ของเดิม
    sel.className = cls(ty); $('marr' + i).hidden = ty !== T_TRF; cs.setAttribute('aria-label', ty === T_TRF ? 'ไปกระเป๋า' : 'หมวด');
    if (ty === T_TRF) { cs.innerHTML = second(ty, { wallet: F['wal' + i].value }); if (mem[ty]) cs.value = mem[ty]; $('mic' + i).textContent = '⇄'; return; }
    const names = catList(ty).map(c => c.name), guess = names.includes(mem[ty]) ? mem[ty] : names.find(n => /อื่น|other/i.test(n)) || names[0] || '';
    cs.innerHTML = opt(names, guess); $('mic' + i).innerHTML = catIcon(guess, ty); });
}
// ไมค์ในแอป: แตะ 1 ครั้งเริ่มฟัง แตะอีกครั้งหยุด (กดค้างบน iPhone ใช้ไม่ได้ดี เพราะหน้าขออนุญาตไมค์มาขัด)
// มี Gemini: อัดเสียงส่งให้ AI  ไม่มี: ใช้ระบบรู้จำเสียงของเบราว์เซอร์ ถ้าเครื่องไม่รองรับ แนะนำไมค์บนคีย์บอร์ด
let micSR = null;
const micHint = (t, warn) => { const h = $('quickHint'); h.hidden = false; h.textContent = t; h.className = 'quickhint' + (warn ? ' warn' : ''); };
const micOn = on => { $('btnMic').classList.toggle('rec', on); $('btnMic').setAttribute('aria-label', on ? 'หยุดฟัง' : 'พูด'); };
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function micToggle(){
  if (micSR) { try { micSR.stop(); } catch {} return; }
  if (useKbMic()) { kbDictate($('quick'), t => micHint(t), () => runQuick()); return; }
  micBrowser(); // บันทึกรายการใช้ระบบในเครื่องเท่านั้น ไม่ใช้ AI (เร็ว ไม่ต้องมีเน็ต)
}
// iPhone/iPad: เปิดคีย์บอร์ดให้ใช้ไมค์บนคีย์บอร์ด (ไม่ต้องขออนุญาตไมค์ทุกครั้ง)
// พูดจบแล้วข้อความหยุดเปลี่ยน 2 วินาที แอปกรอก/ถามให้เอง
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const useKbMic = () => localStorage.getItem('kbMic') ? localStorage.getItem('kbMic') === '1' : isIOS();
// ลูกศรชี้ลงไปที่ไมค์บนคีย์บอร์ด (มุมขวาล่าง) หน้าเว็บมองไม่เห็นคีย์บอร์ด จึงวางไว้เหนือคีย์บอร์ดโดยประมาณด้วย visualViewport
function kbPointer(){
  let el = document.getElementById('kbPoint');
  if (!el) { el = document.createElement('div'); el.id = 'kbPoint'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<span class="kbp-t">ไมค์อยู่บนคีย์บอร์ด</span><span class="kbp-a">🎙️<b>↓</b></span>'; document.body.appendChild(el); }
  const vv = window.visualViewport;
  const place = () => { if (!vv) { el.style.top = ''; el.style.bottom = '12px'; return; }
    el.style.bottom = ''; el.style.top = Math.max(0, vv.offsetTop + vv.height - el.offsetHeight - 6) + 'px'; };
  let gone = false;
  const hide = () => { if (gone) return; gone = true; el.hidden = true; clearTimeout(kill);
    if (vv) { vv.removeEventListener('resize', place); vv.removeEventListener('scroll', place); } };
  el.hidden = false; place(); setTimeout(place, 350); setTimeout(place, 800);
  if (vv) { vv.addEventListener('resize', place); vv.addEventListener('scroll', place); }
  const kill = setTimeout(hide, 15000);
  return { hide };
}
function kbDictate(inp, hint, done){
  hint('แตะไมค์บนคีย์บอร์ด แล้วพูดได้เลย พูดจบแล้วแอปจะกรอกให้เอง');
  inp.focus(); try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch {}
  let t = 0, last = inp.value;
  const pt = kbPointer();
  const fire = () => { if (inp.value.trim() && inp.value !== last) { off(); inp.blur(); done(); } };
  const onIn = () => { pt.hide(); clearTimeout(t); t = setTimeout(fire, 2000); };
  const off = () => { pt.hide(); clearTimeout(t); inp.removeEventListener('input', onIn); inp.removeEventListener('blur', onBlur); };
  const onBlur = () => setTimeout(() => { if (document.activeElement !== inp) off(); }, 300);
  inp.addEventListener('input', onIn); inp.addEventListener('blur', onBlur);
}
const errText = e => String((e && e.message) || e || '').slice(0, 220);
// พูดแล้วแปลงเป็นข้อความในเครื่อง (ระบบรู้จำเสียงของเบราว์เซอร์) แล้วค่อยส่งข้อความไปวิเคราะห์
// ถ้าเครื่องเคยปฏิเสธ (เช่นแอปบนหน้าโฮมของ iPhone) จำไว้ แล้วใช้การอัดเสียงส่ง Gemini แทน
const SRC = () => window.SpeechRecognition || window.webkitSpeechRecognition;
function srListen(ui, onText, cont){
  const SR = SRC(); if (!SR) return false;
  const kb = 'แตะช่องพิมพ์ แล้วกดไมค์บนคีย์บอร์ดเพื่อพูด จากนั้นกด Enter';
  const r = new SR(); micSR = r; r.lang = I18.speech; r.interimResults = true; r.continuous = !!cont; r.maxAlternatives = 1; let got = false, txt = '';
  ui.on(true); ui.hint(cont ? 'กำลังฟัง… พูดได้หลายรายการ เช่น “ข้าว 50 กาแฟ 65” หยุดพูดแล้วจะบันทึกให้เอง' : 'กำลังฟัง… พูดได้เลย');
  // หยุดเองเมื่อเงียบ: ยังไม่พูดเลย 8 วินาที หรือพูดแล้วเงียบไป 1.8 วินาที
  let quiet = 0; const hush = ms => { clearTimeout(quiet); quiet = setTimeout(() => { try { r.stop(); } catch {} }, ms); };
  hush(8000);
  r.onresult = e => { txt = [...e.results].map(x => x[0].transcript).join(''); ui.text(txt); if ([...e.results].every(x => x.isFinal)) got = true; hush(1800); };
  r.onerror = e => { const c = e && e.error; if (c === 'aborted') return; got = true; txt = '';
    ui.hint(c === 'not-allowed' ? 'ยังไม่ได้อนุญาตไมค์ เปิดได้ในตั้งค่าของเครื่อง หรือ' + kb
      : c === 'service-not-allowed' ? 'เครื่องนี้ไม่ให้แอปฟังเสียงเอง ' + kb
      : c === 'no-speech' ? 'ไม่ได้ยินเสียง แตะไมค์แล้วลองพูดใหม่' : c === 'network' ? 'การฟังเสียงต้องใช้เน็ต ' + kb : 'ฟังไม่ได้ ' + kb, true); };
  r.onend = () => { clearTimeout(quiet); ui.on(false); micSR = null; const t = txt.trim(); if (t) onText(t); else if (!got) ui.hint('ไม่ได้ยินเสียง แตะไมค์แล้วลองพูดใหม่', true); };
  try { r.start(); } catch { ui.on(false); micSR = null; return false; }
  return true;
}
function micBrowser(){
  const ok = srListen({ hint: micHint, on: micOn, text: t => { $('quick').value = t; } }, () => runQuick(), true);
  if (!ok) { micHint((isStandalone() ? 'แอปที่เพิ่มไว้หน้าโฮมฟังเสียงเองไม่ได้ ' : 'เบราว์เซอร์นี้ฟังเสียงเองไม่ได้ ') + "แตะช่องพิมพ์ แล้วกดไมค์บนคีย์บอร์ดเพื่อพูด จากนั้นกด Enter · พูดหลายรายการได้ เช่น “ข้าว 50 กาแฟ 65”", true); $('quick').focus(); }
}

/* ---------- Gemini (ไม่บังคับ ใช้ key ของแต่ละคน) ---------- */
const gemCfg = () => { try { return JSON.parse(localStorage.getItem('gemini') || 'null'); } catch { return null; } };
const geminiOn = () => { const c = gemCfg(); return !!(c && c.key); };
// Gemini ฟรีมักตอบ 503/429 ตอนคนใช้เยอะ: ลองซ้ำรุ่นเดิม 1 ครั้ง แล้วสลับไปรุ่น flash อื่นที่ key นี้ใช้ได้
const GEM_BUSY = st => st === 503 || st === 429 || st === 500 || st === 504;
let gemModels = null;
async function gemAlternates(cfg, cur){
  if (!gemModels) { try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': cfg.key } });
    const j = await r.json(); gemModels = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''))
      .filter(n => /flash/.test(n) && !/image|tts|live|audio|embed|thinking|preview|exp/.test(n));
  } catch { gemModels = []; } }
  const rank = n => (/-latest$/.test(n) ? 0 : 1) * 100 - (parseFloat((n.match(/(\d+(\.\d+)?)/) || [0, 0])[1]) || 0) + (/lite/.test(n) ? 0.5 : 0);
  const list = ['gemini-flash-lite-latest', 'gemini-flash-latest', ...gemModels.sort((a, b) => rank(a) - rank(b))];
  return [...new Set(list)].filter(n => n !== cur && (!gemModels.length || gemModels.includes(n))).slice(0, 2);
}
async function geminiOnce(cfg, model, parts, temp, signal){
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: temp } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('HTTP ' + r.status + ' ' + ((j.error && j.error.message) || '')); e.status = r.status; throw e; }
  const txt = (((j.candidates || [])[0] || {}).content || { parts: [] }).parts.map(p => p.text || '').join('');
  return JSON.parse(txt.replace(/^```(json)?|```$/g, '').trim());
}
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
async function geminiCall(cfg, parts, temp = 0, onWait, signal){
  const model = cfg.model || 'gemini-flash-latest', once = m => geminiOnce(cfg, m, parts, temp, signal);
  try { return await once(model); }
  catch (e) { if (e.name === 'AbortError' || (!GEM_BUSY(e.status) && e.status !== 404)) throw e;
    if (GEM_BUSY(e.status)) { if (onWait) onWait('Gemini คนใช้เยอะ กำลังลองใหม่…'); await sleep(1500); if (signal && signal.aborted) throw e;
      try { return await once(model); } catch (e2) { if (e2.name === 'AbortError' || !GEM_BUSY(e2.status)) throw e2; } }
    for (const m of await gemAlternates(cfg, model)) {
      if (onWait) onWait('Gemini คนใช้เยอะ กำลังลองรุ่นอื่น…');
      try { return await once(m); } catch (e3) { if (e3.name === 'AbortError' || (!GEM_BUSY(e3.status) && e3.status !== 404)) throw e3; }
    }
    if (e.status === 404) throw e;
    const busy = new Error(I18.T('ตอนนี้ Gemini มีคนใช้เยอะมาก ลองใหม่อีกสักครู่ หรือพิมพ์แทนไปก่อน')); busy.status = e.status; throw busy;
  }
}
function geminiDialog(){
  const c = gemCfg() || {};
  dialog(`<h3>ผู้ช่วย AI (Gemini)</h3>
    <p class="small">ไม่บังคับ ใส่ key เพื่อใช้ผู้ช่วย AI ที่หน้าแรก ถามเรื่องเงินของคุณด้วยการพิมพ์หรือพูด ใช้ key ของคุณเอง Google มีโควตาฟรีให้ใช้ การบันทึกรายการใช้ระบบในเครื่องเสมอ ไม่ต้องใช้ AI</p>
    <a class="btn ghost wide" style="display:block;text-align:center;text-decoration:none;color:inherit" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">เชื่อมต่อ Gemini: ไปสร้าง API key</a>
    <label><span>API key</span><input name="key" autocomplete="off" value="${esc(c.key || '')}" placeholder="วาง key ที่ได้จาก AI Studio"></label>
    <label><span>รุ่นโมเดล (ไม่ต้องแก้ก็ได้)</span><input name="model" autocomplete="off" value="${esc(c.model || 'gemini-flash-latest')}"></label>
    <p class="small muted" id="gemStat">key เก็บในเครื่องนี้เท่านั้น ไม่ขึ้น Google Sheet คำถามและตัวเลขสรุปจะถูกส่งไปให้ Google ประมวลผล</p>
    <div class="dact">${c.key ? '<button class="btn danger" value="clear" formnovalidate>เลิกใช้</button>' : ''}<button class="btn" type="button" id="gemTest">ทดสอบ</button><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, (v, f) => {
    if (v === 'clear') { localStorage.removeItem('gemini'); toast('เลิกใช้ Gemini แล้ว'); renderAsk(); return; }
    if (v !== 'ok') return; const key = f.key.value.trim(); if (!key) { localStorage.removeItem('gemini'); renderAsk(); return; }
    localStorage.setItem('gemini', JSON.stringify({ key, model: f.model.value.trim() || 'gemini-flash-latest', on: true })); toast('บันทึกแล้ว'); renderAsk();
  });
  const f = $('dlgForm');
  $('gemTest').onclick = async () => { const st = $('gemStat'); st.textContent = 'กำลังทดสอบ…';
    try { const j = await geminiCall({ key: f.key.value.trim(), model: f.model.value.trim() }, [{ text: 'ตอบ JSON {"ok":true}' }]); st.textContent = j && j.ok ? '✓ ใช้ได้' : 'ตอบกลับมาแปลก ลองใหม่'; }
    catch (e) { st.textContent = 'ใช้ไม่ได้: ' + e.message; } };
}
/* ---------- เลือกวันและเวลา ---------- */
function dateTimeDialog(d0, t0, done){
  let [y, m] = d0.split('-').map(Number), sel = d0;
  const hh = +t0.slice(0, 2) || 0, mm = +t0.slice(3, 5) || 0;
  const wheel = (n, cur, name) => `<div class="wheel" data-w="${name}">${Array.from({ length: n }, (_, i) => `<div class="wi${i === cur ? ' on' : ''}" data-v="${i}">${pad(i)}</div>`).join('')}</div>`;
  dialog(`<h3>วันและเวลา</h3>
    <div class="calnav"><button type="button" data-cm="-12" aria-label="ปีก่อน">«</button><button type="button" data-cm="-1" aria-label="เดือนก่อน">‹</button><b id="dtMon"></b><button type="button" data-cm="1" aria-label="เดือนถัดไป">›</button><button type="button" data-cm="12" aria-label="ปีถัดไป">»</button></div>
    <div class="dtcal" id="dtCal"></div>
    <div class="dttime"><span>เวลา</span>${wheel(24, hh, 'h')}<b>:</b>${wheel(60, mm, 'm')}<button type="button" class="btn ghost" id="dtNow">ตอนนี้</button></div>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">ยืนยัน</button></div>`, v => {
    if (v !== 'ok') return; done(sel, pad(val.h) + ':' + pad(val.m));
  });
  const f = $('dlgForm'), ROW = 40, val = { h: hh, m: mm }; // จำค่าไว้ เพราะตอนปิดหน้าต่างอ่านตำแหน่งเลื่อนไม่ได้แล้ว
  const pick = n => { const w = f.querySelector(`[data-w=${n}]`); return Math.max(0, Math.min(n === 'h' ? 23 : 59, Math.round(w.scrollTop / ROW))); };
  const setW = (n, v, smooth) => { const w = f.querySelector(`[data-w=${n}]`); w.scrollTo({ top: v * ROW, behavior: smooth ? 'smooth' : 'auto' }); };
  f.querySelectorAll('.wheel').forEach(w => { let t; w.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => { const v = pick(w.dataset.w); val[w.dataset.w] = v; w.querySelectorAll('.wi').forEach(x => x.classList.toggle('on', +x.dataset.v === v)); }, 60); }, { passive: true });
    w.onclick = e => { const x = e.target.closest('.wi'); if (x) { val[w.dataset.w] = +x.dataset.v; setW(w.dataset.w, +x.dataset.v, true); } }; });
  requestAnimationFrame(() => { setW('h', hh); setW('m', mm); });
  const draw = () => {
    $('dtMon').textContent = TH_MONTHS[m - 1] + ' ' + (y + YO);
    const first = new Date(y, m - 1, 1).getDay(), days = new Date(y, m, 0).getDate();
    let h = WD.map(x => `<span class="wd">${x}</span>`).join('');
    for (let i = 0; i < first; i++) h += '<span></span>';
    for (let dd = 1; dd <= days; dd++) { const ds = y + '-' + pad(m) + '-' + pad(dd);
      h += `<button type="button" data-dd="${ds}" class="${ds === sel ? 'on' : ''}${ds === today() ? ' today' : ''}">${dd}</button>`; }
    $('dtCal').innerHTML = h;
  };
  f.querySelector('.calnav').onclick = e => { const b = e.target.closest('[data-cm]'); if (!b) return; const d = new Date(y, m - 1 + (+b.dataset.cm), 1); y = d.getFullYear(); m = d.getMonth() + 1; draw(); };
  $('dtCal').onclick = e => { const b = e.target.closest('[data-dd]'); if (!b) return; sel = b.dataset.dd; draw(); };
  $('dtNow').onclick = () => { const n = nowStamp(); sel = today(); y = +sel.slice(0, 4); m = +sel.slice(5, 7); draw(); val.h = +n.slice(11, 13); val.m = +n.slice(14, 16); setW('h', val.h, true); setW('m', val.m, true); };
  draw();
}
/* ---------- งบประมาณรายหมวด ---------- */
// งบต่อปี: ที่ตั้งไว้เอง ถ้าไม่ได้ตั้งใช้งบต่อเดือน × 12
const yearBudget = c => c.budgetY || Math.round((c.budget || 0) * 1200) / 100;
const spentBy = ym => catSums(planTx().filter(t => t.date.startsWith(ym)), T_EXP);
function budgetWarn(cat, ym){
  const c = catList(T_EXP).find(c => c.name === cat); if (!c) return '';
  const check = (b, period, name) => { if (!b) return ''; const used = spentBy(period).get(cat) || 0, pct = used / b * 100;
    return pct > 100 ? cat + ' เกิน' + name + ' ' + baht(used - b) : pct >= 80 ? cat + ' ใช้ไป ' + Math.round(pct) + '% ของ' + name : ''; };
  return check(c.budget, ym, 'งบ') || check(c.budgetY, ym.slice(0, 4), 'งบปี');
}
// งบปีเทียบกับที่ใช้จริงทั้งปี ไม่บวกกับงบเดือน: เหลือใช้ได้เฉลี่ยเดือนละเท่าไรในเดือนที่เหลือของปี
function perMonthLeft(left, year){
  const [y, m] = today().split('-').map(Number), n = +year > y ? 12 : +year < y ? 0 : 12 - m;
  return left > 0 && n ? ` · <span>เฉลี่ยเดือนละ</span> ${esc(baht(Math.floor(left / n)))} <span>อีก</span> ${n} <span>เดือน</span>` : '';
}
// งบเดือน × 12 มากกว่างบปี: เตือนให้รู้ แต่ยังตั้งได้
const budgetClash = (m, y) => m > 0 && y > 0 && m * 12 > y ? 'งบเดือน × 12 = ' + baht(m * 12) + ' มากกว่างบปี ' + baht(y) : '';
// period = 'YYYY-MM' (งบเดือน) หรือ 'YYYY' (งบปี)
function budgetHtml(period){
  const year = period.length === 4, of = c => year ? yearBudget(c) : c.budget, cats = catList(T_EXP).filter(c => of(c) > 0), sp = spentBy(period);
  if (!cats.length) return `<div class="empty">${year ? 'ยังไม่ได้ตั้งงบปี กด “ตั้งงบ” เพื่อกำหนดวงเงินทั้งปีของแต่ละหมวด' : 'ยังไม่ได้ตั้งงบ กด “ตั้งงบ” เพื่อกำหนดวงเงินต่อเดือนของแต่ละหมวด'}</div>`;
  let tb = 0, tu = 0;
  const rows = cats.map(c => { const u = sp.get(c.name) || 0; tb += of(c); tu += u; return budgetRow(c.name, u, of(c), false, year ? (c.budgetY ? '' : ' · <span>จากงบเดือน × 12</span>') + perMonthLeft(of(c) - u, period) : ''); }).join('');
  return (cats.length > 1 ? budgetRow('รวมทุกหมวดที่ตั้งงบ', tu, tb, true, year ? perMonthLeft(tb - tu, period) : '') : '') + rows;
}
function budgetRow(name, used, b, bold, more = ''){
  const pct = used / b * 100, cls = pct > 100 ? 'over' : pct >= 80 ? 'near' : 'ok';
  const left = b - used;
  return `<div class="bar budget ${cls}"><div class="bl"><span>${bold ? '<b>' + esc(name) + '</b>' : esc(name)}</span><span>${esc(baht(used))} / ${esc(baht(b))}</span></div><div class="track"><div class="fill" style="width:${Math.min(100, pct).toFixed(1)}%"></div></div><small>${left >= 0 ? 'เหลือ ' + esc(baht(left)) : 'เกินงบ ' + esc(baht(-left))} · ${Math.round(pct)}%${more}</small></div>`;
}
function budgetDialog(year){
  const cats = catList(T_EXP), key = year ? 'budgetY' : 'budget';
  dialog(`<h3>${year ? 'ตั้งงบต่อปี' : 'ตั้งงบต่อเดือน'}</h3><p>${year ? 'เว้นว่างไว้ = ใช้งบต่อเดือน × 12 ใส่เองเมื่อเป็นค่าใช้จ่ายปีละครั้ง เช่น ประกัน ภาษีรถ' : 'ใส่วงเงินเฉพาะหมวดที่อยากคุม เว้นว่างไว้ถ้าไม่ตั้งงบ แอปจะเตือนเมื่อใช้ถึง 80% และเมื่อเกินงบ'}</p>
    <div class="blist">${cats.map(c => `<label class="brow"><span><i style="background:${esc(c.color||'#5a6390')}"></i>${esc(c.name)}</span><input name="b_${esc(c.id)}" inputmode="decimal" placeholder="${year && c.budget ? esc(nf.format(yearBudget({ budget: c.budget }))) : 'ไม่ตั้ง'}" value="${c[key] ? esc(String(c[key])) : ''}"><small class="bwarn" data-bw="${esc(c.id)}"></small></label>`).join('')}</div>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v !== 'ok') return; let n = 0, clash = '';
    for (const c of cats) {
      const raw = s(f['b_' + c.id] && f['b_' + c.id].value).trim();
      const b = raw ? parseAmount(raw) : 0;
      if (raw && !(b >= 0)) { toast('ตัวเลขงบของ ' + c.name + ' ไม่ถูกต้อง'); return; }
      if ((c[key] || 0) !== b) { await saveObj('cats', { ...c, [key]: b }); n++; const w = year ? budgetClash(c.budget, b) : budgetClash(b, c.budgetY); if (w && !clash) clash = c.name + ': ' + w; }
    }
    renderAll(); toast((n ? 'บันทึกงบแล้ว' : 'ไม่มีอะไรเปลี่ยน') + (clash ? ' · ' + clash : ''), !!clash);
  });
  const f = $('dlgForm'), check = () => cats.forEach(c => { const v = parseAmount(f['b_' + c.id].value) || 0; f.querySelector(`[data-bw="${c.id}"]`).textContent = year ? budgetClash(c.budget, v) : budgetClash(v, c.budgetY); });
  f.querySelector('.blist').oninput = check; check();
}

/* ---------- เป้าหมายออม ---------- */
function goalStat(g, bal){
  const have = Math.max(0, bal.get(g.wallet) || 0), left = Math.max(0, g.target - have), pct = g.target ? Math.min(100, have / g.target * 100) : 0;
  let perMonth = 0, months = 0;
  if (g.due && left > 0) {
    const [y,m] = today().split('-').map(Number), [gy,gm] = g.due.split('-').map(Number);
    months = Math.max(1, (gy - y) * 12 + (gm - m));
    perMonth = g.due < today() ? left : Math.ceil(left / months);
  }
  return { have, left, pct, perMonth, months };
}
// เป้าหมายที่กระเป๋าถูกลบแล้ว: ไม่นับยอดของกระเป๋านั้น รอให้เลือกกระเป๋าใหม่ (สร้างชื่อเดิมกลับมาก็นับต่อเอง)
const goalLost = g => !walletList().some(w => w.name === g.wallet);
function renderGoals(){
  const bal = balances(); S.goals.forEach(g => { if (goalLost(g)) bal.delete(g.wallet); });
  const gs = [...S.goals.values()].filter(g => !g.hidden).sort((a,b) => (a.due || '9999').localeCompare(b.due || '9999') || a.name.localeCompare(b.name, 'th'));
  $('goalList').innerHTML = gs.length ? gs.map(g => { const st = goalStat(g, bal); const done = st.left <= 0, lost = goalLost(g);
    const sub = done ? 'ถึงเป้าแล้ว 🎉' : 'อีก ' + baht(st.left) + (g.due ? (g.due < today() ? ' · เลยกำหนด ' + dayLabel(g.due) : ' · ออมเดือนละ ' + baht(st.perMonth) + ' ถึง ' + dayLabel(g.due)) : '');
    return `<button type="button" class="goal${done ? ' done' : ''}" data-goal="${esc(g.id)}"><div class="bl"><b>${esc(g.name)}</b><span>${esc(baht(st.have))} / ${esc(baht(g.target))}</span></div><div class="track"><div class="fill" style="width:${st.pct.toFixed(1)}%"></div></div><small>${lost ? '<span class="exp">กระเป๋าถูกลบแล้ว แตะเพื่อเลือกกระเป๋าใหม่</span>' : `${esc(g.wallet)} · ${esc(sub)}`}</small></button>`; }).join('')
    : '<div class="empty">ยังไม่มีเป้าหมาย เช่น เงินสำรองฉุกเฉิน เที่ยวญี่ปุ่น ผูกกับกระเป๋าออมเพื่อดูความคืบหน้า</div>';
  // หน้าแรก: แบบย่อใต้กล่อง AI ถ้ายังไม่มีเป้าหมายเหลือแค่ปุ่มข้อความเล็กๆ
  $('homeGoals').innerHTML = gs.length ? `<div class="sechead"><h2 class="sub">เป้าหมายออม</h2><button type="button" class="linkbtn" data-newgoal="1" aria-label="เพิ่มเป้าหมาย">+ เพิ่ม</button></div><div class="hgl">${gs.map(g => { const st = goalStat(g, bal);
    return `<button type="button" class="goal mini${st.left <= 0 ? ' done' : ''}" data-goal="${esc(g.id)}"><div class="bl"><b>${esc(g.name)}</b><span>${goalLost(g) ? 'กระเป๋าถูกลบแล้ว' : `${esc(baht(st.have))} / ${esc(baht(g.target))} · ${Math.floor(st.pct)}%`}</span></div><div class="track"><div class="fill" style="width:${st.pct.toFixed(1)}%"></div></div></button>`; }).join('')}</div>`
    : '<button type="button" class="goalnew" data-newgoal="1">+ เพิ่มเป้าหมายออม</button>';
}
function goalDialog(id){
  const g = id ? S.goals.get(id) : null; const ws = walletList();
  if (!ws.length) { toast('เพิ่มกระเป๋าก่อน'); return; }
  const wsel = g ? g.wallet : (ws.find(w => w.type === 'ออม') || ws[0]).name;
  dialog(`<h3>${g ? 'แก้เป้าหมาย' : 'เพิ่มเป้าหมายออม'}</h3>
    <label><span>ชื่อ</span><input name="name" required maxlength="40" placeholder="เช่น เงินสำรองฉุกเฉิน" value="${g ? esc(g.name) : ''}"></label>
    <label><span>ยอดเป้าหมาย</span><input name="target" inputmode="decimal" required placeholder="50000" value="${g ? esc(String(g.target)) : ''}"></label>
    <label><span>นับจากยอดในกระเป๋า</span><select name="wallet" required>${g && goalLost(g) ? '<option value="">เลือกกระเป๋า</option>' : ''}${ws.map(w => `<option${w.name === wsel ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
    <label><span>ภายในวันที่ (ไม่ใส่ก็ได้)</span><input name="due" type="date" value="${g ? esc(g.due) : ''}"></label>
    <p>แนะนำให้ใช้กระเป๋าแยกสำหรับออม ความคืบหน้าคือยอดคงเหลือของกระเป๋านั้น</p>
    <div class="dact">${g ? '<button class="btn danger" value="del" formnovalidate>ลบ</button>' : ''}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v === 'del' && g) { await saveObj('goals', { ...g, hidden: true }); renderAll(); toast('ลบเป้าหมายแล้ว'); return; }
    if (v !== 'ok') return;
    const name = f.name.value.trim(), target = parseAmount(f.target.value);
    if (!name || !(target > 0)) { toast('ใส่ชื่อและยอดเป้าหมาย'); return; }
    await saveObj('goals', { id: g ? g.id : uid(), name, target, wallet: f.wallet.value, due: f.due.value || '', hidden: false });
    renderAll(); toast('บันทึกเป้าหมายแล้ว');
  });
  if (g) confirmDel(() => askDelete(`ลบเป้าหมาย “${g.name}”?`, 'เงินในกระเป๋าไม่เปลี่ยน'));
}
async function deleteTx(id){
  const t = S.tx.get(id); if (!t) return;
  await saveObj('tx', { ...t, deleted: true, updatedAt: nowStamp() });
  resetForm(); renderAll(); if (S.view === 'entry') closeEntry(); toast('ลบแล้ว');
}
function askDeleteAdj(t){
  dialog(`<h3>ลบรายการปรับยอด?</h3><p>${esc(t.wallet)} ${esc(baht(t.amount))} วันที่ ${esc(dayLabel(t.date))}</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, v => { if (v === 'yes') deleteTx(t.id); });
}

/* ---------- UI: ประวัติ ---------- */
function renderCal(){
  const [y,m] = S.month.split('-').map(Number), n = daysIn(y, m-1), first = new Date(y, m-1, 1).getDay(), td = today();
  const ex = new Map(), ic = new Map();
  planTx().forEach(t => { if (!t.date.startsWith(S.month)) return; if (t.type === T_EXP) ex.set(t.date, (ex.get(t.date)||0) + t.amount); if (t.type === T_INC) ic.set(t.date, (ic.get(t.date)||0) + t.amount); });
  const max = Math.max(1, ...ex.values());
  const short = v => v >= 100000 ? Math.round(v/1000) + 'k' : v >= 10000 ? (v/1000).toFixed(1).replace(/\.0$/,'') + 'k' : nf.format(Math.round(v));
  let h = ['อา','จ','อ','พ','พฤ','ศ','ส'].map(d => `<span class="cw">${d}</span>`).join('') + '<span></span>'.repeat(first);
  for (let d = 1; d <= n; d++) {
    const k = S.month + '-' + pad(d), e = ex.get(k) || 0, i = ic.get(k) || 0;
    h += `<button type="button" class="cd${k === td ? ' td' : ''}${k === S.histDay ? ' on' : ''}" data-day="${k}" style="--h:${e ? (0.12 + e / max * 0.5).toFixed(2) : 0}"><b>${d}</b>${e ? `<small class="exp">${short(e)}</small>` : ''}${i ? `<small class="inc">+${short(i)}</small>` : ''}</button>`;
  }
  $('cal').innerHTML = h;
}
// รายการแบบแบ่งวัน (หัววัน วันในสัปดาห์ ยอดของวัน และเวลา) ใช้ทั้งหน้าประวัติและรายการล่าสุด
// list เรียงใหม่ไปเก่าแล้ว max = โชว์กี่รายการ ยอดที่หัววันคิดจากทุกรายการของวันนั้นเสมอ
function daysHtml(list, max = Infinity){
  const p = pendingIds(); const days = new Map();
  list.slice(0, max).forEach(t => { if (!days.has(t.date)) days.set(t.date, []); days.get(t.date).push(t); });
  return [...days].map(([d, ts]) => {
    const all = list.filter(t => t.date === d);
    const exp = sumOf(all, T_EXP);
    const inc = sumOf(all, T_INC);
    const [y,m,dd] = d.split('-').map(Number), wd = WD[new Date(y,m-1,dd).getDay()];
    return `<div class="day"><div class="dayhead"><b>${esc(dm(dd, m))}</b><span class="wd">${wd}</span><span class="dsum">${inc?`<span class="inc">+${esc(nf.format(inc))}</span>`:''}${exp?`<span class="exp">−${esc(nf.format(exp))}</span>`:''}</span></div>${ts.map(t => `<div class="trow"><span class="tm">${esc(txTime(t))}</span>${itemHtml(t,p)}</div>`).join('')}</div>`;
  }).join('');
}
function renderHistory(){
  $('histLbl').textContent = monthLabel(S.month);
  if (S.histDay && !S.histDay.startsWith(S.month)) S.histDay = '';
  const cal = S.histCal || WIDE.matches; $('cal').hidden = !cal; $('btnCal').classList.toggle('on', S.histCal);
  if (cal) renderCal();
  $('dayFilter').hidden = !S.histDay; if (S.histDay) $('dayFilterLbl').textContent = 'เฉพาะ ' + dayLabel(S.histDay);
  const mts = planTx().filter(t => t.date.startsWith(S.month)), mi = sumOf(mts, T_INC), me_ = sumOf(mts, T_EXP);
  $('histKpi').innerHTML = `<div><span>${esc(TH_MONTHS[+S.month.slice(5)-1])} รายจ่าย</span><b class="exp">${baht(me_)}</b></div><div><span>${esc(TH_MONTHS[+S.month.slice(5)-1])} รายรับ</span><b class="inc">${baht(mi)}</b></div>`;
  const q = $('search').value.trim().toLowerCase();
  const list = sortTx(planTx().filter(t => t.date.startsWith(S.histDay || S.month) && (!q || [t.cat,t.wallet,t.toWallet,t.note,t.type].join(' ').toLowerCase().includes(q))));
  if (!list.length) { $('historyList').innerHTML = `<div class="empty">ไม่มีรายการใน${S.histDay ? 'วันนี้' : 'เดือนนี้'}</div>`; return; }
  $('historyList').innerHTML = daysHtml(list);
}

/* ---------- UI: หน้าแรก ---------- */
// การ์ดใบสุดท้าย (เมนูแบบปุ่มบวกกลาง): สร้างกระเป๋า สลับลำดับ และเข้าหน้ากระเป๋าทั้งหมด
const GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
// ลูกตาข้างยอดเงิน: ซ่อน/แสดงตัวเลขของการ์ดใบนั้น (id = รหัสที่ใช้กับ cardKey)
const eyeBtn = (id, off) => `<button type="button" class="ceye" data-eye="${esc(id)}" aria-pressed="${!!off}" aria-label="${off ? 'แสดงตัวเลข' : 'ซ่อนตัวเลข'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>${off ? '<path d="m4 3 16 18"/>' : ''}</svg></button>`;
function toggleEye(id){ const c = cardStore(id); localStorage.setItem(cardKey(id), JSON.stringify({ ...c, hide: !c.hide })); renderHome(); }
const HOME_ADD = `<div class="hslide hadd"><button type="button" class="haddmain" data-wact="add"><b>+</b><span>สร้างกระเป๋าใหม่</span></button><div class="haddrow"><button type="button" data-wact="order">⇅ สลับลำดับ</button><button type="button" data-go="wallets">จัดการกระเป๋า</button></div></div>`;
// ข้อความท้ายแถว "รายการประจำ" ในตั้งค่า: รอยืนยันกี่รายการ หรือตั้งไว้กี่รายการ
const recNote = () => { const w = waitingTx().length, n = [...S.rec.values()].filter(r => !r.off).length; return w ? 'รอยืนยัน ' + w : n ? n + ' รายการ' : ''; };
// การ์ดบัญชีร่วมที่หน้าแรก: แตะเพื่อเปิด ฟันเฟืองเพื่อเปลี่ยนสี ไอคอน ข้อความ
const shCfg = id => ({ theme: '', icon: '', label: '', hide: false, show: null, ...cardStore('sh-' + id) });
// ตัวเลขย่อยบนการ์ด แยกตามชนิดบัญชี (ตัวใหญ่บนการ์ดคือยอดคงเหลืออยู่แล้ว)
const SH_FIGS = {
  [SK_DEBT]: { all: 'ยอดหนี้ทั้งหมด', paid: 'จ่ายแล้ว', last: 'จ่ายล่าสุด', mon: 'เดือนนี้จ่าย', wait: 'รอยืนยัน' },
  [SK_POOL]: { mine: 'ฉันใส่ไป', mon: 'เดือนนี้ใส่เพิ่ม', used: 'ใช้ไปแล้ว', all: 'ใส่รวมทั้งหมด', wait: 'รอยืนยัน' }
};
const shShow = (cf, kind) => (cf.show || Object.keys(SH_FIGS[kind]).slice(0, 3)).filter(k => SH_FIGS[kind][k]).slice(0, 3);
function shFigs(w, c){
  const debt = c.kind === SK_DEBT, mo = today().slice(0, 7), f = { all: num(w.info['ยอดตั้งต้น']), paid: 0, mon: 0, mine: 0, used: 0, last: '', wait: c.wait };
  [...w.tx.values()].filter(t => !t.deleted && t.status === SS_OK).forEach(t => {
    const pay = t.type === (debt ? 'จ่ายคืน' : 'ฝากเข้า');
    if (pay && t.date.startsWith(mo)) f.mon += t.amount;
    if (t.type === 'ยืม' || t.type === 'ฝากเข้า') f.all += t.amount;
    if (t.type === 'จ่ายคืน') { f.paid += t.amount; if (t.date > f.last) f.last = t.date; }
    if (t.type === 'ฝากเข้า' && t.by === me()) f.mine += t.amount;
    if (t.type === 'จ่ายออก') f.used += t.amount;
  });
  return f;
}
const shFigText = (k, v) => k === 'last' ? (v ? dm(+v.slice(8), +v.slice(5, 7)) : '–') : k === 'wait' ? v + ' รายการ' : baht(v);
const shIcon = (id, debt) => shCfg(id).icon || (debt ? 'fe:handshake' : 'fe:people-hugging');
function shTile(x){
  const w = shGet(x.id), c = shCalc(w), u = unread(w) + newTx(w).length, debt = c.kind === SK_DEBT, cf = shCfg(x.id), f = shFigs(w, c), figs = shShow(cf, c.kind);
  const pct = f.all > 0 ? Math.min(100, Math.max(0, f.paid / f.all * 100)) : 0;
  return `<div class="hshw"><div class="shc ${debt ? 'shc-debt' : 'shc-pool'}${u ? ' dot' : ''}${cf.theme ? ' shc-own' + cardBg(esc(cf.theme)) : ''}"><button type="button" class="shopen" data-shopen="${esc(x.id)}" aria-label="เปิดบัญชี ${esc(x.name)}"></button>${cardFx(cf.fx)}
    <span class="shtop"><i class="hic">${iconHtml(shIcon(x.id, debt))}</i><span><span class="snm"><small>${esc(cf.label || x.name)}</small><em>${debt ? 'บัญชีหนี้' : 'กองกลาง'}</em></span><span class="sbal"><small>${debt ? 'เหลืออีก' : 'มีอยู่ตอนนี้'}</small><b>${cf.hide ? '฿ ••••' : esc(baht(c.bal))}</b>${eyeBtn('sh-' + x.id, cf.hide)}</span></span></span>
    ${debt && f.all > 0 ? `<span class="sprog"><span class="strk"><i style="width:${pct.toFixed(1)}%"></i></span><small>จ่ายแล้ว ${Math.floor(pct)}%</small></span>` : ''}
    ${figs.length ? `<span class="sfig" style="grid-template-columns:repeat(${figs.length},minmax(0,1fr))">${figs.map(k => `<span><small>${SH_FIGS[c.kind][k]}</small><b>${cf.hide && k !== 'last' && k !== 'wait' ? '••••' : esc(shFigText(k, f[k]))}</b></span>`).join('')}</span>` : ''}</div><button type="button" class="cgear" data-shset="${esc(x.id)}" aria-label="ปรับแต่งการ์ด ${esc(x.name)}">${GEAR}</button></div>`;
}
// การ์ดบัตรเครดิต: ต้องสูงเท่าการ์ดกระเป๋าใบอื่น (ชื่อ ยอด ตัวเลข 1 แถว) การ์ดทุกใบยืดตามใบที่สูงสุด อย่าเพิ่มแถว
// ตัวเลขใหญ่ = วงเงินเหลือ (ยังไม่ตั้งวงเงิน = ยอดที่ค้าง) แตะบิล = จ่ายบิล แตะผ่อน = รายการผ่อน
// ยังไม่ได้เลือกตัวเลขเอง และมีของผ่อนอยู่: ช่องที่ 3 เป็นผ่อนคงเหลือ
const cardShow = (w, cf) => { const f = figShow(cf, CARD_T); if (!cf.showC && instPlans(w.name).some(p => p.left)) f[2] = 'inst'; return f; };
function creditSlide(w, v, p, cf){
  const c = cardFigs(w, v), lim = w.limit || 0, big = lim ? c.left : v > 0 ? v : c.owe, txt = baht(big), pct = lim ? Math.max(0, Math.min(100, c.left / lim * 100)) : 0; // หลอด = วงเงินที่เหลือ เต็มตอนยังไม่ใช้
  const figs = cardShow(w, cf);
  const val = k => cf.hide ? '••••' : esc(baht(k in c ? c[k] : p[k]));
  const fig = k => { const act = k === 'inst' && c.inst ? 'insts' : (k === 'bill' || k === 'next' || k === 'owe') && c[k] > 0 ? 'paycard' : '';
    const lbl = k === 'bill' && c.bill > 0 && c.due ? `<span>${c.late ? 'เลยวันจ่าย' : 'จ่ายก่อน'}</span> ${esc(shortDay(c.due))}` : CC_FIGS[k];
    return act ? `<button type="button" data-${act}="${esc(w.id)}"><small>${lbl}</small><b>${val(k)} ›</b></button>` : `<div><small>${lbl}</small><b>${val(k)}</b></div>`; };
  // การ์ดสูง (มีกระเป๋าออม/ลงทุน): ตัวเลขแถวกลาง ปุ่มตั้งค่าแถวล่างตลอด  การ์ดเตี้ย: โชว์อย่างเดียว ยังไม่ตั้งค่า = ปุ่ม ตั้งแล้ว = ตัวเลข (ตั้งค่าต่อได้จากฟันเฟือง)
  const unset = !lim && !w.close && !w.due && !cf.showC;
  const row = (figs.length ? `<div class="hk${unset ? ' tallonly' : ''}" style="grid-template-columns:repeat(${figs.length},minmax(0,1fr))">${figs.map(fig).join('')}</div>` : '')
    + `<button type="button" class="ccset${unset || !figs.length ? '' : ' tallonly'}" data-cardset="${esc(w.id)}">${iconHtml('li:pen-line')}<span>ตั้งวงเงินและรอบบิล</span></button>`;
  return `<div class="hero homehero hslide credit${cardBg(esc(cf.theme))}" data-wid="${esc(w.id)}">${cardFx(cf.fx)}${cardPet(w.id, cf) ? `<img class="cpet${petMove(cardPet(w.id, cf))}" src="icons/fe/${cardPet(w.id, cf)}.webp" alt="" width="60" height="60" draggable="false">` : ''}<button type="button" class="cgear" data-cset="${esc(w.id)}" aria-label="ปรับแต่งการ์ด ${esc(w.name)}">${GEAR}</button>
    <span class="ccname">${wicHtml(w)}<span>${esc(cf.label || w.name)}</span></span><small class="cclbl">${lim ? 'วงเงินเหลือ' : v > 0 ? 'ยอดในบัตร' : 'ค้างจ่าย'}</small><strong class="${lim && c.left < 0 && !cf.hide ? 'neg' : ''}${cf.hide ? '' : txt.length > 11 ? ' xlong' : txt.length > 7 ? ' long' : ''}"><b>${cf.hide ? '฿ ••••' : esc(txt)}</b>${eyeBtn(w.id, cf.hide)}</strong>${lim ? `<div class="ccfull"><small>วงเงินเต็ม <b>${cf.hide ? '••••' : esc(baht(lim))}</b></small></div><i class="ccbar"><b style="width:${cf.hide ? 100 : pct.toFixed(1)}%"></b></i>` : ''}${row}</div>`;
}
const dueText = c => c.late ? `<span>เลยวันจ่ายแล้ว</span> ${esc(shortDay(c.due))}` : `<span>จ่ายภายใน</span> ${esc(shortDay(c.due))}`;
/* แถบแจ้งเตือนใต้การ์ด: เพิ่มเรื่องใหม่ได้ที่ notices() โดยคืน
   { lv: 'late' แดง | 'now' ส้ม | 'soon' เหลือง, days: อีกกี่วัน (0 = วันนี้, ติดลบ = เลยมาแล้ว) หรือ badge: ข้อความแทนวัน,
     pic: ชื่อรูปใน icons/fe, mark: รูปเล็กมุมขวา, title, sub: HTML, attr: data-* ที่เปิดตอนแตะ, val: ค่าปุ่มในหน้าต่างเตือน (มีเฉพาะบิลบัตร) }
   ในแถบเรียงแดง ส้ม เหลือง เรื่องที่ใส่ก่อนใน notices() อยู่ก่อน */
const NT_WORDS = { th: ['อีก', 'วัน', 'เลย', 'วันนี้'], en: ['in', 'days', 'late', 'Today'], zh: ['还有', '天', '逾期', '今天'] }[I18.LANG] || ['in', 'days', 'late', 'Today'];
const daysTo = d => Math.round((Date.parse(d) - Date.parse(today())) / 864e5), dayLv = n => n < 0 ? 'late' : n ? 'soon' : 'now';
const NT_LV = { late: 0, now: 1, soon: 2 }, NT_MAX = 8, NT_BUDGET = 80; // เตือนงบเมื่อใช้ถึงกี่ %
function notices(b = balances()){
  const cards = freeMoney(b).cards, hid = w => w && cardCfg(w.id).hide, m = (w, v) => hid(w) ? '฿ ••••' : esc(baht(v)), out = [];
  // 1. บิลบัตรใกล้ถึงวันจ่าย
  dueBills(cards).forEach(([w, c]) => { const days = daysTo(c.due);
    out.push({ lv: dayLv(days), days, pic: cardPet(w.id, cardCfg(w.id)), title: `<span>จ่ายบิล</span> <span data-raw>${esc(cardCfg(w.id).label || w.name)}</span>`,
      sub: `<b>${m(w, c.bill)}</b> ${autoOn(w) && days >= 0 ? `<span>หักเองจาก</span> <span data-raw>${esc(w.payer)}</span>` : `<span>${days < 0 ? 'ครบกำหนด' : 'ภายใน'}</span> ${esc(shortDay(c.due))}`}`, attr: `data-paycard="${esc(w.id)}"`, val: autoOn(w) && days > 0 ? '' : 'p:' + w.id }); });
  // 2. เงินในกระเป๋าที่ใช้จ่ายบิลไม่พอ (รวมบิลทุกใบที่จ่ายจากกระเป๋านั้น) รู้ตั้งแต่บิลออก
  const need = new Map(); cards.filter(([, c]) => c.bill > 0).forEach(([w, c]) => { const n = payFrom(w), o = need.get(n) || { sum: 0, due: '' }; o.sum += c.bill; if (c.due && (!o.due || c.due < o.due)) o.due = c.due; need.set(n, o); });
  need.forEach((o, n) => { const w = walletList().find(x => x.name === n), miss = Math.round((o.sum - (b.get(n) || 0)) * 100) / 100; if (!w || miss <= 0) return;
    const days = o.due ? daysTo(o.due) : null;
    out.push({ lv: days !== null && days < 0 ? 'late' : 'now', days, badge: days === null ? '!' : '', pic: 'money-bag', mark: 'warning', title: 'เงินไม่พอจ่ายบิลบัตร', sub: `<span data-raw>${esc(n)}</span> <span>ขาดอีก</span> <b>${m(w, miss)}</b>`, attr: `data-topup="${esc(w.id)}" data-miss="${miss}"` }); });
  // 3. รายการประจำใกล้ถึง 7 วัน (รอบสั้นอย่างรายสัปดาห์เตือนแค่วันก่อน รายวันไม่เตือน) รายรับไม่เตือน
  const seen = new Set(); upcoming(7).forEach(({ rc, d }) => { if (seen.has(rc.id) || rc.type === T_INC) return; const days = daysTo(d), cyc = rc.unit === 'วัน' ? rc.every : rc.unit === 'สัปดาห์' ? rc.every * 7 : 30;
    if (cyc < 7 || (cyc <= 7 && days > 1)) return; seen.add(rc.id);
    out.push({ lv: 'soon', days, pic: 'spiral-calendar', title: `<span data-raw>${esc(rc.name)}</span>`, sub: `<b>${m(walletList().find(x => x.name === rc.wallet), rc.amount)}</b> <span>ถึงกำหนด</span> ${esc(shortDay(d))}`, attr: 'data-go="rec" data-ptab="m"' }); });
  // 4. งบใกล้หมด: งบเดือน ถ้าหมวดนั้นไม่มีงบเดือนใช้งบปี
  const ym = today().slice(0, 7), sm = spentBy(ym), sy = spentBy(ym.slice(0, 4)), left = daysTo(dayIn(+ym.slice(0, 4), +ym.slice(5) - 1, 31));
  catList(T_EXP).map(c => { const yr = !c.budget, bud = c.budget || c.budgetY || 0; return { c, yr, bud, used: (yr ? sy : sm).get(c.name) || 0 }; }).filter(o => o.bud && o.used / o.bud * 100 >= NT_BUDGET).sort((x, y) => y.used / y.bud - x.used / x.bud)
    .forEach(({ c, yr, bud, used }) => { const over = used > bud, full = used >= bud, v = Math.round(Math.abs(bud - used) * 100) / 100;
      out.push({ lv: over ? 'late' : 'soon', badge: Math.floor(used / bud * 100) + '%', pic: 'money-with-wings', title: `<span>${over ? 'เกินงบ' : full ? 'งบหมดแล้ว' : 'งบใกล้หมด'}</span> <span>${esc(c.name)}</span>`,
        sub: `<span>${over ? 'เกินมา' : 'ใช้ได้อีก'}</span> <b>${esc(baht(v))}</b>${yr ? ' · <span>งบปีนี้</span>' : left > 0 ? ` · <span data-raw>${I18.LANG === 'en' ? `${left} day${left === 1 ? '' : 's'} left` : `${NT_WORDS[0]} ${left} ${NT_WORDS[1]}`}</span>` : ''}`, attr: 'data-ntbudget="1"' }); });
  return out.sort((x, y) => NT_LV[x.lv] - NT_LV[y.lv]).slice(0, NT_MAX);
}
const NT_STARS = '<i class="nstars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></i>';
// pick = ใช้ในหน้าต่าง (ปุ่มส่งค่า val) ไม่ใส่ = แถบในหน้าแรก, dup = แผ่นซ้ำท้ายแถวให้เลื่อนวนได้
const noticeHtml = (n, pick, dup) => { const [pre, day, late, now] = NT_WORDS, mark = n.mark || 'bell';
  return `<button ${pick ? `value="${esc(n.val)}" formnovalidate` : `type="button" ${n.attr}`}${dup ? ' tabindex="-1" aria-hidden="true"' : ''} class="notice ${n.lv}">${NT_STARS}<span class="npic">${n.pic ? `<img src="icons/fe/${esc(n.pic)}.webp" alt="" width="52" height="52" draggable="false"><img class="nbell" src="icons/fe/${mark}.webp" alt="" width="26" height="26" draggable="false">` : '<img class="nbell big" src="icons/fe/bell.webp" alt="" width="46" height="46" draggable="false">'}</span>
    <span class="nmid"><b>${n.title}</b><small>${n.sub}</small></span><span class="nday" data-raw>${n.badge ? `<b class="nw">${esc(n.badge)}</b>` : n.days ? `<small>${n.days < 0 ? late : pre}</small><b>${Math.abs(n.days)}</b><small>${day === 'days' && Math.abs(n.days) === 1 ? 'day' : day}</small>` : `<b class="nw">${now}</b>`}</span></button>`; };
// แถบเลื่อน: ปัดเองได้ และเลื่อนเองทุก 4.5 วินาที แตะหรือปัดแล้วหยุดรอ 8 วินาที
let ntAt = 0, ntHold = 0;
const ntCar = () => $('homeNotices').querySelector('.ntcar'), ntStep = car => car.clientWidth + 10;
function ntDots(){ $('homeNotices').querySelectorAll('.ntdots i').forEach((x, i) => x.classList.toggle('on', i === ntAt)); }
function renderNotices(b){
  const ns = notices(b), many = ns.length > 1, el = $('homeNotices');
  const html = !ns.length ? '' : `<div class="ntcar">${ns.map(n => noticeHtml(n)).join('')}${many ? noticeHtml(ns[0], false, true) : ''}</div>${many ? `<div class="ntdots" aria-hidden="true">${ns.map(() => '<i></i>').join('')}</div>` : ''}`;
  if (el._html === html) return; // ไม่วาดซ้ำ ภาพเคลื่อนไหวและตำแหน่งจะได้ไม่สะดุด
  el._html = html; el.innerHTML = html; if (!many) { ntAt = 0; return; }
  const car = ntCar(); let tm; ntAt = Math.min(ntAt, ns.length - 1); car.scrollLeft = ntAt * ntStep(car); ntDots();
  car.addEventListener('scroll', () => { clearTimeout(tm); tm = setTimeout(() => { if (!car.clientWidth) return;
    let i = Math.round(car.scrollLeft / ntStep(car)); if (i >= ns.length) { i = 0; car.scrollTo({ left: 0, behavior: 'instant' }); } ntAt = i; ntDots(); }, 100); }, { passive: true });
  for (const ev of ['touchstart', 'touchmove', 'pointerdown', 'wheel', 'focusin', 'pointermove']) car.addEventListener(ev, () => { ntHold = Date.now() + 8000; }, { passive: true });
}
// เปิดแอปค้างข้ามเที่ยงคืน: รายการประจำของวันใหม่ต้องลงเอง และการเตือนของวันเก่าต้องหายไป
let curDay = today();
async function dayCheck(){
  const td = today(); if (td === curDay) return; const was = curDay; curDay = td;
  if (S.month === was.slice(0, 7)) S.month = td.slice(0, 7);
  if (S.mode === 'demo') await runRecurring(); else scheduleSync(0); // โหมด Google ลงรายการประจำหลังดึงชีตเสร็จ
  renderAll(); setTimeout(billRemind, 800);
}
function ntTick(){
  dayCheck();
  const car = S.view === 'home' && !document.hidden && Date.now() > ntHold && !document.querySelector('dialog[open]') && !matchMedia('(prefers-reduced-motion:reduce)').matches && ntCar();
  if (car && car.children.length > 1 && car.clientWidth) car.scrollTo({ left: (Math.round(car.scrollLeft / ntStep(car)) + 1) * ntStep(car), behavior: 'smooth' });
}
// เงินไม่พอจ่ายบิล: เปิดหน้าโอนเข้ากระเป๋านั้น ใส่ยอดที่ขาดให้ (มีกระเป๋าเดียว = บันทึกรายรับ)
function openTopup(id, miss){
  const w = S.wallets.get(id); if (!w) return; const b = balances(), from = walletList().filter(x => x.id !== id && !isCard(x)).sort((x, y) => (b.get(y.name) || 0) - (b.get(x.name) || 0))[0];
  resetForm(); if (from) { S.type = T_TRF; S.wallet = from.name; S.toWallet = w.name; } else { S.type = T_INC; S.wallet = w.name; }
  $('amount').value = String(miss); openEntry(); renderEntry();
}
// เปิดแอปแล้วใกล้ถึงวันจ่ายบัตร (7 วัน) หรือเลยกำหนด: เตือนวันละครั้ง ส่วนแถวในหน้าแรกอยู่จนกว่าจะจ่าย
function billRemind(tries = 0){
  if (S.syncing && tries < 8) return setTimeout(() => billRemind(tries + 1), 1000); // รอซิงค์ก่อน เผื่อจ่ายจากเครื่องอื่นแล้ว
  const key = 'billRemind:' + curBookId(), td = today(); if (S.view !== 'home' || pendingJoin() || document.querySelector('dialog[open]') || localStorage.getItem(key) === td) return;
  const ns = notices().filter(n => n.val); if (!ns.length) return; localStorage.setItem(key, td);
  dialog(`<h3>${ns.some(n => n.days < 0) ? 'เลยวันจ่ายบัตรแล้ว' : 'ใกล้ถึงวันจ่ายบัตร'}</h3>
    <div class="nlist">${ns.map(n => noticeHtml(n, true)).join('')}</div>
    <p>แตะบัตรเพื่อบันทึกว่าจ่ายแล้ว</p>
    <div class="dact"><button class="btn primary" value="no" formnovalidate>ไว้ทีหลัง</button></div>`, v => { if (s(v).startsWith('p:')) payCardDialog(v.slice(2)); });
}
const dueBills = (cards = freeMoney().cards) => { const soon = ymd(new Date(Date.now() + 7 * 864e5)); return cards.filter(([, c]) => c.bill > 0 && c.due && c.due <= soon); };
// จ่ายบิล = โอนเข้าบัตร ไม่นับเป็นรายจ่ายซ้ำ
function payCardDialog(id){
  const w = S.wallets.get(id); if (!w) return;
  const b = balances(), c = cardFigs(w, b.get(w.name) || 0), ws = walletList().filter(x => !isCard(x)), from = payFrom(w), split = c.bill > 0 && c.next > 0;
  if (!ws.length) { toast('ยังไม่มีกระเป๋า เพิ่มที่แท็บกระเป๋า', true); return; }
  const first = c.bill || c.owe;
  dialog(`<h3><span>จ่ายบิล</span> <span data-raw>${esc(w.name)}</span></h3>
    ${split ? `<div class="seg retseg"><label><input type="radio" name="pay" value="${c.bill}" checked><span>ยอดบิล <b>${esc(baht(c.bill))}</b></span></label><label><input type="radio" name="pay" value="${c.owe}"><span>ค้างทั้งหมด <b>${esc(baht(c.owe))}</b></span></label></div>` : ''}
    <label><span>จำนวนเงิน</span><input name="amt" inputmode="decimal" required value="${first || ''}" placeholder="0"></label>
    <label><span>จ่ายจากกระเป๋า</span><select name="from">${ws.map(x => `<option value="${esc(x.name)}"${x.name === from ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label><span>วันที่จ่าย</span><input type="date" name="date" required max="${today()}" value="${today()}"></label>
    <p class="typehint" id="payHint" aria-live="polite"></p>
    ${w.due && !autoOn(w) ? `<label class="chk"><input type="checkbox" name="auto"${w.payer ? '' : ' checked'}> <span>รอบต่อไปหักจากกระเป๋านี้ให้เองทุกวันที่</span> ${w.due}</label>` : ''}
    <p>บันทึกเป็นการโอน ไม่นับเป็นรายจ่ายซ้ำ เพราะของที่ซื้อจดไปแล้ว</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">จ่ายแล้ว</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const amount = parseAmount(f.amt.value); if (!(amount > 0)) { toast('ใส่จำนวนเงินก่อน'); return; }
    const now = nowStamp();
    await saveObj('tx', { id: uid(), createdAt: now, updatedAt: now, status: ST_OK, recId: '', deleted: false, date: f.date.value || today(), time: now.slice(11, 16), type: T_TRF, amount, cat: '', wallet: f.from.value, toWallet: w.name, note: 'จ่ายบิลบัตร' });
    if (f.auto) await saveObj('wallets', { ...S.wallets.get(id), payer: f.from.value, auto: f.auto.checked ? ymd(new Date(Date.now() + 864e5)) : '' });
    renderAll(); toast('บันทึกการจ่ายบิลแล้ว');
  });
  const f = $('dlgForm'), hint = () => { const have = b.get(f.from.value) || 0, a = parseAmount(f.amt.value) || 0, left = Math.round((have - a) * 100) / 100;
    $('payHint').innerHTML = left < 0 ? `<b class="exp"><span>เงินในกระเป๋านี้ไม่พอ มี</span> ${esc(baht(have))}</b>` : `<span>จ่ายแล้วกระเป๋านี้เหลือ</span> ${esc(baht(left))}`; };
  f.amt.oninput = () => { f.querySelectorAll('[name=pay]').forEach(x => { x.checked = +x.value === parseAmount(f.amt.value); }); hint(); };
  f.from.onchange = hint; f.querySelectorAll('[name=pay]').forEach(x => { x.onchange = () => { f.amt.value = x.value; hint(); }; }); hint();
}
function instListDialog(id){
  const w = S.wallets.get(id); if (!w) return; const ps = instPlans(w.name);
  dialog(`<h3>รายการผ่อน <span data-raw>${esc(w.name)}</span></h3>
    <div class="bklist">${ps.map(p => `<button class="bk" value="i:${esc(p.id)}" formnovalidate><b data-raw>${esc(p.name)}</b><small>${p.left ? `<span>งวดที่</span> ${p.n - p.leftN}/${p.n} · <span>เหลืออีก</span> ${esc(baht(p.left))}` : 'ผ่อนครบแล้ว'}</small></button>`).join('')}</div>
    <div class="dact"><button class="btn" value="no" formnovalidate>ปิด</button></div>`, v => { if (s(v).startsWith('i:')) instDialog(v.slice(2)); });
}
function instDialog(pid){
  const p = instPlans().find(x => x.id === pid); if (!p) return; const td = today(), cs = catList(T_EXP).map(c => c.name); if (!cs.includes(p.cat)) cs.unshift(p.cat);
  dialog(`<h3><span>${p.int ? 'ผ่อน' : 'ผ่อน 0%'}</span> ${p.n} <span>เดือน</span></h3>
    <div class="kpis"><div><span>ราคาเต็ม</span><b>${esc(baht(p.total - p.int))}</b></div><div><span>งวดที่</span><b>${p.n - p.leftN}/${p.n}</b></div><div><span>เหลืออีก</span><b>${esc(baht(p.left))}</b></div></div>
    ${p.int ? `<p><span>ดอกเบี้ยรวม</span> ${esc(baht(p.int))}</p>` : ''}
    <label><span>โน้ต</span><input name="note" maxlength="120" value="${esc(p.txs[0].note)}"></label>
    <label><span>หมวด</span><select name="cat">${cs.map(c => `<option value="${esc(c)}"${c === p.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <div class="cclist inl">${p.txs.map(t => `<div class="ccrow${t.date > td ? '' : ' past'}"><span>${instOf(t).k}. ${esc(dayLabel(t.date))}</span><b>${esc(baht(t.amount))}</b></div>`).join('')}</div>
    <p>ถ้าราคาหรือจำนวนเดือนผิด ให้ลบแล้วบันทึกใหม่</p>
    <div class="dact"><button class="btn danger" value="del" formnovalidate>ลบทุกงวด</button><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v !== 'ok' && v !== 'del') return;
    const ch = v === 'del' ? { deleted: true } : { note: f.note.value.trim(), cat: f.cat.value };
    for (const t of p.txs) await saveObj('tx', { ...S.tx.get(t.id), ...ch, updatedAt: nowStamp() });
    renderAll(); toast(v === 'del' ? 'ลบแล้ว' : 'แก้ไขแล้ว');
  });
  const f = $('dlgForm'); f.querySelector('[value=del]').onclick = async e => { e.preventDefault(); if (await askDelete('ลบรายการผ่อนนี้?', 'ลบทุกงวด รวมงวดที่ผ่านมาแล้ว วงเงินจะกลับมาเต็ม')) $('dlg').close('del'); };
}
// ช่องของบัตรเครดิต ใช้ทั้งตอนสร้างกระเป๋าและตอนตั้งค่าทีหลัง
const daySel = (name, cur) => `<select name="${name}"><option value="">ยังไม่ตั้ง</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}"${cur === i + 1 ? ' selected' : ''}>${i + 1}</option>`).join('')}</select>`;
const cardFields = w => `<label><span>วงเงินบัตร</span><input name="limit" inputmode="decimal" placeholder="เช่น 50000" value="${w.limit || ''}"></label>
    <div class="ccdays"><label><span>ตัดรอบทุกวันที่</span>${daySel('close', w.close)}</label><label><span>จ่ายบิลทุกวันที่</span>${daySel('due', w.due)}</label></div>
    <p>ดูวันได้จากใบแจ้งยอดหรือแอปธนาคาร เดือนที่ไม่มีวันนั้นใช้วันสิ้นเดือน</p>`;
// จ่ายบิลจากกระเป๋าไหน และหักเองหรือเตือนให้กดจ่าย (ยังไม่เคยเลือก = หักเอง)
const payFields = w => `<label><span>จ่ายบิลจากกระเป๋า</span><select name="payer">${walletList().filter(x => !isCard(x)).map(x => `<option value="${esc(x.name)}"${x.name === payFrom(w) ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label class="chk"><input type="checkbox" name="auto"${autoOn(w) || !w.payer ? ' checked' : ''}> ถึงวันจ่ายแล้วหักจากกระเป๋านี้ให้เอง</label>
    <p>บันทึกเป็นการโอน ไม่ติ๊ก = แอปเตือนให้กดจ่ายเอง ถ้าเงินในกระเป๋าไม่พอ แอปจะไม่หักและเตือนแทน</p>`;
const payVals = (f, w = {}) => f.due.value ? { payer: f.payer.value, auto: f.auto.checked && f.payer.value ? (autoOn(w) && w.payer === f.payer.value && w.auto) || today() : '' } : { payer: '', auto: '' };
const cardVals = f => ({ limit: Math.max(0, parseAmount(f.limit.value) || 0), close: monthDay(f.close.value), due: monthDay(f.due.value) });
function cardSetupDialog(id){
  const w = S.wallets.get(id); if (!w) return; const bal = balances().get(w.name) || 0;
  // เคยใส่วงเงินเป็นยอดเงินของกระเป๋า: ย้ายมาเป็นวงเงินให้ ส่วนที่ใช้ไปคือยอดค้าง
  const base = Math.round(((w.opening || 0) + liveTx().filter(t => t.type === T_ADJ && t.wallet === w.name).reduce((a, t) => a + t.amount, 0)) * 100) / 100;
  const moved = !w.limit && base > 0 && (w.opening > 0 || bal > 0), owe = Math.round((moved ? base - bal : -bal) * 100) / 100;
  dialog(`<h3>ตั้งค่าบัตร <span data-raw>${esc(w.name)}</span></h3>
    ${moved ? `<p class="ccnote"><span>ยอดเงินที่เคยใส่ไว้ในบัตรนี้น่าจะเป็นวงเงิน แอปจึงย้ายมาเป็นวงเงินให้ ตรวจดูแล้วกดบันทึก</span></p>` : ''}
    ${cardFields({ ...w, limit: moved ? base : w.limit })}
    ${payFields(w)}
    <label><span>${instPlans(w.name).some(p => p.left) ? 'ยอดที่ค้างบัตรตอนนี้ (ไม่รวมผ่อนที่ยังไม่ถึงงวด)' : 'ยอดที่ค้างบัตรตอนนี้'}</span><input name="owe" inputmode="decimal" placeholder="0" value="${owe || ''}"></label>
    <p>ถ้าแก้ยอดค้าง ส่วนต่างจะนับเป็นยอดบิลรอบนี้ ไม่เป็นรายจ่าย</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const raw = f.owe.value.trim(), neg = /^[-−]/.test(raw), n = raw ? parseAmount(raw.replace(/^[-−]/, '')) : 0;
    if (!isFinite(n)) { toast('ตัวเลขไม่ถูกต้อง', true); return; }
    await saveObj('wallets', { ...S.wallets.get(id), ...cardVals(f), ...payVals(f, w), opening: Math.round(((w.opening || 0) - (neg ? -n : n) - bal) * 100) / 100 });
    renderAll(); toast('บันทึกแล้ว'); if (S.mode === 'demo') runRecurring();
  });
  const f = $('dlgForm'); f.auto.onchange = () => { f.due.required = f.auto.checked; if (f.auto.checked && !f.due.value) f.due.reportValidity(); }; f.due.required = autoOn(w);
}
function renderHome(){
  const ws = walletList(), b = balances();
  $('bookBtn').innerHTML = `<span>${esc(curBook().name)}</span><i>▾</i>`;
  if (!ws.length) { $('homeCar').innerHTML = '<div class="hero"><span>ยังไม่มีกระเป๋า</span><button type="button" class="hwal" data-go="wallets"><span>เพิ่มกระเป๋า</span><i>›</i></button></div>'; $('homeDots').innerHTML = ''; }
  else {
    let idx = ws.findIndex(w => w.id === S.homeWal); if (idx < 0) { idx = 0; S.homeWal = ws[0].id; }
    const addCard = navCenter(), onAdd = addCard && !!S.homeAdd, pos = onAdd ? ws.length : idx, last = ws.length - (addCard ? 0 : 1);
    const per = walletFigs();
    const holds = cardHolds(b), sig = ws.map(w => w.id + ':' + (b.get(w.name) || 0) + ':' + (holds.get(w.name) || 0) + ':' + JSON.stringify(per.get(w.name)) + JSON.stringify(cardCfg(w.id)) + (w.inv ? JSON.stringify([w.type, invOf(w)]) : '') + (isCard(w) ? JSON.stringify([w.limit, cardFigs(w, b.get(w.name) || 0)]) : '')).join('|') + (addCard ? '|+' : '');
    const car = $('homeCar');
    if (car.dataset.sig !== sig) {
      car.dataset.sig = sig;
      car.innerHTML = ws.map(w => { const real = b.get(w.name) || 0, p = per.get(w.name), cf = cardCfg(w.id); if (isCard(w)) return creditSlide(w, real, p, cf);
        const hold = holds.get(w.name) || 0, v = Math.round((real - hold) * 100) / 100; // ตัวเลขใหญ่ = เงินที่ใช้ได้หลังกันจ่ายบัตร
        const st = saveType(w), names = figsFor(w, st), figs = figPick(w, cf, st), iv = st === 'ลงทุน' ? invOf(w) : null, num_ = (v < 0 ? '−' : '') + '฿' + nf.format(Math.abs(v));
        const fig = k => k === 'pc' ? (p.pr > 0 ? (p.rt > 0 ? '+' : '') + nf.format(Math.round(p.rt / p.pr * 1000) / 10) + '%' : '–') : k === 'rt' || k === 'rm' ? signed(p[k]) : baht(p[k]);
        return `<div class="hero homehero hslide${cardBg(esc(cf.theme))}" data-wid="${esc(w.id)}">${cardFx(cf.fx)}${cardPet(w.id, cf) ? `<img class="cpet${petMove(cardPet(w.id, cf))}" src="icons/fe/${cardPet(w.id, cf)}.webp" alt="" width="60" height="60" draggable="false">` : ''}<button type="button" class="cgear" data-cset="${esc(w.id)}" aria-label="ปรับแต่งการ์ด ${esc(w.name)}">${GEAR}</button>
          <span>${wicHtml(w)}${esc(cf.label || w.name)}${!cf.label && w.type && w.type !== w.name ? ' · ' + esc(w.type) : ''}</span><strong class="${v < 0 && !cf.hide ? 'neg' : ''}${!cf.hide && num_.length > 11 ? ' long' : ''}"><b>${cf.hide ? '฿ ••••' : esc(num_)}</b>${eyeBtn(w.id, cf.hide)}</strong>${hold ? `<div class="hold">${cf.hide ? '<div><small>กันเงินไว้จ่ายบัตรแล้ว</small></div>' : `<div><small>ในบัญชี</small> <b>${esc(baht(real))}</b></div><div><small>กันไว้จ่ายบัตร</small> <b>${esc(baht(hold))}</b></div>`}</div>` : ''}
          ${figs.length ? `<div class="hk" style="grid-template-columns:repeat(${figs.length},minmax(0,1fr))">${figs.map(k => INV_FIGS[k] && st === 'ลงทุน' ? `<button type="button" data-inv="${esc(w.id)}"><small>${invLbl(k, cf.hide ? null : iv)}</small><b data-raw>${cf.hide ? '••••' : esc(invTxt(k, iv))} ›</b></button>` : `<div><small>${names[k]}</small><b>${cf.hide ? '••••' : esc(fig(k))}</b></div>`).join('')}</div>` : ''}${st ? `<div class="hret"><button type="button" data-ret="${esc(w.name)}" data-pl="gain">${iconHtml('li:trending-up')}<span>${st === 'ออม' ? 'บันทึกดอกเบี้ย' : 'บันทึกกำไร'}</span></button><button type="button" data-ret="${esc(w.name)}" data-pl="loss">${iconHtml('li:trending-down')}<span>บันทึกขาดทุน</span></button></div>` : ''}</div>`; }).join('') + (addCard ? HOME_ADD : '');
      requestAnimationFrame(() => { car.scrollLeft = pos * car.clientWidth; });
    }
    { const th = cardCfg(ws[idx].id).theme || 'navy'; document.body.dataset.tint = isHex(th) ? 'custom' : th;
      if (isHex(th)) { document.body.style.setProperty('--t1', th); document.body.style.setProperty('--t2', th); } else { document.body.style.removeProperty('--t1'); document.body.style.removeProperty('--t2'); } }
    $('homeDots').innerHTML = last > 0 ? ws.map((w, i) => `<button type="button" class="${i === pos ? 'on' : ''}" data-hw="${i}" aria-label="${esc(w.name)}"></button>`).join('') + (addCard ? `<button type="button" class="dplus${onAdd ? ' on' : ''}" data-hw="${ws.length}" aria-label="สร้างกระเป๋าใหม่">+</button>` : '') : '';
    $('carPrev').hidden = pos === 0; $('carNext').hidden = pos >= last;
  }
  const sh = [...S.shared.values()].filter(x => !x.hidden);
  // วาดใหม่แล้วคงตำแหน่งที่เลื่อนไว้
  const shPos = ($('homeShared').querySelector('.hshared') || {}).scrollLeft || 0;
  $('homeShared').innerHTML = (sh.length ? `<div class="hshared${sh.length > 1 ? ' many' : ''}">${sh.map(shTile).join('')}</div>` : '');
  if (shPos) $('homeShared').querySelector('.hshared').scrollLeft = shPos;
  renderNotices(b);
  const ym = today().slice(0, 7), recent = sortTx(planTx().filter(t => t.date.startsWith(ym))); // เหมือนหน้าประวัติของเดือนนี้ (รวมงวดผ่อนล่วงหน้าของเดือนนี้) ทุกกระเป๋า ไม่เปลี่ยนตามการ์ดที่เลือก
  renderAsk();
  $('homeList').innerHTML = recent.length ? daysHtml(recent, 10) : '<div class="empty">เดือนนี้ยังไม่มีรายการ กดปุ่ม + เพื่อเริ่มบันทึก</div>';
}
/* ---------- ถามผู้ช่วย Gemini ที่หน้าแรก ---------- */
// ส่งไปเฉพาะตัวเลขสรุป (รายเดือน รายหมวด กระเป๋า งบ) ไม่ส่งรายการทีละรายการ
const ASK_CHIPS = ['สรุปรายรับรายจ่ายเดือนนี้', 'ช่วงนี้ใช้เงินเป็นยังไง', 'ลดค่าใช้จ่ายตรงไหนได้บ้าง', 'เดือนนี้ใช้เกินงบไหม', 'เทียบกับเดือนที่แล้ว'];
const ASK_LANG = { th: 'ภาษาไทย', en: 'English', zh: '简体中文' };
function finSummary(){
  const td = today(), ym = td.slice(0, 7), tx = planTx(), r2 = v => Math.round(v * 100) / 100;
  const months = []; { const d = new Date(td + 'T00:00:00'); d.setDate(1); for (let k = 0; k < 6; k++) { months.unshift(d.toISOString().slice(0, 7) === ym ? ym : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1); } }
  const m = new Map(months.map(x => [x, { month: x, income: 0, expense: 0, count: 0, expenseByCategory: {}, incomeByCategory: {} }]));
  tx.forEach(t => { const o = m.get(t.date.slice(0, 7)); if (!o) return;
    if (t.type === T_EXP) { o.expense += t.amount; o.count++; o.expenseByCategory[t.cat || '-'] = (o.expenseByCategory[t.cat || '-'] || 0) + t.amount; }
    if (t.type === T_INC) { o.income += t.amount; o.count++; o.incomeByCategory[t.cat || '-'] = (o.incomeByCategory[t.cat || '-'] || 0) + t.amount; } });
  const mm = [...m.values()].map((o, i, a) => { const keep = i >= a.length - 2; o.income = r2(o.income); o.expense = r2(o.expense);
    if (!keep) { delete o.expenseByCategory; delete o.incomeByCategory; } else { for (const k of ['expenseByCategory', 'incomeByCategory']) o[k] = Object.fromEntries(Object.entries(o[k]).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([a, b]) => [a, r2(b)])); }
    return o; });
  const b = balances(), d = new Date(td + 'T00:00:00'), dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const thisM = m.get(ym) || {}, budgets = catList(T_EXP).filter(c => c.budget).map(c => ({ category: c.name, budget: c.budget, spent: r2((thisM.expenseByCategory || {})[c.name] || 0) }));
  const days = {}; tx.forEach(t => { if (t.type === T_EXP && t.date <= td && t.date > new Date(d.getTime() - 14 * 864e5).toISOString().slice(0, 10)) days[t.date] = r2((days[t.date] || 0) + t.amount); });
  for (const o of mm) { const f = flows(tx.filter(t => t.date.startsWith(o.month))); Object.assign(o, { savedOrInvested: f.saved, returnsIncludedInIncomeAndSaved: f.ret, investmentLossNotInExpense: f.loss, lentOut: f.lend, loanRepaid: f.back, borrowed: f.bor, borrowedRepaid: f.rep, leftOver: r2(f.left) }); }
  const fm = freeMoney(b);
  return { creditCards: fm.cards.map(([w, c]) => ({ name: w.name, creditLimit: w.limit || null, owedTotal: c.owe, currentBillUnpaid: c.bill, billDue: c.due || null, onNextBill: c.next, futureInstallmentsNotYetDue: c.inst })), spendableAfterCardDebt: fm.free, loansStillOwedToUser: r2(sumLeft(owing())), userDebts: debts().list.map(o => ({ name: o.name, left: o.left })), stillToPayThisMonth: monthDue().left, today: td, dayOfMonth: d.getDate(), daysInMonth: dim, currency: 'THB', months: mm, expenseLast14Days: days,
    wallets: walletList().map(w => ({ name: w.name, balance: r2(ownBal(w, b.get(w.name) || 0)) })), budgetsThisMonth: budgets, yearlyBudgets: catList(T_EXP).filter(c => c.budgetY).map(c => ({ category: c.name, budget: c.budgetY, spentThisYear: r2(spentBy(ym.slice(0, 4)).get(c.name) || 0) })),
    upcoming: waitingTx().slice(0, 10).map(t => ({ date: t.date, type: t.type, category: t.cat, amount: t.amount })) };
}
async function geminiAsk({ text }, onWait, signal){
  const lang = ASK_LANG[I18.LANG] || 'English';
  const prompt = `You are a friendly personal-finance assistant inside an income/expense app. Answer in ${lang}.
Use ONLY the data below (the user's own summary; category and wallet names are in Thai, translate them into ${lang} when answering). Amounts are Thai baht, write them like ฿1,234.
Be short and practical: at most ~120 words, use short bullet lines starting with "• " when listing, and use **bold** for key numbers. If the data is not enough, say so briefly. Don't invent numbers.
Question: ${text}
Reply as JSON: {"question":"the question as you understood it, in ${lang}","answer":"your answer"}
DATA: ${JSON.stringify(finSummary())}`;
  const parts = [{ text: prompt }];
  const cfg = gemCfg(); // ถามตอบใช้รุ่น lite ที่ตอบเร็วกว่า ถ้าผู้ใช้ไม่ได้ตั้งรุ่นเอง
  const j = await geminiCall({ ...cfg, model: !cfg.model || cfg.model === 'gemini-flash-latest' ? 'gemini-flash-lite-latest' : cfg.model }, parts, 0.4, onWait, signal);
  return { q: s(j.question) || text || '', a: s(j.answer) };
}
const mdLite = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
let askCtl = null, askSeq = 0;
function askCancel(){ if (askCtl) { try { askCtl.abort(); } catch {} askCtl = null; } askSeq++; }
async function runAsk(input){
  askCancel(); const seq = askSeq, box = $('askOut');
  if (!navigator.onLine) { box.hidden = false; box.innerHTML = '<p class="warn">ถามผู้ช่วยต้องใช้เน็ต</p>'; return; }
  askCtl = new AbortController(); const sig = askCtl.signal;
  box.hidden = false; box.innerHTML = `${input.text ? `<p class="askq">${esc(input.text)}</p>` : ''}<p class="muted askwait">กำลังคิด…</p>`;
  try { const { q, a } = await geminiAsk(input, t => { const w = box.querySelector('.askwait'); if (w && seq === askSeq) w.textContent = t; }, sig);
    if (seq !== askSeq) return; box.innerHTML = `<p class="askq">${esc(q)}</p><div class="aska">${mdLite(a)}</div>`; }
  catch (e) { if (seq !== askSeq || (e && e.name === 'AbortError')) return; console.error(e);
    box.innerHTML = e.status && GEM_BUSY(e.status) ? `<p class="warn">${esc(e.message)}</p>` : `<p class="warn"><span>ถาม Gemini ไม่สำเร็จ</span>: ${esc(errText(e))}</p>`; }
  finally { if (seq === askSeq) askCtl = null; }
}
function renderAsk(){
  const on = !!(gemCfg() || {}).key, el = $('askBox'); if (!el) return;
  if (el.dataset.on === String(on) && el.innerHTML) return; el.dataset.on = String(on);
  el.innerHTML = on ? `<div class="askhead"><img src="icons/fe/sparkles.webp" alt="" width="32" height="32"><div><h2>ถามผู้ช่วย AI</h2><small>ดูจากตัวเลขสรุปของคุณ ตอบเป็นภาษาของแอป</small></div></div>
    <div class="askchips">${ASK_CHIPS.map(c => `<button type="button" class="chip" data-ask="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <form class="quick" id="askForm" autocomplete="off"><input id="askIn" enterkeyhint="send" placeholder="พิมพ์ถามเรื่องเงินของคุณ" aria-label="ถามผู้ช่วย AI"><button type="button" id="askMic" class="mic"${SHOW_MIC ? '' : ' hidden'} aria-label="พูด"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button><button class="go" aria-label="ถาม">ถาม</button></form>
    <div id="askOut" class="askout" hidden></div>`
    : `<button type="button" class="askconnect" data-askconnect="1"><span>ถามผู้ช่วย AI เรื่องเงินของคุณ</span><small>เชื่อม Gemini ด้วย key ฟรีของคุณเอง</small><i>›</i></button>`;
  if (!on) return;
  $('askForm').onsubmit = e => { e.preventDefault(); const t = $('askIn').value.trim(); if (!t) { $('askIn').focus(); return; } $('askIn').value = ''; $('askIn').blur(); runAsk({ text: t }); };
  const ui = { hint: (t, warn) => { const o = $('askOut'); o.hidden = false; o.innerHTML = `<p class="${warn ? 'warn' : 'muted'}">${esc(t)}</p>`; },
    on: v => { $('askMic').classList.toggle('rec', v); $('askMic').setAttribute('aria-label', v ? 'หยุดฟัง' : 'พูด'); }, noMic: () => $('askIn').focus() };
  $('askMic').onclick = () => {
    if (micSR) { try { micSR.stop(); } catch {} return; }
    askCancel(); // แตะไมค์ = ยกเลิกคำถามที่กำลังรอ
    if (useKbMic()) { kbDictate($('askIn'), t => ui.hint(t), () => { const t = $('askIn').value.trim(); $('askIn').value = ''; if (t) runAsk({ text: t }); }); return; }
    if (srListen({ ...ui, text: t => { $('askIn').value = t; } }, t => { $('askIn').value = ''; runAsk({ text: t }); })) return;
    ui.hint('แตะช่องพิมพ์ แล้วกดไมค์บนคีย์บอร์ดเพื่อพูด จากนั้นกด “ถาม”'); $('askIn').focus();
  };
}
/* ---------- ปรับแต่งการ์ดกระเป๋า (เก็บในเครื่อง) ---------- */
const CARD_FIGS = { mi: 'เดือนนี้รับ', mx: 'เดือนนี้จ่าย', dx: 'วันนี้จ่าย', net: 'เดือนนี้คงเหลือ', tr: 'เดือนนี้โอนเข้า', op: 'ยอดยกมา' };
// กระเป๋าออม/ลงทุนใช้ตัวเลขอีกชุด เก็บแยกใน cardCfg.showS (3 ตัวแรก = ค่าเริ่มต้น)
const SAVE_FIGS = {
  'ออม': { pr: 'เงินต้น', rt: 'ดอกเบี้ยสะสม', add: 'เดือนนี้ออมเพิ่ม', rm: 'ดอกเบี้ยเดือนนี้', op: 'ยอดยกมา' },
  'ลงทุน': { pr: 'เงินต้น', rt: 'กำไรที่ได้จริง', add: 'เดือนนี้ลงเพิ่ม', rm: 'กำไรจริงเดือนนี้', pc: 'กำไรจริงเป็น %', op: 'ยอดยกมา' }
};
// บัตรเครดิต เก็บแยกใน cardCfg.showC
const CARD_T = 'บัตรเครดิต', CC_FIGS = { bill: 'บิลที่ต้องจ่าย', next: 'รอบถัดไป', mx: 'เดือนนี้รูดไป', dx: 'วันนี้รูดไป', owe: 'ค้างทั้งหมด', inst: 'ผ่อนคงเหลือ', tr: 'เดือนนี้จ่ายบิล' };
const figKind = w => isCard(w) ? CARD_T : saveType(w), figSlot = st => st === CARD_T ? 'showC' : st ? 'showS' : 'show';
const figNames = st => st === CARD_T ? CC_FIGS : SAVE_FIGS[st] || CARD_FIGS;
// ตัวเลขจากชีตที่เชื่อมไว้ มีให้ติ๊กเฉพาะกระเป๋าที่เชื่อมแล้ว (ดู invOf) ตัวเลขใหญ่บนการ์ด = เงินทั้งหมดในกระเป๋า ซึ่งอาจยังไม่ได้ลงทุนทั้งหมด
const INV_FIGS = { put: 'เงินที่ลงทุนไปแล้ว', up: 'กำไร/ขาดทุนตอนนี้ (บาท)', upc: 'กำไร/ขาดทุนคิดเป็น %' };
const figsFor = (w, st) => st === 'ลงทุน' && w.inv ? { ...INV_FIGS, ...SAVE_FIGS[st] } : figNames(st);
function figPick(w, c, st){
  if (st !== 'ลงทุน') return figShow(c, st);
  const all = figsFor(w, st), f = (c.showS || []).filter(k => all[k]).slice(0, 3);
  return f.length || (c.showS && !c.showS.length) ? f : w.inv ? Object.keys(INV_FIGS) : Object.keys(all).slice(0, 3);
}
const figShow = (c, st) => (st ? c[figSlot(st)] || Object.keys(figNames(st)).slice(0, 3) : c.show.map(k => k === 'sv' ? 'tr' : k)).filter(k => figNames(st)[k]).slice(0, 3); // sv = ชื่อเดิมก่อน 0.24
// เอฟเฟกต์เทศกาลบนบัตร แยกจากสี ใช้กับสีไหนก็ได้ (cardCfg/shCfg .fx)
const CARD_FX = { xmas: ['คริสต์มาส', ['tr','fall s1','fall s2','la','lb','rg']], ny: ['ปีใหม่', ['sk','fall cf','b1','b2','b3']] };
const cardFx = fx => CARD_FX[fx] ? `<i class="cfx" aria-hidden="true">${CARD_FX[fx][1].map(k => `<i class="${k}"></i>`).join('')}</i>` : '';
const FEST_PETS = ['santa-claus','mrs-claus','snowman','deer'];
const cardKey = id => 'card:' + curBookId() + ':' + id;
const CARD_PETS = ['cat-face','dog-face','rabbit-face','bear','panda','fox','tiger-face','koala','hamster','pig-face','mouse-face','monkey-face','frog','penguin','hatching-chick','owl','lion','unicorn','cow-face','turtle','dolphin'];
const PET_BOATS = ['nt-sailboat','nt-speedboat','nt-motor-boat','nt-canoe','nt-ship'];
// ชุดตัวน้องในหน้าตั้งค่าการ์ด [ชื่อกลุ่ม, รูป, ชื่อใต้รูป]
const PET_GROUPS = [
  ['สัตว์', CARD_PETS],
  ['นักษัตร', ['nt-rat','nt-ox','nt-tiger','nt-rabbit','nt-dragon','nt-snake','nt-horse','nt-goat','nt-monkey','nt-rooster','nt-dog','nt-pig'], ['ชวด','ฉลู','ขาล','เถาะ','มะโรง','มะเส็ง','มะเมีย','มะแม','วอก','ระกา','จอ','กุน']],
  ['ยานพาหนะ', ['automobile','racing-car','taxi','pickup-truck','bus','motorcycle','motor-scooter','bicycle','rocket','flying-saucer','airplane','helicopter', ...PET_BOATS]],
  ['ท้องฟ้า', ['sun-with-face','sun','full-moon-face','moon-with-face','crescent-moon','star','glowing-star','ringed-planet','comet','globe','rainbow']],
  ['เทศกาล', FEST_PETS],
];
const PETS = new Set(PET_GROUPS.flatMap(g => g[1]));
// ท่าขยับตามแบบ: เรือโคลง รถวิ่งกระเด้ง ดวงกลมแกว่ง ดาววิบวับ ยานลอย (ตัวอื่นใช้ท่าเดิม)
const PET_MOVES = { sea: PET_BOATS, drive: ['automobile','racing-car','taxi','pickup-truck','bus','motorcycle','motor-scooter','bicycle'], sway: ['sun-with-face','sun','full-moon-face','moon-with-face','crescent-moon','ringed-planet','globe','rainbow'], twinkle: ['star','glowing-star'], fly: ['rocket','comet','flying-saucer','airplane','helicopter'] };
const petMove = p => { const k = Object.keys(PET_MOVES).find(m => PET_MOVES[m].includes(p)); return k ? ' pm-' + k : ''; };
const petPicker = cur => { const at = Math.max(0, PET_GROUPS.findIndex(g => g[1].includes(cur)));
  return `<div class="petsw"><span class="lbl2">ตัวน้องบนการ์ด</span><div class="pettabs">${PET_GROUPS.map(([n], i) => `<button type="button" data-pg="${i}" class="chip${i === at ? ' on' : ''}" aria-pressed="${i === at}">${n}</button>`).join('')}</div>
    <div class="pets"><label class="pet"><input type="radio" name="pet" value="none"${cur ? '' : ' checked'}><span class="pnone">ไม่มี</span></label>${PET_GROUPS.map(([, ks, names], i) => ks.map((k, j) => `<label class="pet${names ? ' named' : ''}" data-pg="${i}"${i === at ? '' : ' hidden'}><input type="radio" name="pet" value="${k}"${cur === k ? ' checked' : ''}><img src="icons/fe/${k}.webp" alt="${names ? '' : k}" width="42" height="42" loading="lazy">${names ? `<small>${names[j]}</small>` : ''}</label>`).join('')).join('')}</div></div>`; };
function bindPets(f){
  const tabs = f.querySelectorAll('.pettabs button');
  tabs.forEach(b => b.onclick = () => { tabs.forEach(t => { t.classList.toggle('on', t === b); t.setAttribute('aria-pressed', t === b); });
    f.querySelectorAll('.pet[data-pg]').forEach(p => { p.hidden = p.dataset.pg !== b.dataset.pg; }); f.querySelector('.pets').scrollTop = 0; });
}
const petDefault = id => CARD_PETS[[...String(id)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8];
const cardPet = (id, c) => c.pet === 'none' ? '' : (PETS.has(c.pet) ? c.pet : petDefault(id));
const cardStore = id => { try { return JSON.parse(localStorage.getItem(cardKey(id)) || 'null') || {}; } catch { return {}; } };
const cardCfg = id => ({ theme: 'navy', show: ['mi','mx','dx'], hide: false, label: '', ...cardStore(id) });
// ธีมบัตร = เอฟเฟกต์ (ปกติ/คริสต์มาส/ปีใหม่) + สีเดียวที่ใช้ร่วมกัน เลือกได้ใต้ช่องธีม
const fxCls = (theme, auto) => theme ? cardBg(esc(theme)) : ' ' + auto;
// สีบัตร: hex ที่เลือกเอง หรือชื่อสีสำเร็จรูปรุ่นก่อน 0.20 (navy, ocean, ... ใน app.css) ที่ไม่มีให้เลือกแล้วแต่บัตรเดิมยังใช้อยู่
const colorBox = (cur, auto) => `<input type="hidden" name="theme" value="${esc(cur)}"><details class="cpdet cpcol"><summary><i class="cdot${fxCls(cur, auto)}"></i> เลือกสีเอง</summary>${colorPickerHtml('ccolor', isHex(cur) ? cur : '')}</details>`;
const fxRadios = (cur, theme, auto = '') => `<div><span class="lbl2">ธีม</span><div class="themes thfx">${[['', 'ปกติ'], ...Object.entries(CARD_FX).map(([k, v]) => [k, v[0]])].map(([k, n]) => `<label class="th${fxCls(theme, auto)}"><input type="radio" name="fx" value="${k}"${(cur || '') === k ? ' checked' : ''}>${cardFx(k) || '<i class="cfx"><i class="nm"></i></i>'}<span>${n}</span></label>`).join('')}</div>${colorBox(theme, auto)}</div>`;
const pickedFx = f => (f.querySelector('[name=fx]:checked') || {}).value || '';
function bindTheme(f){
  // เลือกสีแล้ว ช่องธีมและจุดสีเปลี่ยนตามทันที
  bindColorPicker(f, () => {
    f.theme.value = f.ccolor.value; const d = document.createElement('div'); d.innerHTML = `<i class="${fxCls(f.theme.value, '')}"></i>`;
    f.querySelectorAll('.thfx .th, .cdot').forEach(x => { x.className = (x.matches('.cdot') ? 'cdot' : 'th') + d.firstChild.className; x.setAttribute('style', d.firstChild.getAttribute('style') || ''); });
  });
}
const figChecks = (figs, on) => Object.entries(figs).map(([k, n]) => `<label class="chk"><input type="checkbox" name="show" value="${k}"${on.includes(k) ? ' checked' : ''}> ${n}</label>`).join('');
// ตัวเลขจากชีตแยกกลุ่มสีฟ้าไว้บนสุด จะได้รู้ว่าเพิ่มมาหลังเชื่อมชีต
const figChoices = (w, st, on) => st === 'ลงทุน' && w.inv ? `<div class="invfigs"><p>${iconHtml('li:chart-line')}<span>จากชีตที่เชื่อมไว้</span></p>${figChecks(INV_FIGS, on)}</div>${figChecks(SAVE_FIGS[st], on)}` : figChecks(figNames(st), on);
const pickedFigs = f => [...f.querySelectorAll('[name=show]:checked')].map(x => x.value).slice(0, 3);
// ครบ 3 แล้วแตะตัวใหม่ = แทนตัวที่เลือกไว้ก่อนสุด (ข้อความ toast อยู่ใต้หน้าต่าง มองไม่เห็น)
let figSeq = [];
const bindFigs = f => (figSeq = [], f).addEventListener('change', e => { if (e.target.name !== 'show') return; const on = f.querySelectorAll('[name=show]:checked'); if (!e.target.checked) { figSeq = figSeq.filter(k => k !== e.target.value); return; }
  if (on.length > 3) { const o = [...on].filter(x => x !== e.target), x = o.find(x => !figSeq.includes(x.value)) || o.find(x => x.value === figSeq[0]); x.checked = false; figSeq = figSeq.filter(k => k !== x.value); }
  figSeq.push(e.target.value); });
function bindIconDetails(f){
  bindPicker(f);
  const prev = () => { $('wicPrev').innerHTML = iconHtml(f.icon.value); };
  $('wicDet').addEventListener('click', () => setTimeout(prev)); $('wicDet').addEventListener('input', () => setTimeout(prev));
  $('wicDet').addEventListener('toggle', () => { const g = $('pkGrid'), on = g.querySelector('.on'); if (on) g.scrollTop = on.offsetTop - g.offsetTop - 40; });
}
function shCardDialog(id){
  const x = S.shared.get(id); if (!x) return; const c = shCfg(id), kind = shCalc(shGet(id)).kind, debt = kind === SK_DEBT, on = shShow(c, kind), auto = debt ? 'fe:handshake' : 'fe:people-hugging';
  dialog(`<h3>ปรับแต่งการ์ด “${esc(x.name)}”</h3>
    ${fxRadios(c.fx, c.theme, 'th-auto' + (debt ? '' : ' pool'))}
    <details class="cpdet" id="wicDet"><summary><i class="wic" id="wicPrev">${iconHtml(shIcon(id, debt))}</i> เปลี่ยนไอคอน</summary>${pickerHtml(shIcon(id, debt), isHex(c.theme) ? c.theme : '#3b6fd8')}</details>
    <label><span>ข้อความบนการ์ด (เว้นว่าง = ชื่อบัญชี)</span><input name="label" maxlength="30" value="${esc(c.label)}"></label>
    <div><span class="lbl2">ตัวเลขที่จะโชว์ (3 ตัว แตะตัวใหม่เพื่อเปลี่ยน)</span>${figChecks(SH_FIGS[kind], on)}</div>
    <label class="chk"><input type="checkbox" name="hide"${c.hide ? ' checked' : ''}> ซ่อนตัวเลข (เวลาเปิดแอปต่อหน้าคนอื่น)</label>
    <p>เปลี่ยนเฉพาะที่เครื่องคุณ อีกฝ่ายไม่เห็น</p>
    <div class="dact"><button class="btn" value="reset" formnovalidate>ค่าเริ่มต้น</button><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, (v, f) => {
    if (v === 'reset') { localStorage.removeItem(cardKey('sh-' + id)); renderAll(); return; }
    if (v !== 'ok') return;
    const icon = f.icon.value.trim();
    localStorage.setItem(cardKey('sh-' + id), JSON.stringify({ theme: f.theme.value, fx: pickedFx(f), icon: icon === auto ? '' : icon, label: f.label.value.trim(), hide: f.hide.checked, show: pickedFigs(f) }));
    renderAll(); toast('บันทึกแล้ว');
  });
  const f = $('dlgForm'); bindIconDetails(f); bindTheme(f); bindFigs(f);
}
function cardDialog(id){
  const w = S.wallets.get(id); if (!w) return; const c = cardCfg(id);
  dialog(`<h3>ปรับแต่งการ์ด “${esc(w.name)}”</h3>
    ${isCard(w) ? '<button class="btn ghost wide" value="credit" formnovalidate>วงเงิน วันตัดรอบ และวันจ่ายบิล</button>' : ''}
    ${saveType(w) === 'ลงทุน' ? `<button class="btn ghost wide" value="inv" formnovalidate>${w.inv ? 'ชีตการลงทุนที่เชื่อมไว้' : 'เชื่อม Google Sheet การลงทุน'}</button>` : ''}
    ${fxRadios(c.fx, c.theme)}
    <label class="chk"><input type="checkbox" name="wicon"${c.noIcon ? '' : ' checked'}> แสดงไอคอนหน้าชื่อกระเป๋า</label>
    <details class="cpdet" id="wicDet"${c.noIcon ? ' hidden' : ''}><summary><i class="wic" id="wicPrev">${iconHtml(walletIcon(w))}</i> เปลี่ยนไอคอนหน้าชื่อ</summary>${pickerHtml(walletIcon(w), isHex(c.theme) ? c.theme : '#3b6fd8')}</details>
    ${petPicker(cardPet(id, c))}
    <label><span>ข้อความบนการ์ด (เว้นว่าง = ชื่อกระเป๋า)</span><input name="label" maxlength="30" value="${esc(c.label)}"></label>
    ${walletTypeField(w.type)}
    <div><span class="lbl2">ตัวเลขที่จะโชว์ (3 ตัว แตะตัวใหม่เพื่อเปลี่ยน)</span><div id="cardFigs"></div></div>
    <label class="chk"><input type="checkbox" name="hide"${c.hide ? ' checked' : ''}> ซ่อนตัวเลข (เวลาเปิดแอปต่อหน้าคนอื่น)</label>
    ${walletList().length > 1 ? '<button class="btn ghost wide" value="order" formnovalidate>⇅ เรียงลำดับบัตร</button>' : ''}
    <div class="dact"><button class="btn" value="reset" formnovalidate>ค่าเริ่มต้น</button><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, (v, f) => {
    if (v === 'reset') { localStorage.removeItem(cardKey(id)); renderAll(); return; }
    if (v === 'order') return orderWalletsDialog();
    if (v === 'credit') return cardSetupDialog(id);
    if (v === 'inv') return invDialog(id);
    if (v !== 'ok') return;
    const icon = f.icon.value.trim();
    const ty = f.type.value, show = { show: c.show, showS: c.showS, showC: c.showC, [figSlot(figKind({ type: ty }))]: pickedFigs(f) };
    localStorage.setItem(cardKey(id), JSON.stringify({ theme: f.theme.value, fx: pickedFx(f), ...show, hide: f.hide.checked, label: f.label.value.trim(), pet: (f.querySelector('[name=pet]:checked') || {}).value || '', icon: icon === walletIconAuto(w) ? '' : icon, noIcon: !f.wicon.checked }));
    if (ty !== w.type) saveObj('wallets', { ...w, type: ty });
    renderAll(); toast('บันทึกแล้ว');
    if (isCard({ type: ty }) && !isCard(w)) cardSetupDialog(id); // เพิ่งเปลี่ยนเป็นบัตรเครดิต
  });
  const f = $('dlgForm'); bindIconDetails(f); bindTheme(f); bindPets(f);
  // เปลี่ยนประเภทแล้ว ตัวเลขที่เลือกได้เปลี่ยนตาม
  bindWalletType(f, () => { const st = figKind({ type: f.type.value }); $('cardFigs').innerHTML = figChoices(w, st, st === CARD_T ? cardShow(w, c) : figPick(w, c, st)); });
  f.wicon.onchange = () => { $('wicDet').hidden = !f.wicon.checked; };
  bindFigs(f);
}
// เลื่อนการ์ดกระเป๋า: นิ้วปัด (มือถือ) หรือลูกศร/จุด (คอม)
const homePos = () => navCenter() && S.homeAdd ? walletList().length : walletList().findIndex(w => w.id === S.homeWal);
function homeGo(i){ if (i < 0 || i > walletList().length - (navCenter() ? 0 : 1)) return; const car = $('homeCar'); car.scrollTo({ left: i * car.clientWidth, behavior: 'smooth' }); }
function homeScrolled(){
  const car = $('homeCar'), ws = walletList(); if (WIDE.matches || !ws.length || !car.clientWidth) return; // จอคอมเห็นการ์ดทุกใบ ไม่มีการเลื่อน
  const raw = Math.round(car.scrollLeft / car.clientWidth), i = Math.max(0, Math.min(ws.length - 1, raw));
  const add = navCenter() && raw >= ws.length, was = !!S.homeAdd; S.homeAdd = add;
  if (ws[i].id !== S.homeWal) { S.homeWal = ws[i].id; localStorage.setItem('homeWal', S.homeWal); S.wallet = ws[i].name; renderHome(); }
  else if (add !== was) renderHome();
}

/* ---------- ชีตการลงทุน ----------
   แต่ละคนจดชีตไม่เหมือนกัน แอปจึงอ่านเฉพาะหน้าชื่อ INV_TAB คอลัมน์ A-E ตามลำดับใน INV_HEAD แถวละ 1 การลงทุน หน้าอื่นในชีตไม่อ่านและไม่แก้
   กระเป๋าลงทุน 1 ใบผูกกับ 1 แถวที่ w.inv = "รหัสไฟล์|ชื่อในคอลัมน์ A"
   กำไรขาดทุนที่ได้เป็นแค่ตัวเลขตอนนี้ ยังไม่ขาย: แสดงอย่างเดียว ห้ามนำไปรวมใน balances() flows() หรือหน้าสรุป */
const INV_TAB = 'เชื่อมแอป', INV_HEAD = ['ชื่อการลงทุน', 'เงินที่ลงทุนไปแล้ว', 'มูลค่าตอนนี้', 'จำนวนที่ถือ', 'หน่วย'], INV_MS = 60000;
// ช่องที่ว่างหรือสูตรขึ้น #N/A ต้องไม่กลายเป็น 0 ไม่อย่างนั้นจะขึ้นว่าขาดทุน 100%
const invNum = v => { if (typeof v === 'number') return isFinite(v) ? v : NaN; const t = s(v).replace(/[฿,\s]|บาท|THB/gi, ''); return /^-?\d+(\.\d+)?$/.test(t) ? +t : NaN; };
function invRows(values, old){
  const at = Date.now(), seen = new Set();
  return (values || []).slice(1).map(r => { const name = s(r[0]).trim(), cost = invNum(r[1]), val = invNum(r[2]), units = invNum(r[3]);
    if (!name || seen.has(name)) return null; seen.add(name);
    if (cost > 0 && val >= 0) return { name, cost, val, units: units > 0 ? units : 0, unit: s(r[4]).trim(), at, bad: false };
    const was = (old || []).find(x => x.name === name && x.cost); // อ่านรอบนี้ไม่ได้: ใช้ตัวเลขรอบก่อน พร้อมบอกเวลาเดิม
    return was ? { ...was, bad: true } : { name, cost: 0, val: 0, units: 0, unit: '', at: 0, bad: true }; }).filter(Boolean);
}
async function readInv(fid){
  const r = await api(SHEETS_API + '/' + encodeURIComponent(fid) + '/values/' + rng(INV_TAB, 'A1:E50') + '?valueRenderOption=UNFORMATTED_VALUE');
  return invRows(r.values, (S.inv[fid] || {}).rows);
}
const invErr = e => /^HTTP 400/.test(e.message) ? 'tab' : /^HTTP (403|404)/.test(e.message) ? 'access' : '';
const invSplit = w => { const v = s(w.inv), i = v.indexOf('|'); return i < 0 ? [v, ''] : [v.slice(0, i), v.slice(i + 1)]; };
const invFiles = () => [...new Set(walletList().filter(w => w.inv && saveType(w) === 'ลงทุน').map(w => invSplit(w)[0]))];
async function pullInv(force){
  const before = JSON.stringify(S.inv), next = {};
  for (const fid of invFiles()) { const o = S.inv[fid] || { rows: [], at: 0, err: '' }; next[fid] = o;
    if (!force && Date.now() - o.at < INV_MS) continue;
    try { next[fid] = { rows: await readInv(fid), at: Date.now(), err: '' }; }
    catch (e) { if (e instanceof AuthError) throw e; console.error(e); const k = invErr(e); if (k) next[fid] = { ...o, err: k }; } } // เน็ตหลุดหรือ Google ไม่ว่าง: ใช้ตัวเลขเดิมไปก่อน
  S.inv = { ...S.inv, ...next }; // ระหว่างรออาจมีการเชื่อมไฟล์ใหม่ อย่าเขียนทับ
  if (JSON.stringify(S.inv) === before) return;
  await kv.set('inv', S.inv); renderHome(); renderWallets();
}
function invOf(w){
  if (!w || !w.inv) return null;
  const [fid, name] = invSplit(w), o = S.inv[fid], r = o && (o.rows.find(x => x.name === name) || (o.rows.length === 1 ? o.rows[0] : null)); // มีแถวเดียว: เปลี่ยนชื่อในชีตแล้วยังเจอ
  if (!r || !r.cost) return { fid, name, err: (o && o.err) || (!o ? 'wait' : r ? 'num' : 'row') };
  const up = Math.round((r.val - r.cost) * 100) / 100;
  return { ...r, fid, err: o.err || (r.bad ? 'num' : ''), ok: true, up, upc: Math.round(up / r.cost * 1000) / 10 };
}
const unitNf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const invPct = v => (v > 0 ? '+' : v < 0 ? '−' : '') + nf.format(Math.abs(v)) + '%';
const invTxt = (k, v) => !v || !v.ok ? (v && v.err === 'num' ? I18.T('รอกรอก') : '–') : k === 'up' ? signed(v.up) : k === 'upc' ? nf.format(Math.abs(v.upc)) + '%' : baht(v.cost);
const invLbl = (k, v) => k === 'up' ? (v && v.ok ? (v.up < 0 ? 'ขาดทุนตอนนี้' : 'กำไรตอนนี้') : 'กำไร/ขาดทุน') : k === 'upc' ? (v && v.ok ? (v.up < 0 ? 'ขาดทุนคิดเป็น' : 'กำไรคิดเป็น') : 'คิดเป็น %') : 'ลงทุนไปแล้ว'; // ชื่อช่อง % บอกกำไรหรือขาดทุนแล้ว ตัวเลขจึงไม่ใส่เครื่องหมาย
const INV_MSG = { tab: 'ไม่เจอหน้า “เชื่อมแอป” ในชีต อาจถูกลบหรือเปลี่ยนชื่อ', access: 'เปิดชีตนี้ไม่ได้ อาจถูกลบ หรือต้องเลือกไฟล์ใหม่ด้วยบัญชีนี้', row: 'ไม่เจอชื่อนี้ในหน้า “เชื่อมแอป” แล้ว', num: 'ช่องเงินที่ลงทุนไปแล้วหรือมูลค่าตอนนี้ยังไม่มีตัวเลข', wait: 'ยังไม่ได้อ่านชีต' };
function invRow(w){
  if (saveType(w) !== 'ลงทุน') return '';
  const v = invOf(w), hide = cardCfg(w.id).hide;
  return (v ? `<div class="ccinfo"><small>${v.ok ? `<span>${v.up < 0 ? 'ขาดทุนตอนนี้' : 'กำไรตอนนี้'}</span> <span data-raw>${hide ? '••••' : esc(baht(Math.abs(v.up)) + ' (' + invPct(v.upc) + ')')}</span></small><small>ยังไม่ขาย` : INV_MSG[v.err]}</small></div>` : '')
    + `<button type="button" class="retbtn" data-inv="${esc(w.id)}">${iconHtml('li:chart-line')}<span>${v ? 'ชีตการลงทุนที่เชื่อมไว้' : 'เชื่อม Google Sheet การลงทุน'}</span></button>`;
}
const invTable = name => `<div class="invtab"><table><tr><th></th>${INV_HEAD.map((h, i) => `<th>${'ABCDE'[i]}</th>`).join('')}</tr><tr><th>1</th>${INV_HEAD.map(h => `<td>${h}</td>`).join('')}</tr><tr><th>2</th><td data-raw>${esc(name)}</td><td>6,200</td><td>5,450</td><td>0.0031</td><td>BTC</td></tr></table></div>`;
function invDialog(wid){
  const w = S.wallets.get(wid); if (!w) return;
  if (!w.inv) return dialog(`<h3>เชื่อม Google Sheet การลงทุน</h3>
    <p>แอปอ่านเฉพาะหน้าชื่อ “เชื่อมแอป” ในชีตของคุณ ตามช่องแบบนี้ หน้าอื่นไม่อ่านและไม่แก้</p>${invTable(w.name)}
    <p>พอเลือกไฟล์แล้ว ถ้ายังไม่มีหน้านี้ แอปจะเพิ่มให้เองทันที หน้าเดิมของคุณไม่ถูกแก้</p><p>แอปจะพาไปหน้าเลือกไฟล์ของ Google เลือกไฟล์ กดอนุญาต แล้วจะกลับมาที่แอปเอง</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">เลือกไฟล์ชีต</button></div>`, v => { if (v === 'ok') invPickFile(wid); });
  const v = invOf(w); if (!v.ok && v.err === 'num') return invFill(wid, v.fid);
  const hide = cardCfg(wid).hide, m = x => hide ? '••••' : esc(x), line = (a, b, c = '') => `<div><span>${a}</span><b data-raw class="${c}">${b}</b></div>`, all = balances().get(w.name) || 0, idle = v.ok ? Math.round((all - v.cost) * 100) / 100 : 0;
  dialog(`<h3 data-raw>${esc(w.name)}</h3>
    ${v.ok ? `<div class="invnow"><span>${v.up < 0 ? 'ขาดทุนตอนนี้' : 'กำไรตอนนี้'} <i>ยังไม่ขาย</i></span><strong data-raw class="${hide ? '' : v.up < 0 ? 'exp' : 'inc'}">${m(signed(v.up))} <small>${m(invPct(v.upc))}</small></strong></div>
    <div class="invrows">${line('เงินทั้งหมดในกระเป๋า', m(baht(all)))}${line('ลงทุนไปแล้ว', m(baht(v.cost)))}${idle > 0 ? line('ยังไม่ได้ลงทุน', m(baht(idle))) : ''}${line('ถ้าขายวันนี้', m(baht(v.val)))}${v.units ? line('ถืออยู่', m(unitNf.format(v.units) + (v.unit ? ' ' + v.unit : ''))) + line('ต้นทุนเฉลี่ยต่อหน่วย', m(baht(v.cost / v.units))) + line('ราคาตอนนี้ต่อหน่วย', m(baht(v.val / v.units))) : ''}${line('อ่านจากชีตล่าสุด', esc(fmtTime(new Date(v.at).toISOString())))}</div>
    ${idle < 0 ? '<p>ในชีตลงทุนไว้มากกว่าเงินในกระเป๋านี้ อาจมีเงินที่ยังไม่ได้โอนเข้ามาในแอป</p>' : ''}<p>เป็นตัวเลขตามราคาวันนี้ ไม่นับเป็นรายรับหรือขาดทุนในหน้าสรุป ขายจริงเมื่อไรให้กดบันทึกกำไรหรือขาดทุนบนการ์ด</p>` : ''}
    ${v.err ? `<p class="warn">${INV_MSG[v.err]}</p>${v.ok ? '<p>ตัวเลขด้านบนเป็นของรอบก่อน</p>' : ''}` : ''}
    <div class="invact"><a class="btn invopen" href="${esc(sheetUrl(v.fid))}" target="_blank" rel="noopener">เปิดชีต</a><button class="btn primary" value="re">อ่านชีตอีกครั้ง</button><button class="btn" value="pick">เลือกไฟล์ใหม่</button><button class="btn" value="un">เลิกเชื่อม</button></div>
    <button class="btn ghost wide" value="no">ปิด</button>`, async a => {
    if (a === 'pick') return invPickFile(wid);
    if (a === 'un') return invUnlink(wid);
    if (a === 're') { if (needGoogle()) return; toast('กำลังอ่านชีต…');
      try { await pullInv(true); } catch (e) { console.error(e); toast('อ่านชีตไม่ได้ ลองใหม่อีกครั้ง', true); return; }
      invDialog(wid); }
  });
}
async function invUnlink(wid){ await saveObj('wallets', { ...S.wallets.get(wid), inv: '' }); renderAll(); toast('เลิกเชื่อมแล้ว ชีตของคุณยังอยู่เหมือนเดิม'); }
// เลือกไฟล์: ไปหน้าเลือกไฟล์ของ Google แบบเต็มหน้าแล้วกลับมาเอง (?picked_file_ids=...) ไม่พึ่งคุกกี้ในกรอบซ้อน
// หน้าต่างซ้อนในแอป (invPickInside) ค้างได้ถ้าเบราว์เซอร์บล็อกคุกกี้หรือล็อกอิน Google หลายบัญชี จึงเป็นแค่ทางสำรอง
// ใช้ได้กับ scope drive.file อย่างเดียว ห้ามรวมกับ scope อื่น  code ที่ได้กลับมาไม่ใช้ เพราะสิทธิ์ผูกกับบัญชีและแอปอยู่แล้ว ใช้ token เดิมได้เลย
function invPickFile(wid){
  if (needGoogle()) return;
  const st = uid(); sessionStorage.setItem('invPick', JSON.stringify({ wid, st }));
  const p = new URLSearchParams({ client_id: CFG.GOOGLE_CLIENT_ID, redirect_uri: auth.redirectUri(), response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file',
    state: st, prompt: 'consent', trigger_onepick: 'true', mimetypes: 'application/vnd.google-apps.spreadsheet' });
  if (S.email) p.set('login_hint', S.email);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
}
// กลับมาจากหน้าเลือกไฟล์: เก็บผลไว้ก่อน เผื่อต้องล็อกอินใหม่ระหว่างทาง
function invReturn(){
  const q = new URLSearchParams(location.search); if (!q.get('state') || !(q.has('code') || q.has('error') || q.has('picked_file_ids'))) return;
  history.replaceState(null, '', location.pathname + location.hash);
  let p = null; try { p = JSON.parse(sessionStorage.getItem('invPick')); } catch {} sessionStorage.removeItem('invPick');
  if (!p || p.st !== q.get('state')) return;
  sessionStorage.setItem('invPicked', JSON.stringify({ wid: p.wid, fid: s(q.get('picked_file_ids')).split(',')[0].trim() }));
}
function invResume(){
  if (S.mode !== 'google' || !auth.token()) return;
  let p = null; try { p = JSON.parse(sessionStorage.getItem('invPicked')); } catch {} sessionStorage.removeItem('invPicked');
  if (!p || !S.wallets.has(p.wid)) return;
  if (p.fid) return invAttach(p.wid, p.fid);
  invRetry(p.wid);
}
function invRetry(wid){
  dialog(`<h3>ยังไม่ได้เลือกไฟล์</h3><p>กด “ลองอีกครั้ง” เลือกไฟล์ชีต แล้วกดอนุญาต แอปจะกลับมาเอง</p><p>ถ้าหน้านั้นไม่มีไฟล์ให้เลือก ให้ลองหน้าต่างแบบเดิม ถ้าค้างกดปุ่มปิดด้านบนได้</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn" value="in">หน้าต่างแบบเดิม</button><button class="btn primary" value="ok">ลองอีกครั้ง</button></div>`, v => { if (v === 'ok') invPickFile(wid); if (v === 'in') invPickInside(wid); });
}
async function invPickInside(wid){
  if (needGoogle()) return;
  if (!CFG.GOOGLE_API_KEY) { toast('ยังไม่ได้ใส่ API key ใน config.js'); return; }
  try { await loadPicker(); } catch { toast('โหลดหน้าต่างเลือกไฟล์ไม่ได้', true); return; }
  showPicker(new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST), 'เลือกไฟล์ชีตการลงทุน', id => invAttach(wid, id));
}
async function invAttach(wid, fid){
  let made = false;
  const w = S.wallets.get(wid); if (!w) return;
  let rows; toast('กำลังอ่านชีต…');
  try { rows = await readInv(fid); }
  catch (e) { console.error(e);
    if (invErr(e) !== 'tab') { toast('อ่านชีตไม่ได้ ลองใหม่อีกครั้ง', true); return; }
    // ยังไม่มีหน้านี้: เพิ่มให้เลย (บอกไว้ก่อนเลือกไฟล์แล้ว) ถ้ามีหน้าชื่อนี้อยู่ Google ไม่ยอมให้สร้างซ้ำ หน้าเดิมจึงไม่ถูกทับ
    try { await api(SHEETS_API + '/' + encodeURIComponent(fid) + ':batchUpdate', { method:'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: INV_TAB, gridProperties: { frozenRowCount: 1 } } } }] }) });
      await api(SHEETS_API + '/' + encodeURIComponent(fid) + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + INV_TAB + "'!A1", values: [INV_HEAD, [w.name]] }] }) }); }
    catch (e2) { console.error(e2); toast('เพิ่มหน้าในชีตไม่ได้ ไฟล์นี้อาจให้ดูอย่างเดียว หรือเป็นไฟล์ Excel', true); return; }
    rows = invRows([INV_HEAD, [w.name]]); made = true; }
  const good = rows.filter(r => !r.bad);
  const link = async (r, fill) => { S.inv = { ...S.inv, [fid]: { rows, at: Date.now(), err: '' } }; await kv.set('inv', S.inv);
    const c = cardStore(wid); if (c.showS && !c.showS.some(k => INV_FIGS[k])) localStorage.setItem(cardKey(wid), JSON.stringify({ ...c, showS: Object.keys(INV_FIGS) })); // เชื่อมแล้วเห็นตัวเลขจากชีตทันที เปลี่ยนได้ที่ฟันเฟือง
    await saveObj('wallets', { ...S.wallets.get(wid), inv: fid + '|' + r.name }); renderAll(); if (fill) return invFill(wid, fid, made); toast('เชื่อมชีตแล้ว'); invDialog(wid); };
  if (!good.length) return link(rows.find(r => r.name === w.name) || rows[0] || { name: w.name }, true); // ยังไม่มีตัวเลข: เชื่อมไว้ก่อน กรอกเมื่อไรตัวเลขขึ้นเอง
  const [lf, ln] = invSplit(w), cur = lf === fid && good.find(r => r.name === ln); if (cur) return link(cur);
  if (good.length === 1) return link(good[0]);
  dialog(`<h3>กระเป๋านี้คือการลงทุนไหน</h3><div class="invpick">${good.map((r, i) => `<label class="chk"><input type="radio" name="iv" value="${i}"${i === Math.max(0, good.findIndex(x => x.name === w.name)) ? ' checked' : ''}> <span data-raw>${esc(r.name)} · ${esc(baht(r.val))}</span></label>`).join('')}</div>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">เชื่อม</button></div>`, (v, f) => { if (v === 'ok') link(good[+f.querySelector('[name=iv]:checked').value]); });
}
function invFill(wid, fid, made){
  const w = S.wallets.get(wid);
  dialog(`<h3>${made ? 'เพิ่มหน้า “เชื่อมแอป” ให้แล้ว' : 'กรอกหน้า “เชื่อมแอป”'}</h3><p>ในชีต ที่ช่อง B2 พิมพ์ = แล้วแตะช่องยอดเงินที่ลงทุนไปแล้วในหน้าเดิมของคุณ กด Enter แล้วทำแบบเดียวกันกับมูลค่าตอนนี้ที่ช่อง C2 ทำครั้งเดียว หลังจากนั้นตัวเลขตามกันเอง</p>${invTable(w.name)}<p>พิมพ์ตัวเลขเองก็ได้ ส่วนจำนวนที่ถือกับหน่วยไม่ใส่ก็ได้ กรอกทีหลังได้ พอกรอกแล้วตัวเลขจะขึ้นบนการ์ดเอง</p>
    <a class="btn ghost wide invopen" href="${esc(sheetUrl(fid))}" target="_blank" rel="noopener">เปิดชีต</a>
    <div class="dact"><button class="btn" value="un">เลิกเชื่อม</button><button class="btn" value="no">ไว้ทีหลัง</button><button class="btn primary" value="ok">กรอกแล้ว อ่านเลย</button></div>`, v => { if (v === 'un') return invUnlink(wid); if (v === 'ok' && !needGoogle()) invAttach(wid, fid); });
}

/* ---------- UI: กระเป๋า ---------- */
function creditRow(w, v){
  const c = cardFigs(w, v), li = [w.limit ? `<span>วงเงินเหลือ</span> ${esc(baht(c.left))}` : '', w.close && c.owe ? `<span>บิลที่ต้องจ่าย</span> ${esc(baht(c.bill))}${c.bill && c.due ? ' · ' + dueText(c) : ''}` : '', w.close && c.next ? `<span>รอบถัดไป</span> ${esc(baht(c.next))}` : '', c.inst ? `<span>ผ่อนที่ยังไม่ถึงงวด</span> ${esc(baht(c.inst))}` : ''].filter(Boolean);
  return `<div class="wal sv">${wicHtml(w)}<span class="mid"><b>${esc(w.name)}</b>${li.length ? '' : `<small>${esc(w.type)}</small>`}</span><span class="bal ${v < 0 ? 'exp' : ''}">${esc(baht(Math.abs(v)))}<small>${v > 0 ? 'ยอดในบัตร' : 'ค้างจ่าย'}</small></span><button type="button" data-adj="${esc(w.id)}">ปรับยอด</button><button type="button" class="wdel" data-wdel="${esc(w.id)}" aria-label="ลบกระเป๋า ${esc(w.name)}">ลบ</button>${li.length ? `<div class="ccinfo">${li.map(x => `<small>${x}</small>`).join('')}</div>` : ''}<div class="ccact"><button type="button" class="retbtn" data-cardset="${esc(w.id)}">${iconHtml('li:pen-line')}<span>วงเงินและรอบบิล</span></button>${c.owe > 0 ? `<button type="button" class="retbtn" data-paycard="${esc(w.id)}">${iconHtml('li:credit-card')}<span>จ่ายบิลบัตร</span></button>` : ''}${instPlans(w.name).length ? `<button type="button" class="retbtn" data-insts="${esc(w.id)}"><span>รายการผ่อน</span></button>` : ''}</div></div>`;
}
function renderWallets(){
  const b = balances(); const ws = walletList(), holds = cardHolds(b);
  $('walletTotal').textContent = baht(ws.reduce((a,w) => a + ownBal(w, b.get(w.name)||0), 0));
  $('walletList').innerHTML = ws.map(w => { const v = b.get(w.name)||0; if (isCard(w)) return creditRow(w, v);
    return `<div class="wal${saveType(w) || holds.get(w.name) ? ' sv' : ''}">${wicHtml(w)}<span class="mid"><b>${esc(w.name)}</b><small>${esc(w.type||'')}${w.opening?' · ยอดยกมา '+esc(baht(w.opening)):''}</small></span><span class="bal ${v<0?'exp':''}">${esc(baht(v))}</span><button type="button" data-adj="${esc(w.id)}">ปรับยอด</button><button type="button" class="wdel" data-wdel="${esc(w.id)}" aria-label="ลบกระเป๋า ${esc(w.name)}">ลบ</button>${holds.get(w.name) ? `<div class="ccinfo"><small><span>กันไว้จ่ายบัตร</span> ${esc(baht(holds.get(w.name)))}</small>${holds.inst.get(w.name) ? `<small><span>รวมผ่อนเดือนนี้</span> ${esc(baht(holds.inst.get(w.name)))}</small>` : ''}<small><span>ใช้ได้อีก</span> ${esc(baht(v - holds.get(w.name)))}</small></div>` : ''}${invRow(w)}${retBtn(w)}</div>`; }).join('')
    || '<div class="empty">ยังไม่มีกระเป๋า</div>';
  $('btnOrderWallets').hidden = ws.length < 2;
  renderLoans();
  renderGoals();
}
// เงินให้ยืม: ใครค้างเท่าไร แตะเพื่อดูประวัติและบันทึกตอนได้คืน
function renderLoans(){
  $('loanList').innerHTML = loanList().map(o => `<button type="button" class="wal${o.left > 0 ? '' : ' paid'}" data-loan="${esc(o.name)}"><span class="mid"><b data-raw>${esc(o.name)}</b><small>ให้ยืม ${esc(baht(o.lent))} · คืนแล้ว ${esc(baht(o.back))}${o.bad && (o.left > 0 || o.back) ? ` · ไม่ได้คืน ${esc(baht(o.bad))}` : ''}</small></span><span class="bal">${o.left > 0 ? `${esc(baht(o.left))}<small>ค้างอยู่</small>` : o.bad && !o.left ? `${esc(baht(o.bad))}<small>ไม่ได้คืน</small>` : o.left < 0 ? `${esc(baht(-o.left))}<small>คืนเกิน</small>` : '<small>คืนครบแล้ว</small>'}</span></button>`).join('')
    || '<div class="empty">ยังไม่มีเงินให้ยืม กด + แล้วเลือก “โอน” จากนั้น “ให้ยืม”</div>';
}
function openLoan(type, o){
  resetForm(); S.type = type; S.person = o.name; if (o.wallet) S.wallet = o.wallet;
  if (type === T_BACK) $('amount').value = String(o.left);
  openEntry(); renderEntry();
}
function loanDialog(name){
  const o = loans().get(name); if (!o) return;
  const list = sortTx(liveTx().filter(t => (isLoan(t.type) && t.cat === name) || badOf(t) === name)), p = pendingIds();
  dialog(`<h3 data-raw>${esc(name)}</h3>
    <div class="kpis"><div><span>ให้ยืม</span><b>${esc(baht(o.lent))}</b></div><div><span>คืนแล้ว</span><b>${esc(baht(o.back))}</b></div><div><span>ค้างอยู่</span><b>${esc(baht(Math.max(0, o.left)))}</b></div></div>
    ${o.bad ? `<p><span>ไม่ได้คืน</span> <b>${esc(baht(o.bad))}</b> <span>นับเป็นรายจ่ายแล้ว</span></p>` : ''}
    <div class="list loantx">${list.map(t => itemHtml({ ...t, wallet: dayLabel(t.date), note: [t.wallet, t.note].filter(Boolean).join(' · ') }, p)).join('')}</div>
    ${o.left > 0 ? '<button class="btn wide badbtn" value="bad">ไม่ได้คืนแล้ว</button>' : ''}${o.bad ? '<button class="btn wide badbtn" value="undo">เขากลับมาคืนเงิน</button>' : ''}
    <div class="dact"><button class="btn" value="no">ปิด</button><button class="btn" value="lend">ให้ยืมเพิ่ม</button>${o.left > 0 ? '<button class="btn primary" value="back">ได้คืน</button>' : ''}</div>`, v => { if (v === 'bad') badDialog(name); if (v === 'undo') badUndoDialog(name); if (v === 'lend') openLoan(T_LEND, o); if (v === 'back') openLoan(T_BACK, o); });
}
// ไม่ได้คืนแล้ว: ยอดที่ค้าง (ทั้งหมดหรือบางส่วน) กลายเป็นรายจ่าย ไม่หักกระเป๋าซ้ำ
function badDialog(name){
  const o = loans().get(name); if (!o || !(o.left > 0)) return; const cs = catList(T_EXP).map(c => c.name), def = cs.find(c => /อื่น|other|其他/i.test(c)) || cs[0] || '';
  dialog(`<h3><span data-raw>${esc(name)}</span> <span>ไม่ได้คืนแล้ว</span></h3>
    <label><span>ยอดที่ไม่ได้คืน</span><input name="amt" inputmode="decimal" required value="${esc(String(o.left))}"></label>
    <label><span>นับเป็นรายจ่ายหมวด</span><select name="cat">${cs.map(c => `<option value="${esc(c)}"${c === def ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label><span>วันที่</span><input type="date" name="date" required max="${today()}" value="${today()}"></label>
    <p>ยอดนี้จะเป็นรายจ่ายของวันที่เลือก เงินในกระเป๋าไม่ลดซ้ำ เพราะออกไปตั้งแต่ตอนให้ยืมแล้ว</p>
    <p class="exp small" id="badErr" aria-live="polite"></p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn danger" value="ok">นับเป็นรายจ่าย</button></div>`, async (v, f) => {
    if (v !== 'ok') return; const amount = parseAmount(f.amt.value), now = nowStamp(), cat = f.cat.value, date = f.date.value || today();
    if (!(amount > 0) || amount > (loans().get(name) || { left: 0 }).left) return;
    await saveObj('tx', { id: uid(), createdAt: now, updatedAt: now, time: now.slice(11, 16), status: ST_OK, deleted: false, date, type: T_EXP, amount, cat, wallet: '', toWallet: '', note: 'ให้ยืมแล้วไม่ได้คืน · ' + name, recId: BAD_ID + name });
    renderAll(); const bw = budgetWarn(cat, date.slice(0, 7)); toast('นับเป็นรายจ่ายแล้ว ' + baht(amount) + (bw ? ' · ' + bw : ''), !!bw);
  });
  const f = $('dlgForm'), ok = f.querySelector('[value=ok]');
  f.amt.oninput = () => { const a = parseAmount(f.amt.value), over = a > o.left; ok.disabled = !(a > 0) || over; $('badErr').textContent = over ? 'ค้างอยู่แค่ ' + baht(o.left) : ''; };
}
// ยกเลิก "ไม่ได้คืน": ยอดกลับไปค้างเหมือนเดิม  one = เฉพาะรายการที่แตะ ไม่ใส่ = ทุกรายการของคนนี้ แล้วเปิดหน้าได้คืนต่อ
function badUndoDialog(name, one){
  const ts = one ? [one] : liveTx().filter(t => badOf(t) === name), sum = Math.round(ts.reduce((a, t) => a + t.amount, 0) * 100) / 100; if (!ts.length) return;
  dialog(`<h3><span>ยกเลิกยอดที่ไม่ได้คืนของ</span> <span data-raw>${esc(name)}</span></h3>
    <p><b>${esc(baht(sum))}</b>${one ? ` · ${esc(dayLabel(one.date))} · <span>${esc(one.cat)}</span>` : ''}</p>
    <p>รายจ่ายนี้จะหายไป และยอดกลับมาเป็นเงินที่เขาค้างอยู่ จากนั้นบันทึก “ได้คืน” ได้ตามปกติ</p>
    <div class="dact"><button class="btn" value="no">ปิด</button>${one ? '<button class="btn danger" value="undo">ยกเลิกยอดนี้</button>' : ''}<button class="btn primary" value="back">บันทึกได้คืน</button></div>`, async v => {
    if (v !== 'undo' && v !== 'back') return;
    for (const t of ts) await saveObj('tx', { ...S.tx.get(t.id), deleted: true, updatedAt: nowStamp() });
    renderAll(); toast('ยอดกลับมาค้างเหมือนเดิมแล้ว');
    if (v === 'back') { openLoan(T_BACK, loans().get(name)); $('amount').value = String(sum); updateAmt(); }
  });
}
// เรียงลำดับกระเป๋า: บัตรหน้าแรกและรายการกระเป๋าเรียงตามนี้ (ลำดับเก็บในชีตด้วย)
function orderWalletsDialog(){
  dialog(`<h3>เรียงลำดับกระเป๋า</h3><p>บัตรที่หน้าแรกเรียงตามลำดับนี้ อันบนสุดแสดงเป็นบัตรแรก ใช้ลูกศรเพื่อเลื่อนขึ้นลง</p><div class="mcats" id="mwals"></div>
    <div class="dact"><button class="btn primary" value="no" formnovalidate>เสร็จ</button></div>`, () => {});
  const draw = () => { const l = walletList(); $('mwals').innerHTML = l.map((w, i) => `<div class="mcat"><span class="mname">${esc(cardCfg(w.id).label || w.name)}${w.type ? `<small class="wsub">${esc(w.type)}</small>` : ''}</span><button type="button" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="ขึ้น">↑</button><button type="button" data-mv="${i}" data-d="1" ${i < l.length - 1 ? '' : 'disabled'} aria-label="ลง">↓</button></div>`).join(''); };
  draw();
  $('mwals').onclick = async e => {
    const mv = e.target.closest('[data-mv]'); if (!mv) return;
    const l = walletList(), i = +mv.dataset.mv, j = i + (+mv.dataset.d); if (!l[j]) return;
    const o = l.map((w, k) => k + 1); [o[i], o[j]] = [o[j], o[i]];
    for (let k = 0; k < l.length; k++) if (l[k].order !== o[k]) await saveObj('wallets', { ...l[k], order: o[k] });
    draw(); renderAll();
  };
}
// ลบกระเป๋า: ถ้ามีรายการอยู่จะซ่อนไว้ (ประวัติยังอยู่ครบ) ถ้ายังไม่เคยใช้จะลบออกเลย
function deleteWalletDialog(id){
  const w = S.wallets.get(id); if (!w) return;
  if (walletList().length <= 1) { toast('ต้องมีอย่างน้อย 1 กระเป๋า', true); return; }
  const bal = balances().get(w.name) || 0, used = liveTx().filter(t => t.wallet === w.name || t.toWallet === w.name).length;
  const recs = [...S.rec.values()].filter(x => !x.off && (x.wallet === w.name || x.toWallet === w.name)), pays = cardList().filter(x => x.id !== id && x.payer === w.name); // ยังใช้กระเป๋านี้อยู่: ย้ายให้ในครั้งเดียว
  const other = walletList().filter(x => x.id !== id), def = other.find(x => !isCard(x) && !saveType(x)) || other[0];
  const goals = [...S.goals.values()].filter(g => !g.hidden && g.wallet === w.name).map(g => `“${g.name}”`).join(' ');
  dialog(`<h3>ลบกระเป๋า “${esc(w.name)}”?</h3>
    ${isCard(w) ? bal < 0 ? `<p class="exp"><b><span>ยังค้างบัตรอยู่</span> ${esc(baht(-bal))}</b> <span>ถ้าลบ ยอดนี้จะหายไปจากยอดรวมทุกกระเป๋า</span></p>` : '' : bal ? `<p class="exp"><b>ยังมียอดเงิน ${esc(baht(bal))}</b> ถ้าเงินยังอยู่จริง ควรโอนไปกระเป๋าอื่นก่อน (กดยกเลิก แล้วบันทึกแบบ “โอน”)</p>` : ''}
    <p>${used ? `มี ${used} รายการที่ใช้กระเป๋านี้ รายการเหล่านั้นยังอยู่ในประวัติและสรุปตามเดิม กระเป๋าจะถูกซ่อนจากหน้าแรกและการบันทึก` : 'กระเป๋านี้ยังไม่มีรายการ จะถูกลบออก'}</p>
    ${recs.length || pays.length ? `<label><span>รายการที่ยังใช้กระเป๋านี้ ให้ย้ายไปที่</span><select name="mv">${walOpts(other, def.name)}<option value="">ไม่ย้าย ปิดรายการเหล่านี้</option></select></label><p data-raw>${esc([...recs.map(x => x.name), ...pays.map(x => I18.T('บิลบัตร') + ' ' + x.name)].join(', '))}</p>` : ''}
    ${goals ? `<p>เป้าหมายออมที่นับจากกระเป๋านี้: <span data-raw>${esc(goals)}</span></p><p>เป้าหมายยังอยู่ แต่ยอดออมจะเป็น 0 จนกว่าจะเลือกกระเป๋าใหม่</p>` : ''}
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, async (v, f) => {
    if (v !== 'yes') return;
    const to = f.mv ? f.mv.value : '', sw = n => n === w.name ? to : n;
    for (const x of recs) { const nr = { ...x, wallet: sw(x.wallet), toWallet: sw(x.toWallet) }; if (!to || (x.type === T_TRF && nr.wallet === nr.toWallet)) { await saveObj('rec', { ...x, off: true }); continue; }
      await saveObj('rec', nr); for (const t of waitingTx()) if (t.recId === x.id) await saveObj('tx', { ...t, wallet: sw(t.wallet), toWallet: sw(t.toWallet), updatedAt: nowStamp() }); }
    for (const c of pays) await saveObj('wallets', { ...c, ...(to && !isCard(other.find(x => x.name === to)) ? { payer: to } : { payer: '', auto: '' }) });
    await saveObj('wallets', { ...w, hidden: true });
    if (S.homeWal === id) S.homeWal = ''; $('homeCar').dataset.sig = '';
    renderAll(); toast('ลบกระเป๋าแล้ว');
  });
}
// ประเภทกระเป๋า พร้อมคำอธิบายว่ามีผลกับหน้าสรุปยังไง
const WALLET_TYPES = ['ธนาคาร', 'เงินสด', 'บัตรเครดิต', 'ออม', 'ลงทุน', 'อื่นๆ'];
const TYPE_HINT = { 'บัตรเครดิต': 'รูดซื้อของแล้วเลือกกระเป๋านี้ นับเป็นรายจ่ายวันที่ซื้อ ตอนจ่ายบิลแตะยอดบิลบนการ์ด', 'ออม': 'โอนเข้ากระเป๋านี้ = เงินออม ไม่นับเป็นรายจ่าย และขึ้นยอดออมในหน้าสรุปให้เอง', 'ลงทุน': 'โอนเข้ากระเป๋านี้ = เงินลงทุน ไม่นับเป็นรายจ่าย และขึ้นยอดลงทุนในหน้าสรุปให้เอง' };
function walletTypeField(cur){
  const c = figKind({ type: cur }) || cur || '', list = !c || WALLET_TYPES.includes(c) ? WALLET_TYPES : [c, ...WALLET_TYPES];
  return `<label><span>ประเภท</span><select name="type">${list.map(x => `<option value="${esc(x === c ? cur : x)}"${x === c ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label><p class="typehint" id="typeHint"></p>`;
}
function bindWalletType(f, onSet){ const set = () => { const h = TYPE_HINT[figKind({ type: f.type.value })] || 'กระเป๋าใช้จ่ายทั่วไป เงินที่โอนเข้าไม่นับเป็นเงินออม'; $('typeHint').textContent = h; if (onSet) onSet(); }; f.type.onchange = set; set(); }
const deletedWallet = name => walletList().some(w => w.name === name) ? undefined : [...S.wallets.values()].find(w => w.hidden && w.name === name);
// fromTrf = เปิดจากหน้าโอน: ตั้งต้นเป็นกระเป๋าออม แล้วเลือกเป็นปลายทางให้เลย
function addWalletDialog(fromTrf){
  dialog(`<h3>เพิ่มกระเป๋า</h3>
    <label><span>ชื่อ</span><input name="name" required maxlength="40" placeholder="เช่น กสิกร, ออมทริป"></label>
    ${walletTypeField(fromTrf ? 'ออม' : 'ธนาคาร')}
    <div id="ccBox" hidden>${cardFields({})}${payFields({ name: '' })}</div>
    <label><span id="openLbl">${fromTrf ? 'เงินที่มีอยู่ก่อนแล้ว (ไม่รวมที่กำลังจะโอน)' : 'ยอดเงินตอนนี้'}</span><input name="opening" inputmode="decimal" placeholder="0"></label>
    <p class="typehint" id="oldWal" aria-live="polite" hidden></p>
    <p>ชื่อกระเป๋าใช้อ้างอิงในชีต ตั้งแล้วเปลี่ยนในแอปไม่ได้</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">เพิ่ม</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const name = f.name.value.trim(); if (!name) return;
    if (walletList().some(w => w.name === name)) { toast('มีกระเป๋าชื่อนี้แล้ว'); return; }
    const old = deletedWallet(name), amt = f.opening.value.trim() ? parseAmount(f.opening.value.replace(/^-/,'')) * (f.opening.value.trim().startsWith('-') ? -1 : 1) : 0;
    const order = Math.max(0, ...[...S.wallets.values()].map(w => w.order)) + 1;
    // รายการผูกกับกระเป๋าด้วยชื่อ ชื่อที่เคยลบจึงใช้แถวเดิมในชีต และหักผลของรายการเก่าออก ให้ยอดตอนนี้ตรงกับที่ใส่
    const past = old ? (balances().get(name) || 0) - (old.opening || 0) : 0, card = isCard({ type: f.type.value }), opening = Math.round(((isFinite(amt) ? (card ? -amt : amt) : 0) - past) * 100) / 100;
    const id = old ? old.id : uid(); if (old) localStorage.removeItem(cardKey(id));
    if (S.view === 'home') { S.homeWal = id; S.homeAdd = false; localStorage.setItem('homeWal', id); } // สร้างจากหน้าแรก: เลื่อนไปการ์ดใบใหม่
    await saveObj('wallets', { id, name, type: f.type.value, opening, order, hidden: false, ...(card ? { ...cardVals(f), ...payVals(f) } : { limit: 0, close: 0, due: 0 }) });
    if (fromTrf) S.toWallet = name;
    renderAll(); toast('เพิ่มกระเป๋าแล้ว');
  });
  const f = $('dlgForm'), openLbl = $('openLbl').textContent;
  bindWalletType(f, () => { const card = isCard({ type: f.type.value }); $('ccBox').hidden = !card; $('openLbl').textContent = card ? 'ยอดที่ค้างบัตรตอนนี้' : openLbl; }); // บัตร: ใส่หนี้ที่ค้าง ไม่ใช่วงเงิน
  f.name.oninput = () => { const name = f.name.value.trim(), h = $('oldWal');
    h.hidden = !deletedWallet(name) || !liveTx().some(t => t.wallet === name || t.toWallet === name);
    h.textContent = h.hidden ? '' : 'เคยลบกระเป๋าชื่อนี้ไว้ รายการเก่าจะกลับมาอยู่ในกระเป๋านี้ ส่วนยอดเงินเริ่มตามที่ใส่ด้านบน'; };
}
// ใส่ยอดจริงอย่างเดียว แอปคิดส่วนต่างให้ (กระเป๋าออม/ลงทุน: ส่วนต่างแก้เงินต้นยกมา ดู isOldMoney)
function adjustDialog(wid){
  const w = S.wallets.get(wid); if (!w) return; const cur = balances().get(w.name) || 0, type = saveType(w), card = isCard(w);
  if (card && !w.limit && cur > 0) return cardSetupDialog(wid); // ยอดบัตรเป็นบวก = น่าจะเป็นวงเงิน
  const diffOf = f => { const raw = f.real.value.trim(), neg = /^[-−]/.test(raw), v = raw ? parseAmount(raw.replace(/^[-−]/,'')) : NaN; return Math.round(((neg !== card ? -v : v) - cur) * 100) / 100; };
  dialog(`<h3>ปรับยอด ${esc(w.name)}</h3><p>${card ? 'ในแอปค้างบัตรอยู่' : 'ในแอปตอนนี้'} ${esc(baht(card ? -cur : cur))}</p>
    <label><span>${card ? 'ยอดที่ค้างบัตรจริงตอนนี้' : 'ยอดจริงตอนนี้'}</span><input name="real" inputmode="decimal" required placeholder="${esc(String(card ? -cur : cur))}"></label>
    <p class="adjdiff" id="adjDiff" aria-live="polite"></p>
    ${type ? `<p>แก้เป็นเงินที่มีอยู่ก่อนแล้ว ไม่นับเป็นรายรับหรือรายจ่าย</p><p>ถ้าเพิ่งเก็บเพิ่มให้ใช้ “โอน” ถ้าได้${type === 'ออม' ? 'ดอกเบี้ย' : 'กำไร'}หรือขาดทุนให้ใช้ปุ่มบนการ์ด</p>` : card ? '<p>ไม่นับเป็นรายจ่าย ถ้าเป็นดอกเบี้ยหรือค่าธรรมเนียมบัตร ให้จดเป็นรายจ่ายแทน</p>' : '<p>ไม่นับเป็นรายรับหรือรายจ่าย</p>'}
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">ปรับยอด</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const diff = diffOf(f);
    if (!isFinite(diff)) { toast('ตัวเลขไม่ถูกต้อง'); return; }
    if (!diff) { toast('ยอดตรงกันแล้ว'); return; }
    await saveObj('tx', { id: uid(), date: today(), type: T_ADJ, amount: diff, cat: '', wallet: w.name, toWallet: '', note: 'ปรับยอดให้ตรงบัญชีจริง', status: 'บันทึกแล้ว', recId: '', createdAt: nowStamp(), updatedAt: nowStamp(), deleted: false });
    renderAll(); toast('ปรับยอดแล้ว ส่วนต่าง ' + baht(diff));
  });
  const f = $('dlgForm'), show = () => { const d = diffOf(f); $('adjDiff').innerHTML = !isFinite(d) ? 'แอปคิดส่วนต่างให้เอง' : d ? `<span>แอปจะปรับให้</span> <b>${esc(signed(d))}</b>` : 'ยอดตรงกันแล้ว'; };
  f.real.oninput = show; show();
}
// บันทึกกำไร ดอกเบี้ย หรือขาดทุนที่เกิดขึ้นจริงของกระเป๋าออม/ลงทุน (tx = แก้รายการขาดทุนเดิม)
const RET_BTN = { 'ออม': 'บันทึกดอกเบี้ย / ขาดทุน', 'ลงทุน': 'บันทึกกำไร / ขาดทุน' };
const retBtn = w => saveType(w) ? `<button type="button" class="retbtn" data-ret="${esc(w.name)}">${iconHtml('li:trending-up')}<span>${RET_BTN[saveType(w)]}</span></button>` : '';
function retDialog(name, tx, pl){
  const w = walletList().find(x => x.name === name), inv = saveType(w) !== 'ออม', gain = inv ? 'กำไร / ปันผล' : 'ดอกเบี้ย';
  dialog(`<h3>${tx ? 'แก้รายการขาดทุน' : inv ? 'กำไร / ขาดทุน' : 'ดอกเบี้ย / ขาดทุน'} <span data-raw>${esc(name)}</span></h3>
    ${tx ? '' : `<div class="seg retseg"><label><input type="radio" name="pl" value="gain"${pl === 'loss' ? '' : ' checked'}><span>${gain}</span></label><label><input type="radio" name="pl" value="loss"${pl === 'loss' ? ' checked' : ''}><span>ขาดทุน</span></label></div>`}
    <label><span>จำนวนเงิน</span><input name="amt" inputmode="decimal" required placeholder="0" value="${tx ? esc(String(tx.amount)) : ''}"></label>
    <label><span>วันที่</span><input type="date" name="date" required max="${today()}" value="${tx ? esc(tx.date) : today()}"></label>
    <label><span>โน้ต</span><input name="note" maxlength="120" value="${tx ? esc(tx.note) : ''}"></label>
    <p class="typehint" id="retHint"></p>
    <div class="dact">${tx ? '<button class="btn danger" value="del" formnovalidate>ลบ</button>' : '<button class="btn" value="no" formnovalidate>ยกเลิก</button>'}<button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v === 'del') return deleteTx(tx.id);
    if (v !== 'ok') return;
    const amount = parseAmount(f.amt.value); if (!(amount > 0)) { toast('ใส่จำนวนเงินก่อน'); return; }
    const loss = !!tx || f.pl.value === 'loss', now = nowStamp(), date = f.date.value || today();
    const cat = loss ? '' : (catList(T_INC).find(c => RET_RE.test(c.name)) || { name: 'ดอกเบี้ย/ปันผล' }).name;
    const base = tx ? { ...S.tx.get(tx.id) } : { id: uid(), createdAt: now, status: ST_OK, recId: '', deleted: false, toWallet: '', time: now.slice(11, 16) };
    await saveObj('tx', { ...base, date, type: loss ? T_LOSS : T_INC, amount, cat, wallet: name, note: f.note.value.trim(), updatedAt: now });
    renderAll(); toast(tx ? 'แก้ไขแล้ว' : (loss ? 'บันทึกขาดทุนแล้ว ' : inv ? 'บันทึกกำไรแล้ว ' : 'บันทึกดอกเบี้ยแล้ว ') + baht(amount));
  });
  const f = $('dlgForm'), hint = () => { $('retHint').textContent = (tx || f.pl.value === 'loss' ? 'ยอดกระเป๋านี้จะลดลง แต่ไม่นับเป็นรายจ่าย ' : 'นับเป็นรายรับและผลตอบแทน แยกจากเงินต้นที่ใส่ไป ') + (inv ? 'บันทึกเมื่อขายแล้วหรือได้เงินจริง ราคาที่ขึ้นลงทุกวันยังไม่ต้องบันทึก' : ''); };
  f.querySelectorAll('[name=pl]').forEach(x => { x.onchange = hint; }); hint();
}
/* ---------- ตัวเลือกสี (ตารางแบบ iPhone + ความเข้มอ่อน + สเปกตรัม/แถบเลื่อน) ---------- */
const isHex = v => /^#[0-9a-f]{6}$/i.test(String(v || ''));
function hslHex(h, sat, l){ sat /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = sat * Math.min(l, 1 - l);
  const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0'); return '#' + f(0) + f(8) + f(4); }
// ตารางสีชุดเดียวกับตารางของ iPhone: แถวแรกขาวถึงดำ แล้วไล่แต่ละเฉดจากเข้มไปอ่อน
const CP_GRID = ('fefffe ebebeb d6d6d6 c2c2c2 adadad 999999 858585 707070 5c5c5c 474747 333333 000000 ' +
  '00374a 011d57 11053b 2e063d 3c071b 5c0701 5a1c00 583300 563d00 666100 4f5504 263e0f ' +
  '004d65 012f7b 1a0a52 450d59 551029 831100 7b2900 7a4a00 785800 8d8602 6f760a 38571a ' +
  '016e8f 0042a9 2c0977 61187c 791a3d b51a00 ad3e00 a96800 a67b01 c4bc00 9ba50e 4e7a27 ' +
  '008cb4 0056d6 371a94 7a219e 99244f e22400 da5100 d38301 d19d01 f5ec00 c3d117 669d34 ' +
  '00a1d8 0061fd 4d22b2 982abc b92d5d ff4015 ff6a00 ffab01 fcc700 fefb41 d9ec37 76bb40 ' +
  '01c7fc 3a87fd 5e30eb be38f3 e63b7a fe6250 fe8648 feb43f fecb3e fff76b e4ef65 96d35f ' +
  '52d6fc 74a7ff 864ffd d357fe ee719e ff8c82 fea57d fec777 fed977 fff994 eaf28f b1dd8b ' +
  '93e3fc a7c6ff b18cfe e292fe f4a4c0 ffb5af ffc5ab fed9a8 fde4a8 fffbb9 f1f7b7 cde8b5 ' +
  'cbf0ff d2e2fe d8c9fe efcafe f9d3e0 ffdad8 ffe2d6 feecd4 fef1d5 fdfbdd f6fadb deeed4').split(' ').map(x => '#' + x);
function hexHsl(hex){ const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d ? d / (1 - Math.abs(2 * l - 1)) * 100 : 0, l: l * 100 }; }
const lumOf = hex => { const c = [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const inkOn = hex => isHex(hex) && lumOf(hex) > .45 ? '#0b1433' : '#ffffff';
// สีของช่องหมวด: สีตั้งต้นของแอปถูกปรับให้สดใน CSS ส่วนสีที่ผู้ใช้เลือกเองใช้ตรงตามที่เลือก (--v) พร้อมสีลายเส้นที่อ่านออก (--vi)
const stockColor = hex => COLORS.includes(hex) || CAT_COLORS.includes(hex);
const tint = c => { const hex = isHex(c) ? c.toLowerCase() : '#5a6390'; return `--c:${hex}` + (stockColor(hex) || hex === '#5a6390' ? '' : `;--v:${hex};--vi:${inkOn(hex)}`); };
const SH_MIN = 10, SH_MAX = 95; // ความเข้มอ่อน: ซ้าย = อ่อน ขวา = เข้ม
function colorPickerHtml(name, cur){
  const hex = isHex(cur) ? cur.toLowerCase() : '';
  return `<div class="cpk" data-cpk="${esc(name)}"><input type="hidden" name="${esc(name)}" value="${hex}">
    <div class="cpgrid">${CP_GRID.map(x => `<button type="button" data-cp="${x}" style="background:${x}" class="${x === hex ? 'on' : ''}" aria-label="สี ${x}"></button>`).join('')}</div>
    <div class="cprow"><span class="cpprev"></span><label class="cpshade"><small><span>อ่อน</span><span>เข้ม</span></small><input type="range" data-shade min="0" max="100" aria-label="ความเข้มอ่อนของสี"></label>
    <button type="button" class="cpcustom" data-cpmore aria-expanded="false" aria-label="เลือกสีเอง"><span>+</span></button></div>
    <div class="cpmore" hidden><div class="seg pkseg"><button type="button" data-cptab="spec" class="on">สเปกตรัม</button><button type="button" data-cptab="rgb">แถบเลื่อน</button></div>
      <div class="cpspec"><i></i></div>
      <div class="cprgb" hidden>${['แดง', 'เขียว', 'น้ำเงิน'].map((n, i) => `<label><span>${n}</span><input type="range" data-rgb="${i}" min="0" max="255" aria-label="${n}"><b></b></label>`).join('')}<label><span>รหัสสี</span><input type="text" data-hex maxlength="7" autocapitalize="off" autocomplete="off" spellcheck="false"></label></div></div></div>`;
}
function bindColorPicker(f, onPick){
  f.querySelectorAll('.cpk').forEach(box => {
    const q = x => box.querySelector(x), inp = f.querySelector(`[name="${box.dataset.cpk}"]`), spec = q('.cpspec'), shade = q('[data-shade]'), hexIn = q('[data-hex]');
    let base = hexHsl(isHex(inp.value) ? inp.value : '#ff6a00');
    // วาดตัวเลือกทุกแบบให้ตรงกับสีปัจจุบัน (from = ตัวที่กำลังลาก ไม่ขยับมันซ้ำ)
    const paint = (hex, from) => {
      const c = hexHsl(hex); if (from !== 'shade') base = { ...c, h: c.s ? c.h : base.h };
      q('.cpprev').style.background = hex;
      box.querySelectorAll('.cpgrid [data-cp]').forEach(b => b.classList.toggle('on', b.dataset.cp === hex));
      if (from !== 'shade') shade.value = Math.round((SH_MAX - c.l) / (SH_MAX - SH_MIN) * 100);
      shade.style.setProperty('--tr', `linear-gradient(90deg,${[95, 74, 52, 31, 10].map(l => hslHex(base.h, base.s, l)).join(',')})`);
      if (from !== 'spec') { spec.firstElementChild.style.left = base.h / 360 * 100 + '%'; spec.firstElementChild.style.top = 100 - c.l + '%'; }
      spec.firstElementChild.style.background = hex;
      const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      box.querySelectorAll('[data-rgb]').forEach((e, i) => { if (from !== 'rgb') e.value = v[i]; e.nextElementSibling.textContent = v[i];
        const at = x => `rgb(${v.map((y, j) => j === i ? x : y).join(',')})`; e.style.setProperty('--tr', `linear-gradient(90deg,${at(0)},${at(255)})`); });
      if (from !== 'hex') hexIn.value = hex; };
    const set = (hex, from) => { hex = hex.toLowerCase(); inp.value = hex; paint(hex, from); if (onPick) onPick(hex, box.dataset.cpk); };
    if (isHex(inp.value)) paint(inp.value); else { paint('#ff6a00'); q('.cpprev').style.background = 'transparent'; }
    box.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cp) set(b.dataset.cp);
      if ('cpmore' in b.dataset) { const m = q('.cpmore'); m.hidden = !m.hidden; b.setAttribute('aria-expanded', !m.hidden); b.firstElementChild.textContent = m.hidden ? '+' : '×'; if (!m.hidden) m.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      if (b.dataset.cptab) { const sp = b.dataset.cptab === 'spec'; spec.hidden = !sp; q('.cprgb').hidden = sp; box.querySelectorAll('[data-cptab]').forEach(x => x.classList.toggle('on', x === b)); } });
    shade.addEventListener('input', () => set(hslHex(base.h, base.s, SH_MAX - shade.value / 100 * (SH_MAX - SH_MIN)), 'shade'));
    box.querySelectorAll('[data-rgb]').forEach(e => e.addEventListener('input', () => set('#' + [...box.querySelectorAll('[data-rgb]')].map(x => (+x.value).toString(16).padStart(2, '0')).join(''), 'rgb')));
    hexIn.addEventListener('input', () => { const v = '#' + hexIn.value.trim().replace(/^#/, ''); if (isHex(v)) set(v, 'hex'); });
    hexIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); hexIn.blur(); } });
    const pick = e => { const r = spec.getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      spec.firstElementChild.style.left = x * 100 + '%'; spec.firstElementChild.style.top = y * 100 + '%'; set(hslHex(x * 359.9, 100, 100 - y * 100), 'spec'); };
    spec.addEventListener('pointerdown', e => { e.preventDefault(); spec.setPointerCapture(e.pointerId); pick(e); });
    spec.addEventListener('pointermove', e => { if (spec.hasPointerCapture(e.pointerId)) pick(e); });
  });
}
const cardBg = th => isHex(th) ? ` card-custom${lumOf(th) > .45 ? ' light' : ''}" style="--g:linear-gradient(135deg,color-mix(in oklab,${th} 78%,#000) 0%,${th} 55%,color-mix(in oklab,${th} 82%,#fff) 100%)` : ` card-${th}`;
// ตัวเลือกไอคอน: เลื่อนดูทั้งหมดในหน้าเดียว มีหัวกลุ่ม (เก็บค่าไว้ใน input ชื่อ icon ของฟอร์ม)
const LI_COLORS = ['', '#000000', '#ffffff', '#ff0000', '#ff6a00', '#ffcc00', '#00c853', '#00c2d1', '#0066ff', '#7a00ff', '#ff00a8'];
// pv = { name, cat } แสดงตัวอย่างติดด้านบนตลอดตอนเลื่อนเลือกสี (cat: หน้าตาช่องหมวดเหมือนหน้าบันทึก)
function pickerHtml(cur, col, pv){
  const ico = cur ? iconHtml(cur) : '?', nm = pv ? `<span id="pkName">${esc(pv.name || 'ตัวอย่าง')}</span>` : '';
  const prev = pv && pv.cat ? `<div class="cat" id="pkTile" style="${tint(col)}"><i id="pkPrev">${ico}</i>${nm}</div>` : `<i class="ic" id="pkPrev" style="${tint(col)}">${ico}</i>${nm}`;
  return `<input type="hidden" name="icon" value="${esc(cur||'')}">
    <div class="pk${pv ? ' pin' : ''}"><div class="pkcur">${prev}<input name="emoji" maxlength="8" placeholder="หรือพิมพ์อีโมจิเอง" aria-label="อีโมจิ"></div>
    <div class="seg pkseg" id="pkSeg"><button type="button" data-pk="fe">ปัจจุบัน</button><button type="button" data-pk="li">มินิมอล</button></div>
    <div class="lcol" id="pkCol" hidden><small>สีเส้น</small>${LI_COLORS.map(x => x ? `<button type="button" data-lc="${x}" style="background:${x}" aria-label="สี ${x}"></button>` : '<button type="button" data-lc="" class="lcauto" aria-label="สีอัตโนมัติ">อัตโนมัติ</button>').join('')}<label class="cpcustom" title="เลือกสีเอง"><span>+</span><input type="color" value="#1d4ed8" aria-label="เลือกสีเอง"></label></div>
    <div class="pkgrid" id="pkGrid"></div></div>`;
}
const pickerGrid = (style, cur) => (style === 'li' ? LI_GROUPS : FE_GROUPS).map(g => `<div class="pkh">${esc(g.name)}</div>` + g.icons.map(k => { const v = style + ':' + k; return `<button type="button" data-ic="${v}" class="${cur === v ? 'on' : ''}" aria-label="${esc(k.replace(/-/g,' '))}">${iconHtml(v)}</button>`; }).join('')).join('');
const pvTint = hex => ($('pkTile') || $('pkPrev')).setAttribute('style', tint(hex));
const pvName = v => { $('pkName').textContent = v.trim() || 'ตัวอย่าง'; };
function bindPicker(f){
  // สลับแบบไอคอน: เปิดมาที่แบบของไอคอนเดิม ถ้ายังไม่มีไอคอนใช้แบบที่เลือกดูล่าสุด
  let lineCol = (liParse(f.icon.value) || {}).col || '';
  const markCol = () => $('pkCol').querySelectorAll('[data-lc]').forEach(b => b.classList.toggle('on', b.dataset.lc === lineCol));
  const setCol = x => { lineCol = x.toLowerCase(); markCol(); const li = liParse(f.icon.value); if (li) { f.icon.value = 'li:' + li.name + (lineCol ? ':' + lineCol : ''); $('pkPrev').innerHTML = iconHtml(f.icon.value); } };
  $('pkCol').onclick = e => { const b = e.target.closest('[data-lc]'); if (b) setCol(b.dataset.lc); };
  $('pkCol').querySelector('input').oninput = e => { e.stopPropagation(); setCol(e.target.value); };
  const show = style => { const g = $('pkGrid'), li = liParse(f.icon.value); $('pkCol').hidden = style !== 'li'; markCol(); g.innerHTML = pickerGrid(style, li ? 'li:' + li.name : f.icon.value);
    $('pkSeg').querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.pk === style); b.setAttribute('aria-pressed', b.dataset.pk === style); });
    const on = g.querySelector('.on'); requestAnimationFrame(() => { g.scrollTop = on ? on.offsetTop - g.offsetTop - 40 : 0; }); };
  const had = f.icon.value.slice(0, 3); show(had === 'li:' ? 'li' : had === 'fe:' ? 'fe' : localStorage.getItem('iconStyle') === 'li' ? 'li' : 'fe');
  $('pkSeg').onclick = e => { const b = e.target.closest('[data-pk]'); if (!b) return; localStorage.setItem('iconStyle', b.dataset.pk); show(b.dataset.pk); };
  $('pkGrid').onclick = e => { const b = e.target.closest('[data-ic]'); if (!b) return; f.icon.value = b.dataset.ic + (b.dataset.ic.startsWith('li:') && lineCol ? ':' + lineCol : ''); f.emoji.value = '';
    $('pkGrid').querySelectorAll('.on').forEach(x => x.classList.remove('on')); b.classList.add('on'); $('pkPrev').innerHTML = iconHtml(f.icon.value); };
  f.emoji.oninput = () => { const v = f.emoji.value.trim(); if (v) { f.icon.value = v; $('pkPrev').innerHTML = iconHtml(v); } };
}
function addCatDialog(){
  const defCol = COLORS[S.cats.size % COLORS.length];
  dialog(`<h3>เพิ่มหมวด${esc(S.type)}</h3><label><span>ชื่อหมวด</span><input name="name" required maxlength="30"></label>
    ${pickerHtml('', defCol, { cat: true })}
    <div><span class="lbl">สีพื้นหลังช่องหมวด</span>${colorPickerHtml('color', defCol)}</div>
    ${S.type === T_EXP || S.type === T_INC ? groupField(null, S.type) : ''}
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">เพิ่ม</button></div>`, async (v, f) => {
    if (v !== 'ok') return; const name = f.name.value.trim(); if (!name) return;
    if (catList(S.type).some(c => c.name === name)) { toast('มีหมวดนี้แล้ว'); return; }
    const old = [...S.cats.values()].find(c => c.name === name && c.type === S.type && c.hidden);
    const all = [...S.cats.values()]; const order = Math.max(0, ...all.map(c => c.order)) + 1;
    await reviveGroup(groupVal(f, S.type));
    if (old) await saveObj('cats', { ...old, hidden: false, order, group: groupVal(f, S.type) || old.group, icon: (f.icon.dataset.auto ? '' : f.icon.value.trim()) || old.icon || f.icon.value.trim() }); // เคยลบไว้ เอากลับมา
    else await saveObj('cats', { id: uid(), name, type: S.type, color: f.color.value || COLORS[all.length % COLORS.length], order, hidden: false, icon: f.icon.value.trim(), group: groupVal(f, S.type) });
    S.cat = name; renderEntry();
  });
  const f = $('dlgForm'); bindGroup(f); bindPicker(f); bindColorPicker(f, pvTint);
  f.name.oninput = () => { pvName(f.name.value); if (f.icon.value && !f.icon.dataset.auto) return; const g = guessIcon(f.name.value); f.icon.value = g; f.icon.dataset.auto = '1'; $('pkPrev').innerHTML = g ? iconHtml(g) : '?'; };
  $('pkGrid').addEventListener('click', () => { delete f.icon.dataset.auto; });
}
// แก้หมวด: เปลี่ยนไอคอน/สี หรือลบ (ซ่อน) รายการเก่าที่ใช้หมวดนี้ยังอยู่ครบ
const CAT_COLORS = ['#e8452c','#f08a24','#d6a400','#1f9d6b','#2aa7ad','#3b6fd8','#6b4fd8','#b5479b','#7a5c3e','#5a6390'];
function editCatDialog(id){
  const c = S.cats.get(id); if (!c) return;
  const used = [...S.tx.values()].filter(t => !t.deleted && t.cat === c.name && t.type === c.type).length;
  dialog(`<h3>แก้หมวด “${esc(c.name)}”</h3>
    ${pickerHtml(catIconKey(c.name, c.type), c.color, { name: c.name, cat: true })}
    <div><span class="lbl">สีพื้นหลังช่องหมวด</span>${colorPickerHtml('color', c.color)}</div>
    ${c.type === T_EXP || c.type === T_INC ? groupField(c, c.type) : ''}
    <p>${used ? `มี ${used} รายการที่ใช้หมวดนี้ ถ้าลบหมวด รายการเก่ายังอยู่และยังนับในสรุป แต่จะเลือกหมวดนี้ตอนบันทึกใหม่ไม่ได้` : 'ยังไม่มีรายการที่ใช้หมวดนี้'}</p>
    <div class="dact"><button class="btn danger" value="del" formnovalidate>ลบหมวด</button><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v === 'del') { await removeCat(c); renderAll(); toast('ลบหมวด ' + c.name + ' แล้ว'); return; }
    if (v !== 'ok') return;
    await reviveGroup(groupVal(f, c.type));
    await saveObj('cats', { ...c, icon: f.icon.value.trim(), color: f.color.value || c.color, group: groupVal(f, c.type) }); renderAll(); toast('บันทึกแล้ว');
  });
  const f = $('dlgForm'); bindGroup(f); bindPicker(f); confirmDel(() => askDelCat(c));
  bindColorPicker(f, pvTint);
}
const removeCat = async c => { await saveObj('cats', { ...c, hidden: true }); if (S.cat === c.name && S.type === c.type) S.cat = ''; };
// จัดการหมวดทั้งหมดของประเภทนี้: เรียงลำดับ แก้ ลบ
function manageCatsDialog(){
  const type = isMove(S.type) ? T_EXP : S.type;
  const list = () => catList(type);
  dialog(`<h3>จัดการหมวด${esc(type)}</h3><p>แตะหมวดเพื่อเปลี่ยนไอคอนและสี ใช้ลูกศรเพื่อเรียงลำดับ ลบหมวดแล้วรายการเก่ายังอยู่ครบ</p><div class="mcats" id="mcats"></div>
    <div class="dact"><button class="btn" value="add" formnovalidate>+ เพิ่มหมวด</button><button class="btn primary" value="no" formnovalidate>เสร็จ</button></div>`, v => { if (v === 'add') addCatDialog(); if (s(v).startsWith('ec:')) editCatDialog(v.slice(3)); });
  const draw = () => { const l = list(); $('mcats').innerHTML = l.map((c, i) => `<div class="mcat"><button class="mname" value="ec:${esc(c.id)}" formnovalidate><i class="ic" style="${tint(c.color||'#5a6390')}">${catIcon(c.name, c.type)}</i><span>${esc(c.name)}</span></button><button type="button" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="ขึ้น">↑</button><button type="button" data-mv="${i}" data-d="1" ${i < l.length - 1 ? '' : 'disabled'} aria-label="ลง">↓</button>${delBtn(c.id)}</div>`).join('') || '<div class="empty">ยังไม่มีหมวด</div>'; };
  draw();
  $('mcats').onclick = async e => {
    const d = e.target.closest('[data-del]'); if (d) { const c = S.cats.get(d.dataset.del); if (await askDelCat(c)) { await removeCat(c); draw(); renderAll(); } return; }
    const mv = e.target.closest('[data-mv]'); if (!mv) return;
    const l = list(), i = +mv.dataset.mv, j = i + (+mv.dataset.d); if (!l[j]) return;
    l.forEach((c, k) => c._o = k + 1); [l[i]._o, l[j]._o] = [l[j]._o, l[i]._o];
    for (const c of l) { const o = c._o; delete c._o; if (c.order !== o) await saveObj('cats', { ...c, order: o }); }
    draw(); renderEntry();
  };
}

/* ---------- รายการประจำ / ล่วงหน้า ---------- */
const parseYmd = d => { const [y,m,dd] = d.split('-').map(Number); return new Date(y, m-1, dd); };
const daysIn = (y, m) => new Date(y, m+1, 0).getDate();
// วันที่ของงวดที่ k (เริ่มที่ 0)
function occ(rc, k){
  if (!rc.start) return null;
  if (rc.unit === 'ครั้งเดียว') return k === 0 ? rc.start : null;
  const st = parseYmd(rc.start), n = rc.every || 1;
  if (rc.unit === 'วัน' || rc.unit === 'สัปดาห์') {
    const d = new Date(st); d.setDate(d.getDate() + k * n * (rc.unit === 'วัน' ? 1 : 7)); return ymd(d);
  }
  const months = k * n * (rc.unit === 'ปี' ? 12 : 1);
  const y = st.getFullYear() + Math.floor((st.getMonth() + months) / 12), m = (st.getMonth() + months) % 12;
  return ymd(new Date(y, m, Math.min(st.getDate(), daysIn(y, m))));
}
const inRange = (rc, k, d) => d && (!rc.end || d <= rc.end) && (!rc.count || k < rc.count);
const occId = (rc, d) => rc.id + '-' + d.replace(/-/g,'');
function nextOcc(rc, after){
  for (let k = 0; k < 5000; k++) { const d = occ(rc, k); if (!inRange(rc, k, d)) return ''; if (d > after) return d; }
  return '';
}
function upcoming(days = 30){
  const td = today(), lim = ymd(new Date(Date.now() + days * 86400000)); const out = [];
  [...S.rec.values()].filter(rc => !rc.off).forEach(rc => {
    for (let k = 0; k < 5000; k++) { const d = occ(rc, k); if (!inRange(rc, k, d) || d > lim) break;
      if (d > td && !S.tx.has(occId(rc, d))) out.push({ rc, d }); }
  });
  return out.sort((a,b) => a.d.localeCompare(b.d));
}
// โหมด Google: เรียกหลังดึงข้อมูลจากชีตเสร็จเท่านั้น เพื่อไม่เขียนทับงวดที่เครื่องอื่นยืนยันไปแล้ว
let recRunning = false;
// สร้างรายการที่ถึงกำหนดแล้ว (id คงที่ต่องวด เครื่องไหนสร้างก่อนก็ไม่ซ้ำ)
async function runRecurring(){
  if (recRunning) return; recRunning = true;
  try {
    const td = today(); let made = 0;
    for (const rc of [...S.rec.values()]) {
      if (rc.off) continue;
      let n = 0;
      for (let k = 0; k < 5000 && n < 100; k++) {
        const d = occ(rc, k); if (!inRange(rc, k, d) || d > td) break;
        const id = occId(rc, d); if (S.tx.has(id)) continue;
        await saveObj('tx', { id, date: d, type: rc.type, amount: rc.amount, cat: rc.type === T_TRF ? '' : rc.cat, wallet: rc.wallet,
          toWallet: rc.type === T_TRF ? rc.toWallet : '', note: rc.note || rc.name, status: rc.mode === M_AUTO ? ST_OK : ST_WAIT,
          recId: rc.id, createdAt: nowStamp(), updatedAt: nowStamp(), deleted: false });
        n++; made++;
      }
      const nx = nextOcc(rc, td);
      if (nx !== rc.next) await saveObj('rec', { ...rc, next: nx });
    }
    made += await runAutoPay();
    if (made) renderAll();
  } finally { recRunning = false; }
}
async function confirmTx(id){ const t = S.tx.get(id); if (!t) return; await saveObj('tx', { ...t, status: ST_OK, updatedAt: nowStamp() }); renderAll(); toast('ยืนยันแล้ว ' + baht(t.amount)); }
async function skipTx(id){ const t = S.tx.get(id); if (!t) return; await saveObj('tx', { ...t, deleted: true, updatedAt: nowStamp() }); renderAll(); toast('ข้ามงวดนี้แล้ว'); }
function recDesc(rc){
  const every = rc.unit === 'ครั้งเดียว' ? 'ครั้งเดียว ' + dayLabel(rc.start) : 'ทุก' + (rc.every > 1 ? ' ' + rc.every + ' ' : '') + rc.unit + (rc.unit === 'เดือน' ? ' วันที่ ' + (+s(rc.start).slice(8)) : '');
  const end = rc.end ? ' · ถึง ' + dayLabel(rc.end) : rc.count ? ' · ' + rc.count + ' งวด' : '';
  return every + end + ' · ' + (rc.mode === M_AUTO ? 'บันทึกให้เลย' : 'ถามก่อน');
}
/* ---------- ต้องจ่าย: รายการประจำ บิลบัตร ผ่อน และหนี้สินในหน้าเดียว ----------
   เงินก้อนเดียวนับที่เดียว: อะไรที่ตัดผ่านบัตรนับในบิลบัตร งวดผ่อนผ่านบัตรที่ยังไม่ถึงวันนับในหนี้ผ่อน ถึงวันแล้วย้ายไปอยู่ในยอดค้างบัตร
   ผ่อน/เงินกู้ที่ไม่ผ่านบัตร = รายการประจำรายจ่ายที่มีจำนวนงวด (rc.count = งวดที่เหลือตอนเริ่มจด, rc.before = งวดที่จ่ายไปก่อนหน้า) */
const r2c = v => Math.round(v * 100) / 100;
const isDebt = rc => !!rc && rc.type === T_EXP && rc.count > 0 && rc.unit !== 'ครั้งเดียว';
const onCard = name => isCard([...S.wallets.values()].find(w => w.name === name));
const occTx = (rc, d) => S.tx.get(occId(rc, d)), txPaid = t => !!t && !t.deleted && t.status !== ST_WAIT;
function debtStat(rc){
  const rows = []; for (let k = 0; k < rc.count; k++) { const d = occ(rc, k); if (!inRange(rc, k, d)) break; const t = occTx(rc, d); rows.push({ k: (rc.before || 0) + k + 1, d, t, paid: txPaid(t) }); }
  const un = rows.filter(o => !o.paid), bf = rc.before || 0;
  const paid = r2c(bf * rc.amount + rows.reduce((a, o) => a + (o.paid ? o.t.amount : 0), 0)), left = r2c(un.length * rc.amount);
  return { rows, n: bf + rows.length, done: bf + rows.length - un.length, leftN: un.length, paid, left, next: un[0], end: rows.length ? rows[rows.length - 1].d : '' };
}
// เรายืมใครมาเท่าไร คืนแล้วเท่าไร (skip = ไม่นับรายการที่กำลังแก้)
function borrows(skip){
  const m = new Map();
  liveTx().forEach(t => { if (!isBor(t.type) || t.id === skip) return; const o = m.get(t.cat) || { name: t.cat, got: 0, back: 0, last: '', txs: [] };
    if (t.type === T_BOR) o.got += t.amount; else o.back += t.amount; if (t.date > o.last) o.last = t.date; o.txs.push(t); m.set(t.cat, o); });
  m.forEach(o => { o.left = r2c(o.got - o.back); });
  return m;
}
// หนี้ทั้งหมด: list = ยังค้าง, done = จ่ายครบแล้ว
function debts(b = balances()){
  const list = [], done = []; let cardPaid = 0;
  const put = o => (o.left > 0 ? list : done).push(o);
  [...S.rec.values()].filter(rc => isDebt(rc) && !rc.off).forEach(rc => { const o = debtStat(rc);
    put({ name: rc.name, left: o.left, paid: o.paid, attr: `data-debt="${esc(rc.id)}"`, ic: catIcon(rc.cat, T_EXP), c: catColor(rc.cat, T_EXP), sub: o.left > 0 ? `<span>งวดที่จ่ายแล้ว</span> ${o.done}/${o.n}` : '' }); });
  cardList().forEach(w => { const c = cardFigs(w, b.get(w.name) || 0), ps = instPlans(w.name); let past = 0;
    ps.forEach(p => { if (p.left > 0) past += p.total - p.left;
      put({ name: p.name, left: p.left, paid: 0, bar: p.total ? (p.total - p.left) / p.total * 100 : 0, attr: `data-plan="${esc(p.id)}"`, ic: catIcon(p.cat, T_EXP), c: catColor(p.cat, T_EXP), sub: `<span data-raw>${esc(w.name)}</span>${p.left > 0 ? ` · <span>ผ่อน งวดที่</span> ${p.n - p.leftN}/${p.n}` : ''}` }); });
    cardPaid += Math.max(0, past - c.owe); // งวดที่ถึงวันแล้วแต่ยังไม่ได้จ่ายบิล อยู่ในยอดค้างบัตร ยังไม่นับว่าจ่ายแล้ว
    if (c.owe > 0) list.push({ name: w.name, left: c.owe, paid: 0, attr: `data-paycard="${esc(w.id)}"`, ic: iconHtml(walletIcon(w)), c: '#3b6fd8', sub: `<span>${c.next > 0 ? 'บิลและยอดที่รูดรอบถัดไป' : 'ยอดค้างบัตร'}</span>` }); });
  borrows().forEach(o => put({ name: o.name, left: o.left, paid: o.back, attr: `data-bor="${esc(o.name)}"`, ic: iconHtml('li:hand-coins'), c: '#f08a24', sub: `<span>ยืมมา</span> ${esc(baht(o.got))} · <span>คืนแล้ว</span> ${esc(baht(o.back))}` }));
  list.sort((x, y) => y.left - x.left);
  const left = r2c(list.reduce((a, o) => a + o.left, 0)), paid = r2c(cardPaid + list.reduce((a, o) => a + o.paid, 0));
  return { list, done, left, paid, pct: left + paid > 0 ? paid / (left + paid) * 100 : 0 };
}
// เดือนนี้: todo = ยังไม่จ่าย (รวมที่ค้างจากเดือนก่อน), card = ตัดผ่านบัตร ไม่นับยอด, done = จ่ายแล้ว
function monthDue(b = balances()){
  const td = today(), mo = td.slice(0, 7), todo = [], card = [], done = [];
  [...S.rec.values()].filter(rc => rc.type === T_EXP).forEach(rc => {
    const look = { ic: catIcon(rc.cat, T_EXP), c: catColor(rc.cat, T_EXP), name: rc.name, rc: rc.id }, debt = isDebt(rc);
    let wait = 0; const more = { n: 0, amt: 0 }, paid = { n: 0, amt: 0, d: '' };
    for (let k = 0; k < 5000; k++) {
      const d = occ(rc, k); if (!inRange(rc, k, d) || d.slice(0, 7) > mo) break;
      const t = occTx(rc, d), now = d.startsWith(mo), ok = txPaid(t);
      if (!now && !(t && !t.deleted && (ok ? t.date.startsWith(mo) : true))) continue; // เดือนก่อน: เอาเฉพาะที่ยังรอจ่าย หรือเพิ่งจ่ายเดือนนี้
      if (!ok && ((rc.off && !(t && !t.deleted)) || (t && t.deleted && !debt))) continue; // ปิดใช้ หรือกดข้ามรอบนี้
      const amt = t && !t.deleted ? t.amount : rc.amount, sub = debt ? `<span>งวดที่</span> ${(rc.before || 0) + k + 1}/${(rc.before || 0) + rc.count}` : '';
      if (onCard(t && !t.deleted ? t.wallet : rc.wallet)) { card.push({ ...look, d, amt, sub: `<span data-raw>${esc(t && !t.deleted ? t.wallet : rc.wallet)}</span>${sub ? ' · ' + sub : ''}`, attr: debt ? `data-debt="${esc(rc.id)}"` : `data-rec="${esc(rc.id)}"` }); continue; }
      if (ok) { paid.n++; paid.amt += amt; if (t.date > paid.d) paid.d = t.date; continue; }
      if (d > td && wait) { more.n++; more.amt += amt; continue; } // รอบถี่ เช่น ทุกสัปดาห์: แสดงครั้งถัดไป ที่เหลือรวมเป็นแถวเดียว
      wait++; todo.push({ ...look, d, amt, sub, attr: `data-payocc="${esc(rc.id)}|${d}"` });
    }
    if (more.n) todo.push({ ...look, d: mo + '-99', amt: r2c(more.amt), sub: `<span>อีก</span> ${more.n} <span>ครั้งในเดือนนี้</span>` });
    if (paid.n) done.push({ ...look, d: paid.d, amt: r2c(paid.amt), sub: paid.n > 1 ? `${paid.n} <span>ครั้ง</span>` : '', attr: debt ? `data-debt="${esc(rc.id)}"` : `data-rec="${esc(rc.id)}"` });
  });
  cardList().forEach(w => { const c = cardFigs(w, b.get(w.name) || 0), look = { ic: iconHtml(walletIcon(w)), c: '#3b6fd8', name: w.name, bill: true, attr: `data-paycard="${esc(w.id)}"` };
    if (c.bill > 0 && (!c.due || c.due.slice(0, 7) <= mo)) todo.push({ ...look, d: c.due || '', amt: c.bill, sub: autoOn(w) && !c.late ? `<span>หักเองจาก</span> <span data-raw>${esc(w.payer)}</span>` : '' });
    const ps = liveTx().filter(t => t.type === T_TRF && t.toWallet === w.name && t.date.startsWith(mo)); if (ps.length) done.push({ ...look, attr: '', d: ps.map(t => t.date).sort().pop(), amt: r2c(ps.reduce((a, t) => a + t.amount, 0)), sub: '' });
    instPlans(w.name).forEach(p => p.txs.forEach(t => { if (t.date.startsWith(mo)) card.push({ ic: catIcon(p.cat, T_EXP), c: catColor(p.cat, T_EXP), name: p.name, d: t.date, amt: t.amount, attr: `data-plan="${esc(p.id)}"`, sub: `<span data-raw>${esc(w.name)}</span> · <span>ผ่อน งวดที่</span> ${instOf(t).k}/${p.n}` }); })); });
  const by = (x, y) => x.d.localeCompare(y.d), sum = l => r2c(l.reduce((a, o) => a + o.amt, 0));
  todo.sort(by); card.sort(by); done.sort((x, y) => by(y, x));
  const left = sum(todo), paid = sum(done);
  return { todo, card, done, left, paid, total: r2c(left + paid), pct: left + paid > 0 ? paid / (left + paid) * 100 : 0 };
}
const payName = o => `${o.bill ? '<span>บิลบัตร</span> ' : ''}<span data-raw>${esc(o.name)}</span>`;
function payRow(o, kind){
  const days = o.d && !o.d.endsWith('-99') ? daysTo(o.d) : null, near = kind === 'todo' && days !== null && days <= 7;
  const when = days === null ? '' : `<span data-raw>${esc(shortDay(o.d))}</span>` + (near ? ` · <span data-raw>${esc(days ? `${days < 0 ? NT_WORDS[2] : NT_WORDS[0]} ${Math.abs(days)} ${NT_WORDS[1]}` : NT_WORDS[3])}</span>` : '');
  const ic = `<i class="ic" style="${tint(o.c)}">${o.ic}</i>`, mid = `<span class="mid"><b>${payName(o)}</b><small class="${near ? days < 0 ? 'plate' : 'pnear' : ''}">${[when, o.sub].filter(Boolean).join(' · ')}</small></span>`;
  if (kind === 'todo') return `<div class="item">${ic}${mid}<span class="rt"><b>${esc(baht(o.amt))}</b></span>${o.attr ? `<button type="button" class="pay" ${o.attr}>จ่าย</button>` : ''}</div>`;
  const tag = o.attr ? 'button' : 'div';
  return `<${tag}${o.attr ? ` type="button" ${o.attr}` : ''} class="item${kind === 'done' ? ' pdone' : ''}">${ic}${mid}<span class="rt"><b>${esc(baht(o.amt))}</b><small>${kind === 'done' ? '✓' : 'ไม่นับซ้ำ'}</small></span></${tag}>`;
}
function renderRec(){
  const b = balances(), M = monthDue(b), D = debts(b), all = S.payTab === 'a';
  renderHomePay(M, D);
  document.querySelectorAll('#paySeg button').forEach(x => { const on = (x.dataset.pt === 'a') === all; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  const sec = (title, rows) => rows.length ? `<h2 class="sub">${title}</h2><div class="plist">${rows.join('')}</div>` : '';
  const hero = (lbl, big, cls, pct, l, r) => `<div class="phero"><small>${lbl}</small><strong>${esc(baht(big))}</strong><div class="track"><div class="fill ${cls}" style="width:${pct.toFixed(1)}%"></div></div><div class="r"><small>${l}</small><small>${r}</small></div></div>`;
  if (!all) {
    // รายรับ เงินโอน และรายการผ่านบัตรที่ตั้ง "ถามก่อน" ยืนยันตรงนี้ ส่วนรายจ่ายอื่นมีปุ่มจ่ายในแถวของมันเอง
    const w = waitingTx().filter(t => { const rc = S.rec.get(t.recId); return !rc || rc.type !== T_EXP || onCard(t.wallet); });
    const wait = w.map(t => `<div class="wait"><span class="mid"><b>${esc(t.note || t.cat)}</b><small>${esc(dayLabel(t.date))} · ${esc(t.type === T_TRF ? t.wallet + ' → ' + t.toWallet : t.cat + ' · ' + t.wallet)}</small></span><span class="amt ${t.type === T_INC ? 'inc' : t.type === T_EXP ? 'exp' : ''}">${esc(baht(t.amount))}</span><span class="wbtn"><button type="button" class="btn primary" data-ok="${esc(t.id)}">ยืนยัน</button><button type="button" class="btn" data-tx="${esc(t.id)}">แก้</button><button type="button" class="btn" data-skip="${esc(t.id)}">ข้าม</button></span></div>`).join('');
    $('payBody').innerHTML = (M.total ? hero('เดือนนี้ต้องจ่ายอีก', M.left, 'pm', M.pct, `<span>จ่ายแล้ว</span> ${esc(baht(M.paid))}`, `<span>ทั้งเดือน</span> ${esc(baht(M.total))}`) : '')
      + (wait ? `<h2 class="sub">รอยืนยัน</h2>${wait}` : '')
      + sec('ยังไม่จ่าย', M.todo.map(o => payRow(o, 'todo'))) + sec('ตัดผ่านบัตร (ไปรวมในบิลบัตร)', M.card.map(o => payRow(o, 'card'))) + sec('จ่ายแล้ว', M.done.map(o => payRow(o, 'done')))
      || '<div class="empty">เดือนนี้ไม่มีรายการต้องจ่าย กด “เพิ่มรายการ” เช่น ค่าห้อง ค่าเน็ต ผ่อนรถ</div>';
    return;
  }
  const debtRow = (o, done) => { const pct = o.bar ?? (o.paid ? o.paid / (o.paid + o.left) * 100 : 0);
    return `<button type="button" class="item${done ? ' pdone' : ''}" ${o.attr}><i class="ic" style="${tint(o.c)}">${o.ic}</i><span class="mid"><b data-raw>${esc(o.name)}</b><small>${o.sub}</small>${!done && pct ? `<span class="pbar"><i style="width:${pct.toFixed(1)}%"></i></span>` : ''}</span><span class="rt"><b>${done ? '✓' : esc(baht(o.left))}</b></span></button>`; };
  const recRow = rc => `<button type="button" class="item${rc.off ? ' off' : ''}" data-rec="${esc(rc.id)}"><i class="ic" style="${tint(rc.type === T_TRF ? '#2aa7ad' : catColor(rc.cat, rc.type))}">${rc.type === T_TRF ? '⇄' : catIcon(rc.cat, rc.type)}</i><span class="mid"><b>${esc(rc.name)}</b><small>${esc(recDesc(rc))}${onCard(rc.wallet) ? ` · <span data-raw>${esc(rc.wallet)}</span>` : ''}</small></span><span class="amt ${rc.type === T_INC ? 'inc' : ''}">${esc(baht(rc.amount))}</span></button>`;
  const past = rc => rc.unit === 'ครั้งเดียว' && !!S.tx.get(occId(rc, rc.start)) && S.tx.get(occId(rc, rc.start)).status !== ST_WAIT; // ล่วงหน้าครั้งเดียวที่จบแล้ว
  const rs = [...S.rec.values()].filter(rc => !past(rc)).sort((x, y) => s(x.next || '9').localeCompare(s(y.next || '9')) || x.name.localeCompare(y.name, 'th')), on = rs.filter(rc => !rc.off && !isDebt(rc));
  $('payBody').innerHTML = (D.left ? hero('หนี้สินทั้งหมดเหลือ', D.left, 'pd', D.pct, `<span>จ่ายไปแล้ว</span> ${esc(baht(D.paid))}`, Math.floor(D.pct) + '%') : '')
    + sec('หนี้สิน', D.list.map(o => debtRow(o))) + sec('จ่ายประจำ / ล่วงหน้า (ไม่ใช่หนี้)', on.filter(rc => rc.type === T_EXP).map(recRow))
    + sec('รายรับและโอนประจำ', on.filter(rc => rc.type !== T_EXP).map(recRow)) + sec('จ่ายครบแล้ว', D.done.map(o => debtRow(o, true))) + sec('ปิดใช้', rs.filter(rc => rc.off).map(recRow))
    || '<div class="empty">ยังไม่มีรายการ เช่น เงินเดือน ค่าห้อง ผ่อนรถ เงินที่ยืมมา</div>';
}
// หน้าแรก: แถบขนาดเท่าเป้าหมายออม อยู่ใต้เป้าหมายออม
function renderHomePay(M, D){
  const bar = (tab, name, left, pct, cls) => `<button type="button" class="goal mini" data-go="rec" data-ptab="${tab}"><div class="bl"><b>${name}</b><span>${left > 0 ? `<b><span>เหลือ</span> ${esc(baht(left))}</b> · <span>จ่ายแล้ว</span> ${Math.floor(pct)}%` : '<b>จ่ายครบแล้ว</b>'}</span></div><div class="track"><div class="fill ${cls}" style="width:${pct.toFixed(1)}%"></div></div></button>`;
  const html = (M.total ? bar('m', 'เดือนนี้', M.left, M.pct, 'pm') : '') + (D.left ? bar('a', 'หนี้สินทั้งหมด', D.left, D.pct, 'pd') : '');
  $('homePay').innerHTML = html ? `<div class="sechead"><h2 class="sub">ต้องจ่าย</h2><button type="button" class="linkbtn" data-go="rec" data-ptab="${M.total ? 'm' : 'a'}" aria-label="ดูรายการต้องจ่าย">ดูทั้งหมด</button></div><div class="hgl">${html}</div>`
    : '<button type="button" class="goalnew" data-payadd="1">+ เพิ่มรายการต้องจ่าย</button>';
}
// เพิ่มรายการ: เลือกแบบก่อน แต่ละแบบเป็นฟอร์มของตัวเอง
const PAY_KINDS = [['rec', 'ประจำ', 'ค่าห้อง ค่าเน็ต เงินเดือน'], ['debt', 'ผ่อน / เงินกู้', 'รถ บ้าน ผ่านบัตร'], ['bor', 'ยืมคนอื่น', 'ทยอยคืนได้']];
const payKinds = cur => `<div class="pkind">${PAY_KINDS.map(([k, n, h]) => `<button type="button" data-kind="${k}" class="${k === cur ? 'on' : ''}" aria-pressed="${k === cur}"><b>${n}</b><small>${h}</small></button>`).join('')}</div>`;
const bindKinds = () => $('dlgForm').querySelectorAll('[data-kind]').forEach(x => { x.onclick = () => { if (!x.classList.contains('on')) $('dlg').close('k:' + x.dataset.kind); }; });
const goKind = v => { if (!s(v).startsWith('k:')) return false; const k = v.slice(2); if (k === 'rec') recDialog(null); else if (k === 'debt') debtDialog(null); else borDialog(T_BOR, ''); return true; };
const walOpts = (ws, cur) => (cur && !ws.some(w => w.name === cur) ? [...ws, { name: cur }] : ws).map(w => `<option value="${esc(w.name)}"${w.name === cur ? ' selected' : ''}>${esc(w.name)}</option>`).join('');
// กดบันทึกแล้วข้อมูลไม่ครบ: บอกที่ช่องนั้น หน้าต่างไม่ปิด (toast ถูกหน้าต่างบัง)
const clearBad = e => { if (e.target.setCustomValidity) e.target.setCustomValidity(''); };
function guardOk(check){ const f = $('dlgForm'), ok = f.querySelector('[value=ok]');
  f.addEventListener('input', clearBad);
  ok.onclick = e => { const bad = check(f); if (bad) { bad[0].setCustomValidity(I18.T(bad[1])); if (!f.reportValidity()) e.preventDefault(); } }; }
const posNum = el => { const x = parseAmount(el.value); return x > 0 ? x : 0; };
/* ผ่อน / เงินกู้ ผ่านบัตร = งวดผ่อนของบัตร (saveInst) จ่ายจากกระเป๋าอื่น = รายการประจำที่มีจำนวนงวด */
function debtDialog(rc, pre = {}){
  const ws = walletList(), st = rc && debtStat(rc), fixed = !!st && st.rows.some(o => o.paid), cs = catList(T_EXP).map(c => c.name);
  const cat = rc ? rc.cat : pre.cat || cs.find(c => /อื่น|other/i.test(c)) || cs[0], wal = rc ? rc.wallet : pre.wallet || (ws.find(w => !isCard(w) && !saveType(w)) || ws[0] || {}).name;
  if (cat && !cs.includes(cat)) cs.unshift(cat);
  dialog(`<h3>${rc ? 'แก้ผ่อน / เงินกู้' : 'เพิ่มรายการ'}</h3>
    ${rc ? '' : payKinds('debt')}
    <label><span>ชื่อรายการ</span><input name="name" required maxlength="40" value="${esc(rc ? rc.name : pre.name || '')}" placeholder="เช่น ผ่อนรถ ผ่อนโทรศัพท์"></label>
    <div class="g2"><label><span>หมวด</span><select name="cat">${cs.map(c => `<option value="${esc(c)}"${c === cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label><span>จ่ายจาก</span><select name="wallet">${walOpts(rc ? ws.filter(w => !isCard(w) || w.name === wal) : ws, wal)}</select></label></div>
    <label data-f="price"><span>ราคาเต็ม</span><input name="price" inputmode="decimal" value="${pre.price || ''}" placeholder="0"></label>
    <label><span data-f="paylbl">ค่างวดต่อเดือน</span><input name="amount" inputmode="decimal" value="${rc ? esc(rc.amount) : ''}" placeholder="0"></label>
    <div class="g2"><label><span>ทั้งหมดกี่งวด</span><input name="n" inputmode="numeric" required value="${st ? st.n : pre.n || ''}"></label>
    <label><span>จ่ายไปแล้วกี่งวด</span><input name="before" inputmode="numeric" placeholder="0" value="${rc ? st.done || '' : ''}"${fixed ? ' disabled' : ''}></label></div>
    <label><span>งวดถัดไปจ่ายวันที่</span><input type="date" name="start" required value="${esc(rc ? (st.next || {}).d || rc.start : today())}"${fixed ? ' disabled' : ''}></label>
    <label class="chk" data-f="auto"><input type="checkbox" name="auto"${rc && rc.mode === M_AUTO ? ' checked' : ''}> <span>ถึงวันแล้วบันทึกว่าจ่ายให้เอง</span></label>
    <div class="ccnote" id="debtSum" aria-live="polite" hidden></div>
    <p data-f="cardnote">งวดผ่อนจะไปรวมในบิลบัตรทุกเดือน วงเงินถูกหักไว้เท่าราคาของที่ยังผ่อนไม่ครบ</p>
    <div class="dact">${rc ? `<button class="btn" value="toggle" formnovalidate>${rc.off ? 'เปิดใช้' : 'ปิดหนี้แล้ว'}</button>` : ''}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (goKind(v)) return;
    if (v === 'toggle') { await saveObj('rec', { ...rc, off: !rc.off }); renderAll(); toast(rc.off ? 'เปิดใช้แล้ว' : 'ปิดหนี้แล้ว ไม่นับในยอดหนี้'); return; }
    if (v !== 'ok') return;
    const o = read(f), name = f.name.value.trim(), now = nowStamp();
    if (o.card) await saveInst({ id: uid(), createdAt: now, updatedAt: now, status: ST_OK, deleted: false, date: f.start.value, time: now.slice(11, 16), type: T_EXP, amount: o.price, cat: f.cat.value, wallet: f.wallet.value, toWallet: '', note: name }, o.n, 0, o.pay, o.before);
    else { const nr = { ...(rc || { id: uid(), unit: 'เดือน', every: 1, end: '', toWallet: '', note: '', off: false }), name, type: T_EXP, amount: o.pay, cat: f.cat.value, wallet: f.wallet.value, mode: f.auto.checked ? M_AUTO : M_ASK };
      if (fixed) nr.count = o.n - (rc.before || 0); else Object.assign(nr, { start: f.start.value, before: o.before, count: o.n - o.before });
      // ยังไม่เคยจ่าย แล้วเปลี่ยนวันเริ่ม: งวดที่รอจ่ายของวันเก่าต้องหายไป
      if (rc && !fixed && rc.start !== nr.start) for (const x of st.rows) if (x.t && !x.t.deleted) await saveObj('tx', { ...x.t, deleted: true, updatedAt: now });
      nr.next = nextOcc(nr, ymd(new Date(Date.now() - 864e5))); await saveObj('rec', nr); if (S.mode === 'demo') await runRecurring(); }
    S.payTab = S.payTab || 'm'; renderAll(); toast('บันทึกแล้ว');
  });
  const f = $('dlgForm'), q = k => f.querySelector(`[data-f=${k}]`); bindKinds();
  const int = el => Math.max(0, parseInt(el.value, 10) || 0);
  const read = f => ({ card: !rc && onCard(f.wallet.value), price: posNum(f.price), pay: posNum(f.amount), n: int(f.n), before: int(f.before) });
  const show = () => { const o = read(f); q('price').hidden = !o.card; q('cardnote').hidden = !o.card; q('auto').hidden = o.card; q('paylbl').textContent = o.card ? 'ค่างวดจริงต่อเดือน (ใส่ถ้ามีดอกเบี้ย)' : 'ค่างวดต่อเดือน';
    const left = o.n - (fixed ? st.done : o.before), c = o.card && o.price && o.n ? instCalc(o.price, o.n, 0, o.pay) : null, each = c ? c.as[o.n - 1] : o.card ? 0 : o.pay, el = $('debtSum');
    el.hidden = !(each > 0 && left > 0 && o.n <= 600); if (el.hidden) return;
    const sum = c ? c.as.slice(o.before).reduce((a, x) => a + x, 0) : each * left, sd = f.start.value, end = sd ? dayIn(+sd.slice(0, 4), +sd.slice(5, 7) - 1 + left - 1, +sd.slice(8)) : '';
    el.innerHTML = `${o.card ? `<span>เดือนละ</span> <b>${esc(baht(each))}</b> · ` : ''}<span>เหลืออีก</span> ${left} <span>งวด</span> <span>รวม</span> <b>${esc(baht(r2c(sum)))}</b>${end ? ` · <span>หมด</span> ${esc(monthLabel(end.slice(0, 7)))}` : ''}${c && c.int ? ` · <span>ดอกเบี้ยรวม</span> ${esc(baht(c.int))}` : ''}`; };
  f.oninput = f.onchange = show; show();
  guardOk(f => { const o = read(f), max = o.card ? INST_MAX : 600;
    if (!f.name.value.trim()) return [f.name, 'ใส่ชื่อรายการ'];
    if (o.card && !o.price) return [f.price, 'ใส่จำนวนเงินก่อน'];
    if (o.card && o.pay && o.pay * o.n < o.price - 1) return [f.amount, 'ค่างวดรวมกันน้อยกว่าราคาเต็ม'];
    if (!o.card && !o.pay) return [f.amount, 'ใส่จำนวนเงินก่อน'];
    if (o.n < (o.card ? 2 : 1) || o.n > max) return [f.n, 'จำนวนงวดไม่ถูกต้อง'];
    if (fixed ? o.n < st.done : o.before >= o.n) return [fixed ? f.n : f.before, 'งวดที่จ่ายแล้วต้องน้อยกว่างวดทั้งหมด']; });
}
function debtInfo(id){
  const rc = S.rec.get(id); if (!rc) return; const o = debtStat(rc);
  dialog(`<h3 data-raw>${esc(rc.name)}</h3>
    <div class="kpis"><div><span>จ่ายไปแล้ว</span><b>${esc(baht(o.paid))}</b></div><div><span>งวดที่จ่ายแล้ว</span><b>${o.done}/${o.n}</b></div><div><span>เหลืออีก</span><b>${esc(baht(o.left))}</b></div></div>
    <p><span>ยอดที่เหลือ = ค่างวด × งวดที่เหลือ รวมดอกเบี้ยแล้ว อาจไม่เท่ายอดปิดบัญชีของธนาคาร</span></p>
    <div class="cclist inl">${o.rows.map(x => `<div class="ccrow${x.paid ? ' past' : ''}"><span>${x.k}. ${esc(dayLabel(x.d))}</span><b>${x.paid ? '✓ ' : ''}${esc(baht(x.paid ? x.t.amount : rc.amount))}</b></div>`).join('')}</div>
    <div class="dact"><button class="btn" value="no">ปิด</button><button class="btn" value="edit">แก้</button>${o.next ? '<button class="btn primary" value="pay">จ่ายงวดถัดไป</button>' : ''}</div>`, v => { if (v === 'edit') recDialog(id); if (v === 'pay') payOccDialog(id, o.next.d); });
}
// จ่ายรอบของวันที่ d: ใช้ id เดียวกับที่แอปสร้างเองเมื่อถึงวัน จ่ายก่อนวันจึงไม่ขึ้นซ้ำ
function payOccDialog(id, d){
  const rc = S.rec.get(id); if (!rc) return; const old = occTx(rc, d), amt = old && !old.deleted ? old.amount : rc.amount, debt = isDebt(rc), b = balances();
  const ws = walletList(), cur = old && !old.deleted ? old.wallet : rc.wallet;
  dialog(`<h3><span>จ่าย</span> <span data-raw>${esc(rc.name)}</span></h3>
    <label><span>จำนวนเงิน</span><input name="amt" inputmode="decimal" required value="${esc(amt)}"></label>
    <label><span>จ่ายจากกระเป๋า</span><select name="from">${walOpts(ws, cur)}</select></label>
    <label><span>วันที่จ่าย</span><input type="date" name="date" required max="${today()}" value="${today()}"></label>
    <p class="typehint" id="payHint" aria-live="polite"></p>
    <div class="dact">${debt ? '' : '<button class="btn" value="skip" formnovalidate>ข้ามรอบนี้</button>'}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">จ่ายแล้ว</button></div>`, async (v, f) => {
    if (v !== 'ok' && v !== 'skip') return; const now = nowStamp(), ok = v === 'ok';
    await saveObj('tx', { time: now.slice(11, 16), ...(old || {}), id: occId(rc, d), date: ok ? f.date.value || today() : d, type: T_EXP, amount: ok ? posNum(f.amt) : amt, cat: rc.cat, wallet: ok ? f.from.value : cur, toWallet: '', note: (old && old.note) || rc.note || rc.name, status: ST_OK, recId: rc.id, createdAt: (old && old.createdAt) || now, updatedAt: now, deleted: !ok });
    const nr = S.rec.get(id), nx = nextOcc(nr, today()); if (nr.next !== nx) await saveObj('rec', { ...nr, next: nx });
    renderAll(); toast(ok ? 'บันทึกว่าจ่ายแล้ว' : 'ข้ามงวดนี้แล้ว');
  });
  const f = $('dlgForm'), hint = () => { const w = ws.find(x => x.name === f.from.value), have = b.get(f.from.value) || 0, left = r2c(have - (posNum(f.amt) || 0)); $('payHint').hidden = isCard(w);
    $('payHint').innerHTML = left < 0 ? `<b class="exp"><span>เงินในกระเป๋านี้ไม่พอ มี</span> ${esc(baht(have))}</b>` : `<span>จ่ายแล้วกระเป๋านี้เหลือ</span> ${esc(baht(left))}`; };
  f.oninput = f.onchange = hint; hint(); guardOk(f => posNum(f.amt) ? null : [f.amt, 'ใส่จำนวนเงินก่อน']);
}
/* ยืมเงินคนอื่น: type = ยืมมา หรือ คืนหนี้, t = รายการที่กำลังแก้ */
function borDialog(type, name, t){
  const back = type === T_REP, all = borrows(t && t.id), left = name && all.get(name) ? all.get(name).left : 0, ws = walletList(), cur = t ? t.wallet : back || name ? (ws.find(w => !isCard(w) && !saveType(w)) || ws[0] || {}).name : '';
  dialog(`<h3>${t ? 'แก้ไขรายการ' : back ? 'คืนเงิน' : name ? 'ยืมเพิ่ม' : 'เพิ่มรายการ'}${name ? ` <span data-raw>${esc(name)}</span>` : ''}</h3>
    ${name ? '' : payKinds('bor')}
    ${name ? '' : `<label><span>ยืมใคร</span><input name="who" required maxlength="40" autocomplete="off" list="borWho" placeholder="ชื่อคน เช่น แม่, พี่นัท"></label><datalist id="borWho">${[...all.keys()].map(n => `<option value="${esc(n)}">`).join('')}</datalist>`}
    <label><span>${back ? 'คืนเท่าไหร่' : 'ยืมมาเท่าไหร่'}</span><input name="amt" inputmode="decimal" required placeholder="0" value="${t ? esc(t.amount) : back ? left : ''}"></label>
    <label><span>${back ? 'จ่ายจากกระเป๋า' : 'เงินเข้ากระเป๋า'}</span><select name="wal"><option value="">${back ? 'ไม่หักจากกระเป๋า (คืนไปก่อนเริ่มจด)' : 'ไม่ต้องเพิ่มยอด (ยืมมาก่อนเริ่มจด)'}</option>${walOpts(ws, cur)}</select></label>
    <label><span>วันที่</span><input type="date" name="date" required max="${today()}" value="${esc(t ? t.date : today())}"></label>
    <label><span>โน้ต</span><input name="note" maxlength="120" value="${esc(t ? t.note : '')}"></label>
    <p>${back ? 'เงินที่คืนไม่นับเป็นรายจ่าย ถ้ามีดอกเบี้ย ให้บันทึกดอกเบี้ยเป็นรายจ่ายแยก' : 'เงินที่ยืมมาไม่นับเป็นรายรับ'}</p>
    <div class="dact">${t ? '<button class="btn danger" value="del" formnovalidate>ลบ</button>' : ''}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (goKind(v)) return; const now = nowStamp();
    if (v === 'del') { await saveObj('tx', { ...t, deleted: true, updatedAt: now }); renderAll(); toast('ลบแล้ว'); return; }
    if (v !== 'ok') return;
    await saveObj('tx', { ...(t || { id: uid(), createdAt: now, time: now.slice(11, 16), recId: '', deleted: false }), status: ST_OK, type, date: f.date.value || today(), amount: posNum(f.amt), cat: name || whoIs(f), wallet: f.wal.value, toWallet: '', note: f.note.value.trim(), updatedAt: now });
    renderAll(); toast('บันทึกแล้ว');
  });
  const whoIs = f => [...all.keys()].find(k => k.toLowerCase() === who(f).toLowerCase()) || who(f); // ชื่อที่ต่างแค่ตัวพิมพ์เล็กใหญ่ = คนเดียวกัน
  const who = f => f.who.value.replace(/\s+/g, ' ').trim(); bindKinds();
  guardOk(f => { const a = posNum(f.amt); if (!name && !who(f)) return [f.who, 'ใส่ชื่อคนที่ให้ยืม']; if (!a) return [f.amt, 'ใส่จำนวนเงินก่อน'];
    if (back && a > left) return [f.amt, 'มากกว่ายอดที่ค้าง ส่วนที่เกินให้บันทึกเป็นรายจ่าย'];
    if (!back && t && a + left < 0) return [f.amt, 'น้อยกว่ายอดที่คืนไปแล้ว']; });
  if (t) confirmDel(() => { const f = $('dlgForm'); if (!back && left < 0) { f.amt.setCustomValidity(I18.T('คืนไปแล้วบางส่วน ลบรายการคืนหนี้ก่อน')); f.reportValidity(); return false; } return askDelete('ลบรายการนี้?', `${t.type} ${t.cat} ${baht(t.amount)}`); });
}
function borInfo(name){
  const o = borrows().get(name); if (!o) return; const p = pendingIds();
  dialog(`<h3><span>ยืม</span> <span data-raw>${esc(name)}</span></h3>
    <div class="kpis"><div><span>ยืมมา</span><b>${esc(baht(o.got))}</b></div><div><span>คืนแล้ว</span><b>${esc(baht(o.back))}</b></div><div><span>ค้างอยู่</span><b>${esc(baht(Math.max(0, o.left)))}</b></div></div>
    <div class="list loantx">${sortTx([...o.txs]).map(t => itemHtml({ ...t, wallet: dayLabel(t.date), note: [t.wallet, t.note].filter(Boolean).join(' · ') }, p)).join('')}</div>
    <div class="dact"><button class="btn" value="no">ปิด</button><button class="btn" value="more">ยืมเพิ่ม</button>${o.left > 0 ? '<button class="btn primary" value="back">คืนเงิน</button>' : ''}</div>`, v => { if (v === 'more') borDialog(T_BOR, name); if (v === 'back') borDialog(T_REP, name); });
}
function recDialog(id){
  if (id && isDebt(S.rec.get(id)) && S.rec.get(id).unit === 'เดือน' && S.rec.get(id).every === 1) return debtDialog(S.rec.get(id));
  const rc = id ? S.rec.get(id) : { name:'', type:T_EXP, amount:'', cat:'', wallet:(walletList()[0]||{}).name||'', toWallet:'', unit:'เดือน', every:1, start:today(), end:'', count:0, mode:M_ASK, note:'' };
  const opt = (arr, v) => arr.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
  const wn = walletList().map(w => w.name);
  const endMode = rc.end ? 'date' : rc.count ? 'count' : 'none';
  dialog(`<h3>${id ? 'แก้รายการประจำ' : 'เพิ่มรายการ'}</h3>
    ${id ? '' : payKinds('rec')}
    <label><span>ชื่อรายการ</span><input name="name" required maxlength="40" value="${esc(rc.name)}" placeholder="เช่น เงินเดือน ค่าห้อง ค่าเน็ต"></label>
    <div class="g2"><label><span>ประเภท</span><select name="type">${opt([T_EXP,T_INC,T_TRF], rc.type)}</select></label>
    <label><span>จำนวนเงิน</span><input name="amount" inputmode="decimal" required value="${esc(rc.amount)}"></label></div>
    <label data-f="cat"><span>หมวด</span><select name="cat"></select></label>
    <div class="g2"><label><span data-f="wl">กระเป๋า</span><select name="wallet">${opt(wn, rc.wallet)}</select></label>
    <label data-f="to"><span>ไปที่</span><select name="toWallet">${opt(wn, rc.toWallet)}</select></label></div>
    <div class="g2"><label><span>ทำซ้ำ</span><select name="unit">${UNITS.map(u => `<option value="${u}"${u === rc.unit ? ' selected' : ''}>${u === 'ครั้งเดียว' ? 'ครั้งเดียว (ล่วงหน้า)' : 'ทุก ' + u}</option>`).join('')}</select></label>
    <label data-f="every"><span>ทุกกี่<span data-f="unitlbl"></span></span><input name="every" inputmode="numeric" value="${esc(rc.every || 1)}"></label></div>
    <label><span data-f="startlbl">เริ่มวันที่</span><input type="date" name="start" required value="${esc(rc.start)}" min="${id ? '' : today()}"></label>
    <div data-f="endblock"><label><span>สิ้นสุด</span><select name="endMode"><option value="none"${endMode === 'none' ? ' selected' : ''}>ไม่มีกำหนด</option><option value="date"${endMode === 'date' ? ' selected' : ''}>ถึงวันที่</option><option value="count"${endMode === 'count' ? ' selected' : ''}>ครบจำนวนงวด</option></select></label>
    <label data-f="endDate"><span>ถึงวันที่</span><input type="date" name="end" value="${esc(rc.end)}"></label>
    <label data-f="endCount"><span>จำนวนงวด</span><input name="count" inputmode="numeric" value="${esc(rc.count || '')}"></label></div>
    <label><span>เมื่อถึงกำหนด</span><select name="mode"><option${rc.mode === M_ASK ? ' selected' : ''}>${M_ASK}</option><option${rc.mode === M_AUTO ? ' selected' : ''}>${M_AUTO}</option></select></label>
    <p>“ถามก่อน” เหมาะกับยอดที่เปลี่ยนทุกครั้ง เช่น ค่าไฟ แอปจะขึ้นให้กดยืนยันหรือแก้ยอดก่อนนับเข้ากระเป๋า</p>
    <div class="dact">${id ? `<button class="btn" value="toggle" formnovalidate>${rc.off ? 'เปิดใช้' : 'ปิดใช้'}</button>` : ''}<button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (goKind(v)) return;
    if (v === 'toggle') { await saveObj('rec', { ...rc, off: !rc.off }); renderAll(); toast(rc.off ? 'เปิดใช้แล้ว' : 'ปิดใช้แล้ว'); return; }
    if (v !== 'ok') return;
    const amount = parseAmount(f.amount.value);
    if (!(amount > 0)) { toast('จำนวนเงินไม่ถูกต้อง'); return; }
    const type = f.type.value;
    if (type === T_TRF && f.wallet.value === f.toWallet.value) { toast('กระเป๋าต้นทางกับปลายทางต้องไม่ซ้ำกัน'); return; }
    const em = f.endMode.value;
    const o = { ...rc, id: rc.id || uid(), name: f.name.value.trim(), type, amount, cat: type === T_TRF ? '' : f.cat.value, wallet: f.wallet.value,
      toWallet: type === T_TRF ? f.toWallet.value : '', unit: f.unit.value, every: Math.max(1, parseInt(f.every.value, 10) || 1), start: f.start.value || today(),
      end: f.unit.value !== 'ครั้งเดียว' && em === 'date' ? f.end.value : '', count: f.unit.value !== 'ครั้งเดียว' && em === 'count' ? Math.max(1, parseInt(f.count.value, 10) || 1) : 0,
      mode: f.mode.value, off: !!rc.off, note: rc.note || '' };
    if (!o.name) { toast('ใส่ชื่อรายการ'); return; }
    o.next = nextOcc(o, ymd(new Date(Date.now() - 86400000)));
    await saveObj('rec', o); if (S.mode === 'demo') await runRecurring(); renderAll(); toast('บันทึกรายการประจำแล้ว');
  });
  const f = $('dlgForm'); bindKinds();
  let lastType = null;
  const sync = () => {
    const t = f.type.value, u = f.unit.value, once = u === 'ครั้งเดียว';
    if (t !== lastType) { f.cat.innerHTML = opt(catList(t === T_TRF ? T_EXP : t).map(c => c.name), rc.type === t ? rc.cat : ''); lastType = t; }
    f.querySelector('[data-f=cat]').hidden = t === T_TRF; f.querySelector('[data-f=to]').hidden = t !== T_TRF;
    f.querySelector('[data-f=wl]').textContent = t === T_TRF ? 'จาก' : 'กระเป๋า';
    f.querySelector('[data-f=every]').hidden = once; f.querySelector('[data-f=unitlbl]').textContent = once ? '' : ' ' + u;
    f.querySelector('[data-f=startlbl]').textContent = once ? 'วันที่' : 'เริ่มวันที่';
    f.querySelector('[data-f=endblock]').hidden = once;
    f.querySelector('[data-f=endDate]').hidden = f.endMode.value !== 'date'; f.querySelector('[data-f=endCount]').hidden = f.endMode.value !== 'count';
  };
  f.type.onchange = sync; f.unit.onchange = sync; f.endMode.onchange = sync; sync();
}

/* ---------- กระเป๋าส่วนกลาง ---------- */
// กระเป๋าแต่ละใบ = Google Sheet แยกหนึ่งไฟล์ แชร์ให้เฉพาะอีเมลที่เชิญ (แท็บ ข้อมูล / สมาชิก / รายการ / แชท)
const SS_OK = 'ยืนยันแล้ว', SS_WAIT = 'รอยืนยัน', SS_NO = 'ปฏิเสธ';
const SH_TYPES = { [SK_DEBT]: [['ยืม', 1], ['จ่ายคืน', -1]], [SK_POOL]: [['ฝากเข้า', 1], ['จ่ายออก', -1], ['ปรับยอด', 1]] };
const SH_INFO = 'ข้อมูล';
const SHT = {
  mem: { title: 'สมาชิก', last: 'D', head: ['อีเมล','ชื่อเรียก','บทบาท','เพิ่มเมื่อ'],
    toRow: o => [o.id, o.name||'', o.role||'', o.at||''],
    fromRow: r => ({ id: s(r[0]).trim().toLowerCase(), name: s(r[1]), role: s(r[2]), at: s(r[3]) }) },
  tx: { title: 'รายการ', last: 'P', head: ['id','วันที่','ประเภท','จำนวนเงิน','โน้ต','ผู้บันทึก','สถานะ','ผู้ยืนยัน','ยืนยันเมื่อ','สลิป','บันทึกเมื่อ','แก้ไขเมื่อ','ลบแล้ว','รหัสสลิป','QR สลิป','ผลตรวจสลิป'],
    toRow: o => [o.id,o.date,o.type,o.amount,o.note||'',o.by,o.status,o.cBy||'',o.cAt||'',o.slip||'',o.createdAt||'',o.updatedAt||'',o.deleted?1:0,o.slipRef||'',o.qr||'',o.check||''],
    fromRow: r => ({ id:s(r[0]), date:toDate(r[1]), type:s(r[2]), amount:num(r[3]), note:s(r[4]), by:s(r[5]).trim().toLowerCase(), status:s(r[6])||SS_OK, cBy:s(r[7]), cAt:s(r[8]), slip:s(r[9]), createdAt:s(r[10]), updatedAt:s(r[11]), deleted:num(r[12])===1, slipRef:s(r[13]), qr:s(r[14]), check:s(r[15]) }) },
  chat: { title: 'แชท', last: 'E', head: ['id','เวลา','ผู้ส่ง','ข้อความ','อ้างอิงรายการ'],
    toRow: o => [o.id, o.at, o.by, o.text, o.ref||''],
    fromRow: r => ({ id:s(r[0]), at:s(r[1]), by:s(r[2]).trim().toLowerCase(), text:s(r[3]), ref:s(r[4]) }) },
  log: { title: 'บันทึกกิจกรรม', last: 'E', head: ['id','เวลา','ผู้ทำ','การกระทำ','อ้างอิงรายการ'],
    toRow: o => [o.id, o.at, o.by, o.text, o.ref||''],
    fromRow: r => ({ id:s(r[0]), at:s(r[1]), by:s(r[2]).trim().toLowerCase(), text:s(r[3]), ref:s(r[4]) }) }
};
const SH_KINDS = ['mem','tx','chat','log'];
function shFromStore(o){ return { id:o.id, info:o.info||{}, err:o.err||'', at:o.at||0, mem:new Map((o.mem||[]).map(x=>[x.id,x])), tx:new Map((o.tx||[]).map(x=>[x.id,x])), chat:new Map((o.chat||[]).map(x=>[x.id,x])), log:new Map((o.log||[]).map(x=>[x.id,x])) }; }
function shToStore(w){ return { id:w.id, info:w.info, err:w.err, at:w.at, mem:[...w.mem.values()], tx:[...w.tx.values()], chat:[...w.chat.values()], log:[...w.log.values()] }; }
const shGet = sid => { if (!S.sh.has(sid)) S.sh.set(sid, shFromStore({ id: sid })); return S.sh.get(sid); };
const persistSh = sid => idb.put('sh', shToStore(shGet(sid)));
const me = () => s(S.email).toLowerCase();
// บันทึกกิจกรรม: ใครทำอะไรเมื่อไร สร้างอัตโนมัติจากการเปลี่ยนแปลงรายการและสมาชิก (เพิ่มต่อท้ายอย่างเดียว ไม่มีการแก้)
function logText(w, kind, o, old){
  const amt = t => t.type + ' ฿' + nf.format(t.amount);
  if (kind === 'tx') {
    if (!old) return 'บันทึก ' + amt(o) + (o.slip ? ' พร้อมสลิป' : '') + (o.note ? ' (' + o.note + ')' : '') + (o.check ? ' · ' + o.check : '') + (o.status === SS_OK && o.cBy === 'SlipOK' ? ' นับยอดอัตโนมัติ' : '');
    if (o.deleted && !old.deleted) return 'ลบ ' + amt(old);
    if (o.status !== old.status && o.status === SS_OK) return 'ยืนยัน ' + amt(o) + ' ของ ' + memName(w, o.by);
    if (o.status !== old.status && o.status === SS_NO) return 'ปฏิเสธ ' + amt(o) + ' ของ ' + memName(w, o.by);
    const ch = [];
    if (o.type !== old.type || o.amount !== old.amount) ch.push('จาก ' + amt(old) + ' เป็น ' + amt(o));
    if (o.date !== old.date) ch.push('วันที่ ' + old.date + ' เป็น ' + o.date);
    if ((o.note||'') !== (old.note||'')) ch.push('โน้ตเป็น "' + (o.note||'') + '"');
    if ((o.slip||'') !== (old.slip||'')) ch.push(o.slip ? 'แนบสลิปใหม่' : 'เอาสลิปออก');
    return ch.length ? 'แก้ ' + (ch[0].startsWith('จาก') ? '' : amt(o) + ': ') + ch.join(', ') : '';
  }
  if (kind === 'mem') {
    if (!old) return o.id === me() ? 'เข้าร่วมกระเป๋า' : 'ชวน ' + o.id;
    if ((o.name||'') !== (old.name||'')) return 'เปลี่ยนชื่อเรียก ' + o.id + ' เป็น "' + o.name + '"';
  }
  return '';
}
async function shLog(sid, text, ref){
  await saveSh(sid, 'log', { id: uid(), at: nowStamp(), by: me(), text, ref: ref || '' });
}
async function saveSh(sid, kind, obj){
  const w = shGet(sid); const old = w[kind].get(obj.id);
  const lt = (kind === 'tx' || kind === 'mem') ? logText(w, kind, obj, old) : '';
  w[kind].set(obj.id, obj); await persistSh(sid);
  const item = { kind: 'sh.' + kind, sid, id: obj.id, row: SHT[kind].toRow(obj), ts: Date.now() };
  item.seq = await idb.put('queue', item); S.queue.push(item);
  if (lt) await shLog(sid, lt, kind === 'tx' ? obj.id : '');
  scheduleSync(600); renderBadge();
}
// กระเป๋าที่สร้างก่อนมีบันทึกกิจกรรม: เพิ่มแท็บให้ครั้งแรกที่ซิงค์ (ถ้าเพิ่มไม่ได้ก็ข้ามไป)
async function ensureLogTab(sid){
  const key = 'shlog:' + sid; if (localStorage.getItem(key)) return true;
  try {
    const m = await api(SHEETS_API + '/' + sid + '?fields=sheets.properties.title');
    if (!(m.sheets || []).some(x => x.properties.title === SHT.log.title)) {
      await api(SHEETS_API + '/' + sid + ':batchUpdate', { method:'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: SHT.log.title, gridProperties: { frozenRowCount: 1 } } } }] }) });
      await api(SHEETS_API + '/' + sid + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + SHT.log.title + "'!A1", values: [SHT.log.head] }] }) });
    }
    localStorage.setItem(key, '1'); return true;
  } catch (e) { if (e instanceof AuthError) throw e; console.error(e); return false; }
}
const shKinds = hasLog => hasLog ? SH_KINDS : SH_KINDS.filter(k => k !== 'log');
async function pullShared(sid, hasLog){
  if (hasLog === undefined) hasLog = await ensureLogTab(sid);
  const kinds = shKinds(hasLog);
  const qs = [rng(SH_INFO, 'A1:B30'), ...kinds.map(k => rng(SHT[k].title, 'A2:' + SHT[k].last))].map(x => 'ranges=' + x).join('&');
  const res = await api(SHEETS_API + '/' + sid + '/values:batchGet?' + qs + '&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING');
  const w = shGet(sid); const info = {};
  ((res.valueRanges[0] || {}).values || []).forEach(r => { if (s(r[0])) info[s(r[0])] = r[1]; });
  w.info = info;
  kinds.forEach((k, i) => {
    const rows = (res.valueRanges[i + 1] || {}).values || [];
    const items = rows.filter(r => s(r[0]).trim()).map(SHT[k].fromRow);
    const pend = new Set(S.queue.filter(q => q.sid === sid && q.kind === 'sh.' + k).map(q => q.id));
    const merged = new Map(items.filter(o => !pend.has(o.id)).map(o => [o.id, o]));
    pend.forEach(pid => { const l = w[k].get(pid); if (l) merged.set(pid, l); });
    w[k] = merged;
  });
  w.at = Date.now(); w.err = '';
  await persistSh(sid);
}
async function syncShared(sid){
  try {
    const hasLog = await ensureLogTab(sid);
    const snap = S.queue.filter(q => q.sid === sid);
    for (const k of shKinds(hasLog)) await pushRows(sid, SHT[k], snap.filter(q => q.kind === 'sh.' + k));
    await pullShared(sid, hasLog);
    await tendInvite(sid);
  } catch (e) {
    if (e instanceof AuthError) throw e;
    const w = shGet(sid); w.err = /HTTP 40[34]/.test(e.message) ? 'เข้าถึงไม่ได้ (อาจถูกยกเลิกการแชร์)' : 'ซิงค์ไม่สำเร็จ'; console.error(e);
    await persistSh(sid);
  }
  if (S.view === 'shared' && S.shOpen === sid) renderShared();
}
// ข้อมูลที่คำนวณจากกระเป๋า
function shCalc(w){
  const kind = s(w.info['ชนิด']) || SK_POOL; const sign = new Map(SH_TYPES[kind].map(x => x));
  let bal = num(w.info['ยอดตั้งต้น']), wait = 0; const byMem = new Map();
  [...w.tx.values()].filter(t => !t.deleted).forEach(t => {
    const v = (sign.get(t.type) || 0) * t.amount;
    if (t.status === SS_OK) { bal += v; if (v > 0 && t.type !== 'ปรับยอด') byMem.set(t.by, (byMem.get(t.by) || 0) + v); }
    else if (t.status === SS_WAIT) wait += 1;
  });
  return { kind, bal: Math.round(bal * 100) / 100, wait, byMem, confirmer: s(w.info['ผู้ยืนยัน']).toLowerCase(), owner: s(w.info['เจ้าของ']).toLowerCase() };
}
const memName = (w, email) => !email ? 'อีกฝ่าย' : email === me() ? 'ฉัน' : ((w.mem.get(email) || {}).name || s(email).split('@')[0]);
function unread(w){
  let seen = ''; try { seen = s(localStorage.getItem('seen:' + w.id)); } catch {}
  return [...w.chat.values()].filter(c => c.by !== me() && c.at > seen && !c.ref).length; // ข้อความอัตโนมัติของรายการนับใน "รายการใหม่" แล้ว
}
// รายการใหม่จากคนอื่น (แจ้งใหม่ หรือมีคนยืนยัน/ปฏิเสธ) ตั้งแต่เปิดดูกระเป๋านี้ครั้งล่าสุด
function txSeen(w){ try { return s(localStorage.getItem('seentx:' + w.id)); } catch { return ''; } }
function newTx(w){ const seen = txSeen(w), m = me(); if (!seen) return [];
  return [...w.tx.values()].filter(t => !t.deleted && ((t.by !== m && s(t.createdAt) > seen) || (t.cBy && t.cBy !== m && s(t.cAt) > seen))); }
function markTxSeen(w){ try { localStorage.setItem('seentx:' + w.id, nowStamp()); } catch {} }
function sharedNews(){ return [...S.shared.values()].filter(x => !x.hidden).map(x => { const w = shGet(x.id); return { x, w, tx: newTx(w).length, chat: unread(w) }; }).filter(n => n.tx || n.chat); }
function markSeen(w){ const last = [...w.chat.values()].reduce((m, c) => c.at > m ? c.at : m, ''); try { localStorage.setItem('seen:' + w.id, last); } catch {} }

/* --- รายการกระเป๋าในแท็บกระเป๋า --- */
function renderSharedList(){
  const list = [...S.shared.values()].filter(x => !x.hidden);
  $('sharedList').innerHTML = list.length ? list.map(x => { const w = shGet(x.id); const c = shCalc(w); const u = unread(w);
    const kind = s(w.info['ชนิด']) || x.kind;
    return `<button type="button" class="wal shw" data-sh="${esc(x.id)}"><span class="mid"><b>${esc(s(w.info['ชื่อ']) || x.name)}</b><small>${esc(kind === SK_DEBT ? 'กระเป๋าหนี้' : 'กองกลาง')} · ${w.mem.size} คน${closedSh(w) ? ' · <span class="pend">ปิดแล้ว</span>' : reqClose(w) ? ' · <span class="pend">ขอปิดบัญชี</span>' : ''}${c.wait ? ' · <span class="pend">รอยืนยัน ' + c.wait + '</span>' : ''}${u ? ' · <span class="pend">แชทใหม่ ' + u + '</span>' : ''}${newTx(w).length ? ' · <span class="pend">อัปเดตใหม่ ' + newTx(w).length + '</span>' : ''}${w.err ? ' · ' + esc(w.err) : ''}</small></span><span class="bal">${esc(baht(c.bal))}<small>${kind === SK_DEBT ? 'ค้างอยู่' : 'ยอดกองกลาง'}</small></span></button>`; }).join('')
    : `<div class="empty">${S.mode === 'google' ? 'ยังไม่มีกระเป๋าส่วนกลาง สร้างใหม่ หรือเข้าร่วมกระเป๋าที่มีคนเชิญไว้' : 'กระเป๋าส่วนกลางต้องเข้าสู่ระบบ Google'}</div>`;
}

// แจ้งเตือนบนเครื่อง (ทำงานตอนแอปเปิดอยู่ เช่นสลับไปแอปอื่น) ไม่ต้องมีเซิร์ฟเวอร์
function notifyNews(){
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  for (const n of sharedNews()) {
    const w = n.w, sig = n.tx + ':' + n.chat + ':' + [...w.tx.values()].length + ':' + w.chat.size; let last = '';
    try { last = localStorage.getItem('notified:' + w.id) || ''; localStorage.setItem('notified:' + w.id, sig); } catch {}
    if (last === sig || (document.visibilityState === 'visible' && S.view === 'shared' && S.shOpen === w.id)) continue;
    const body = [n.tx ? 'รายการใหม่ ' + n.tx : '', n.chat ? 'แชทใหม่ ' + n.chat : ''].filter(Boolean).join(' · ');
    try { const no = new Notification(s(w.info['ชื่อ']) || n.x.name, { body, icon: 'icons/icon-192.png', tag: 'sh-' + w.id }); no.onclick = () => { window.focus(); openShared(w.id); }; } catch {}
  }
}
/* --- ลิงก์เชิญ / QR --- */
// openExternalBrowser=1: LINE จะเปิดลิงก์ใน Safari/Chrome ให้เอง เพราะ Google ไม่ให้ล็อกอินในเบราว์เซอร์ของแอปแชท
const inviteUrl = sid => location.origin + location.pathname + '?openExternalBrowser=1#join=' + encodeURIComponent(sid);
const joinIdOf = t => (s(t).match(/(?:#join=|\/spreadsheets\/d\/)([\w-]{3,})/) || [])[1] || '';
/* ลิงก์เชิญใช้ได้ทันทีโดยไม่ต้องใส่อีเมล: ระหว่างเชิญ ไฟล์เปิดแบบ "ทุกคนที่มีลิงก์" แล้วแอปของเจ้าของปิดให้เอง
   (บัญชีหนี้ปิดเมื่อมีคนเข้าร่วม, ทุกแบบปิดเมื่อครบ 7 วันหรือกดปิด) คนที่เข้าร่วมแล้วได้สิทธิ์เป็นรายอีเมลก่อนปิด
   แถวในแท็บข้อมูล: ลิงก์เชิญ = "<หมดอายุ ms>:<จำนวนสมาชิกตอนเปิด>" */
const INV_KEY = 'ลิงก์เชิญ', INV_DAYS = 7;
const invState = w => { const m = s(w.info[INV_KEY]).match(/^(\d+):(\d+)$/); return m ? { exp: +m[1], n: +m[2] } : null; };
async function openInvite(sid){
  const w = shGet(sid);
  await setInfo(sid, INV_KEY, (Date.now() + INV_DAYS * 86400000) + ':' + w.mem.size); // จดก่อนเปิด จะได้มีคนปิดให้เสมอ
  await api(DRIVE_API + '/' + sid + '/permissions?fields=id', { method:'POST', body: JSON.stringify({ type: 'anyone', role: 'writer', allowFileDiscovery: false }) });
}
async function closeInvite(sid){
  const w = shGet(sid);
  const p = await api(DRIVE_API + '/' + sid + '/permissions?pageSize=100&fields=permissions(id,type,emailAddress)');
  const have = new Set((p.permissions || []).filter(x => x.type === 'user').map(x => s(x.emailAddress).toLowerCase()));
  for (const m of w.mem.keys()) if (!have.has(m)) await shareFile(sid, m, 'writer', false); // ให้สิทธิ์รายคนก่อน ไม่งั้นคนที่เข้ามาด้วยลิงก์จะหลุด
  for (const x of p.permissions || []) if (x.type === 'anyone') await api(DRIVE_API + '/' + sid + '/permissions/' + encodeURIComponent(x.id), { method:'DELETE' });
  await setInfo(sid, INV_KEY, '');
}
async function tendInvite(sid){
  const w = shGet(sid), st = invState(w), c = shCalc(w); if (!st || c.owner !== me()) return;
  if (!(Date.now() > st.exp || closedSh(w) || (c.kind === SK_DEBT && w.mem.size > st.n))) return;
  try { await closeInvite(sid); } catch (e) { if (e instanceof AuthError) throw e; console.error('invite', e); } // รอบหน้าลองใหม่
}
let qrLib = null;
const loadQrLib = () => qrLib || (qrLib = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'vendor/qrcode.min.js';
  sc.onload = () => res(window.qrcode); sc.onerror = () => { qrLib = null; rej(new Error('qrcode')); }; document.head.appendChild(sc); }));
async function qrSvg(text){
  const qrcode = await loadQrLib(); const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 2; let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + m * 2} ${n + m * 2}" shape-rendering="crispEdges" role="img" aria-label="QR code ลิงก์เชิญ"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#0b1433"/></svg>`;
}
function inviteDialog(sid){
  if (needGoogle()) return;
  const w = shGet(sid), name = s(w.info['ชื่อ']) || 'กระเป๋าส่วนกลาง', url = inviteUrl(sid), debt = shCalc(w).kind === SK_DEBT;
  dialog(`<h3>ชวนเข้า “<span data-raw>${esc(name)}</span>”</h3>
    <p>ให้เพื่อนสแกน QR นี้ หรือส่งลิงก์ให้</p>
    <div class="qrbox" id="inviteQr"><span class="muted">กำลังเปิดลิงก์เชิญ…</span></div>
    ${navigator.share ? '<button type="button" class="btn primary wide" id="btnShareLink" disabled>ส่งลิงก์ให้เพื่อน</button>' : ''}
    <button type="button" class="btn wide" id="btnCopyLink" disabled>คัดลอกลิงก์</button>
    <p class="small muted">${debt ? 'ใครที่มีลิงก์นี้เข้าร่วมได้ ลิงก์จะปิดเองเมื่ออีกฝ่ายเข้าร่วม หรือครบ 7 วัน' : 'ใครที่มีลิงก์นี้เข้าร่วมได้ ลิงก์จะปิดเองเมื่อครบ 7 วัน'} ส่งให้เฉพาะคนที่ไว้ใจ</p>
    <details class="invmail" id="invMail"><summary>เชิญด้วยอีเมลแทน</summary>
      <label><span>อีเมล Google ของเพื่อน</span><input name="email" type="email" placeholder="name@gmail.com"></label>
      <button class="btn wide" value="mail">ส่งคำเชิญทางอีเมล</button></details>
    <div class="dact"><button class="btn" value="close" formnovalidate>ปิดลิงก์เชิญ</button><button class="btn" value="no" formnovalidate>เสร็จแล้ว</button></div>`, async (v, f) => {
    if (v === 'close') { try { await pullShared(sid); await closeInvite(sid); toast('ปิดลิงก์เชิญแล้ว'); } catch (e) { console.error(e); toast('ปิดลิงก์ไม่สำเร็จ ลองใหม่', true); } return; }
    if (v !== 'mail') return;
    const e = parseEmails(f.email.value)[0]; if (!e) { toast('ใส่อีเมลก่อน'); return; }
    if (w.mem.has(e)) { toast('เป็นสมาชิกอยู่แล้ว'); return; }
    try { await shareFile(sid, e, 'writer', true, name); } catch (err) { console.error(err); toast('เชิญไม่สำเร็จ'); return; }
    await saveSh(sid, 'mem', { id: e, name: '', role: 'สมาชิก', at: nowStamp() }); renderShared(); toast('ส่งคำเชิญแล้ว');
  });
  const box = $('inviteQr'), copy = $('btnCopyLink'), share = $('btnShareLink');
  copy.onclick = async () => { try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์แล้ว'); } catch { toast('คัดลอกไม่ได้ ใช้ QR แทน', true); } };
  if (share) share.onclick = () => navigator.share({ title: name, text: 'ชวนเข้ากระเป๋าส่วนกลาง “' + name + '” ในแอปรายรับรายจ่าย', url }).catch(() => {});
  openInvite(sid).then(async () => {
    copy.disabled = false; if (share) share.disabled = false;
    try { box.innerHTML = await qrSvg(url); } catch { box.textContent = 'สร้าง QR ไม่ได้ ใช้ลิงก์ด้านล่างแทน'; }
    watchJoin(sid, box);
  }).catch(e => { console.error(e); box.textContent = 'เปิดลิงก์เชิญไม่ได้ ใช้อีเมลด้านล่างแทน'; if ($('invMail')) $('invMail').open = true; });
}
// ระหว่างเปิดหน้า QR ค้างไว้: พอเพื่อนเข้าร่วม บอกทันทีและปิดหน้าต่างให้
function watchJoin(sid, box){
  const before = new Set(shGet(sid).mem.keys());
  const iv = setInterval(async () => {
    if (!box.isConnected || !$('dlg').open) { clearInterval(iv); return; }
    if (document.visibilityState !== 'visible' || S.syncing || !navigator.onLine || !auth.token()) return;
    try { await syncShared(sid); } catch { return; }
    const w = shGet(sid), who = [...w.mem.keys()].find(m => !before.has(m)); if (!who || !box.isConnected) return;
    clearInterval(iv); $('dlg').close('no'); renderSharedList(); toast(memName(w, who) + ' เข้าร่วมแล้ว');
  }, 6000);
}
/* --- ฝั่งคนถูกชวน: เปิดลิงก์ → เข้าสู่ระบบ Google → แตะไฟล์ที่ Google ขึ้นมาให้ → เข้าร่วมแล้ว --- */
let joinTried = false;
function pendingJoin(){ try { return localStorage.getItem('pendingJoin') || ''; } catch { return ''; } }
function setPendingJoin(v){ try { v ? localStorage.setItem('pendingJoin', v) : localStorage.removeItem('pendingJoin'); } catch {} }
// เบราว์เซอร์ในแอปแชท/โซเชียล: Google ไม่ยอมให้ล็อกอิน
const chatBrowser = () => /\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|BytedanceWebview|musical_ly|; wv\)/.test(navigator.userAgent);
async function handleJoin(){
  const sid = pendingJoin(); if (!sid) return;
  if (S.shared.has(sid) && !S.shared.get(sid).hidden) { setPendingJoin(''); openShared(sid); return; }
  if (chatBrowser()) {
    dialog(`<h3>เปิดในเบราว์เซอร์ก่อน</h3><p>Google ไม่ให้เข้าสู่ระบบในหน้านี้ กดเมนู ⋯ หรือ ⋮ ที่มุมจอ แล้วเลือก “เปิดในเบราว์เซอร์”</p><p>หรือคัดลอกลิงก์ไปวางใน Safari หรือ Chrome</p>
      <button type="button" class="btn primary wide" id="btnOutCopy">คัดลอกลิงก์</button><div class="dact"><button class="btn" value="no">ปิด</button></div>`);
    $('btnOutCopy').onclick = async () => { try { await navigator.clipboard.writeText(inviteUrl(sid)); toast('คัดลอกลิงก์แล้ว'); } catch { toast('คัดลอกไม่ได้ ใช้เมนู “เปิดในเบราว์เซอร์” แทน', true); } };
    return;
  }
  if (!navigator.onLine) return; // รอออนไลน์แล้วค่อยลองใหม่
  if (S.mode !== 'google' || !auth.token()) {
    dialog(`<h3>มีคนชวนคุณเข้าบัญชีร่วม</h3><p class="joinname" id="joinName" data-raw hidden></p>
      <ol class="joinsteps"><li>เข้าสู่ระบบด้วย Google</li><li>แตะไฟล์ที่ขึ้นมา แล้วกดเลือก</li></ol>
      <button class="btn primary wide" value="ok">เข้าร่วมด้วย Google</button><div class="dact"><button class="btn" value="no">ไว้ทีหลัง</button></div>`, v => {
      if (v === 'ok') { if (S.mode === 'google') auth.login(); else startGoogle(); } else setPendingJoin(''); });
    joinName(sid);
    return;
  }
  try { await pullShared(sid); setPendingJoin(''); await attachShared(sid); return; } catch {} // เคยเปิดไฟล์นี้แล้ว
  joinShared(sid);
}
// ชื่อบัญชีที่ถูกชวน: อ่านได้ก่อนล็อกอินเมื่อลิงก์เชิญเปิดอยู่ อ่านไม่ได้ก็ไม่แสดง
async function joinName(sid){
  if (!CFG.GOOGLE_API_KEY) return;
  try { const r = await fetch(DRIVE_API + '/' + encodeURIComponent(sid) + '?fields=name&key=' + encodeURIComponent(CFG.GOOGLE_API_KEY)); if (!r.ok) return;
    const n = s((await r.json()).name).replace(/^กระเป๋าส่วนกลาง - /, ''), el = $('joinName'); if (n && el) { el.textContent = n; el.hidden = false; } } catch {}
}
function joinRetryDialog(sid){
  dialog(`<h3>ยังไม่ได้เข้าร่วม</h3><p>กด “ลองอีกครั้ง” แล้วแตะไฟล์ที่ขึ้นมา 1 ครั้ง จากนั้นกดเลือก</p>
    <p>ถ้าไม่มีไฟล์ขึ้นมา ลิงก์อาจปิดแล้ว ให้ขอลิงก์ใหม่จากคนชวน หรือ <a href="${esc(sheetUrl(sid))}" target="_blank" rel="noopener">เปิดไฟล์ใน Google หนึ่งครั้ง</a> แล้วกลับมาลองใหม่</p>
    <p>ถ้ายังไม่ได้ ให้คนชวนกด “เชิญด้วยอีเมลแทน” แล้วใส่อีเมลนี้ จากนั้นกดลองอีกครั้ง<br><b data-raw>${esc(S.email)}</b></p>
    <div class="dact"><button class="btn" value="no">ไว้ทีหลัง</button><button class="btn primary" value="ok">ลองอีกครั้ง</button></div>`, v => { if (v === 'ok') joinShared(sid); else setPendingJoin(''); });
}
function joinDialog(){
  dialog(`<h3>เข้าร่วมบัญชีร่วม</h3><p>เปิดลิงก์หรือสแกน QR ที่เพื่อนส่งมาได้เลย หรือวางลิงก์ตรงนี้</p>
    <label><span>ลิงก์เชิญ</span><input name="link" inputmode="url" autocomplete="off" placeholder="https://…"></label>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">เข้าร่วม</button></div>
    <button class="btn ghost wide" value="mail">ถูกเชิญทางอีเมล เลือกจากไฟล์ที่แชร์มา</button>`, (v, f) => {
    if (v === 'mail') { joinShared(); return; }
    if (v !== 'ok') return;
    const id = joinIdOf(f.link.value); if (!id) { toast('ลิงก์ไม่ถูกต้อง คัดลอกมาใหม่ทั้งอัน', true); return; }
    setPendingJoin(id); handleJoin();
  });
  $('dlgForm').link.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('dlg').close('ok'); } }; // Enter = เข้าร่วม ไม่ใช่ยกเลิก
}
/* --- หน้ากระเป๋าส่วนกลาง --- */
function openShared(sid){ markTxSeen(shGet(sid)); S.shOpen = sid; S.shTab = 'tx'; showView('shared'); renderShared(); window.scrollTo(0,0); scheduleSync(0); }
function slipBadge(t){
  if (!t.slipRef) return ' <span class="qr warnq">ไม่พบ QR</span>';
  const d = findSlip(t.slipRef, t.id);
  if (d && (d.t.createdAt < t.createdAt || (d.t.createdAt === t.createdAt && d.t.id < t.id))) return ' <span class="qr bad">สลิปซ้ำ!</span>';
  return ' <span class="qr good">QR ไม่ซ้ำ</span>';
}
function renderShared(){
  const sid = S.shOpen; if (!sid) return; const w = shGet(sid); const c = shCalc(w); const iConfirm = c.confirmer === me();
  $('viewTitle').textContent = s(w.info['ชื่อ']) || (S.shared.get(sid) || {}).name || 'กระเป๋าส่วนกลาง';
  const debt = c.kind === SK_DEBT;
  const members = [...w.mem.values()];
  const roleTxt = debt ? (iConfirm ? 'คุณเป็นเจ้าหนี้ รายการที่ลูกหนี้แจ้งต้องให้คุณยืนยัน' : 'คุณเป็นลูกหนี้ รายการที่แจ้งต้องรอ ' + memName(w, c.confirmer) + ' ยืนยัน')
    : (iConfirm ? 'คุณเป็นผู้ดูแลเงิน รายการที่สมาชิกแจ้งต้องให้คุณยืนยัน' : 'ผู้ดูแลเงิน: ' + memName(w, c.confirmer) + ' รายการที่คุณแจ้งต้องรอยืนยัน');
  $('shHero').innerHTML = `<span>${debt ? 'ยอดหนี้คงค้าง' : 'ยอดกองกลาง'}${slipOnly(w) ? ' <b class="solock">🔒 ต้องแนบสลิป</b>' : ''}</span><strong>${esc(baht(c.bal))}</strong><small>${esc(closedSh(w) ? 'บัญชีนี้ปิดแล้ว ดูย้อนหลังได้อย่างเดียว' : reqClose(w) ? memName(w, reqClose(w)) + ' ขอปิดบัญชีนี้ ดูที่แท็บสมาชิก → จัดการบัญชี' : slipOnly(w) ? 'ทุกรายการต้องแนบสลิปและให้อีกฝ่ายยืนยันยอดจึงเปลี่ยน' : roleTxt)}</small>${w.err ? `<small class="warnline">${esc(w.err)}</small>` : ''}`;
  document.querySelectorAll('#shSeg button').forEach(b => b.classList.toggle('on', b.dataset.st === S.shTab));
  ['tx','chat','mem','log'].forEach(k => $('sh-' + k).hidden = k !== S.shTab);
  const u = unread(w); $('shChatBadge').textContent = u ? ' (' + u + ')' : '';
  const sign = new Map(SH_TYPES[c.kind]);
  const txs = [...w.tx.values()].filter(t => !t.deleted).sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  const pend = pendingShIds(sid);
  const row = t => { const v = (sign.get(t.type) || 0) * t.amount; const mine = t.by === me();
    const dec = t.status === SS_WAIT && canDecide(w, c, t), so = slipOnly(w);
    const btns = t.status === SS_WAIT ? (dec ? `<button type="button" class="btn primary" data-shok="${esc(t.id)}">ยืนยัน</button><button type="button" class="btn" data-shno="${esc(t.id)}">ปฏิเสธ</button>` : '') + (mine || (iConfirm && !so) ? `<button type="button" class="btn" data-shdel="${esc(t.id)}">ลบ</button>` : '') : (iConfirm && !so ? `<button type="button" class="btn" data-shdel="${esc(t.id)}">ลบ</button>` : '');
    return `<div class="wait shtx ${t.status === SS_NO ? 'off' : ''}"><span class="mid"><b>${esc(t.type)}${t.status === SS_WAIT ? ' <span class="pend">รอยืนยัน</span>' : t.status === SS_NO ? ' <span class="pend">ปฏิเสธ</span>' : ''}${pend.has(t.id) ? ' <span class="pend">รอซิงค์</span>' : ''}</b><small>${esc(dayLabel(t.date))} · ${esc(memName(w, t.by))}${t.note ? ' · ' + esc(t.note) : ''}</small>${t.slip ? `<a class="slip" href="${esc(t.slip)}" target="_blank" rel="noopener">ดูสลิป</a>${slipBadge(t)}` : ''}${t.check ? `<small class="chk ${/ผ่าน/.test(t.check) && !/ไม่ผ่าน/.test(t.check) ? 'ok' : 'bad'}">${esc(t.check)}</small>` : ''}</span><span class="amt ${v > 0 ? (debt ? 'exp' : 'inc') : (debt ? 'inc' : 'exp')}">${esc((v >= 0 ? '+' : '−') + '฿' + nf.format(Math.abs(t.amount)))}</span>${btns ? `<span class="wbtn">${btns}</span>` : ''}</div>`; };
  const waiting = txs.filter(t => t.status === SS_WAIT);
  $('shTxList').innerHTML = (waiting.length ? '<h2 class="sub">รอยืนยัน</h2>' + waiting.map(row).join('') + '<h2 class="sub">ทั้งหมด</h2>' : '')
    + (txs.filter(t => t.status !== SS_WAIT).map(row).join('') || '<div class="empty">ยังไม่มีรายการ</div>');
  // แชท
  const chats = [...w.chat.values()].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  $('shChatList').innerHTML = chats.length ? chats.map(m => `<div class="msg ${m.by === me() ? 'mine' : ''} ${m.ref ? 'sys' : ''}"><small>${esc(memName(w, m.by))} · ${esc(m.at.slice(5, 16))}</small><p>${esc(m.text)}</p></div>`).join('') : '<div class="empty">ยังไม่มีข้อความ</div>';
  if (S.shTab === 'chat') { markSeen(w); const l = $('shChatList'); requestAnimationFrame(() => l.scrollTop = l.scrollHeight); }
  // สมาชิก
  $('shMemList').innerHTML = members.map(m => `<div class="wal"><span class="mid"><b>${esc(memName(w, m.id))}${m.id === c.confirmer ? ' <span class="pend">' + (debt ? 'เจ้าหนี้' : 'ผู้ดูแลเงิน') + '</span>' : ''}</b><small>${esc(m.id)}${m.role && m.id !== c.confirmer ? ' · ' + esc(m.role) : ''}</small></span>${!debt ? `<span class="bal">${esc(baht(c.byMem.get(m.id) || 0))}<small>ฝากเข้าแล้ว</small></span>` : ''}</div>`).join('');
  $('btnShAddMem').hidden = c.owner !== me() || closedSh(w);
  $('btnShAdd').hidden = closedSh(w);
  $('btnShManage').classList.toggle('dot', !!reqClose(w) && reqClose(w) !== me() && !closedSh(w));
  $('shSheetLink').href = sheetUrl(sid);
  // บันทึกกิจกรรม ใหม่สุดอยู่บน
  const logs = [...w.log.values()].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  let lastDay = '';
  $('shLogList').innerHTML = logs.length ? logs.map(l => { const d = l.at.slice(0, 10), head = d !== lastDay ? `<div class="dayhead"><b>${esc(dayLabel(d))}</b></div>` : ''; lastDay = d;
    return head + `<div class="logi"><span class="lt">${esc(l.at.slice(11, 16))}</span><span><b>${esc(memName(w, l.by))}</b> ${esc(l.text)}</span></div>`; }).join('') : '<div class="empty">ยังไม่มีบันทึก</div>';
}
const pendingShIds = sid => new Set(S.queue.filter(q => q.sid === sid && q.kind === 'sh.tx').map(q => q.id));
async function shChat(sid, text, ref){
  await saveSh(sid, 'chat', { id: uid(), at: nowStamp(), by: me(), text, ref: ref || '' });
}

/* --- สร้าง / เข้าร่วม --- */
const needGoogle = () => { if (S.mode !== 'google') { toast('ต้องเข้าสู่ระบบ Google ก่อน'); return true; } if (!navigator.onLine) { toast('ต้องมีเน็ต'); return true; } if (!auth.token()) { toast('ยืนยันบัญชี Google อีกครั้งก่อน'); auth.login(); return true; } return false; };
const parseEmails = t => [...new Set(s(t).split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)))];
function newSharedDialog(){
  if (needGoogle()) return;
  dialog(`<h3>สร้างบัญชีร่วม</h3>
    <label><span>ชื่อบัญชี</span><input name="name" required maxlength="40" placeholder="ตั้งชื่ออะไรก็ได้"></label>
    <div><span class="lbl2">ใช้สำหรับ</span><div class="kindsel"><button type="button" data-kind="${SK_DEBT}" class="on"><b>หนี้</b><small>ยืม–คืน มีเจ้าหนี้กับลูกหนี้</small></button><button type="button" data-kind="${SK_POOL}"><b>เก็บเงินรวม</b><small>หลายคนฝาก–ถอนเงินกองเดียว</small></button></div><input type="hidden" name="kind" value="${SK_DEBT}"></div>
    <label data-k="role"><span>คุณเป็น</span><select name="role"><option value="c">เจ้าหนี้ (ให้ยืม)</option><option value="d">ลูกหนี้ (ยืมมา)</option></select></label>
    <label><span data-k="openlbl">ยอดหนี้ตั้งต้น</span><input name="opening" inputmode="decimal" placeholder="0"></label>
    <details class="invmail"><summary>เชิญด้วยอีเมล (ไม่ใส่ก็ได้ สร้างแล้วมี QR ให้)</summary><label><span data-k="emlbl">อีเมล Google ของอีกฝ่าย</span><textarea name="emails" rows="2"></textarea></label></details>
    <label><span>ชื่อเรียกของคุณในกระเป๋านี้</span><input name="myname" maxlength="30" placeholder="ไม่ใส่ก็ได้"></label>
    <label class="chk"><input type="checkbox" name="slipOnly"> <span>ต้องแนบสลิปเท่านั้น<small>ยอดตั้งต้นใส่ได้ครั้งเดียวตอนนี้ หลังจากนั้นทุกรายการต้องแนบสลิปที่มี QR ไม่ซ้ำ และให้อีกฝ่ายกดยืนยัน ยอดจึงเปลี่ยน รายการที่ยืนยันแล้วลบไม่ได้</small></span></label>
    <p data-k="hint"></p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">สร้างและเชิญ</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const kind = f.kind.value, emails = parseEmails(f.emails.value).filter(e => e !== me());
    const opening = f.opening.value.trim() ? parseAmount(f.opening.value) : 0;
    if (!isFinite(opening)) { toast('ยอดตั้งต้นไม่ถูกต้อง'); return; }
    toast('กำลังสร้างกระเป๋า…');
    try { const sid = await createShared({ kind, name: f.name.value.trim(), iAmCreditor: f.role.value === 'c', opening, emails, myName: f.myname.value.trim(), slipOnly: f.slipOnly.checked }); toast(emails.length ? 'สร้างแล้ว ส่งคำเชิญทางอีเมลแล้ว' : 'สร้างแล้ว'); openShared(sid); if (!emails.length) inviteDialog(sid); }
    catch (e) { console.error(e); toast(e instanceof AuthError ? 'ต้องยืนยันบัญชี Google อีกครั้ง' : 'สร้างไม่สำเร็จ ลองใหม่'); }
  });
  const f = $('dlgForm');
  const sync = () => { const debt = f.kind.value === SK_DEBT;
    f.querySelector('[data-k=role]').hidden = !debt;
    f.querySelector('[data-k=openlbl]').textContent = debt ? 'ยอดหนี้ตั้งต้น' : 'ยอดเงินกองกลางตอนนี้';
    f.querySelector('[data-k=emlbl]').textContent = debt ? 'อีเมล Google ของอีกฝ่าย (คั่นด้วยเว้นวรรคถ้ามีหลายคน)' : 'อีเมล Google ของสมาชิก (คั่นด้วยเว้นวรรคหรือจุลภาค)';
    f.querySelector('[data-k=hint]').textContent = debt ? 'ยอดตั้งต้นแก้ไม่ได้ ลูกหนี้แจ้งจ่ายคืนพร้อมสลิป ยืนยันแล้วยอดลดลง ถ้าเจ้าหนี้ให้ยืมเพิ่ม ต้องแนบสลิปโอนจึงเพิ่มยอดได้ ชวนคนเพิ่มทีหลังได้' : 'ยอดตั้งต้นแก้ไม่ได้ สมาชิกแต่ละคนฝากหรือถอนเงิน (แนบสลิป) แล้วผู้ดูแลเงินกดยืนยัน ชวนสมาชิกเพิ่มทีหลังได้เสมอ'; };
  f.querySelector('.kindsel').onclick = e => { const b = e.target.closest('[data-kind]'); if (!b) return; f.kind.value = b.dataset.kind; f.querySelectorAll('.kindsel button').forEach(x => x.classList.toggle('on', x === b)); sync(); };
  sync();
}
async function createShared({ kind, name, iAmCreditor, opening, emails, myName, slipOnly }){
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Bangkok';
  const titles = [SH_INFO, SHT.mem.title, SHT.tx.title, SHT.chat.title, SHT.log.title];
  const sh = await api(SHEETS_API, { method:'POST', body: JSON.stringify({ properties: { title: 'กระเป๋าส่วนกลาง - ' + name, locale: 'en_US', timeZone: tz },
    sheets: titles.map((t, i) => ({ properties: { title: t, index: i, gridProperties: { frozenRowCount: t === SH_INFO ? 0 : 1 } } })) }) });
  const sid = sh.spreadsheetId;
  await api(DRIVE_API + '/' + sid + '?fields=id', { method:'PATCH', body: JSON.stringify({ appProperties: { rairub: 'shared' } }) });
  const debt = kind === SK_DEBT, my = me();
  const confirmer = debt ? (iAmCreditor ? my : emails[0] || '') : my; // ลูกหนี้สร้างเองโดยไม่ใส่อีเมล: คนแรกที่เข้าร่วมเป็นเจ้าหนี้
  const at = nowStamp();
  const mem = [{ id: my, name: myName, role: debt ? (iAmCreditor ? 'เจ้าหนี้' : 'ลูกหนี้') : 'ผู้ดูแลเงิน', at },
    ...emails.map(e => ({ id: e, name: '', role: debt ? (iAmCreditor ? 'ลูกหนี้' : 'เจ้าหนี้') : 'สมาชิก', at }))];
  const info = [['ชนิด', kind], ['ชื่อ', name], ['ผู้ยืนยัน', confirmer], ['เจ้าของ', my], ['ยอดตั้งต้น', opening], ['สร้างเมื่อ', at], ['แอป', location.origin + location.pathname], ['แนบสลิปเท่านั้น', slipOnly ? 1 : 0]];
  await api(SHEETS_API + '/' + sid + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [
    { range: "'" + SH_INFO + "'!A1", values: info },
    { range: "'" + SHT.mem.title + "'!A1", values: [SHT.mem.head, ...mem.map(SHT.mem.toRow)] },
    { range: "'" + SHT.tx.title + "'!A1", values: [SHT.tx.head] },
    { range: "'" + SHT.chat.title + "'!A1", values: [SHT.chat.head] },
    { range: "'" + SHT.log.title + "'!A1", values: [SHT.log.head, SHT.log.toRow({ id: uid(), at, by: my, text: 'สร้างกระเป๋า "' + name + '" ยอดตั้งต้น ฿' + nf.format(opening || 0) + (slipOnly ? ' (ต้องแนบสลิปเท่านั้น)' : '') + (emails.length ? ' และชวน ' + emails.join(', ') : '') })] } ] }) });
  localStorage.setItem('shlog:' + sid, '1');
  for (const e of emails) await shareFile(sid, e, 'writer', true, name);
  await saveObj('shared', { id: sid, name, kind, at, hidden: false });
  await pullShared(sid);
  return sid;
}
async function shareFile(fileId, email, role, notify, walletName){
  const q = new URLSearchParams({ sendNotificationEmail: notify ? 'true' : 'false', fields: 'id' });
  if (notify) q.set('emailMessage', 'เชิญเข้ากระเป๋าส่วนกลาง "' + walletName + '" ในแอปรายรับรายจ่าย กดลิงก์นี้เพื่อเข้าร่วม: ' + inviteUrl(fileId));
  await api(DRIVE_API + '/' + fileId + '/permissions?' + q, { method:'POST', body: JSON.stringify({ type: 'user', role, emailAddress: email }) });
}
// หน้าต่างเลือกไฟล์ของ Google: ทำให้แอปเข้าถึงชีตที่คนอื่นแชร์มาได้ (สิทธิ์ drive.file)
function loadPicker(){
  return new Promise((res, rej) => {
    if (window.google && google.picker) return res();
    const go = () => gapi.load('picker', { callback: res, onerror: rej });
    if (window.gapi) return go();
    const sc = document.createElement('script'); sc.src = 'https://apis.google.com/js/api.js'; sc.onload = go; sc.onerror = () => rej(new Error('load')); document.head.appendChild(sc);
  });
}
// เปิดหน้าต่างเลือกไฟล์ พร้อมปุ่มปิดของแอปเอง: ถ้าหน้าต่างของ Google ค้าง ปุ่มยกเลิกข้างในจะกดไม่ได้
function showPicker(view, title, onPick, onCancel){
  let pk = null, done = false; const x = document.createElement('button');
  const end = () => { if (done) return false; done = true; x.remove(); document.removeEventListener('keydown', esc_);
    try { pk.setVisible(false); pk.dispose(); } catch {} document.querySelectorAll('.picker-dialog,.picker-dialog-bg').forEach(e => e.remove()); return true; };
  const quit = () => { if (end() && onCancel) onCancel(); }, esc_ = e => { if (e.key === 'Escape') quit(); };
  x.type = 'button'; x.className = 'pickx'; x.textContent = 'ปิดหน้าต่างเลือกไฟล์'; x.onclick = quit;
  pk = new google.picker.PickerBuilder().addView(view).setTitle(I18.T(title))
    .setOAuthToken(auth.token()).setDeveloperKey(CFG.GOOGLE_API_KEY).setAppId(CFG.GOOGLE_APP_ID || s(CFG.GOOGLE_CLIENT_ID).split('-')[0]).setLocale(I18.LANG === 'zh' ? 'zh-CN' : I18.LANG)
    .setCallback(d => { if (d.action === google.picker.Action.CANCEL) return quit();
      if (d.action === google.picker.Action.PICKED && d.docs && d.docs[0] && end()) onPick(d.docs[0].id); }).build();
  pk.setVisible(true); document.body.append(x); document.addEventListener('keydown', esc_);
}
async function joinShared(onlyId){
  if (needGoogle()) return;
  if (!CFG.GOOGLE_API_KEY) { toast('ยังไม่ได้ใส่ API key ใน config.js'); return; }
  try { await loadPicker(); } catch { toast('โหลดหน้าต่างเลือกไฟล์ไม่ได้', true); if (typeof onlyId === 'string' && onlyId) joinRetryDialog(onlyId); return; }
  const one = typeof onlyId === 'string' && onlyId;
  const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
  if (one) view.setFileIds(onlyId); else view.setOwnedByMe(false);
  showPicker(view, one ? 'แตะไฟล์นี้ แล้วกดเลือก เพื่อเข้าร่วม' : 'เลือกไฟล์ “กระเป๋าส่วนกลาง - …” ที่มีคนแชร์ให้',
    id => { if (id === onlyId) setPendingJoin(''); attachShared(id); }, () => { if (one) joinRetryDialog(onlyId); });
}
async function attachShared(sid){
  try {
    await pullShared(sid);
    const w = shGet(sid);
    if (!w.info['ชนิด']) { S.sh.delete(sid); await idb.del('sh', sid); toast('ไฟล์นี้ไม่ใช่กระเป๋าส่วนกลางของแอป'); return; }
    await saveObj('shared', { id: sid, name: s(w.info['ชื่อ']), kind: s(w.info['ชนิด']), at: nowStamp(), hidden: false });
    const debt = s(w.info['ชนิด']) === SK_DEBT, mine = w.mem.get(me());
    const lender = debt && !s(w.info['ผู้ยืนยัน']) && s(w.info['เจ้าของ']).toLowerCase() !== me(); // ลูกหนี้เป็นคนสร้างและรอเจ้าหนี้อยู่
    if (me() && lender) await setInfo(sid, 'ผู้ยืนยัน', me());
    if (me() && (!mine || lender)) await saveSh(sid, 'mem', { ...(mine || { id: me(), name: '', at: nowStamp() }), role: lender ? 'เจ้าหนี้' : debt ? 'ลูกหนี้' : 'สมาชิก' }); // เข้ามาด้วยลิงก์ ยังไม่อยู่ในรายชื่อ
    markTxSeen(w); markSeen(w);
    toast('เข้าร่วมแล้ว'); openShared(sid);
  } catch (e) { console.error(e); toast('เปิดกระเป๋านี้ไม่ได้'); }
}

/* --- รายการ / สลิป / ยืนยัน --- */
async function shrinkImage(file){
  try {
    const bmp = await createImageBitmap(file); const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', 0.82));
  } catch { return file; }
}
async function slipFolder(){
  let id = await kv.get('slipFolder'); if (id) return id;
  const q = encodeURIComponent("appProperties has { key='rairub' and value='slips' } and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id)&spaces=drive');
  id = f.files && f.files[0] && f.files[0].id;
  if (!id) id = (await api(DRIVE_API + '?fields=id', { method:'POST', body: JSON.stringify({ name: 'รายรับรายจ่าย - สลิป', mimeType: 'application/vnd.google-apps.folder', appProperties: { rairub: 'slips' } }) })).id;
  await kv.set('slipFolder', id); return id;
}
/* ---------- สำรองข้อมูล / กู้คืน (ไฟล์ JSON ในโฟลเดอร์ของแอปใน Google Drive) ---------- */
// ทุกคนสำรองบัญชีร่วมที่ตัวเองเป็นสมาชิกไว้ในไดรฟ์ของตัวเอง ถ้าอีกฝ่ายแก้หรือลบ ก็ยังมีชุดเดิมให้กู้
const BK_KEEP = 30, BK_KINDS = ['tx','cats','wallets','rec','goals','shared'];
const BK_LABEL = { auto: 'อัตโนมัติ', manual: 'กดสำรองเอง', pre: 'ก่อนกู้คืน' };
async function backupFolder(){
  let id = await kv.get('backupFolder'); if (id) return id;
  const q = encodeURIComponent("appProperties has { key='rairub' and value='backups' } and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id)&spaces=drive');
  id = f.files && f.files[0] && f.files[0].id;
  if (!id) id = (await api(DRIVE_API + '?fields=id', { method:'POST', body: JSON.stringify({ name: 'รายรับรายจ่าย - ข้อมูลสำรอง', mimeType: 'application/vnd.google-apps.folder', appProperties: { rairub: 'backups' } }) })).id;
  await kv.set('backupFolder', id); return id;
}
function snapshot(){
  const personal = {}; BK_KINDS.forEach(k => personal[k] = [...S[k].values()]);
  const shared = [...S.shared.values()].filter(x => !x.hidden).map(x => { const w = shGet(x.id); return { id: x.id, name: s(w.info['ชื่อ']) || x.name, info: w.info, mem: [...w.mem.values()], tx: [...w.tx.values()], chat: [...w.chat.values()] }; });
  return { app: 'rairub', v: 1, at: nowStamp(), email: S.email, schema: SCHEMA, personal, shared };
}
async function makeBackup(kind){
  const data = snapshot(), folder = await backupFolder(), b = 'rairub' + uid();
  const meta = { name: 'สำรอง ' + data.at.replace(/:/g, '-').slice(0, 16) + ' (' + BK_LABEL[kind] + ').json', mimeType: 'application/json', parents: [folder], appProperties: { rairub: 'backup', kind, tx: String(data.personal.tx.length), sh: String(data.shared.length) } };
  const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + JSON.stringify(data) + '\r\n--' + b + '--';
  await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method:'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + b } });
  await kv.set('lastBackup', nowStamp());
  try { const old = (await listBackups()).filter(f => (f.appProperties || {}).kind === 'auto').slice(BK_KEEP); for (const f of old) await api(DRIVE_API + '/' + f.id, { method: 'DELETE' }); } catch (e) { console.error(e); }
}
async function listBackups(){
  const q = encodeURIComponent("'" + await backupFolder() + "' in parents and appProperties has { key='rairub' and value='backup' } and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&orderBy=createdTime desc&pageSize=100&fields=files(id,name,createdTime,size,appProperties)&spaces=drive');
  return f.files || [];
}
// สำรองอัตโนมัติวันละครั้ง หลังซิงค์เสร็จ (ข้อมูลตรงกับชีตแล้ว)
async function autoBackup(){
  if ((await kv.get('autoBackup')) === false || S.queue.length) return;
  if (s(await kv.get('lastBackup')).slice(0, 10) === today()) return;
  try { await makeBackup('auto'); } catch (e) { if (e instanceof AuthError) throw e; console.error('backup', e); }
}
async function backupNow(){
  if (needGoogle()) return;
  toast('กำลังสำรองข้อมูล…'); await sync();
  if (S.queue.length) { toast('ยังซิงค์ไม่ครบ ลองใหม่อีกครั้ง', true); return; }
  try { await makeBackup('manual'); toast('สำรองข้อมูลแล้ว'); } catch (e) { console.error(e); toast('สำรองไม่สำเร็จ', true); }
}
const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? s(iso) : dayLabel(ymd(d)) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
async function restoreDialog(){
  if (needGoogle()) return;
  let files; try { files = await listBackups(); } catch (e) { console.error(e); toast('โหลดรายการข้อมูลสำรองไม่ได้', true); return; }
  dialog(`<h3>กู้คืนข้อมูลสำรอง</h3>
    <p>เลือกชุดที่ต้องการ ข้อมูลสำรองเก็บอยู่ในโฟลเดอร์ “รายรับรายจ่าย - ข้อมูลสำรอง” ใน Google Drive ของคุณ</p>
    <div class="bklist">${files.length ? files.map(f => { const a = f.appProperties || {}; return `<button class="bk" value="f:${esc(f.id)}" formnovalidate><b>${esc(fmtTime(f.createdTime))}</b><small>${esc(BK_LABEL[a.kind] || '')} · ${esc(a.tx || '?')} รายการ${+a.sh ? ' · บัญชีร่วม ' + esc(a.sh) : ''}</small></button>`; }).join('') : '<div class="empty">ยังไม่มีข้อมูลสำรอง</div>'}</div>
    <div class="dact"><button class="btn" value="no" formnovalidate>ปิด</button></div>`, v => { if (s(v).startsWith('f:')) restorePick(v.slice(2)); });
}
async function restorePick(fileId){
  let data; try { toast('กำลังโหลดข้อมูลสำรอง…'); data = await api(DRIVE_API + '/' + fileId + '?alt=media'); } catch (e) { console.error(e); toast('เปิดไฟล์สำรองไม่ได้', true); return; }
  if (!data || data.app !== 'rairub' || !data.personal) { toast('ไฟล์นี้ไม่ใช่ข้อมูลสำรองของแอป', true); return; }
  const live = n => n.filter(o => !o.deleted).length;
  const shs = (data.shared || []).filter(x => S.shared.has(x.id) && !S.shared.get(x.id).hidden);
  dialog(`<h3>กู้คืนชุด ${esc(data.at)}</h3>
    <p>เลือกส่วนที่จะกู้คืน ข้อมูลส่วนนั้นในชีตจะถูกแทนด้วยข้อมูลในชุดสำรอง ก่อนกู้ แอปจะสำรองสถานะตอนนี้ไว้ให้ก่อน จึงย้อนกลับได้</p>
    <label class="chk"><input type="checkbox" name="personal" checked> ข้อมูลส่วนตัว: ${live(data.personal.tx || [])} รายการ, ${(data.personal.wallets || []).filter(w => !w.hidden).length} กระเป๋า, ${(data.personal.cats || []).filter(c => !c.hidden).length} หมวด</label>
    ${shs.map(x => `<label class="chk"><input type="checkbox" name="sh" value="${esc(x.id)}"> บัญชีร่วม “${esc(x.name)}”: ${live(x.tx || [])} รายการ, แชท ${(x.chat || []).length} ข้อความ</label>`).join('')}
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn danger" value="ok">กู้คืน</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const pick = { personal: f.personal.checked, sh: [...f.querySelectorAll('[name=sh]:checked')].map(x => x.value) };
    if (!pick.personal && !pick.sh.length) { toast('ยังไม่ได้เลือกส่วนที่จะกู้'); return; }
    await doRestore(data, pick);
  });
}
// เขียนทับข้อมูลในแท็บ (ล้างแถว 2 ลงไปแล้วเขียนใหม่ หัวตารางและสูตรไม่แตะ)
async function rewriteTab(fileId, T, objs){
  await api(SHEETS_API + '/' + fileId + '/values:batchClear', { method:'POST', body: JSON.stringify({ ranges: ["'" + T.title + "'!A2:" + T.last] }) });
  if (objs.length) await api(SHEETS_API + '/' + fileId + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + T.title + "'!A2", values: objs.map(T.toRow) }] }) });
}
async function doRestore(data, pick){
  if (needGoogle()) return;
  toast('กำลังซิงค์และสำรองสถานะปัจจุบัน…'); await sync();
  if (S.queue.length || S.syncErr) { toast('ซิงค์ไม่สำเร็จ ยังกู้คืนไม่ได้ ลองใหม่อีกครั้ง', true); return; }
  try { await makeBackup('pre'); } catch (e) { console.error(e); toast('สำรองสถานะปัจจุบันไม่สำเร็จ จึงยังไม่กู้คืน', true); return; }
  S.syncing = true; renderBadge();
  try {
    if (pick.personal) for (const k of BK_KINDS) await rewriteTab(S.sheetId, TABS[k], data.personal[k] || []);
    for (const sid of pick.sh) { const x = data.shared.find(y => y.id === sid); if (!x) continue;
      await rewriteTab(sid, SHT.tx, x.tx || []); await rewriteTab(sid, SHT.chat, x.chat || []); }
  } catch (e) { console.error(e); S.syncing = false; toast('กู้คืนไม่สำเร็จ ข้อมูลก่อนกู้ถูกสำรองไว้แล้ว', true); scheduleSync(0); return; }
  S.syncing = false;
  for (const sid of pick.sh) { await shChat(sid, 'กู้คืนรายการและแชทจากข้อมูลสำรองวันที่ ' + data.at); await shLog(sid, 'กู้คืนรายการและแชทจากข้อมูลสำรองวันที่ ' + data.at); }
  await sync(); renderAll(); toast('กู้คืนแล้ว');
}
/* ---------- ตรวจสลิปซ้ำจาก QR (ฟรี ทำในเครื่อง) ---------- */
// QR บนสลิปโอนเงินของธนาคารไทยเป็น TLV: แท็ก 00 มีเลขอ้างอิงรายการ (แท็กย่อย 02) และ 51 = TH
let jsqrP = null;
const loadJsQR = () => jsqrP || (jsqrP = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'vendor/jsQR.min.js';
  sc.onload = () => res(window.jsQR); sc.onerror = () => { jsqrP = null; rej(new Error('jsQR')); }; document.head.appendChild(sc); }));
async function readQR(file){
  let bmp; try { bmp = await createImageBitmap(file); } catch { return ''; }
  if ('BarcodeDetector' in window) { try { const r = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bmp); if (r[0] && r[0].rawValue) return r[0].rawValue; } catch {} }
  let jsQR; try { jsQR = await loadJsQR(); } catch { return ''; }
  const tries = [[1000, 0], [1600, 0], [1600, 0.45]]; // [ความกว้าง, เริ่มที่สัดส่วนความสูง] ลองทั้งรูปแล้วค่อยครึ่งล่าง (QR มักอยู่ล่าง)
  for (const [mw, top] of tries) {
    const sc = Math.min(1, mw / bmp.width), sy = Math.floor(bmp.height * top), w = Math.round(bmp.width * sc), h = Math.round((bmp.height - sy) * sc);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, sy, bmp.width, bmp.height - sy, 0, 0, w, h);
    const code = jsQR(x.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' });
    if (code && code.data) return code.data;
  }
  return '';
}
function slipKey(raw){
  const t = s(raw).trim(); if (!t) return '';
  const tlv = str => { const o = {}; let i = 0; while (i + 4 <= str.length) { const id = str.substr(i, 2), n = parseInt(str.substr(i + 2, 2), 10); if (!/^\d\d$/.test(str.substr(i + 2, 2))) break; o[id] = str.substr(i + 4, n); i += 4 + n; } return o; };
  const top = tlv(t), sub = top['00'] ? tlv(top['00']) : {};
  return sub['02'] ? 'ref:' + sub['02'] : 'qr:' + t.slice(0, 120);
}
// หาสลิปเดียวกันในทุกกระเป๋าส่วนกลางที่เปิดอยู่ (ไม่นับที่ลบหรือถูกปฏิเสธ)
function findSlip(key, exceptId){
  if (!key) return null;
  for (const [sid, w] of S.sh) for (const t of w.tx.values())
    if (t.slipRef === key && t.id !== exceptId && !t.deleted && t.status !== SS_NO) return { sid, w, t };
  return null;
}
async function uploadSlip(sid, file){
  const blob = await shrinkImage(file); const type = blob.type || 'image/jpeg';
  const meta = { name: 'สลิป_' + nowStamp().replace(/[: ]/g, '-') + (type === 'image/png' ? '.png' : '.jpg'), mimeType: type, parents: [await slipFolder()], appProperties: { rairub: 'slip' } };
  const b = 'rairub' + uid();
  const body = new Blob(['--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + b + '\r\nContent-Type: ' + type + '\r\n\r\n', blob, '\r\n--' + b + '--'], { type: 'multipart/related; boundary=' + b });
  const f = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method:'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + b } });
  try { await api(SHEETS_API + '/' + sid + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + SHT.tx.title + "'!N1", values: [['รหัสสลิป']] }] }) }); } catch (e) { console.error(e); }
  const w = shGet(sid);
  for (const m of w.mem.keys()) if (m !== me()) { try { await shareFile(f.id, m, 'reader', false); } catch (e) { console.error(e); } }
  return f.webViewLink || ('https://drive.google.com/file/d/' + f.id + '/view');
}
function shTxDialog(sid){
  const w = shGet(sid), c = shCalc(w), iConfirm = c.confirmer === me();
  if (closedSh(w)) { toast('บัญชีนี้ปิดแล้ว', true); return; }
  const so = slipOnly(w);
  const types = SH_TYPES[c.kind].map(x => x[0]).filter(t => t !== 'ปรับยอด' && (t !== 'ยืม' || iConfirm));
  const def = c.kind === SK_DEBT ? (iConfirm ? 'ยืม' : 'จ่ายคืน') : (iConfirm ? 'จ่ายออก' : 'ฝากเข้า');
  dialog(`<h3>บันทึกในกระเป๋านี้</h3>
    <div class="g2"><label><span>ประเภท</span><select name="type">${types.map(t => `<option${t === def ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label><span>จำนวนเงิน</span><input name="amount" inputmode="decimal" required></label></div>
    <div class="g2"><label><span>วันที่</span><input type="date" name="date" value="${today()}"></label>
    <label><span>โน้ต</span><input name="note" maxlength="80"></label></div>
    <label><span>แนบสลิป (รูป)${so ? ' <b class="exp">จำเป็น</b>' : ''}</span><input type="file" name="slip" accept="image/*"${so ? ' required' : ''}></label>
    <p class="slipstat" id="slipStat" hidden></p>
    <p>${so ? 'ต้องแนบสลิปที่มี QR ของธนาคาร รายการจะรอให้อีกฝ่ายยืนยัน' : iConfirm ? 'คุณเป็นผู้ยืนยัน รายการของคุณนับทันที' : 'รายการจะขึ้นสถานะ “รอยืนยัน” จนกว่า ' + esc(memName(w, c.confirmer)) + ' จะกดยืนยัน'}</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึก</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const raw = f.amount.value.trim(); const neg = /^[-−]/.test(raw); let amount = parseAmount(raw.replace(/^[-−]/, ''));
    if (!(amount > 0)) { toast('จำนวนเงินไม่ถูกต้อง'); return; }
    const type = f.type.value; if (type === 'ปรับยอด' && neg) amount = -amount;
    const file = f.slip.files && f.slip.files[0];
    let slip = '', slipRef = '', qr = '', check = '';
    if (so && !file) { toast('กระเป๋านี้ต้องแนบสลิป', true); return; }
    if (type === 'ยืม' && !file) { toast('ให้ยืมเพิ่มต้องแนบสลิปโอนเงิน', true); return; }
    if (file) {
      qr = s(await (qrP || readQR(file))); slipRef = slipKey(qr);
      if (so && !slipRef.startsWith('ref:')) { toast('อ่าน QR สลิปธนาคารไม่ได้ ใช้รูปสลิปเต็มที่ไม่ครอป', true); return; }
      const dup = findSlip(slipRef);
      if (dup) { toast('สลิปนี้เคยใช้แล้ว บันทึกซ้ำไม่ได้', true); return; }
      if (!navigator.onLine || !auth.token()) { toast('แนบสลิปต้องมีเน็ตและเข้าสู่ระบบอยู่'); return; }
      toast('กำลังอัปโหลดสลิป…');
      try { slip = await uploadSlip(sid, file); } catch (e) { console.error(e); toast('อัปโหลดสลิปไม่สำเร็จ'); return; }
    }
    let okNow = iConfirm && !so;
    const t = { id: uid(), date: f.date.value || today(), type, amount, note: f.note.value.trim(), by: me(), status: okNow ? SS_OK : SS_WAIT, cBy: okNow ? me() : '', cAt: okNow ? nowStamp() : '', slip, slipRef, qr, check, createdAt: nowStamp(), updatedAt: nowStamp(), deleted: false };
    await saveSh(sid, 'tx', t);
    if (!okNow) await shChat(sid, `แจ้ง${type} ฿${nf.format(amount)}${slip ? ' (แนบสลิป)' : ''}${check ? ' · ' + check : ''} รอยืนยัน`, t.id);
    else if (so) await shChat(sid, `${type} ฿${nf.format(amount)} · ${check} นับยอดแล้ว`, t.id);
    renderShared(); renderSharedList(); toast('บันทึกแล้ว');
  });
  let qrP = null; const f0 = $('dlgForm');
  f0.slip.onchange = async () => {
    const file = f0.slip.files && f0.slip.files[0]; const st = $('slipStat'), ok = f0.querySelector('button[value=ok]');
    st.className = 'slipstat'; ok.disabled = false; if (!file) { st.hidden = true; qrP = null; return; }
    st.hidden = false; st.textContent = 'กำลังอ่าน QR บนสลิป…';
    const p = qrP = readQR(file); const raw = await p; if (p !== qrP) return;
    const key = slipKey(raw), dup = findSlip(key);
    if (dup) { st.classList.add('bad'); ok.disabled = true;
      st.textContent = `สลิปนี้เคยใช้แล้ว: ${dup.t.type} ฿${nf.format(Math.abs(dup.t.amount))} วันที่ ${dayLabel(dup.t.date)} โดย ${memName(dup.w, dup.t.by)}${dup.sid !== sid ? ' (ในกระเป๋า ' + (s(dup.w.info['ชื่อ']) || 'อื่น') + ')' : ''} บันทึกซ้ำไม่ได้`; }
    else if (!key) { st.classList.add('warnq'); st.textContent = 'ไม่พบ QR บนรูปนี้ ถ้าเป็นสลิปจริงให้ใช้รูปเต็มที่ไม่ครอป ผู้ยืนยันจะเห็นว่าสลิปนี้ไม่มี QR'; }
    else { st.classList.add('good'); st.textContent = key.startsWith('ref:') ? 'อ่าน QR ได้ ไม่ซ้ำกับสลิปที่เคยส่ง' : 'อ่าน QR ได้ แต่ไม่ใช่รูปแบบสลิปธนาคาร ตรวจได้แค่ว่าไม่ซ้ำ'; }
  };
}
// กระเป๋าแบบต้องแนบสลิปเท่านั้น: ยอดเปลี่ยนได้ด้วยรายการที่มีสลิปและอีกฝ่ายยืนยันแล้วเท่านั้น
const slipOnly = w => num(w.info['แนบสลิปเท่านั้น']) === 1;
// ใครกดยืนยัน/ปฏิเสธรายการนี้ได้
function canDecide(w, c, t){
  if (t.by === me() && slipOnly(w)) return false;           // ห้ามยืนยันรายการของตัวเอง
  if (c.confirmer === me()) return true;
  return slipOnly(w) && t.by === c.confirmer;               // รายการของผู้ยืนยัน ให้อีกฝ่ายยืนยัน
}
/* ---------- ปิด / ออกจากบัญชีร่วม ----------
   - ออกจากรายการของฉัน: ใครก็ทำได้ ซ่อนเฉพาะในแอปของเรา ชีตและคนอื่นไม่กระทบ เข้ากลับได้ด้วยลิงก์เชิญ
   - ปิดบัญชี (สำหรับทุกคน): ยอดต้องเป็น 0 และไม่มีรายการรอยืนยัน คนหนึ่งขอปิด อีกฝ่ายกดยอมรับ (ถ้ามีคนเดียวปิดได้เลย)
     ปิดแล้วอ่านอย่างเดียว ประวัติ แชท บันทึกกิจกรรม ยังอยู่ครบ
   - ลบไฟล์ถาวร: เฉพาะเจ้าของ และต้องปิดบัญชีแล้ว (ย้ายชีตไปถังขยะ Drive กู้คืนได้ 30 วัน) */
const closedSh = w => s(w.info['สถานะ']) === 'ปิดแล้ว';
const reqClose = w => { const m = s(w.info['สถานะ']).match(/^ขอปิด:(.+)$/); return m ? m[1].toLowerCase() : ''; };
async function setInfo(sid, key, val){
  const res = await api(SHEETS_API + '/' + sid + '/values/' + rng(SH_INFO, 'A1:A40'));
  const rows = (res.values || []); let n = rows.findIndex(r => s(r[0]) === key) + 1; if (!n) n = rows.length + 1;
  await api(SHEETS_API + '/' + sid + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: [{ range: "'" + SH_INFO + "'!A" + n + ':B' + n, values: [[key, val]] }] }) });
  shGet(sid).info[key] = val; await persistSh(sid);
}
function shManageDialog(sid){
  const w = shGet(sid), c = shCalc(w), name = s(w.info['ชื่อ']) || 'บัญชีร่วม', rq = reqClose(w), closed = closedSh(w);
  const others = [...w.mem.keys()].filter(e => e !== me());
  const blockers = [c.bal ? 'ยอดยังไม่เป็น 0 (' + baht(c.bal) + ')' : '', c.wait ? 'มีรายการรอยืนยัน ' + c.wait + ' รายการ' : ''].filter(Boolean);
  let closeBtn = '';
  if (closed) closeBtn = c.owner === me() ? '<button class="btn danger wide" value="trash">ลบไฟล์ชีตถาวร (ย้ายไปถังขยะ Drive)</button>' : '';
  else if (rq && rq !== me()) closeBtn = blockers.length ? '' : '<button class="btn danger wide" value="accept">ยอมรับการปิดบัญชี</button><button class="btn wide" value="reject">ไม่ปิด</button>';
  else if (rq === me()) closeBtn = '<button class="btn wide" value="cancel">ยกเลิกคำขอปิด</button>';
  else closeBtn = blockers.length ? '' : `<button class="btn danger wide" value="close">${others.length ? 'ขอปิดบัญชี (อีกฝ่ายต้องยอมรับ)' : 'ปิดบัญชี'}</button>`;
  dialog(`<h3>จัดการ “${esc(name)}”</h3>
    ${closed ? '<p><b>บัญชีนี้ปิดแล้ว</b> ดูย้อนหลังได้ แต่บันทึกเพิ่มไม่ได้</p>' : rq ? `<p><b>${esc(memName(w, rq))} ขอปิดบัญชีนี้</b>${rq === me() ? ' รออีกฝ่ายยอมรับ' : ''}</p>` : ''}
    ${!closed && blockers.length ? `<p class="exp">ยังปิดบัญชีไม่ได้: ${esc(blockers.join(' และ '))} ต้องเคลียร์ให้เรียบร้อยก่อน</p>` : ''}
    ${closeBtn}
    <button class="btn ghost wide" value="leave">เอาออกจากรายการของฉัน</button>
    <p class="small muted">เอาออก = ซ่อนเฉพาะในแอปของคุณ คนอื่นยังใช้ต่อได้ และเข้ากลับได้ด้วยลิงก์เชิญ · ปิดบัญชี = ปิดสำหรับทุกคน ประวัติยังอยู่ครบ</p>
    <div class="dact"><button class="btn" value="no">ปิดหน้าต่าง</button></div>`, async v => {
    try {
      if (v === 'close') { if (others.length) { await setInfo(sid, 'สถานะ', 'ขอปิด:' + me()); await shLog(sid, 'ขอปิดบัญชี'); await shChat(sid, 'ขอปิดบัญชีนี้ กดยอมรับได้ที่ “จัดการบัญชี” ในแท็บสมาชิก'); toast('ส่งคำขอปิดแล้ว รออีกฝ่ายยอมรับ'); }
        else { await setInfo(sid, 'สถานะ', 'ปิดแล้ว'); await shLog(sid, 'ปิดบัญชี'); toast('ปิดบัญชีแล้ว'); } }
      if (v === 'accept') { const c2 = shCalc(w); if (c2.bal || c2.wait) { toast('ยอดยังไม่เป็น 0 หรือมีรายการรอยืนยัน', true); return; }
        await setInfo(sid, 'สถานะ', 'ปิดแล้ว'); await shLog(sid, 'ยอมรับการปิดบัญชี บัญชีปิดแล้ว'); await shChat(sid, 'ยอมรับการปิดบัญชีแล้ว'); toast('ปิดบัญชีแล้ว'); }
      if (v === 'reject' || v === 'cancel') { await setInfo(sid, 'สถานะ', ''); await shLog(sid, v === 'reject' ? 'ไม่ยอมรับการปิดบัญชี' : 'ยกเลิกคำขอปิดบัญชี'); toast('เรียบร้อย'); }
      if (v === 'leave') { const x = S.shared.get(sid); if (x) await saveObj('shared', { ...x, hidden: true }); showView('wallets'); renderAll(); toast('เอาออกจากรายการแล้ว'); return; }
      if (v === 'trash') return dialog(`<h3>ลบไฟล์ชีตของ “${esc(name)}”?</h3><p>ไฟล์จะไปอยู่ในถังขยะ Google Drive ของคุณ กู้คืนได้ภายใน 30 วัน สมาชิกคนอื่นจะเปิดไม่ได้อีก</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, async v2 => {
        if (v2 !== 'yes') return;
        try { await api(DRIVE_API + '/' + sid + '?fields=id', { method:'PATCH', body: JSON.stringify({ trashed: true }) });
          const x = S.shared.get(sid); if (x) await saveObj('shared', { ...x, hidden: true }); showView('wallets'); renderAll(); toast('ลบแล้ว'); }
        catch (e) { console.error(e); toast('ลบไม่สำเร็จ', true); } });
    } catch (e) { console.error(e); toast('ทำไม่สำเร็จ ลองใหม่ (ต้องมีเน็ต)', true); }
    if (S.view === 'shared') renderShared(); renderSharedList();
  });
}
async function shDecide(sid, id, ok){
  const w = shGet(sid), t = w.tx.get(id); if (!t) return;
  if (!canDecide(w, shCalc(w), t)) { toast('คุณยืนยันรายการนี้ไม่ได้', true); return; }
  await saveSh(sid, 'tx', { ...t, status: ok ? SS_OK : SS_NO, cBy: me(), cAt: nowStamp(), updatedAt: nowStamp() });
  await shChat(sid, `${ok ? 'ยืนยัน' : 'ปฏิเสธ'}${t.type} ฿${nf.format(Math.abs(t.amount))} วันที่ ${dayLabel(t.date)}`, id);
  renderShared(); renderSharedList(); toast(ok ? 'ยืนยันแล้ว' : 'ปฏิเสธแล้ว');
}
function shDelete(sid, id){
  const w = shGet(sid), t = w.tx.get(id); if (!t) return;
  if (slipOnly(w) && t.status === SS_OK) { toast('กระเป๋านี้ลบรายการที่ยืนยันแล้วไม่ได้', true); return; }
  dialog(`<h3>ลบรายการนี้?</h3><p>${esc(t.type)} ${esc(baht(t.amount))} · ${esc(dayLabel(t.date))}</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, async v => {
    if (v !== 'yes') return; await saveSh(sid, 'tx', { ...t, deleted: true, updatedAt: nowStamp() }); renderShared(); renderSharedList(); toast('ลบแล้ว'); });
}
let chatPoll = null;
function setChatPoll(){
  clearInterval(chatPoll); chatPoll = null;
  if (S.view === 'shared' && S.shTab === 'chat' && S.mode === 'google')
    chatPoll = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine && auth.token() && !S.syncing) syncShared(S.shOpen); }, 20000);
}

/* ---------- UI: สรุป ---------- */
// รายรับรายจ่ายแต่ละกระเป๋า: ช่วงเดียวกับที่เลือกในกราฟแท่งเสมอ (วาดจาก netRead) แถวรวมอยู่บนสุดและเท่ากับตัวเลขในกราฟ
// เงินที่ไม่ใช่รายรับรายจ่าย (โอน ให้ยืม ปรับยอด) เป็นบรรทัดเล็ก
const WAL_MOVES = [['tin', 'โอนเข้า', 1], ['tout', 'โอนออก', -1], ['back', 'ได้คืน', 1], ['lend', 'ให้ยืม', -1], ['bor', 'ยืมมา', 1], ['rep', 'คืนหนี้', -1], ['loss', 'ขาดทุน', -1], ['adj', 'ปรับยอด', 1]];
function walFlows(ts){
  const m = new Map(), add = (w, k, v) => { if (!m.has(w)) m.set(w, { inc: 0, exp: 0, tin: 0, tout: 0, back: 0, lend: 0, bor: 0, rep: 0, loss: 0, adj: 0 }); m.get(w)[k] += v; };
  const key = { [T_INC]: 'inc', [T_EXP]: 'exp', [T_BACK]: 'back', [T_LEND]: 'lend', [T_BOR]: 'bor', [T_REP]: 'rep', [T_LOSS]: 'loss', [T_ADJ]: 'adj' };
  ts.forEach(t => {
    if (isOldMoney(t) || (isBor(t.type) && !t.wallet)) return; // เงินเดิม ไม่ใช่เงินเข้าของช่วงนี้
    if (badOf(t)) return add(BAD_NAME, 'exp', t.amount);
    if (t.type === T_TRF) { add(t.wallet, 'tout', t.amount); add(t.toWallet, 'tin', t.amount); }
    else if (key[t.type]) add(t.wallet, key[t.type], t.amount);
  });
  return [...m].map(([name, o]) => { for (const k in o) o[k] = Math.round(o[k] * 100) / 100;
    return { name, ...o, net: Math.round((o.inc - o.exp + WAL_MOVES.reduce((a, [k, , sg]) => a + sg * o[k], 0)) * 100) / 100 }; })
    .filter(o => o.inc || o.exp || WAL_MOVES.some(([k]) => o[k])).sort((a, b) => b.inc + b.exp - a.inc - a.exp || Math.abs(b.net) - Math.abs(a.net));
}
function walFlowHtml(ts, F, label){
  const list = walFlows(ts), max = Math.max(1, ...list.flatMap(o => [o.inc, o.exp]));
  const line = (c, n, v) => v ? `<div class="wfl ${c}"><span>${n}</span><i><b style="width:${(v / max * 100).toFixed(1)}%"></b></i><em>${esc(baht(v))}</em></div>` : '';
  return `<div class="bar wf wsum"><div class="bl"><b>รวมทุกกระเป๋า</b><small>${esc(label)}</small></div><div class="wtot"><div><span>รายรับ</span><b class="inc">${esc(baht(F.inc))}</b></div><div><span>รายจ่าย</span><b class="exp">${esc(baht(F.exp))}</b></div></div></div>`
    + (list.map(o => { const mv = WAL_MOVES.filter(([k]) => o[k]).map(([k, n, sg]) => `<span><span>${n}</span> ${esc(signed(sg * o[k]))}</span>`).join('');
    return `<div class="bar wf"><div class="bl"><span>${esc(o.name)}</span>${o.name === BAD_NAME ? '<span class="wnet"><small>ไม่หักกระเป๋าซ้ำ</small></span>' : `<span class="wnet"><small>สุทธิ</small> ${esc(signed(o.net))}</span>`}</div>${line('inc', 'รายรับ', o.inc)}${line('exp', 'รายจ่าย', o.exp)}${mv ? `<div class="wmv">${mv}</div>` : ''}</div>`; }).join('') || '<div class="empty">ไม่มีรายการในช่วงนี้</div>');
}
// โดนัทตามหมวด: แสดง 5 หมวดใหญ่ ที่เหลือรวมเป็น "อื่นๆ" สีตามหมวดเดิมเสมอ
const OTHER = 'หมวดอื่นรวมกัน';
const openGroups = new Set(); // กลุ่มที่กางอยู่ ไม่หุบเองตอนวาดใหม่
// รายการจริงของหมวดหนึ่งในช่วงที่ดูอยู่ ใหม่สุดก่อน แตะเพื่อแก้ (วาดเมื่อกางเท่านั้น เพราะทั้งหมดอาจมีหลายพันรายการ)
function catTxHtml(type, cat, max = 50){
  const R = sumRange(), list = sortTx(planTx().filter(t => t.type === type && t.cat === cat && t.date.slice(0, 7) >= R.from && t.date.slice(0, 7) <= R.to));
  return list.slice(0, max).map(t => `<button type="button" class="ctx" data-tx="${esc(t.id)}"><span class="mid"><b${t.note ? ' data-raw' : ''}>${esc(t.note || t.cat || '(ไม่มีหมวด)')}</b><small><span>${esc(dayLabel(t.date))}</span> · <span>${esc(t.wallet)}</span>${instOf(t) ? ` · <span>งวดที่</span> ${instOf(t).k}/${instOf(t).n}` : ''}</small></span><span class="amt">${esc(baht(t.amount))}</span></button>`).join('')
    + (list.length > max ? `<button type="button" class="gedit" data-ctxmore="1"><span>ดูทั้งหมด</span> (${list.length})</button>` : '');
}
// กางหรือหุบกลุ่มและหมวดในหน้าสรุป
function bindGroups(box){
  box.querySelectorAll('.cgrp').forEach(d => {
    const body = d.querySelector(':scope > .ctxs'), fill = max => { body.innerHTML = catTxHtml(d.dataset.ty, d.dataset.cat, max); };
    if (body) { if (d.open) fill(); body.onclick = e => { if (e.target.closest('[data-ctxmore]')) fill(Infinity); }; }
    d.addEventListener('toggle', () => { if (d.open) { openGroups.add(d.dataset.grp); if (body && !body.innerHTML) fill(); } else openGroups.delete(d.dataset.grp); });
  });
}
function donut(map, type){
  const arr = groupCats([...map].filter(([,v]) => v > 0), type);
  if (!arr.length) return '<div class="empty">ไม่มีข้อมูล</div>';
  const tot = arr.reduce((a, o) => a + o.v, 0), pc = v => (v / tot * 100);
  const top = arr.length > 6 ? [...arr.slice(0,5), { name: OTHER, v: arr.slice(5).reduce((a, o) => a + o.v, 0) }] : arr;
  const col = o => o.color || '#8a90a8';
  const R = 46, C = 2 * Math.PI * R; let off = 0;
  const segs = top.map(o => { const len = o.v / tot * C, gap = top.length > 1 ? Math.min(2, len / 3) : 0;
    const out = `<circle r="${R}" cx="60" cy="60" fill="none" stroke="${esc(col(o))}" stroke-width="20" stroke-dasharray="${(len - gap).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"><title>${esc(o.name)} ${esc(baht(o.v))} (${pc(o.v).toFixed(1)}%)</title></circle>`; off += len; return out; }).join('');
  const legend = top.map(o => `<li><i style="background:${esc(col(o))}"></i><span>${esc(o.name)}</span><b>${pc(o.v).toFixed(1)}%</b></li>`).join('');
  const row = (o, name, v, extra) => `<i class="ic" style="${tint(o.color)}">${iconHtml(o.icon)}</i><div class="cm"><div class="bl"><span>${esc(name)}</span><b>${esc(baht(v))}</b></div>${extra || ''}<div class="track"><div class="fill" style="width:${pc(v).toFixed(1)}%;background:${esc(o.color)}"></div></div></div><small>${pc(v).toFixed(1)}%</small>`;
  const catRow = (o, k, v) => { const key = 'c:' + type + ':' + k; return `<details class="cgrp ccat" data-grp="${esc(key)}" data-ty="${esc(type)}" data-cat="${esc(k)}"${openGroups.has(key) ? ' open' : ''}><summary class="crow">${row(o, k || '(ไม่มีหมวด)', v)}</summary><div class="ctxs"></div></details>`; };
  const rows = arr.map(o => !o.subs.length ? catRow(o, o.rep, o.v)
    : `<details class="cgrp" data-grp="${esc(o.key)}"${openGroups.has(o.key) ? ' open' : ''}><summary class="crow">${row(o, o.name, o.v, `<div class="csub">${o.subs.map(([k]) => `<span>${esc(k)}</span>`).join('')}</div>`)}</summary>${o.subs.map(([k, v]) => catRow({ icon: catIconKey(k, type), color: catColor(k, type) }, k, v)).join('')}<button type="button" class="gedit" data-gedit="${esc(o.key)}">แก้ชื่อ ไอคอน และสีของกลุ่ม</button></details>`).join('');
  return `<div class="donut"><svg viewBox="0 0 120 120" role="img" aria-label="สัดส่วนตามหมวด"><g transform="rotate(-90 60 60)">${segs}</g><text x="60" y="56" text-anchor="middle" class="dl">รวม</text><text x="60" y="72" text-anchor="middle" class="dv">${esc(nf.format(Math.round(tot)))}</text></svg><ul>${legend}</ul></div>${rows}`;
}
// ช่วงเวลาของหน้าสรุป [ชื่อ, ป้าย, จำนวนเดือน] อยากมีไตรมาสก็เพิ่ม ['quarter', 'ไตรมาส', 3] แถวเดียว (0 = ทั้งหมดตั้งแต่รายการแรก)
const SUM_KINDS = [['month', 'รายเดือน', 1], ['year', 'ทั้งปี', 12], ['all', 'ทั้งหมด', 0]];
const sumSpan = () => (SUM_KINDS.find(k => k[0] === S.sumKind) || SUM_KINDS[0])[2];
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const yearLabel = y => (YO ? 'ปี ' : '') + (+y + YO);
// เดือนแรกถึงเดือนสุดท้ายของช่วงที่มีเดือนที่เลือกอยู่
function allRange(){
  const now = today().slice(0, 7), ms = planTx().map(t => t.date.slice(0, 7)).sort(), first = ms[0] || now, last = ms[ms.length - 1] || now;
  return { from: first < now ? first : now, to: last > now ? last : now };
}
function sumRange(){
  const n = sumSpan(); if (!n) { const a = allRange(); return { n, ...a, label: monthLabel(a.from) + (a.from === a.to ? '' : ' – ' + monthLabel(a.to)) }; }
  const from = addMonths(S.month, -((+S.month.slice(5) - 1) % n)), to = addMonths(from, n - 1);
  return { n, from, to, label: n === 1 ? monthLabel(from) : n === 12 ? yearLabel(from.slice(0, 4)) : monthLabel(from) + ' – ' + monthLabel(to) };
}
const rangeTx = R => planTx().filter(t => { const m = t.date.slice(0, 7); return m >= R.from && m <= R.to; });
const setMonth = ym => { S.month = ym; renderHistory(); keepSpot(renderSummary); };
// วาดหน้าสรุปใหม่โดยให้ส่วนที่กำลังดูอยู่ค้างที่เดิมบนจอ แม้ส่วนด้านบนจะสูงขึ้นหรือเตี้ยลง
function keepSpot(draw){
  const v = $('v-summary'), y = window.scrollY; if (S.view !== 'summary' || y < 1) return draw();
  const line = $('sumBar').getBoundingClientRect().bottom, el = [...v.querySelectorAll('.dcol>*')].find(x => !x.hidden && x.getBoundingClientRect().bottom > line + 8), top = el && el.getBoundingClientRect().top;
  v.style.paddingBottom = ''; draw();
  let to = y;
  if (el && !el.hidden) { const b = el.getBoundingClientRect(); to = window.scrollY + b.top - (top < line && top + b.height < line + 80 ? line + 48 : top); } // ส่วนนั้นสั้นลงจนพ้นจอ: กลับไปที่หัวของส่วนนั้น
  const lack = to + innerHeight - document.documentElement.scrollHeight; if (lack > 0) v.style.paddingBottom = Math.ceil(lack) + 'px'; // หน้าสั้นลง: เว้นท้ายไว้ จอจะได้ไม่เด้ง
  window.scrollTo(0, Math.max(0, to));
}
// แตะชื่อเดือนหรือปีเพื่อกระโดดไปช่วงที่ต้องการ (byYear = เลือกทั้งปี)
function periodDialog(byYear){
  const now = today().slice(0, 7), has = new Set(planTx().map(t => t.date.slice(0, byYear ? 4 : 7))); let y = +S.month.slice(0, 4), base = y - 7;
  dialog(`<h3>${byYear ? 'เลือกปี' : 'เลือกเดือน'}</h3><div id="mpick" class="mpick"></div>
    <p>จุดเขียว = มีรายการ</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="p:${now}">${byYear ? 'ปีนี้' : 'เดือนนี้'}</button></div>`, v => { if (s(v).startsWith('p:')) setMonth(v.slice(2)); });
  const cell = (val, lbl, on, cur, dot) => `<button value="p:${val}" class="${on ? 'on' : ''}${cur ? ' now' : ''}${dot ? ' has' : ''}"${on ? ' aria-current="true"' : ''}>${lbl}</button>`;
  const draw = () => {
    const cells = byYear ? Array.from({ length: 12 }, (_, i) => base + i).map(x => cell(x + S.month.slice(4), x + YO, x === +S.month.slice(0, 4), x === +now.slice(0, 4), has.has(String(x))))
      : TH_MONTHS.map((m, i) => { const k = y + '-' + pad(i + 1); return cell(k, m, k === S.month, k === now, has.has(k)); });
    $('mpick').innerHTML = `<div class="monthbar"><button type="button" class="iconbtn" data-yv="-1" aria-label="ปีก่อน">‹</button><strong>${byYear ? (base + YO) + ' – ' + (base + 11 + YO) : yearLabel(y)}</strong><button type="button" class="iconbtn" data-yv="1" aria-label="ปีถัดไป">›</button></div><div class="mgrid">${cells.join('')}</div>`; };
  draw();
  $('mpick').onclick = e => { const b = e.target.closest('[data-yv]'); if (!b) return; if (byYear) base += 12 * b.dataset.yv; else y += +b.dataset.yv; draw(); };
}
// กราฟแท่ง รายรับ รายจ่าย ออม/ลงทุน (แท่งออมมีเมื่อช่วงนั้นมีการออม): 12 เดือนจนถึงเดือนสุดท้ายของช่วงที่เลือก หรือรายปีเมื่อดูทั้งหมด (12 ปีล่าสุด)
let netData = [];
let netAll = null; // ยอดรวมทั้งช่วงที่ดูอยู่ (ทั้งปีหรือทั้งหมด)
let netPos = { sig: '', i: 0, def: 0, at: 0, x: null }; // แท่งที่เลือก (-1 = รวมทั้งช่วง), ค่าเริ่มต้น, แท่งที่เลื่อนให้เห็น, ตำแหน่งเลื่อน คงเดิมเมื่อวาดใหม่ในช่วงเดิม
function renderNet(){
  const R = sumRange(), byYear = !R.n, len = byYear ? 4 : 7, yTo = +R.to.slice(0, 4), n = byYear ? Math.min(12, yTo - R.from.slice(0, 4) + 1) : 12;
  const keys = Array.from({ length: n }, (_, i) => byYear ? String(yTo - n + 1 + i) : addMonths(R.to, i - 11));
  const by = new Map(keys.map(k => [k, []])); planTx().forEach(t => { const l = by.get(t.date.slice(0, len)); if (l) l.push(t); });
  netData = keys.map(k => ({ k, ...flows(by.get(k)) }));
  const has = k => netData.some(d => d[k] || d[k + 'Ret'] || d[k + 'Loss']);
  // แต่ละแท่ง: ชั้นที่ซ้อนขึ้นจากเส้นศูนย์ และชั้นที่หล่นลงใต้เส้นศูนย์
  const incBar = d => [[[d.inc, 'b-pos']], []], loanBar = d => [[[d.back, 'b-back']], [[d.lend, 'b-lend']]]; // ให้ยืมแยกแท่ง ไม่ปนกับรายรับ: เงินออกอยู่ใต้เส้นศูนย์ ได้คืนอยู่เหนือเส้น
  const savBar = (k, c) => d => [[[Math.max(0, d[k]), c], [d[k + 'Ret'], c + '-hi']], [[Math.max(0, -d[k]), c], [d[k + 'Loss'], c + '-lo']]];
  const kinds = [incBar, d => [[[d.exp, 'b-neg']], []], ...(has('save') ? [savBar('save', 'b-sv')] : []), ...(has('invest') ? [savBar('invest', 'b-iv')] : []), ...(netData.some(d => d.lend || d.back) ? [loanBar] : [])], nk = kinds.length;
  const cols = netData.map(d => kinds.map(f => f(d))), sum = l => l.reduce((a, x) => a + x[0], 0);
  // 4 แท่งต่อเดือนแคบไปสำหรับมือถือ: กราฟกว้างกว่าจอแล้วเลื่อนซ้ายขวา แกนตัวเลขอยู่กับที่
  const PW = CW - CL - CR, slot = Math.max(PW / n, nk > 4 ? 44 : nk > 3 ? 36 : 0), W = slot * n, wide = W > PW + 1, gap = 1, bw = Math.min(18, (slot - 4.5) / nk - gap);
  const Q = chartScale(cols.flat().flatMap(([up, dn]) => [sum(up), -sum(dn)]), 0, W), x0 = i => slot * (i + .5) - (nk * (bw + gap) - gap) / 2;
  const title = (nk > 2 ? 'รายรับ รายจ่าย และเงินออม ' : 'รายรับและรายจ่าย ') + (byYear ? 'รายปี' : '12 เดือน'), ret = netData.some(d => d.ret || d.loss);
  $('netTitle').textContent = title;
  $('netChart').innerHTML = `<div class="chead three" id="netRead"></div><div class="nplot${wide ? ' wide' : ''}"><svg class="yax" viewBox="0 0 ${CL} ${CH}" style="width:${(CL / (CW - CR) * 100).toFixed(3)}%" aria-hidden="true">${Q.labels}</svg><div class="nscroll" id="netScroll"><svg class="plot" viewBox="0 0 ${W.toFixed(2)} ${CH}" style="width:${(W / PW * 100).toFixed(3)}%" role="img" aria-label="${title}">${Q.lines}
    ${netData.map((d, i) => `<g class="mcol"><rect x="${(slot * i + 1).toFixed(1)}" y="${CT - 6}" width="${(slot - 2).toFixed(1)}" height="${CH - CT + 4}" rx="7" class="hit"/>${cols[i].map((b, j) => stackBar(x0(i) + j * (bw + gap), bw, Q.Y, b)).join('')}<text x="${(slot * (i + .5)).toFixed(1)}" y="${CH - 6}" text-anchor="middle" class="ax">${byYear ? +d.k + YO : TH_MONTHS[+d.k.slice(5) - 1]}</text></g>`).join('')}</svg></div></div>
    ${ret ? '<p class="small muted grownote">ออม/ลงทุน: เข้ม = กำไร ดอกเบี้ย · อ่อน = ขาดทุน</p>' : ''}`;
  // เริ่มต้นตรงกับช่วงด้านบน: รายเดือน = เดือนที่ดูอยู่ (แท่งสุดท้าย), ทั้งปีและทั้งหมด = รวมทั้งช่วง
  const sig = R.n + keys[0] + keys[n - 1], now = keys.indexOf(today().slice(0, len)), def = R.n === 1 ? n - 1 : -1;
  netAll = { k: '', label: R.label, ...flows(rangeTx(R)) };
  if (netPos.sig !== sig) netPos = { sig, i: def, def, at: def >= 0 || now < 0 ? n - 1 : now, x: null };
  $('netScroll').onscroll = e => { if (e.target.clientWidth) netPos.x = e.target.scrollLeft; };
  netRead(netPos.i); netShow();
}
// เลื่อนกราฟให้เห็นเดือนที่เลือก (ทำได้เมื่อหน้าสรุปเปิดอยู่เท่านั้น)
function netShow(){
  const b = $('netScroll'); if (!b || !b.clientWidth) return;
  const w = b.scrollWidth / netData.length; b.scrollLeft = netPos.x != null ? netPos.x : ((netPos.i < 0 ? netPos.at : netPos.i) + 1) * w - b.clientWidth;
}
// ส่วนที่ใช้ร่วมกันของกราฟหน้าสรุป: ขนาด เส้นระดับ และรูปแท่ง
const CW = 340, CH = 190, CL = 30, CR = 6, CT = 14, CB = 24;
const shortNum = v => Math.abs(v) >= 1e6 ? +(v / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1000 ? +(v / 1000).toFixed(1) + 'k' : String(+v.toFixed(2));
function chartScale(vals, x1 = CL, x2 = CW - CR){
  const hi0 = Math.max(0, ...vals), lo0 = Math.min(0, ...vals), raw = ((hi0 - lo0) || 1000) / 4, p10 = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(k => k * p10).find(k => k >= raw), hi = Math.max(step, Math.ceil(hi0 / step) * step), lo = lo0 < 0 && -lo0 < step * .6 ? lo0 - step * .08 : Math.floor(lo0 / step) * step; // ใต้ศูนย์นิดเดียว: ไม่เผื่อที่ว่างทั้งช่อง
  const Y = v => CT + (hi - v) / (hi - lo) * (CH - CT - CB); let lines = '', labels = '';
  for (let k = Math.ceil(lo / step - 1e-9); k <= Math.round(hi / step); k++) { const v = k * step, y = Y(v).toFixed(1);
    lines += `<line x1="${x1}" x2="${x2}" y1="${y}" y2="${y}" class="grid${k ? '' : ' base'}"/>`; labels += `<text x="${CL - 6}" y="${(+y + 3).toFixed(1)}" text-anchor="end" class="ax">${shortNum(v)}</text>`; }
  return { Y, lines, labels };
}
// แท่งที่ซ้อนหลายสี: up ซ้อนขึ้น down ซ้อนลงจากเส้นศูนย์ เว้นช่องบางๆ ระหว่างสี ปลายมนเฉพาะชั้นนอกสุด
function stackBar(x, w, Y, [up, down]){
  const side = (list, sg) => { const segs = list.filter(s => s[0] > 0); let v = 0;
    return segs.map(([a, c], i) => { const y0 = Y(sg * v) - (i ? sg : 0), y1 = Y(sg * (v += a)); return barPath(x, w, y0, sg > 0 ? Math.min(y1, y0 - .8) : Math.max(y1, y0 + .8), c, i < segs.length - 1 ? 0 : 3); }).join(''); };
  return side(up, 1) + side(down, -1);
}
// แท่งมนเฉพาะปลาย ฐานติดเส้นศูนย์ (ใช้ได้ทั้งค่าบวกและลบ)
function barPath(x, w, y0, y1, cls, round = 3){
  const h = Math.abs(y1 - y0); if (h < .2) return ''; const r = Math.min(round, w / 2, h), s = y1 < y0 ? 1 : -1, f = n => n.toFixed(2);
  return `<path class="${cls}" d="M${f(x)} ${f(y0)}V${f(y1 + s * r)}Q${f(x)} ${f(y1)} ${f(x + r)} ${f(y1)}H${f(x + w - r)}Q${f(x + w)} ${f(y1)} ${f(x + w)} ${f(y1 + s * r)}V${f(y0)}Z"/>`;
}
const headCell = (cls, name, v, sub = '') => `<div><span><i class="${cls}"></i>${name}</span><b>${esc(v)}</b>${sub}</div>`;
const headSub = (cls, name, v) => `<em>${cls ? `<i class="${cls}"></i>` : ''}<span>${name}</span> ${esc(v)}</em>`;
const signed = v => (v > 0 ? '+' : '') + baht(v);
// เงินออมและลงทุนสะสมทั้งปี (หรือตั้งแต่เริ่ม): จุดแรก = ยอดยกมาก่อนเดือนแรก แล้วยอดสิ้นเดือนของแต่ละเดือน
// เงินต้น + ดอกเบี้ย/กำไร − ขาดทุนที่บันทึก ส่วนปรับยอดนับเป็นยอดยกมา (มีมาก่อนจุดแรก)
let growData = [], growN = 12;
function renderGrow(){
  const all = !sumSpan(), y = S.month.slice(0, 4), now = today().slice(0, 7), ws = walletList().filter(saveType), kinds = Object.keys(SAVE_TYPES).filter(k => ws.some(w => saveType(w) === k));
  $('growTitle').textContent = all ? 'เงินออมและลงทุนสะสมทั้งหมด' : 'เงินออมและลงทุนสะสม ' + yearLabel(y);
  if (!kinds.length) { growData = []; $('growChart').innerHTML = '<div class="empty">ยังไม่มีกระเป๋าออมหรือลงทุน สร้างกระเป๋าแล้วเลือกประเภท “ออม” หรือ “ลงทุน” หรือเปลี่ยนประเภทกระเป๋าเดิมที่ฟันเฟืองบนบัตร</div>'; return; }
  // เดือนในกราฟ: ทั้งปี = 12 เดือน, ทั้งหมด = ตั้งแต่รายการแรกถึงเดือนนี้ (ย้อนหลังไม่เกิน 50 ปี กันวันที่พิมพ์ผิด)
  const ms = []; if (all) { for (let m = now, a = allRange().from; m >= a && ms.length < 600; m = addMonths(m, -1)) ms.unshift(m); } else for (let i = 1; i <= 12; i++) ms.push(y + '-' + pad(i));
  growN = ms.length; const at = new Map(ms.map((m, i) => [m, i + 1]));
  const kindOf = new Map(ws.map(w => [w.name, saveType(w)])), zero = () => ({ 'ออม': 0, 'ลงทุน': 0, 'ออมRet': 0, 'ลงทุนRet': 0 }), base = zero(), step = Array.from({ length: growN + 1 }, zero);
  ws.forEach(w => { base[saveType(w)] += w.opening || 0; });
  liveTx().forEach(t => { const m = t.date.slice(0, 7);
    if (isOldMoney(t)) { const k = kindOf.get(t.wallet); if (k) base[k] += t.amount; return; } // เหมือนยอดยกมา: มีมาก่อนจุดแรกของกราฟ
    if (m > ms[growN - 1]) return;
    if (isRet(t) || t.type === T_LOSS) { const k = kindOf.get(t.wallet); if (k) step[at.get(m) || 0][k + 'Ret'] += t.type === T_LOSS ? -t.amount : t.amount; }
    const o = step[at.get(m) || 0], add = (n, v) => { const k = kindOf.get(n); if (k) o[k] += v; };
    moves(t).forEach(([n, v]) => add(n, v)); });
  growData = [];
  for (let i = 0; i <= growN; i++) { const m = i ? ms[i - 1] : ''; if (i > 1 && m > now && !step.slice(i).some(o => kinds.some(k => o[k]))) break; // เดือนที่ยังมาไม่ถึงไม่ต้องลากเส้น
    for (const k in base) base[k] = Math.round((base[k] + step[i][k]) * 100) / 100; growData.push({ m, ...base }); }
  // ป้ายแกนเวลาไม่เกิน 7 ป้าย ถ้านานกว่า 2 ปีบอกเป็นปี
  const every = Math.ceil(growN / 6), ticks = growN <= 6 ? ms.map((_, i) => i + 1) : Array.from({ length: Math.floor(growN / every) }, (_, i) => growN - i * every).reverse(), long = growN > 24;
  const tickLbl = i => { const [yy, mm] = ms[i - 1].split('-'), sh = String(+yy + YO).slice(-2); return long ? TH_MONTHS[+mm - 1] + ' ' + sh : TH_MONTHS[+mm - 1]; };
  const Q = chartScale(growData.flatMap(d => kinds.map(k => d[k]))), y0 = Q.Y(0), cls = k => k === 'ออม' ? 'sv' : 'iv';
  $('growChart').innerHTML = `<div class="chead" id="growRead"></div><svg viewBox="0 0 ${CW} ${CH}" role="img" aria-label="เงินออมและลงทุนสะสม"><defs>${kinds.map(k => `<linearGradient id="g-${cls(k)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s-${cls(k)}" stop-opacity=".38"/><stop offset="1" class="s-${cls(k)}" stop-opacity=".03"/></linearGradient>`).join('')}</defs>${Q.lines}${Q.labels}
    ${kinds.map(k => { const d = smoothPath(growData.map((o, i) => [growX(i), Q.Y(o[k])])), end = growX(growData.length - 1).toFixed(1);
      return `<path d="${d}L${end} ${y0.toFixed(1)}L${growX(0)} ${y0.toFixed(1)}Z" fill="url(#g-${cls(k)})"/><path d="${d}" class="cur ${cls(k)}"/>`; }).join('')}
    <line class="cross" y1="${CT}" y2="${CH - CB}"/>${kinds.map(k => `<circle r="5.5" class="gpt ${cls(k)}" data-k="${k}"/>`).join('')}
    ${growData.length ? [...(growX(ticks[0]) - growX(0) > 34 ? [0] : []), ...ticks].map(i => `<text x="${growX(i).toFixed(1)}" y="${CH - 6}" text-anchor="${i === growN ? 'end' : i ? 'middle' : 'start'}" class="ax">${i ? tickLbl(i) : 'ยกมา'}</text>`).join('') : ''}
  </svg>${kinds.includes('ลงทุน') ? '<p class="small muted grownote">ลงทุน = เงินต้น + กำไรขาดทุนที่บันทึก ไม่ใช่ราคาตลาด</p>' : ''}`;
  growY = Q.Y; growRead(growData.length - 1);
}
let growY = null;
const growX = i => CL + 6 + i * (CW - CL - CR - 12) / growN;
// เส้นโค้งแบบ monotone: ไม่โค้งเลยจุดจริง และช่วงที่ยอดเท่าเดิมเป็นเส้นตรงแบน
function smoothPath(p){
  const f = n => n.toFixed(2), n = p.length, d = [], m = []; let out = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(!i ? d[0] || 0 : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
  for (let i = 0; i < n - 1; i++) { const h = (p[i + 1][0] - p[i][0]) / 3; out += `C${f(p[i][0] + h)} ${f(p[i][1] + m[i] * h)} ${f(p[i + 1][0] - h)} ${f(p[i + 1][1] - m[i + 1] * h)} ${f(p[i + 1][0])} ${f(p[i + 1][1])}`; }
  return out;
}
function growRead(i){
  i = Math.max(0, Math.min(growData.length - 1, i)); const d = growData[i], x = $('growChart').querySelector('.cross'); if (!d || !x) return;
  const px = growX(i).toFixed(1), pts = [...$('growChart').querySelectorAll('.gpt')]; x.setAttribute('x1', px); x.setAttribute('x2', px);
  pts.forEach(c => { c.setAttribute('cx', px); c.setAttribute('cy', growY(d[c.dataset.k]).toFixed(1)); });
  $('growRead').innerHTML = `<small>${d.m ? esc(monthLabel(d.m)) : 'ยกมา'}</small>` + pts.map(c => { const k = c.dataset.k, r = d[k + 'Ret'], any = growData.some(o => o[k + 'Ret']);
    return headCell(k === 'ออม' ? 'sv' : 'iv', k, baht(d[k]), any ? headSub('', 'เงินต้น', baht(Math.round((d[k] - r) * 100) / 100)) + headSub('', 'ผลตอบแทน', signed(r)) : ''); }).join('');
}
const pickX = (box, e) => { const g = box.querySelector('svg:not(.yax)'); if (!g) return null; const b = g.getBoundingClientRect(); return b.width && e.target.closest('svg') === g ? (e.clientX - b.left) / b.width : null; };
function growPick(e){ const x = pickX($('growChart'), e); if (x != null) growRead(Math.round((x * CW - growX(0)) / (growX(1) - growX(0)))); }
function netRead(i){
  const d = i < 0 ? netAll : netData[i]; if (!d) return; netPos.i = i;
  const net = Math.round((d.inc - d.exp) * 100) / 100, loan = netData.some(x => x.lend || x.back), label = i < 0 ? d.label : d.k.length === 4 ? yearLabel(d.k) : monthLabel(d.k);
  const sav = (k, c, name) => netData.some(x => x[k] || x[k + 'Ret'] || x[k + 'Loss']) ? headCell(c, name, baht(d[k]), (d[k + 'Ret'] ? headSub(c + '-hi', k === 'save' ? 'ดอกเบี้ย' : 'กำไร', '+' + baht(d[k + 'Ret'])) : '') + (d[k + 'Loss'] ? headSub(c + '-lo', 'ขาดทุน', baht(-d[k + 'Loss'])) : '')) : '';
  $('netRead').innerHTML = `<small>${esc(label)} · <span>รับ − จ่าย</span> <b class="${net < 0 ? 'exp' : 'inc'}">${esc(signed(net))}</b></small>`
    + headCell('pos', 'รายรับ', baht(d.inc)) + headCell('neg', 'รายจ่าย', baht(d.exp)) + sav('save', 'sv', 'ออม') + sav('invest', 'iv', 'ลงทุน')
    + (loan ? headCell('lend', 'ให้ยืม', baht(d.lend)) + headCell('back', 'ได้คืน', baht(d.back)) : '');
  $('netChart').querySelectorAll('.mcol').forEach((g, k) => g.classList.toggle('on', k === i));
  // รายกระเป๋าด้านล่างเป็นช่วงเดียวกับที่กราฟบอกเสมอ
  const back = $('btnWalBack'); back.hidden = i === netPos.def;
  back.textContent = netPos.def < 0 ? (sumSpan() ? 'ดูทั้งปี' : 'ดูทั้งหมด') : 'กลับไป ' + monthLabel(netData[netPos.def].k);
  $('walBars').innerHTML = walFlowHtml(i < 0 ? rangeTx(sumRange()) : planTx().filter(t => t.date.startsWith(d.k)), d, label);
}
// เงินไปไหนบ้าง: เริ่มจากรายรับจริง หักออม/ลงทุนและให้ยืม เหลือเงินที่ใช้ได้ แล้วหักรายจ่าย (% คิดจากรายรับจริงเสมอ)
function flowRows(F){
  if (!F.save && !F.invest && !F.ret && !F.loss && !F.lend && !F.back && !F.bor && !F.rep && !F.bad) return [];
  const rows = [['รายรับจริง', F.inc, 'sum']];
  if (F.save) rows.push([F.save > 0 ? 'ออม' : 'ถอนเงินออม', -F.save]);
  if (F.invest) rows.push([F.invest > 0 ? 'ลงทุน' : 'ถอนเงินลงทุน', -F.invest]);
  if (F.ret) rows.push(['ผลตอบแทนที่เก็บไว้', -F.ret]);
  if (F.lend) rows.push(['ให้ยืม', -F.lend]);
  if (F.back) rows.push(['ได้คืน', F.back]);
  if (F.bor) rows.push(['ยืมมา', F.bor]);
  if (F.rep) rows.push(['คืนหนี้', -F.rep]);
  if (F.bad) rows.push(['ไม่ได้คืน (หักไปแล้วตอนให้ยืม)', F.bad]);
  return [...rows, ['ใช้ได้จริง', F.usable, 'sum'], ['รายจ่าย', -F.exp], ['คงเหลือ', F.left, 'sum'], ...(F.loss ? [['ขาดทุน (ไม่นับเป็นรายจ่าย)', -F.loss, 'loss']] : [])];
}
// การ์ดบนสุดของหน้าสรุป มีที่เดียว: รายรับ ไปไหนบ้าง แล้วคงเหลือ  เงินที่เก็บไม่ใส่เครื่องหมายลบ เพราะไม่ได้หายไปไหน (+ = เงินที่กลับเข้ามา)
function sumCardHtml(F, K, all, whole){
  const ow = owing(), pct = v => F.inc > 0 && v > 0 ? `<span>${(v / F.inc * 100).toFixed(1).replace(/\.0$/, '')}%</span> <span>ของรายรับ</span>` : '';
  const sub = (n, v) => `<span><span>${n}</span>${v == null ? '' : ' ' + esc(v)}</span>`;
  const row = (name, val, { cls = '', c = '', note = '', subs = '' } = {}) => `<div class="frow ${cls}"><span>${name}</span><small>${note}</small><b class="${c}">${esc(val)}</b>${subs ? `<div class="fsub">${subs}</div>` : ''}</div>`;
  const kept = (k, into, out, ret, retKept) => { const p = F[k], r = F[k + 'Ret'];
    return (p > 0 ? row(into, baht(p + r), { c: 'svc', note: pct(p + r), subs: r ? sub(ret, baht(r)) : '' }) : p < 0 ? row(out, signed(-p)) : '') + (r && p <= 0 ? row(retKept, baht(r), { c: 'svc', note: pct(r) }) : ''); };
  const both = K['ออม'] && K['ลงทุน'];
  return row('รายรับ', baht(F.inc), { cls: 'main', c: 'inc' }) + row('รายจ่าย', baht(F.exp), { cls: 'main', c: 'exp', note: pct(F.exp) })
    + kept('save', 'เก็บเข้าเงินออม', 'ถอนเงินออม', 'รวมดอกเบี้ย', 'ดอกเบี้ยที่เก็บไว้ในเงินออม') + kept('invest', 'เก็บเข้าเงินลงทุน', 'ถอนเงินลงทุน', 'รวมกำไร', 'กำไรที่เก็บไว้ในเงินลงทุน')
    + (F.lend ? row('ให้ยืม', baht(F.lend), { note: pct(F.lend) }) : '') + (F.back ? row('ได้คืน', signed(F.back)) : '') + (F.bor ? row('ยืมมา', signed(F.bor)) : '') + (F.rep ? row('คืนหนี้', baht(F.rep), { note: pct(F.rep) }) : '')
    + (F.bad ? row('ไม่ได้คืน (หักไปแล้วตอนให้ยืม)', signed(F.bad)) : '')
    + row('คงเหลือ', baht(F.left), { cls: 'sum left', c: F.left < 0 ? 'exp' : 'inc' })
    + (F.loss ? row('ขาดทุน (ไม่นับเป็นรายจ่าย)', baht(-F.loss), { cls: 'loss' }) : '')
    + (K.all || K.old || K.add || K.loss ? row(K.name, baht(K.all), { cls: 'kept', c: 'svc', subs: (both ? sub('ออม', baht(K['ออม'])) + sub('ลงทุน', baht(K['ลงทุน'])) : '')
      + (K.old ? sub('เงินเก่ายกมา', baht(K.old)) + sub(all ? 'เก็บเพิ่ม' : whole ? 'เก็บเพิ่มปีนี้' : 'เก็บเพิ่มเดือนนี้', signed(K.add)) : '') + (K.loss ? sub('ขาดทุน', baht(-K.loss)) : '') }) : '')
    + (ow.length ? `<button type="button" class="frow fowe" data-loans="1"><span>ให้ยืม ยังไม่ได้คืนตอนนี้</span><small></small><b>${esc(baht(sumLeft(ow)))} ›</b></button>` : '');
}
function renderSummary(){
  const R = sumRange(), whole = R.n > 1, all = !R.n;
  $('sumLbl').textContent = R.label;
  $('sumSeg').innerHTML = SUM_KINDS.map(([k, n, c]) => `<button type="button" data-sk="${k}" class="${c === R.n ? 'on' : ''}" aria-pressed="${c === R.n}">${n}</button>`).join('');
  $('sumSeg').style.gridTemplateColumns = `repeat(${SUM_KINDS.length},1fr)`;
  $('v-summary').querySelectorAll('[data-month]').forEach(b => b.setAttribute('aria-label', b.dataset.month < 0 ? (whole ? 'ปีก่อน' : 'เดือนก่อน') : (whole ? 'ปีถัดไป' : 'เดือนถัดไป')));
  $('v-summary').classList.toggle('sumall', all); $('sumLbl').disabled = all; // ทั้งหมด: ไม่มีช่วงให้เลื่อน และไม่มีงบ (งบตั้งเป็นเดือนหรือปี)
  $('budgetSec').hidden = all;
  $('budgetTitle').textContent = whole ? 'งบประมาณทั้งปี' : 'งบประมาณเดือนนี้';
  const ts = rangeTx(R), F = flows(ts), ec = catSums(ts, T_EXP), ic = catSums(ts, T_INC);
  $('flow').innerHTML = sumCardHtml(F, stash(R.from + '-01', R.to + '-31'), all, whole);
  $('budgetBars').innerHTML = budgetHtml(whole ? S.month.slice(0, 4) : S.month);
  $('expBars').innerHTML = donut(ec, T_EXP);
  $('incBars').innerHTML = donut(ic, T_INC);
  bindGroups($('expBars')); bindGroups($('incBars'));
  renderGrow(); renderNet();
}

/* ---------- ส่งออก Excel / PDF ---------- */
// ตัวเขียนไฟล์ .xlsx ขนาดเล็ก (zip แบบไม่บีบอัด) ไม่ต้องโหลดไลบรารี ใช้ได้ตอนออฟไลน์
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b){ let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files){
  const enc = new TextEncoder(), parts = [], cd = []; let off = 0;
  const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nb.length), ...u16(0)];
    parts.push(new Uint8Array(head), nb, data);
    cd.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nb);
    off += head.length + nb.length + data.length;
  }
  const cdLen = cd.reduce((a, x) => a + x.length, 0);
  return new Blob([...parts, ...cd, new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdLen), ...u32(off), ...u16(0)])],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const xe = v => s(v).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = i => { let n = ''; i++; while (i) { const m = (i - 1) % 26; n = String.fromCharCode(65 + m) + n; i = Math.floor((i - 1) / 26); } return n; };
// sheets: [{ name, cols:[width..], rows:[[cell..]] }]  cell = ค่า หรือ {v, b:true} (ตัวหนา)
function xlsx(sheets){
  const sheetXml = sh => {
    const rows = sh.rows.map((row, ri) => '<row r="' + (ri + 1) + '">' + row.map((c, ci) => {
      if (c == null || c === '') return '';
      const o = typeof c === 'object' ? c : { v: c }; const ref = colName(ci) + (ri + 1);
      if (typeof o.v === 'number') return `<c r="${ref}" s="${o.b ? 3 : 2}"><v>${o.v}</v></c>`;
      return `<c r="${ref}" t="inlineStr" s="${o.b ? 1 : 0}"><is><t xml:space="preserve">${xe(o.v)}</t></is></c>`;
    }).join('') + '</row>').join('');
    const cols = sh.cols ? '<cols>' + sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${rows}</sheetData></worksheet>`;
  };
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${xe(sh.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((sh, i) => ['xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(sh)])
  ];
  return zip(files);
}

function periodOf(kind, f){
  if (kind === 'month') { const m = f.month.value || S.month; const [y, mm] = m.split('-').map(Number); return { from: m + '-01', to: m + '-' + pad(daysIn(y, mm - 1)), label: monthLabel(m), key: m }; }
  if (kind === 'quarter') { const y = +f.year.value, q = +f.quarter.value; const m1 = (q - 1) * 3 + 1; return { from: y + '-' + pad(m1) + '-01', to: y + '-' + pad(m1 + 2) + '-' + pad(daysIn(y, m1 + 1)), label: 'ไตรมาส ' + q + '/' + (y + YO), key: y + '-Q' + q }; }
  if (kind === 'year') { const y = +f.year.value; return { from: y + '-01-01', to: y + '-12-31', label: 'ปี ' + (y + YO), key: String(y) }; }
  if (kind === 'all') { const a = allRange(); return { from: a.from + '-01', to: a.to + '-31', label: monthLabel(a.from) + ' – ' + monthLabel(a.to), key: 'all' }; }
  const a = f.from.value || today(), b = f.to.value || today(); const [from, to] = a <= b ? [a, b] : [b, a];
  return { from, to, label: dayLabel(from) + ' – ' + dayLabel(to), key: from + '_' + to };
}
function buildReport(pr){
  const ts = planTx().filter(t => t.date >= pr.from && t.date <= pr.to).sort((a,b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt));
  const F = flows(ts), ec = catSums(ts, T_EXP), ic = catSums(ts, T_INC), wl = new Map(), mo = new Map();
  const wadd = (k, i, o) => { const x = wl.get(k) || [0, 0]; x[0] += i; x[1] += o; wl.set(k, x); };
  ts.forEach(t => { const m = t.date.slice(0, 7); if (!mo.has(m)) mo.set(m, []); mo.get(m).push(t);
    if (isOldMoney(t)) return; // เงินเดิม ไม่ใช่เงินเข้าของช่วงนี้
    moves(t).forEach(([n, v]) => wadd(n, Math.max(0, v), Math.max(0, -v))); });
  const sorted = m => [...m].sort((a, b) => b[1] - a[1]);
  return { pr, ts, F, K: stash(pr.from, pr.to), inc: F.inc, exp: F.exp, owe: owing(), ec: sorted(ec), ic: sorted(ic), wl: [...wl].sort((a, b) => a[0].localeCompare(b[0], 'th')), mo: [...mo].sort((a, b) => a[0].localeCompare(b[0])).map(([m, l]) => { const f = flows(l); return [monthLabel(m), f.inc, f.exp, f.saved, Math.round((f.lend - f.back - f.bor + f.rep - f.bad) * 100) / 100, f.left]; }) };
}
const moHead = ['เดือน','รายรับ','รายจ่าย','ออม/ลงทุน','ให้ยืม/คืนหนี้สุทธิ','คงเหลือ'];
const rawHead = ['วันที่','ประเภท','จำนวนเงิน','หมวด','กระเป๋า','กระเป๋าปลายทาง','โน้ต'];
const rawRow = t => [t.date, t.type, t.amount, t.cat, t.wallet, t.toWallet, t.note];
const keptRows = K => K.old || K.all ? [['เงินเก่ายกมา (ออม/ลงทุน)', K.old], [K.name, K.all]] : [];
function excelFor(R, raw){
  const B = v => ({ v, b: true });
  const rawSheet = { name: 'รายการ', cols: [12, 10, 14, 18, 16, 16, 30], rows: [rawHead.map(B), ...R.ts.map(rawRow)] };
  if (raw) return xlsx([rawSheet]);
  const pct = v => R.exp ? Math.round(v / R.exp * 1000) / 10 : 0;
  const rows = [[B('สรุปรายรับรายจ่าย')], [R.pr.label], ['พิมพ์เมื่อ ' + nowStamp()], [],
    [B('รายรับ'), R.inc], [B('รายจ่าย'), R.exp], [B('ออม/ลงทุนเพิ่ม'), R.F.saved], [B('ให้ยืม'), R.F.lend], [B('ได้คืน'), R.F.back], ...(R.F.bor || R.F.rep ? [[B('ยืมมา'), R.F.bor], [B('คืนหนี้'), R.F.rep]] : []), ...(R.F.bad ? [[B('ไม่ได้คืน (หักไปแล้วตอนให้ยืม)'), R.F.bad]] : []), [B('คงเหลือ'), R.F.left], ...(R.F.ret ? [[B('ผลตอบแทน (รวมในรายรับและออม/ลงทุนแล้ว)'), R.F.ret]] : []), ...(R.F.loss ? [[B('ขาดทุน (ไม่นับเป็นรายจ่าย)'), R.F.loss]] : []), ...keptRows(R.K).map(([k, v]) => [B(k), v]), []];
  if (R.owe.length) { rows.push([B('ให้ยืม ยังไม่ได้คืนตอนนี้')], ['ชื่อ','ค้างอยู่'].map(B)); R.owe.forEach(o => rows.push([o.name, o.left])); rows.push([]); }
  if (R.mo.length > 1) { rows.push([B('รายเดือน')], moHead.map(B)); R.mo.forEach(x => rows.push(x)); rows.push([]); }
  rows.push([B('รายจ่ายตามหมวด')], ['หมวด','จำนวนเงิน','% ของรายจ่าย'].map(B)); groupCats(R.ec, T_EXP).forEach(o => { rows.push([o.subs.length ? B(o.name) : o.name, o.v, pct(o.v)]); o.subs.forEach(([k, v]) => rows.push(['   - ' + k, v, pct(v)])); }); rows.push([]);
  rows.push([B('รายรับตามหมวด')], ['หมวด','จำนวนเงิน'].map(B)); R.ic.forEach(([k, v]) => rows.push([k, v])); rows.push([]);
  rows.push([B('ตามกระเป๋า')], ['กระเป๋า','เงินเข้า','เงินออก','สุทธิ'].map(B)); R.wl.forEach(([k, [i, o]]) => rows.push([k, i, o, i - o]));
  return xlsx([{ name: 'สรุป', cols: [24, 16, 16, 16, 16, 16], rows }, rawSheet]);
}
function printReport(R, raw){
  const tb = (head, rows, numCols) => `<table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${numCols.includes(i) ? ' class="n"' : ''}>${esc(typeof c === 'number' ? nf.format(c) : c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const barRows = (arr, tot, color) => arr.map(([k, v]) => `<div class="rb"><span>${esc(k)}</span><span class="rt"><span style="width:${tot ? (v / tot * 100).toFixed(1) : 0}%;background:${color}"></span></span><b>${esc(nf.format(v))}</b></div>`).join('');
  let h = `<h1>${raw ? 'รายการรายรับรายจ่าย' : 'สรุปรายรับรายจ่าย'}</h1><p class="per">${esc(R.pr.label)} · พิมพ์เมื่อ ${esc(nowStamp())}</p>`;
  if (!raw) {
    h += `<div class="rk"><div><span>รายรับ</span><b>${esc(baht(R.inc))}</b></div><div><span>รายจ่าย</span><b>${esc(baht(R.exp))}</b></div><div><span>ออม/ลงทุนเพิ่ม</span><b>${esc(baht(R.F.saved))}</b></div><div><span>คงเหลือ</span><b>${esc(baht(R.F.left))}</b></div></div>`;
    const fr = [...flowRows(R.F), ...keptRows(R.K)]; if (fr.length) h += '<h2>เงินไปไหนบ้าง</h2>' + tb(['รายการ', 'จำนวนเงิน'], fr.map(x => [x[0], x[1]]), [1]);
    if (R.owe.length) h += '<h2>ให้ยืม ยังไม่ได้คืนตอนนี้</h2>' + tb(['ชื่อ', 'ค้างอยู่'], R.owe.map(o => [o.name, o.left]), [1]);
    if (R.mo.length > 1) h += '<h2>รายเดือน</h2>' + tb(moHead, R.mo, [1, 2, 3, 4, 5]);
    h += '<h2>รายจ่ายตามหมวด</h2>' + (groupCats(R.ec, T_EXP).map(o => barRows([[o.name, o.v]], R.exp, '#e8452c') + (o.subs.length ? `<div class="rsub">${barRows(o.subs, R.exp, '#f2a093')}</div>` : '')).join('') || '<p>ไม่มี</p>');
    h += '<h2>รายรับตามหมวด</h2>' + (barRows(R.ic, R.inc, '#1f9d6b') || '<p>ไม่มี</p>');
    h += '<h2>ตามกระเป๋า</h2>' + tb(['กระเป๋า','เงินเข้า','เงินออก','สุทธิ'], R.wl.map(([k, [i, o]]) => [k, i, o, i - o]), [1, 2, 3]);
  }
  h += `<h2>รายการ (${R.ts.length})</h2>` + tb(rawHead, R.ts.map(rawRow), [2]);
  $('report').innerHTML = h;
  const old = document.title; document.title = 'rairub-' + (raw ? 'transactions-' : 'summary-') + R.pr.key;
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); document.title = old; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { try { window.print(); } catch (e) { toast('เครื่องนี้สั่งพิมพ์ไม่ได้'); done(); } }, 60);
}
async function deliver(blob, name){
  try {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
function exportDialog(){
  const y = +S.month.slice(0, 4), q = Math.floor((+S.month.slice(5) - 1) / 3) + 1;
  const years = []; for (let i = y + 1; i >= y - 5; i--) years.push(i);
  dialog(`<h3>ส่งออกไฟล์</h3>
    <label><span>ช่วงเวลา</span><select name="kind"><option value="month">รายเดือน</option><option value="quarter">รายไตรมาส</option><option value="year">รายปี</option><option value="all">ทั้งหมด</option><option value="custom">เลือกช่วงเอง</option></select></label>
    <label data-k="month"><span>เดือน</span><input type="month" name="month" value="${esc(S.month)}"></label>
    <div class="g2" data-k="yq"><label><span>ปี</span><select name="year">${years.map(v => `<option value="${v}"${v === y ? ' selected' : ''}>${v + YO}</option>`).join('')}</select></label>
    <label data-k="q"><span>ไตรมาส</span><select name="quarter">${[1,2,3,4].map(v => `<option value="${v}"${v === q ? ' selected' : ''}>Q${v}</option>`).join('')}</select></label></div>
    <div class="g2" data-k="custom"><label><span>ตั้งแต่</span><input type="date" name="from" value="${esc(S.month)}-01"></label><label><span>ถึง</span><input type="date" name="to" value="${esc(today())}"></label></div>
    <label><span>เนื้อหา</span><select name="what"><option value="sum">สรุป + รายการ</option><option value="raw">ข้อมูลดิบ (รายการอย่างเดียว)</option></select></label>
    <p>Excel ดาวน์โหลดเป็นไฟล์ .xlsx ส่วน PDF จะเปิดหน้าพิมพ์ ให้เลือก “บันทึกเป็น PDF” หรือ “Save as PDF”</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn" value="pdf">PDF</button><button class="btn primary" value="xlsx">Excel</button></div>`, async (v, f) => {
    if (v !== 'pdf' && v !== 'xlsx') return;
    const pr = periodOf(f.kind.value, f), R = buildReport(pr), raw = f.what.value === 'raw';
    // ชื่อไฟล์ภาษาอังกฤษ เพราะบางเบราว์เซอร์ตัดชื่อภาษาไทยทิ้ง
    if (v === 'xlsx') await deliver(excelFor(R, raw), 'rairub-' + (raw ? 'transactions-' : 'summary-') + pr.key + '.xlsx');
    else printReport(R, raw);
  });
  const f = $('dlgForm');
  const sync = () => { const k = f.kind.value;
    f.querySelector('[data-k=month]').hidden = k !== 'month'; f.querySelector('[data-k=yq]').hidden = k !== 'quarter' && k !== 'year';
    f.querySelector('[data-k=q]').hidden = k !== 'quarter'; f.querySelector('[data-k=custom]').hidden = k !== 'custom'; };
  if (S.view === 'summary' && S.sumKind) f.kind.value = S.sumKind;
  f.kind.onchange = sync; sync();
}

/* ---------- แถบสถานะ / แบนเนอร์ ---------- */
function renderBadge(){
  const b = $('syncBadge'); if (!b) return; b.className = 'badge';
  if (S.mode === 'demo') { b.textContent = 'เข้าสู่ระบบ'; b.classList.add('login'); return; }
  const n = S.queue.length;
  if (S.syncing) b.textContent = 'กำลังซิงค์…';
  else if (!navigator.onLine) { b.textContent = n ? `ออฟไลน์ · รอ ${n}` : 'ออฟไลน์'; if (n) b.classList.add('pending'); }
  else if (S.needLogin) { b.textContent = n ? `รอซิงค์ ${n}` : 'ต้องเข้าสู่ระบบ'; b.classList.add('pending'); }
  else if (S.syncErr) { b.textContent = 'ซิงค์ไม่สำเร็จ'; b.classList.add('err'); }
  else if (n) { b.textContent = `รอซิงค์ ${n}`; b.classList.add('pending'); }
  else b.textContent = 'ซิงค์แล้ว';
}
function renderBanners(){
  const out = [];
  if (idb.memory) out.push(`<div class="ban warn">เบราว์เซอร์นี้เก็บข้อมูลในเครื่องไม่ได้ ปิดหน้านี้แล้วรายการที่ยังไม่ซิงค์จะหาย</div>`);
  if (S.view !== 'shared') sharedNews().slice(0, 2).forEach(n => out.push(`<div class="ban news">🔔 ${esc(s(n.w.info['ชื่อ']) || n.x.name)}: ${[n.tx ? 'รายการใหม่ ' + n.tx : '', n.chat ? 'แชทใหม่ ' + n.chat : ''].filter(Boolean).join(' · ')}<button data-sh="${esc(n.x.id)}">ดู</button></div>`));
  const tw = document.querySelector('#tabs [data-view=wallets]'); if (tw) tw.classList.toggle('dot', sharedNews().length > 0);
  if (S.mode === 'google' && S.needLogin && navigator.onLine) out.push(`<div class="ban warn">ต้องยืนยันบัญชี Google อีกครั้งเพื่อซิงค์${S.queue.length ? ` (${S.queue.length} รายการรออยู่)` : ''}<button data-act="relogin">ยืนยัน</button></div>`);
  if (S.mode === 'google' && S.syncErr) out.push(`<div class="ban warn">ซิงค์ไม่สำเร็จ ข้อมูลยังอยู่ในเครื่อง<button data-act="retry">ลองใหม่</button></div>`);
  const wc = waitingTx().length;
  if (wc && S.view !== 'rec') out.push(`<div class="ban warn">มี ${wc} รายการรอยืนยัน<button data-act="gorec">ดู</button></div>`);
  const oldest = S.queue.reduce((m,q) => Math.min(m, q.ts||Date.now()), Date.now());
  if (S.queue.length && Date.now() - oldest > 86400000) out.push(`<div class="ban warn">มีรายการรอซิงค์ค้างเกิน 1 วัน อย่าล้างข้อมูลเบราว์เซอร์หรือลบแอปจนกว่าจะซิงค์</div>`);
  $('banners').innerHTML = out.join('');
}
function renderAll(){ renderHome(); renderEntry(); renderHistory(); renderWallets(); renderSharedList(); renderSummary(); renderRec(); if (S.view === 'shared') renderShared(); renderBadge(); renderBanners(); if (S.view === 'settings') renderSettings(); }

// ปุ่มไมค์และปุ่มกล้องในแอป: ปิดไว้ก่อนเพราะบางเครื่อง (เช่น Android) ใช้ไม่ได้ เปลี่ยนเป็น true เพื่อเปิดกลับ
const SHOW_MIC = false, SHOW_SCAN = false;
// ตำแหน่งปุ่มบวก: 'float' = ลอยมุมขวา เมนู 6 ช่อง, 'center' = ปุ่มใหญ่กลางเมนู เหลือ 4 ช่อง
// แบบ center: "กระเป๋า" และ "ประจำ" ออกจากเมนู เปิดจากตั้งค่าแทน กระเป๋าเปิดจากการ์ดใบสุดท้ายในหน้าแรกได้ด้วย
const FROM_HOME = ['wallets', 'rec', 'shared'];
// จอคอม: เมนูอยู่ซ้าย หน้าแบ่งเป็นสองฝั่ง (หน้าตาอยู่ท้าย app.css ความกว้างต้องตรงกัน) ตำแหน่งปุ่มบวกมีผลเฉพาะจอมือถือ
const WIDE = matchMedia('screen and (min-width:1000px)');
const navCenter = () => !WIDE.matches && localStorage.getItem('navMode') === 'center';
function applyNav(){
  const c = navCenter(); document.body.classList.toggle('navcenter', c);
  $('tabAdd').hidden = !c; ['rec', 'wallets'].forEach(v => { document.querySelector(`#tabs [data-view=${v}]`).hidden = c; });
}
// ธีม: ว่าง = ตามเครื่อง, light, dark, sepia = ถนอมสายตา (ใช้ชุดสว่างแล้วทับด้วยสีกระดาษใน app.css)
function applyTheme(v){
  const r = document.documentElement; if (v === 'sepia') r.dataset.theme = v; else delete r.dataset.theme;
  r.style.colorScheme = v === 'sepia' ? 'light' : v;
  Snow.refresh();
}
const TITLES = { home: 'หน้าแรก', entry: 'บันทึกรายการ', history: 'ประวัติ', wallets: 'กระเป๋า', summary: 'สรุป', rec: 'ต้องจ่าย', settings: 'ตั้งค่า' };
// หน้าที่เปิดจากตั้งค่า (กระเป๋า ประจำ) กดกลับแล้วกลับมาตั้งค่า ไม่ใช่หน้าแรก
const backTarget = v => { const f = S.viewFrom; return !f ? '' : f.v === v ? f.from : v === 'shared' && f.v === 'wallets' ? 'wallets' : ''; };
function showView(v, from){
  if (from) S.viewFrom = { v, from }; else if (v !== 'entry' && !backTarget(v)) S.viewFrom = null;
  S.view = v; const back = backTarget(v);
  if (v === 'settings') renderSettings();
  ['home','entry','history','wallets','summary','rec','shared','settings'].forEach(k => $('v-'+k).hidden = k !== v);
  const c = navCenter(); $('fab').hidden = c || (v !== 'home' && v !== 'history'); $('btnBack').hidden = !(v === 'entry' || back || (c && FROM_HOME.includes(v))); $('tabs').hidden = v === 'entry';
  document.body.classList.toggle('entrymode', v === 'entry');
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === (c && back ? 'settings' : c && FROM_HOME.includes(v) ? 'home' : v === 'shared' ? 'wallets' : v)));
  $('viewTitle').textContent = TITLES[v] || '';
  if (v === 'summary') { $('v-summary').style.paddingBottom = ''; netShow(); }
  setChatPoll(); Snow.refresh();
}

/* ---------- dialog / toast ---------- */
let dlgCb = null;
function dialog(html, cb){
  const d = $('dlg'); $('dlgForm').innerHTML = html; $('dlgForm').oninput = $('dlgForm').onchange = null; // ของหน้าต่างก่อนหน้า
  dlgCb = cb; d.returnValue = '';
  // ถ้าช่องแรกเป็นรายการเลือก iPhone จะเปิดรายการนั้นเอง จึงโฟกัสที่หัวข้อแทน
  const f1 = d.querySelector('input:not([type=hidden]),select,textarea,button,summary'), h = d.querySelector('h3'); if (h && f1 && f1.matches('select')) { h.tabIndex = -1; h.setAttribute('autofocus', ''); }
  d.showModal(); document.documentElement.classList.add('modal'); $('dlgForm').scrollTop = 0;
  const first = d.querySelector('input'); if (first && matchMedia('(hover: hover)').matches) setTimeout(() => first.focus(), 50); // มือถือไม่เด้งคีย์บอร์ดเอง
}
let toastT;
function toast(msg, warn){ const t = $('toast'); t.textContent = msg; t.classList.toggle('warn', !!warn); t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), warn ? 4000 : 2200); }

/* ---------- เวอร์ชันและมีอะไรใหม่ ---------- */
const APP_VERSION = '0.32.1', APP_STAGE = 'ทดสอบ';
const CHANGELOG = [
  ['0.32.1', '2 ม.ค. 2570', ['ตัวเลข % ของการลงทุนบนการ์ดเปลี่ยนชื่อจาก “ยังไม่ขาย” เป็น “ขาดทุนคิดเป็น” หรือ “กำไรคิดเป็น”']],
  ['0.32.0', '2 ม.ค. 2570', ['หน้าตาแบบใหม่เมื่อเปิดบนคอม เมนูอยู่ด้านซ้าย เนื้อหาแบ่งสองฝั่งใช้พื้นที่เต็มจอ หน้าแรกเห็นการ์ดกระเป๋าทุกใบพร้อมกัน', 'หน้าบันทึกบนคอม หมวดอยู่ซ้าย แป้นตัวเลขอยู่ขวา หน้าประวัติมีปฏิทินเปิดไว้ให้ตลอด', 'บนมือถือหน้าตาเหมือนเดิม']],
  ['0.31.1', '2 ม.ค. 2570', ['แก้หน้าเลือกไฟล์ชีตการลงทุนค้าง เปลี่ยนเป็นหน้าเลือกไฟล์ของ Google แบบเต็มหน้า เลือกแล้วกลับมาที่แอปเอง', 'หน้าต่างเลือกไฟล์ที่ซ้อนในแอปมีปุ่มปิดที่กดได้เสมอ']],
  ['0.31.0', '2 ม.ค. 2570', ['เชื่อม Google Sheet ที่จดการลงทุนไว้กับกระเป๋าประเภทลงทุนได้ ใช้ได้กับทุกแบบ ทั้งเหรียญ หุ้น และกองทุน', 'การ์ดลงทุนบอกเงินที่ลงทุนไปแล้ว และกำไรหรือขาดทุนตอนนี้ทั้งบาทและ % ตามชีต เลือกตัวเลขที่จะโชว์ได้ที่ฟันเฟือง', 'กำไรขาดทุนที่ยังไม่ขายเป็นแค่ตัวเลขให้ดู ไม่รวมในหน้าสรุป', 'ตัวเลขเดิม “กำไร/ขาดทุน” บนการ์ดลงทุน เปลี่ยนชื่อเป็น “กำไรที่ได้จริง”']],
  ['0.30.0', '2 ม.ค. 2570', ['จดเองแล้วตรงกับรายการประจำหรือค่างวดที่ยังไม่ได้จ่าย แอปถามครั้งเดียวว่าเป็นรอบนี้ใช่ไหม ตอบใช่แล้วไม่ขึ้นให้จ่ายซ้ำ', 'ลบกระเป๋าแล้วย้ายรายการประจำและบิลบัตรที่ใช้กระเป๋านั้นไปกระเป๋าอื่นได้ในครั้งเดียว', 'ยอด “ทั้งหมด” ในหน้าสรุปเท่ากับทุกปีรวมกัน รวมงวดผ่อนล่วงหน้า', 'ตัวเลข “เดือนนี้รูดไป” บนการ์ดบัตร และตัวเลขที่ผู้ช่วย AI ใช้ ตรงกับหน้าสรุป']],
  ['0.29.2', '2 ม.ค. 2570', ['เงินที่ให้ยืมแล้วเขาไม่คืน กด “ไม่ได้คืนแล้ว” ที่ชื่อคนยืม ยอดที่เหลือจะเป็นรายจ่าย เงินในกระเป๋าไม่ถูกหักซ้ำ', 'ถ้าเขากลับมาคืนทีหลัง กดยกเลิกแล้วบันทึกได้คืนได้']],
  ['0.29.1', '2 ม.ค. 2570', ['กราฟหน้าสรุปแยกให้ยืมและได้คืนเป็นแท่งสีส้มของตัวเอง ไม่ปนกับแท่งรายรับ', 'คำอธิบายสีใต้กราฟบอกชัดว่าเป็นของแท่งออมและลงทุน']],
  ['0.29.0', '2 ม.ค. 2570', ['หน้าใหม่ “ต้องจ่าย” รวมรายการประจำ รายการล่วงหน้า บิลบัตรเครดิต ผ่อน และหนี้สินไว้ที่เดียว ดูได้ทั้งเดือนนี้และทั้งหมด', 'หน้าแรกมีแถบ “ต้องจ่าย” ใต้เป้าหมายออม บอกว่าเดือนนี้เหลือต้องจ่ายเท่าไหร่ และหนี้สินทั้งหมดเหลือเท่าไหร่', 'บันทึกผ่อนรถ ผ่อนบ้าน เงินกู้ และเงินที่ยืมคนอื่นได้ ถ้าผ่อนมาก่อนแล้วใส่จำนวนงวดที่จ่ายไปแล้วได้', 'หน้าบันทึก: เลือกบัตรเครดิตแล้วเป็นจ่ายเต็มอย่างเดียว ผ่อนผ่านบัตรเพิ่มได้ที่หน้า “ต้องจ่าย”']],
  ['0.28.3', '2 ม.ค. 2570', ['แก้หรือลบรายการให้ยืมจนยอดน้อยกว่าที่คืนมาแล้วไม่ได้ ยอดค้างจึงไม่ผิด', 'แก้รายการของกระเป๋าที่ลบไปแล้ว เงินไม่ย้ายไปกระเป๋าอื่นเอง', 'รายการโอนบอกชื่อกระเป๋าปลายทางครบ ไม่ถูกตัด', 'ชื่อคนยืมที่ต่างแค่ตัวพิมพ์เล็กใหญ่นับเป็นคนเดียวกัน']],
  ['0.28.2', '2 ม.ค. 2570', ['เอาปุ่มรูปแป้นคีย์บอร์ดและช่องพิมพ์ด่วนออกจากหน้าบันทึก']],
  ['0.28.1', '1 ม.ค. 2570', ['รายการล่าสุดในหน้าแรกแสดง 10 รายการของเดือนนี้เหมือนหน้าประวัติ รวมงวดผ่อนของเดือนนี้ที่ยังไม่ถึงวัน']],
  ['0.28.0', '1 ม.ค. 2570', ['ตัวเลขด้านบนของหน้าสรุปรวมเป็นการ์ดเดียว ไม่บอกยอดซ้ำ', 'แถบเลือกเดือน และรายเดือน ทั้งปี ทั้งหมด ค้างอยู่ด้านบนตอนเลื่อนลงมา', 'รายรับตามหมวดจัดกลุ่มได้เหมือนรายจ่าย', 'แตะเดือนไหนในกราฟแท่ง แม้เดือนที่ยังไม่มีรายการ ยอดแต่ละกระเป๋าด้านล่างเปลี่ยนตาม', '“ตามกระเป๋า” เปลี่ยนชื่อเป็น “รายรับรายจ่ายแต่ละกระเป๋า” และยอดรวมทุกกระเป๋าย้ายมาอยู่บนสุด']],
  ['0.27.1', '1 ม.ค. 2570', ['งวดผ่อนของเดือนหน้าและเดือนต่อ ๆ ไปขึ้นในประวัติ ปฏิทิน และสรุปของเดือนนั้นล่วงหน้า', 'รายการผ่อนมีป้ายบอกว่าเป็นงวดที่เท่าไหร่จากทั้งหมดกี่งวด', 'ยอดกันไว้จ่ายบัตรรวมค่างวดผ่อนของเดือนนี้แล้ว']],
  ['0.27.0', '1 ม.ค. 2570', ['ตัวน้องบนการ์ดมีให้เลือกเพิ่ม ทั้ง 12 นักษัตร รถ จรวด เรือ พระอาทิตย์ พระจันทร์ และดาว เลือกได้ที่ฟันเฟืองบนการ์ด', 'ตัวน้องบนการ์ดเล็กลงเล็กน้อย และขยับต่างกันตามแบบ เช่น เรือโคลงเบาๆ']],
  ['0.26.2', '1 ม.ค. 2570', ['ส่วน “ตามกระเป๋า” ในหน้าสรุปบอกรายรับและรายจ่ายของแต่ละกระเป๋า พร้อมยอดรวมที่ตรงกับกราฟ', 'เงินโอนและเงินจ่ายบิลบัตรแยกเป็นบรรทัดเล็ก ไม่ปนกับรายรับรายจ่าย']],
  ['0.26.1', '1 ม.ค. 2570', ['หลอดวงเงินบนการ์ดบัตรเครดิตเต็มตั้งแต่แรก แล้วลดลงตามที่ใช้ ฝั่งขวาบอกวงเงินเต็ม', 'คำว่า “วงเงินเหลือ” ย้ายจากข้างชื่อบัตรมาอยู่เหนือจำนวนเงิน']],
  ['0.26.0', '1 ม.ค. 2570', ['รายการล่าสุดในหน้าแรกแสดงทุกกระเป๋า 10 รายการ ไม่เปลี่ยนตามการ์ดที่เลือก', 'รูดบัตรเครดิตแล้ว ยอดบนการ์ดของกระเป๋าที่ใช้จ่ายบัตรลดทันที พร้อมบอกยอดจริงในบัญชีและเงินที่กันไว้ จ่ายบิลแล้วไม่ลดซ้ำ', 'ตั้งให้บัตรเครดิตหักเงินจากบัญชีเองเมื่อถึงวันจ่ายได้ เลือกบัญชีได้ และเงินไม่พอจะเตือนแทน', 'การ์ดบัตรเครดิตมีตัวเลข 3 ช่องแถวกลาง และปุ่มตั้งวงเงินและรอบบิลอยู่แถวล่างตลอด เมื่อมีกระเป๋าออมหรือลงทุน', 'แก้ตัวเลขบนการ์ดบัตรเครดิตที่เลือกแล้วไม่ขึ้น ครบ 3 ตัวแล้วแตะตัวใหม่จะแทนตัวเก่าให้']],
  ['0.25.1', '31 ธ.ค. 2569', ['การ์ดหน้าแรกกลับมาขนาดเท่าเดิม การ์ดบัตรเครดิตสูงเท่ากระเป๋าใบอื่น แตะยอดบิลบนการ์ดเพื่อจ่าย', 'เอาแถว “เงินใช้ได้จริง” ใต้การ์ดออก', 'แถวเตือนจ่ายบัตรและบัญชี 2 คนในหน้าแรกเว้นระยะเท่ากัน ไม่ชิดติดกันแล้ว', 'แถบแจ้งเตือนใหม่ มีน้องจากการ์ดกับกระดิ่ง นับวันถอยหลังให้ และเปลี่ยนสีตามความด่วน เหลืองใกล้ถึง ส้มวันนี้ แดงเลยกำหนด', 'แถบแจ้งเตือนเลื่อนเองและปัดเองได้ มีประกายวิบวับ เตือนเพิ่มเรื่องงบใกล้หมด (ใช้ถึง 80%) รายการประจำใกล้ถึง และเงินไม่พอจ่ายบิลบัตร', 'เปิดแอปค้างข้ามเที่ยงคืน การเตือนและรายการประจำของวันใหม่อัปเดตเอง', 'เอาแถว “ให้ยืม ยังไม่ได้คืน” ออกจากหน้าแรก ยังดูได้ที่หน้ากระเป๋า']],
  ['0.25.0', '31 ธ.ค. 2569', ['บัตรเครดิตมีวงเงิน ซื้อของแล้ววงเงินลดลง จ่ายบิลแล้ววงเงินกลับมา', 'ตั้งวันตัดรอบและวันจ่ายของบัตรแต่ละใบ การ์ดบอกบิลที่ต้องจ่ายและยอดที่ไปอยู่รอบถัดไป', 'หน้าแรกบอก “เงินใช้ได้จริง” ที่หักยอดค้างบัตรแล้ว และแจ้งเตือนตอนเปิดแอปตั้งแต่ 7 วันก่อนวันจ่าย จนกว่าจะจ่าย', 'ปุ่ม “จ่ายบิลบัตร” ใส่ยอดให้เองและบันทึกเป็นการโอน ไม่นับเป็นรายจ่ายซ้ำ พิมพ์ว่า “จ่ายบิลบัตรเครดิต 3000” ก็ได้', 'ผ่อนด้วยบัตรเครดิต เลือกได้ 2–60 เดือน ทั้งแบบ 0% และมีดอกเบี้ย วงเงินลดเต็มราคาทันที ส่วนบิลและรายจ่ายขึ้นให้เองทีละงวดทุกเดือน พิมพ์ว่า “โทรศัพท์ 12000 ผ่อน 10 เดือน” ก็ได้', 'ถ้าเคยใส่วงเงินเป็นยอดเงินของกระเป๋าบัตร แอปย้ายให้ได้ที่ “ตั้งวงเงินและรอบบิล”']],
  ['0.24.3', '27 ธ.ค. 2569', ['รายการล่าสุดในหน้าแรกแบ่งตามวันเหมือนหน้าประวัติ มีวันที่ วันในสัปดาห์ เวลา และยอดของวัน']],
  ['0.24.2', '27 ธ.ค. 2569', ['ช่องเงินออมในหน้าสรุปโชว์เงินออมทั้งหมด ตรงกับกราฟสะสม ทั้งรายเดือน ทั้งปี และทั้งหมด', 'แยกให้เห็นว่าเป็นเงินเก่ายกมาเท่าไร และเก็บเพิ่มในช่วงนี้เท่าไร เงินเก่าไม่ทำให้คงเหลือลดลง', 'แตะหมวดในหน้าสรุปเพื่อดูรายการข้างใน ทั้งหมวดในกลุ่มและหมวดเดี่ยว แล้วแตะรายการเพื่อแก้ได้เลย']],
  ['0.24.1', '27 ธ.ค. 2569', ['สีเส้นของไอคอนมินิมอลมีสีดำแยกจากสีขาวแล้ว และมีปุ่ม “อัตโนมัติ” ให้แอปเลือกสีที่อ่านง่ายให้', 'ลบกระเป๋าแล้วสร้างใหม่ด้วยชื่อเดิมได้', 'ลบกระเป๋าแล้ว เป้าหมายออมที่ผูกไว้หยุดนับยอดของกระเป๋านั้น และบอกให้เลือกกระเป๋าใหม่']],
  ['0.24.0', '27 ธ.ค. 2569', ['กดฟันเฟืองบนการ์ดแล้วเข้าหน้าปรับแต่งเลย ไม่มีรายการเลือกประเภทเด้งขึ้นมาเอง', 'การ์ดออมและลงทุนโชว์เงินต้น ดอกเบี้ยหรือกำไร/ขาดทุน และเงินที่ใส่เพิ่มเดือนนี้ เลือกตัวเลขเองได้ที่ฟันเฟือง', 'บันทึกกำไร ดอกเบี้ย หรือขาดทุนได้จากปุ่มบนการ์ดหน้าแรก', 'รูปลูกตาข้างยอดเงิน แตะเพื่อซ่อนหรือแสดงตัวเลข ทั้งการ์ดกระเป๋าและบัญชี 2 คน', 'ปรับยอดกระเป๋าออมและลงทุน ใส่แค่ยอดจริง แอปคิดส่วนต่างให้และนับเป็นเงินที่มีอยู่ก่อนแล้ว ไม่เป็นรายรับ รวมถึงรายการที่เคยปรับไว้', 'หน้าสรุปบอกเงินออมและเงินลงทุนที่มีตอนนี้']],
  ['0.23.0', '27 ธ.ค. 2569', ['แยกเงินออมและลงทุนออกจากรายจ่าย: โอนเข้ากระเป๋าประเภทออมหรือลงทุน แล้วหน้าสรุปนับเป็นยอดออมให้เอง', 'ให้ยืมและได้คืน อยู่ในปุ่ม “โอน” ใส่ชื่อคน ดูได้ว่าใครยังค้างเท่าไร ไม่นับเป็นรายรับรายจ่าย', 'หน้าสรุปบอกรายรับจริง เงินที่ใช้ได้จริง และออมไปกี่ % ของรายรับ', 'กราฟแท่ง 12 เดือน แยก 4 สี รายรับ รายจ่าย ออม ลงทุน แตะเดือนเพื่อดูตัวเลข', 'แท่งรายรับบอกส่วนที่ให้ยืม (สีเขียวอ่อน) และเงินที่ได้คืน (สีเขียวเข้ม) แยกจากรายรับจริง', 'บันทึกกำไร ดอกเบี้ย หรือขาดทุนของกระเป๋าออมและลงทุนได้ แยกจากเงินต้น และขาดทุนไม่นับเป็นรายจ่าย', 'หน้าสรุปเพิ่มช่อง “ทั้งหมด” ดูยอดรวมตั้งแต่รายการแรก พร้อมกราฟรายปี', 'กราฟเงินออมและลงทุนสะสมทั้งปี แยกคนละเส้น เริ่มจากยอดที่ยกมา', 'ตั้งงบรายปีได้ในหน้าสรุปแบบทั้งปี หมวดที่ไม่ได้ตั้งใช้งบเดือน × 12 ให้เอง', 'สร้างกระเป๋าใหม่ได้จากหน้าโอน และเปลี่ยนประเภทกระเป๋าเดิมได้ที่ฟันเฟืองบนบัตร']],
  ['0.22.0', '26 ธ.ค. 2569', ['หน้าสรุปเลือกดูรายเดือนหรือทั้งปีได้ กราฟวงกลมและยอดทุกอย่างเปลี่ยนตาม', 'แตะชื่อเดือนเพื่อเลือกเดือนและปีที่อยากดูได้ทันที ทั้งหน้าสรุปและประวัติ', 'ปุ่มลบท้ายแถวในหน้าจัดการหมวดและกลุ่มในหน้าสรุป มีหน้าต่างถามยืนยันก่อนลบ และกลุ่มที่ลบเอากลับมาได้', 'โหมดมืด: ช่องหมวดเป็นสีอ่อนสดใสเหมือนโหมดสว่าง ไม่ติดดำ', 'ตอนเลือกไอคอนและสี มีตัวอย่างช่องหมวดติดด้านบนให้เห็นตลอด', 'ปุ่ม “จัดกลุ่ม” ในหน้าสรุปเห็นชัดขึ้น และเปิดจากหน้าตั้งค่าได้ด้วย', 'หน้าตั้งค่าจัดหมวดใหม่ให้หาง่ายขึ้น เพิ่มจัดการกระเป๋าและรายการประจำ / ล่วงหน้า', 'แบบปุ่มบวกตรงกลาง: รายการประจำย้ายจากหน้าแรกไปอยู่ในตั้งค่า']],
  ['0.21.0', '25 ธ.ค. 2569', ['ชวนคนเข้าบัญชีร่วมง่ายขึ้น: ส่ง QR หรือลิงก์ได้เลย ไม่ต้องใส่อีเมลและไม่ต้องรอกดอนุญาต', 'คนถูกชวนเข้าสู่ระบบ Google แล้วเข้าร่วมต่อได้ทันที ไม่ต้องผ่านอีเมลหรือหน้า Google Sheet', 'ลิงก์ที่ส่งใน LINE เปิดใน Safari หรือ Chrome ให้เอง', 'ลิงก์เชิญปิดเองเมื่อครบ 7 วัน บัญชีหนี้ปิดทันทีที่อีกฝ่ายเข้าร่วม']],
  ['0.20.0', '25 ธ.ค. 2569', ['หิมะตกหน้าหนาว พร้อมกองหิมะบนเมนูล่าง หายไปเองเมื่อหมดหน้าหนาว (พ.ย.–ก.พ.)', 'เปิดปิดหิมะได้ในตั้งค่า หรือเลือกเปิดตลอดทั้งปี', 'ธีมบัตรเลือกได้ที่ฟันเฟือง: ปกติ คริสต์มาส (ไฟประดับกะพริบและหิมะตก) และปีใหม่ (พลุและกระดาษสีโปรย) ทุกธีมเลือกสีเองได้', 'ไอคอนและตัวน้องบนการ์ดชุดคริสต์มาส/ปีใหม่ เช่น ซานตา ตุ๊กตาหิมะ กวาง พลุ']],
  ['0.19.0', '24 ธ.ค. 2569', ['แถบบนสุดของแอปไม่เบลอตัวหนังสือแล้ว (แอปที่เพิ่มไว้หน้าโฮมของ iPhone ต้องลบไอคอนแล้วเพิ่มใหม่หนึ่งครั้ง)', 'การ์ดบัญชีร่วมที่หน้าแรกแบบใหม่: บัญชีหนี้มีแถบบอกว่าจ่ายไปแล้วเท่าไร กองกลางบอกว่าคุณใส่ไปเท่าไร เปลี่ยนสี ไอคอน และตัวเลขที่โชว์ได้ที่ฟันเฟือง เลื่อนซ้ายขวาได้เมื่อมีหลายบัญชี', 'เลือกสีแบบใหม่: ตารางสีครบทุกเฉด แถบปรับอ่อนเข้ม และปุ่มบวกสำหรับสเปกตรัมกับแถบเลื่อน', 'ช่องหมวดใช้สีตรงตามที่เลือก รวมถึงสีเข้ม', 'แถวสีเส้นของไอคอนมินิมอลเลื่อนซ้ายขวาได้แล้ว','สรุปรวมหมวดย่อยเป็นกลุ่มใหญ่ให้เอง เช่น อาหารและเครื่องดื่ม แตะเพื่อดูยอดย่อย เปลี่ยนชื่อ ไอคอน สี และหมวดในกลุ่มได้','โหมดมืดเปลี่ยนจากสีน้ำเงินเป็นสีดำ','เลือกชุดไอคอนเริ่มต้นได้ 2 แบบ: ไอคอนปกติ หรือมินิมอล เปลี่ยนได้ในตั้งค่า']],
  ['0.18.0', '24 ธ.ค. 2569', ['แก้แถบเมนูล่างลอยขึ้นมามีช่องว่างข้างล่าง ตอนเปิดหน้าที่ยังไม่มีข้อมูลบนมือถือ', 'ธีมใหม่ “ถนอมสายตา” พื้นหลังโทนกระดาษเหลืองนวลเหมือนอ่านหนังสือ', 'เลือกตำแหน่งปุ่มบวกได้ในตั้งค่า: ลอยมุมขวา หรือปุ่มใหญ่ตรงกลางเมนู', 'เป้าหมายออมแสดงที่หน้าแรก ใต้กล่องผู้ช่วย AI', 'ไอคอนมินิมอลแบบลายเส้นเกือบ 300 แบบ สลับกับแบบปัจจุบันได้ตอนเลือกไอคอนหมวด', 'ซ่อนปุ่มไมค์และปุ่มกล้องไว้ก่อน เพราะบางเครื่องใช้ไม่ได้', 'หน้าบันทึกจัดสัดส่วนใหม่: เห็นหมวดและแป้นตัวเลขในจอเดียว ตัวเลขใหญ่ขึ้น กระเป๋าเลื่อนซ้ายขวาได้เหนือแป้น', 'ช่องหมวดกรอบนอกสีอ่อน ช่องไอคอนข้างในสีสด อ่านชื่อหมวดง่ายขึ้น', 'ไอคอนมินิมอลเลือกสีเส้นได้', 'โหมดมืดสว่างขึ้น และสีช่องหมวดสดขึ้นทุกธีม', 'เลือกไอคอนหน้าชื่อบนการ์ดกระเป๋าได้ที่ฟันเฟือง หน้าบันทึกใช้ไอคอนเดียวกัน หรือไม่แสดงไอคอนก็ได้', 'ตารางเลือกสีเป็นสีสดเต็ม 100%']],
  ['0.17.0', '22 ธ.ค. 2569', ['เลือกสีได้ทุกสี ทั้งบัตรและช่องหมวด จากตารางสีแบบ iPhone สีที่ใช้ล่าสุด หรือวงล้อสี แสดงสีเต็มไม่ซีด', 'ตัวเลือกไอคอนเลื่อนดูทั้งหมดในหน้าเดียว ไม่ต้องกดแยกกลุ่ม']],
  ['0.16.2', '21 ธ.ค. 2569', ['ลบบัญชีแล้วหายไปจริง: Google Sheet ของบัญชีนั้นถูกย้ายไปถังขยะใน Drive (กู้คืนได้ภายใน 30 วัน) และบัญชีไม่กลับมาในรายชื่ออีก', 'บัญชีที่ชีตอยู่ในถังขยะของ Drive จะหายจากรายชื่อบัญชีในเครื่องอื่นด้วย', 'ชื่อบนบัตรหน้าแรกตัวใหญ่ขึ้น', 'เรียงลำดับบัตรหน้าแรกได้ ที่หน้ากระเป๋าหรือฟันเฟืองบนบัตร']],
  ['0.16.1', '21 ธ.ค. 2569', ['บัตรหน้าแรกไล่สีสวยขึ้น มีลวดลายเส้นวงโค้ง ประกายระยิบ และแสงวาบผ่านบัตร (ปิดการเคลื่อนไหวได้ตามการตั้งค่าเครื่อง)']],
  ['0.16.0', '16 ธ.ค. 2569', ['หน้าตาใหม่: หัวด้านบนกลมกลืนตามสีบัตร การ์ดบัญชีร่วมมีไอคอนและสี กล่องผู้ช่วย AI มีสีสันขึ้น', 'ตัวน้องการ์ตูนบนบัตร เลือกตัวได้ที่ฟันเฟืองบนบัตร', 'แก้กรอบบัญชีที่เลือกในหน้าบัญชีของคุณให้พอดี']],
  ['0.15.3', '16 ธ.ค. 2569', ['เปิด Google Sheet ด้วยบัญชีเดียวกับที่ใช้ในแอป ไม่ขึ้นหน้าขอสิทธิ์เข้าถึง']],
  ['0.15.2', '15 ธ.ค. 2569', ['ช่องเลือกรูปสลิปถูกสร้างตอนกดปุ่มกล้องเท่านั้น']],
  ['0.15.1', '15 ธ.ค. 2569', ['ปุ่มกล้องถ่ายหรือเลือกรูปสลิป แล้วอ่านตัวหนังสือในเครื่อง (ไทย+อังกฤษ) ใช้ได้ทุกเครื่อง ไม่ใช้ AI ไม่อัปโหลดรูป', 'ตัวอ่านสลิปโหลดครั้งแรกประมาณ 8 MB แล้วใช้ตอนไม่มีเน็ตได้', 'ตั้งค่า: เลือกธีม ตามเครื่อง สว่าง หรือมืด']],
  ['0.15.0', '15 ธ.ค. 2569', ['ปุ่มกล้องแทนปุ่ม “กรอก”: สแกนสลิปหรือใบเสร็จด้วยการสแกนข้อความของเครื่อง (ไม่ใช้ AI) แล้วแยกเป็นรายการให้', 'ใบเสร็จ: เลือกบันทึกแยกทีละรายการ หรือรวมเป็นรายการเดียว', 'พิมพ์แล้วกด Enter เพื่อกรอก']],
  ['0.14.0', '15 ธ.ค. 2569', ['ปุ่ม ⋯ มุมขวาบนย้ายไปเป็นแท็บ “ตั้งค่า” ด้านล่าง จัดเป็นกลุ่ม บัญชี การบันทึก ข้อมูล แอป', '“มีอะไรใหม่” แสดงแค่เวอร์ชันล่าสุด เวอร์ชันเก่าพับไว้', 'แก้หน้าค้างในภาษาอังกฤษและจีนตอนเปิดหน้าตั้งงบ']],
  ['0.13.4', '15 ธ.ค. 2569', ['พูด “ฝากเงิน” หรือ “ถอนเงิน” เป็นการโอนระหว่างเงินสดกับธนาคาร และหน้าตรวจทานเลือก “โอน” ได้', 'กระเป๋าที่พูดในรายการหนึ่งไม่ติดไปรายการอื่น และโน้ตไม่เหลือคำค้างอย่าง “ใน”', 'พูดเงินเป็นคำได้ เช่น “ห้าร้อย” “สองพันห้า” และรู้จักคำที่พูดบ่อยมากขึ้น', 'iPhone: กดไมค์แล้วมีลูกศรชี้ไปที่ไมค์บนคีย์บอร์ด']],
  ['0.13.3', '15 ธ.ค. 2569', ['iPhone: แตะไมค์ในแอปแล้วเปิดคีย์บอร์ดให้พูดด้วยไมค์บนคีย์บอร์ด ไม่ต้องขออนุญาตไมค์ทุกครั้ง พูดจบแล้วแอปกรอกหรือถามให้เอง']],
  ['0.13.2', '15 ธ.ค. 2569', ['เอา SlipOK ออกจากแอป สลิปยังตรวจ QR ซ้ำและให้อีกฝ่ายยืนยันเหมือนเดิม']],
  ['0.13.1', '15 ธ.ค. 2569', ['ไมค์หยุดฟังเองเมื่อพูดจบ แล้วกรอกให้ทันที', 'พูดรายรับได้ เช่น “เก็บเงินตกได้ 100” “ถูกหวย 2000” “แม่ให้ 500” และเปลี่ยนรายรับ/รายจ่ายได้ในหน้าตรวจทาน', 'ผู้ช่วยที่หน้าแรก: ไมค์แปลงเป็นข้อความก่อนถาม ตอบเร็วขึ้น กดคำถามใหม่หรือไมค์เพื่อยกเลิกคำถามเดิม']],
  ['0.13.0', '15 ธ.ค. 2569', ['บันทึกด้วยเสียงแบบออฟไลน์ ไม่ใช้ AI: เร็ว ไม่ต้องรอ', 'พูดหรือพิมพ์หลายรายการในครั้งเดียว เช่น “ข้าว 50 กาแฟ 65 เงินสด” แล้วตรวจทานก่อนบันทึกทั้งหมด', 'Gemini ใช้เฉพาะผู้ช่วยถามตอบที่หน้าแรก']],
  ['0.12.1', '15 ธ.ค. 2569', ['ไมค์: แสดงข้อความที่ Gemini ได้ยินในช่องพิมพ์ เตือนเมื่อไมค์ไม่ได้รับเสียง และแก้การอัดเสียงบน iPhone']],
  ['0.12.0', '15 ธ.ค. 2569', ['พูดใส่ไมค์แล้วแปลงเป็นข้อความในเครื่องก่อน เห็นข้อความที่พูด แล้วจึงส่งข้อความให้ Gemini วิเคราะห์ (ถ้าเครื่องแปลงเองไม่ได้ จะส่งเสียงไปแทน)']],
  ['0.11.1', '15 ธ.ค. 2569', ['Gemini คนใช้เยอะ (503): ลองใหม่ให้เอง แล้วสลับไปใช้รุ่นอื่นอัตโนมัติ']],
  ['0.11.0', '15 ธ.ค. 2569', ['ถามผู้ช่วย AI (Gemini) ที่หน้าแรก: กดคำถามแนะนำแล้วตอบเลย หรือพิมพ์/พูดถามเอง', 'แก้ Gemini ฟังเสียงไม่ได้บน iPhone (แปลงเสียงเป็น WAV ก่อนส่ง) และแสดงสาเหตุเมื่อใช้ไม่ได้']],
  ['0.10.3', '15 ธ.ค. 2569', ['หลายบัญชี Google: ตอนเข้าสู่ระบบแตะเลือกบัญชีที่เคยใช้ในเครื่องนี้ หรือใช้บัญชีอื่น และเอาบัญชีออกจากรายการได้']],
  ['0.10.2', '15 ธ.ค. 2569', ['ส่งฟีดแบ็กในแอปได้แล้ว: เมนูตั้งค่า → ส่งฟีดแบ็ก / แจ้งปัญหา', 'แอปจำอีเมล Google ที่เคยใช้ ล็อกอินครั้งต่อไปไม่ต้องพิมพ์อีเมลใหม่']],
  ['0.10.1', '15 ธ.ค. 2569', ['หน้าแนะนำแอป นโยบายความเป็นส่วนตัว และข้อกำหนดการใช้งาน 3 ภาษา ดูได้จากเมนูตั้งค่า']],
  ['0.10.0', '15 ธ.ค. 2569', ['ไมค์ในแอป: แตะครั้งเดียวเริ่มฟัง แตะอีกครั้งหยุด (เดิมต้องกดค้าง ซึ่งใช้บน iPhone ไม่ได้)', 'ถ้าไมค์ใช้ไม่ได้ จะบอกสาเหตุและวิธีแก้ เช่น ยังไม่อนุญาตไมค์ หรือให้ใช้ไมค์บนคีย์บอร์ด', 'แอปมี 3 ภาษา ไทย อังกฤษ จีน เลือกตามภาษาของเครื่อง เปลี่ยนได้ในเมนูตั้งค่า', 'บันทึกด่วนเข้าใจคำไทย อังกฤษ จีน ปนกันได้']],
  ['0.9.0', '15 ธ.ค. 2569', ['หน้าแรกเลื่อนดูทีละกระเป๋า (ปัดซ้ายขวา หรือลูกศรบนคอม) พร้อมจุดบอกตำแหน่ง', 'ลบกระเป๋าได้ และปิด/ออกจากบัญชีร่วมได้', 'หลายบัญชี: สร้างบัญชีใหม่แยกข้อมูลกันหมด สลับได้ที่มุมขวาบนหน้าแรก', 'สร้างบัญชีร่วมง่ายขึ้น: ตั้งชื่อเอง แล้วเลือก หนี้ หรือ เก็บเงินรวม', 'ปุ่มกลับใหญ่ขึ้น หน้าต่างเลื่อนได้บนมือถือ', 'บันทึกด่วน: พิมพ์หรือพูดเป็นประโยค เช่น “ข้าวมันไก่ 50 เงินสด” แอปกรอกให้ (ใช้ได้ไม่ต้องมีเน็ต) หรือใช้ Gemini ด้วย key ของตัวเอง', 'เลือกวันและเวลาของรายการได้', 'ฟันเฟืองบนการ์ดกระเป๋า: เปลี่ยนสี ข้อความ และตัวเลขที่จะโชว์', 'ส่งฟีดแบ็กในแอปได้เลย พิมพ์แล้วกดส่ง']],
  ['0.8.1', '15 ธ.ค. 2569', ['แอปอัปเดตเป็นเวอร์ชันใหม่ให้เองเมื่อเปิดแอป ไม่ต้องปิดเปิดหลายรอบ']],
  ['0.8.0', '15 ธ.ค. 2569', ['หน้าแรกใหม่: ดูยอดเดือนนี้และรายการล่าสุด กดปุ่ม + มุมขวาล่างเพื่อบันทึก', 'บัญชีร่วมแบบ “ต้องแนบสลิปเท่านั้น” ยอดเปลี่ยนได้เฉพาะรายการที่มีสลิปและอีกฝ่ายยืนยัน', 'ใส่ SlipOK ของตัวเองเพื่อตรวจสลิปกับธนาคารได้ (ไม่บังคับ)']],
  ['0.7.0', '15 ธ.ค. 2569', ['สำรองข้อมูลลง Google Drive อัตโนมัติวันละครั้ง และกดสำรองเองได้ เก็บ 30 ชุดล่าสุด', 'กู้คืนข้อมูลสำรอง เลือกได้ว่าจะกู้ข้อมูลส่วนตัวหรือบัญชีร่วมใบไหน', 'บัญชีร่วมมีแท็บ “บันทึก” จดว่าใครทำอะไรเมื่อไรอัตโนมัติ', 'ปุ่มส่งฟีดแบ็ก และเลขเวอร์ชัน']],
  ['0.6.0', '15 ธ.ค. 2569', ['ชวนเข้าบัญชีร่วมด้วยลิงก์ QR code หรืออีเมล', 'จุดแดงแจ้งเตือนในแอปเมื่อมีรายการหรือแชทใหม่', 'ไอคอน 3D สวยขึ้น แยกกลุ่ม และแก้/ลบหมวดได้']],
  ['0.5.0', '15 ธ.ค. 2569', ['หน้าตาใหม่ เปิดแอปมาบันทึกได้เลย', 'แป้นตัวเลขในแอป ไทม์ไลน์รายวัน กราฟสรุป', 'ตรวจสลิปซ้ำจาก QR']],
  ['0.4.0', '15 ธ.ค. 2569', ['งบประมาณรายหมวด', 'ปฏิทินในหน้าประวัติ', 'เป้าหมายออม']],
  ['0.3.0', '15 ธ.ค. 2569', ['บัญชีร่วม: หนี้สิน และกองกลาง/ครอบครัว พร้อมสลิปและแชท']],
  ['0.2.0', '15 ธ.ค. 2569', ['รายการประจำและรายการล่วงหน้า', 'ส่งออก Excel และ PDF']],
  ['0.1.0', '14 ธ.ค. 2569', ['บันทึกรายรับรายจ่าย ซิงค์ Google Sheet ใช้ตอนไม่มีเน็ตได้', 'หลายกระเป๋า โอนระหว่างกระเป๋า สรุปรายเดือน']]
];
function changelogDialog(){
  const ver = ([v, d, items]) => `<h4>เวอร์ชัน ${esc(v)} <small>${esc(d)}</small></h4><ul>${items.map(x => '<li>' + esc(x) + '</li>').join('')}</ul>`;
  const [cur, ...old] = CHANGELOG;
  dialog(`<h3>มีอะไรใหม่</h3><div class="chlog">${ver(cur)}${old.length ? `<details class="chold"><summary>เวอร์ชันก่อนหน้า <small>(${old.length})</small></summary>${old.map(ver).join('')}</details>` : ''}</div>
    <div class="dact"><button class="btn" value="close">ปิด</button></div>`, () => {});
}
// ฟีดแบ็กส่งเข้า Google Form ของเจ้าของแอปเบื้องหลัง ไม่ต้องออกจากแอป
// CFG.FEEDBACK_URL = ลิงก์ “กรอกข้อมูลล่วงหน้า” ของฟอร์ม โดยกรอกช่องข้อความว่า MSG และช่องเวอร์ชันว่า VER
function feedbackForm(){
  const u = s(CFG.FEEDBACK_URL); if (!u) return null;
  try {
    const url = new URL(u), msg = [...url.searchParams].find(([k, v]) => /^entry\.\d+$/.test(k) && v === 'MSG');
    if (!msg) return null;
    const ver = [...url.searchParams].find(([k, v]) => /^entry\.\d+$/.test(k) && v === 'VER');
    return { action: url.origin + url.pathname.replace(/\/(viewform|formResponse)$/, '') + '/formResponse', msg: msg[0], ver: ver && ver[0] };
  } catch { return null; }
}
function feedbackDialog(){
  const fm = feedbackForm(); if (!fm) return;
  const info = 'v' + APP_VERSION + ' · ' + I18.LANG + ' · ' + (navigator.userAgent.match(/\(([^)]+)\)/) || ['', ''])[1];
  dialog(`<h3>ส่งฟีดแบ็ก / แจ้งปัญหา</h3>
    <label><span>อยากบอกอะไรเรา</span><textarea name="msg" rows="5" required maxlength="3000" placeholder="เช่น เจอปัญหาตรงไหน หรืออยากได้ฟีเจอร์อะไร"></textarea></label>
    <p class="small muted">ส่งแบบไม่ระบุชื่อ แนบเลขเวอร์ชันและรุ่นเครื่องไปด้วยเพื่อช่วยแก้ปัญหา (${esc(info)})</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">ส่ง</button></div>`, async (v, f) => {
    if (v !== 'ok') return; const msg = f.msg.value.trim(); if (!msg) return;
    if (!navigator.onLine) { toast('ต้องต่อเน็ตก่อนส่งฟีดแบ็ก', true); return; }
    const body = new URLSearchParams(); if (fm.ver) { body.set(fm.msg, msg); body.set(fm.ver, info); } else body.set(fm.msg, msg + '\n\n— ' + info); // ฟอร์มไม่มีช่องเวอร์ชัน ต่อท้ายข้อความแทน
    try { await fetch(fm.action, { method: 'POST', mode: 'no-cors', body }); toast('ส่งแล้ว ขอบคุณมากครับ'); }
    catch { toast('ส่งไม่สำเร็จ ลองใหม่อีกครั้ง', true); }
  });
}
async function checkNewVersion(){
  const seen = s(await kv.get('seenVersion'));
  await kv.set('seenVersion', APP_VERSION);
  if (seen && seen !== APP_VERSION) setTimeout(() => toast('อัปเดตเป็นเวอร์ชัน ' + APP_VERSION + ' แล้ว ดูมีอะไรใหม่ได้ในเมนูตั้งค่า'), 800);
}
/* ---------- สลับ/สร้างบัญชี ---------- */
async function bookDialog(){
  // เครื่องใหม่: ดึงรายชื่อบัญชีที่เคยสร้างจาก Drive
  if (S.mode === 'google' && auth.token() && navigator.onLine) {
    try {
      const q = encodeURIComponent("appProperties has { key='rairub' and value='book' } and trashed=false");
      const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id,appProperties)&spaces=drive');
      const l = books(); let ch = false;
      (f.files || []).forEach(x => { const a = x.appProperties || {}; if (a.book && !l.some(b => b.id === a.book)) { l.push({ id: a.book, name: a.bookName || 'บัญชี' }); ch = true; } });
      // บัญชีที่ชีตอยู่ในถังขยะของ Drive (ลบจากเครื่องอื่น หรือลบชีตเองใน Drive): เอาออกจากรายชื่อ ข้อมูลในเครื่องยังเก็บไว้ ถ้ากู้ชีตคืนบัญชีจะกลับมา
      const live = new Set((f.files || []).map(x => (x.appProperties || {}).book).filter(Boolean)), cur0 = curBookId();
      try {
        const qt = encodeURIComponent("appProperties has { key='rairub' and value='book' } and trashed=true");
        const t = await api(DRIVE_API + '?q=' + qt + '&fields=files(id,appProperties)&spaces=drive');
        const gone = new Set((t.files || []).map(x => (x.appProperties || {}).book).filter(id => id && id !== 'main' && id !== cur0 && !live.has(id)));
        if (gone.size) { const n = l.length; for (let i = l.length - 1; i >= 0; i--) if (gone.has(l[i].id)) l.splice(i, 1); if (l.length !== n) ch = true; }
      } catch (e) { console.error(e); }
      if (ch) saveBooks(l);
    } catch (e) { console.error(e); }
  }
  const l = books(), cur = curBookId();
  dialog(`<h3>บัญชีของคุณ</h3>
    <p>แต่ละบัญชีแยกกันหมด ทั้งรายการ กระเป๋า หมวด และ Google Sheet</p>
    <div class="bklist">${l.map(b => `<button class="bk${b.id === cur ? ' on' : ''}" value="b:${esc(b.id)}"><b>${esc(b.name)}${b.id === cur ? ' ✓' : ''}</b><small>${b.id === cur ? 'กำลังใช้อยู่' : 'แตะเพื่อสลับ'}</small></button>`).join('')}</div>
    <button class="btn primary wide" value="new">+ บัญชีใหม่</button>
    ${l.length > 1 ? '<button class="btn ghost wide" value="manage">เปลี่ยนชื่อ / ลบบัญชี</button>' : '<button class="btn ghost wide" value="manage">เปลี่ยนชื่อบัญชี</button>'}
    <div class="dact"><button class="btn" value="close">ปิด</button></div>`, v => {
    if (v === 'new') return newBookDialog();
    if (v === 'manage') return manageBooksDialog();
    if (v && v.startsWith('b:') && v.slice(2) !== cur) switchBook(v.slice(2));
  });
}
function newBookDialog(){
  dialog(`<h3>บัญชีใหม่</h3><p>เริ่มใหม่หมด มีกระเป๋าและหมวดเริ่มต้นให้ ${S.mode === 'google' ? 'และสร้าง Google Sheet แยกให้อีกไฟล์' : ''}</p>
    <label><span>ชื่อบัญชี</span><input name="name" required maxlength="30" placeholder="เช่น ร้านค้า, ครอบครัว, ทริปญี่ปุ่น"></label>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">สร้าง</button></div>`, (v, f) => {
    if (v !== 'ok') return; const name = f.name.value.trim(); if (!name) return;
    const id = uid().slice(0, 12).replace(/[^\w]/g, ''); const l = books(); l.push({ id, name }); saveBooks(l); switchBook(id);
  });
}
function manageBooksDialog(){
  const l = books(), cur = curBookId(), g = S.mode === 'google';
  dialog(`<h3>เปลี่ยนชื่อ / ลบบัญชี</h3>
    ${l.map(b => `<label><span>${b.id === cur ? 'บัญชีที่ใช้อยู่' : 'บัญชี'}</span><div class="linkrow"><input name="n_${esc(b.id)}" value="${esc(b.name)}" maxlength="30">${b.id !== 'main' && b.id !== cur ? `<button class="btn danger" value="del:${esc(b.id)}" formnovalidate>ลบ</button>` : ''}</div></label>`).join('')}
    <p class="small muted">${g ? 'ลบบัญชีจะลบข้อมูลในแอป และย้าย Google Sheet ของบัญชีนั้นไปถังขยะใน Google Drive (กู้คืนได้ภายใน 30 วัน)' : 'ลบบัญชีจะลบข้อมูลของบัญชีนั้นในเครื่องนี้'} บัญชีหลักและบัญชีที่ใช้อยู่ลบไม่ได้</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">บันทึกชื่อ</button></div>`, (v, f) => {
    if (v && v.startsWith('del:')) { const id = v.slice(4), b = l.find(x => x.id === id); if (!b) return;
      return dialog(`<h3>ลบบัญชี “${esc(b.name)}”?</h3><p>รายการ กระเป๋า และหมวดของบัญชีนี้จะถูกลบจากแอป${g ? ' และ Google Sheet ของบัญชีนี้จะถูกย้ายไปถังขยะใน Google Drive (กู้คืนได้ภายใน 30 วัน)' : ''}</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, v2 => {
        if (v2 === 'yes') deleteBook(id); }); }
    if (v !== 'ok') return;
    saveBooks(l.map(b => ({ ...b, name: (f['n_' + b.id] && f['n_' + b.id].value.trim()) || b.name }))); renderHome(); toast('บันทึกแล้ว');
  });
}
// ลบบัญชี: โหมด Google ย้ายชีตของบัญชีไปถังขยะก่อน (ถ้าไม่ทำ บัญชีจะถูกดึงกลับมาจาก Drive) แล้วจึงลบข้อมูลในเครื่อง
async function deleteBook(id){
  if (!id || id === 'main' || id === curBookId()) return;
  if (S.mode === 'google') {
    if (!navigator.onLine) { toast('ต้องต่อเน็ตเพื่อลบ Google Sheet ของบัญชีนี้ด้วย ลองใหม่ตอนออนไลน์', true); return; }
    if (!auth.token()) { toast('ต้องเข้าสู่ระบบ Google ใหม่ก่อน แล้วลองลบอีกครั้ง', true); return; }
    toast('กำลังลบ…');
    try { await trashBookSheets(id); }
    catch (e) { console.error(e); toast('ลบ Google Sheet ไม่สำเร็จ บัญชียังอยู่ ลองใหม่อีกครั้ง', true); return; }
  }
  saveBooks(books().filter(x => x.id !== id));
  try { indexedDB.deleteDatabase(dbName(id)); } catch {}
  try { localStorage.removeItem('qlearn:' + id); Object.keys(localStorage).filter(k => k.startsWith('card:' + id + ':')).forEach(k => localStorage.removeItem(k)); } catch {}
  renderHome(); toast('ลบบัญชีแล้ว');
}
async function trashBookSheets(id){
  if (!/^\w+$/.test(id)) return 0;
  const q = encodeURIComponent("appProperties has { key='book' and value='" + id + "' } and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id)&spaces=drive');
  for (const x of f.files || []) await api(DRIVE_API + '/' + encodeURIComponent(x.id) + '?fields=id', { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
  return (f.files || []).length;
}
async function switchBook(id){
  // บัญชีใหม่ใช้ Google เดียวกัน: เตรียมสถานะล็อกอินในฐานข้อมูลของบัญชีนั้นก่อนโหลดใหม่
  if (S.mode === 'google') await new Promise(res => { const r = indexedDB.open(dbName(id), 4);
    r.onupgradeneeded = () => { const d = r.result; const has = n => d.objectStoreNames.contains(n);
      if (!has('kv')) d.createObjectStore('kv'); ['tx','cats','wallets','rec','shared','sh','goals'].forEach(n => { if (!has(n)) d.createObjectStore(n,{keyPath:'id'}); });
      if (!has('queue')) d.createObjectStore('queue',{keyPath:'seq',autoIncrement:true}); };
    r.onsuccess = () => { const d = r.result; const t = d.transaction('kv', 'readwrite'); const st = t.objectStore('kv');
      st.get('mode').onsuccess = e => { if (!e.target.result) { st.put('google', 'mode'); st.put(S.email, 'email'); } };
      t.oncomplete = () => { d.close(); res(); }; t.onerror = () => { d.close(); res(); }; };
    r.onerror = () => res(); });
  localStorage.setItem('book', id); localStorage.removeItem('homeWal'); location.reload();
}
// ลิงก์เปิดชีต: ระบุบัญชี Google ที่ใช้ในแอป (authuser) ถ้าเบราว์เซอร์ล็อกอินไว้หลายบัญชี Google จะเปิดด้วยบัญชีที่ถูก ไม่ขึ้นหน้าขอสิทธิ์
const sheetUrl = id => 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) + '/edit' + (S.email ? '?authuser=' + encodeURIComponent(S.email) : '');
// หน้าตั้งค่า (แท็บล่างสุด) รวมทุกอย่างที่เคยอยู่ในเมนู ⋯ จัดเป็นกลุ่ม
const SET_IC = { icons: '🎨', theme: '🌓', snow: '❄️', nav: '➕', sync: '🔄', sheet: '📄', book: '📚', cats: '🏷️', budget: '🎯', budgetY: '📆', groups: '🗂️', wallets: '👛', rec: '🔁', gemini: '✨', backup: '☁️', restore: '⏪', auto: '🗓️', export: '📤', lang: '🌐', notif: '🔔', news: '🆕', feedback: '💬', about: 'ℹ️', privacy: '🔒', terms: '📜' };
const setRow = (k, label, val) => `<button type="button" class="srow" data-set="${k}"><span class="sic">${SET_IC[k] || ''}</span><span class="slab">${label}</span>${val ? `<span class="sval">${val}</span>` : ''}<span class="schev">›</span></button>`;
const setLink = (k, label, href) => `<a class="srow" href="${esc(href)}" target="_blank" rel="noopener"><span class="sic">${SET_IC[k]}</span><span class="slab">${label}</span><span class="schev">↗</span></a>`;
async function renderSettings(){
  const el = $('setBody'); if (!el) return;
  const g = S.mode === 'google';
  const bkLast = s(await kv.get('lastBackup')), bkAuto = (await kv.get('autoBackup')) !== false;
  const url = S.sheetId ? sheetUrl(S.sheetId) : '';
  const last = S.lastSync ? new Date(S.lastSync).toLocaleString(I18.locale, { dateStyle: 'short', timeStyle: 'short' }) : '';
  const bk = curBook(), bookName = bk ? bk.name : '';
  el.innerHTML = `
    <div class="sprof">${g
      ? `<span class="av">${esc((S.email || '?')[0].toUpperCase())}</span><div><b>${esc(S.email || '-')}</b><small>${S.queue.length ? 'รอซิงค์ ' + S.queue.length + ' รายการ' : last ? 'ซิงค์ล่าสุด ' + esc(last) : ''}</small></div>`
      : `<span class="av">?</span><div><b>ยังไม่ได้เข้าสู่ระบบ</b><small>ข้อมูลอยู่ในเครื่องนี้เท่านั้น</small></div><button type="button" class="btn primary" data-set="signin">เข้าสู่ระบบ</button>`}</div>
    ${g ? `<h4 class="shead">บัญชี</h4><div class="sgroup">
      ${setRow('sync', 'ซิงค์ตอนนี้')}
      ${setRow('book', 'สมุดบัญชี', esc(bookName))}
      ${url ? setLink('sheet', 'เปิด Google Sheet', url) : ''}</div>` : ''}
    <h4 class="shead">กระเป๋าและรายการ</h4><div class="sgroup">
      ${setRow('wallets', 'จัดการกระเป๋า', walletList().length + ' ใบ')}
      ${setRow('rec', 'ต้องจ่าย (รายการประจำ ผ่อน หนี้สิน)', recNote())}</div>
    <h4 class="shead">หมวดหมู่และงบ</h4><div class="sgroup">
      ${setRow('cats', 'หมวดหมู่')}
      ${setRow('groups', 'จัดกลุ่มในหน้าสรุป', groupKeys().length + groupKeys(T_INC).length + ' กลุ่ม')}
      ${setRow('budget', 'งบประมาณรายเดือน')}
      ${setRow('budgetY', 'งบประมาณรายปี')}
      ${setRow('icons', 'ชุดไอคอนหมวด', iconPreset() === 'li' ? 'มินิมอล' : 'ไอคอนปกติ')}</div>
    <h4 class="shead">หน้าจอและภาษา</h4><div class="sgroup">
      <label class="srow"><span class="sic">${SET_IC.theme}</span><span class="slab">ธีม</span><select id="themeSel">${[['', 'ตามเครื่อง'], ['light', 'สว่าง'], ['sepia', 'ถนอมสายตา'], ['dark', 'มืด']].map(([k, v]) => `<option value="${k}"${k === (localStorage.getItem('theme') || '') ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="srow"><span class="sic">${SET_IC.lang}</span><span class="slab">ภาษา</span><select id="langSel">${Object.entries(I18.LANGS).map(([k, v]) => `<option value="${k}"${k === I18.LANG ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="srow"><span class="sic">${SET_IC.snow}</span><span class="slab">หิมะตก</span><select id="snowSel">${[['', 'เฉพาะหน้าหนาว (พ.ย.–ก.พ.)'], ['on', 'เปิดตลอด'], ['off', 'ปิดหิมะ']].map(([k, v]) => `<option value="${k}"${k === Snow.mode() ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="srow snav"><span class="sic">${SET_IC.nav}</span><span class="slab">ตำแหน่งปุ่มบวก</span></div>
      <div class="navpick" id="navPick" role="group" aria-label="ตำแหน่งปุ่มบวก">${[['float', 'ลอยมุมขวา', 6], ['center', 'ใหญ่ตรงกลาง', 4]].map(([k, n, m]) => `<button type="button" data-nav="${k}" class="${(k === 'center') === navCenter() ? 'on' : ''}" aria-pressed="${(k === 'center') === navCenter()}"><span class="npv ${k}"><b>+</b>${'<i></i>'.repeat(m)}</span>${n}</button>`).join('')}</div></div>
    <h4 class="shead">ตัวช่วย</h4><div class="sgroup">
      ${setRow('gemini', 'ผู้ช่วย AI (Gemini)', geminiOn() ? 'เปิดอยู่' : 'ไม่บังคับ')}
      ${'Notification' in window && Notification.permission !== 'granted' && g ? setRow('notif', 'เปิดแจ้งเตือนบนเครื่อง') : ''}</div>
    <h4 class="shead">ข้อมูลและการสำรอง</h4><div class="sgroup">
      ${setRow('export', 'ส่งออก Excel / PDF')}
      ${g ? `${setRow('backup', 'สำรองข้อมูลตอนนี้', bkLast ? esc(bkLast) : '')}
      ${setRow('restore', 'กู้คืนข้อมูลสำรอง')}
      <label class="srow"><span class="sic">${SET_IC.auto}</span><span class="slab">สำรองอัตโนมัติวันละครั้ง</span><input type="checkbox" class="sw" id="autoBk" ${bkAuto ? 'checked' : ''}></label>` : ''}</div>
    <h4 class="shead">เกี่ยวกับและช่วยเหลือ</h4><div class="sgroup">
      ${setRow('news', 'มีอะไรใหม่', APP_VERSION)}
      ${feedbackForm() ? setRow('feedback', 'ส่งฟีดแบ็ก / แจ้งปัญหา') : ''}
      ${setLink('about', 'เกี่ยวกับแอป', 'about.html?lang=' + I18.LANG)}
      ${setLink('privacy', 'นโยบายความเป็นส่วนตัว', 'privacy.html?lang=' + I18.LANG)}
      ${setLink('terms', 'ข้อกำหนดการใช้งาน', 'terms.html?lang=' + I18.LANG)}</div>
    <div class="sgroup"><button type="button" class="srow sdanger" data-set="signout"><span class="slab">${g ? 'ออกจากระบบ' : 'ล้างข้อมูลในเครื่องนี้'}</span></button></div>
    <p class="sver">เวอร์ชัน ${APP_VERSION} <span class="beta">${APP_STAGE}</span></p>`;
  const ab = $('autoBk'); if (ab) ab.onchange = () => { kv.set('autoBackup', ab.checked); toast(ab.checked ? 'เปิดสำรองอัตโนมัติแล้ว' : 'ปิดสำรองอัตโนมัติแล้ว'); };
  const th = $('themeSel'); if (th) th.onchange = () => { const v = th.value; if (v) localStorage.setItem('theme', v); else localStorage.removeItem('theme'); applyTheme(v); };
  const sn = $('snowSel'); if (sn) sn.onchange = () => Snow.set(sn.value);
  $('navPick').onclick = e => { const b = e.target.closest('[data-nav]'); if (!b) return; localStorage.setItem('navMode', b.dataset.nav); applyNav(); S.homeAdd = false; renderHome(); showView('settings'); };
  const ls = $('langSel'); if (ls) ls.onchange = () => { sessionStorage.setItem('reopen', 'settings'); I18.setLang(ls.value); }; // เปลี่ยนภาษาแล้วกลับมาหน้าตั้งค่าเดิม
}
function settingsAction(v){
  if (v === 'news') changelogDialog();
  if (v === 'feedback') feedbackDialog();
  if (v === 'gemini') geminiDialog();
  if (v === 'wallets' || v === 'rec') { showView(v, 'settings'); renderAll(); window.scrollTo(0,0); }
  if (v === 'cats') manageCatsDialog();
  if (v === 'icons') iconPresetDialog(false);
  if (v === 'budget') budgetDialog();
  if (v === 'budgetY') budgetDialog(true);
  if (v === 'groups') groupsDialog();
  if (v === 'export') exportDialog();
  if (v === 'book') bookDialog();
  if (v === 'sync') { scheduleSync(0); toast('กำลังซิงค์…'); }
  if (v === 'backup') backupNow();
  if (v === 'restore') restoreDialog();
  if (v === 'notif') Notification.requestPermission().then(p => { toast(p === 'granted' ? 'เปิดแจ้งเตือนแล้ว จะเด้งเตือนเมื่อแอปเปิดอยู่' : 'ไม่ได้อนุญาตการแจ้งเตือน'); renderSettings(); });
  if (v === 'signin') startGoogle();
  if (v === 'signout') signOut();
}
function signOut(){
  const n = S.queue.length;
  dialog(`<h3>${S.mode === 'demo' ? 'ล้างข้อมูลในเครื่องนี้?' : 'ออกจากระบบ?'}</h3>
    <p>${n ? `<b class="exp">มี ${n} รายการยังไม่ได้ซิงค์ จะหายไปถ้าออกตอนนี้</b><br>` : ''}ข้อมูลในเครื่องนี้จะถูกล้าง ${S.mode === 'google' ? 'ข้อมูลใน Google Sheet ยังอยู่ครบ' : ''}</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ออก</button></div>`, async v => {
    if (v !== 'yes') return;
    auth.clear(); await idb.clearAll(); location.reload();
  });
}
// บัญชี Google ที่เคยเข้าสู่ระบบในเครื่องนี้ (เก็บแค่อีเมล ไว้ให้แตะเลือกตอนล็อกอิน)
function knownEmails(){
  let a = []; try { a = JSON.parse(localStorage.getItem('emails') || '[]'); } catch {}
  const old = localStorage.getItem('lastEmail'); if (old) { if (!a.includes(old)) a.unshift(old); localStorage.removeItem('lastEmail'); localStorage.setItem('emails', JSON.stringify(a)); }
  return a.filter(Boolean);
}
function rememberEmail(e){ const a = knownEmails().filter(x => x !== e); a.unshift(e); localStorage.setItem('emails', JSON.stringify(a.slice(0, 10))); }
function forgetEmail(e){ localStorage.setItem('emails', JSON.stringify(knownEmails().filter(x => x !== e))); }
function accountDialog(){
  const list = knownEmails();
  dialog(`<h3>เลือกบัญชี Google</h3>
    <div class="accts">${list.map(e => `<div class="acct"><button class="mi" value="use:${esc(e)}"><span class="av">${esc(e[0].toUpperCase())}</span><span>${esc(e)}</span></button><button type="button" class="x" data-forget="${esc(e)}" aria-label="เอาออกจากรายการ">×</button></div>`).join('')}
    <button class="mi" value="other"><span class="av">+</span><span>ใช้บัญชีอื่น</span></button></div>
    <p class="small muted">รายชื่อนี้เก็บในเครื่องนี้เท่านั้น กด × เพื่อเอาออก</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button></div>`, v => {
    if (v && v.startsWith('use:')) startGoogle(true, v.slice(4));
    else if (v === 'other') startGoogle(true, '', true);
  });
  $('dlgForm').querySelectorAll('[data-forget]').forEach(b => b.onclick = () => { forgetEmail(b.dataset.forget); const d = $('dlg'); dlgCb = null; d.close(); if (knownEmails().length) accountDialog(); });
}
async function startGoogle(ok, hint, choose){
  if (!CFG.GOOGLE_CLIENT_ID) { toast('ยังไม่ได้ตั้งค่า Google Client ID'); return; }
  // เคยมีบัญชีในเครื่องนี้: ให้แตะเลือก
  if (!ok && knownEmails().length) { accountDialog(); return; }
  // แอปบนหน้าโฮม: บอกก่อนว่าครั้งแรกต้องพิมพ์อีเมลเอง (ไม่มีรายชื่อบัญชีจากเบราว์เซอร์)
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (!ok && standalone) {
    dialog(`<h3>เข้าสู่ระบบด้วย Google</h3>
      <p>แอปที่เพิ่มไว้หน้าโฮมจะแยกการล็อกอินจากเบราว์เซอร์ จึงต้องใส่อีเมลและรหัสผ่าน Google ครั้งแรกครั้งเดียว (iPhone เติมรหัสผ่านที่บันทึกไว้ให้ได้) หลังจากนั้นแอปจะจำไว้</p>
      <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn primary" value="ok">ไปต่อ</button></div>`, v => { if (v === 'ok') startGoogle(true); });
    return;
  }
  if (S.mode === 'demo') await kv.set('carry', 1); // ย้ายรายการที่บันทึกก่อนล็อกอินขึ้นชีตหลังล็อกอินเสร็จ
  await kv.set('mode', 'google');
  auth.login(false, { hint, choose });
}

/* ---------- ผูกเหตุการณ์ ---------- */
function bind(){
  $('btnGoogle').onclick = () => startGoogle();
  $('pwaNote').hidden = !((matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) && !knownEmails().length);
  $('btnDemo').onclick = enterLocal;
  $('keys').onclick = e => { const b = e.target.closest('[data-k]'); if (b) pressKey(b.dataset.k); };
  $('amount').addEventListener('input', updateAmt);
  $('quickForm').onsubmit = e => { e.preventDefault(); runQuick(); };
  $('btnMic').onclick = micToggle; $('btnMic').hidden = !SHOW_MIC;
  $('btnScan').onclick = scanStart; $('btnScan').hidden = !SHOW_SCAN;
  localStorage.removeItem('quickOpen'); // ช่องพิมพ์ด่วนซ่อนไว้ ไม่มีปุ่มเปิดแล้ว (0.28.2)
  applyNav();
  // ช่องบันทึกด่วนเป็นหลายบรรทัด (รับข้อความสแกนได้) กด Enter = กรอก, Shift+Enter = ขึ้นบรรทัดใหม่
  const qa = $('quick'), qGrow = () => { qa.style.height = 'auto'; qa.style.height = Math.min(qa.scrollHeight, 160) + 'px'; };
  qa.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runQuick(); } });
  qa.addEventListener('input', qGrow);
  $('dateBtn').onclick = () => dateTimeDialog($('date').value || today(), $('time').value || nowStamp().slice(11, 16), (d, t) => { $('date').value = d; $('time').value = t; renderEntry(); });
  $('fromGrid').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.wallet = b.dataset.w; renderEntry(); };
  $('netChart').addEventListener('click', netPick); // แตะหรือคลิกเท่านั้น เพราะรายกระเป๋าด้านล่างเปลี่ยนตาม
  $('btnWalBack').onclick = () => keepSpot(() => netRead(netPos.def));
  $('growChart').addEventListener('pointermove', growPick); $('growChart').addEventListener('click', growPick);
  document.addEventListener('keydown', e => { if (S.view !== 'entry' || e.target.matches('input,textarea,select') || $('dlg').open || e.metaKey || e.ctrlKey) return;
    const k = e.key === 'Backspace' ? 'back' : e.key; if (/^[\d.+\-]$/.test(k) || k === 'back') { e.preventDefault(); pressKey(k); } else if (e.key === 'Enter') saveEntry(); });
  $('typeSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; if ((isMove(S.type) ? T_TRF : S.type) !== b.dataset.type) { S.type = b.dataset.type; S.cat = ''; } renderEntry(); };
  let lpT = null, lpDone = false;
  $('cats').addEventListener('pointerdown', e => { const b = e.target.closest('[data-cat]'); lpDone = false; clearTimeout(lpT); if (!b) return;
    lpT = setTimeout(() => { lpDone = true; const c = catOf(b.dataset.cat, S.type); if (c) editCatDialog(c.id); }, 550); });
  ['pointerup','pointerleave','pointercancel'].forEach(ev => $('cats').addEventListener(ev, () => clearTimeout(lpT)));
  $('cats').addEventListener('contextmenu', e => { if (e.target.closest('[data-cat]')) e.preventDefault(); });
  $('cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (lpDone) { lpDone = false; return; } if (b.dataset.addcat) return addCatDialog(); if (b.dataset.mcat) return manageCatsDialog(); S.cat = b.dataset.cat; renderEntry(); };
  $('walletChips').addEventListener('wheel', e => { const b = $('walletChips'); if (b.scrollWidth <= b.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; e.preventDefault(); b.scrollLeft += e.deltaY; }, { passive: false }); // คอม: หมุนล้อเมาส์เพื่อเลื่อน
  $('walletChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.wallet = b.dataset.w; renderEntry(); };
  $('toWalletChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.neww) return addWalletDialog(true); S.toWallet = b.dataset.tw; renderEntry(); };
  $('trfSeg').onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.trf === S.type) return; S.type = b.dataset.trf; if (S.type === T_BACK && !(loans(S.editing).get(S.person) || { left: 0 }).left) S.person = ''; renderEntry(); };
  $('person').addEventListener('input', () => { S.person = $('person').value; renderEntry(); });
  $('person').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('person').blur(); } });
  $('personChips').onclick = e => { const b = e.target.closest('[data-person]'); if (!b) return; S.person = b.dataset.person; renderEntry(); };
  $('btnSave').onclick = saveEntry;
  $('amount').addEventListener('keydown', e => { if (e.key === 'Enter') saveEntry(); });
  $('btnCancelEdit').onclick = () => { resetForm(); renderEntry(); };
  $('btnDelete').onclick = () => { const id = S.editing; if (!id) return; const t = S.tx.get(id), short = loanShort(t); if (short) return toast(short, true);
    dialog(`<h3>ลบรายการนี้?</h3><p>${esc(isLoan(t.type) ? t.type + ' ' + t.cat : t.cat || t.type)} ${esc(baht(t.amount))} · ${esc(dayLabel(t.date))}</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, v => { if (v === 'yes') deleteTx(id); }); };
  $('fab').onclick = $('tabAdd').onclick = () => { if (S.view === 'entry' && !S.editing) return; resetForm(); const hw = S.wallets.get(S.homeWal); if (hw && S.view === 'home' && !WIDE.matches) S.wallet = hw.name; openEntry(); renderEntry(); };
  let carT = null; $('homeCar').addEventListener('scroll', () => { clearTimeout(carT); carT = setTimeout(homeScrolled, 120); }, { passive: true });
  $('carPrev').onclick = () => homeGo(homePos() - 1);
  $('carNext').onclick = () => homeGo(homePos() + 1);
  $('homeDots').onclick = e => { const d = e.target.closest('[data-hw]'); if (d) homeGo(+d.dataset.hw); };
  $('bookBtn').onclick = bookDialog;
  window.addEventListener('resize', () => { const car = $('homeCar'); car.dataset.sig = ''; $('homeNotices')._html = null; if (S.view === 'home') renderHome(); });
  WIDE.addEventListener('change', () => { S.homeAdd = false; applyNav(); showView(S.view); renderAll(); });
  $('btnBack').onclick = () => { if (S.view !== 'entry') { showView(backTarget(S.view) || 'home'); renderAll(); window.scrollTo(0,0); return; } if (S.editing) resetForm(); closeEntry(); };
  document.addEventListener('click', e => {
    const it = e.target.closest('[data-tx]'); if (it) return startEdit(it.dataset.tx);
    const ak = e.target.closest('[data-ask]'); if (ak) { runAsk({ text: ak.dataset.ask }); return; }
    if (e.target.closest('[data-askconnect]')) { geminiDialog(); return; }
    const go = e.target.closest('[data-go]'); if (go) { if (go.dataset.ptab) { S.payTab = go.dataset.ptab; showView('rec', go.closest('#v-home') ? 'home' : undefined); renderRec(); } else showView(go.dataset.go); renderBanners(); window.scrollTo(0,0); return; }
    const wa = e.target.closest('[data-wact]'); if (wa) return wa.dataset.wact === 'add' ? addWalletDialog() : orderWalletsDialog();
    const ln = e.target.closest('[data-loan]'); if (ln) return loanDialog(ln.dataset.loan);
    if (e.target.closest('[data-newgoal]')) return goalDialog(null);
    const ey = e.target.closest('[data-eye]'); if (ey) return toggleEye(ey.dataset.eye);
    const so = e.target.closest('[data-shopen]'); if (so) return openShared(so.dataset.shopen);
    const mb = e.target.closest('[data-month]'); if (mb) return setMonth(addMonths(S.month, mb.dataset.month * (mb.closest('#v-summary') ? sumSpan() : 1)));
    const ml = e.target.closest('.monthlbl'); if (ml) return periodDialog(ml.id === 'sumLbl' && sumSpan() === 12);
    const sk = e.target.closest('[data-sk]'); if (sk) { S.sumKind = sk.dataset.sk; return keepSpot(renderSummary); }
    const dy = e.target.closest('[data-day]'); if (dy) { S.histDay = S.histDay === dy.dataset.day ? '' : dy.dataset.day; return renderHistory(); }
    const gl = e.target.closest('[data-goal]'); if (gl) return goalDialog(gl.dataset.goal);
    const rb = e.target.closest('[data-ret]'); if (rb) return retDialog(rb.dataset.ret, null, rb.dataset.pl);
    const iv = e.target.closest('[data-inv]'); if (iv) return invDialog(iv.dataset.inv);
    const il = e.target.closest('[data-insts]'); if (il) return instListDialog(il.dataset.insts);
    const tu = e.target.closest('[data-topup]'); if (tu) return openTopup(tu.dataset.topup, +tu.dataset.miss);
    if (e.target.closest('[data-ntbudget]')) { S.month = today().slice(0, 7); S.sumKind = SUM_KINDS[0][0]; showView('summary'); renderSummary(); window.scrollTo(0, 0); return; }
    const pc = e.target.closest('[data-paycard]'); if (pc) return payCardDialog(pc.dataset.paycard);
    const ct = e.target.closest('[data-cardset]'); if (ct) return cardSetupDialog(ct.dataset.cardset);
    const adj = e.target.closest('[data-adj]'); if (adj) return adjustDialog(adj.dataset.adj);
    const wd = e.target.closest('[data-wdel]'); if (wd) return deleteWalletDialog(wd.dataset.wdel);
    const ge = e.target.closest('[data-gedit]'); if (ge) return groupDialog(ge.dataset.gedit);
    const ss = e.target.closest('[data-shset]'); if (ss) return shCardDialog(ss.dataset.shset);
    const cs = e.target.closest('[data-cset]'); if (cs) return cardDialog(cs.dataset.cset);
    const hw = e.target.closest('.hshared [data-shopen]'); if (hw) return;
    const ok = e.target.closest('[data-ok]'); if (ok) return confirmTx(ok.dataset.ok);
    const sp = e.target.closest('[data-skip]'); if (sp) return skipTx(sp.dataset.skip);
    const po = e.target.closest('[data-payocc]'); if (po) { const [i, d] = po.dataset.payocc.split('|'); return payOccDialog(i, d); }
    const db = e.target.closest('[data-debt]'); if (db) return debtInfo(db.dataset.debt);
    const br = e.target.closest('[data-bor]'); if (br) return borInfo(br.dataset.bor);
    const pi = e.target.closest('[data-plan]'); if (pi) return instDialog(pi.dataset.plan);
    const pt = e.target.closest('[data-pt]'); if (pt) { S.payTab = pt.dataset.pt; renderRec(); window.scrollTo(0, 0); return; }
    const pn = e.target.closest('[data-payadd]'); if (pn) return recDialog(null);
    const rc = e.target.closest('[data-rec]'); if (rc) return recDialog(rc.dataset.rec);
    const shb = e.target.closest('[data-sh]'); if (shb) return openShared(shb.dataset.sh);
    const sok = e.target.closest('[data-shok]'); if (sok) return shDecide(S.shOpen, sok.dataset.shok, true);
    const sno = e.target.closest('[data-shno]'); if (sno) return shDecide(S.shOpen, sno.dataset.shno, false);
    const sdl = e.target.closest('[data-shdel]'); if (sdl) return shDelete(S.shOpen, sdl.dataset.shdel);
    if (e.target.closest('#btnShManage')) return shManageDialog(S.shOpen);
    const act = e.target.closest('[data-act]'); if (act) { const a = act.dataset.act; if (a === 'signin') startGoogle(); if (a === 'relogin') auth.login(); if (a === 'retry') scheduleSync(0); if (a === 'gorec') { S.payTab = 'm'; showView('rec'); renderRec(); renderBanners(); window.scrollTo(0,0); } }
  });
  $('tabs').onclick = e => { const b = e.target.closest('[data-view]'); if (!b) return; if (S.view === 'entry' && S.editing) resetForm(); showView(b.dataset.view); renderBanners(); window.scrollTo(0,0); };
  $('btnExport').onclick = exportDialog;
  $('btnBudget').onclick = () => budgetDialog(sumSpan() === 12);
  const topH = () => document.documentElement.style.setProperty('--toph', Math.floor(document.querySelector('.top').getBoundingClientRect().height) + 'px'); topH(); new ResizeObserver(topH).observe(document.querySelector('.top'), { box: 'border-box' });
  $('btnGroups').onclick = () => groupsDialog(T_EXP); $('btnIncGroups').onclick = () => groupsDialog(T_INC);
  $('btnAddGoal').onclick = () => goalDialog(null);
  $('btnCal').onclick = () => { S.histCal = !S.histCal; kv.set('histCal', S.histCal); renderHistory(); };
  $('btnDayClear').onclick = () => { S.histDay = ''; renderHistory(); };
  $('btnNewShared').onclick = newSharedDialog;
  $('btnJoinShared').onclick = joinDialog;
  $('shBack').onclick = () => { showView('wallets'); renderSharedList(); };
  $('btnShAdd').onclick = () => shTxDialog(S.shOpen);
  $('btnShAddMem').onclick = () => inviteDialog(S.shOpen);
  $('shSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.shTab = b.dataset.st; renderShared(); setChatPoll(); };
  $('shChatForm').onsubmit = async e => { e.preventDefault(); const t = $('shChatInput').value.trim(); if (!t || !S.shOpen) return;
    $('shChatInput').value = ''; await shChat(S.shOpen, t.slice(0, 500)); renderShared(); };
  $('search').oninput = renderHistory;
  $('btnAddWallet').onclick = () => addWalletDialog();
  $('btnOrderWallets').onclick = orderWalletsDialog;
  $('setBody').onclick = e => { const b = e.target.closest('[data-set]'); if (b) settingsAction(b.dataset.set); };
  $('syncBadge').onclick = () => { if (S.mode === 'google') { if (S.needLogin && navigator.onLine) auth.login(); else scheduleSync(0); } else if (CFG.GOOGLE_CLIENT_ID) startGoogle(); else showView('settings'); };
  $('dlg').addEventListener('close', () => { document.documentElement.classList.remove('modal'); const cb = dlgCb; dlgCb = null; const v = $('dlg').returnValue; if (cb) cb(v, $('dlgForm')); });
  window.addEventListener('online', () => { renderBadge(); renderBanners(); scheduleSync(0); });
  window.addEventListener('offline', () => { renderBadge(); renderBanners(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; scheduleSync(0); if (today() !== curDay) dayCheck(); else setTimeout(billRemind, 800); }); // เปิดแอปค้างข้ามวัน: งวดผ่อนและบิลของวันใหม่ต้องขึ้น
  setInterval(() => { if (document.visibilityState === 'visible' && (S.queue.length || Date.now() - S.lastSync > 120000)) scheduleSync(0); }, 60000);
}
async function enterLocal(){
  await kv.set('mode','demo'); S.mode = 'demo';
  const fresh = !S.cats.size;
  if (fresh) for (const c of seedCats()) await saveObj('cats', c);
  if (!S.wallets.size) for (const w of seedWallets()) await saveObj('wallets', w);
  enterApp();
  if (fresh && !localStorage.getItem('iconAsked') && !pendingJoin() && !$('dlg').open) iconPresetDialog(true);
}
function netPick(e){
  const x = pickX($('netChart'), e); if (x != null) keepSpot(() => netRead(Math.max(0, Math.min(netData.length - 1, Math.floor(x * netData.length)))));
}
function enterApp(){
  $('login').hidden = true; $('app').hidden = false;
  resetForm(); const backTo = sessionStorage.getItem('reopen'); sessionStorage.removeItem('reopen'); showView(backTo === 'settings' ? 'settings' : 'home'); renderAll(); if (S.mode === 'demo') runRecurring(); scheduleSync(0);
  setTimeout(billRemind, 1500); setInterval(ntTick, 4500);
  if (pendingJoin() && (S.mode !== 'google' || !auth.token())) handleJoin();
  setTimeout(invResume, 0);
}

/* ---------- เริ่ม ---------- */
async function start(){
  bind();
  try { await idb.open(); }
  catch (e) { Object.assign(idb, memoryStore()); }
  const jid = location.hash.startsWith('#join=') && joinIdOf(location.hash);
  if (jid) {
    // ลิงก์เก่าที่เปิดใน LINE: เติมพารามิเตอร์ให้ LINE ส่งต่อไป Safari/Chrome
    if (/\bLine\//.test(navigator.userAgent) && !/openExternalBrowser/.test(location.search)) { location.replace(inviteUrl(jid)); return; }
    setPendingJoin(jid); history.replaceState(null, '', location.pathname);
  }
  window.addEventListener('hashchange', () => { const id = location.hash.startsWith('#join=') && joinIdOf(location.hash); if (!id) return;
    history.replaceState(null, '', location.pathname); setPendingJoin(id); handleJoin(); });
  invReturn();
  const r = auth.consumeRedirect();
  await loadLocal();
  if (S.email) rememberEmail(S.email);
  if (r && r.ok) { S.mode = 'google'; await kv.set('mode','google'); }
  const silentFail = r && /interaction_required|login_required|consent_required|account_selection_required/.test(r.error);
  if (r && r.error && silentFail) S.needLogin = true;
  else if (r && r.error) toast(r.error === 'access_denied' ? 'ยกเลิกการเข้าสู่ระบบ' : r.error === 'scope' ? 'ต้องอนุญาตสิทธิ์ไฟล์ของแอปด้วย' : 'เข้าสู่ระบบไม่สำเร็จ ลองใหม่');
  if (S.mode === 'google' && !auth.token() && !S.sheetId && !S.queue.length) S.mode = null; // ยังล็อกอินไม่เสร็จ
  // token หมดอายุ (อยู่ได้ราว 1 ชม.): ตอนเปิดแอปลองต่ออายุแบบไม่ต้องกดอะไร ครั้งเดียวต่อการเปิด
  if (!r && S.mode === 'google' && !auth.token() && navigator.onLine && CFG.GOOGLE_CLIENT_ID && !sessionStorage.getItem('silentTried')) {
    sessionStorage.setItem('silentTried', '1'); auth.login(true); return;
  }
  if (S.mode) enterApp(); else await enterLocal(); // เปิดมาเจอหน้าบันทึกเลย ล็อกอินทีหลังได้
  checkNewVersion();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadSW = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // เช็กเวอร์ชันใหม่ทุกครั้งที่กลับมาเปิดแอป
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
    // มีเวอร์ชันใหม่: โหลดใหม่ให้เอง ถ้ากำลังพิมพ์อยู่จะรอจนกลับหน้าอื่นก่อน
    let reloading = false;
    const tryReload = () => { if (reloading) return; if (S.view === 'entry' || $('dlg').open) { setTimeout(tryReload, 3000); return; } reloading = true; location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSW) tryReload(); });
  }
}
start();
})();
