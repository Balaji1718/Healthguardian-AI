import { Component, type ErrorInfo, type ReactNode } from "react";
import { ANATOMICAL_REGIONS } from "@/features/anatomy/config/anatomy-config";
import type { AnatomicalRegionState } from "@/features/anatomy/types";
import { useTranslation } from "@/locales/i18n";

export interface AccessibleAnatomyFallbackProps {
  regionStates: Record<string, AnatomicalRegionState>;
  selectedRegion: AnatomicalRegionState | null;
  onSelectRegion: (state: AnatomicalRegionState | null) => void;
  webglUnavailable?: boolean;
}

export function AccessibleAnatomyFallback({
  regionStates,
  selectedRegion,
  onSelectRegion,
  webglUnavailable = false,
}: AccessibleAnatomyFallbackProps) {
  const { t } = useTranslation();
  const regions = Object.values(ANATOMICAL_REGIONS);
  const activeId = selectedRegion?.id ?? regions[0]?.id ?? null;
  const activeMeta = activeId ? ANATOMICAL_REGIONS[activeId] : null;
  const activeState = activeId ? regionStates[activeId] : null;

  return (
    <div
      role="region"
      aria-label={t("anatomyFallback.regionTitle")}
      className="p-4 sm:p-6 space-y-4 bg-card/80"
    >
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">
          {t("anatomyFallback.regionTitle")}
        </h3>
        <p className="text-xs text-muted-foreground">
          {webglUnavailable
            ? t("anatomyFallback.webglUnavailable")
            : t("anatomyFallback.selectRegionPrompt")}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {regions.map((region) => {
          const st = regionStates[region.id];
          const isSelected = activeId === region.id;
          return (
            <button
              key={region.id}
              type="button"
              onClick={() => onSelectRegion(regionStates[region.id] ?? null)}
              aria-pressed={isSelected}
              className={`text-left rounded-xl border p-3 text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isSelected
                  ? "border-primary bg-primary/10 text-foreground"
                  : "bg-background hover:bg-muted/50 text-foreground"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{region.defaultName}</span>
                <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {st?.status ?? "NO_DATA"}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground line-clamp-2">
                {st?.explanation || region.defaultDescription}
              </p>
            </button>
          );
        })}
      </div>

      {activeMeta && activeState && (
        <div className="rounded-xl border bg-background p-3.5 text-xs space-y-1">
          <div className="font-semibold text-foreground">{activeMeta.defaultName}</div>
          <p className="text-muted-foreground">{activeState.explanation}</p>
        </div>
      )}
    </div>
  );
}

interface AnatomyErrorBoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
}

interface AnatomyErrorBoundaryState {
  hasError: boolean;
}

export class AnatomyErrorBoundary extends Component<
  AnatomyErrorBoundaryProps,
  AnatomyErrorBoundaryState
> {
  constructor(props: AnatomyErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): AnatomyErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn("3D Anatomy scene fallback activated:", error.message, info.componentStack);
  }

  override render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}
