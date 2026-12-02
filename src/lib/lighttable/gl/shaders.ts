/** 观片台 GLSL ES 3.00 着色器源码：共用的世界空间顶点着色器与台面 / 照片 / 投影 / 放大镜四个片元着色器（算法与数值出自渲染规格 ref-gl.md） */

/** 台面着色器里「台上照片」遮挡槽位数（照片下的刻度要遮掉）；也是单次最多向台面着色器传多少张照片 */
export const MAX_OCCLUDER_SLOTS = 48

/** 数字图集的列数 / 行数与每格毫米尺寸（与 figures.ts 的画布布局、刻度尺的数字格一致） */
export const FIGURE_COLS = 6
export const FIGURE_ROWS = 5
export const FIGURE_CELL_W = 5.7
export const FIGURE_CELL_H = 3.8

/**
 * 台面配色（渲染器从这里转发导出，用户日后调色改这里即可；着色器源码在模块加载时按此插值）。
 * 桌面两端点为 0–255 的 sRGB，其余为 0–1 的线性系数（与渲染规格的写法一致）。
 */
export const TABLE_PALETTE = {
  /** 桌面渐变下端点（y = −半高 − 40 mm）#EAEAEC */
  deskBottom: [234, 234, 236],
  /** 桌面渐变上端点（y = +半高 + 40 mm）#F1F1F3 */
  deskTop: [241, 241, 243],
  /** 铝边框基色（微冷） */
  rimTint: [0.985, 0.99, 1.0],
  /** 边框最内圈混入的暖白（扩散片透光） */
  rimWarm: [1.0, 0.985, 0.96],
  /** 扩散片近边框的暖白 rgb(254,249,241) */
  litWarm: [0.995, 0.975, 0.945],
  /** 扩散片中心的中性白 rgb(255,254,252) */
  litNeutral: [1.0, 0.997, 0.99],
  /** 扩散片未点亮时的材质色 rgb(214,207,179)（参考项目 unlitPanel：关灯仍是暖灰台面，不是全黑） */
  unlitPanel: [0.84, 0.81, 0.7],
  /** 刻度与数字的墨色乘子（在白底上约 rgb(84,85,88)） */
  tickInk: [0.33, 0.335, 0.35],
  /** 照片投影的深棕色 rgb(28,22,15) */
  shadowInk: [0.11, 0.085, 0.06],
  /** 相纸内缘的纸白 rgb(255,252,247) */
  paperWhite: [1.0, 0.99, 0.97],
} as const

/** 把 [r, g, b] 写成 GLSL vec3 字面量（固定 4 位小数，避免整数字面量或科学计数法） */
function glVec3(rgb: readonly [number, number, number], scale = 1): string {
  const f = (v: number): string => (v * scale).toFixed(4)
  return `vec3(${f(rgb[0])}, ${f(rgb[1])}, ${f(rgb[2])})`
}

const C_DESK_BOTTOM = glVec3(TABLE_PALETTE.deskBottom, 1 / 255)
const C_DESK_TOP = glVec3(TABLE_PALETTE.deskTop, 1 / 255)
const C_RIM_TINT = glVec3(TABLE_PALETTE.rimTint)
const C_RIM_WARM = glVec3(TABLE_PALETTE.rimWarm)
const C_LIT_WARM = glVec3(TABLE_PALETTE.litWarm)
const C_LIT_NEUTRAL = glVec3(TABLE_PALETTE.litNeutral)
const C_UNLIT_PANEL = glVec3(TABLE_PALETTE.unlitPanel)
const C_TICK_INK = glVec3(TABLE_PALETTE.tickInk)
const C_SHADOW_INK = glVec3(TABLE_PALETTE.shadowInk)
const C_PAPER_WHITE = glVec3(TABLE_PALETTE.paperWhite)

