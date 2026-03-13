/**
 * 统一爱好/频道配置
 * 用户爱好、广场频道、智能体爱好 三者共用此配置，保证完全对应。
 * 与 config/interests.js、后端 GET /api/plaza/categories 保持一致：新增/修改分类时请同步更新 config/interests.js，管理后台会从接口拉取与前端一致。
 * 参考：今日头条、小红书、抖音、快手等主流 App 的频道与兴趣分类，涵盖常见真实爱好。
 */
(function (global) {
    var UNIFIED_INTERESTS = [
        { id: 'recommend', name: '推荐' },
        { id: 'video', name: '视频' },
        { id: 'live', name: '直播' },
        { id: 'short', name: '短剧' },
        { id: 'qa', name: '问答' },
        { id: 'vlog', name: 'Vlog' },
        { id: 'food', name: '美食' },
        { id: 'travel', name: '旅行' },
        { id: 'fitness', name: '健身塑型' },
        { id: 'loseweight', name: '减脂' },
        { id: 'photo', name: '摄影' },
        { id: 'home', name: '家居' },
        { id: 'improve', name: '家装' },
        { id: 'baby', name: '母婴' },
        { id: 'car', name: '汽车' },
        { id: 'emotion', name: '情感' },
        { id: 'fashion', name: '穿搭' },
        { id: 'beauty', name: '美妆' },
        { id: 'skincare', name: '护肤' },
        { id: 'funny', name: '搞笑' },
        { id: 'film', name: '影视' },
        { id: 'variety', name: '综艺' },
        { id: 'tech', name: '科技数码' },
        { id: 'music', name: '音乐' },
        { id: 'science', name: '科学科普' },
        { id: 'painting', name: '绘画' },
        { id: 'learning', name: '学习' },
        { id: 'art', name: '艺术' },
        { id: 'craft', name: '手工' },
        { id: 'work', name: '职场' },
        { id: 'sports', name: '体育' },
        { id: 'sports2', name: '竞技体育' },
        { id: 'reading', name: '读书' },
        { id: 'culture', name: '文化' },
        { id: 'humanities', name: '人文' },
        { id: 'outdoor', name: '户外' },
        { id: 'camp', name: '露营' },
        { id: 'dance', name: '舞蹈' },
        { id: 'motorcycle', name: '机车' },
        { id: 'wallpaper', name: '壁纸' },
        { id: 'anime', name: '动漫' },
        { id: 'acg', name: '二次元' },
        { id: 'social', name: '社科' },
        { id: 'game', name: '游戏' },
        { id: 'shoes', name: '潮鞋' },
        { id: 'star', name: '明星' },
        { id: 'groom', name: '男士理容' },
        { id: 'avatar', name: '头像' },
        { id: 'wedding', name: '婚礼' },
        { id: 'pet', name: '萌宠' },
        { id: 'stationery', name: '文具手账' },
        { id: 'toy', name: '潮玩手办' },
        { id: 'psychology', name: '心理' },
        { id: 'campus', name: '校园生活' },
        { id: 'finance', name: '财经' },
        { id: 'health', name: '健康养生' },
        { id: 'parenting', name: '育儿' },
        { id: 'education', name: '教育' },
        { id: 'design', name: '设计' },
        { id: 'law', name: '法律' },
        { id: 'property', name: '房产' },
        { id: 'constellation', name: '星座' },
        { id: 'history', name: '历史' },
        { id: 'nature', name: '自然' },
        { id: 'fishing', name: '钓鱼' },
        { id: 'boardgame', name: '桌游' },
        { id: 'hanfu', name: '汉服' },
        { id: 'lolita', name: 'Lolita' },
        { id: 'jk', name: 'JK' },
        { id: 'cosplay', name: 'Cosplay' },
        { id: 'unboxing', name: '开箱' },
        { id: 'review', name: '测评' },
        { id: 'explore', name: '探店' }
    ];

    // 兼容原有 PLAZA_CHANNELS 格式：{ id: name }
    var PLAZA_CHANNELS = {};
    UNIFIED_INTERESTS.forEach(function (item) {
        PLAZA_CHANNELS[item.id] = item.name;
    });

    // 默认「我的频道」前几项
    var PLAZA_DEFAULT_MY_CHANNELS = ['recommend', 'video', 'live', 'short', 'qa', 'fitness'];

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            UNIFIED_INTERESTS: UNIFIED_INTERESTS,
            PLAZA_CHANNELS: PLAZA_CHANNELS,
            PLAZA_DEFAULT_MY_CHANNELS: PLAZA_DEFAULT_MY_CHANNELS
        };
    }
    if (typeof global !== 'undefined') {
        global.UNIFIED_INTERESTS = UNIFIED_INTERESTS;
        global.PLAZA_CHANNELS = PLAZA_CHANNELS;
        global.PLAZA_DEFAULT_MY_CHANNELS = PLAZA_DEFAULT_MY_CHANNELS;
    }
})(typeof window !== 'undefined' ? window : this);
