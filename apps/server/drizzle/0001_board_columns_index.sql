DROP INDEX "columns_project_position_idx";--> statement-breakpoint
CREATE INDEX "columns_project_idx" ON "board_columns" USING btree ("project_id");