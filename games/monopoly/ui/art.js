// 方案 A 复古瓷釉 2.5D 建筑图录：
// 所有建筑严格以 (0, 0) 菱形格心为底盘锚点（前底角统一落在 y=+5..+8，零悬空、零错位），
// 所有窗格、门廊、雨棚、条纹与幕墙严格沿左右墙面 ±0.5 斜率平行绘制（零水平歪窗），配细暖褐轮廓与高辨识建筑细节。
export const art = {
  land0: `<polygon points="0,-9 15,0 0,9 -15,0" fill="none" stroke="var(--spa-gold)" stroke-width="1.2" stroke-dasharray="3 2"/>`,

  // Lv.1 平房：红陶烟囱 + 挑檐坡屋顶 + 平行暖窗 + 深木拱门
  land1: `<g transform="translate(0,-6)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-11,-2 0,3.5 0,12 -11,6.5" fill="var(--mp-wall-l)"/>
    <polygon points="11,-2 0,3.5 0,12 11,6.5" fill="var(--mp-wall-r)"/>
    <polygon points="4,-11 7.5,-9.2 7.5,-3 4,-4.8" fill="#a86853"/>
    <polygon points="1,-9.5 4,-11 4,-4.8 1,-3.3" fill="#c7836c"/>
    <polygon points="-13.5,-2 0,-12.5 13.5,-2 0,5" fill="var(--mp-bright)"/>
    <polygon points="0,-12.5 13.5,-2 0,5" fill="var(--mp-dark)"/>
    <path d="M-8 1.5l3.6 1.8v3.6L-8 5.1Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".55"/>
    <path d="M3.4 4.8l3.2-1.6v5l-3.2 1.6Z" fill="#6e4b34" stroke="var(--mp-wall-line)" stroke-width=".55"/>
  </g>`,

  // Lv.2 洋房：小阁楼老虎窗 + 楼层腰线 + 双排严格平行透视窗
  land2: `<g transform="translate(0,-8)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-12.5,-8.5 0,-2.2 0,12 -12.5,5.8" fill="var(--mp-wall-l)"/>
    <polygon points="12.5,-8.5 0,-2.2 0,12 12.5,5.8" fill="var(--mp-wall-r)"/>
    <path d="M-12.5-1.2 0 5 12.5-1.2" fill="none" stroke="var(--mp-bright)" stroke-width="1.2"/>
    <polygon points="-14.5,-8.5 0,-18.5 14.5,-8.5 0,-1" fill="var(--mp-bright)"/>
    <polygon points="0,-18.5 14.5,-8.5 0,-1" fill="var(--mp-dark)"/>
    <polygon points="-7,-12.5 -3.5,-15 -0.5,-11.5 -4,-9.5" fill="var(--mp-wall-l)"/>
    <path d="M-9.8-4.4l3 1.5v2.6l-3-1.5Z M-5-2l3 1.5v2.6l-3-1.5Z M-9.8 1.4l3 1.5v2.6l-3-1.5Z M-5 3.8l3 1.5v2.6l-3-1.5Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".5"/>
    <path d="M2.2-0.5l3-1.5v2.6l-3 1.5Z M7-2.9l3-1.5v2.6l-3 1.5Z M4.5 4.2l3.4-1.7v4.8l-3.4 1.7Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".5"/>
  </g>`,

  // Lv.3 公寓：三层砖石楼 + 屋顶女儿墙小亭 + 门厅雨棚 + 三排平行窗
  land3: `<g transform="translate(0,-8)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-12.5,-17 0,-10.8 0,11 -12.5,4.8" fill="var(--mp-wall-l)"/>
    <polygon points="12.5,-17 0,-10.8 0,11 12.5,4.8" fill="var(--mp-wall-r)"/>
    <polygon points="-13.5,-17 0,-23.8 13.5,-17 0,-10.2" fill="var(--mp-bright)"/>
    <polygon points="-10,-17 0,-22 10,-17 0,-12" fill="var(--mp-dark)"/>
    <polygon points="-4,-20 0,-18 0,-14 -4,-16" fill="var(--mp-wall-l)"/>
    <polygon points="4,-20 0,-18 0,-14 4,-16" fill="var(--mp-wall-r)"/>
    <polygon points="-4,-20 0,-22 4,-20 0,-18" fill="#ebd08c"/>
    <path d="M-9.8-12.5l3 1.5v2.4l-3-1.5Z M-4.8-10l3 1.5v2.4l-3-1.5Z M-9.8-7.2l3 1.5v2.4l-3-1.5Z M-4.8-4.7l3 1.5v2.4l-3-1.5Z M-9.8-1.9l3 1.5v2.4l-3-1.5Z M-4.8 0.6l3 1.5v2.4l-3-1.5Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <path d="M2.2-8.5l3-1.5v2.4l-3 1.5Z M7.2-11l3-1.5v2.4l-3 1.5Z M2.2-3.2l3-1.5v2.4l-3 1.5Z M7.2-5.7l3-1.5v2.4l-3 1.5Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <polygon points="2.5,5 9.5,1.5 11.5,2.5 4.5,6" fill="var(--mp-bright)"/>
  </g>`,

  // Lv.4 商厦：石材裙楼退台 + 瓷釉玻璃幕墙 + 鎏金顶冠
  land4: `<g transform="translate(0,-6)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-14,-3 0,4 0,10 -14,3" fill="var(--mp-wall-l)"/>
    <polygon points="14,-3 0,4 0,10 14,3" fill="var(--mp-wall-r)"/>
    <polygon points="-14,-3 0,-10 14,-3 0,4" fill="var(--mp-dark)"/>
    <polygon points="-10.5,-26 0,-20.8 0,4 -10.5,-1.2" fill="var(--mp-bright)"/>
    <polygon points="10.5,-26 0,-20.8 0,4 10.5,-1.2" fill="var(--mp-dark)"/>
    <polygon points="-10.5,-26 0,-31.2 10.5,-26 0,-20.8" fill="#ebd08c"/>
    <path d="M-8.5-20.5l6.5 3.2v2.1l-6.5-3.2Z M-8.5-15l6.5 3.2v2.1l-6.5-3.2Z M-8.5-9.5l6.5 3.2v2.1l-6.5-3.2Z M-8.5-4l6.5 3.2v2.1l-6.5-3.2Z" fill="var(--mp-win)" stroke="none"/>
    <path d="M2-17.3l6.5-3.2v2.1l-6.5 3.2Z M2-11.8l6.5-3.2v2.1l-6.5 3.2Z M2-6.3l6.5-3.2v2.1l-6.5 3.2Z" fill="var(--mp-win)" stroke="none" opacity=".78"/>
  </g>`,

  // Lv.5 摩天楼：三段收分退台 + 鎏金观景顶 + 细长塔尖
  land5: `<g transform="translate(0,-4)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-12,-14 0,-8 0,8 -12,2" fill="var(--mp-bright)"/>
    <polygon points="12,-14 0,-8 0,8 12,2" fill="var(--mp-dark)"/>
    <polygon points="-12,-14 0,-20 12,-14 0,-8" fill="#ebd08c"/>
    <polygon points="-8.5,-29 0,-24.8 0,-11 -8.5,-15.2" fill="var(--mp-bright)"/>
    <polygon points="8.5,-29 0,-24.8 0,-11 8.5,-15.2" fill="var(--mp-dark)"/>
    <polygon points="-8.5,-29 0,-33.2 8.5,-29 0,-24.8" fill="#ebd08c"/>
    <polygon points="-4.5,-36 0,-33.8 0,-27 -4.5,-29.2" fill="#ebd08c"/>
    <polygon points="4.5,-36 0,-33.8 0,-27 4.5,-29.2" fill="#b88e40"/>
    <line x1="0" y1="-35.5" x2="0" y2="-45" stroke="#ebd08c" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="0" cy="-45.5" r="1.6" fill="#ebd08c" stroke="none"/>
    <path d="M-9.5-9.5l7.5 3.7v2l-7.5-3.7Z M-9.5-4l7.5 3.7v2l-7.5-3.7Z M-6.5-24l4.8 2.4v1.8l-4.8-2.4Z M-6.5-19l4.8 2.4v1.8l-4.8-2.4Z" fill="var(--mp-win)" stroke="none"/>
    <path d="M2-5.8l7.5-3.7v2L2-3.8Z M2-21.6l4.8-2.4v1.8L2-19.8Z" fill="var(--mp-win)" stroke="none" opacity=".75"/>
  </g>`,

  // 4格大型商业空地（未建状态）
  estate: `<g transform="translate(0,-2)">
    <polygon points="0,-13 24,0 0,13 -24,0" fill="none" stroke="var(--spa-gold)" stroke-width="1.4" stroke-dasharray="4 2.5"/>
    <line x1="-12" y1="-6.5" x2="12" y2="6.5" stroke="var(--spa-gold)" stroke-width=".9" stroke-dasharray="2.5 2.5" opacity=".7"/>
    <line x1="12" y1="-6.5" x2="-12" y2="6.5" stroke="var(--spa-gold)" stroke-width=".9" stroke-dasharray="2.5 2.5" opacity=".7"/>
    <circle cx="0" cy="-13" r="1.8" fill="var(--spa-gold)"/><circle cx="24" cy="0" r="1.8" fill="var(--spa-gold)"/>
    <circle cx="0" cy="13" r="1.8" fill="var(--spa-gold)"/><circle cx="-24" cy="0" r="1.8" fill="var(--spa-gold)"/>
  </g>`,

  // 大旅馆：宽石材大堂底座 + 正向迎宾红毯雨棚 + 三层退台酒红斜顶主楼 + 鎏金「H」冠标
  hotel: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-16,0 0,8 0,2 -16,-6" fill="var(--mp-wall-l)"/>
    <polygon points="16,0 0,8 0,2 16,-6" fill="var(--mp-wall-r)"/>
    <polygon points="-16,-6 0,-14 16,-6 0,2" fill="#d9cfbe"/>
    <polygon points="-12.5,-22 0,-15.75 0,2 -12.5,-4.25" fill="var(--mp-wall-l)"/>
    <polygon points="12.5,-22 0,-15.75 0,2 12.5,-4.25" fill="var(--mp-wall-r)"/>
    <path d="M-12.5-10.5 0-4.25 12.5-10.5" fill="none" stroke="#d8b566" stroke-width="1.2"/>
    <polygon points="-13.5,-22 0,-28.75 13.5,-22 0,-15.25" fill="#9a313e"/>
    <polygon points="-9,-22 0,-26.5 9,-22 0,-17.5" fill="#78222d"/>
    <polygon points="-9,-22 -7,-25 0,-21.5 0,-17.5" fill="#9a313e"/>
    <polygon points="9,-22 7,-25 0,-21.5 0,-17.5" fill="#6b1d27"/>
    <polygon points="-7,-25 0,-28.5 7,-25 0,-21.5" fill="#ebd08c"/>
    <path d="M-10-18l2.8 1.4v2.6l-2.8-1.4Z M-5.2-15.6l2.8 1.4v2.6l-2.8-1.4Z M-10-12.5l2.8 1.4v2.6l-2.8-1.4Z M-5.2-10.1l2.8 1.4v2.6l-2.8-1.4Z M-10-6.8l2.8 1.4v2.6l-2.8-1.4Z M-5.2-4.4l2.8 1.4v2.6l-2.8-1.4Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <path d="M2.4-14.2l2.8-1.4v2.6l-2.8 1.4Z M7.2-16.6l2.8-1.4v2.6l-2.8 1.4Z M2.4-8.7l2.8-1.4v2.6l-2.8 1.4Z M7.2-11.1l2.8-1.4v2.6l-2.8 1.4Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <polygon points="3.5,6.25 11.5,2.25 16.5,4.75 8.5,8.75" fill="#9a313e" stroke="none" opacity=".9"/>
    <path d="M4.5 1.75l6-3v4.5l-6 3Z" fill="#f4ce74" stroke="#6a3a20" stroke-width=".55"/>
    <polygon points="3.2,0.4 11.8,-3.9 15.8,-1.9 7.2,2.4" fill="#a83644"/>
    <polygon points="7.2,2.4 15.8,-1.9 15.8,-0.5 7.2,3.8" fill="#78222d"/>
    <path d="M-3.4-36.5h6.8q2 0 2 2v4.5q0 2-2 2h-6.8q-2 0-2-2v-4.5q0-2 2-2Z" fill="#8f2b38" stroke="#ebd08c" stroke-width="1"/>
    <path d="M-2.2-34.5v4.5M2.2-34.5v4.5M-2.2-32.2h4.4" fill="none" stroke="#fff3cf" stroke-width="1.4" stroke-linecap="round"/>
  </g>`,

  // 研究所：等轴科技底座 + 环绕蓝窗带 + 天文望远镜圆顶 + 铜质雷达天线
  lab: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-16,-8 0,0 0,8 -16,0" fill="#ece8df"/>
    <polygon points="16,-8 0,0 0,8 16,0" fill="#c7c2b6"/>
    <polygon points="-16,-8 0,-16 16,-8 0,0" fill="#dcd7cc"/>
    <polygon points="-14,-4.2 -2,1.8 -2,4.4 -14,-1.6" fill="#5e8fb0" stroke="none"/>
    <polygon points="2,1.8 14,-4.2 14,-1.6 2,4.4" fill="#426b87" stroke="none"/>
    <path d="M-16-6.2 0 1.8 16-6.2" fill="none" stroke="#d8b566" stroke-width="1.05"/>
    <path d="M-10.5-9.5v-3.5a10.5 5.25 0 0 0 21 0v3.5a10.5 5.25 0 0 1-21 0Z" fill="#d3cec2"/>
    <ellipse cx="0" cy="-13" rx="10.5" ry="5.25" fill="#7ba8cc"/>
    <path d="M-10.5-13A10.5 10.5 0 0 1 10.5-13A10.5 5.25 0 0 1-10.5-13Z" fill="#6d9cc2"/>
    <path d="M0-23.5A10.5 10.5 0 0 1 10.5-13A10.5 5.25 0 0 1 0-7.75Z" fill="#4b769b" stroke="none"/>
    <path d="M1.2-23.2q5.8 3.2 6.8 11.4l-3.6 1.6q-1-7.4-5.4-12Z" fill="#2b3d4f" stroke="#d8b566" stroke-width=".6"/>
    <line x1="4.8" y1="-18.2" x2="11.5" y2="-23.5" stroke="#ebd08c" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="11.8" cy="-23.8" r="1.4" fill="#a8d4f0" stroke="#3c4c5c" stroke-width=".6"/>
    <line x1="-10.5" y1="-11" x2="-10.5" y2="-19.5" stroke="#b8944a" stroke-width="1.2" stroke-linecap="round"/>
    <path d="M-13.5-18.8q3-3.2 6 0" fill="none" stroke="#ebd08c" stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="-10.5" cy="-21.4" r="1.3" fill="#ebd08c" stroke="none"/>
  </g>`,

  // 大公园：等轴石砌园林草坪 + 十字石板径 + 喷泉水池 + 迷你八角凉亭 + 实干树冠
  park: `<g stroke="var(--mp-wall-line)" stroke-width=".7" stroke-linejoin="round">
    <polygon points="-19,0 0,9.5 0,11.8 -19,2.3" fill="#cbbda6"/>
    <polygon points="19,0 0,9.5 0,11.8 19,2.3" fill="#a59782"/>
    <polygon points="-19,0 0,-9.5 19,0 0,9.5" fill="#5e966d"/>
    <polygon points="-10.5,-4.25 10.5,6.25 8.5,7.25 -12.5,-3.25" fill="#e6dcc8" stroke="none"/>
    <polygon points="10.5,-4.25 -10.5,6.25 -8.5,7.25 12.5,-3.25" fill="#e6dcc8" stroke="none"/>
    <ellipse cx="0" cy="0.6" rx="7" ry="3.5" fill="#6aa0b8" stroke="#dfd4c0" stroke-width="1.5"/>
    <path d="M0 0.4v-4.2M0-3.8q-2.8-1.4-3.6 1.6M0-3.8q2.8-1.4 3.6 1.6" fill="none" stroke="#e8f6fb" stroke-width="1" stroke-linecap="round"/>
    <g transform="translate(-8,-6.5)">
      <path d="M-3.5 0v-4.2M3.5 0v-4.2M0 1.4v-4.2" stroke="#9e3b45" stroke-width="1.1"/>
      <polygon points="-5.8,-3.8 0,-8.6 5.8,-3.8 0,-1.4" fill="#c47b54"/>
      <polygon points="0,-8.6 5.8,-3.8 0,-1.4" fill="#9c5a3a"/>
      <circle cx="0" cy="-9.2" r="1.1" fill="#ebd08c" stroke="none"/>
    </g>
    <g transform="translate(9.5,-5.2)">
      <path d="M-1-1h2v5h-2Z" fill="#6e4b34" stroke="none"/>
      <circle cx="0" cy="-4.8" r="4.6" fill="#3f7558"/>
      <circle cx="2.6" cy="-2.8" r="3.2" fill="#5e966d"/>
    </g>
    <g transform="translate(1.5,-10.5)">
      <path d="M-1 0h2v4.5h-2Z" fill="#6e4b34" stroke="none"/>
      <circle cx="0" cy="-3.2" r="4.2" fill="#d9a84c"/>
      <circle cx="-2.2" cy="-1.6" r="2.6" fill="#c48e37" stroke="none"/>
    </g>
    <g transform="translate(-10,2.2)">
      <path d="M-.9-1h1.8v4h-1.8Z" fill="#6e4b34" stroke="none"/>
      <circle cx="0" cy="-3.6" r="3.6" fill="#4b8564"/>
    </g>
  </g>`,

  // 购物中心：等轴百货大楼 + 双向红白条纹精品雨棚 + 大橱窗 + 阶梯玻璃天窗顶 + 鎏金购物袋徽标
  mall: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-17,-15 0,-6.5 0,8.5 -17,0" fill="var(--mp-wall-l)"/>
    <polygon points="17,-15 0,-6.5 0,8.5 17,0" fill="var(--mp-wall-r)"/>
    <polygon points="-17,-15 0,-23.5 17,-15 0,-6.5" fill="#ded5c5"/>
    <path d="M-15-10.2l13 6.5v3.2l-13-6.5Z" fill="var(--mp-glass-l)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <path d="M2-3.7l13-6.5v3.2L2-0.5Z" fill="var(--mp-glass-r)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <path d="M-15-3.4l5.4 2.7v4.6l-5.4-2.7Z M-7.6 0.3l5.4 2.7v4.6l-5.4-2.7Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <path d="M2.2 3l5.4-2.7v4.6L2.2 7.6Z M9.6-0.7l5.4-2.7v4.6L9.6 3.9Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".45"/>
    <polygon points="-16.5,-4.4 -1.5,3.1 -4.3,4.5 -19.3,-3" fill="#b34450"/>
    <path d="M-13.5-2.9l-2.8 1.4M-10.5-1.4l-2.8 1.4M-7.5 0.1l-2.8 1.4M-4.5 1.6l-2.8 1.4" stroke="#f7f0e2" stroke-width="1.5"/>
    <polygon points="1.5,3.1 16.5,-4.4 19.3,-3 4.3,4.5" fill="#91323d"/>
    <path d="M4.5 1.6l2.8 1.4M7.5 0.1l2.8 1.4M10.5-1.4l2.8 1.4M13.5-2.9l2.8 1.4" stroke="#e8dfd0" stroke-width="1.5"/>
    <polygon points="-10,-15 0,-20 10,-15 0,-10" fill="#7da7c2"/>
    <polygon points="-10,-15 0,-20 0,-24.5 -10,-19.5" fill="#91bbd6" opacity=".9"/>
    <polygon points="10,-15 0,-20 0,-24.5 10,-19.5" fill="#59839e" opacity=".9"/>
    <polygon points="-10,-19.5 0,-24.5 10,-19.5 0,-14.5" fill="#b3d4e8"/>
    <path d="M-5-22 5-17M5-22-5-17" stroke="#ebd08c" stroke-width=".85"/>
    <g transform="translate(0,-27)">
      <path d="M-2.2-1.8a2.2 2.4 0 0 1 4.4 0" fill="none" stroke="#ebd08c" stroke-width="1.2"/>
      <path d="M-3-1.8h6q1.4 0 1.4 1.4v4.6q0 1.4-1.4 1.4h-6q-1.4 0-1.4-1.4v-4.6q0-1.4 1.4-1.4Z" fill="#c24955" stroke="#ebd08c" stroke-width=".95"/>
      <path d="M-2 0.8h4" stroke="#fff3cf" stroke-width="1" stroke-linecap="round"/>
    </g>
  </g>`,

  // 中心医院：双翼现代医疗大楼（主楼 + 急诊翼 + 医疗青蓝饰带 + 急诊雨棚 + 居中屋顶红十字立牌）
  hospital: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-16,-16 -2,-9 -2,7 -16,0" fill="#f8f6f0"/>
    <polygon points="9,-21.5 -2,-16 -2,7 9,1.5" fill="#d8d3c8"/>
    <polygon points="-16,-16 -5,-21.5 9,-14.5 -2,-9" fill="#ebe6dc"/>
    <path d="M-16-12.5-2-5.5 9-11" fill="none" stroke="#4f9199" stroke-width="2.1"/>
    <path d="M-13.5-8.5l3.2 1.6v2.6l-3.2-1.6Z M-8.2-5.8l3.2 1.6v2.6l-3.2-1.6Z M-13.5-3.2l3.2 1.6v2.6l-3.2-1.6Z M-8.2-0.5l3.2 1.6v2.6l-3.2-1.6Z" fill="#7aaec2" stroke="#446878" stroke-width=".45"/>
    <polygon points="-2,-6 4,-3 4,8 -2,5" fill="#f8f6f0"/>
    <polygon points="16,-9 4,-3 4,8 16,2" fill="#d8d3c8"/>
    <polygon points="-2,-6 10,-12 16,-9 4,-3" fill="#e6e1d7"/>
    <path d="M-2-3.5 4-0.5 16-6.5" fill="none" stroke="#4f9199" stroke-width="1.8"/>
    <path d="M7.2 1.8l5.2-2.6v4.6l-5.2 2.6Z" fill="#4f7485" stroke="#334b57" stroke-width=".5"/>
    <polygon points="6.2,0.5 13.6,-3.2 17.4,-1.3 10,2.4" fill="#c43e4b"/>
    <polygon points="10,2.4 17.4,-1.3 17.4,0 10,3.7" fill="#8f2934"/>
    <path d="M-6.4-31.5h6q2.2 0 2.2 2.2v6q0 2.2-2.2 2.2h-6q-2.2 0-2.2-2.2v-6q0-2.2 2.2-2.2Z" fill="#fbf9f4" stroke="#c43e4b" stroke-width="1.15"/>
    <path d="M-4.7-29.3h2.6v6h-2.6ZM-6.4-27.6h6v2.6h-6Z" fill="#c93643" stroke="none"/>
  </g>`,

  // 银行：两级大理石台阶 + 古典柱廊 + 深铜拱门 + 青铜金肋穹顶 + 居中金币「¥」徽章
  bank: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-17,0 0,8.5 0,10.8 -17,2.3" fill="#e3dccb"/>
    <polygon points="17,0 0,8.5 0,10.8 17,2.3" fill="#bfb6a2"/>
    <polygon points="-17,0 0,-8.5 17,0 0,8.5" fill="#ede6d6"/>
    <polygon points="-14.5,-13.5 0,-6.25 0,6 -14.5,-1.25" fill="#52463c"/>
    <polygon points="14.5,-13.5 0,-6.25 0,6 14.5,-1.25" fill="#3a3028"/>
    <path d="M-12.5-10.2v9.6M-8.5-8.2v9.6M-4.5-6.2v9.6M0-4.2v10" stroke="#f2ebdc" stroke-width="2" stroke-linecap="butt"/>
    <path d="M4.5-6.2v9.6M8.5-8.2v9.6M12.5-10.2v9.6" stroke="#d9d0be" stroke-width="2" stroke-linecap="butt"/>
    <path d="M5-1.2l4.2-2.1v5.6L5 4.4Z" fill="#d8b566" stroke="#4a3920" stroke-width=".55"/>
    <polygon points="-16,-14.5 0,-6.5 0,-4 -16,-12" fill="#e8e0cf"/>
    <polygon points="16,-14.5 0,-6.5 0,-4 16,-12" fill="#c7bda8"/>
    <polygon points="-16,-14.5 0,-22.5 16,-14.5 0,-6.5" fill="#f2ebdc"/>
    <path d="M-16-13.2 0-5.2 16-13.2" fill="none" stroke="#d8b566" stroke-width="1.3"/>
    <path d="M-9-15.5A9 8.8 0 0 1 9-15.5A9 4.5 0 0 1-9-15.5Z" fill="#5d857b"/>
    <path d="M0-24.3A9 8.8 0 0 1 9-15.5A9 4.5 0 0 1 0-11Z" fill="#42635b" stroke="none"/>
    <path d="M0-24.3v13.3M-4.8-22.8q-1 4.2-0.2 10.6M4.8-22.8q1 4.2 0.2 10.6" fill="none" stroke="#ebd08c" stroke-width=".7" opacity=".8"/>
    <circle cx="0" cy="-25.4" r="1.6" fill="#ebd08c"/>
    <circle cx="0" cy="-11.2" r="5.2" fill="#d8b566" stroke="#5c431f" stroke-width="1"/>
    <path d="M-2-13.3L0-11.2 2-13.3M0-11.2v2.9M-2-10.5h4M-2-9.2h4" fill="none" stroke="#4a3110" stroke-width="1.05" stroke-linecap="round"/>
  </g>`,

  // 机场：等轴跑道 + 航空指挥塔台 + 沿跑道斜轴停放的 2.5D 客机
  airport: `<g stroke="var(--mp-wall-line)" stroke-width=".7" stroke-linejoin="round">
    <polygon points="-20,1 6,-12 16,-7 -10,6" fill="#555e69" stroke="#363c44"/>
    <line x1="-13" y1="2.5" x2="9" y2="-8.5" stroke="#efe9dc" stroke-width="1.15" stroke-dasharray="3.2 2.4"/>
    <g transform="translate(-8,-10)">
      <polygon points="-5,0 0,2.5 0,-12 -5,-14.5" fill="#ede7db"/>
      <polygon points="5,0 0,2.5 0,-12 5,-14.5" fill="#c7bfb0"/>
      <polygon points="-6.8,-14.5 0,-11.1 0,-15.5 -6.8,-18.9" fill="#6ea2c4"/>
      <polygon points="6.8,-14.5 0,-11.1 0,-15.5 6.8,-18.9" fill="#497694"/>
      <polygon points="-7.2,-18.9 0,-22.5 7.2,-18.9 0,-15.3" fill="#dcd5c7"/>
      <line x1="0" y1="-22.5" x2="0" y2="-27.2" stroke="#ebd08c" stroke-width="1.2" stroke-linecap="round"/>
      <circle cx="0" cy="-27.8" r="1.2" fill="#c94a55" stroke="none"/>
    </g>
    <g transform="translate(3,-1)">
      <ellipse cx="0" cy="1.8" rx="9" ry="3.5" fill="#23282e" opacity=".32" stroke="none"/>
      <path d="M-8 1.6L7.5-6.2q2.6-1.2 3.2-0.2t-1.6 2.2L-6.4 3.6Z" fill="#f7f4ee"/>
      <path d="M-2.2-1.2L-10.5-4.4l2.4-1.4L1.4-2.8Z" fill="#608fb3"/>
      <path d="M1.2-0.6L9.4 1.6l-2.4 1.3L-2 0.8Z" fill="#4c7ba3"/>
      <path d="M-6.4 0.8L-9.8-3.8l2-1L-4 0Z" fill="#bc4752"/>
    </g>
  </g>`,

  // 道具屋：双层复古卡店 + 贴合斜墙的烟熏紫条纹遮阳篷 + 温暖橱窗 + 屋檐鎏金卡牌招牌
  shop: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-13.5,-12.5 0,-5.75 0,7.5 -13.5,0.75" fill="var(--mp-wall-l)"/>
    <polygon points="13.5,-12.5 0,-5.75 0,7.5 13.5,0.75" fill="var(--mp-wall-r)"/>
    <polygon points="-15,-12.5 0,-20 15,-12.5 0,-5" fill="#7c5c99"/>
    <polygon points="0,-20 15,-12.5 0,-5" fill="#593e73"/>
    <path d="M-11-1.5l8 4v4.6l-8-4Z" fill="var(--mp-win)" stroke="var(--mp-win-frame)" stroke-width=".55"/>
    <path d="M3.6 0.8l4.4-2.2v5.8L3.6 6.6Z" fill="#6e4b34" stroke="var(--mp-wall-line)" stroke-width=".55"/>
    <polygon points="-13.8,-4 -0.4,2.7 -3.4,4.2 -16.8,-2.5" fill="#7c5c99"/>
    <path d="M-11.2-2.7l-3 1.5M-8.2-1.2l-3 1.5M-5.2 0.3l-3 1.5M-2.2 1.8l-3 1.5" stroke="#f5ede0" stroke-width="1.6"/>
    <polygon points="-11,-12.5 -7.5,-14.2 -7.5,-10 -11,-8.3" fill="var(--mp-wall-l)"/>
    <g transform="translate(0,-23.5)">
      <path d="M-3.1-5h4.4q1.4 0 1.4 1.4v6.4q0 1.4-1.4 1.4h-4.4q-1.4 0-1.4-1.4v-6.4q0-1.4 1.4-1.4Z" transform="rotate(-10)" fill="#f5ede0" stroke="#593e73" stroke-width=".85"/>
      <path d="M-.1-4.6h4.4q1.4 0 1.4 1.4v6.4q0 1.4-1.4 1.4h-4.4q-1.4 0-1.4-1.4v-6.4q0-1.4 1.4-1.4Z" transform="rotate(8)" fill="#ebd08c" stroke="#593e73" stroke-width=".85"/>
      <path d="M2.2-2.2l.9 1.9 1.9.9-1.9.9-.9 1.9-.9-1.9-1.9-.9 1.9-.9Z" fill="#8f2b38" stroke="none"/>
    </g>
  </g>`,

  // 监狱：带垛口石堡拘留所 + 后角瞭望塔警灯 + 严丝合缝铁窗铁门
  jail: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-14.5,-10.5 0,-3.25 0,7.5 -14.5,0.25" fill="#c2bdb4"/>
    <polygon points="14.5,-10.5 0,-3.25 0,7.5 14.5,0.25" fill="#99948b"/>
    <polygon points="-14.5,-10.5 0,-17.75 14.5,-10.5 0,-3.25" fill="#aba69d"/>
    <polygon points="-12,-10.5 0,-16.5 12,-10.5 0,-4.5" fill="#7d7870"/>
    <g transform="translate(0,-14.5)">
      <polygon points="-5.5,-7 0,-4.25 0,3 -5.5,0.25" fill="#c8c3ba"/>
      <polygon points="5.5,-7 0,-4.25 0,3 5.5,0.25" fill="#948f87"/>
      <polygon points="-6,-7 0,-10 6,-7 0,-4" fill="#8c363f"/>
      <circle cx="0" cy="-10.8" r="2.2" fill="#e6a345" stroke="#5e2a20" stroke-width=".7"/>
    </g>
    <path d="M-11.8-4.5l4.4 2.2v4.8l-4.4-2.2Z M-5.8-1.5l4.4 2.2v4.8l-4.4-2.2Z" fill="#2c2623"/>
    <path d="M-10.3-3.7v4.8M-8.8-3v4.8M-4.3-0.7v4.8M-2.8 0v4.8" stroke="#e8e2d6" stroke-width=".85"/>
    <path d="M4.2 0.2l5.6-2.8v6.2l-5.6 2.8Z" fill="#2c2623"/>
    <path d="M6-0.7v6.2M8-1.7v6.2" stroke="#e8e2d6" stroke-width=".95"/>
  </g>`,

  // 港口：等轴木栈码头 + 红白条纹灯塔 + 沿码头停泊的 2.5D 渡轮
  port: `<g stroke="var(--mp-wall-line)" stroke-width=".7" stroke-linejoin="round">
    <polygon points="0,-9.5 19,0 0,9.5 -19,0" fill="#52869e" stroke="#396073"/>
    <polygon points="-19,0 0,-9.5 6,-6.5 -13,3" fill="#c49d6e"/>
    <polygon points="-13,3 6,-6.5 6,-4.2 -13,5.3" fill="#8c6b45"/>
    <g transform="translate(-5,-7.5)">
      <polygon points="-3.6,0 3.6,0 2.5,-13.5 -2.5,-13.5" fill="#f7f2e8"/>
      <polygon points="-3.3,-4 3.3,-4 3,-7.2 -3,-7.2" fill="#bc4752" stroke="none"/>
      <polygon points="-2.7,-10.2 2.7,-10.2 2.5,-12.5 -2.5,-12.5" fill="#bc4752" stroke="none"/>
      <path d="M-2.4-16.5h4.8v3h-4.8Z" fill="#ffe18c"/>
      <polygon points="-3.4,-16.5 0,-19.8 3.4,-16.5" fill="#bc4752"/>
    </g>
    <g transform="translate(5.5,0.5)">
      <polygon points="-7,-1 2.5,-5.75 8.5,-2.75 -1,2" fill="#f7f4ee"/>
      <polygon points="-7,-1 -1,2 -1,4.6 -7,1.6" fill="#3f6b85"/>
      <polygon points="-1,2 8.5,-2.75 8.5,-0.2 -1,4.6" fill="#2c4e63"/>
      <polygon points="-4,-2.5 1.8,-5.4 5,-3.8 -0.8,-0.9" fill="#d9e7f0"/>
      <path d="M-.6-8.2h2.4v4.2h-2.4Z" fill="#bc4752"/>
    </g>
    <path d="M-2 7q4-1.5 8 0M4 4.5q3.5-1.2 7 0" fill="none" stroke="#c8e7f5" stroke-width=".95" stroke-linecap="round" opacity=".75"/>
  </g>`,

  // 魔法屋：等轴星象石屋 + 紫晶尖顶 + 鎏金星环与悬空星芒
  magic: `<g stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-11.5,-7 0,-1.25 0,7.5 -11.5,1.75" fill="#e6dfd2"/>
    <polygon points="11.5,-7 0,-1.25 0,7.5 11.5,1.75" fill="#bfb7a8"/>
    <path d="M3 1.2l4.4-2.2v5.4L3 6.6Z" fill="#7c56a8" stroke="#ebd08c" stroke-width=".65"/>
    <path d="M-7.5-1.8l3.2 1.6v3.2l-3.2-1.6Z" fill="#ebd08c" stroke="#593e73" stroke-width=".5"/>
    <polygon points="-14,-7 0,-26.5 0,0" fill="#78569c"/>
    <polygon points="14,-7 0,-26.5 0,0" fill="#523770"/>
    <path d="M-11.2-9.5Q0-4.2 11.2-9.5" fill="none" stroke="#ebd08c" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M0-33.5l1.6 3.4 3.4 1.6-3.4 1.6L0-23.5l-1.6-3.4-3.4-1.6 3.4-1.6Z" fill="#f2d68a" stroke="#634517" stroke-width=".6"/>
    <circle cx="-7.5" cy="-24" r="1.1" fill="#f2d68a" stroke="none"/>
    <circle cx="8" cy="-22" r="1" fill="#f2d68a" stroke="none"/>
  </g>`,

  // 宝箱、新闻、机会、命运：统一落稳格心
  chest: `<g transform="translate(0,4)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-11,-7 0,-1.5 0,5.5 -11,0" fill="#c7953e"/>
    <polygon points="11,-7 0,-1.5 0,5.5 11,0" fill="#9c7026"/>
    <polygon points="-11.5,-7 0,-12.8 11.5,-7 0,-1.2" fill="#e0b55e"/>
    <path d="M-11-4.5 0 1 11-4.5" fill="none" stroke="#8f2b38" stroke-width="2"/>
    <path d="M-1-1h2q.8 0 .8.8v2.2q0 .8-.8.8h-2q-.8 0-.8-.8v-2.2q0-.8.8-.8Z" fill="#ebd08c"/>
  </g>`,
  news: `<g transform="translate(0,4)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <polygon points="-12,-2 1,-8.5 12,-3 -1,3.5" fill="#d9d0be"/>
    <polygon points="-12,-4.5 1,-11 12,-5.5 -1,1" fill="#f5efe2"/>
    <path d="M-7-4.5L1-8.5M-4.5-2.8L4.5-7.3M-2-1.2L6.5-5.5" stroke="#7d6445" stroke-width="1.35" stroke-linecap="round"/>
  </g>`,
  chance: `<g transform="translate(0,3)" stroke="var(--mp-wall-line)" stroke-width=".75">
    <ellipse cx="0" cy="2" rx="9" ry="4.5" fill="#2c2420" opacity=".25" stroke="none"/>
    <circle cy="-8" r="10.2" fill="#4c7ba3"/>
    <path d="M-3.5-11a3.6 3.6 0 1 1 5.5 2.9L0-6.2v.9m0 2.1v1.4" stroke="#f7f2e8" stroke-width="2" fill="none" stroke-linecap="round"/>
  </g>`,
  fate: `<g transform="translate(0,3)" stroke="var(--mp-wall-line)" stroke-width=".75" stroke-linejoin="round">
    <ellipse cx="0" cy="2" rx="8.5" ry="4.2" fill="#2c2420" opacity=".25" stroke="none"/>
    <path d="M0-20 11-8.5 0 3-11-8.5Z" fill="#7c5c99"/>
    <path d="M0-14.5v7.8m0 2.2v1.6" stroke="#f7f2e8" stroke-width="2.4" stroke-linecap="round"/>
  </g>`,
};
