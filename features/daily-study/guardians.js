(function (root) {
  'use strict';
  // 絵はこのフォルダの art/ に WebP で置き、拡張子なしのファイル名を指定する。
  // figure は透明・余白なしで足元を画像下端へ（高さ900px目安）、figureSize は実寸 [幅, 高さ]。
  // room は文字なしの背景（941×1672px）、floorY は画像上端から足元までの割合（0より大きく1未満）。
  // icon は112×112px。figure / room / icon が null なら光る魔法陣 / 暗い塔 / 科目の頭文字を表示する。
  // キーは正式な科目名、id は守護者の識別子、name は名札（空白で改行）、short は短縮科目名、accent は強調色。
  root.PALURUStudyGuardians = Object.freeze({
    化学: { id: 'chemistry', name: 'フラスコスライム', short: '化学', figure: 'flask-slime', figureSize: [887, 900], room: 'alchemy-workshop', floorY: .68, icon: 'flask-slime-icon', accent: '#a6ebd7' },
    科学: { id: 'science', name: 'ギアゴーレム', short: '科学', figure: 'gear-golem', figureSize: [845, 900], room: 'gear-chamber', floorY: .62, icon: 'gear-golem-icon', accent: '#ffd194' },
    公共: { id: 'civics', name: '天秤のグリフォン', short: '公共', figure: 'scale-griffin', figureSize: [895, 900], room: 'justice-hall', floorY: .625, icon: 'scale-griffin-icon', accent: '#e6caff' },
    '論理・表現I': { id: 'logic-expression', name: '言葉の番鳥 ロゴスオウル', short: '論表', figure: 'logos-owl', figureSize: [753, 900], room: 'magic-library', floorY: .655, icon: 'logos-owl-icon', accent: '#8FB8FF' },
    数学I: { id: 'math1', name: '三角の番人 トライゴン', short: '数I', figure: 'trigon', figureSize: [881, 900], room: 'star-observatory', floorY: .63, icon: 'trigon-icon', accent: '#7FE0D0' },
    数学A: { id: 'math-a', name: '賽の道化 ダイスジョーカー', short: '数A', figure: 'dice-joker', figureSize: [790, 900], room: 'dice-hall', floorY: .655, icon: 'dice-joker-icon', accent: '#FF9FC0' },
    言語文化: { id: 'classics', name: '墨の妖狐 スミギツネ', short: '言文', figure: 'sumi-fox', figureSize: [900, 864], room: 'moonlit-study', floorY: .645, icon: 'sumi-fox-icon', accent: '#E0B0FF' },
    現代の国語: { id: 'japanese', name: '本の怪 ブックミミック', short: '現国', figure: 'book-mimic', figureSize: [879, 900], room: 'book-maze', floorY: .64, icon: 'book-mimic-icon', accent: '#FFB98A' },
    英語コミュニケーションI: { id: 'english', name: '文の飛竜 レタードレイク', short: '英コミュ', figure: 'letter-drake', figureSize: [900, 821], room: 'harbor-tower', floorY: .61, icon: 'letter-drake-icon', accent: '#8AD8FF' },
    英検: { id: 'eiken', name: '語彙の獅子 レキシオン', short: '英検', figure: 'lexion-lion', figureSize: [881, 900], room: 'eiken-trial-hall', floorY: .565, icon: 'lexion-lion-icon', accent: '#F2C063' },
    歴史総合: { id: 'history', name: '時の騎士 クロノナイト', short: '歴史', figure: 'chrono-knight', figureSize: [640, 900], room: 'clockwork-ruins', floorY: .65, icon: 'chrono-knight-icon', accent: '#E8CC80' },
    保健: { id: 'health', name: '薬草の鹿 ハーブディア', short: '保健', figure: 'herb-deer', figureSize: [748, 900], room: 'herbal-greenhouse', floorY: .63, icon: 'herb-deer-icon', accent: '#A8E08A' },
    情報I: { id: 'informatics', name: '水晶の蜘蛛 バグスパイダー', short: '情報', figure: 'bug-spider', figureSize: [900, 835], room: 'crystal-circuit-cave', floorY: .65, icon: 'bug-spider-icon', accent: '#9CC8FF' },
  });
})(globalThis);
