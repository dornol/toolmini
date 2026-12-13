-- MySQL 8 (mysqldump 형식을 흉내 낸 가상 스키마)
DROP TABLE IF EXISTS `tb_team`;
CREATE TABLE `tb_team` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '팀 이름',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_team_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='팀';

CREATE TABLE `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `team_id` bigint NOT NULL,
  `email` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT '로그인 이메일',
  `nickname` varchar(50) DEFAULT NULL,
  `status` enum('ACTIVE','DORMANT','WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
  `grade` enum('vip','normal','new-comer') DEFAULT 'normal',
  `point` int NOT NULL DEFAULT '0',
  `balance` decimal(12,2) NOT NULL DEFAULT '0.00',
  `rating` double DEFAULT NULL,
  `is_admin` tinyint(1) NOT NULL DEFAULT '0',
  `marketing_agreed` bit(1) NOT NULL DEFAULT b'0',
  `age` tinyint unsigned DEFAULT NULL,
  `profile` text,
  `settings` json DEFAULT NULL,
  `avatar` mediumblob,
  `birth_date` date DEFAULT NULL,
  `currency` char(3) NOT NULL DEFAULT 'KRW',
  `key` varchar(40) DEFAULT NULL,
  `userUUID` binary(16) DEFAULT NULL,
  `version` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_users_email` (`email`),
  KEY `idx_users_team_created` (`team_id`,`created_at`),
  CONSTRAINT `fk_users_team` FOREIGN KEY (`team_id`) REFERENCES `tb_team` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=1001 DEFAULT CHARSET=utf8mb4 COMMENT='회원';

CREATE TABLE `user_roles` (
  `user_id` bigint unsigned NOT NULL,
  `role_code` varchar(30) NOT NULL,
  `granted_by` bigint unsigned DEFAULT NULL,
  `granted_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`,`role_code`),
  CONSTRAINT `fk_ur_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_ur_granter` FOREIGN KEY (`granted_by`) REFERENCES `users` (`id`)
);

INSERT INTO `tb_team` VALUES (1,'platform',NOW());
