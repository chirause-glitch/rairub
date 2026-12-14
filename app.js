/* รายรับรายจ่าย: PWA + Google Sheets (เฟส 1) */
(() => {
'use strict';
const CFG = window.APP_CONFIG || {};
const SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const T_EXP = 'รายจ่าย', T_INC = 'รายรับ', T_TRF = 'โอน', T_ADJ = 'ปรับยอด';
const COLORS = ['#e8452c','#f08a24','#d6a400','#1f9d6b','#2aa7ad','#3b6fd8','#6b4fd8','#b5479b','#7a5c3e','#5a6390','#0b8f8f','#c2185b'];

/* ---------- ชีต: ชื่อแท็บและคอลัมน์ ---------- */
const TABS = {
  tx: { title: 'รายการ', last: 'M',
    head: ['id','วันที่','ประเภท','จำนวนเงิน','หมวด','กระเป๋า','กระเป๋าปลายทาง','โน้ต','สถานะ','มาจากรายการประจำ','บันทึกเมื่อ','แก้ไขเมื่อ','ลบแล้ว'],
    toRow: o => [o.id,o.date,o.type,o.amount,o.cat||'',o.wallet||'',o.toWallet||'',o.note||'',o.status||'บันทึกแล้ว',o.recId||'',o.createdAt||'',o.updatedAt||'',o.deleted?1:0],
    fromRow: r => ({id:s(r[0]),date:toDate(r[1]),type:s(r[2]),amount:num(r[3]),cat:s(r[4]),wallet:s(r[5]),toWallet:s(r[6]),note:s(r[7]),status:s(r[8])||'บันทึกแล้ว',recId:s(r[9]),createdAt:s(r[10]),updatedAt:s(r[11]),deleted:num(r[12])===1}) },
  cats: { title: 'หมวด', last: 'F',
    head: ['id','ชื่อหมวด','ประเภท','สี','ลำดับ','ซ่อน'],
    toRow: o => [o.id,o.name,o.type,o.color||'',o.order||0,o.hidden?1:0],
    fromRow: r => ({id:s(r[0]),name:s(r[1]),type:s(r[2])||T_EXP,color:s(r[3]),order:num(r[4]),hidden:num(r[5])===1}) },
  wallets: { title: 'กระเป๋า', last: 'F',
    head: ['id','ชื่อกระเป๋า','ประเภท','ยอดยกมา','ลำดับ','ซ่อน'],
    toRow: o => [o.id,o.name,o.type||'',o.opening||0,o.order||0,o.hidden?1:0],
    fromRow: r => ({id:s(r[0]),name:s(r[1]),type:s(r[2]),opening:num(r[3]),order:num(r[4]),hidden:num(r[5])===1}) }
};
const REC_HEAD = ['id','รายการ','ประเภท','จำนวนเงิน','หมวด','กระเป๋า','รอบ','ทุกกี่','เริ่ม','สิ้นสุด','จำนวนงวด','โหมด','ครั้งถัดไป','ปิดใช้'];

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
const TH_MONTHS = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const monthLabel = ym => { const [y,m] = ym.split('-'); return TH_MONTHS[+m-1]+' '+(+y+543); };
const dayLabel = d => { const [y,m,dd] = d.split('-'); const w = ['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'][new Date(+y,+m-1,+dd).getDay()]; return w+' '+(+dd)+' '+TH_MONTHS[+m-1]+' '+(+y+543); };
function parseAmount(str){
  const t = s(str).replace(/,/g,'').replace(/\s/g,'');
  if (!/^\d+(\.\d+)?([+\-]\d+(\.\d+)?)*$/.test(t)) return NaN;
  return Math.round(t.match(/[+\-]?\d+(\.\d+)?/g).reduce((a,b)=>a+parseFloat(b),0)*100)/100;
}

/* ---------- IndexedDB ---------- */
const idb = {
  db: null,
  open(){ return new Promise((res,rej) => {
    const r = indexedDB.open('rairub', 1);
    r.onupgradeneeded = () => { const d = r.result;
      d.createObjectStore('kv'); d.createObjectStore('tx',{keyPath:'id'}); d.createObjectStore('cats',{keyPath:'id'});
      d.createObjectStore('wallets',{keyPath:'id'}); d.createObjectStore('queue',{keyPath:'seq',autoIncrement:true}); };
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
  clearAll(){ return Promise.all(['kv','tx','cats','wallets','queue'].map(st=>this.run(st,'readwrite',x=>x.clear()))); }
};
// สำรอง: ถ้าเบราว์เซอร์เปิด IndexedDB ไม่ได้ (เช่นโหมดส่วนตัว) เก็บไว้ในหน่วยความจำแทน ปิดแอปแล้วหาย
function memoryStore(){
  const m = { kv:new Map(), tx:new Map(), cats:new Map(), wallets:new Map(), queue:new Map() }; let seq = 0;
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
const S = { mode:null, email:'', sheetId:'', tx:new Map(), cats:new Map(), wallets:new Map(), queue:[],
  type:T_EXP, cat:'', wallet:'', toWallet:'', editing:null, view:'entry', month:today().slice(0,7),
  syncing:false, syncErr:'', needLogin:false, lastSync:0 };

async function loadLocal(){
  const [tx,cats,wallets,queue] = await Promise.all(['tx','cats','wallets','queue'].map(st=>idb.all(st)));
  S.tx = new Map(tx.map(o=>[o.id,o])); S.cats = new Map(cats.map(o=>[o.id,o]));
  S.wallets = new Map(wallets.map(o=>[o.id,o])); S.queue = queue;
  S.mode = await kv.get('mode') || null; S.email = await kv.get('email') || ''; S.sheetId = await kv.get('sheetId') || '';
  S.lastSync = await kv.get('lastSync') || 0;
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
  login(silent){
    const st = uid(); sessionStorage.setItem('oauthState', st);
    const p = new URLSearchParams({ client_id: CFG.GOOGLE_CLIENT_ID, redirect_uri: this.redirectUri(), response_type: 'token',
      scope: SCOPE, include_granted_scopes: 'true', state: st });
    if (S.email) p.set('login_hint', S.email);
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
  S.email = u.email || ''; await kv.set('email', S.email);
}
async function ensureSheet(){
  if (S.sheetId) return S.sheetId;
  const q = encodeURIComponent("appProperties has { key='rairub' and value='main' } and trashed=false");
  const f = await api(DRIVE_API + '?q=' + q + '&fields=files(id,name)&spaces=drive');
  let id = f.files && f.files[0] && f.files[0].id;
  if (!id) id = await createSheet();
  S.sheetId = id; await kv.set('sheetId', id);
  return id;
}
async function createSheet(){
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Bangkok';
  const titles = [TABS.tx.title, TABS.cats.title, TABS.wallets.title, 'รายการประจำ', 'สรุป'];
  const sh = await api(SHEETS_API, { method:'POST', body: JSON.stringify({
    properties: { title: CFG.SHEET_NAME || 'รายรับรายจ่าย', locale: 'en_US', timeZone: tz },
    sheets: titles.map((t,i) => ({ properties: { title: t, index: i, gridProperties: { frozenRowCount: 1 } } }))
  }) });
  const id = sh.spreadsheetId;
  await api(DRIVE_API + '/' + id + '?fields=id', { method:'PATCH', body: JSON.stringify({ appProperties: { rairub: 'main' } }) });
  const cats = seedCats(), wallets = seedWallets();
  const X = "'รายการ'!";
  const sum = (col, crit) => `SUMIFS(${X}D:D,${X}${col}:${col},B2:B,${X}C:C,"${crit}",${X}M:M,0)`;
  const balance = `={"ยอดปัจจุบัน";ARRAYFORMULA(IF(B2:B="","",D2:D+${sum('F',T_INC)}-${sum('F',T_EXP)}-${sum('F',T_TRF)}+${sum('G',T_TRF)}+${sum('F',T_ADJ)}))}`;
  const monthly = `=QUERY({ARRAYFORMULA(LEFT(${X}B2:B,7)),${X}C2:C,${X}D2:D,${X}M2:M},"select Col1, sum(Col3) where Col1 <> '' and Col4 = 0 and (Col2 = '${T_INC}' or Col2 = '${T_EXP}') group by Col1 pivot Col2 order by Col1 desc label Col1 'เดือน'",0)`;
  const bycat = `=QUERY({ARRAYFORMULA(LEFT(${X}B2:B,7)),${X}E2:E,${X}D2:D,${X}M2:M,${X}C2:C},"select Col1, Col2, sum(Col3) where Col1 <> '' and Col4 = 0 and Col5 = '${T_EXP}' group by Col1, Col2 order by Col1 desc, sum(Col3) desc label Col1 'เดือน', Col2 'หมวดรายจ่าย', sum(Col3) 'รวม'",0)`;
  await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: [
    { range: "'รายการ'!A1", values: [TABS.tx.head] },
    { range: "'หมวด'!A1", values: [TABS.cats.head, ...cats.map(TABS.cats.toRow)] },
    { range: "'กระเป๋า'!A1", values: [TABS.wallets.head, ...wallets.map(TABS.wallets.toRow)] },
    { range: "'กระเป๋า'!G1", values: [[balance]] },
    { range: "'รายการประจำ'!A1", values: [REC_HEAD, ['','(เฟส 2: ตั้งรายการล่วงหน้าและรายการประจำจากแอป)']] },
    { range: "'สรุป'!A1", values: [[monthly]] },
    { range: "'สรุป'!F1", values: [[bycat]] }
  ] }) });
  return id;
}
function seedCats(){ let i = 0; return SEED_CATS.map(([type,name]) => ({ id: uid(), name, type, color: COLORS[(i) % COLORS.length], order: ++i, hidden: false })); }
function seedWallets(){ return SEED_WALLETS.map(([name,type],i) => ({ id: uid(), name, type, opening: 0, order: i+1, hidden: false })); }

/* ---------- ซิงค์ ---------- */
let syncTimer = null;
function scheduleSync(ms = 0){ clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }
async function sync(){
  if (S.mode !== 'google' || S.syncing) return;
  if (!navigator.onLine) { renderBadge(); return; }
  if (!auth.token()) { S.needLogin = true; renderBadge(); renderBanners(); return; }
  S.syncing = true; S.syncErr = ''; renderBadge();
  try {
    await ensureEmail();
    const id = await ensureSheet();
    await push(id);
    await pull(id);
    S.lastSync = Date.now(); await kv.set('lastSync', S.lastSync);
    S.needLogin = false;
  } catch (e) {
    if (e instanceof AuthError) S.needLogin = true;
    else { S.syncErr = e.message || String(e); console.error(e); }
  } finally {
    S.syncing = false; renderBadge(); renderBanners();
  }
  if (S.queue.length && !S.needLogin && !S.syncErr) scheduleSync(500); // มีรายการใหม่ระหว่างซิงค์
}
async function push(id){
  const snap = S.queue.slice(); if (!snap.length) return;
  for (const kind of Object.keys(TABS)) {
    const items = snap.filter(q => q.kind === kind); if (!items.length) continue;
    const T = TABS[kind];
    const latest = new Map(); items.forEach(q => latest.set(q.id, q.row));
    const col = await api(SHEETS_API + '/' + id + '/values/' + rng(T.title, 'A2:A'));
    const rowOf = new Map(); (col.values||[]).forEach((r,i) => { if (r[0]) rowOf.set(String(r[0]), i+2); });
    const updates = [], appends = [];
    latest.forEach((row, rid) => { const n = rowOf.get(rid);
      if (n) updates.push({ range: "'"+T.title+"'!A"+n+':'+T.last+n, values: [row] }); else appends.push(row); });
    if (updates.length) await api(SHEETS_API + '/' + id + '/values:batchUpdate', { method:'POST', body: JSON.stringify({ valueInputOption:'RAW', data: updates }) });
    if (appends.length) await api(SHEETS_API + '/' + id + '/values/' + rng(T.title,'A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { method:'POST', body: JSON.stringify({ values: appends }) });
    for (const q of items) await idb.del('queue', q.seq);
    const done = new Set(items.map(q => q.seq));
    S.queue = S.queue.filter(q => !done.has(q.seq));
  }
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
      const o = T.fromRow(r);
      if (!o.id) { o.id = uid(); fixes.push({ range: "'"+T.title+"'!A"+(j+2), values: [[o.id]] }); }
      if (kind !== 'tx' && !o.name) return;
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
const liveTx = () => [...S.tx.values()].filter(t => !t.deleted);
const catList = type => [...S.cats.values()].filter(c => c.type === type && !c.hidden).sort((a,b) => a.order - b.order);
const walletList = () => [...S.wallets.values()].filter(w => !w.hidden).sort((a,b) => a.order - b.order);
const catColor = (name, type) => { const c = [...S.cats.values()].find(c => c.name === name && c.type === type); return (c && c.color) || '#5a6390'; };
const pendingIds = () => new Set(S.queue.filter(q => q.kind === 'tx').map(q => q.id));
function balances(){
  const b = new Map(); walletList().forEach(w => b.set(w.name, w.opening||0));
  [...S.wallets.values()].forEach(w => { if (!b.has(w.name)) b.set(w.name, w.opening||0); });
  const add = (n, v) => { if (n) b.set(n, (b.get(n)||0) + v); };
  liveTx().forEach(t => {
    if (t.type === T_INC) add(t.wallet, t.amount);
    else if (t.type === T_EXP) add(t.wallet, -t.amount);
    else if (t.type === T_TRF) { add(t.wallet, -t.amount); add(t.toWallet, t.amount); }
    else if (t.type === T_ADJ) add(t.wallet, t.amount);
  });
  return b;
}
// ลำดับใหม่สุดก่อน ถ้าเวลาเท่ากันใช้ลำดับที่บันทึก (sort แบบ stable)
const sortTx = arr => arr.reverse().sort((a,b) => (b.date+b.createdAt).localeCompare(a.date+a.createdAt));

/* ---------- UI: บันทึก ---------- */
function usageOrder(type){
  const since = ymd(new Date(Date.now() - 90*86400000)); const cnt = {};
  liveTx().forEach(t => { if (t.type === type && t.date >= since) cnt[t.cat] = (cnt[t.cat]||0) + 1; });
  return catList(type).sort((a,b) => (cnt[b.name]||0) - (cnt[a.name]||0) || a.order - b.order);
}
function renderEntry(){
  document.querySelectorAll('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.type === S.type));
  const isTrf = S.type === T_TRF;
  $('catBlock').hidden = isTrf; $('toWalletField').hidden = !isTrf;
  $('walletLbl').textContent = isTrf ? 'จาก' : 'กระเป๋า';
  if (!isTrf) {
    const cats = usageOrder(S.type);
    $('cats').innerHTML = cats.map(c => `<button type="button" class="cat${c.name===S.cat?' on':''}" data-cat="${esc(c.name)}"><i style="background:${esc(c.color||'#5a6390')}">${esc(initial(c.name))}</i>${esc(c.name)}</button>`).join('')
      + `<button type="button" class="cat add" data-addcat="1"><i style="background:transparent;color:inherit">+</i>เพิ่มหมวด</button>`;
  }
  const ws = walletList();
  if (!ws.some(w => w.name === S.wallet)) S.wallet = (ws[0]||{}).name || '';
  $('walletChips').innerHTML = ws.map(w => `<button type="button" data-w="${esc(w.name)}" class="${w.name===S.wallet?'on':''}">${esc(w.name)}</button>`).join('');
  if (isTrf) {
    if (!ws.some(w => w.name === S.toWallet) || S.toWallet === S.wallet) S.toWallet = (ws.find(w => w.name !== S.wallet)||{}).name || '';
    $('toWalletChips').innerHTML = ws.filter(w => w.name !== S.wallet).map(w => `<button type="button" data-tw="${esc(w.name)}" class="${w.name===S.toWallet?'on':''}">${esc(w.name)}</button>`).join('');
  }
  const editing = !!S.editing;
  $('editNote').hidden = !editing; $('btnCancelEdit').hidden = !editing; $('btnDelete').hidden = !editing;
  $('btnSave').textContent = editing ? 'บันทึกการแก้ไข' : 'บันทึก';
  const td = today(), mo = td.slice(0,7); let dExp = 0, mExp = 0, mInc = 0;
  liveTx().forEach(t => { if (t.type === T_EXP) { if (t.date === td) dExp += t.amount; if (t.date.startsWith(mo)) mExp += t.amount; } if (t.type === T_INC && t.date.startsWith(mo)) mInc += t.amount; });
  $('todayTotals').innerHTML = `<div><span>จ่ายวันนี้</span><b class="exp">${baht(dExp)}</b></div><div><span>เดือนนี้ จ่าย / รับ</span><b class="exp">${baht(mExp)}</b> <small class="inc">${baht(mInc)}</small></div>`;
  $('recent').innerHTML = itemsHtml(sortTx(liveTx()).slice(0,6)) || '<div class="empty">ยังไม่มีรายการ ลองบันทึกรายการแรกได้เลย</div>';
}
function itemHtml(t, pend){
  const isTrf = t.type === T_TRF, isAdj = t.type === T_ADJ;
  const title = isTrf ? `โอน ${t.wallet} → ${t.toWallet}` : isAdj ? 'ปรับยอด' : t.cat || '(ไม่มีหมวด)';
  const color = isTrf ? '#0b1433' : isAdj ? '#5a6390' : catColor(t.cat, t.type);
  const sign = t.type === T_INC || (isAdj && t.amount > 0) ? 'inc' : isTrf ? '' : 'exp';
  const amt = isAdj ? baht(t.amount) : (t.type === T_INC ? '+' : t.type === T_EXP ? '−' : '') + '฿' + nf.format(t.amount);
  const sub = [isTrf || isAdj ? '' : t.wallet, t.note, isAdj ? t.wallet : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="item" data-tx="${esc(t.id)}"><i style="background:${esc(color)}">${esc(isTrf?'⇄':isAdj?'±':initial(title))}</i><span class="mid"><b>${esc(title)}${pend.has(t.id)?'<span class="pend">รอซิงค์</span>':''}</b><small>${esc(sub)}</small></span><span class="amt ${sign}">${esc(amt)}</span></button>`;
}
function itemsHtml(list){ const p = pendingIds(); return list.map(t => itemHtml(t, p)).join(''); }
function resetForm(){
  S.editing = null; $('amount').value = ''; $('note').value = ''; $('date').value = today(); S.cat = '';
}
function startEdit(id){
  const t = S.tx.get(id); if (!t) return;
  if (t.type === T_ADJ) { askDeleteAdj(t); return; }
  S.editing = id; S.type = t.type; S.cat = t.cat; S.wallet = t.wallet; S.toWallet = t.toWallet;
  $('amount').value = String(t.amount); $('note').value = t.note; $('date').value = t.date;
  showView('entry'); renderEntry(); window.scrollTo(0,0);
}
async function saveEntry(){
  const amount = parseAmount($('amount').value);
  if (!(amount > 0)) { toast('ใส่จำนวนเงินก่อน'); $('amount').focus(); return; }
  if (S.type !== T_TRF && !S.cat) { toast('เลือกหมวดก่อน'); return; }
  if (!S.wallet) { toast('ยังไม่มีกระเป๋า เพิ่มที่แท็บกระเป๋า'); return; }
  if (S.type === T_TRF && (!S.toWallet || S.toWallet === S.wallet)) { toast('เลือกกระเป๋าปลายทาง'); return; }
  const base = S.editing ? { ...S.tx.get(S.editing) } : { id: uid(), createdAt: nowStamp(), status: 'บันทึกแล้ว', recId: '', deleted: false };
  Object.assign(base, { date: $('date').value || today(), type: S.type, amount, cat: S.type === T_TRF ? '' : S.cat,
    wallet: S.wallet, toWallet: S.type === T_TRF ? S.toWallet : '', note: $('note').value.trim(), updatedAt: nowStamp() });
  const was = !!S.editing;
  await saveObj('tx', base);
  resetForm(); renderAll();
  toast(was ? 'แก้ไขแล้ว' : 'บันทึกแล้ว ' + baht(amount));
}
async function deleteTx(id){
  const t = S.tx.get(id); if (!t) return;
  await saveObj('tx', { ...t, deleted: true, updatedAt: nowStamp() });
  resetForm(); renderAll(); toast('ลบแล้ว');
}
function askDeleteAdj(t){
  dialog(`<h3>ลบรายการปรับยอด?</h3><p>${esc(t.wallet)} ${esc(baht(t.amount))} วันที่ ${esc(dayLabel(t.date))}</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, v => { if (v === 'yes') deleteTx(t.id); });
}

/* ---------- UI: ประวัติ ---------- */
function renderHistory(){
  document.querySelectorAll('.monthlbl').forEach(e => e.textContent = monthLabel(S.month));
  const q = $('search').value.trim().toLowerCase();
  const list = sortTx(liveTx().filter(t => t.date.startsWith(S.month) && (!q || [t.cat,t.wallet,t.toWallet,t.note,t.type].join(' ').toLowerCase().includes(q))));
  if (!list.length) { $('historyList').innerHTML = '<div class="empty">ไม่มีรายการในเดือนนี้</div>'; return; }
  const p = pendingIds(); const days = new Map();
  list.forEach(t => { if (!days.has(t.date)) days.set(t.date, []); days.get(t.date).push(t); });
  $('historyList').innerHTML = [...days].map(([d, ts]) => {
    const exp = ts.filter(t => t.type === T_EXP).reduce((a,t) => a + t.amount, 0);
    const inc = ts.filter(t => t.type === T_INC).reduce((a,t) => a + t.amount, 0);
    return `<div class="day"><div class="dayhead"><span>${esc(dayLabel(d))}</span><span>${inc?`<span class="inc">+${esc(nf.format(inc))}</span> `:''}${exp?`<span class="exp">−${esc(nf.format(exp))}</span>`:''}</span></div>${ts.map(t => itemHtml(t,p)).join('')}</div>`;
  }).join('');
}

/* ---------- UI: กระเป๋า ---------- */
function renderWallets(){
  const b = balances(); const ws = walletList();
  $('walletTotal').textContent = baht(ws.reduce((a,w) => a + (b.get(w.name)||0), 0));
  $('walletList').innerHTML = ws.map(w => { const v = b.get(w.name)||0;
    return `<div class="wal"><span class="mid"><b>${esc(w.name)}</b><small>${esc(w.type||'')}${w.opening?' · ยอดยกมา '+esc(baht(w.opening)):''}</small></span><span class="bal ${v<0?'exp':''}">${esc(baht(v))}</span><button type="button" data-adj="${esc(w.id)}">ปรับยอด</button></div>`; }).join('')
    || '<div class="empty">ยังไม่มีกระเป๋า</div>';
}
function addWalletDialog(){
  dialog(`<h3>เพิ่มกระเป๋า</h3>
    <label><span>ชื่อ</span><input name="name" required maxlength="40" placeholder="เช่น กสิกร, ออมทริป"></label>
    <label><span>ประเภท</span><select name="type"><option>ธนาคาร</option><option>เงินสด</option><option>บัตรเครดิต</option><option>ออม</option><option>อื่นๆ</option></select></label>
    <label><span>ยอดเงินตอนนี้</span><input name="opening" inputmode="decimal" placeholder="0"></label>
    <p>ชื่อกระเป๋าใช้อ้างอิงในชีต ตั้งแล้วเปลี่ยนในแอปไม่ได้</p>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">เพิ่ม</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const name = f.name.value.trim(); if (!name) return;
    if ([...S.wallets.values()].some(w => w.name === name)) { toast('มีกระเป๋าชื่อนี้แล้ว'); return; }
    const opening = f.opening.value.trim() ? parseAmount(f.opening.value.replace(/^-/,'')) * (f.opening.value.trim().startsWith('-') ? -1 : 1) : 0;
    const order = Math.max(0, ...[...S.wallets.values()].map(w => w.order)) + 1;
    await saveObj('wallets', { id: uid(), name, type: f.type.value, opening: isFinite(opening) ? opening : 0, order, hidden: false });
    renderAll(); toast('เพิ่มกระเป๋าแล้ว');
  });
}
function adjustDialog(wid){
  const w = S.wallets.get(wid); if (!w) return; const cur = balances().get(w.name) || 0;
  dialog(`<h3>ปรับยอด ${esc(w.name)}</h3><p>ในแอปตอนนี้ ${esc(baht(cur))} ใส่ยอดจริงจากบัญชีหรือเงินในกระเป๋า แอปจะบันทึกส่วนต่างเป็นรายการ “ปรับยอด”</p>
    <label><span>ยอดจริงตอนนี้</span><input name="real" inputmode="decimal" required placeholder="${esc(String(cur))}"></label>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">ปรับยอด</button></div>`, async (v, f) => {
    if (v !== 'ok') return;
    const raw = f.real.value.trim(); const neg = raw.startsWith('-') || raw.startsWith('−');
    const real = parseAmount(raw.replace(/^[-−]/,'')) * (neg ? -1 : 1);
    if (!isFinite(real)) { toast('ตัวเลขไม่ถูกต้อง'); return; }
    const diff = Math.round((real - cur) * 100) / 100;
    if (!diff) { toast('ยอดตรงกันแล้ว'); return; }
    await saveObj('tx', { id: uid(), date: today(), type: T_ADJ, amount: diff, cat: '', wallet: w.name, toWallet: '', note: 'ปรับยอดให้ตรงบัญชีจริง', status: 'บันทึกแล้ว', recId: '', createdAt: nowStamp(), updatedAt: nowStamp(), deleted: false });
    renderAll(); toast('ปรับยอดแล้ว ส่วนต่าง ' + baht(diff));
  });
}
function addCatDialog(){
  dialog(`<h3>เพิ่มหมวด${esc(S.type)}</h3><label><span>ชื่อหมวด</span><input name="name" required maxlength="30"></label>
    <div class="dact"><button class="btn" value="no" formnovalidate>ยกเลิก</button><button class="btn primary" value="ok">เพิ่ม</button></div>`, async (v, f) => {
    if (v !== 'ok') return; const name = f.name.value.trim(); if (!name) return;
    if (catList(S.type).some(c => c.name === name)) { toast('มีหมวดนี้แล้ว'); return; }
    const all = [...S.cats.values()]; const order = Math.max(0, ...all.map(c => c.order)) + 1;
    await saveObj('cats', { id: uid(), name, type: S.type, color: COLORS[all.length % COLORS.length], order, hidden: false });
    S.cat = name; renderEntry();
  });
}

/* ---------- UI: สรุป ---------- */
function bars(map, color){
  const arr = [...map].filter(([,v]) => v).sort((a,b) => Math.abs(b[1]) - Math.abs(a[1]));
  if (!arr.length) return '<div class="empty">ไม่มีข้อมูล</div>';
  const max = Math.max(...arr.map(([,v]) => Math.abs(v)));
  return arr.map(([k,v]) => `<div class="bar"><div class="bl"><span>${esc(k)}</span><span>${esc(baht(v))}</span></div><div class="track"><div class="fill" style="width:${(Math.abs(v)/max*100).toFixed(1)}%;background:${esc(typeof color === 'function' ? color(k,v) : color)}"></div></div></div>`).join('');
}
function renderSummary(){
  document.querySelectorAll('.monthlbl').forEach(e => e.textContent = monthLabel(S.month));
  const ts = liveTx().filter(t => t.date.startsWith(S.month));
  let inc = 0, exp = 0; const ec = new Map(), ic = new Map(), wc = new Map();
  const addm = (m,k,v) => m.set(k, (m.get(k)||0) + v);
  ts.forEach(t => {
    if (t.type === T_EXP) { exp += t.amount; addm(ec, t.cat, t.amount); addm(wc, t.wallet, -t.amount); }
    else if (t.type === T_INC) { inc += t.amount; addm(ic, t.cat, t.amount); addm(wc, t.wallet, t.amount); }
    else if (t.type === T_TRF) { addm(wc, t.wallet, -t.amount); addm(wc, t.toWallet, t.amount); }
    else if (t.type === T_ADJ) addm(wc, t.wallet, t.amount);
  });
  $('kpis').innerHTML = `<div><span>รายรับ</span><b class="inc">${baht(inc)}</b></div><div><span>รายจ่าย</span><b class="exp">${baht(exp)}</b></div><div><span>คงเหลือ</span><b class="${inc-exp<0?'exp':'inc'}">${baht(inc-exp)}</b></div>`;
  $('expBars').innerHTML = bars(ec, k => catColor(k, T_EXP));
  $('incBars').innerHTML = bars(ic, k => catColor(k, T_INC));
  $('walBars').innerHTML = bars(wc, (k,v) => v < 0 ? '#e8452c' : '#1f9d6b');
}

/* ---------- แถบสถานะ / แบนเนอร์ ---------- */
function renderBadge(){
  const b = $('syncBadge'); if (!b) return; b.className = 'badge';
  if (S.mode === 'demo') { b.textContent = 'โหมดทดลอง'; return; }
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
  if (S.mode === 'demo') out.push(`<div class="ban">โหมดทดลอง: ข้อมูลอยู่ในเครื่องนี้เท่านั้น<button data-act="signin">เข้าสู่ระบบ</button></div>`);
  if (S.mode === 'google' && S.needLogin && navigator.onLine) out.push(`<div class="ban warn">ต้องยืนยันบัญชี Google อีกครั้งเพื่อซิงค์${S.queue.length ? ` (${S.queue.length} รายการรออยู่)` : ''}<button data-act="relogin">ยืนยัน</button></div>`);
  if (S.mode === 'google' && S.syncErr) out.push(`<div class="ban warn">ซิงค์ไม่สำเร็จ ข้อมูลยังอยู่ในเครื่อง<button data-act="retry">ลองใหม่</button></div>`);
  const oldest = S.queue.reduce((m,q) => Math.min(m, q.ts||Date.now()), Date.now());
  if (S.queue.length && Date.now() - oldest > 86400000) out.push(`<div class="ban warn">มีรายการรอซิงค์ค้างเกิน 1 วัน อย่าล้างข้อมูลเบราว์เซอร์หรือลบแอปจนกว่าจะซิงค์</div>`);
  $('banners').innerHTML = out.join('');
}
function renderAll(){ renderEntry(); renderHistory(); renderWallets(); renderSummary(); renderBadge(); renderBanners(); }

const TITLES = { entry: 'บันทึก', history: 'ประวัติ', wallets: 'กระเป๋า', summary: 'สรุป' };
function showView(v){
  S.view = v;
  ['entry','history','wallets','summary'].forEach(k => $('v-'+k).hidden = k !== v);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('viewTitle').textContent = TITLES[v];
}

/* ---------- dialog / toast ---------- */
let dlgCb = null;
function dialog(html, cb){
  const d = $('dlg'); $('dlgForm').innerHTML = html; dlgCb = cb; d.returnValue = '';
  d.showModal(); const first = d.querySelector('input'); if (first) setTimeout(() => first.focus(), 50);
}
let toastT;
function toast(msg){ const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200); }

function menuDialog(){
  const url = S.sheetId ? 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(S.sheetId) + '/edit' : '';
  const last = S.lastSync ? new Date(S.lastSync).toLocaleString('th-TH') : 'ยังไม่เคย';
  dialog(`<h3>ตั้งค่า</h3>
    <p>${S.mode === 'demo' ? 'โหมดทดลอง (ข้อมูลอยู่ในเครื่องนี้)' : 'บัญชี: ' + esc(S.email || '-') + '<br>ซิงค์ล่าสุด: ' + esc(last) + '<br>รอซิงค์: ' + S.queue.length + ' รายการ'}</p>
    <div class="menu" style="display:grid;gap:8px">
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">เปิด Google Sheet</a>` : ''}
      ${S.mode === 'google' ? '<button class="mi" value="sync">ซิงค์ตอนนี้</button>' : '<button class="mi" value="signin">เข้าสู่ระบบด้วย Google</button>'}
      <button class="mi" value="signout">${S.mode === 'demo' ? 'ออกจากโหมดทดลอง (ลบข้อมูลทดลอง)' : 'ออกจากระบบ'}</button>
    </div>
    <div class="dact"><button class="btn" value="close">ปิด</button></div>`, v => {
    if (v === 'sync') scheduleSync(0);
    if (v === 'signin') startGoogle();
    if (v === 'signout') signOut();
  });
}
function signOut(){
  const n = S.queue.length;
  dialog(`<h3>${S.mode === 'demo' ? 'ออกจากโหมดทดลอง?' : 'ออกจากระบบ?'}</h3>
    <p>${n ? `<b class="exp">มี ${n} รายการยังไม่ได้ซิงค์ จะหายไปถ้าออกตอนนี้</b><br>` : ''}ข้อมูลในเครื่องนี้จะถูกล้าง ${S.mode === 'google' ? 'ข้อมูลใน Google Sheet ยังอยู่ครบ' : ''}</p>
    <div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ออก</button></div>`, async v => {
    if (v !== 'yes') return;
    auth.clear(); await idb.clearAll(); location.reload();
  });
}
async function startGoogle(){
  if (!CFG.GOOGLE_CLIENT_ID) { toast('ยังไม่ได้ตั้งค่า Google Client ID'); return; }
  if (S.mode === 'demo') { await idb.clearAll(); S.email = ''; }
  await kv.set('mode', 'google');
  auth.login();
}

/* ---------- ผูกเหตุการณ์ ---------- */
function bind(){
  $('btnGoogle').onclick = startGoogle;
  $('btnDemo').onclick = async () => {
    await kv.set('mode','demo'); S.mode = 'demo';
    if (!S.cats.size) for (const c of seedCats()) await saveObj('cats', c);
    if (!S.wallets.size) for (const w of seedWallets()) await saveObj('wallets', w);
    enterApp();
  };
  $('typeSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (S.type !== b.dataset.type) { S.type = b.dataset.type; S.cat = ''; } renderEntry(); };
  $('cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.addcat) return addCatDialog(); S.cat = b.dataset.cat; renderEntry(); };
  $('walletChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.wallet = b.dataset.w; renderEntry(); };
  $('toWalletChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.toWallet = b.dataset.tw; renderEntry(); };
  $('btnSave').onclick = saveEntry;
  $('amount').addEventListener('keydown', e => { if (e.key === 'Enter') saveEntry(); });
  $('btnCancelEdit').onclick = () => { resetForm(); renderEntry(); };
  $('btnDelete').onclick = () => { const id = S.editing; if (!id) return; const t = S.tx.get(id);
    dialog(`<h3>ลบรายการนี้?</h3><p>${esc(t.cat || t.type)} ${esc(baht(t.amount))} · ${esc(dayLabel(t.date))}</p><div class="dact"><button class="btn" value="no">ยกเลิก</button><button class="btn danger" value="yes">ลบ</button></div>`, v => { if (v === 'yes') deleteTx(id); }); };
  document.addEventListener('click', e => {
    const it = e.target.closest('[data-tx]'); if (it) return startEdit(it.dataset.tx);
    const mb = e.target.closest('[data-month]'); if (mb) { const [y,m] = S.month.split('-').map(Number); const d = new Date(y, m-1 + (+mb.dataset.month), 1); S.month = d.getFullYear()+'-'+pad(d.getMonth()+1); renderHistory(); renderSummary(); return; }
    const adj = e.target.closest('[data-adj]'); if (adj) return adjustDialog(adj.dataset.adj);
    const act = e.target.closest('[data-act]'); if (act) { const a = act.dataset.act; if (a === 'signin') startGoogle(); if (a === 'relogin') auth.login(); if (a === 'retry') scheduleSync(0); }
  });
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; showView(b.dataset.view); window.scrollTo(0,0); };
  $('search').oninput = renderHistory;
  $('btnAddWallet').onclick = addWalletDialog;
  $('btnMenu').onclick = menuDialog;
  $('syncBadge').onclick = () => { if (S.mode === 'google') { if (S.needLogin && navigator.onLine) auth.login(); else scheduleSync(0); } else menuDialog(); };
  $('dlg').addEventListener('close', () => { const cb = dlgCb; dlgCb = null; const v = $('dlg').returnValue; if (cb) cb(v, $('dlgForm')); });
  window.addEventListener('online', () => { renderBadge(); renderBanners(); scheduleSync(0); });
  window.addEventListener('offline', () => { renderBadge(); renderBanners(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(0); });
  setInterval(() => { if (document.visibilityState === 'visible' && (S.queue.length || Date.now() - S.lastSync > 120000)) scheduleSync(0); }, 60000);
}
function enterApp(){
  $('login').hidden = true; $('app').hidden = false;
  resetForm(); showView('entry'); renderAll(); scheduleSync(0);
}

/* ---------- เริ่ม ---------- */
async function start(){
  bind();
  try { await idb.open(); }
  catch (e) { Object.assign(idb, memoryStore()); }
  const r = auth.consumeRedirect();
  await loadLocal();
  if (r && r.ok) { S.mode = 'google'; await kv.set('mode','google'); }
  const silentFail = r && /interaction_required|login_required|consent_required|account_selection_required/.test(r.error);
  if (r && r.error && silentFail) S.needLogin = true;
  else if (r && r.error) toast(r.error === 'access_denied' ? 'ยกเลิกการเข้าสู่ระบบ' : r.error === 'scope' ? 'ต้องอนุญาตสิทธิ์ไฟล์ของแอปด้วย' : 'เข้าสู่ระบบไม่สำเร็จ ลองใหม่');
  if (S.mode === 'google' && !auth.token() && !S.sheetId && !S.queue.length) S.mode = null; // ยังล็อกอินไม่เสร็จ
  // token หมดอายุ (อยู่ได้ราว 1 ชม.): ตอนเปิดแอปลองต่ออายุแบบไม่ต้องกดอะไร ครั้งเดียวต่อการเปิด
  if (!r && S.mode === 'google' && !auth.token() && navigator.onLine && CFG.GOOGLE_CLIENT_ID && !sessionStorage.getItem('silentTried')) {
    sessionStorage.setItem('silentTried', '1'); auth.login(true); return;
  }
  if (S.mode) enterApp();
  else { $('login').hidden = false; const noC = !CFG.GOOGLE_CLIENT_ID; $('noClient').hidden = !noC; $('btnGoogle').disabled = noC; }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
})();