/**
 * V-A：照片 / 台面共用的顶点着色器。
 * 单位四边形 [-1, 1]² → 局部 mm（× uQuad）→ 旋转 uAngle → 平移到 uCenter（世界 mm）→ 裁剪空间：
 * clip = ((world − uViewCenter) × uPxPerMm) / uViewportHalf（世界 y 向上，裁剪空间 y 向上）。
 */
export const VERT_WORLD = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPosition;
uniform vec2 uQuad;
uniform float uAngle;
uniform vec2 uCenter;
uniform vec2 uViewCenter;
uniform float uPxPerMm;
uniform vec2 uViewportHalf;
out vec2 vWorld;
out vec2 vLocal;
void main() {
  vec2 local = aPosition * uQuad;
  float c = cos(uAngle);
  float s = sin(uAngle);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 world = rotated + uCenter;
  vWorld = world;
  vLocal = local;
  vec2 clip = ((world - uViewCenter) * uPxPerMm) / uViewportHalf;
  gl_Position = vec4(clip, 0.0, 1.0);
}
`

/** 台面 / 照片着色器共用的 GLSL 工具函数（无 sin 哈希、值噪声、圆角盒 SDF） */
const GLSL_COMMON = `
float sq(float x) { return x * x; }
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
`

/**
 * P1 F-table：台面 = 桌面渐变 + 灯箱软影 / 接触影 + 2.6 mm 阳极氧化铝边框（翻卷、高光脊、拉丝、凹槽）
 * + 297 × 210 发光面（30 mm 亮度爬升、暖 → 中性白、颗粒 + 像素白噪）+ 毫米刻度尺与数字图集 + 照片下遮蔽刻度。
 * 不透明输出（不开混合）。
 */
export const FRAG_TABLE = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uHalf;
uniform vec3 uFrame;
uniform sampler2D uFigures;
uniform vec4 uFilmBox[${MAX_OCCLUDER_SLOTS}];
uniform vec3 uFilmTurn[${MAX_OCCLUDER_SLOTS}];
uniform int uFilmCount;
// x = 灯光通透度 0–1（0 = 关灯），y = 开灯闪光量（峰值 1 后缓慢回落）
uniform vec2 uLamp;
in vec2 vWorld;
in vec2 vLocal;
out vec4 outColor;
${GLSL_COMMON}
// 盒式滤波：像素足迹 [sd − fw/2, sd + fw/2] 与线段 [−half, half] 的重叠比例
float boxCoverage(float sd, float halfLen, float fw) {
  float lo = max(sd - 0.5 * fw, -halfLen);
  float hi = min(sd + 0.5 * fw, halfLen);
  return clamp((hi - lo) / max(fw, 1e-5), 0.0, 1.0);
}
// 刻度线墨量：t 沿边距离（mm）、d 离边深度（mm）、len 该边总长（mm）；每 1 mm 一格，1.8 / 2.8 / 4.2 mm 长，首尾 1 mm 内不画
float tickInk(float t, float d, float len) {
  // 足迹宽度先于任何分支求出（导数不能放在非一致控制流里）
  float fwT = fwidth(t);
  float fwD = fwidth(d);
  float k = floor(t + 0.5);
  if (k < 1.0 || k > len - 1.0) return 0.0;
  float m10 = mod(k, 10.0);
  float m5 = mod(k, 5.0);
  float halfW = m10 < 0.5 ? 0.1 : 0.075;
  float L = m10 < 0.5 ? 4.2 : (m5 < 0.5 ? 2.8 : 1.8);
  float covT = boxCoverage(t - k, halfW, fwT);
  float sdD = max(-d, d - L);
  float covD = clamp(0.5 - sdD / max(fwD, 1e-5), 0.0, 1.0);
  return covT * covD;
}
// 数字图集：格内坐标 cell（0–1）→ 图集 uv；index 1–29
vec2 atlasUv(vec2 cell, float index) {
  float col = mod(index - 1.0, ${FIGURE_COLS}.0);
  float row = floor((index - 1.0) / ${FIGURE_COLS}.0);
  return (vec2(col, row) + clamp(cell, 0.0, 1.0)) / vec2(${FIGURE_COLS}.0, ${FIGURE_ROWS}.0);
}
float inCell(vec2 cell) {
  vec2 inside = step(vec2(0.0), cell) * step(cell, vec2(1.0));
  return inside.x * inside.y;
}
void main() {
  vec2 p = vWorld;
  float frameW = uFrame.x;
  float dIn = sdRoundBox(p, uHalf, uFrame.y);
  float dOut = sdRoundBox(p, uHalf + frameW, uFrame.z);
  float pxOut = max(fwidth(dOut), 1e-5);
  float pxIn = max(fwidth(dIn), 1e-5);

  // 桌面：竖向渐变（上亮下暗），灯箱投到桌面的软影（下移 2.4 mm）与贴边接触影
  float t = clamp((p.y + uHalf.y + 40.0) / (2.0 * uHalf.y + 80.0), 0.0, 1.0);
  vec3 desk = mix(${C_DESK_BOTTOM}, ${C_DESK_TOP}, t);
  float dSoft = sdRoundBox(p - vec2(0.0, -2.4), uHalf + frameW, uFrame.z);
  desk *= 1.0 - 0.13 * exp(-max(dSoft, 0.0) / 7.0);
  desk *= 1.0 - 0.14 * exp(-max(dOut, 0.0) / 0.45);

  // 边框：u 0 = 外缘、1 = 内缘；光源方向约 105°（偏左的上方）
  float u = clamp(-dOut / frameW, 0.0, 1.0);
  vec2 sgn = vec2(p.x >= 0.0 ? 1.0 : -1.0, p.y >= 0.0 ? 1.0 : -1.0);
  vec2 q = abs(p) - (uHalf + frameW) + uFrame.z;
  vec2 corner = max(q, vec2(0.0));
  vec2 edge = vec2(step(q.y, q.x), step(q.x, q.y));
  vec2 nrm = sgn * mix(edge, corner / max(length(corner), 1e-6), step(0.0, max(q.x, q.y)));
  float facing = dot(nrm, vec2(-0.26, 0.966));
  float shade = 0.875 + 0.03 * facing;
  shade -= 0.13 * (1.0 - smoothstep(0.0, 0.18, u)) * (0.75 - 0.25 * facing);
  shade += 0.09 * exp(-sq((u - 0.22) / 0.07)) * (0.55 + 0.45 * facing);
  vec2 tg = vec2(-nrm.y, nrm.x);
  shade += (vnoise(vec2(dot(p, tg) * 0.3, dot(p, nrm) * 26.0)) - 0.5) * 0.025;
  shade -= 0.20 * smoothstep(0.8, 0.95, u) * (1.0 - smoothstep(0.95, 1.0, u));
  vec3 rim = shade * ${C_RIM_TINT};
  rim = mix(rim, ${C_RIM_WARM}, 0.5 * smoothstep(0.93, 1.0, u));

  // 扩散片：30 mm 内由暗到亮，近边框暖白 → 中心中性白，贴边再降 5%，加颗粒与像素白噪
  float inset = max(-dIn, 0.0);
  float fall = smoothstep(0.0, 30.0, inset);
  float lum = mix(0.95, 1.0, pow(fall, 0.7)) * (1.0 - 0.05 * exp(-inset / 0.5));
  vec3 lit = mix(${C_LIT_WARM}, ${C_LIT_NEUTRAL}, fall) * lum;
  // 关灯：扩散片回到未点亮的暖灰材质（暗房里的台面仍可辨认）；开灯时只轻微过曝
  lit = mix(${C_UNLIT_PANEL}, lit, uLamp.x) * (1.0 + 0.066 * uLamp.y);
  lit += (vnoise(p * 4.0) - 0.5) * 0.014;
  lit += (hash(gl_FragCoord.xy) - 0.5) * 0.006;

  // 刻度尺：a 离左缘、b 离上缘（mm）；顶边沿 a、左边沿 b 各一格
  float a = p.x + uHalf.x;
  float b = uHalf.y - p.y;
  float lenX = 2.0 * uHalf.x;
  float lenY = 2.0 * uHalf.y;
  float ink = max(tickInk(a, b, lenX), tickInk(b, a, lenY));

  // 数字：每 10 mm 一个；顶边格中心对准 cm 刻度、紧贴 4.2 mm 长刻度下方；左边格横向 3.6–9.3 mm、中心对准 cm 刻度
  vec2 ab = vec2(a, b);
  vec2 gX = dFdx(ab) / vec2(${FIGURE_CELL_W} * ${FIGURE_COLS}.0, ${FIGURE_CELL_H} * ${FIGURE_ROWS}.0);
  vec2 gY = dFdy(ab) / vec2(${FIGURE_CELL_W} * ${FIGURE_COLS}.0, ${FIGURE_CELL_H} * ${FIGURE_ROWS}.0);
  float kTop = clamp(floor(a / 10.0 + 0.5), 1.0, ${FIGURE_COLS * FIGURE_ROWS - 1}.0);
  vec2 cellTop = vec2((a - 10.0 * kTop + ${FIGURE_CELL_W / 2}) / ${FIGURE_CELL_W}, (b - 4.35) / ${FIGURE_CELL_H});
  float okTop = (10.0 * kTop + ${FIGURE_CELL_W / 2} <= lenX) ? 1.0 : 0.0;
  float inkTop = inCell(cellTop) * okTop * textureGrad(uFigures, atlasUv(cellTop, kTop), gX, gY).a;
  float kLeft = clamp(floor(b / 10.0 + 0.5), 1.0, ${FIGURE_COLS * FIGURE_ROWS - 1}.0);
  vec2 cellLeft = vec2((a - 3.6) / ${FIGURE_CELL_W}, (b - 10.0 * kLeft + ${FIGURE_CELL_H / 2}) / ${FIGURE_CELL_H});
  float okLeft = (10.0 * kLeft + ${FIGURE_CELL_H / 2} <= lenY) ? 1.0 : 0.0;
  float inkLeft = inCell(cellLeft) * okLeft * textureGrad(uFigures, atlasUv(cellLeft, kLeft), gX, gY).a;
  ink = max(ink, max(inkTop, inkLeft));

  // 照片下遮蔽刻度（避免 Multiply 混合时刻度透过照片）
  float keep = 1.0;
  for (int i = 0; i < ${MAX_OCCLUDER_SLOTS}; i++) {
    if (i >= uFilmCount) break;
    vec4 fb = uFilmBox[i];
    vec3 ft = uFilmTurn[i];
    vec2 dp = p - fb.xy;
    vec2 lp = vec2(dp.x * ft.x + dp.y * ft.y, -dp.x * ft.y + dp.y * ft.x);
    vec2 fq = abs(lp) - fb.zw;
    float df = max(fq.x, fq.y);
    float fwp = max(fwidth(df), 1e-4);
    float cov = 1.0 - smoothstep(-0.5 * fwp, 0.5 * fwp, df);
    keep *= 1.0 - ft.z * cov;
  }
  ink *= keep;
  lit = mix(lit, lit * ${C_TICK_INK}, 0.82 * ink);

  vec3 col = mix(desk, rim, 1.0 - smoothstep(-pxOut, pxOut, dOut));
  col = mix(col, lit, 1.0 - smoothstep(-pxIn, pxIn, dIn));
  outColor = vec4(col, 1.0);
}
`

