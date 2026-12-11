// Private fork: edits the ordered list of providers and models a usage-limited thread moves to.
import { useAtomValue } from "@effect/atom-react";
import type { UsageLimitFallbackEntry } from "@t3tools/contracts";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { primaryServerProvidersAtom } from "../../state/server";
import { Button } from "../ui/button";

const ANY_MODEL = "";

export function UsageLimitFallbackOrderEditor({
  order,
  onChange,
}: {
  readonly order: ReadonlyArray<UsageLimitFallbackEntry>;
  readonly onChange: (order: ReadonlyArray<UsageLimitFallbackEntry>) => void;
}) {
  const providers = useAtomValue(primaryServerProvidersAtom).filter((provider) => provider.enabled);
  const [instanceId, setInstanceId] = useState("");
  const [model, setModel] = useState(ANY_MODEL);
  const selected = providers.find((provider) => provider.instanceId === instanceId);

  const providerLabel = (id: string) => {
    const provider = providers.find((candidate) => candidate.instanceId === id);
    return provider?.displayName ?? id;
  };
  const modelLabel = (id: string, slug: string | undefined) => {
    if (slug === undefined) return "same model, or its default";
    const provider = providers.find((candidate) => candidate.instanceId === id);
    return provider?.models.find((candidate) => candidate.slug === slug)?.name ?? slug;
  };
  const move = (index: number, offset: number) => {
    const next = [...order];
    const [entry] = next.splice(index, 1);
    next.splice(index + offset, 0, entry!);
    onChange(next);
  };
  const add = () => {
    if (!instanceId) return;
    const entry: UsageLimitFallbackEntry =
      model === ANY_MODEL ? { instanceId } : { instanceId, model };
    if (order.some((existing) => existing.instanceId === entry.instanceId && existing.model === entry.model)) return;
    onChange([...order, entry]);
    setModel(ANY_MODEL);
  };

  return (
    <div className="mt-3 flex flex-col gap-2">
      {order.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No order set. With the switch above on, a free account or provider is picked automatically.
        </p>
      ) : (
        <ol className="flex flex-col gap-1">
          {order.map((entry, index) => (
            <li
              key={`${entry.instanceId}\u0000${entry.model ?? ""}`}
              className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm"
            >
              <span className="w-5 text-right text-xs text-muted-foreground tabular-nums">{index + 1}.</span>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{providerLabel(entry.instanceId)}</span>
                <span className="text-muted-foreground"> · {modelLabel(entry.instanceId, entry.model)}</span>
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Move up"
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Move down"
                disabled={index === order.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Remove"
                onClick={() => onChange(order.filter((_, position) => position !== index))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Provider"
          className="h-8 min-w-36 rounded-md border bg-background px-2 text-sm"
          value={instanceId}
          onChange={(event) => {
            setInstanceId(event.target.value);
            setModel(ANY_MODEL);
          }}
        >
          <option value="">Choose a provider…</option>
          {providers.map((provider) => (
            <option key={provider.instanceId} value={provider.instanceId}>
              {provider.displayName ?? provider.instanceId}
            </option>
          ))}
        </select>
        <select
          aria-label="Model"
          className="h-8 min-w-40 rounded-md border bg-background px-2 text-sm"
          value={model}
          disabled={selected === undefined}
          onChange={(event) => setModel(event.target.value)}
        >
          <option value={ANY_MODEL}>Same model, or its default</option>
          {(selected?.models ?? []).map((candidate) => (
            <option key={candidate.slug} value={candidate.slug}>
              {candidate.name}
            </option>
          ))}
        </select>
        <Button size="sm" variant="outline" disabled={!instanceId} onClick={add}>
          <PlusIcon />
          Add
        </Button>
      </div>
    </div>
  );
}
