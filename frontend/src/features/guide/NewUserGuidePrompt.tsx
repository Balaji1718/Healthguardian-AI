import { Compass, Heart, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useTranslation } from "@/locales/i18n";

interface NewUserGuidePromptProps {
  uid?: string | undefined;
  onStartTour: () => void;
}

function guideStorageKey(uid?: string): string {
  return uid ? `hasCompletedGuide:${uid}` : "hasCompletedGuide";
}

export function NewUserGuidePrompt({ uid, onStartTour }: NewUserGuidePromptProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      // Remove legacy unscoped guide flag so onboarding state never leaks across accounts
      if (uid) localStorage.removeItem("hasCompletedGuide");
      const hasCompleted = localStorage.getItem(guideStorageKey(uid));
      if (!hasCompleted) {
        setVisible(true);
      }
    } catch {
      // ignore
    }
  }, [uid]);

  const handleDismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(guideStorageKey(uid), "dismissed");
    } catch {
      // ignore
    }
  };

  const handleStart = () => {
    setVisible(false);
    onStartTour();
  };

  if (!visible) return null;

  return (
    <div className="mb-6 animate-in fade-in slide-in-from-top-3 duration-300">
      <Card className="relative overflow-hidden border-primary/30 bg-gradient-to-r from-primary/10 via-primary/5 to-card p-0 shadow-sm">
        <button
          type="button"
          onClick={handleDismiss}
          className="absolute right-3 top-3 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t("guidePrompt.dismissLabel")}
        >
          <X className="size-4" />
        </button>

        <CardContent className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex items-start gap-3.5 pr-6">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
              <Heart className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-foreground">
                  {t("guidePrompt.title")}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  <Sparkles className="size-2.5" aria-hidden="true" /> {t("guidePrompt.badge")}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {t("guidePrompt.description")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDismiss}
              className="text-xs text-muted-foreground hover:text-foreground h-8"
            >
              {t("guidePrompt.skip")}
            </Button>
            <Button
              size="sm"
              onClick={handleStart}
              className="text-xs gap-1.5 h-8 font-semibold shadow-xs"
            >
              <Compass className="size-3.5" aria-hidden="true" />
              <span>{t("guidePrompt.start")}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