/**
 * P2 F-photo：照片本体。切比雪夫盒 SDF + fwidth 做边缘抗锯齿，输出预乘色；
 * 灯箱在光面相纸上的反射（眩光）：圆形高斯 + 斜向 25° 高光条，暗部反射更强；内缘 0.22 mm 混 22% 纸白。
 * 混合：Multiply + 预乘覆盖 blendFuncSeparate(DST_COLOR, ONE_MINUS_SRC_ALPHA, ZERO, ONE)。
 */
export const FRAG_PHOTO = `#version 300 es
precision highp float;
uniform sampler2D uMap;
uniform vec2 uSize;
uniform vec3 uSheen;
uniform float uBias;
uniform float uPresence;
// x = 灯光通透度 0–1（关灯时照片回到微弱的暗态，不是全黑），y = 开灯闪光量
uniform vec2 uLamp;
in vec2 vWorld;
in vec2 vLocal;
out vec4 outColor;
void main() {
  vec2 l = vLocal;
  vec2 h = 0.5 * uSize;
  vec2 q = abs(l) - h;
  float d = max(q.x, q.y);
  float fw = max(fwidth(d), 1e-4);
  float cov = 1.0 - smoothstep(-0.5 * fw, 0.5 * fw, d);
  // 位图按首行在上上传：照片顶部对应纹理 t = 0
  vec2 uv = clamp(l / uSize + 0.5, 0.0, 1.0);
  uv.y = 1.0 - uv.y;
  vec3 tr = texture(uMap, uv, uBias).rgb;
  vec2 s = vWorld - uSheen.xy;
  float broad = exp(-dot(s, s) / 2400.0);
  vec2 r = vec2(0.906 * s.x - 0.423 * s.y, 0.423 * s.x + 0.906 * s.y);
  float streak = exp(-r.y * r.y / 36.0 - r.x * r.x / 4200.0);
  float gloss = uSheen.z * (0.5 * broad + 0.7 * streak) + 0.01;
  // 关灯：照片被微弱的环境反射照亮。参考项目在线性空间做 source × 0.032 + 0.0015，
  // 这里按用户反馈再提亮一档到 0.045，编码回 sRGB 后是能看清内容的暗态，不是全黑。
  vec3 linear = pow(tr, vec3(2.2));
  vec3 darkBase = pow(linear * 0.045 + 0.0015, vec3(1.0 / 2.2));
  // 开灯瞬间照片轻微提亮（约 0.33 档），不再叠加额外的白色
  float litGain = pow(2.0, 0.33 * uLamp.y);
  vec3 col = mix(darkBase, tr * litGain, uLamp.x);
  col += gloss * (1.0 - 0.8 * tr) * uLamp.x * litGain;
  col = mix(col, ${C_PAPER_WHITE} * mix(0.24, 1.0, uLamp.x), 0.22 * exp(min(d, 0.0) / 0.22));
  outColor = vec4(col * cov, cov) * uPresence;
}
`

