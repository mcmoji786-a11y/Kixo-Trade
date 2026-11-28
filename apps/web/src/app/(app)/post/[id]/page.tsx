import { Suspense } from "react";
import type { Metadata } from "next";
import { ThreadView } from "@/components/social/posts/thread-view";

export const metadata: Metadata = { title: "Post on Kixo", description: "A Kixo trader's post and the replies to it" };

export default function PostPage() {
  // ThreadView reads the id from the URL in the browser, which needs a Suspense boundary.
  return (
    <Suspense>
      <ThreadView />
    </Suspense>
  );
}
