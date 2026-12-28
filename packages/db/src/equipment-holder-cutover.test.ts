import { readFileSync } from 'node:fs'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { createTableRelationsHelpers, extractTablesRelationalConfig } from 'drizzle-orm/relations'
import { describe, expect, it } from 'vitest'
import * as schema from './schema'
import { equipmentItems, tenantUsers } from './schema'

const migrationSql = readFileSync(
  new URL('../drizzle/0109_equipment_holder_tenant_user.sql', import.meta.url),
  'utf8',
)
const journal = JSON.parse(
  readFileSync(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
) as { entries: Array<{ idx: number; tag: string; breakpoints: boolean }> }

describe('SA-HSE-0037 U-EQ37-2 — migrasi 0109 pemegang tenant_users', () => {
  it('mencatat idx 108 tag 0109_equipment_holder_tenant_user di journal', () => {
    expect(journal.entries.at(-1)).toMatchObject({
      idx: 108,
      tag: '0109_equipment_holder_tenant_user',
      breakpoints: true,
    })
    expect(journal.entries.filter((entry) => entry.idx === 108)).toHaveLength(1)
  })

  it('berisi tepat 3 statement aditif tanpa DROP/UPDATE/backfill', () => {
    const statements = migrationSql
      .split('--> statement-breakpoint')
      .map((part) => part.replace(/^\s*--[^\n]*$/gm, '').trim())
      .filter(Boolean)
    expect(statements).toEqual([
      'ALTER TABLE "equipment_items" ADD COLUMN "current_holder_tenant_user_id" uuid;',
      'ALTER TABLE "equipment_items" ADD CONSTRAINT "equipment_items_tenant_current_holder_tenant_user_fk" FOREIGN KEY ("tenant_id", "current_holder_tenant_user_id") REFERENCES "tenant_users" ("tenant_id", "id");',
      'CREATE INDEX "equipment_items_holder_tenant_user_idx" ON "equipment_items" USING btree ("tenant_id", "current_holder_tenant_user_id");',
    ])
    expect(migrationSql).not.toMatch(/\b(DROP|UPDATE|INSERT|DEFAULT)\b/i)
    // Kolom lama tetap dormant: tidak disentuh migrasi ini.
    expect(migrationSql).not.toContain('current_holder_person_id"')
    expect(migrationSql).not.toContain('last_seen_holder_person_id')
  })

  it('skema drizzle memuat kolom, FK komposit, index dan relasi tenant_users', () => {
    const config = getTableConfig(equipmentItems)
    const column = config.columns.find((c) => c.name === 'current_holder_tenant_user_id')
    expect(column).toBeDefined()
    expect(column!.notNull).toBe(false)
    expect(column!.default).toBeUndefined()
    expect(config.columns.find((c) => c.name === 'current_holder_person_id')).toBeDefined()
    expect(config.columns.find((c) => c.name === 'last_seen_holder_person_id')).toBeDefined()
    expect(config.columns.find((c) => c.name === 'last_seen_holder_tenant_user_id')).toBeUndefined()

    const fk = config.foreignKeys.find(
      (candidate) => candidate.getName() === 'equipment_items_tenant_current_holder_tenant_user_fk',
    )
    expect(fk).toBeDefined()
    const ref = fk!.reference()
    expect(getTableConfig(ref.foreignTable).name).toBe(getTableConfig(tenantUsers).name)
    expect(ref.columns.map((c) => c.name)).toEqual(['tenant_id', 'current_holder_tenant_user_id'])
    expect(ref.foreignColumns.map((c) => c.name)).toEqual(['tenant_id', 'id'])

    const idx = config.indexes.find(
      (candidate) => candidate.config.name === 'equipment_items_holder_tenant_user_idx',
    )
    expect(idx).toBeDefined()
    expect(idx!.config.columns.map((c) => ('name' in c ? c.name : ''))).toEqual([
      'tenant_id',
      'current_holder_tenant_user_id',
    ])
    expect(getTableConfig(equipmentItems).indexes.find((c) => c.config.name === 'equipment_items_holder_idx')).toBeDefined()

    const { tables } = extractTablesRelationalConfig(schema, createTableRelationsHelpers)
    expect(tables.equipmentItems?.relations.currentHolderTenantUser?.referencedTableName).toBe(
      'tenant_users',
    )
    expect(tables.equipmentItems?.relations.currentHolder?.referencedTableName).toBe('people')
  })
})
