/**
 * Rich, beginner-friendly explanation & real SVG tile example catalog
 * for every fan/yaku/extra/multiplier badge across all 4 Mahjong presets
 * (国标 81 番 / 大众 11 番 / 四川 11 番+6 加番 / 日麻 36 役 / 宝牌花牌倍率).
 *
 * Pure data + resolver; hot-reload propagates import.meta.url query string.
 */

const query = new URL(import.meta.url).search;
const { tileFromCode, tilesFromCodes } = await import(
  new URL(`../tiles.js${query}`, import.meta.url).href
);

/**
 * Parses concise group specs into structured tile groups:
 *   "1W 1W 1W | 9T 9T 9T | 东 东 东"
 * Special token prefixes:
 *   - "*3W"   -> highlight with mark '胡' (winning tile)
 *   - "!5W"   -> red five (red: true)
 *   - "@2W"   -> highlight with mark '指示'
 *   - "^3W"   -> highlight with mark '宝'
 *   - "->"    -> renders an arrow separator between groups
 */
function parseTileSpec(spec) {
  if (!spec) return [];
  return String(spec)
    .split('|')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      if (chunk === '->') return { arrow: true, tiles: [] };
      const colonIdx = chunk.indexOf(':');
      let label = '';
      let body = chunk;
      if (colonIdx > 0 && colonIdx <= 8) {
        label = chunk.slice(0, colonIdx).trim();
        body = chunk.slice(colonIdx + 1).trim();
      }
      const tokens = body.split(/\s+/).filter((tok) => Boolean(tok) && tok !== '+');
      const tiles = tokens.map((tok) => {
        let red = false;
        let mark = '';
        let code = tok;
        if (code.startsWith('*')) {
          mark = '胡';
          code = code.slice(1);
        } else if (code.startsWith('!')) {
          red = true;
          code = code.slice(1);
        } else if (code.startsWith('@')) {
          mark = '指示';
          code = code.slice(1);
        } else if (code.startsWith('^')) {
          mark = '宝';
          code = code.slice(1);
        }
        return { tile: tileFromCode(code), red, mark };
      });
      return { label, tiles };
    });
}

function entry(plain, spec, caption, tip = '') {
  return { plain, groups: parseTileSpec(spec), caption, tip };
}

/**
 * Primary catalog keyed by canonical pattern/extra id.
 * Preset-specific overrides live in PRESET_OVERRIDES (`${presetId}:${id}`).
 */
