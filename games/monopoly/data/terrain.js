// 定稿的海岸、河流与离岛底纹，使用原始 viewBox。
export const terrain = {
  taiwan: `<svg viewBox="0 0 330 274" width="100%" height="100%" preserveAspectRatio="none"><path d="M 192 22 Q 226 32 232 68 Q 236 124 214 182 Q 194 234 166 254 Q 144 256 134 228 Q 112 184 114 134 Q 118 82 146 44 Q 168 20 192 22 Z" fill="var(--mp-land)" stroke="var(--mp-land-edge)" stroke-width="1.5"/> <ellipse cx="52" cy="142" rx="28" ry="34" fill="var(--mp-land)" stroke="var(--spa-bad)" stroke-width="1.2" stroke-dasharray="3 2"/> <ellipse cx="276" cy="196" rx="26" ry="28" fill="var(--mp-land)" stroke="var(--spa-bad)" stroke-width="1.2" stroke-dasharray="3 2"/></svg>`,
  gba: `<svg viewBox="0 0 330 274" width="100%" height="100%" preserveAspectRatio="none"><path d="M 14 20 L 314 20 L 314 102 Q 282 124 248 116 Q 214 114 202 84 Q 186 58 164 62 Q 140 66 132 104 Q 112 134 74 148 Q 40 156 14 134 Z" fill="var(--mp-land)" stroke="var(--mp-land-edge)" stroke-width="1.5"/> <path d="M 164 176 Q 218 172 246 196 Q 254 228 214 252 Q 158 264 116 244 Q 94 220 116 194 Q 134 178 164 176 Z" fill="var(--mp-land)" stroke="var(--mp-land-edge)" stroke-width="1.5"/></svg>`,
  china: `<svg viewBox="0 0 680 328" width="100%" height="100%" preserveAspectRatio="none"><path d="M 102 108 Q 134 62 192 66 Q 238 82 288 84 Q 368 82 436 52 Q 496 18 548 24 Q 596 34 606 68 Q 584 96 550 108 Q 530 120 538 142 Q 566 154 574 186 Q 564 222 522 252 Q 470 282 414 294 Q 362 292 316 286 Q 268 294 228 274 Q 180 264 132 232 Q 86 202 80 156 Q 82 128 102 108 Z" fill="var(--mp-land)" stroke="var(--mp-land-edge)" stroke-width="1.6"/> <path d="M 226 146 Q 290 132 346 112 Q 392 108 424 140 Q 472 146 526 130" fill="none" stroke="var(--mp-river)" stroke-width="4" stroke-linecap="round"/> <path d="M 218 196 Q 288 214 358 202 Q 434 196 554 176" fill="none" stroke="var(--mp-river)" stroke-width="5" stroke-linecap="round"/></svg>`,
};

// Labels are in the design's original coordinate space, displayed only when zoomed out.
export const labels = {
  taiwan: [
    [187, 16, '台北 · 基隆'],
    [93, 94, '新竹 · 台中'],
    [249, 110, '花莲'],
    [170, 96, '银行'],
    [95, 190, '台南 · 高雄'],
    [164, 259, '垦丁'],
    [49, 169, '澎湖医院'],
    [277, 226, '绿岛监狱'],
  ],
  gba: [
    [174, 17, '广州'],
    [70, 80, '佛山 · 中山'],
    [262, 67, '深圳 · 香港'],
    [82, 146, '珠海 · 澳门'],
    [179, 140, '港珠澳大桥'],
    [65, 174, '琼州渡轮'],
    [272, 157, '港琼直飞'],
    [168, 169, '海口'],
    [200, 264, '三亚'],
  ],
  china: [
    [559, 22, '哈尔滨'],
    [457, 87, '北京'],
    [308, 61, '呼和浩特 · 包头'],
    [146, 81, '敦煌'],
    [347, 132, '西安'],
    [597, 165, '上海'],
    [426, 173, '武汉'],
    [301, 235, '成都 · 重庆'],
    [479, 302, '广州 · 深圳'],
    [208, 271, '拉萨 · 昆明'],
    [593, 210, '渡轮'],
  ],
};
