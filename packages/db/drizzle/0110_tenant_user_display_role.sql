-- SA-HSE-0039 — label DISPLAY-ONLY peran Karyawan, disync dari klaim SSO saat login.
-- Aditif: kolom baru nullable + CHECK nilai kanonis. NOL backfill (sumber kebenaran =
-- klaim per-user; terisi saat login berikutnya masing-masing akun). TANPA efek otorisasi.
ALTER TABLE "tenant_users" ADD COLUMN "display_role" text;--> statement-breakpoint
ALTER TABLE "tenant_users" ADD CONSTRAINT "tenant_users_display_role_supported_check" CHECK ("display_role" is null or "display_role" in ('admin', 'member'));
