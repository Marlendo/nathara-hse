import { describe, expect, it } from 'vitest'
import { readProductionCutoverSection } from './test/read-production-cutover-section'
import { REPORT_VIEWS_SQL } from './views'

describe('reporting view cutover', () => {
  it('exposes tenant additional fields without industry-specific projection columns', () => {
    const skills = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_skill_assignments'),
    )
    expect(skills).toContain('AS additional_fields')
    expect(skills).toContain("definition.value_mode = 'type'")
    expect(skills).toContain('answer.skill_assignment_id = a.id')
    expect(skills).not.toMatch(/cwb|shop_field_layoff/i)
  })

  it('reads equipment categories from each asset rather than its type', () => {
    const fleet = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_equipment_fleet'),
    )
    expect(fleet).toBeDefined()
    expect(fleet).toContain('type_category.name                   AS type_category')
    expect(fleet).toContain('LEFT JOIN equipment_categories type_category')
    expect(fleet).toContain('type_category.id = e.category_id')
    expect(fleet).toContain('type_category.tenant_id = e.tenant_id')
    expect(fleet).not.toContain('type_category.id = t.category_id')
    expect(fleet).not.toContain('t.category                           AS type_category')
  })

  it('exposes assigned training and legacy-parity runtime filter fields', () => {
    const training = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_training_matrix'),
    )
    expect(training).toBeDefined()
    expect(training).toContain('p.department_id                   AS department_id')
    expect(training).toContain('c.delivery_type                   AS delivery_type')
    expect(training).toContain('AS group_ids')
    expect(training).toContain('AS group_id_list')
    expect(training).toContain('FROM compliance_status cs')
    expect(training).toContain('AS is_required')
    expect(training).toContain('c.course_type                     AS course_type')
    expect(training).toContain('p.status                          AS person_status')
    expect(training).not.toContain("p.status = 'active'")
    expect(training?.indexOf('AS course_type')).toBeGreaterThan(
      training?.indexOf('AS is_required') ?? -1,
    )
    expect(training?.indexOf('AS person_status')).toBeGreaterThan(
      training?.indexOf('AS group_id_list') ?? -1,
    )
  })

  it('joins employee department and status onto training records and skills', () => {
    const records = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_training_records'),
    )
    const skills = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_skill_assignments'),
    )
    expect(records).toContain('p.status AS person_status')
    expect(records).toContain('AS department_name')
    expect(records).toContain('AS group_id_list')
    expect(records).toContain('c.code AS course_code')
    expect(skills).toContain('AS department_name')
    expect(skills?.indexOf('AS department_name')).toBeGreaterThan(
      skills?.indexOf('AS group_id_list') ?? -1,
    )
  })

  it('provides readable PPE and corrective-action parity dimensions', () => {
    const ppe = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_ppe_items'),
    )
    const correctiveActions = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_corrective_actions'),
    )
    expect(ppe).toContain('type.name AS ppe_type')
    expect(ppe).toContain('AS holder_name')
    expect(ppe).toContain('AS holder_status')
    expect(ppe).toContain('AS holder_employee_no')
    expect(ppe).toContain('item.last_annual_inspection_on')
    expect(ppe).toContain('department.name AS department_name')
    expect(ppe).toContain('AS group_id_list')
    expect(ppe?.indexOf('item.deleted_at')).toBeLessThan(ppe?.indexOf('item.is_draft') ?? -1)
    expect(correctiveActions).toContain('owner.display_name AS owner_name')
    expect(correctiveActions).toContain('department.name AS department_name')
    expect(correctiveActions).toContain('AS group_id_list')
    expect(correctiveActions).toContain('location.name AS location_name')
  })

  it('retires the installed legacy fleet view before dropping its source column', () => {
    const migration = readProductionCutoverSection('0033_physical_schema_convergence.sql')
    const dropViewAt = migration.indexOf('DROP VIEW IF EXISTS "report_equipment_fleet"')
    const dropColumnAt = migration.indexOf('ALTER TABLE "equipment_types" DROP COLUMN "category"')

    expect(dropViewAt).toBeGreaterThan(-1)
    expect(dropColumnAt).toBeGreaterThan(dropViewAt)
  })

  it('keeps report_equipment_items append-only with an explicit column list', () => {
    const view = REPORT_VIEWS_SQL.find((statement) =>
      statement.includes('CREATE OR REPLACE VIEW report_equipment_items'),
    )
    expect(view).toBeDefined()
    expect(view).not.toMatch(/\bSELECT\s+\*/i)
    expect(view).not.toMatch(/\be\.\*/i)

    // Physical column order of equipment_items before 0109, followed by the
    // computed alias installed in the original projection.
    const installedColumns = [
      'id',
      'tenant_id',
      'type_id',
      'category_id',
      'asset_tag',
      'serial_number',
      'name',
      'description',
      'notes',
      'qr_token',
      'status',
      'is_draft',
      'manufacturer',
      'model',
      'model_year',
      'purchase_date',
      'purchase_price',
      'purchase_vendor',
      'warranty_expires_on',
      'ownership',
      'rental_provider',
      'rental_ends_on',
      'vin',
      'license_plate',
      'registration_expires_on',
      'insurance_expires_on',
      'current_hours',
      'current_odometer',
      'meters_updated_at',
      'fuel_type',
      'power_rating',
      'capacity',
      'weight',
      'dimensions',
      'current_site_org_unit_id',
      'current_holder_person_id',
      'photo_attachment_id',
      'manual_attachment_id',
      'requires_pre_use_inspection',
      'pre_use_inspection_type_id',
      'last_pre_use_inspection_at',
      'is_missing',
      'last_seen_at',
      'last_seen_site_org_unit_id',
      'last_seen_holder_person_id',
      'missing_reported_at',
      'missing_reported_by',
      'missing_last_seen_at',
      'missing_last_seen_location',
      'missing_notes',
      'missing_found_at',
      'bulk_qr_token',
      'bulk_qr_generated_at',
      'is_available_for_checkout',
      'metadata',
      'created_at',
      'updated_at',
      'deleted_at',
      'department_id',
      'next_oil_change_due',
    ]

    const projection = view!.slice(view!.indexOf('SELECT'), view!.indexOf('FROM equipment_items e'))
    const aliases = [...projection.matchAll(/\bAS\s+(\w+)/g)].map((m) => m[1])
    expect(aliases).toEqual([...installedColumns, 'current_holder_tenant_user_id'])
  })
})
