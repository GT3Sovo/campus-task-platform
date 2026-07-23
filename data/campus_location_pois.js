/**
 * 校园地标 POI 数据（读取 campus_locations.json，北邮西土城校区 67 个真实地标）
 * 为 profile 页面提供与 campus_pois.js 相同的接口
 */
const data = require('./campus_locations.json');

// 生成唯一 id：中文名 → 拼音/编码
function slugify(name) {
  return 'poi_' + name.split('').map(c => c.charCodeAt(0).toString(36)).join('');
}

// 扁平化所有地标，补上 id
const allPOIs = [];
data.categories.forEach(cat => {
  cat.locations.forEach(loc => {
    allPOIs.push({ id: slugify(loc.name), name: loc.name, lat: loc.lat, lng: loc.lng });
  });
});

function getPOI(id) {
  return allPOIs.find(p => p.id === id) || null;
}

function getPOIByName(name) {
  return allPOIs.find(p => p.name === name) || null;
}

function getGroupedPOIs() {
  return data.categories.map(cat => ({
    category: cat.name,
    items: cat.locations.map(loc => ({
      id: slugify(loc.name),
      name: loc.name,
      lat: loc.lat,
      lng: loc.lng
    }))
  }));
}

module.exports = { getPOI, getPOIByName, getGroupedPOIs };