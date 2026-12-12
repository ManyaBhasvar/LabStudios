"use client";

import { Badge } from "@/components/ui/badge";

export function CapabilitiesPanel({
  enabledTools,
  activeTools,
}: {
  enabledTools: readonly string[];
  activeTools: readonly string[] | null;
}) {
  const activeSet = new Set(activeTools ?? []);
  const inactiveTools = enabledTools.filter((t) => !activeSet.has(t));

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">Dynamic Capabilities</p>
        <span className="font-mono text-muted-foreground tabular-nums">
          {activeTools ? activeTools.length : 0} active / {enabledTools.length}{" "}
          authorized
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground">
            Currently Exposed to Model
          </span>
          {activeTools && activeTools.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {activeTools.map((tool) => (
                <Badge
                  key={tool}
                  variant="outline"
                  className="border-primary/45 bg-primary/15 font-mono text-primary-text"
                >
                  {tool}
                </Badge>
              ))}
            </div>
          ) : (
            <span className="text-muted-foreground">None compiled yet</span>
          )}
        </div>

        {inactiveTools.length > 0 ? (
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground">
              Authorized but Held Back This Stage
            </span>
            <div className="flex flex-wrap gap-1.5">
              {inactiveTools.map((tool) => (
                <Badge
                  key={tool}
                  variant="secondary"
                  className="font-mono text-muted-foreground"
                >
                  {tool}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
