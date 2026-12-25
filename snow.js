// หิมะตกหน้าหนาว + กองหิมะบนเมนูล่าง วาดเองทั้งหมด ไม่ใช้ไฟล์รูป
// localStorage snow: ว่าง = อัตโนมัติเฉพาะหน้าหนาว, on = เปิดตลอด, off = ปิด
(function(){
'use strict';
const WINTER = [10, 11, 0, 1]; // พ.ย. ธ.ค. ม.ค. ก.พ. (เดือนของ JavaScript เริ่มที่ 0)
const $ = id => document.getElementById(id);
const mode = () => { try { return localStorage.getItem('snow') || ''; } catch (e) { return ''; } };
const isOn = () => { const m = mode(); return m === 'on' || (m !== 'off' && WINTER.includes(new Date().getMonth())); };
const calm = matchMedia('(prefers-reduced-motion:reduce)');
// เครื่องที่ตั้งลดการเคลื่อนไหวไว้: มีแค่กองหิมะ ยกเว้นเลือก "เปิดตลอด" เอง
const falls = () => isOn() && (!calm.matches || mode() === 'on');
const rnd = (a, b) => a + Math.random() * (b - a);
let W = 0, H = 0, raf = 0, last = 0, flakes = [];

function flake(top){
  const r = rnd(1.3, 3.2);
  return { x: rnd(0, W), y: top ? -8 : rnd(-8, H), r, v: 14 + r * 9 + rnd(0, 10), sway: rnd(6, 18), ph: rnd(0, 6.3), rot: rnd(0, 6.3), spin: rnd(-.8, .8) };
}
function fit(c, w, h){
  const d = Math.min(window.devicePixelRatio || 1, 2); c.width = Math.round(w * d); c.height = Math.round(h * d);
  const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); return g;
}
function step(t){
  raf = requestAnimationFrame(step);
  if (t - last < 30) return; // ราว 30 ภาพต่อวินาที ประหยัดแบต
  const dt = Math.min((t - last) / 1000, .1); last = t;
  const g = $('snow').getContext('2d'); g.clearRect(0, 0, W, H);
  flakes.forEach((f, i) => {
    f.y += f.v * dt; f.ph += dt * .9; f.rot += f.spin * dt;
    if (f.y > H + 8) f = flakes[i] = flake(true);
    g.save(); g.translate(f.x + Math.sin(f.ph) * f.sway, f.y); g.rotate(f.rot);
    // เกล็ดเบี้ยวเล็กน้อย: วงรีสองวงซ้อนกัน
    g.beginPath(); g.ellipse(0, 0, f.r, f.r * .7, 0, 0, 6.3); g.ellipse(f.r * .6, -f.r * .35, f.r * .6, f.r * .55, .5, 0, 6.3); g.fill(); g.restore();
  });
}
function sizeSky(){
  const c = $('snow'), w = c.clientWidth, h = c.clientHeight, same = w === W && h === H && flakes.length;
  W = w; H = h; if (!W || !H) return;
  fit(c, W, H).fillStyle = getComputedStyle(c).color;
  if (!same) flakes = Array.from({ length: Math.min(90, Math.round(W * H / 7500)) }, () => flake(false)); // สลับหน้าแล้วตกต่อจากเดิม
}
// ผิวกองหิมะ: คลื่นหลายขนาดซ้อนกัน ปลายสองข้างโค้งลง
function drawPile(){
  const c = $('snowPile'), w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
  const g = fit(c, w, h), css = getComputedStyle(c), edge = 26;
  const top = x => {
    const wave = 9 + 3.6 * Math.sin(x / 47 + 1) + 2.6 * Math.sin(x / 83 + 4) + 1.3 * Math.sin(x / 21);
    const e = Math.min(x, w - x, edge) / edge; return wave + (1 - Math.sqrt(1 - (1 - e) * (1 - e))) * 13;
  };
  const low = x => h - 5 + 2.6 * Math.sin(x / 39 + 2) + 1.4 * Math.sin(x / 17);
  g.beginPath(); g.moveTo(0, h);
  for (let x = 0; x <= w; x += 2) g.lineTo(x, top(x));
  for (let x = w; x >= 0; x -= 2) g.lineTo(x, low(x));
  g.closePath();
  const gr = g.createLinearGradient(0, 4, 0, h); gr.addColorStop(0, css.color); gr.addColorStop(1, css.outlineColor);
  g.fillStyle = gr; g.fill(); g.save(); g.clip();
  // เม็ดหิมะละเอียด ล่างแน่นกว่าบน (สุ่มแบบคงที่ กองจะได้หน้าตาเดิมทุกครั้ง)
  let s = 7; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < w * 5; i++) {
    const x = r() * w, y = Math.sqrt(r()) * h, up = r() < .45;
    g.globalAlpha = .55; g.fillStyle = up ? css.color : css.outlineColor; g.fillRect(x, y, 1.1, 1.1);
  }
  g.restore();
}
function refresh(){
  const on = isOn(), fall = falls() && !document.hidden && !document.body.classList.contains('entrymode');
  $('snowPile').hidden = !on; $('snow').hidden = !fall;
  cancelAnimationFrame(raf); raf = 0;
  if (on) drawPile();
  if (fall) { sizeSky(); last = performance.now(); if (W && H) raf = requestAnimationFrame(step); }
}
let rt; const later = () => { clearTimeout(rt); rt = setTimeout(refresh, 150); };
window.addEventListener('resize', later);
document.addEventListener('visibilitychange', refresh); // กลับมาเปิดแอป: เช็กเดือนใหม่ด้วย
calm.addEventListener('change', refresh);
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', refresh);
window.Snow = { refresh, mode, set(v){ if (v) localStorage.setItem('snow', v); else localStorage.removeItem('snow'); refresh(); } };
})();