export const FAN_CATALOG = Object.freeze({
  // ======================== 国标 88 番 ========================
  dasixi: entry(
    '凑齐东、南、西、北四组风牌的刻子（3张一样）或杠（4张一样），再配任意一对将牌即可胡出顶级大牌。',
    '东 东 东 | 南 南 南 | 西 西 西 | 北 北 北 | 5W 5W',
    '例：东南西北全成刻子 + 五万一对将',
  ),
  dasanyuan: entry(
    '中、发、白三种箭牌全部凑成刻子（3张）或杠（4张），剩下任意凑一副顺子或刻子再加一对将。',
    '中 中 中 | 发 发 发 | 白 白 白 | 2T 3T 4T | 8B 8B',
    '例：红中、发财、白板三组刻子全齐',
  ),
  lvyise: entry(
    '整副 14 张牌全是“绿色牌”：只能由 2条、3条、4条、6条、8条 和 发财 组成（没有红杠的条子 + 绿发）。',
    '2T 3T 4T | 2T 3T 4T | 6T 6T 6T | 8T 8T 8T | 发 发',
    '例：只用 2/3/4/6/8 条和发财，整手清一色翠绿',
  ),
  jiulianbaodeng: entry(
    '门清状态下，手里凑成同一花色的 111 2345678 999，听该花色 1~9 任意一张（九面听），胡哪张都算九莲宝灯！',
    '1W 1W 1W | 2W 3W 4W | 5W 6W 7W | 8W 9W 9W 9W | *5W',
    '例：万子 1112345678999，再来任意一张万子（如五万）就胡',
    '必须门前清，不能吃、碰或明杠。',
  ),
  sigang: entry(
    '整副牌开出了四副杠（暗杠、明杠、补杠都算），手里只留最后一对将牌胡牌。',
    '1W 1W 1W 1W | 5T 5T 5T 5T | 8B 8B 8B 8B | 东 东 东 东 | 3W 3W',
    '例：四组 4 张一样的杠牌 + 一对将牌',
  ),
  lianqidui: entry(
    '门清状态，同一花色连续 7 个数字各凑一对（如 2~8 万或 1~7 条或 3~9 筒各两张）。',
    '2W 2W | 3W 3W | 4W 4W | 5W 5W | 6W 6W | 7W 7W | 8W 8W',
    '例：二万到八万连续七个对子',
  ),
  shisanyao: entry(
    '特殊牌型：1万、9万、1条、9条、1筒、9筒 + 东南西北中发白，这 13 种幺九字牌各 1 张，再任选其中 1 种多 1 张成对。',
    '1W 9W 1T 9T 1B 9B | 东 南 西 北 中 发 白 | *中',
    '例：13 种幺九与字牌各一张，红中成对胡牌',
    '不走“4副+1对”结构，必须门清。',
  ),

  // ======================== 国标 64 番 ========================
  qingyaojiu: entry(
    '整副牌全部由序数牌的 1 和 9（1万/9万/1条/9条/1筒/9筒）凑成刻子/杠和将牌，不能有字牌和 2~8。',
    '1W 1W 1W | 9W 9W 9W | 1T 1T 1T | 9B 9B 9B | 1B 1B',
    '例：全是 1 和 9 组成的刻子与对子',
  ),
  xiaosixi: entry(
    '东、南、西、北四种风牌里，有 3 种凑成了刻子/杠，第 4 种正好当一对将牌。',
    '东 东 东 | 南 南 南 | 西 西 西 | 3B 4B 5B | 北 北',
    '例：东、南、西三组风刻 + 北风一对将',
  ),
  xiaosanyuan: entry(
    '中、发、白三种箭牌里，有 2 种凑成了刻子/杠，第 3 种正好当一对将牌。',
    '中 中 中 | 发 发 发 | 2W 3W 4W | 6T 7T 8T | 白 白',
    '例：中、发两组刻子 + 白板一对将',
  ),
  ziyise: entry(
    '整副牌一张万、条、筒都没有，全部由风牌（东南西北）和箭牌（中发白）组成。',
    '东 东 东 | 南 南 南 | 中 中 中 | 发 发 发 | 白 白',
    '例：14 张全是字牌',
  ),
  sianke: entry(
    '4 组刻子（或暗杠）全部是自己摸齐的暗刻，没有碰过别人的牌。',
    '2W 2W 2W | 5T 5T 5T | 8B 8B 8B | 东 东 东 | 6W 6W',
    '例：四组自己暗摸凑齐的刻子 + 一对将',
    '最后若点炮胡成刻子，该刻子算明刻，不算四暗刻。',
  ),
  yiseshuanglonghui: entry(
    '同一门花色里，凑出两副 123 顺子、两副 789 顺子，再加该花色的一对 5 当将牌。',
    '1W 2W 3W | 1W 2W 3W | 7W 8W 9W | 7W 8W 9W | 5W 5W',
    '例：全万子，两副 123 + 两副 789 + 五万作将',
  ),

  // ======================== 国标 48 番 ========================
  yisesitongshun: entry(
    '同一门花色里，凑出了 4 副一模一样的顺子（例如 4 副 345 万），再配一对将牌。',
    '3W 4W 5W | 3W 4W 5W | 3W 4W 5W | 3W 4W 5W | 8B 8B',
    '例：四副完全相同的 345 万 + 一对将',
  ),
  yisesijiegao: entry(
    '同一门花色里，凑出 4 个数字连续递增的刻子（如 2万、3万、4万、5万 各 3 张）。',
    '2W 2W 2W | 3W 3W 3W | 4W 4W 4W | 5W 5W 5W | 9T 9T',
    '例：2、3、4、5 万连续四组刻子',
  ),

  // ======================== 国标 32 番 ========================
  yisesibugao: entry(
    '同一门花色里，4 副顺子的起点依次加 1（如 123/234/345/456）或依次加 2（如 123/345/567/789）。',
    '1T 2T 3T | 2T 3T 4T | 3T 4T 5T | 4T 5T 6T | 9W 9W',
    '例：条子 123、234、345、456 四步递进顺子',
  ),
  sanguang: entry(
    '整副牌里一共开了 3 副杠（明杠、暗杠、补杠都算数）。',
    '2W 2W 2W 2W | 6T 6T 6T 6T | 中 中 中 中 | 4B 5B 6B | 9B 9B',
    '例：三组杠牌 + 一组普通牌 + 一对将',
  ),
  hunyaojiu: entry(
    '整副牌全是刻子/杠 + 将牌，且每一张牌都只能是 1、9 或字牌（不含 2~8）。',
    '1W 1W 1W | 9T 9T 9T | 东 东 东 | 中 中 中 | 9B 9B',
    '例：1万、9条、东风、红中刻子 + 9筒将（同时含幺九与字牌）',
  ),

  // ======================== 国标 24 番 ========================
  qidui: entry(
    '门清状态下不凑顺子/刻子，直接凑齐 7 个对子就能胡牌！',
    '1W 1W | 4W 4W | 7W 7W | 2T 2T | 5T 5T | 8B 8B | 中 中',
    '例：7 组两张一样的对子（其中四张同牌可算作两对）',
    '必须门前清，吃碰杠后不能胡七对。',
  ),
  qixingbukao: entry(
    '特殊牌型：东南西北中发白 7 种字牌各 1 张，加上 7 张互不靠张的数牌（三门分别只取 147 / 258 / 369 其中一组）。',
    '1W 4W 7W | 2T 5T | 3B 6B | 东 南 西 北 中 发 白',
    '例：7 种字牌全齐 + 7 张互不相连的 147万/25条/36筒',
  ),
  quanshuangke: entry(
    '整副牌全部是刻子/杠和将牌，而且每个数字都是偶数（只用 2、4、6、8）。',
    '2W 2W 2W | 4W 4W 4W | 6T 6T 6T | 8B 8B 8B | 2B 2B',
    '例：所有刻子与将牌都由偶数 2/4/6/8 组成',
  ),
  qingyise: entry(
    '整副 14 张牌（含吃碰杠）全都是同一门花色（全万、全条或全筒），不能混字牌。',
    '1W 2W 3W | 4W 5W 6W | 7W 8W 9W | 2W 2W 2W | 5W 5W',
    '例：手牌与副露 14 张清一色全是万子',
  ),
  yisesantongshun: entry(
    '同一门花色里，凑出了 3 副完全一样的顺子（例如三副 234 筒）。',
    '2B 3B 4B | 2B 3B 4B | 2B 3B 4B | 6W 7W 8W | 东 东',
    '例：三副一模一样的 234 筒',
  ),
  yisesanjiegao: entry(
    '同一门花色里，凑出 3 个数字连续递增的刻子（如 4条、5条、6条 各 3 张）。',
    '4T 4T 4T | 5T 5T 5T | 6T 6T 6T | 1W 2W 3W | 9B 9B',
    '例：4条、5条、6条连续三组刻子',
  ),
  quand: entry(
    '整副牌里只有 7、8、9 这三种大数字（万、条、筒都行），没有 1~6 也没有字牌。',
    '7W 8W 9W | 7T 8T 9T | 7B 8B 9B | 8W 8W 8W | 9B 9B',
    '例：每一张牌的数字都在 7~9 之间',
  ),
  quanzhong: entry(
    '整副牌里只有 4、5、6 这三种中间数字（万、条、筒都行），没有 1~3、7~9 和字牌。',
    '4W 5W 6W | 4T 5T 6T | 5B 5B 5B | 6W 6W 6W | 4B 4B',
    '例：每一张牌的数字都在 4~6 之间',
  ),
  quanxiao: entry(
    '整副牌里只有 1、2、3 这三种小数字（万、条、筒都行），没有 4~9 也没有字牌。',
    '1W 2W 3W | 1T 2T 3T | 2B 2B 2B | 3W 3W 3W | 1B 1B',
    '例：每一张牌的数字都在 1~3 之间',
  ),

  // ======================== 国标 16 番 ========================
  qinglong: entry(
    '同一门花色凑齐 123、456、789 三副顺子（俗称“一条龙”），剩下任意配 1 副 + 1 对将。',
    '1W 2W 3W | 4W 5W 6W | 7W 8W 9W | 3T 4T 5T | 8B 8B',
    '例：万子从 1 连到 9 组成一条龙',
  ),
  sanseshuanglonghui: entry(
    '两种花色各凑一副 123 和一副 789，再拿第三种花色的一对 5 当将牌。',
    '1W 2W 3W | 7W 8W 9W | 1T 2T 3T | 7T 8T 9T | 5B 5B',
    '例：万子 123+789、条子 123+789、五筒作将',
  ),
  yisesanbugao: entry(
    '同一门花色里，3 副顺子的起点依次加 1（如 234/345/456）或依次加 2（如 123/345/567）。',
    '2W 3W 4W | 3W 4W 5W | 4W 5W 6W | 7T 8T 9T | 白 白',
    '例：万子 234、345、456 依次递进 1 步',
  ),
  quandaiwu: entry(
    '整副牌里的每一副顺子/刻子，以及将牌，全都带着数字 5！',
    '3W 4W 5W | 5T 6T 7T | 4B 5B 6B | 5W 5W 5W | 5B 5B',
    '例：4 副牌和 1 对将里每组都包含 5',
  ),
  santongke: entry(
    '万、条、筒三种花色里，同一个数字各自凑成一组刻子（比如 6万、6条、6筒 各 3 张）。',
    '6W 6W 6W | 6T 6T 6T | 6B 6B 6B | 2W 3W 4W | 东 东',
    '例：万、条、筒三门都有 6 的刻子',
  ),
  sananke: entry(
    '整副牌里有 3 组暗刻（自己摸齐的 3 张同牌或暗杠，不是碰别人的）。',
    '3W 3W 3W | 7T 7T 7T | 9B 9B 9B | 4W 5W 6W | 2T 2T',
    '例：3万、7条、9筒三组都是自己暗摸凑齐的刻子',
  ),

  // ======================== 国标 12 番 ========================
  bukaoo: entry(
    '特殊牌型：14 张牌全部互不相同、互不靠张。三门数牌分别取 147 / 258 / 369 里的牌，再搭任意几张不同字牌凑够 14 张。',
    '1W 4W 7W | 2T 5T 8T | 3B 6B 9B | 东 南 西 中 白',
    '例：万取 147、条取 258、筒取 369 + 5 张不同字牌，无一对一顺',
  ),
  zuhelong: entry(
    '特殊组合：万、条、筒三门分别拿出 147、258、369 这 9 张散牌当成 3 副，再加 1 副普通顺子/刻子和 1 对将即可胡牌。',
    '1W 4W 7W | 2T 5T 8T | 3B 6B 9B | 4W 5W 6W | 发 发',
    '例：147万 + 258条 + 369筒 当 3 副牌 + 普通 456万 + 发财将',
  ),
  dayuwu: entry(
    '整副牌里每一张都是 6、7、8、9 这四个大数字，没有 1~5 也没有字牌。',
    '6W 7W 8W | 7T 8T 9T | 6B 7B 8B | 9W 9W 9W | 6T 6T',
    '例：所有牌的数字都大于 5（仅 6~9）',
  ),
  xiaoyuwu: entry(
    '整副牌里每一张都是 1、2、3、4 这四个小数字，没有 5~9 也没有字牌。',
    '1W 2W 3W | 2T 3T 4T | 1B 2B 3B | 4W 4W 4W | 3B 3B',
    '例：所有牌的数字都小于 5（仅 1~4）',
  ),
  sanfengke: entry(
    '东、南、西、北四种风牌里，凑齐了其中 3 种风牌的刻子（或杠）。',
    '东 东 东 | 南 南 南 | 北 北 北 | 4W 5W 6W | 7T 7T',
    '例：东、南、北三组风牌刻子',
  ),

  // ======================== 国标 8 番 ========================
  hualong: entry(
    '用万、条、筒三种不同花色拼出一条完整的 123 + 456 + 789（每门各出一段）。',
    '1W 2W 3W | 4T 5T 6T | 7B 8B 9B | 5W 5W 5W | 2T 2T',
    '例：万子 123 + 条子 456 + 筒子 789 拼成花龙',
  ),
  tuibudao: entry(
    '整副牌只用“上下翻过来长得一样”的对称牌：1/2/3/4/5/8/9 筒、2/4/5/6/8/9 条及白板。',
    '1B 2B 3B | 3B 4B 5B | 4T 5T 6T | 8B 8B 8B | 白 白',
    '例：只用对称的筒子、条子和白板组成',
  ),
  sansesantongshun: entry(
    '万、条、筒三种花色各有一副相同数字的顺子（例如 345万、345条、345筒）。',
    '3W 4W 5W | 3T 4T 5T | 3B 4B 5B | 8W 8W 8W | 东 东',
    '例：万、条、筒三门各有一副 345 顺子',
  ),
  sansesanjiegao: entry(
    '万、条、筒三种花色各出一副刻子，且数字连续递增（如 3万刻、4条刻、5筒刻）。',
    '3W 3W 3W | 4T 4T 4T | 5B 5B 5B | 7W 8W 9W | 2B 2B',
    '例：3万、4条、5筒三门依次递增的刻子',
  ),
  wufanhe: entry(
    '整副牌吃碰过、有字牌、三门全有，且不满足其他任何番种（连 1 番小番都没沾上），物极必反反而直接给 8 番！',
    '2W 3W 4W | 6T 7T 8T | 3B 3B 3B | 5W 6W *7W | 西 西',
    '例：三门全齐 + 非役风将 + 副露两面点炮胡，零小番反拿 8 番',
    '花牌不影响无番和的判定。',
  ),
  miaoshouhuichun: entry(
    '牌墙只剩最后 1 张非花牌时，你正好把它摸上手并自摸胡牌！',
    '余牌0: 4W 5W *6W | 2T 3T 4T | 7B 8B 9B | 5B 5B',
    '例：摸走牌墙最后一张（六万）当场自摸',
    '已包含自摸，不再重复计自摸 1 番。',
  ),
  haidilaoyue: entry(
    '牌墙摸空后，别家打出的最后一张牌正好给你点炮胡牌！',
    '最后弃牌: 4T 5T *6T | 1W 2W 3W | 8B 8B 8B | 东 东',
    '例：抓完牌墙后，吃住对手打出的最后一张牌（六条）胡牌',
  ),
  gangshangkaihua: entry(
    '开杠（明杠、暗杠或补杠）后从牌墙尾部补摸的那一张牌，直接让你自摸胡牌！',
    '杠: 8W 8W 8W 8W | -> | 补牌胡: 3T 4T *5T',
    '例：开杠八万后，补摸到的五条直接自摸成胡',
    '补花后自摸按普通自摸算，不算杠上开花。',
  ),
  qiangganghu: entry(
    '别家碰出 3 张后又摸到第 4 张准备“补杠”时，这张牌恰好是你听的牌，你可以半路截胡！',
    '对手补杠: 6B 6B 6B + *6B | -> | 截胡: 4B 5B *6B',
    '例：别家补杠六筒瞬间，你正好听六筒直接抢杠胡',
  ),

  // ======================== 国标 6 番 ========================
  pengpenghu: entry(
    '整副牌里一副顺子都没有，4 副全都是 3 张一样的刻子（或杠），再配 1 对将牌。',
    '2W 2W 2W | 5T 5T 5T | 8B 8B 8B | 发 发 发 | 3W 3W',
    '例：四组刻子/杠 + 一对将（见对子多就碰，很容易做）',
  ),
  hunyise: entry(
    '整副牌只留一门数牌（万、条、筒三选一）再搭配字牌（东南西北中发白），其他两门数牌一张都不要。',
    '1T 2T 3T | 4T 5T 6T | 7T 8T 9T | 东 东 东 | 中 中',
    '例：只有条子 + 字牌（东、中），没有万子和筒子',
  ),
  sansesanbugao: entry(
    '万、条、筒三种花色各凑一副顺子，而且起点依次加 1（如 234万、345条、456筒，不支持跨两位）。',
    '2W 3W 4W | 3T 4T 5T | 4B 5B 6B | 8W 8W 8W | 白 白',
    '例：万 234、条 345、筒 456 三门顺子依次递增 1 位',
  ),
  wumenqi: entry(
    '整副牌里同时凑齐了 万、条、筒、风牌（东南西北）、箭牌（中发白）全部五种类型。',
    '1W 2W 3W | 4T 5T 6T | 7B 8B 9B | 东 东 东 | 中 中',
    '例：万、条、筒、风(东)、箭(中)五门一样不少',
  ),
  quanqiuren: entry(
    '4 副牌全部通过吃、碰或明杠亮在桌面上（不能含暗杠），手里只剩最后 1 张单钓将，且靠别人点炮胡牌。',
    '明副露: 1W 2W 3W | 5T 5T 5T | 7B 8B 9B | 东 东 东 | 单钓: 6W *6W',
    '例：四副全明副露，手里单钓六万并胡别人点炮',
  ),
  shuangangang: entry(
    '同一局里自己凑出并开出了 2 副暗杠。',
    '暗杠1: 3W 3W 3W 3W | 暗杠2: 7B 7B 7B 7B',
    '例：手里暗摸凑齐两组 4 张一样的牌并开暗杠',
  ),
  shuangjianke: entry(
    '中、发、白三种箭牌里，凑齐了其中 2 种的刻子或杠。',
    '中 中 中 | 发 发 发 | 2W 3W 4W | 6T 7T 8T | 5B 5B',
    '例：同时拥有红中刻子和发财刻子',
  ),

  // ======================== 国标 4 番 ========================
  quandaiyao: entry(
    '每一副牌和将牌里都至少带有一张 1、9 或字牌（比如 123、789、111、999、东东东都符合）。',
    '1W 2W 3W | 7T 8T 9T | 9B 9B 9B | 东 东 东 | 中 中',
    '例：4 副牌和 1 对将，每组都沾着 1、9 或字牌',
  ),
  buqiuren: entry(
    '全程不吃、不碰、不明杠（门前清），并且最后一张胡牌也是自己摸进来的（自摸）。',
    '全暗手: 2W 3W 4W | 5T 6T 7T | 8B 8B 8B | 3B 4B *5B | 6W 6W',
    '例：不靠别家吃碰，完全自己摸牌自摸胡（已含门前清+自摸）',
  ),
  shuangminggang: entry(
    '同一局里一共开出了 2 副明杠或补杠。',
    '明杠1: 4W 4W 4W 4W | 明杠2: 9T 9T 9T 9T',
    '例：两副明杠（接别家第4张直杠，或碰后再补杠）',
  ),
  hejuezhang: entry(
    '牌河与明副露中已经明摆着出现过 3 张某张牌，你正好胡掉牌堆里仅剩的最后第 4 张！',
    '桌已见3张: 7W 7W 7W | -> | 胡第4张: 5W 6W *7W',
    '例：场上明面已有三张七万，胡进最后一张绝张七万',
  ),

  // ======================== 国标 2 番 ========================
  jianke: entry(
    '红中、发财、白板这三种“箭牌”中，任意凑出 1 组 3 张刻子（或 4 张杠）就 +2 番！',
    '中 中 中 | 发 发 发 | 白 白 白',
    '例：红中、发财、白板任意凑出一组刻子/杠即算箭刻',
  ),
  quanfengke: entry(
    '当前这圈的“圈风牌”（东风圈=东风，南风圈=南风）凑出刻子或杠就 +2 番。',
    '东 东 东 | 南 南 南',
    '例：东风圈时凑出东风刻/杠；南风圈时凑出南风刻/杠',
    '若门风和圈风正好同一张（如东风圈坐东位），会同时计圈风刻 + 门风刻共 4 番！',
  ),
  menfengke: entry(
    '自己座位对应的“门风牌”（庄家=东，下家=南，对家=西，上家=北）凑出刻子或杠就 +2 番。',
    '东 东 东 | 南 南 南 | 西 西 西 | 北 北 北',
    '例：看你头像旁标的是东/南/西/北，凑出对应那张风牌的刻子即加番',
  ),
  menqing: entry(
    '整局没有吃过、碰过、明杠过别人的牌（暗杠不算破门清），点炮胡时计门前清 2 番。',
    '门清点炮: 2W 3W 4W | 5T 6T 7T | 3B 4B *5B | 8W 8W 8W | 6T 6T',
    '例：全部手牌自己摸理，胡别家点炮',
  ),
  pinghu: entry(
    '4 副牌全部是顺子（没有刻子），并且一对将牌必须是数牌（万/条/筒，不能用字牌当将）。',
    '1W 2W 3W | 4W 5W 6W | 3T 4T 5T | 6B 7B 8B | 2B 2B',
    '例：四组顺子 + 一对数牌将（二筒）',
  ),
  siguiyi: entry(
    '没有开杠，但手牌与吃碰里一共凑齐了 4 张相同的牌，分散拆在顺子/刻子/将牌中。',
    '4W 4W 4W | 3W 4W 5W',
    '例：四张四万拆成了“四万刻子”+“345万顺子”，不开杠也加 2 番',
  ),
  shuangtongke: entry(
    '万、条、筒中任意两种花色，同一个数字各自凑出一组刻子/杠（如 5万刻 + 5条刻）。',
    '5W 5W 5W | 5T 5T 5T',
    '例：万子和条子都有 5 的刻子',
  ),
  shuanganke: entry(
    '手里有 2 组自己摸齐的暗刻（或暗杠），不是碰别人来的。',
    '暗刻1: 3W 3W 3W | 暗刻2: 发 发 发',
    '例：两组自己暗摸凑齐的刻子',
  ),
  angang: entry(
    '手里自己摸齐 4 张相同的牌并扣下开杠，算 1 副暗杠。',
    '6T 6T 6T 6T',
    '例：四张一样的牌暗杠（不会破坏门前清）',
  ),
  duanyao: entry(
    '整副牌把所有 1、9 和字牌全踢掉，14 张牌全部是 2~8 的中间数牌。',
    '2W 3W 4W | 5W 6W 7W | 3T 4T 5T | 6B 7B 8B | 4B 4B',
    '例：全是 2~8 的数牌，干干净净没有 1、9 和字牌',
  ),

  // ======================== 国标 1 番 ========================
  yibangao: entry(
    '同一门花色里，有 2 副完全一模一样的顺子（例如两副 456 条）。',
    '4T 5T 6T | 4T 5T 6T',
    '例：两副完全相同的 456 条',
  ),
  xixiangfeng: entry(
    '两种不同花色里，有数字完全相同的 2 副顺子（例如 234万 + 234筒）。',
    '2W 3W 4W | 2B 3B 4B',
    '例：万子和筒子各有一副 234 顺子',
  ),
  lianliu: entry(
    '同一门花色里，2 副顺子正好首尾相连凑成连续 6 张（如 234 + 567）。',
    '2T 3T 4T | 5T 6T 7T',
    '例：条子 234 紧接 567，连成连续 6 张',
  ),
  laoshaofu: entry(
    '同一门花色里，同时拥有开头 123 和结尾 789 这两副顺子。',
    '1B 2B 3B | 7B 8B 9B',
    '例：同门筒子的 123（老）+ 789（少）',
  ),
  yaojiuke: entry(
    '每有 1 组「1 或 9 的序数牌」或「风牌（东南西北）、箭牌（中发白）」的刻子/杠，就 +1 番，可多组累加！',
    '1W 1W 1W | 9T 9T 9T | 东 东 东',
    '例：1万、9条、东风等每凑齐 1 组 3 张刻子（或杠）就算 1 个幺九刻',
    '若已有圈风刻/门风刻/箭刻，对应那组风/箭刻按规则不重复算幺九刻，其他风/幺九刻照常累计。',
  ),
  minggang: entry(
    '接别家打出的第 4 张开直杠，或者碰出 3 张后再摸到第 4 张补杠。',
    '7W 7W 7W 7W',
    '例：开出 1 副明杠或补杠',
  ),
  queyimen: entry(
    '整副牌里，万、条、筒三门花色缺少了其中任意 1 门（只留最多两门数牌）。',
    '2W 3W 4W | 5W 6W 7W | 3T 4T 5T | 8T 8T 8T | 中 中',
    '例：只有万子和条子（+字牌），整手一张筒子都没有',
  ),
  wuzi: entry(
    '整副牌里一张字牌（东南西北中发白）都没有，全部是万、条、筒数牌。',
    '1W 2W 3W | 4T 5T 6T | 7B 8B 9B | 2W 2W 2W | 9T 9T',
    '例：只有万/条/筒，不含东南西北中发白',
  ),
  bianzhang: entry(
    '手里拿着 1 和 2 单等 3，或者拿着 8 和 9 单等 7，且正好胡进这张边张。',
    '1W 2W *3W | 或: *7T 8T 9T',
    '例：12万只能等3万，89条只能等7条（不是两面听）',
  ),
  kanzhang: entry(
    '手里拿着隔着 1 个数字的两张牌（如 4 和 6），正好胡进夹在正中间的那张（如 5）。',
    '4B *5B 6B',
    '例：拿着 4筒、6筒，正好胡进中间嵌着的 5筒',
  ),
  danqidiao: entry(
    '4 副牌都已成组，手里只剩 1 张孤牌单等配成一对将，并正好胡进这张将牌。',
    '单钓将: 5W *5W',
    '例：手里单留一张五万，摸进或胡到第二张五万凑成对子',
  ),
  zimo: entry(
    '最后一张胡牌是自己从牌墙摸进来的，不是靠别家点炮。',
    '自摸胡: 6T 7T *8T',
    '例：自己摸到听口牌（如八条）当场胡牌',
  ),
  huapai: entry(
    '春夏秋冬、梅兰竹菊共 8 张花牌；摸到会自动亮出补牌，胡牌时每张花牌额外 +1 番。',
    '春 夏 秋 冬 | 梅 兰 竹 菊',
    '例：任意摸到一张花牌，胡牌结算即 +1 番',
    '花牌只计入最终支付分数，不计入国标 8 番起胡门槛！',
  ),

  // ======================== 大众麻将专属 ID ========================
  thirteen_orphans: entry(
    '特殊顶级牌型：1/9万、1/9条、1/9筒 + 东南西北中发白 13 种牌各 1 张，再任选 1 种多 1 张成对。',
    '1W 9W 1T 9T 1B 9B | 东 南 西 北 中 发 白 | *中',
    '例：13 种幺九与字牌各 1 张 + 任意 1 对',
    '吃掉其他所有基础牌型，必须门清。',
  ),
  big_three_dragons: entry(
    '红中、发财、白板全部凑齐 3 张刻子（或杠），再配任意 1 副牌 + 1 对将。',
    '中 中 中 | 发 发 发 | 白 白 白 | 3W 4W 5W | 8T 8T',
    '例：中、发、白三组刻子全齐',
  ),
  pure_one_suit: entry(
    '整副牌全都是同一门数牌（全万、全条或全筒），一张字牌和其他花色都没有。',
    '1T 2T 3T | 4T 5T 6T | 7T 8T 9T | 5T 5T 5T | 2T 2T',
    '例：14 张全是条子',
  ),
  luxury_seven_pairs: entry(
    '门清凑齐 7 个对子，且里面至少有 1 组 4 张一样的牌（未开杠，当成两对用）。',
    '四张同牌: 5W 5W 5W 5W | 2T 2T | 6T 6T | 8B 8B | 东 东 | 中 中',
    '例：七对里藏着四张一样的五万，直接升级豪华七对',
  ),
  small_three_dragons: entry(
    '中、发、白里凑齐 2 组刻子/杠，第 3 种作一对将牌。',
    '中 中 中 | 白 白 白 | 2B 3B 4B | 5W 6W 7W | 发 发',
    '例：红中、白板成刻 + 发财作将',
  ),
  all_pungs: entry(
    '4 副牌全是 3 张一样的刻子（或杠）加一对将，没有顺子。',
    '3W 3W 3W | 6T 6T 6T | 9B 9B 9B | 东 东 东 | 5W 5W',
    '例：四组刻子/杠 + 一对将',
  ),
  seven_pairs: entry(
    '门清凑齐 7 个对子直接胡牌，不需要凑顺子或刻子。',
    '1W 1W | 4W 4W | 3T 3T | 7T 7T | 2B 2B | 9B 9B | 白 白',
    '例：任意 7 对牌',
  ),
  mixed_one_suit: entry(
    '整副牌只保留一门数牌（万/条/筒选其一）再搭配字牌（东南西北中发白）。',
    '1B 2B 3B | 4B 5B 6B | 8B 8B 8B | 南 南 南 | 中 中',
    '例：筒子 + 字牌，没有万子和条子',
  ),
  pure_straight: entry(
    '同一门花色凑齐 123、456、789 三组顺子，连成完整的一条龙。',
    '1W 2W 3W | 4W 5W 6W | 7W 8W 9W | 3T 4T 5T | 6B 6B',
    '例：万子 1 到 9 一条龙',
  ),
  all_melded: entry(
    '4 副牌全部吃/碰/明杠亮出（不含暗杠），手里单钓 1 张并胡别人点炮。',
    '明副露: 2W 3W 4W | 6T 6T 6T | 7B 8B 9B | 中 中 中 | 单钓: 5W *5W',
    '例：四组全明副露，手里单钓点炮胡',
  ),
  ping_hu: entry(
    '凑齐基本的“4 副顺子/刻子 + 1 对将”即可胡牌，是大众麻将的基础兜底牌型。',
    '1W 2W 3W | 4T 5T 6T | 8B 8B 8B | 5W 6W *7W | 2T 2T',
    '例：四副成组 + 一对将（若同时命中清一色/碰碰胡等大牌会自动由大牌替代）',
  ),

  // ======================== 四川麻将专属 ID ========================
  longqidui: entry(
    '门清七对里包含至少 1 组 4 张一样的牌（未开杠），相当于“七对 + 1 根”，直接算 3 番！',
    '龙根: 6W 6W 6W 6W | 2W 2W | 8W 8W | 3T 3T | 5T 5T | 9T 9T',
    '例：七对里藏有四张六万（若有第二组 4 张同牌会额外再计根）',
  ),
  qingdui: entry(
    '清一色 + 碰碰胡合体！整副牌全是同一门花色，而且 4 副全都是刻子/杠加一对将。',
    '1T 1T 1T | 4T 4T 4T | 6T 6T 6T | 8T 8T 8T | 2T 2T',
    '例：全条子且四组全刻子/杠 + 一对将',
  ),
  jiangdui: entry(
    '四川超强牌型：全部由 2、5、8 这三个“将牌数字”组成的碰碰胡（万/条/筒均可）！',
    '2W 2W 2W | 5W 5W 5W | 8T 8T 8T | 2B 2B 2B | 5B 5B',
    '例：每一张牌都只能是 2、5 或 8，且全是刻子/杠和将',
  ),
  qingqidui: entry(
    '同一门花色凑齐 7 个对子（清一色 + 七对），直接 4 番起步，带一根就满封顶 5 番！',
    '1B 1B | 2B 2B | 4B 4B | 5B 5B | 7B 7B | 8B 8B | 9B 9B',
    '例：七个对子全都是筒子',
  ),
  jingoudiao: entry(
    '4 副牌全部碰出或明杠亮在桌上，手里只剩最后 1 张牌单钓成对胡牌（俗称大单钓）。',
    '副露: 2W 2W 2W | 5T 5T 5T | 7T 7T 7T | 9B 9B 9B | 单钓: 4W *4W',
    '例：四组明副露 + 手里单钓四万成胡',
  ),
  shibaluohan: entry(
    '极罕见大牌：整副牌一共开了 4 副杠（共 18 张牌），再加一对将胡牌。',
    '1W 1W 1W 1W | 4T 4T 4T 4T | 7T 7T 7T 7T | 9B 9B 9B 9B | 5W 5W',
    '例：四副杠牌 + 一对将牌',
  ),
  gen: entry(
    '手牌与副露里，每凑齐 4 张完全相同的牌就算 1 根（开杠或暗抱在手里都算），每根 +1 番可叠加！',
    '暗抱4张: 5T 5T 5T 5T | 或开杠: 8B 8B 8B 8B',
    '例：4 张五条哪怕拆在顺子/刻子里也算 1 根，开杠同样算根',
  ),
  gangshangpao: entry(
    '别家刚开完杠，补摸牌后打出的那张牌正好点炮给你胡牌，额外 +1 番！',
    '对手杠后打出: *4T | -> | 你胡: 2T 3T *4T',
    '例：别家开杠后马上打出四条，你正好胡这张四条',
  ),

  // ======================== 日本麻将专属 ID ========================
  riichi: entry(
    '日麻最常用真役：门清听牌后交 1000 点宣言立直，手牌锁定自动摸切，胡牌保底 1 番还能翻里宝牌！',
    '立直听牌: 1W 2W 3W | 4W 5W 6W | 7T 8T 9T | 2B 3B *4B | 9B 9B',
    '例：不吃不碰凑齐听牌后点「立直」，胡牌直接算 1 番真役',
  ),
  double_riichi: entry(
    '开局第一巡（在任何人吃碰杠之前）起手就已经听牌并直接立直，价值 2 番！',
    '第一巡听牌: 2W 3W 4W | 5T 6T 7T | 3B 4B 5B | 7W 8W *9W | 东 东',
    '例：刚发完牌第一巡就听牌宣言立直',
  ),
  ippatsu: entry(
    '宣言立直后，在接下来 1 巡之内（期间无人吃碰杠）立刻自摸或荣和，额外白送 1 番！',
    '立直1巡内胡: 4T 5T *6T',
    '例：立直刚喊完，一圈内马上摸到或别人打出六条胡牌',
  ),
  tsumo: entry(
    '门前清（未吃、未碰、未明杠）状态下自己摸进胡牌张自摸和牌，日麻自带 1 番真役！',
    '门清自摸: 2W 3W 4W | 5T 6T 7T | 3B 4B *5B | 8W 8W 8W | 9T 9T',
    '例：全程没吃碰明杠，自己摸进五筒胡牌',
  ),
  tanyao: entry(
    '整副牌全由 2~8 的数牌组成，一张 1、9 和字牌都没有；日麻吃碰后也能胡，新手最稳！',
    '2W 3W 4W | 5W 6W 7W | 3T 4T 5T | 6B 7B 8B | 4B 4B',
    '例：全都是 2~8，吃碰副露同样保留 1 番',
  ),
  yakuhai: entry(
    '凑出 中/发/白、当前场风（如东风场=东）或自己门风的 3 张刻子（或杠），每组直接 +1 番真役！',
    '中 中 中 | 发 发 发 | 白 白 白 | 东 东 东',
    '例：碰出红中/发财/白板或对应风牌刻子，立刻锁定有役',
  ),
  pinfu: entry(
    '日麻经典 1 番役：门清 + 四副全是顺子 + 将牌不是役牌（不能用中发白/场风/门风当将）+ 最后两面听牌。',
    '1W 2W 3W | 4T 5T 6T | 6B 7B 8B | 两面听: 4W 5W *6W | 2T 2T',
    '例：门清四顺子 + 二条非役牌将 + 45万两面等36万',
  ),
  iipeikou: entry(
    '门清状态下，同一花色凑出 2 副完全相同的顺子（例如两副 345 万）。',
    '3W 4W 5W | 3W 4W 5W',
    '例：门清手里有两副一模一样的 345 万',
    '吃碰明杠破门清后不计一杯口。',
  ),
  chankan: entry(
    '别家加杠（补杠）的那张牌正好是你的听口，半路抢杠荣和 +1 番！',
    '对手补杠: 7T 7T 7T + *7T | -> | 截胡: 5T 6T *7T',
    '例：抢胡对手补杠的七条',
  ),
  rinshan: entry(
    '开杠后从岭上（王牌区）摸进的补牌直接自摸和牌，+1 番！',
    '开杠: 5B 5B 5B 5B | -> | 岭上自摸: 2W 3W *4W',
    '例：杠五筒后补牌摸到四万直接胡',
  ),
  haitei: entry(
    '摸走牌墙最后一张牌并当场自摸和牌，+1 番！',
    '最后1张自摸: 6W 7W *8W',
    '例：海底最后一张摸到八万自摸',
  ),
  houtei: entry(
    '牌墙摸空后，胡掉别家打出的最后一张弃牌，+1 番！',
    '最后1张荣和: 3B 4B *5B',
    '例：吃住河底最后一张弃牌五筒荣和',
  ),
  chiitoitsu: entry(
    '门清凑齐 7 个互不相同的对子，2 番固定 25 符！',
    '1W 1W | 5W 5W | 2T 2T | 7T 7T | 4B 4B | 9B 9B | 中 中',
    '例：7 组互不相同的对子（日麻七对 4 张同牌不算两对）',
  ),
  chanta: entry(
    '4 副牌和 1 对将里，每一组都带着 1、9 或字牌，且必须含顺子和字牌。',
    '1W 2W 3W | 7T 8T 9T | 9B 9B 9B | 东 东 东 | 白 白',
    '例：每副牌和将牌都带 1/9 或字牌',
    '门清 2 番，吃碰明杠后降为 1 番（喰い下がり）。',
  ),
  ittsuu: entry(
    '同一门花色凑齐 123、456、789 三组顺子（即“一条龙”）。',
    '1T 2T 3T | 4T 5T 6T | 7T 8T 9T | 5W 5W 5W | 8B 8B',
    '例：条子 123 + 456 + 789 一气通贯',
    '门清 2 番，吃碰明杠后降为 1 番。',
  ),
  sanshoku_doujun: entry(
    '万、条、筒三种花色各有一副完全相同数字的顺子（例如 456万、456条、456筒）。',
    '4W 5W 6W | 4T 5T 6T | 4B 5B 6B | 2W 2W 2W | 东 东',
    '例：万、条、筒各有一副 456 顺子',
    '门清 2 番，吃碰明杠后降为 1 番。',
  ),
  sanshoku_doukou: entry(
    '万、条、筒三种花色各有一组相同数字的刻子/杠（副露也不降番，稳拿 2 番）。',
    '7W 7W 7W | 7T 7T 7T | 7B 7B 7B | 2T 3T 4T | 5W 5W',
    '例：万、条、筒三门都有 7 的刻子',
  ),
  toitoi: entry(
    '4 副牌全部是刻子/杠 + 1 对将（即碰碰胡），副露也能稳拿 2 番。',
    '2W 2W 2W | 5T 5T 5T | 8B 8B 8B | 中 中 中 | 9W 9W',
    '例：四组刻子/杠 + 一对将',
  ),
  sanankou: entry(
    '手里有 3 组自己摸齐的暗刻（或暗杠），另 1 副可吃可碰，稳拿 2 番。',
    '暗刻: 2W 2W 2W | 6T 6T 6T | 9B 9B 9B | 4W 5W 6W | 白 白',
    '例：三组自己暗摸齐的刻子',
  ),
  sankantsu: entry(
    '整局开出 3 副杠（明杠、暗杠、补杠都算），稳拿 2 番。',
    '1W 1W 1W 1W | 5T 5T 5T 5T | 发 发 发 发 | 3B 4B 5B | 8B 8B',
    '例：三组杠牌 + 普通一组 + 将牌',
  ),
  shousangen: entry(
    '中、发、白里有 2 组刻子/杠 + 第 3 种作将牌（实际结算还会叠加 2 个役牌，保底 4 番！）。',
    '中 中 中 | 发 发 发 | 3W 4W 5W | 6T 7T 8T | 白 白',
    '例：中、发成刻 + 白板作将',
  ),
  honroutou: entry(
    '整副牌只由 1、9 数牌和字牌组成（没有 2~8），通常与对对和或七对子叠加保底 4 番！',
    '1W 1W 1W | 9T 9T 9T | 1B 1B 1B | 东 东 东 | 中 中',
    '例：全是 1、9 和字牌',
  ),
  honitsu: entry(
    '整副牌只留一门数牌（万/条/筒三选一）再搭字牌，非常实用！',
    '1W 2W 3W | 4W 5W 6W | 8W 8W 8W | 东 东 东 | 中 中',
    '例：只留万子 + 字牌',
    '门清 3 番，吃碰明杠后降为 2 番。',
  ),
  junchan: entry(
    '每副牌和将牌都带着 1 或 9，而且完全不含字牌，比混全带幺九高 1 番。',
    '1W 2W 3W | 7W 8W 9W | 1T 2T 3T | 9B 9B 9B | 1B 1B',
    '例：每组都带 1 或 9，且不含东南西北中发白',
    '门清 3 番，吃碰明杠后降为 2 番。',
  ),
  ryanpeikou: entry(
    '门清状态下，手里有两组“一杯口”（也就是两对一样的顺子），价值 3 番！',
    '2W 3W 4W | 2W 3W 4W | 5T 6T 7T | 5T 6T 7T | 8B 8B',
    '例：两副 234 万 + 两副 567 条（必须门清）',
  ),
  chinitsu: entry(
    '整副 14 张牌清一色全都是同一门数牌，不混字牌，门清 6 番直接跳满起步！',
    '1B 2B 3B | 3B 4B 5B | 6B 7B 8B | 9B 9B 9B | 5B 5B',
    '例：14 张全是筒子',
    '门清 6 番，吃碰明杠后降为 5 番。',
  ),
  kokushi: entry(
    '役满大牌（即十三幺）：1/9万、1/9条、1/9筒 + 东南西北中发白 13 种各 1 张，再任选 1 种成对。',
    '1W 9W 1T 9T 1B 9B | 东 南 西 北 中 发 白 | *发',
    '例：13 种幺九字牌各 1 张 + 发财成对',
  ),
  suuankou: entry(
    '役满大牌：门清状态下，4 组刻子/暗杠全靠自己摸齐！',
    '2W 2W 2W | 5T 5T 5T | 8B 8B 8B | 中 中 中 | 4W 4W',
    '例：四组暗刻 + 一对将',
  ),
  daisangen: entry(
    '役满大牌：红中、发财、白板全部凑齐刻子/杠！',
    '中 中 中 | 发 发 发 | 白 白 白 | 4W 5W 6W | 2T 2T',
    '例：中发白三组大刻子',
  ),
  tsuuiisou: entry(
    '役满大牌：整副牌全由东南西北中发白等字牌组成。',
    '东 东 东 | 南 南 南 | 西 西 西 | 中 中 中 | 白 白',
    '例：14 张全是字牌',
  ),
  ryuuiisou: entry(
    '役满大牌：整副牌只由 2/3/4/6/8 条与绿发组成。',
    '2T 3T 4T | 2T 3T 4T | 6T 6T 6T | 8T 8T 8T | 发 发',
    '例：只用纯绿的 2/3/4/6/8 条与发财',
  ),
  chinroutou: entry(
    '役满大牌：整副牌全部是 1 和 9 序数牌的刻子/杠和将牌。',
    '1W 1W 1W | 9W 9W 9W | 1T 1T 1T | 9B 9B 9B | 1B 1B',
    '例：全是 1 和 9 的刻子与对子',
  ),
  daisuushii: entry(
    '役满大牌：东、南、西、北四组风刻/杠全部凑齐！',
    '东 东 东 | 南 南 南 | 西 西 西 | 北 北 北 | 5B 5B',
    '例：东南西北四副风刻全齐',
  ),
  shousuushii: entry(
    '役满大牌：东、南、西、北里有 3 组风刻/杠 + 第 4 种风牌作将。',
    '东 东 东 | 南 南 南 | 西 西 西 | 2W 3W 4W | 北 北',
    '例：三组风刻 + 北风一对将',
  ),
  suukantsu: entry(
    '役满大牌：整局自己开齐 4 副杠 + 一对将牌！',
    '2W 2W 2W 2W | 5T 5T 5T 5T | 8B 8B 8B 8B | 中 中 中 中 | 3B 3B',
    '例：四组杠牌 + 一对将',
  ),
  chuuren: entry(
    '役满大牌：门清同一花色 1112345678999 再胡同花色任意一张！',
    '1W 1W 1W | 2W 3W 4W | 5W 6W 7W | 8W 9W 9W 9W | *5W',
    '例：门清万子 1112345678999 + 任意万子',
  ),

  // ======================== 额外加分项 / 宝牌 / 倍率 ========================
  flower: entry(
    '摸到春夏秋冬、梅兰竹菊花牌会自动补牌，胡牌时每张花牌额外 +1 番。',
    '春 夏 秋 冬 | 梅 兰 竹 菊',
    '例：8 张花牌每持有 1 张就 +1 番',
    '花牌只计入最终支付分数，不计入国标 8 番起胡门槛。',
  ),
  gang_flower: entry(
    '开杠后补摸的那张牌直接让你自摸胡牌，额外加分！',
    '开杠: 6W 6W 6W 6W | -> | 补牌胡: 3T 4T *5T',
    '例：开杠后补摸到听口牌直接自摸',
  ),
  rob_gang: entry(
    '别家碰牌后准备补杠第 4 张时，那张牌正好让你截胡，额外加分！',
    '对手补杠: 8B 8B 8B + *8B | -> | 截胡: 6B 7B *8B',
    '例：半路抢胡对手的补杠牌',
  ),
  sea_bottom: entry(
    '牌墙只剩最后一张牌时自摸或胡该轮点炮牌，额外加分！',
    '最后1张: 4W 5W *6W',
    '例：压哨胡牌（与杠上开花互斥不重复算）',
  ),
  an_gang: entry(
    '手里自己摸齐 4 张相同牌扣下开暗杠，胡牌时每副暗杠额外 +2 分。',
    '暗杠: 5T 5T 5T 5T',
    '例：4 张相同牌暗杠，且不会破坏门清（×2）！',
  ),
  ming_gang: entry(
    '接别家打出的第 4 张开直杠，或碰出后再补杠，胡牌时每副明杠额外 +1 分。',
    '明杠: 7W 7W 7W 7W',
    '例：4 张相同牌明杠/补杠（注意会破坏门清）',
  ),
  missing_1: entry(
    '整副手牌与副露里，万、条、筒三门中缺了 1 门花色，额外 +1 分。',
    '2W 3W 4W | 5W 6W 7W | 3T 4T 5T | 8T 8T 8T | 中 中',
    '例：只有万和条，整手缺少筒子',
  ),
  missing_2: entry(
    '整副手牌与副露里，万、条、筒三门缺了 2 门（只留 1 门数牌或全字牌），额外 +2 分。',
    '1W 2W 3W | 4W 5W 6W | 8W 8W 8W | 东 东 东 | 中 中',
    '例：只有万子+字牌，同时缺少条子和筒子',
  ),
  dora: entry(
    '牌桌上方“指示牌”的下一张牌就是宝牌（如指示 2万→宝牌 3万；9→1；东→南→西→北→东；白→发→中→白），手里每有 1 张额外 +1 番！',
    '@2W | -> | ^3W ^3W',
    '例：指示牌为二万时，每持有 1 张三万就 +1 番',
    '宝牌只负责加番，不能当起胡用的“真役”。',
  ),
  aka_dora: entry(
    '日麻里的红五万、红五条、红五筒各 1 张，当普通 5 用，同时每持有 1 张白送 +1 番！',
    '!5W | !5T | !5B',
    '例：牌面通红的赤五万、赤五条、赤五筒，每张 +1 番',
    '赤宝牌只负责加番，同样不算起胡“真役”。',
  ),
  ura_dora: entry(
    '立直胡牌专属福利！结算时会翻开指示牌底下的“里宝牌指示牌”，手里每撞中 1 张里宝牌额外 +1 番！',
    '@6T | -> | ^7T',
    '例：立直胡牌后翻出里指示牌六条，手里每有 1 张七条就 +1 番',
  ),
  mult_menqing_zimo: entry(
    '全程不吃、不碰、不明杠（门清 ×2），再加上自己摸进胡牌张（自摸 ×2），总分直接 ×4！',
    '门清自摸×4: 2W 3W 4W | 5T 6T 7T | 3B 4B *5B | 8W 8W 8W | 9T 9T',
    '例：暗杠不破门清，自己摸胡轻松翻 4 倍',
  ),
  mult_menqing: entry(
    '整局未吃、未碰、未明杠（暗杠不算破门清），结算总分直接 ×2！',
    '门清×2: 1W 2W 3W | 4T 5T 6T | 7B 8B 9B | 5W 5W 5W | 2T 2T',
    '例：靠自己摸理成牌，结算翻倍',
  ),
  mult_zimo: entry(
    '自己从牌墙摸进胡牌张自摸和牌，结算总分 ×2，并且其余三家都要付分！',
    '自摸×2: 4B 5B *6B',
    '例：自己摸到胡牌张，三家一起付分且翻倍',
  ),
});

