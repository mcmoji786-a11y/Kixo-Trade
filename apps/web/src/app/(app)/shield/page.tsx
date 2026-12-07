import { permanentRedirect } from "next/navigation";

/** The product's first name; the page is /insurance now. */
export default function ShieldPage() {
  permanentRedirect("/insurance");
}
