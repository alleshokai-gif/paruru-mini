const freezeList = (rows) => Object.freeze(rows.map((row) => Object.freeze({ ...row })));
const freezeDecisionGroups = (rows) => Object.freeze(rows.map((row) => Object.freeze({
  ...row,
  destinations: Object.freeze([...row.destinations]),
  providers: Object.freeze([...row.providers])
})));

export const KIBUKIHONCHO_HUB = Object.freeze({
  id: 'kibukihoncho',
  label: '神木本町',
  decisionGroups: freezeDecisionGroups([
    { id: 'kibukihoncho_north', hubId: 'kibukihoncho', label: '登戸・向ヶ丘遊園方面',
      destinations: ['登戸駅', '向ヶ丘遊園駅南口'], providers: ['kawasaki', 'tokyu'], displayLimit: 3 },
    { id: 'kibukihoncho_mizonokuchi', hubId: 'kibukihoncho', label: '溝の口方面',
      destinations: ['溝口駅南口'], providers: ['kawasaki'], displayLimit: 3 },
    { id: 'kibukihoncho_kajigaya', hubId: 'kibukihoncho', label: '梶が谷方面',
      destinations: ['梶が谷駅'], providers: ['tokyu'], displayLimit: 3 },
    { id: 'kibukihoncho_miyamae_washigamine', hubId: 'kibukihoncho', label: '宮前平・鷲ヶ峰方面',
      destinations: ['宮前平駅', '宮前区役所前', '鷲ヶ峰営業所前', '新百合丘駅前',
        '聖マリアンナ医科大学', '菅生車庫', '向丘出張所'],
      providers: ['kawasaki'], displayLimit: 3 }
  ]),
  sources: freezeList([
    { provider: 'kawasaki', sourceId: 'stop_184_to_362', decisionGroupId: 'kibukihoncho_north', walkMinutes: null },
    { provider: 'kawasaki', sourceId: 'kibukihoncho_to_noborito_tamagawa',
      decisionGroupId: 'kibukihoncho_north', walkMinutes: null },
    { provider: 'tokyu', sourceId: 'kibukihoncho_to_mukougaoka', decisionGroupId: 'kibukihoncho_north', walkMinutes: null },
    { provider: 'kawasaki', sourceId: 'stop_184_to_434', decisionGroupId: 'kibukihoncho_mizonokuchi', walkMinutes: null },
    { provider: 'tokyu', sourceId: 'kibukihoncho_to_kajigaya', decisionGroupId: 'kibukihoncho_kajigaya', walkMinutes: null },
    { provider: 'kawasaki', sourceId: 'kibukihoncho_to_miyamae_washigamine',
      decisionGroupId: 'kibukihoncho_miyamae_washigamine', walkMinutes: null }
  ]),
  unresolved: freezeList([])
});

export const MIZONOKUCHI_MINAMIGUCHI_HUB = Object.freeze({
  id: 'mizonokuchi-minamiguchi',
  label: '溝の口駅南口',
  decisionGroups: freezeDecisionGroups([
    { id: 'mizonokuchi_minamiguchi_stop_184', hubId: 'mizonokuchi-minamiguchi', label: '神木本町方面',
      destinations: ['神木本町'], providers: ['kawasaki'], displayLimit: 3 }
  ]),
  sources: freezeList([
    { provider: 'kawasaki', sourceId: 'stop_434_to_184',
      decisionGroupId: 'mizonokuchi_minamiguchi_stop_184', walkMinutes: null }
  ]),
  unresolved: freezeList([])
});

export const HUBS = Object.freeze([KIBUKIHONCHO_HUB, MIZONOKUCHI_MINAMIGUCHI_HUB]);
