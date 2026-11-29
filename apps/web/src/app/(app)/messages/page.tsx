import { Suspense } from "react";
import type { Metadata } from "next";
import { MessagesView } from "@/components/messages/chat-view";

export const metadata: Metadata = { title: "Messages", description: "Chat with Kixo traders" };

export default function MessagesPage() {
  // The open chat is in the URL (?c=), read in the browser.
  return (
    <Suspense>
      <MessagesView />
    </Suspense>
  );
}
