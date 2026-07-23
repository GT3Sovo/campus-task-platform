/**
 * GeoHash 服务 —— 地理位置编码 + 距离计算
 *
 * GeoHash: 经纬度 → base32 编码，精度约 ±0.6m (9位)
 * 距离: Haversine 公式，单位米
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const BITS = [16, 8, 4, 2, 1];

// 校园地标
const { getPOI, getAllPOIs } = require('../data/campus_pois');

/**
 * 经纬度 → GeoHash (精度9位 ≈ ±2.4m)
 */
function encode(lat, lng, precision = 9) {
  let hash = '';
  let minLat = -90, maxLat = 90;
  let minLng = -180, maxLng = 180;
  let bit = 0, ch = 0;
  let isEven = true;

  while (hash.length < precision) {
    if (isEven) {
      const mid = (minLng + maxLng) / 2;
      if (lng > mid) { ch |= BITS[bit]; minLng = mid; }
      else { maxLng = mid; }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat > mid) { ch |= BITS[bit]; minLat = mid; }
      else { maxLat = mid; }
    }

    isEven = !isEven;
    if (bit < 4) { bit++; }
    else { hash += BASE32[ch]; bit = 0; ch = 0; }
  }

  return hash;
}

/**
 * GeoHash → { lat, lng }
 */
function decode(hash) {
  let minLat = -90, maxLat = 90;
  let minLng = -180, maxLng = 180;
  let isEven = true;

  for (let i = 0; i < hash.length; i++) {
    const val = BASE32.indexOf(hash[i]);
    for (let j = 0; j < 5; j++) {
      const bit = (val >> (4 - j)) & 1;
      if (isEven) {
        const mid = (minLng + maxLng) / 2;
        if (bit) minLng = mid; else maxLng = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (bit) minLat = mid; else maxLat = mid;
      }
      isEven = !isEven;
    }
  }

  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
}

/**
 * 获取邻近 GeoHash (8个方向)
 */
function neighbors(hash) {
  const { lat, lng } = decode(hash);
  const latStep = 180 / Math.pow(2, Math.floor(hash.length * 5 / 2));
  const lngStep = 360 / Math.pow(2, Math.floor(hash.length * 5 / 2));

  return {
    n:  encode(lat + latStep, lng, hash.length),
    ne: encode(lat + latStep, lng + lngStep, hash.length),
    e:  encode(lat, lng + lngStep, hash.length),
    se: encode(lat - latStep, lng + lngStep, hash.length),
    s:  encode(lat - latStep, lng, hash.length),
    sw: encode(lat - latStep, lng - lngStep, hash.length),
    w:  encode(lat, lng - lngStep, hash.length),
    nw: encode(lat + latStep, lng - lngStep, hash.length)
  };
}

/**
 * Haversine 距离 (米)
 */
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000; // 地球半径 (米)
  const toRad = deg => deg * Math.PI / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * 格式化距离显示
 */
function formatDistance(meters) {
  if (meters == null || isNaN(meters)) return '未知';
  if (meters < 1000) return Math.round(meters) + 'm';
  return (meters / 1000).toFixed(1) + 'km';
}

/**
 * 按距离排序任务列表
 */
function sortByDistance(tasks, userLat, userLng) {
  if (userLat == null || userLng == null) return tasks;

  return tasks.map(t => {
    if (t.lat != null && t.lng != null) {
      t._distance = haversine(userLat, userLng, t.lat, t.lng);
    } else {
      t._distance = null;
    }
    return t;
  }).sort((a, b) => {
    if (a._distance == null && b._distance == null) return 0;
    if (a._distance == null) return 1;
    if (b._distance == null) return -1;
    return a._distance - b._distance;
  });
}

/**
 * 按距离分组 (用于前端展示)
 */
function groupByProximity(tasks, userLat, userLng) {
  return {
    nearby: tasks.filter(t => t._distance != null && t._distance <= 500),
    medium: tasks.filter(t => t._distance != null && t._distance > 500 && t._distance <= 2000),
    far: tasks.filter(t => t._distance != null && t._distance > 2000),
    unknown: tasks.filter(t => t._distance == null)
  };
}

module.exports = { encode, decode, neighbors, haversine, formatDistance, sortByDistance, groupByProximity, getPOI, getAllPOIs };