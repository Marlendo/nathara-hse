/**
 * HSE module sub-nav → tab strip (perbaikan UI murni).
 *
 * Komponen ini HANYA mengganti tampilan sub-nav modul (incidents, corrective
 * actions, hazard assessments, dokumen, dll). NOL perubahan rute/href/handler,
 * NOL guard/BE, NOL data. `to` dan `label` dipakai apa adanya dari spec modul.
 *
 * Satu tab aktif ditentukan dari pathname via kecocokan awalan terpanjang —
 * pola yang sama dengan `activeNavHref` di `pages.tsx` → paling banyak satu
 * `aria-current="page"`. Murni kosmetik; guard tetap 100% di BE.
 */
import { Link, useLocation } from "@tanstack/react-router";

type SubNavItem = { label: string; href: string };

/** Pemenang awalan terpanjang; `path === href` atau `path.startsWith(href + "/")`. */
export function activeSubNavHref(pathname: string, items: readonly SubNavItem[]): string | null {
  const raw = pathname.split("?")[0]!.split("#")[0]!;
  const path = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  let winner: string | null = null;
  for (const item of items) {
    const match = path === item.href || path.startsWith(`${item.href}/`);
    if (match && (winner === null || item.href.length > winner.length)) winner = item.href;
  }
  return winner;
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
          className="hse-tab"
          aria-current={activeHref === item.href ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