const PRESET_OVERRIDES = Object.freeze({
  'sichuan:pinghu': entry(
    '四川麻将基础胡牌型：打完缺门后，凑齐普通的“4 副顺子/刻子 + 1 对将”即可胡牌，基础 0 番（底分 1 分），可叠加根、自摸等加番！',
    '1W 2W 3W | 4W 5W 6W | 3T 4T 5T | 8T 8T 8T | 2T 2T',
    '例：缺筒清完后，四副成组 + 一对将即可胡牌',
  ),
  'sichuan:quandaiyao': entry(
    '四川麻将全带幺（无字牌）：每一副顺子/刻子和一对将，全部都必须带着数字 1 或 9！',
    '1W 2W 3W | 7W 8W 9W | 1T 1T 1T | 7T 8T 9T | 9W 9W',
    '例：4 副牌和将牌每组都包含 1 或 9',
  ),
  'sichuan:haidilaoyue': entry(
    '四川麻将牌墙摸到最后一张牌时胡牌（自摸称海底捞月，胡最后弃牌称海底炮），额外 +1 番！',
    '最后1张: 4W 5W *6W',
    '例：牌墙见底瞬间胡牌额外加番',
  ),
  'sichuan:gangshangkaihua': entry(
    '四川麻将开杠后补摸到的那张牌直接自摸胡牌，额外 +1 番（刮风下雨杠分照拿）！',
    '杠: 3T 3T 3T 3T | -> | 补牌胡: 5W 6W *7W',
    '例：杠完三万补摸七万自摸胡，再 +1 番',
  ),
  'sichuan:qiangganghu': entry(
    '四川麻将别家碰出后补杠第 4 张时，恰好是你听的牌直接截胡，额外 +1 番！',
    '对手补杠: 6W 6W 6W + *6W | -> | 截胡: 4W 5W *6W',
    '例：抢胡别家补杠的六万',
  ),
  'hometown:missing_suit': entry(
    '大众麻将专属加分：万、条、筒里缺 1 门 +1 分；缺 2 门（或全字牌）+2 分！',
    '2W 3W 4W | 5W 6W 7W | 3T 4T 5T | 8T 8T 8T | 中 中',
    '例：只留万和条（缺筒子）即享缺一门 +1 分',
  ),
});

