-- 为 users 表新增 settings 列, 存储用户偏好 / 功能开关 (JSON), 幂等
SET @db = DATABASE();
SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'users' AND COLUMN_NAME = 'settings') = 0,
  'ALTER TABLE `users` ADD COLUMN `settings` JSON NULL',
  'SELECT 1'
));
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
