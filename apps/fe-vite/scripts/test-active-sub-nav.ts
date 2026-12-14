/**
 * Regression test logika tab modul — TANPA dependency baru (Bun built-in).
 * Dijalankan: bun apps/fe-vite/scripts/test-active-sub-nav.ts
 *
 * Fokus: TEPAT SATU tab aktif. `/documents` adalah awalan `/documents/categories`,
 * jadi exact match harus menang dan tab induk TIDAK boleh ikut aktif.
 */
import { activeSubNavHref } from "../src/components/hse-module-tabs";

type Nav = { label: string; href: string };

const nav = (...entries: [string, string][]): Nav[] =>
  entries.map(([label, href]) => ({ label, href }));

const MODULES: Record<string, Nav[]> = {
  documents: nav(
    ["Documents", "/documents"],
    ["Books", "/documents/books"],
    ["Categories", "/documents/categories"],
    ["Types", "/documents/types"],
    ["Management reviews", "/documents/management-reviews"],
    ["Flows", "/documents/flows"],
    ["Manage", "/documents/manage"],
  ),
  incidents: nav(
    ["Incidents", "/incidents"],
    ["Classifications", "/incidents/classifications"],
    ["Injury types", "/incidents/injury-types"],
    ["Hours", "/incidents/hours"],
    ["Flows", "/incidents/flows"],
    ["Manage", "/incidents/manage"],
  ),
  "corrective-actions": nav(
    ["Corrective Actions", "/corrective-actions"],
    ["Flows", "/corrective-actions/flows"],
    ["Manage", "/corrective-actions/manage"],
  ),
  "hazard-assessments": nav(
    ["Hazard Assessments", "/hazard-assessments"],
    ["Tasks", "/hazard-assessments/tasks"],
    ["Hazards", "/hazard-assessments/hazards"],
    ["Types", "/hazard-assessments/types"],
    ["Risk matrix", "/hazard-assessments/risk-matrix"],
    ["Flows", "/hazard-assessments/flows"],
    ["Manage", "/hazard-assessments/manage"],
  ),
  equipment: nav(
    ["Equipment", "/equipment"],
    ["Inspections", "/equipment/inspections"],
    ["Maintenance", "/equipment/maintenance"],
    ["Vehicle log", "/equipment/vehicle-log"],
    ["Work orders", "/equipment/work-orders"],
    ["Map", "/equipment/map"],
    ["Types", "/equipment/types"],
    ["Categories", "/equipment/categories"],
    ["Station", "/equipment/station"],
    ["Manage", "/equipment/manage"],
  ),
  inspections: nav(
    ["Inspections", "/inspections"],
    ["Records", "/inspections/records"],
    ["Types", "/inspections/types"],
    ["Banks", "/inspections/banks"],
    ["Flows", "/inspections/flows"],
    ["Manage", "/inspections/manage"],
  ),
  people: nav(
    ["People", "/people"],
    ["Crews", "/people/crews"],
    ["Departments", "/people/departments"],
    ["Titles", "/people/titles"],
    ["Trades", "/people/trades"],
    ["Groups", "/people/groups"],
    ["Org chart", "/people/org-chart"],
    ["Manage", "/people/manage"],
  ),
  training: nav(
    ["Training", "/training"],
    ["Records", "/training/records"],
    ["Courses", "/training/courses"],
    ["Classes", "/training/classes"],
    ["Assessments", "/training/assessments"],
    ["Skills", "/training/skills"],
    ["Authorities", "/training/authorities"],
    ["Library", "/training/library"],
    ["Learn", "/training/learn"],
    ["Credential designs", "/training/credential-designs"],
    ["Manage", "/training/manage"],
  ),
  ppe: nav(
    ["PPE", "/ppe"],
    ["Types", "/ppe/types"],
    ["Banks", "/ppe/banks"],
    ["Inspections", "/ppe/inspections"],
    ["Issue", "/ppe/issue"],
    ["Manage", "/ppe/manage"],
  ),
  locations: nav(
    ["Locations", "/locations"],
    ["Units", "/locations/units"],
    ["Custom fields", "/locations/custom-fields"],
    ["Manage", "/locations/manage"],
  ),
  compliance: nav(
    ["Compliance", "/compliance"],
    ["Aging", "/compliance/aging"],
    ["Expiring", "/compliance/expiring"],
    ["By person", "/compliance/by-person"],
    ["Mine", "/compliance/mine"],
    ["Obligations", "/compliance/obligations"],
  ),
  journals: nav(
    ["Journals", "/journals"],
    ["Records", "/journals/records"],
    ["Tags", "/journals/tags"],
    ["Flows", "/journals/flows"],
    ["Manage", "/journals/manage"],
  ),
  reports: nav(
    ["Reports", "/reports"],
    ["Definitions", "/reports/definitions"],
    ["Schedules", "/reports/schedules"],
    ["Briefs", "/reports/briefs"],
  ),
  apps: nav(
    ["Applications", "/apps"],
    ["Responses", "/apps/responses"],
    ["Sessions", "/apps/sessions"],
    ["Transcripts", "/apps/transcripts"],
  ),
  insights: nav(["Insights", "/insights"], ["Library", "/insights/library"]),
  notifications: nav(
    ["Notifications", "/notifications"],
    ["Preferences", "/notifications/preferences"],
  ),
  tools: nav(["Tools", "/tools"], ["Safe distance", "/tools/safe-distance"]),
};

type Case = { name: string; path: string; items: Nav[]; expected: string | null };

const cases: Case[] = [
  { name: "documents/categories → hanya Categories", path: "/documents/categories", items: MODULES.documents!, expected: "/documents/categories" },
  { name: "documents → Documents", path: "/documents", items: MODULES.documents!, expected: "/documents" },
  { name: "documents/ (trailing slash) → Documents", path: "/documents/", items: MODULES.documents!, expected: "/documents" },
  { name: "incidents/injury-types → hanya Injury types", path: "/incidents/injury-types", items: MODULES.incidents!, expected: "/incidents/injury-types" },
  { name: "equipment/categories → hanya Categories", path: "/equipment/categories", items: MODULES.equipment!, expected: "/equipment/categories" },
  { name: "child route → induk terdekat", path: "/documents/categories/550e8400", items: MODULES.documents!, expected: "/documents/categories" },
  { name: "child route → induk terdekat (incidents)", path: "/incidents/injury-types/42", items: MODULES.incidents!, expected: "/incidents/injury-types" },
  { name: "query/hash diabaikan", path: "/documents/categories?page=2#rows", items: MODULES.documents!, expected: "/documents/categories" },
  { name: "tanpa cocokan → nol tab aktif", path: "/dashboard", items: MODULES.documents!, expected: null },
];

// Setiap href di semua modul harus menang exact terhadap dirinya sendiri.
for (const [moduleName, items] of Object.entries(MODULES)) {
  for (const item of items) {
    cases.push({
      name: `${moduleName}: exact ${item.href}`,
      path: item.href,
      items,
      expected: item.href,
    });
  }
}

let failed = 0;
for (const testCase of cases) {
  const winner = activeSubNavHref(testCase.path, testCase.items);
  const activeLabels = testCase.items
    .filter((item) => winner === item.href)
    .map((item) => item.label);
  const ok = winner === testCase.expected && activeLabels.length <= 1;
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${testCase.name} → ${activeLabels.join(", ") || "(none)"}`,
  );
}

console.log(`\n${cases.length - failed}/${cases.length} kasus lulus.`);
if (failed > 0) process.exitCode = 1;
