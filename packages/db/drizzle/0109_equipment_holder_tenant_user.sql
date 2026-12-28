-- SA-HSE-0037 — pemegang peralatan berbasis Karyawan (tenant_users).
-- Aditif: kolom baru nullable, NOL backfill (tabel people 0 baris; basis lama
-- tidak dipetakan diam-diam). Kolom current_holder_person_id DIBIARKAN dormant.
ALTER TABLE "equipment_items" ADD COLUMN "current_holder_tenant_user_id" uuid;--> statement-breakpoint
ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_tenant_current_holder_tenant_user_fk" FOREIGN KEY ("tenant_id", "current_holder_tenant_user_id") REFERENCES "tenant_users" ("tenant_id", "id");--> statement-breakpoint
CREATE INDEX "equipment_items_holder_tenant_user_idx" ON "equipment_items" USING btree ("tenant_id", "current_holder_tenant_user_id");--> statement-breakpoint