function inferFallbackId(id, rawName) {
  if (id) return id;
  if (rawName.includes('花牌')) return 'flower';
  if (rawName.startsWith('根')) return 'gen';
  if (rawName.includes('里宝')) return 'ura_dora';
  if (rawName.includes('红宝') || rawName.includes('赤宝')) return 'aka_dora';
  if (rawName.includes('宝牌')) return 'dora';
  if (rawName.includes('缺1门') || rawName.includes('缺一门')) return 'missing_1';
  if (rawName.includes('缺2门') || rawName.includes('缺两门') || rawName.includes('全字')) return 'missing_2';
  if (rawName.includes('暗杠')) return 'an_gang';
  if (rawName.includes('明杠')) return 'ming_gang';
  if (rawName.includes('门清自摸')) return 'mult_menqing_zimo';
  if (rawName.includes('门清')) return 'mult_menqing';
  if (rawName.includes('自摸')) return 'mult_zimo';
  return '';
}

function parseCountNote(resolvedId, rawName, pts) {
  const m = /×(\d+)/.exec(String(pts || '')) || /×(\d+)/.exec(String(rawName || ''));
  if (!m) return '';
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n <= 1) return '';
  if (
    String(resolvedId || '').startsWith('mult_')
    || ['门清', '自摸', '门清自摸'].includes(String(rawName || '').trim())
  ) {
    return `本局结算基础分直接乘以 ${n} 倍。`;
  }
  return `本局共触发了 ${n} 组/次，所以按 ×${n} 叠加计分。`;
}

