ALTER TABLE "tickets" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "system_tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- HIVE-22: a "Freigabe" column next to "Rückfrage": its tickets move to the end of "Rückfrage"
UPDATE "tickets" t SET "column_id" = r."id",
  "position" = t."position" + COALESCE((SELECT MAX(x."position") + 1 FROM "tickets" x WHERE x."column_id" = r."id" AND x."archived_at" IS NULL), 0)
FROM "board_columns" f, "board_columns" r
WHERE t."column_id" = f."id" AND lower(f."name") = 'freigabe'
  AND r."project_id" = f."project_id" AND lower(r."name") = 'rückfrage';--> statement-breakpoint
UPDATE "board_columns" c SET "position" = c."position" - 1
FROM "board_columns" f
WHERE lower(f."name") = 'freigabe' AND c."project_id" = f."project_id" AND c."position" > f."position"
  AND EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = f."project_id" AND lower(r."name") = 'rückfrage');--> statement-breakpoint
DELETE FROM "board_columns" f
WHERE lower(f."name") = 'freigabe'
  AND EXISTS (SELECT 1 FROM "board_columns" r WHERE r."project_id" = f."project_id" AND lower(r."name") = 'rückfrage');--> statement-breakpoint
-- the remaining column ("Rückfrage", or a lone "Freigabe") becomes the shared one
UPDATE "board_columns" SET "name" = 'Rückfrage / Freigabe'
WHERE lower("name") IN ('rückfrage', 'freigabe')
  AND NOT EXISTS (SELECT 1 FROM "board_columns" w WHERE w."project_id" = "board_columns"."project_id" AND w."name" = 'Rückfrage / Freigabe');--> statement-breakpoint
-- tickets that wait right now get their system tag
UPDATE "tickets" t SET "system_tags" = (
  SELECT CASE WHEN m."question" ? 'permission' THEN '["Freigabe"]'::jsonb ELSE '["Rückfrage"]'::jsonb END
  FROM "comments" m
  WHERE m."ticket_id" = t."id" AND m."question" IS NOT NULL AND m."answers" IS NULL
  ORDER BY m."created_at" DESC LIMIT 1)
WHERE t."column_id" IN (SELECT c."id" FROM "board_columns" c WHERE c."name" = 'Rückfrage / Freigabe')
  AND EXISTS (SELECT 1 FROM "comments" m WHERE m."ticket_id" = t."id" AND m."question" IS NOT NULL AND m."answers" IS NULL);
