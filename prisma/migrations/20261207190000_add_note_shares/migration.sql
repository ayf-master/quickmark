-- 公开只读分享链接
-- token 随机不可枚举; 撤销写 revoked_at, 不物理删
-- 幂等写法: CREATE TABLE IF NOT EXISTS

CREATE TABLE IF NOT EXISTS `note_shares` (
  `id`         INT         NOT NULL AUTO_INCREMENT,
  `token`      VARCHAR(64) NOT NULL,
  `note_id`    INT         NOT NULL,
  `user_id`    INT         NOT NULL,
  `expires_at` DATETIME(3) NULL,
  `revoked_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_share_token` (`token`),
  KEY `idx_share_note` (`note_id`),
  KEY `idx_share_user` (`user_id`),
  CONSTRAINT `note_shares_note_id_fkey` FOREIGN KEY (`note_id`) REFERENCES `notes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
