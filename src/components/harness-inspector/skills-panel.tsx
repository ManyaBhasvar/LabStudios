"use client";

import { Badge } from "@/components/ui/badge";

export function SkillsPanel({
  enabledSkills,
  activeSkills,
}: {
  enabledSkills: readonly string[];
  activeSkills: readonly string[] | null;
}) {
  const activeSet = new Set(activeSkills ?? []);
  const inactiveSkills = enabledSkills.filter((s) => !activeSet.has(s));

  return (
    <div className="flex flex-col gap-3 border-t border-border py-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-foreground">Trusted Runtime Skills</p>
        <span className="font-mono text-muted-foreground tabular-nums">
          {activeSkills ? activeSkills.length : 0} active /{" "}
          {enabledSkills.length} enabled
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(activeSkills ?? []).length > 0 ? (
            (activeSkills ?? []).map((skill) => (
              <Badge
                key={skill}
                variant="outline"
                className="border-success/35 bg-success/12 font-mono text-success"
              >
                {skill}
              </Badge>
            ))
          ) : (
            <span className="text-muted-foreground">No active runtime skills</span>
          )}
        </div>

        {inactiveSkills.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">Standby:</span>
            {inactiveSkills.map((skill) => (
              <Badge
                key={skill}
                variant="secondary"
                className="font-mono text-muted-foreground"
              >
                {skill}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
