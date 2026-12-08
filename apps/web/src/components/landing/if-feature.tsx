"use client";

import type { ReactNode } from "react";
import { useFeatures, type Features } from "@/lib/features";

/** Shows its children only while the admin switch `flag` is on, so a server-rendered
 *  section can drop a part that belongs to a switched-off feature. */
export function IfFeature({ flag, children }: { flag: keyof Features; children: ReactNode }) {
  const f = useFeatures();
  return f[flag] ? <>{children}</> : null;
}
