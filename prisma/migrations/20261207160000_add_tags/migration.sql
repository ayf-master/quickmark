-- 标签: 扁平结构, 与分类树正交; 一篇笔记可挂多个标签
-- 幂等写法: 用 IF NOT EXISTS, 可重复执行

CREATE TABLE IF NOT EXISTS `tags` (
  `id`         INT          NOT NULL AUTO_INCREMENT,
  `name`       VARCHAR(50)  NOT NULL,
  `color`      VARCHAR(16)  NULL DEFAULT '#6366f1',
  `user_id`    INT          NOT NULL,
  `created_at` DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tag_user_name` (`user_id`, `name`),
  KEY `idx_tag_user_id` (`user_id`),
  CONSTRAINT `tags_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `note_tags` (
  `note_id` INT NOT NULL,
  `tag_id`  INT NOT NULL,
  PRIMARY KEY (`note_id`, `tag_id`),
  KEY `idx_notetag_tag_id` (`tag_id`),
  CONSTRAINT `note_tags_note_id_fkey` FOREIGN KEY (`note_id`) REFERENCES `notes` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `note_tags_tag_id_fkey`  FOREIGN KEY (`tag_id`)  REFERENCES `tags` (`id`)  ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
