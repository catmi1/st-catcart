// 方案 A 建筑图录，保留原稿屋顶、窗格、檐口和塔尖坐标。
export const art = {
  land0: `<polygon points="0,-9 15,0 0,9 -15,0" fill="none" stroke="var(--spa-gold)" stroke-width="1.1" stroke-dasharray="3 2"/>`,
  land1: `<g transform="translate(0,-6)">
    <polygon points="-10,-2 0,3 0,11 -10,6" fill="var(--mp-wall-l)"/>
    <polygon points="10,-2 0,3 0,11 10,6" fill="var(--mp-wall-r)"/>
    <polygon points="-12,-2 0,-12 12,-2 0,4" fill="var(--mp-bright)"/>
    <polygon points="0,-12 12,-2 0,4" fill="var(--mp-dark)"/>
    <rect x="-6" y="2" width="3.2" height="3.6" fill="var(--mp-win)"/>
    </g>`,
  land2: `<g transform="translate(0,-8)">
    <polygon points="-12,-8 0,-2 0,11 -12,5" fill="var(--mp-wall-l)"/>
    <polygon points="12,-8 0,-2 0,11 12,5" fill="var(--mp-wall-r)"/>
    <polygon points="-14,-8 0,-18 14,-8 0,-1" fill="var(--mp-bright)"/>
    <polygon points="0,-18 14,-8 0,-1" fill="var(--mp-dark)"/>
    <rect x="-9" y="-3" width="3" height="2.8" fill="var(--mp-win)"/>
    <rect x="-4" y="-1" width="3" height="2.8" fill="var(--mp-win)"/>
    <rect x="-9" y="2" width="3" height="2.8" fill="var(--mp-win)"/>
    <rect x="3" y="0" width="3" height="3" fill="var(--mp-win)"/>
    </g>`,
  land3: `<g transform="translate(0,-8)">
    <polygon points="-12,-16 0,-10 0,10 -12,4" fill="var(--mp-wall-l)"/>
    <polygon points="12,-16 0,-10 0,10 12,4" fill="var(--mp-wall-r)"/>
    <polygon points="-13,-16 0,-22 13,-16 0,-10" fill="var(--mp-bright)"/>
    <rect x="-9" y="-11" width="3" height="2.5" fill="var(--mp-win)"/><rect x="-4" y="-8.5" width="3" height="2.5" fill="var(--mp-win)"/>
    <rect x="-9" y="-5" width="3" height="2.5" fill="var(--mp-win)"/><rect x="-4" y="-2.5" width="3" height="2.5" fill="var(--mp-win)"/>
    <rect x="3" y="-9" width="3" height="2.5" fill="var(--mp-win)"/><rect x="3" y="-3" width="3" height="2.5" fill="var(--mp-win)"/>
    </g>`,
  land4: `<g transform="translate(0,-6)">
    <polygon points="-11,-24 0,-18 0,8 -11,2" fill="var(--mp-bright)"/>
    <polygon points="11,-24 0,-18 0,8 11,2" fill="var(--mp-dark)"/>
    <polygon points="-11,-24 0,-30 11,-24 0,-18" fill="var(--spa-gold)"/>
    <line x1="-9" y1="-17" x2="-2" y2="-13.5" stroke="var(--mp-win)" stroke-width="1.8"/>
    <line x1="-9" y1="-11" x2="-2" y2="-7.5" stroke="var(--mp-win)" stroke-width="1.8"/>
    <line x1="-9" y1="-5" x2="-2" y2="-1.5" stroke="var(--mp-win)" stroke-width="1.8"/>
    <line x1="2" y1="-13.5" x2="9" y2="-17" stroke="var(--mp-win)" stroke-width="1.5" opacity="0.8"/>
    <line x1="2" y1="-7.5" x2="9" y2="-11" stroke="var(--mp-win)" stroke-width="1.5" opacity="0.8"/>
    </g>`,
  land5: `<g transform="translate(0,-4)">
    <polygon points="-10,-26 0,-21 0,6 -10,1" fill="var(--mp-bright)"/>
    <polygon points="10,-26 0,-21 0,6 10,1" fill="var(--mp-dark)"/>
    <polygon points="-6,-34 0,-31 0,-22 -6,-25" fill="var(--spa-gold)"/>
    <polygon points="6,-34 0,-31 0,-22 6,-25" fill="var(--spa-warn)"/>
    <line x1="0" y1="-34" x2="0" y2="-40" stroke="var(--spa-gold)" stroke-width="1.8"/>
    <line x1="-8" y1="-19" x2="-2" y2="-16" stroke="var(--mp-win)" stroke-width="1.6"/>
    <line x1="-8" y1="-13" x2="-2" y2="-10" stroke="var(--mp-win)" stroke-width="1.6"/>
    <line x1="-8" y1="-7" x2="-2" y2="-4" stroke="var(--mp-win)" stroke-width="1.6"/>
    </g>`,
  hotel: `<g transform="translate(0,-14)">
    <polygon points="-13,-12 0,-5 0,10 -13,3" fill="var(--spa-good)"/>
    <polygon points="13,-12 0,-5 0,10 13,3" fill="var(--spa-seat-1)"/>
    <polygon points="-13,-12 0,-19 13,-12 0,-5" fill="var(--spa-good)"/>
    <polygon points="-11,-1 0,5 5,2 -6,-4" fill="var(--spa-gold)"/>
    <rect x="-9" y="-8" width="3" height="2.6" fill="var(--mp-win)"/>
    <rect x="-4" y="-5" width="3" height="2.6" fill="var(--mp-win)"/>
    <rect x="4" y="-6" width="3" height="2.6" fill="var(--mp-win)"/>
    </g>`,
  lab: `<ellipse cx="0" cy="-2" rx="12" ry="6" fill="var(--mp-wall-r)"/>
    <path d="M -12 -2 A 12 12 0 0 1 12 -2 Z" fill="var(--spa-bar-clean)"/>
    <path d="M 0 -14 A 12 12 0 0 1 12 -2 L 0 -2 Z" fill="var(--spa-seat-0)"/>
    <line x1="0" y1="-14" x2="0" y2="-22" stroke="var(--spa-gold)" stroke-width="1.5"/>
    <circle cx="0" cy="-23" r="2.2" fill="var(--spa-gold)"/>`,
  park: `<ellipse cx="0" cy="0" rx="12" ry="6" fill="var(--spa-bar-clean)" opacity="0.6"/>
    <circle cx="-10" cy="-9" r="6" fill="var(--spa-seat-1)"/><circle cx="10" cy="-8" r="5.5" fill="var(--spa-seat-1)"/>
    <circle cx="0" cy="-14" r="6.5" fill="var(--spa-good)"/>`,
  mall: `<polygon points="-15,-10 0,-2 0,8 -15,0" fill="var(--mp-wall-l)"/>
    <polygon points="15,-10 0,-2 0,8 15,0" fill="var(--mp-wall-r)"/>
    <path d="M -15 -10 Q 0 -24 15 -10 L 0 -2 Z" fill="var(--spa-gold)"/>`,
  hospital: `<polygon points="-12,-14 0,-8 0,7 -12,1" fill="var(--mp-wall-l)"/>
    <polygon points="12,-14 0,-8 0,7 12,1" fill="var(--mp-wall-r)"/>
    <polygon points="-12,-14 0,-20 12,-14 0,-8" fill="var(--spa-bad)"/>
    <rect x="-2" y="-17.5" width="4" height="7" fill="var(--spa-accent)"/>
    <rect x="-5.5" y="-15.5" width="11" height="3" fill="var(--spa-accent)"/>`,
  bank: `<g transform="translate(0,-14)">
    <polygon points="-13,-4 0,-11 13,-4 0,3" fill="var(--spa-gold)"/>
    <polygon points="-11,-3 0,3 0,11 -11,5" fill="var(--mp-wall-l)"/>
    <polygon points="11,-3 0,3 0,11 11,5" fill="var(--mp-wall-r)"/>
    <line x1="-7" y1="-1" x2="-7" y2="7" stroke="var(--spa-border)" stroke-width="1.3"/>
    <line x1="-3" y1="1" x2="-3" y2="9" stroke="var(--spa-border)" stroke-width="1.3"/>
    <line x1="4" y1="1" x2="4" y2="9" stroke="var(--spa-border-muted)" stroke-width="1.3"/>
    <line x1="8" y1="-1" x2="8" y2="7" stroke="var(--spa-border-muted)" stroke-width="1.3"/>
    </g>`,
  airport: `<line x1="-18" y1="-8" x2="18" y2="-16" stroke="var(--spa-seat-2)" stroke-width="2" stroke-dasharray="3 2"/>
    <path d="M -3 -16 L 10 -20 L 4 -11 L 9 -8 L 5 -7 L -1 -11 L -8 -8 L -10 -10 L -3 -14 Z" fill="var(--spa-text)"/>`,
  shop: `<g transform="translate(0,-12)">
    <polygon points="-9,-2 0,3 0,10 -9,5" fill="var(--mp-wall-l)"/>
    <polygon points="9,-2 0,3 0,10 9,5" fill="var(--mp-wall-r)"/>
    <polygon points="-11,-3 0,-9 11,-3 0,3" fill="var(--spa-seat-2)"/>
    <line x1="-6" y1="-6" x2="5" y2="0" stroke="var(--spa-key-on-fg)" stroke-width="1.6" opacity="0.7"/>
    <line x1="-1" y1="-8" x2="9" y2="-2" stroke="var(--spa-key-on-fg)" stroke-width="1.6" opacity="0.7"/>
    </g>`,
};
Object.assign(art, {
  jail: `<path d="M-14 0v-15h28V0L0 6Z" fill="var(--mp-wall-r)"/><path d="M-12-1v-18h5v17m14 0v-17h5v18" fill="var(--mp-wall-l)"/><path d="M-14-18l5-5 5 5m8 0 5-5 5 5" fill="var(--spa-bad)"/><path d="M-4 1v-12h8V1M0-11V2" stroke="var(--spa-bg)" stroke-width="2" fill="none"/>`,
  port: `<path d="M-16-8h32l-6 9h-19Z" fill="var(--spa-bar-clean)"/><path d="M-9-9v-6H8v6M-2-15v-5h5v5" fill="var(--mp-wall-l)"/><path d="M-17 2q4-3 8 0t8 0t8 0t8 0" stroke="var(--spa-bar-clean)" fill="none"/>`,
  magic: `<path d="M-13 0L0-24 12-1Q0 6-13 0" fill="var(--spa-seat-2)"/><path d="M-10-5Q0 0 10-5M-17 0Q0 6 17 0" stroke="var(--spa-gold)" stroke-width="3"/><path d="M7-23l2 4 4 1-4 2-2 4-1-4-4-2 4-1Z" fill="var(--spa-gold)"/>`,
  chest: `<path d="M-13 0v-11q0-8 8-8H5q8 0 8 8V0Z" fill="var(--spa-warn)" stroke="var(--spa-border)"/><path d="M-13-10h26M0-12v7" stroke="var(--spa-accent)" stroke-width="3"/>`,
  news: `<path d="M-14-17l24-3 3 19-24 3Z" fill="var(--mp-wall-l)"/><path d="M-9-12l15-2m-14 7L7-9M-7-3L8-5" stroke="var(--spa-border)" stroke-width="2"/>`,
  chance: `<circle cy="-9" r="11" fill="var(--spa-bar-clean)"/><path d="M-4-12a4 4 0 1 1 6 3L0-7v1m0 2v2" stroke="var(--spa-bg)" stroke-width="2" fill="none"/>`,
  fate: `<path d="M0-22 12-9 0 3-12-9Z" fill="var(--spa-seat-2)"/><path d="M0-16v9m0 2v2" stroke="var(--spa-key-on-fg)" stroke-width="3"/>`,
});
