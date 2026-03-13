/**
 * 聊天礼物配置（与前端 GIFT_LIST 一致）
 * 心意 = 积分/100；扣费以积分为准，服务端校验不信任前端传入的积分值。
 */
const CHAT_GIFTS = {
  '1': { name: '爱心', points: 600 },           // 6 心意
  '2': { name: '奶茶', points: 1000 },          // 10 心意
  '3': { name: '告白气球', points: 19900 },     // 199 心意
  '4': { name: '真爱花束', points: 5200 },      // 52 心意
  '5': { name: '甜心蛋糕', points: 5000 },      // 50 心意
  '6': { name: '一生一世', points: 131400 },    // 1314 心意
  '7': { name: '豪华跑车', points: 188800 },    // 1888 心意
  '8': { name: '陪伴玩偶', points: 8900 },      // 89 心意
  '9': { name: '永恒戒指', points: 66600 },     // 666 心意
  '10': { name: '一封情书', points: 13300 },    // 133 心意
  '11': { name: '女王皇冠', points: 36600 },    // 366 心意
  '12': { name: '心动暖暖', points: 1600 },     // 16 心意
  '13': { name: '温暖宠爱', points: 9900 }      // 99 心意
};

function getGiftPointsById(giftId) {
  const g = CHAT_GIFTS[String(giftId)];
  return g ? g.points : null;
}

function getGiftNameById(giftId) {
  const g = CHAT_GIFTS[String(giftId)];
  return g ? g.name : null;
}

module.exports = {
  CHAT_GIFTS,
  getGiftPointsById,
  getGiftNameById
};
