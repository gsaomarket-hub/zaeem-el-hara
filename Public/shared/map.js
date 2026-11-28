// ============================================================
//  خريطة الحارة — مبنية على الشبكة الأصلية (Grid.png)
//  المربعات والمستطيلات مستخرجة آلياً من صورة الشبكة التي أرسلها المصمم
//  الانتقال من مربع/مستطيل إلى المجاور له = خطوة واحدة
// ============================================================
import GRID from './grid.js';

export const IMG_W = GRID.W;
export const IMG_H = GRID.H;

// كل خلية: {x0,y0,x1,y1} بالبكسل داخل صورة الخريطة
export const CELLS = GRID.cells;
export const NB    = GRID.nb;        // قوائم الجوار (المجاورة = خطوة واحدة)

export const N_CELLS = CELLS.length;

export const START     = GRID.start;
export const ABO_TAYEB = GRID.tayeb;
export const YELLOW    = GRID.yellow;
// بوابات السهم الأصفر: من خلية البوابة إلى الخلية التي خلفها (لا تُعبر إلا بشرط النرد)
export const GATES = new Map(Object.entries(GRID.gates || {}).map(([k, v]) => [+k, v]));
export const TUNNELS   = GRID.tunnels;
export const HELP_BOXES = GRID.boxes;
export const DIRT      = new Set(GRID.dirt);

// المكان ⟷ الخلية التي عليها السهم الأخضر
export const DOORS = new Map(Object.entries(GRID.doors).map(([p, i]) => [i, p]));
export const PLACE_NODE = new Map(Object.entries(GRID.doors));

export const centre = i => {
  const c = CELLS[i];
  return [(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2];
};

export const isCell = i => Number.isInteger(i) && i >= 0 && i < N_CELLS;

export function neighbors(i) {
  return NB[i] || [];
}

/**
 * كل الخلايا التي يمكن بلوغها بعدد خطوات ≤ steps (بحث BFS)
 * dirtOnly: قيد كرت "الفراري" — التنقل في الطريق الترابي فقط
 * تُرجع Map<cellIndex, distance>
 */
/** الطرف الآخر للسرداب، أو null */
export function tunnelExit(i) {
  for (const t of TUNNELS) {
    if (i === t[0]) return t[1];
    if (i === t[1]) return t[0];
  }
  return null;
}

/** هل الانتقال من a إلى b يمرّ عبر بوابة السهم الأصفر؟ */
export function isGatePass(a, b) {
  return GATES.get(a) === b;
}

/**
 * ممر أبو الطيب = العمود الترابي الأيمن (x ≥ 935).
 * لا يُدخَل من داخل الحارة الحجرية إلا عبر بوابة السهم الأصفر بشرط النرد؛
 * أما السير المتصل عبر الطريق الترابي (من المغارة والغوطة نحو العمود الأيمن)
 * وكذلك الخروج من الممر إلى الحارة فمسموح.
 */
export const TAYEB_LANE = new Set(
  [...DIRT].filter(i => CELLS[i].x0 >= 935)
);

/** هل هذه الخطوة اختراقٌ لممر أبو الطيب من داخل الحارة (غير الترابية)؟ */
export function entersTayebLane(a, b) {
  return TAYEB_LANE.has(b) && !DIRT.has(a);
}

/**
 * كل الخلايا التي يمكن بلوغها بعدد خطوات ≤ steps (بحث BFS).
 * - السرداب: دخوله ينقلك للطرف الآخر بنفس الخطوة، ويمكنك متابعة السير.
 * - السهم الأصفر: بوابة لا تُعبر إلا بتحقّق شرط النرد، فتُمنع هنا.
 * - ممر أبو الطيب: لا يُدخَل من داخل الحارة إلا عبر البوابة، لكنه متصل بالطريق الترابي العلوي.
 * dirtOnly: قيد كرت "الفراري".
 */
export function reachable(from, steps, dirtOnly = false) {
  const dist = new Map([[from, 0]]);
  const q = [from];
  while (q.length) {
    const u = q.shift();
    const d = dist.get(u);
    if (d >= steps) continue;
    for (const v of neighbors(u)) {
      if (isGatePass(u, v)) continue;            // ممنوع عبور البوابة الصفراء
      // ممنوع دخول ممر أبو الطيب من الحارة الحجرية بدون بوابة السهم الأصفر
      if (!dirtOnly && entersTayebLane(u, v)) continue;
      if (dirtOnly && !DIRT.has(v)) continue;
      const ex = tunnelExit(v);
      const land = ex !== null ? ex : v;         // السرداب ينقلك فوراً
      if (dist.has(land)) continue;
      if (dirtOnly && !DIRT.has(land)) continue;
      dist.set(land, d + 1);
      q.push(land);
    }
  }
  dist.delete(from);
  return dist;
}

export function nearestDirtCell(from) {
  if (DIRT.has(from)) return from;
  const seen = new Set([from]);
  const q = [from];
  while (q.length) {
    const u = q.shift();
    for (const v of neighbors(u)) {
      if (seen.has(v)) continue;
      if (DIRT.has(v)) return v;
      seen.add(v); q.push(v);
    }
  }
  return from;
}

export function nearestDirtHelpBox(from) {
  const dirtBoxes = HELP_BOXES.filter(i => DIRT.has(i));
  if (!dirtBoxes.length) return from;
  // أقرب صندوق بعدد الخطوات الفعلية
  const seen = new Map([[from, 0]]);
  const q = [from];
  while (q.length) {
    const u = q.shift();
    if (dirtBoxes.includes(u) && u !== from) return u;
    for (const v of neighbors(u)) {
      if (!seen.has(v)) { seen.set(v, seen.get(u) + 1); q.push(v); }
    }
  }
  return dirtBoxes[0];
}
