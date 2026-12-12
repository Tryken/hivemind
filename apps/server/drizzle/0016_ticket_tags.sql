ALTER TABLE "tickets" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "system_tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- HIVE-22: "Rückfrage" becomes the shared wait column (the HIVE-34 design column "Freigabe" stays)
UPDATE "board_columns" SET "name" = 'Rückfrage / Freigabe'
WHERE lower("name") = 'rückfrage'
  AND NOT EXISTS (SELECT 1 FROM "board_columns" w WHERE w."project_id" = "board_columns"."project_id" AND w."name" = 'Rückfrage / Freigabe');--> statement-breakpoint
-- tickets that wait right now get their system tag
UPDATE "tickets" t SET "system_tags" = (
  SELECT CASE WHEN m."question" ? 'permission' THEN '["Freigabe"]'::jsonb ELSE '["Rückfrage"]'::jsonb END
  FROM "comments" m
  WHERE m."ticket_id" = t."id" AND m."question" IS NOT NULL AND m."answers" IS NULL
  ORDER BY m."created_at" DESC LIMIT 1)
WHERE t."column_id" IN (SELECT c."id" FROM "board_columns" c WHERE c."name" = 'Rückfrage / Freigabe')
  AND EXISTS (SELECT 1 FROM "comments" m WHERE m."ticket_id" = t."id" AND m."question" IS NOT NULL AND m."answers" IS NULL);
