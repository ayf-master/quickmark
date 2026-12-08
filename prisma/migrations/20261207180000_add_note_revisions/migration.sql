-- 笔记历史快照: 每次真正改动标题/正文前留一份"改动前"的状态
-- 幂等写法: CREATE TABLE IF NOT EXISTS

CREATE TABLE IF NOT EXISTS `note_revisions` (
  `id`         INT          NOT NULL AUTO_INCREMENT,
  `note_id`    INT          NOT NULL,
  `user_id`    INT          NOT NULL,
  `title`      VARCHAR(255) NOT NULL,
  `content`    TEXT         NULL,
  `plan_data`  JSON         NULL,
  `source`     VARCHAR(20)  NOT NULL DEFAULT 'auto',
  `created_at` DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_rev_note_time` (`note_id`, `created_at`),
  KEY `idx_rev_user_time` (`user_id`, `created_at`),
  CONSTRAINT `note_revisions_note_id_fkey` FOREIGN KEY (`note_id`) REFERENCES `notes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
