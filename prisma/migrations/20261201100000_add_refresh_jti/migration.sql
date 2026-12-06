-- Add refresh_jti: 只保留一个有效 refresh token, 登出/改密码后旧 token 立即失效
SET @db = DATABASE();
SET @sql = (SELECT IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'users' AND COLUMN_NAME = 'refresh_jti') = 0,
  'ALTER TABLE `users` ADD COLUMN `refresh_jti` VARCHAR(64) NULL',
  'SELECT 1'
));
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
