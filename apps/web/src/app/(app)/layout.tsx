import { WalletTrackerDrawer } from "@/components/tracker/wallet-tracker";
import { Suspense } from "react";
import { Sidebar } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { PriceAlertWatcher } from "@/components/token/price-alerts";
import { AlertSync } from "@/components/alerts/alert-sync";
import { ProductTour } from "@/components/tour/product-tour";
import { SniperEngine } from "@/components/sniper/sniper-engine";
import { RealOrderEngine } from "@/components/trade/order-engine";
import { GridEngine } from "@/components/trade/grid-engine";
import { CopyEngine } from "@/components/smart/copy-engine";
import { AiAlertEngine } from "@/components/ai/ai-alert-engine";
import { Toaster } from "@/components/toaster";
import { ShareCardHost } from "@/components/share/cards";
import { ReplayHost } from "@/components/replay/trade-replay";
import { EngagementWatcher } from "@/components/growth/engagement-watcher";
import { AuthGate } from "@/components/account/auth-gate";
import { TermsGate } from "@/components/account/terms-gate";
import { WalletSetupGate } from "@/components/wallet/kixo-wallet-card";
import { DemoBanner } from "@/components/account/demo-banner";
import { LossLimitBar } from "@/components/safety/loss-limit";
import { PageReporter } from "@/components/page-reporter";
import { AnnouncementBar, FeatureGuard } from "@/components/feature-guard";
import { MarketingBanner, MarketingPopup } from "@/components/marketing/marketing-ui";
import { LiveChat } from "@/components/support/live-chat";
import { NewsDock } from "@/components/news/news-panel";
import { LiveNotifier } from "@/components/monitor/live-notifier";
import { ProfileSetup } from "@/components/social/profile-setup";

/** App shell: sidebar navigation, top bar and the page content. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <PriceAlertWatcher />
      <AlertSync />
      <LiveNotifier />
      <ProductTour />
      <ProfileSetup />
      <SniperEngine />
      <RealOrderEngine />
      <GridEngine />
      <CopyEngine />
      <Suspense fallback={null}>
        <AiAlertEngine />
      </Suspense>
      <Toaster />
      <ShareCardHost />
      <ReplayHost />
      <EngagementWatcher />
      <WalletTrackerDrawer />
      <Suspense fallback={null}>
        <LiveChat />
      </Suspense>
      <TermsGate />
      <WalletSetupGate />
      <Suspense fallback={null}>
        <PageReporter />
      </Suspense>
      {/* Both read the URL (usePathname), which needs a Suspense boundary on dynamic routes like /token/[mint]. */}
      {/* The same width as the sidebar's rail (w-14), so the page does not jump when it loads. */}
      <Suspense fallback={<div className="hidden h-screen w-14 shrink-0 border-r border-border bg-surface md:block" />}>
        <Sidebar />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<div className="h-11 border-b border-border" />}>
          <Topbar />
        </Suspense>
        {/* The trade terminal runs edge to edge; other pages keep the centered column. */}
        <DemoBanner />
          <LossLimitBar />
        <AnnouncementBar />
        <MarketingBanner />
        <MarketingPopup />
        <main className="mx-auto w-full max-w-[1800px] flex-1 px-4 pt-2 pb-4 md:px-5 has-[.terminal]:max-w-none has-[.terminal]:p-0">
          {/* Pages the admin paused show a notice instead (lib/features.ts). */}
          <Suspense fallback={children}>
            <AuthGate>
              <FeatureGuard>{children}</FeatureGuard>
            </AuthGate>
          </Suspense>
        </main>
      </div>
      {/* Live news: a panel on the right, the page narrows beside it. */}
      <Suspense fallback={null}>
        <NewsDock />
      </Suspense>
    </div>
  );
}
