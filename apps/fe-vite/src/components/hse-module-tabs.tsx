/**
 * HSE module sub-nav → tab strip (perbaikan UI murni).
 *
 * Komponen ini HANYA mengganti tampilan sub-nav modul (incidents, corrective
 * actions, hazard assessments, dokumen, dll). NOL perubahan rute/href/handler,
 * NOL guard/BE, NOL data. `to` dan `label` dipakai apa adanya dari spec modul.
 *
 * TEPAT SATU tab aktif: exact match menang; tanpa exact, awalan terpanjang
 * yang menang (awalan lebih pendek sengaja tidak ikut aktif). Pola yang sama
 * dengan `activeNavHref` di `pages.tsx` → paling banyak satu `aria-current`.
 * Link juga memakai `activeOptions={{ exact: true }}` agar state aktif bawaan
 * TanStack Router tidak menandai tab induk pada rute anak. Murni kosmetik;
 * guard tetap 100% di BE.
 */
import { Link, useLocation } from "@tanstack/react-router";

type SubNavItem = { label: string; href: string };

/** Trailing slash dinetralisir (kecuali root) supaya `/documents/` == `/documents`. */
const canonical = (value: string): string =>
  value.length > 1 ? value.replace(/\/+$/, "") : value;

/**
 * SATU pemenang, dua prioritas:
 *  1. exact match — menang walau ada item lain yang merupakan awalannya
 *     (`/inspections/records` TIDAK boleh mengaktifkan `/inspections`).
 *  2. tanpa exact → awalan TERPANJANG (`path === href || path.startsWith(href + "/")`).
 * Item dengan awalan lebih pendek sengaja tidak dikembalikan; pemakai
 * (`activeHref === item.href`) dengan demikian hanya menandai satu tab.
 */
export function activeSubNavHref(pathname: string, items: readonly SubNavItem[]): string | null {
  const raw = pathname.split("?")[0]!.split("#")[0]!;
  const path = canonical(raw);

  const exact = items.find((item) => canonical(item.href) === path);
  if (exact) return exact.href;

  let winner: SubNavItem | null = null;
  for (const item of items) {
    const base = canonical(item.href);
    if (!path.startsWith(`${base}/`)) continue;
    if (winner === null || base.length > canonical(winner.href).length) winner = item;
  }
  return winner?.href ?? null;
}

/** Strip tab horizontal: garis bawah kontainer, tab aktif teal + garis 3px. */
export function HseSubNavTabs({ items, label = "Navigasi modul" }: { items: SubNavItem[]; label?: string }) {
  const pathname = useLocation({ select: (l) => l.pathname });
  const activeHref = activeSubNavHref(pathname, items);
  return (
    <nav className="hse-tabs" aria-label={label}>
      {items.map((item) => (
        <Link
          key={item.href}
          to={item.href as never}
          activeOptions={{ exact: true }}
          className="hse-tab"
          aria-current={activeHref === item.href ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