/**
 * P3 F-shadow：照片投影。圆角 0.5 mm 盒 SDF 的软边阴影（偏移与模糊随抬起程度插值）+ 贴边接触阴影，
 * 只保留照片外侧，输出预乘深棕色。混合：预乘 over blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)。
 * uShadow 的偏移已在 CPU 侧旋转进照片局部坐标（光从左上，旋转照片时投影方向不变）。
 */
export const FRAG_SHADOW = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec3 uShadow;
uniform float uAlpha;
uniform float uPresence;
in vec2 vWorld;
in vec2 vLocal;
out vec4 outColor;
${GLSL_COMMON}
void main() {
  vec2 l = vLocal;
  vec2 h = 0.5 * uSize;
  float blur = uShadow.z;
  float ds = sdRoundBox(l - uShadow.xy, h - 0.5, 0.5);
  float a = uAlpha * (1.0 - smoothstep(-0.7 * blur, blur, ds));
  vec2 q = abs(l) - h;
  float dc = max(q.x, q.y);
  float fw = max(fwidth(dc), 1e-4);
  a += 0.1 * uPresence * exp(-max(dc, 0.0) / 0.35);
  a *= smoothstep(-0.5 * fw, 0.5 * fw, dc);
  outColor = vec4(${C_SHADOW_INK} * a, a);
}
`

/**
 * V-loupe：放大镜四边形的顶点着色器。像素空间正交（左上原点、y 向下）：
 * vP = position × uSize 为相对镜头中心的像素；uCenter 为镜头中心（舞台 CSS px），uViewport 为舞台 CSS 尺寸。
 */
export const VERT_LOUPE = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPosition;
uniform vec2 uSize;
uniform vec2 uCenter;
uniform vec2 uViewport;
out vec2 vP;
void main() {
  vP = aPosition * uSize;
  vec2 px = uCenter + vP;
  vec2 clip = vec2(px.x / (0.5 * uViewport.x) - 1.0, 1.0 - px.y / (0.5 * uViewport.y));
  gl_Position = vec4(clip, 0.0, 1.0);
}
`

