-- SA-HSE-0033 P1 — D33-1=A (Draft via kolom `in_progress` yang sudah ada,
-- TANPA mengubah enum `hazid_review_status`) + D33-2=A (backfill baris lama).
-- Aman PG18: DML + CREATE OR REPLACE FUNCTION. `in_progress` dikecualikan
-- dari perbandingan konten trigger (`0084_hazard_signing_usability.sql`),
-- sehingga backfill/transisi Draft TIDAK menaikkan `signing_revision`
-- dan TIDAK menginvalidasi tanda tangan.
UPDATE hazid_assessments
SET in_progress = false
WHERE in_progress = true
  AND (signing_frozen_at IS NOT NULL OR review_status <> 'pending');
--> statement-breakpoint
-- Revisi baru setelah konten diubah membuka kembali state Draft. Semua
-- perilaku lain (round ditutup, roster disalin, review direset) SAMA dengan
-- definisi `0061_hazard_signing_inline.sql`.
CREATE OR REPLACE FUNCTION advance_hazid_signing_revision(p_tenant_id uuid, p_assessment_id uuid, p_revision integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE current_revision integer;
BEGIN
  SELECT signing_revision INTO current_revision FROM hazid_assessments
    WHERE tenant_id = p_tenant_id AND id = p_assessment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assessment not found'; END IF;
  IF current_revision <> p_revision THEN RAISE EXCEPTION 'Assessment changed; retry the operation'; END IF;
  UPDATE hazid_signing_rounds SET ended_at = now(), updated_at = now()
    WHERE tenant_id = p_tenant_id AND assessment_id = p_assessment_id AND revision = current_revision;
  INSERT INTO hazid_assessment_signatures
    (tenant_id, assessment_id, revision, signature_type, person_id, external_name, signer_name, cs_entrant, cs_attendant, cs_rescue)
    SELECT s.tenant_id, s.assessment_id, current_revision + 1, s.signature_type, s.person_id,
      s.external_name, s.signer_name, s.cs_entrant, s.cs_attendant, s.cs_rescue
    FROM hazid_assessment_signatures s LEFT JOIN people p ON p.tenant_id = s.tenant_id AND p.id = s.person_id
    WHERE s.tenant_id = p_tenant_id AND s.assessment_id = p_assessment_id AND s.revision = current_revision
      AND (s.person_id IS NULL OR (p.status = 'active' AND p.deleted_at IS NULL));
  UPDATE hazid_assessments SET signing_revision = current_revision + 1, signing_frozen_at = NULL,
    in_progress = true,
    review_status = 'pending', reviewed_at = NULL, reviewed_by_tenant_user_id = NULL, review_note = NULL,
    updated_at = now()
    WHERE tenant_id = p_tenant_id AND id = p_assessment_id;
  RETURN current_revision + 1;
END;
$$;
