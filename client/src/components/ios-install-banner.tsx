import { useEffect, useState } from "react";
import { Download, Plus, Share, X } from "lucide-react";
import { Fleeting } from "@/lib/focus";
import { isIOSSafari, isPWA } from "@/lib/pwaUtils";

const storageKey = "ios-install-banner-dismissed";

/** Shows iPhone and iPad owners how to add the app to their Home Screen, which Safari cannot offer by itself. */
export function IOSInstallBanner() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isIOSSafari() || isPWA() || localStorage.getItem(storageKey)) return;
    const timer = setTimeout(() => setIsVisible(true), 2000);
    return () => clearTimeout(timer);
  }, []);

  if (!isVisible) return null;

  const dismiss = () => {
    localStorage.setItem(storageKey, "yes");
    setIsVisible(false);
  };

  const step = "w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 text-[10px] font-bold";
  return (
    <Fleeting as="aside" next={() => []} aria-label="Install myRoommate" className="install-banner fixed bottom-24 inset-x-6 z-50 max-w-[400px] mx-auto">
      <div
        className="glass-card rounded-2xl animate-slide-up p-5 border"
        style={{ background: "var(--popover-surface)", borderColor: "var(--border)", color: "var(--text-secondary)" }}
      >
        <div className="flex items-center gap-2 mb-1">
          <div className="w-8 h-8 rounded-2xl bg-gradient-to-br from-emerald-700 to-cyan-700 flex items-center justify-center">
            <Download className="w-4 h-4 text-white" aria-hidden />
          </div>
          <h2 className="flex-1 font-semibold text-sm" style={{ color: "var(--text-primary)" }}>Install myRoommate</h2>
          <button type="button" onClick={dismiss} aria-label="Close" className="w-11 h-11 -mr-3 rounded-full flex items-center justify-center">
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>
        <p className="text-xs mb-3">Add it to your Home Screen to open it like an app and get notifications.</p>
        <ol className="space-y-2 text-xs">
          <li className="flex items-center gap-2">
            <span className={step} aria-hidden>1</span>
            Tap Share <Share className="w-3 h-3" aria-hidden />
          </li>
          <li className="flex items-center gap-2">
            <span className={step} aria-hidden>2</span>
            Choose "Add to Home Screen" <Plus className="w-3 h-3" aria-hidden />
          </li>
        </ol>
      </div>
    </Fleeting>
  );
}