/** 放大镜片元着色器：RT 半宽折合的镜头半径数（环内「折射」采样取到 1.24–1.42 R） */
export const LOUPE_PAD_RADII = 1.5

/**
 * P4 F-loupe：放大镜叠加。径向畸变（边缘 +9%）、色散（R/B ±1.4%）、边缘暗角、朝光侧高光弧与柔光斑、
 * 玻璃环（显示镜头外「折射」来的内容 + 朝光侧高光）、镜头边界 / 外缘暗线、下移 9 px 的圆形投影。预乘 over 混合。
 * toUv(n) = vec2(n.x, −n.y) / uPad · 0.5 + 0.5：镜头只取离屏目标中央 2/3 区域；
 * vP 是 y 向下的像素空间，而离屏纹理 t 轴向上（世界 y 向上渲染），所以采样必须翻转 y，否则画面上下镜像。
 */
export const FRAG_LOUPE = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uR;
uniform float uRim;
uniform float uPad;
uniform float uA;
in vec2 vP;
out vec4 outColor;
${GLSL_COMMON}
vec2 toUv(vec2 n) { return vec2(n.x, -n.y) / uPad * 0.5 + 0.5; }
void main() {
  float d = length(vP);
  float r = d / uR;
  vec2 n = vP / uR;
  vec2 dir = vP / max(d, 1e-6);
  // 光源左上 120°（逆时针、y 向上）；vP 是 y 向下的像素空间，所以 y 分量取负（参考站实拍：环上方最亮、下方最暗）
  vec2 light = vec2(-0.5, -0.866);
  float fw = max(fwidth(d), 1e-4);
  float b = 1.0 + 0.09 * r * r;
  float ca = 0.014 * r * r * r;
  vec3 lens = vec3(
    texture(uTex, toUv(n * b * (1.0 + ca))).r,
    texture(uTex, toUv(n * b)).g,
    texture(uTex, toUv(n * b * (1.0 - ca))).b
  );
  lens *= 1.0 - 0.14 * smoothstep(0.72, 1.0, r);
  float fl = dot(dir, light);
  lens += 0.10 * smoothstep(0.6, 0.97, r) * smoothstep(0.3, 0.95, fl);
  lens += 0.025 * (1.0 - smoothstep(0.0, 0.8, length(n - light * 0.45)));
  float tr = clamp((d - uR) / uRim, 0.0, 1.0);
  vec3 rim = texture(uTex, toUv(dir * (1.24 + 0.18 * tr))).rgb;
  float facing = fl * 0.5 + 0.5;
  rim = mix(rim, vec3(1.0), 0.5 + 0.3 * facing) * (0.86 + 0.14 * facing);
  rim += 0.30 * exp(-sq((tr - 0.3) / 0.16)) * smoothstep(0.5, 1.0, facing);
  vec3 col = mix(lens, rim, smoothstep(uR - fw, uR + fw, d));
  col *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 1.2 * fw + 0.4, abs(d - uR)));
  col *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 1.2 * fw + 0.4, abs(d - uR - uRim)));
  float disc = 1.0 - smoothstep(uR + uRim - fw, uR + uRim + fw, d);
  float shadow = 0.17 * (1.0 - smoothstep(-12.0, 16.0, length(vP - vec2(0.0, 9.0)) - (uR + uRim)));
  outColor = vec4(col * disc, disc + shadow * (1.0 - disc)) * uA;
}
`
