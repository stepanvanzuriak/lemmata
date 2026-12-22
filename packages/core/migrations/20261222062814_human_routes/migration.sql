ALTER TABLE `project` ADD `familiarity` text DEFAULT 'some' NOT NULL;
--> statement-breakpoint
UPDATE `project` SET `familiarity` = CASE `mode` WHEN 'learning' THEN 'none' ELSE 'expert' END;
--> statement-breakpoint
ALTER TABLE `project` DROP COLUMN `mode`;
--> statement-breakpoint
INSERT INTO `canvas_node` (`id`, `canvas_id`, `kind`, `x`, `y`, `payload`, `created_by`, `created_at`, `updated_at`)
SELECT `id` || 'N', `canvas_id`, 'note', `x`, `y` + 240, json_object('title', 'Answer to ' || coalesce(json_extract(`payload`, '$.label'), 'the task'), 'markdown', json_extract(`payload`, '$.answer')), 'user', `created_at`, `updated_at`
FROM `canvas_node` WHERE `kind` = 'task' AND trim(coalesce(json_extract(`payload`, '$.answer'), '')) <> '';
--> statement-breakpoint
INSERT INTO `canvas_edge` (`id`, `canvas_id`, `from_node`, `to_node`, `kind`, `created_at`, `updated_at`)
SELECT `id` || 'E', `canvas_id`, `id`, `id` || 'N', 'answered-by', `created_at`, `updated_at`
FROM `canvas_node` WHERE `kind` = 'task' AND trim(coalesce(json_extract(`payload`, '$.answer'), '')) <> '';
--> statement-breakpoint
UPDATE `canvas_node` SET `kind` = 'route', `payload` = json_remove(json_set(`payload`, '$.assignee', 'human', '$.status', CASE json_extract(`payload`, '$.status') WHEN 'accepted' THEN 'worked' WHEN 'submitted' THEN 'submitted' WHEN 'needs-work' THEN 'needs-work' ELSE 'open' END), '$.answer')
WHERE `kind` = 'task';
