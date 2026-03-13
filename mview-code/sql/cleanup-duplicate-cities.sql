-- 清理重复城市数据的SQL脚本
-- 说明：保留id较小的记录，删除id较大的重复记录

-- 1. 检查重复城市（执行前先查看）
SELECT 
    province,
    name,
    COUNT(*) as count,
    GROUP_CONCAT(id ORDER BY id) as ids
FROM cities
WHERE name != province  -- 排除省份级别的记录
GROUP BY province, name
HAVING count > 1
ORDER BY province, name;

-- 2. 删除重复城市（保留id最小的，删除id较大的）
-- 注意：执行前请先备份数据库！

-- 四川：成都（保留ID 6，删除ID 278）
-- 检查是否有外键关联
SELECT '检查成都(278)的关联数据' as check_type;
SELECT COUNT(*) as outlet_count FROM outlets WHERE city_id = 278;
SELECT COUNT(*) as user_count FROM users WHERE city_id = 278;

-- 如果ID 278没有关联数据，可以直接删除
-- DELETE FROM cities WHERE id = 278 AND name = '成都' AND province = '四川';

-- 如果ID 278有关联数据，需要先迁移数据到ID 6
-- UPDATE outlets SET city_id = 6 WHERE city_id = 278;
-- UPDATE users SET city_id = 6 WHERE city_id = 278;
-- DELETE FROM cities WHERE id = 278;

-- 广东：深圳（保留ID 4，删除ID 223）
SELECT '检查深圳(223)的关联数据' as check_type;
SELECT COUNT(*) as outlet_count FROM outlets WHERE city_id = 223;
SELECT COUNT(*) as user_count FROM users WHERE city_id = 223;

-- 如果ID 223没有关联数据，可以直接删除
-- DELETE FROM cities WHERE id = 223 AND name = '深圳' AND province = '广东';

-- 如果ID 223有关联数据，需要先迁移数据到ID 4
-- UPDATE outlets SET city_id = 4 WHERE city_id = 223;
-- UPDATE users SET city_id = 4 WHERE city_id = 223;
-- DELETE FROM cities WHERE id = 223;

-- 浙江：杭州（保留ID 5，删除ID 101）
SELECT '检查杭州(101)的关联数据' as check_type;
SELECT COUNT(*) as outlet_count FROM outlets WHERE city_id = 101;
SELECT COUNT(*) as user_count FROM users WHERE city_id = 101;

-- 如果ID 101没有关联数据，可以直接删除
-- DELETE FROM cities WHERE id = 101 AND name = '杭州' AND province = '浙江';

-- 如果ID 101有关联数据，需要先迁移数据到ID 5
-- UPDATE outlets SET city_id = 5 WHERE city_id = 101;
-- UPDATE users SET city_id = 5 WHERE city_id = 101;
-- DELETE FROM cities WHERE id = 101;

-- 湖北：武汉（保留ID 8，删除ID 188）
SELECT '检查武汉(188)的关联数据' as check_type;
SELECT COUNT(*) as outlet_count FROM outlets WHERE city_id = 188;
SELECT COUNT(*) as user_count FROM users WHERE city_id = 188;

-- 如果ID 188没有关联数据，可以直接删除
-- DELETE FROM cities WHERE id = 188 AND name = '武汉' AND province = '湖北';

-- 如果ID 188有关联数据，需要先迁移数据到ID 8
-- UPDATE outlets SET city_id = 8 WHERE city_id = 188;
-- UPDATE users SET city_id = 8 WHERE city_id = 188;
-- DELETE FROM cities WHERE id = 188;

-- 陕西：西安（保留ID 7，删除ID 334）
SELECT '检查西安(334)的关联数据' as check_type;
SELECT COUNT(*) as outlet_count FROM outlets WHERE city_id = 334;
SELECT COUNT(*) as user_count FROM users WHERE city_id = 334;

-- 如果ID 334没有关联数据，可以直接删除
-- DELETE FROM cities WHERE id = 334 AND name = '西安' AND province = '陕西';

-- 如果ID 334有关联数据，需要先迁移数据到ID 7
-- UPDATE outlets SET city_id = 7 WHERE city_id = 334;
-- UPDATE users SET city_id = 7 WHERE city_id = 334;
-- DELETE FROM cities WHERE id = 334;

-- 3. 验证清理结果
SELECT '验证清理结果' as check_type;
SELECT 
    province,
    name,
    COUNT(*) as count
FROM cities
WHERE name != province
GROUP BY province, name
HAVING count > 1;

-- 应该返回0条记录

