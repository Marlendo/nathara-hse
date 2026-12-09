/**
 * Adapter navigasi — pengganti `next/link` + `next/navigation`.
 * Dipakai batch port berikutnya supaya kontrak UI/UX tidak berubah.
 */
export {
  Link,
  Outlet,
  redirect,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
  useRouter,
} from "@tanstack/react-router";
export type { LinkProps } from "@tanstack/react-router";
