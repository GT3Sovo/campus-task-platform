/**
 * 校园地标数据 (POI)
 * 模拟一个约 1.5km × 1km 的大学校园
 * 所有坐标基于 (39.9900°N, 116.3300°E) 中心点展开
 *
 * 纬度 0.01° ≈ 1110m, 经度 0.01° ≈ 850m
 * 校内最远距离约 1.5km (北门→南门 ≈ 1443m)
 */

const CAMPUS_POIS = [
  // 校门
  { id: 'north_gate',  name: '北门',       lat: 39.9970, lng: 116.3300 },
  { id: 'south_gate',  name: '南门',       lat: 39.9840, lng: 116.3300 },
  { id: 'east_gate',   name: '东门',       lat: 39.9900, lng: 116.3380 },
  { id: 'west_gate',   name: '西门',       lat: 39.9900, lng: 116.3220 },

  // 教学区
  { id: 'library',     name: '图书馆',     lat: 39.9920, lng: 116.3320 },
  { id: 'teach_a',     name: '教学楼A座',  lat: 39.9910, lng: 116.3280 },
  { id: 'teach_b',     name: '教学楼B座',  lat: 39.9910, lng: 116.3340 },
  { id: 'lab',         name: '实验楼',     lat: 39.9880, lng: 116.3300 },
  { id: 'admin',       name: '行政楼',     lat: 39.9930, lng: 116.3300 },

  // 生活区
  { id: 'cafeteria_1', name: '第一食堂',   lat: 39.9890, lng: 116.3260 },
  { id: 'cafeteria_2', name: '第二食堂',   lat: 39.9890, lng: 116.3350 },
  { id: 'dorm_1',      name: '宿舍1号楼',  lat: 39.9860, lng: 116.3250 },
  { id: 'dorm_2',      name: '宿舍2号楼',  lat: 39.9860, lng: 116.3350 },
  { id: 'supermarket', name: '校园超市',   lat: 39.9900, lng: 116.3300 },

  // 公共设施
  { id: 'stadium',     name: '操场/体育馆', lat: 39.9940, lng: 116.3360 },
  { id: 'express',     name: '快递驿站',   lat: 39.9850, lng: 116.3300 },
  { id: 'clinic',      name: '校医院',     lat: 39.9870, lng: 116.3280 },
];

// 按功能分组的标签
const CATEGORIES = {
  '校门':     ['north_gate', 'south_gate', 'east_gate', 'west_gate'],
  '教学区':   ['library', 'teach_a', 'teach_b', 'lab', 'admin'],
  '生活区':   ['cafeteria_1', 'cafeteria_2', 'dorm_1', 'dorm_2', 'supermarket'],
  '公共设施': ['stadium', 'express', 'clinic'],
};

function getAllPOIs() {
  return CAMPUS_POIS;
}

function getPOI(id) {
  return CAMPUS_POIS.find(p => p.id === id) || null;
}

function getPOIByName(name) {
  return CAMPUS_POIS.find(p => p.name === name) || null;
}

function getGroupedPOIs() {
  return Object.entries(CATEGORIES).map(([category, ids]) => ({
    category,
    items: ids.map(id => getPOI(id)).filter(Boolean),
  }));
}

module.exports = { getAllPOIs, getPOI, getPOIByName, getGroupedPOIs, CAMPUS_POIS };