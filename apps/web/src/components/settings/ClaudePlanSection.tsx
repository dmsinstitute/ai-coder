import { ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";
import {
  ANTHROPIC_PLAN_ID,
  CLAUDE_COMPATIBLE_PLANS,
  CUSTOM_PLAN_ID,
  type ClaudePlanDraft,
  findClaudeCompatiblePlan,
  parsePlanModels,
} from "./claudeCompatiblePlans";

export const ANTHROPIC_PLAN_DRAFT: ClaudePlanDraft = {
  planId: ANTHROPIC_PLAN_ID,
  baseUrl: "",
  apiKey: "",
  modelsText: "",
};

/** A plan's starting draft, keeping a key the user already typed. */
export function claudePlanDraftFor(planId: string, current: ClaudePlanDraft): ClaudePlanDraft {
  const plan = findClaudeCompatiblePlan(planId);
  if (plan === undefined) return { ...ANTHROPIC_PLAN_DRAFT, apiKey: current.apiKey };
  return {
    planId,
    baseUrl: plan.baseUrl,
    apiKey: current.apiKey,
    modelsText: plan.models.join(", "),
  };
}

/** Picks the subscription a new Claude instance bills: Anthropic, or a compatible coding plan. */
export function ClaudePlanSection(props: {
  readonly draft: ClaudePlanDraft;
  readonly onChange: (draft: ClaudePlanDraft) => void;
  readonly error: string | null;
}) {
  const { draft } = props;
  const plan = findClaudeCompatiblePlan(draft.planId);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // A custom endpoint has nothing filled in, and a bad URL or model list must be visible to fix.
  const needsAdvanced =
    draft.planId === CUSTOM_PLAN_ID ||
    (props.error !== null &&
      (!/^https?:\/\//.test(draft.baseUrl.trim()) ||
        parsePlanModels(draft.modelsText).length === 0));
  const showAdvanced = advancedOpen || needsAdvanced;
  return (
    <SettingsGroup variant="plain">
      <SettingsRow
        title="Subscription"
        description={
          plan === undefined
            ? "Your Anthropic account, signed in through Claude Code."
            : `${plan.description} Runs Claude Code on the plan.`
        }
        control={
          <Select
            value={draft.planId}
            onValueChange={(value) => {
              if (value !== null) props.onChange(claudePlanDraftFor(value, draft));
            }}
          >
            <SelectTrigger aria-label="Subscription" className="w-full sm:w-64" size="sm">
              <SelectValue>{plan?.label ?? "Anthropic (Claude)"}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={ANTHROPIC_PLAN_ID}>Anthropic (Claude)</SelectItem>
              {CLAUDE_COMPATIBLE_PLANS.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {plan === undefined ? null : (
        <>
          <SettingsRow
            title={<label htmlFor="claude-plan-api-key">API key</label>}
            description={
              plan.keyUrl ? (
                <a
                  href={plan.keyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline underline-offset-2"
                >
                  Get your plan's key
                  <ExternalLinkIcon aria-hidden className="size-3" />
                </a>
              ) : (
                "The key your plan or gateway gave you."
              )
            }
            status={
              props.error === null ? undefined : (
                <span role="alert" className="text-destructive">
                  {props.error}
                </span>
              )
            }
            control={
              <Input
                id="claude-plan-api-key"
                type="password"
                size="sm"
                className="w-full sm:w-64"
                autoComplete="off"
                autoFocus
                spellCheck={false}
                placeholder="Paste the key"
                value={draft.apiKey}
                onChange={(event) => props.onChange({ ...draft, apiKey: event.target.value })}
              />
            }
          />
          <Collapsible open={showAdvanced} onOpenChange={setAdvancedOpen}>
            {needsAdvanced ? null : (
              <div className="flex pt-1">
                <CollapsibleTrigger render={<Button variant="ghost-muted" size="xs" />}>
                  Advanced: endpoint and models
                  <ChevronDownIcon
                    aria-hidden
                    className={cn("transition-transform", showAdvanced && "rotate-180")}
                  />
                </CollapsibleTrigger>
              </div>
            )}
            <CollapsiblePanel animate={false}>
              <SettingsRow
                title={<label htmlFor="claude-plan-base-url">Base URL</label>}
                description="The plan's Anthropic-compatible endpoint."
                control={
                  <Input
                    id="claude-plan-base-url"
                    size="sm"
                    className="w-full sm:w-64"
                    spellCheck={false}
                    placeholder="https://…/anthropic"
                    value={draft.baseUrl}
                    onChange={(event) => props.onChange({ ...draft, baseUrl: event.target.value })}
                  />
                }
              />
              <SettingsRow
                title={<label htmlFor="claude-plan-models">Models</label>}
                description="Model ids, strongest first, separated by commas. Check the plan's docs if one stops working."
                control={
                  <Input
                    id="claude-plan-models"
                    size="sm"
                    className="w-full sm:w-64"
                    spellCheck={false}
                    value={draft.modelsText}
                    onChange={(event) =>
                      props.onChange({ ...draft, modelsText: event.target.value })
                    }
                  />
                }
              />
            </CollapsiblePanel>
          </Collapsible>
        </>
      )}
    </SettingsGroup>
  );
}

/** One-click entries on the first step: each opens straight on its key. */
export function CodingPlanShortcuts(props: {
  readonly disabled: boolean;
  readonly onPick: (planId: string) => void;
}) {
  return (
    <div className="grid gap-2 pt-3">
      <div className="text-sm font-medium text-foreground">Coding plan subscriptions</div>
      <p className="-mt-1 text-xs text-muted-foreground">
        Use a GLM, Kimi, MiniMax, Qwen or Ark plan: pick it, then paste its key.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CLAUDE_COMPATIBLE_PLANS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            disabled={props.disabled}
            onClick={() => props.onPick(entry.id)}
            className="flex min-w-0 flex-col items-start rounded-lg bg-card px-3 py-2 text-left outline-none ring-1 ring-black/5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 dark:bg-white/3 dark:ring-white/5 dark:hover:bg-white/5"
          >
            <span className="w-full truncate text-sm font-medium text-foreground">
              {entry.label}
            </span>
            <span className="w-full truncate text-xs text-muted-foreground">
              {entry.description}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
