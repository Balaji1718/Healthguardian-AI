import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Archive, Eye, EyeOff, Plus, Shield, Edit3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { healthQueryKeys, useTrackerDefinitions } from "@/features/health/queries";
import {
  archiveTrackerDefinition,
  createTrackerDefinition,
  setTrackerVisibility,
  updateTrackerDefinitionSchema,
} from "@/services/firebase/repositories";
import { TRACKER_VALUE_KINDS, trackerDefinitionInputSchema } from "@/core/validation/schemas";
import { useTranslation } from "@/locales/i18n";
import type { TrackerValueKind } from "@/models";

export function TrackerManager({ uid }: { uid: string | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: trackers = [], isLoading, isError, refetch } = useTrackerDefinitions(uid);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [trackerId, setTrackerId] = useState("");
  const [description, setDescription] = useState("");
  const [valueKind, setValueKind] = useState<TrackerValueKind>("number");
  const [unit, setUnit] = useState("");
  const [scaleMin, setScaleMin] = useState("1");
  const [scaleMax, setScaleMax] = useState("5");
  const [categoriesText, setCategoriesText] = useState("");
  const [allowMultiplePerDay, setAllowMultiplePerDay] = useState(false);
  const [isSensitive, setIsSensitive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyTrackerId, setBusyTrackerId] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setLabel("");
    setTrackerId("");
    setDescription("");
    setValueKind("number");
    setUnit("");
    setScaleMin("1");
    setScaleMax("5");
    setCategoriesText("");
    setAllowMultiplePerDay(false);
    setIsSensitive(false);
  };

  const slugify = (val: string) =>
    val
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^[^a-z]+/, "")
      .slice(0, 36);

  const handleSave = async () => {
    if (!uid || saving) return;
    const id = editingId || trackerId.trim() || slugify(label);
    const input = {
      trackerId: id,
      label: label.trim(),
      description: description.trim() || null,
      valueKind,
      unit: unit.trim() || null,
      scaleMin: valueKind === "rating" ? Number(scaleMin) : null,
      scaleMax: valueKind === "rating" ? Number(scaleMax) : null,
      categories:
        valueKind === "categorical"
          ? categoriesText
              .split(",")
              .map((c) => c.trim())
              .filter(Boolean)
          : null,
      allowMultiplePerDay,
      isSensitive,
    };

    const parsed = trackerDefinitionInputSchema.safeParse(input);
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message || "Invalid tracker definition.");
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await updateTrackerDefinitionSchema(uid, editingId, parsed.data);
        toast.success("Tracker updated (new immutable schema version created).");
      } else {
        await createTrackerDefinition(uid, parsed.data);
        toast.success("Custom tracker created.");
      }
      await qc.invalidateQueries({ queryKey: healthQueryKeys.trackerDefinitions(uid) });
      resetForm();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save custom tracker.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="surface space-y-4 rounded-2xl border p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t("trackersUi.title")}</h2>
          <p className="text-xs text-muted-foreground">{t("trackersUi.oadNotice")}</p>
        </div>
        {editingId && (
          <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
            Cancel Edit
          </Button>
        )}
      </div>

      {/* Create / Edit Form */}
      <div className="grid gap-3 sm:grid-cols-2 rounded-xl border bg-muted/20 p-4">
        <div className="space-y-1">
          <Label htmlFor="tracker-label">Label</Label>
          <Input
            id="tracker-label"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              if (!editingId) setTrackerId(slugify(e.target.value));
            }}
            placeholder="e.g., Afternoon Energy, Meditation"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tracker-kind">Value Type</Label>
          <select
            id="tracker-kind"
            value={valueKind}
            onChange={(e) => setValueKind(e.target.value as TrackerValueKind)}
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
          >
            {TRACKER_VALUE_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>

        {(valueKind === "number" || valueKind === "duration") && (
          <div className="space-y-1">
            <Label htmlFor="tracker-unit">Unit (optional)</Label>
            <Input
              id="tracker-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder={valueKind === "duration" ? "min" : "e.g., bpm, steps"}
            />
          </div>
        )}

        {valueKind === "rating" && (
          <div className="flex items-center gap-2">
            <div className="space-y-1 flex-1">
              <Label htmlFor="tracker-min">Min</Label>
              <Input
                id="tracker-min"
                type="number"
                value={scaleMin}
                onChange={(e) => setScaleMin(e.target.value)}
              />
            </div>
            <div className="space-y-1 flex-1">
              <Label htmlFor="tracker-max">Max</Label>
              <Input
                id="tracker-max"
                type="number"
                value={scaleMax}
                onChange={(e) => setScaleMax(e.target.value)}
              />
            </div>
          </div>
        )}

        {valueKind === "categorical" && (
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="tracker-cats">Allowed Categories (comma-separated)</Label>
            <Input
              id="tracker-cats"
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
              placeholder="e.g., Low, Moderate, High"
            />
          </div>
        )}

        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="tracker-desc">Description (optional)</Label>
          <Input
            id="tracker-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief note for your own reference"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:col-span-2 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowMultiplePerDay}
              onChange={(e) => setAllowMultiplePerDay(e.target.checked)}
            />
            Allow multiple readings per day
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isSensitive}
              onChange={(e) => setIsSensitive(e.target.checked)}
            />
            <Shield className="size-3.5 text-primary" />
            Mark sensitive (exclude from external AI)
          </label>
        </div>

        <div className="sm:col-span-2">
          <Button type="button" size="sm" disabled={saving || !uid} onClick={handleSave}>
            <Plus className="size-3.5 mr-1" />
            {editingId ? "Save New Schema Version" : "Create Custom Tracker"}
          </Button>
        </div>
      </div>

      {/* Existing Trackers List */}
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading trackers…</p>
      ) : isError ? (
        <div className="flex items-center gap-2 text-xs text-destructive">
          <span>Could not load trackers.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      ) : trackers.length === 0 ? (
        <p className="text-xs text-muted-foreground">No custom trackers created yet.</p>
      ) : (
        <div className="space-y-2">
          {trackers.map(({ definition, activeVersion }) => (
            <div
              key={definition.trackerId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 font-semibold">
                  <span>{definition.label}</span>
                  <Badge variant="outline">
                    {activeVersion.valueKind} · v{definition.currentVersion}
                  </Badge>
                  {definition.isSensitive && <Badge variant="secondary">Sensitive</Badge>}
                  {definition.archived && <Badge variant="destructive">Archived</Badge>}
                </div>
                {definition.description && (
                  <p className="text-muted-foreground">{definition.description}</p>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving || busyTrackerId === definition.trackerId}
                  onClick={() => {
                    setEditingId(definition.trackerId);
                    setTrackerId(definition.trackerId);
                    setLabel(definition.label);
                    setDescription(definition.description || "");
                    setValueKind(activeVersion.valueKind);
                    setUnit(activeVersion.unit || "");
                    setScaleMin(String(activeVersion.scaleMin ?? 1));
                    setScaleMax(String(activeVersion.scaleMax ?? 5));
                    setCategoriesText((activeVersion.categories ?? []).join(", "));
                    setAllowMultiplePerDay(Boolean(activeVersion.allowMultiplePerDay));
                    setIsSensitive(Boolean(definition.isSensitive));
                  }}
                >
                  <Edit3 className="size-3.5 mr-1" /> Edit
                </Button>
                {!definition.archived && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving || busyTrackerId === definition.trackerId}
                    onClick={async () => {
                      if (!uid) return;
                      setBusyTrackerId(definition.trackerId);
                      try {
                        await setTrackerVisibility(uid, definition.trackerId, !definition.visible);
                        await qc.invalidateQueries({
                          queryKey: healthQueryKeys.trackerDefinitions(uid),
                        });
                      } catch (err) {
                        toast.error(
                          err instanceof Error ? err.message : "Failed to update visibility.",
                        );
                      } finally {
                        setBusyTrackerId(null);
                      }
                    }}
                  >
                    {definition.visible ? (
                      <>
                        <EyeOff className="size-3.5 mr-1" /> Hide
                      </>
                    ) : (
                      <>
                        <Eye className="size-3.5 mr-1" /> Show
                      </>
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving || busyTrackerId === definition.trackerId}
                  onClick={async () => {
                    if (!uid) return;
                    setBusyTrackerId(definition.trackerId);
                    try {
                      await archiveTrackerDefinition(
                        uid,
                        definition.trackerId,
                        !definition.archived,
                      );
                      await qc.invalidateQueries({
                        queryKey: healthQueryKeys.trackerDefinitions(uid),
                      });
                    } catch (err) {
                      toast.error(
                        err instanceof Error ? err.message : "Failed to update archive status.",
                      );
                    } finally {
                      setBusyTrackerId(null);
                    }
                  }}
                >
                  <Archive className="size-3.5 mr-1" />
                  {definition.archived ? "Restore" : "Archive"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
