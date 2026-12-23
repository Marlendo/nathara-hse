/**
 * Regression test logika tab modul DAN nav atas (admin + non-admin) —
 * TANPA dependency baru (Bun built-in).
 * Dijalankan: bun apps/fe-vite/scripts/test-active-sub-nav.ts
 *
 * Fokus: TEPAT SATU tab aktif. `/inspections` adalah awalan `/inspections/records`,
 * jadi exact match harus menang dan tab induk TIDAK boleh ikut aktif.
 * `activeNavHref` di `pages.tsx` memakai `activeSubNavHref` yang sama.
 */
import { activeSubNavHref } from "../src/components/hse-module-tabs";
import { navLabel } from "../src/components/ui/labels";

type Nav = { label: string; href: string };

const nav = (...entries: [string, string][]): Nav[] =>
  entries.map(([label, href]) => ({ label, href }));

const MODULES: Record<string, Nav[]> = {
  documents: nav(
    ["Documents", "/documents"],
  ),
  incidents: nav(
    ["Incidents", "/incidents"],
    ["Classifications", "/incidents/classifications"],
    ["Injury types", "/incidents/injury-types"],
    ["Hours", "/incidents/hours"],
    ["Flows", "/incidents/flows"],
  ),
  "corrective-actions": nav(
    ["Corrective Actions", "/corrective-actions"],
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
  // Nav equipment hanya "Peralatan" dan "Pemeliharaan" (entri lain dilepas dari nav).
  equipment: nav(
    ["Peralatan", "/equipment"],
    ["Pemeliharaan", "/equipment/maintenance"],
  ),
  inspections: nav(
    ["Inspections", "/inspections"],
    ["Records", "/inspections/records"],
    ["Types", "/inspections/types"],
    ["Banks", "/inspections/banks"],
    ["Flows", "/inspections/flows"],
    ["Manage", "/inspections/manage"],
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

/** Nav modul NON-ADMIN di top navbar (urutan mengikuti nav admin). */
const GENERAL_NAV = nav(
  [navLabel("incidents"), "/workspace/insiden"],
  [navLabel("hira"), "/workspace/hira"],
  [navLabel("capa"), "/workspace/tindakan-korektif"],
);

/** Nav modul ADMIN di top navbar (tidak berubah). */
const ADMIN_MODULE_NAV = nav(
  [navLabel("incidents"), "/incidents"],
  [navLabel("hira"), "/hazard-assessments"],
  [navLabel("capa"), "/corrective-actions"],
  [navLabel("documents"), "/documents"],
  [navLabel("equipment"), "/equipment"],
);

type Case = { name: string; path: string; items: Nav[]; expected: string | null; expectedLabel?: string };

const cases: Case[] = [
  // Top navbar non-admin: tiap seksi rute sendiri, aktif pada rute & sub-rutenya.
  { name: "non-admin: /workspace/insiden → Insiden", path: "/workspace/insiden", items: GENERAL_NAV, expected: "/workspace/insiden", expectedLabel: "Insiden" },
  { name: "non-admin: /workspace/hira → HIRA", path: "/workspace/hira", items: GENERAL_NAV, expected: "/workspace/hira", expectedLabel: "HIRA" },
  { name: "non-admin: /workspace/tindakan-korektif → Tindakan korektif", path: "/workspace/tindakan-korektif", items: GENERAL_NAV, expected: "/workspace/tindakan-korektif", expectedLabel: "Tindakan korektif" },
  { name: "non-admin: sub-rute insiden → Insiden", path: "/workspace/insiden/550e8400", items: GENERAL_NAV, expected: "/workspace/insiden", expectedLabel: "Insiden" },
  { name: "non-admin: sub-rute hira → HIRA", path: "/workspace/hira/550e8400/detail", items: GENERAL_NAV, expected: "/workspace/hira", expectedLabel: "HIRA" },
  { name: "non-admin: sub-rute capa → Tindakan korektif", path: "/workspace/tindakan-korektif/550e8400", items: GENERAL_NAV, expected: "/workspace/tindakan-korektif", expectedLabel: "Tindakan korektif" },
  { name: "non-admin: trailing slash → HIRA", path: "/workspace/hira/", items: GENERAL_NAV, expected: "/workspace/hira", expectedLabel: "HIRA" },
  { name: "non-admin: query/hash diabaikan", path: "/workspace/tindakan-korektif?status=open#rows", items: GENERAL_NAV, expected: "/workspace/tindakan-korektif", expectedLabel: "Tindakan korektif" },
  { name: "non-admin: /workspace → redirect (nol tab aktif)", path: "/workspace", items: GENERAL_NAV, expected: null },
  { name: "non-admin: path tak dikenal → redirect (nol tab aktif)", path: "/workspace/foo/bar", items: GENERAL_NAV, expected: null },
  // Top navbar admin tidak berubah.
  { name: "admin: /incidents/42 → Insiden", path: "/incidents/42", items: ADMIN_MODULE_NAV, expected: "/incidents", expectedLabel: "Insiden" },
  { name: "admin: /hazard-assessments/42 → HIRA", path: "/hazard-assessments/42", items: ADMIN_MODULE_NAV, expected: "/hazard-assessments", expectedLabel: "HIRA" },
  { name: "admin: /corrective-actions/42 → Tindakan korektif", path: "/corrective-actions/42", items: ADMIN_MODULE_NAV, expected: "/corrective-actions", expectedLabel: "Tindakan korektif" },
  { name: "inspections/records → hanya Records", path: "/inspections/records", items: MODULES.inspections!, expected: "/inspections/records" },
  { name: "documents → Documents", path: "/documents", items: MODULES.documents!, expected: "/documents" },
  { name: "documents/ (trailing slash) → Documents", path: "/documents/", items: MODULES.documents!, expected: "/documents" },
  { name: "incidents/injury-types → hanya Injury types", path: "/incidents/injury-types", items: MODULES.incidents!, expected: "/incidents/injury-types" },
  { name: "equipment → hanya Peralatan", path: "/equipment", items: MODULES.equipment!, expected: "/equipment" },
  { name: "equipment/maintenance → hanya Pemeliharaan", path: "/equipment/maintenance", items: MODULES.equipment!, expected: "/equipment/maintenance" },
  { name: "child route → induk terdekat", path: "/inspections/records/550e8400", items: MODULES.inspections!, expected: "/inspections/records" },
  { name: "child route → induk terdekat (incidents)", path: "/incidents/injury-types/42", items: MODULES.incidents!, expected: "/incidents/injury-types" },
  { name: "query/hash diabaikan", path: "/inspections/records?page=2#rows", items: MODULES.inspections!, expected: "/inspections/records" },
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
  const ok =
    winner === testCase.expected &&
    activeLabels.length <= 1 &&
    (testCase.expectedLabel === undefined || activeLabels[0] === testCase.expectedLabel);
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${testCase.name} → ${activeLabels.join(", ") || "(none)"}`,
  );
}

console.log(`\n${cases.length - failed}/${cases.length} kasus lulus.`);
if (failed > 0) process.exitCode = 1;