/**
 * Resolves full display payload for the settlement fan-badge modal.
 * Keeps compatibility with preset-provided `description` & `supersedes` while
 * always enriching with plain-language explanation + real SVG tile examples.
 */
export function resolveFanCatalogEntry(preset, fanInfo, fallbackPatterns = []) {
  if (!fanInfo || (!fanInfo.id && !fanInfo.name)) return null;
  const presetId = preset?.id || '';
  const rawId = String(fanInfo.id || '');
  const rawName = String(fanInfo.name || '');
  const cleanName = rawName.replace(/×\d+$/, '').trim();
  const pts = String(fanInfo.pts || '');

  const guidePatterns = Array.isArray(preset?.guide?.patterns) ? preset.guide.patterns : [];
  const hit = guidePatterns.find((p) => (rawId && p.id === rawId) || p.name === rawName || p.name === cleanName)
    || fallbackPatterns.find((p) => (rawId && p.id === rawId) || p.name === rawName || p.name === cleanName)
    || null;

  const resolvedId = hit?.id || inferFallbackId(rawId, rawName);
  const overrideKey = presetId && resolvedId ? `${presetId}:${resolvedId}` : '';

  let cat = (overrideKey && PRESET_OVERRIDES[overrideKey]) || (resolvedId && FAN_CATALOG[resolvedId]) || null;

  // Special case: hometown missing_suit distinguishes 缺一门 vs 缺两门/全字
  if (resolvedId === 'missing_suit') {
    cat = rawName.includes('两') || rawName.includes('2') || rawName.includes('全字')
      ? FAN_CATALOG.missing_2
      : FAN_CATALOG.missing_1;
  }

  // Fallback by name match if a custom mock passed only name
  if (!cat && cleanName) {
    const inferred = inferFallbackId('', cleanName);
    if (inferred && FAN_CATALOG[inferred]) cat = FAN_CATALOG[inferred];
  }

  const ruleDef = hit?.description || '';
  const countNote = parseCountNote(resolvedId, rawName, pts);
  const plain = cat?.plain || ruleDef || '符合该番型/加分条件即可计入本局结算。';
  const groups = cat?.groups || [];
  const caption = cat?.caption || '';
  const tip = cat?.tip || '';

  return {
    id: resolvedId,
    name: rawName || hit?.name || rawId,
    pts: pts || (hit ? `${hit.base}番` : ''),
    ruleDef,
    plain,
    countNote,
    groups,
    caption,
    tip,
    hit,
    guidePatterns,
  };
}

/**
 * Shared beginner visual tiles for the "麻将基础速懂" block in all 4 tutorials.
 */
export const MAHJONG_BASICS_EXAMPLES = Object.freeze({
  suits: Object.freeze([
    { label: '万子 1~9', tiles: tilesFromCodes('1W 5W 9W') },
    { label: '条子 1~9', tiles: tilesFromCodes('1T 5T 9T') },
    { label: '筒子 1~9', tiles: tilesFromCodes('1B 5B 9B') },
    { label: '风牌 / 箭牌', tiles: tilesFromCodes('东 南 西 北 中 发 白') },
  ]),
  winFormula: Object.freeze([
    { label: '顺子（连着3张）', tiles: tilesFromCodes('2W 3W 4W') },
    { label: '刻子（相同3张）', tiles: tilesFromCodes('5T 5T 5T') },
    { label: '顺子', tiles: tilesFromCodes('6B 7B 8B') },
    { label: '刻子', tiles: tilesFromCodes('中 中 中') },
    { label: '将牌（1对）', tiles: tilesFromCodes('9W 9W') },
  ]),
  sevenPairs: tilesFromCodes('1W 1W 4W 4W 2T 2T 7T 7T 3B 3B 8B 8B 中 中'),
});
