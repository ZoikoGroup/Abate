// backend/src/domains/ai/kill-switch-scope.ts
import { AppError } from "../../platform/errors";
import { toolProviders } from "../actions/dispatch";
import { DEFAULT_AI_USE_CASES } from "./run";

/**
 * Canonical form of a scope an operator is about to switch on. A name that nothing checks is refused, because the
 * operator would believe the feature was off. Switching off accepts any name, so an old row can still be cleared.
 */
export function killSwitchScope(scope: string, activating: boolean): string {
  const [, kind, name] = /^(use_case|model|provider|tool|connector|pack):(.+)$/i.exec(scope.trim()) ?? [];
  const canonical = kind
    ? `${kind.toLowerCase()}:${kind.toLowerCase() === "use_case" ? name!.toLowerCase() : name}`
    : scope.trim().toLowerCase();
  if (!activating) return canonical;

  const known = !kind
    ? canonical === "all_ai" || canonical === "release_path"
    : kind.toLowerCase() === "use_case"
      ? name!.toLowerCase() in DEFAULT_AI_USE_CASES
      : kind.toLowerCase() === "tool"
        ? name!.toLowerCase() in toolProviders
        : true;
  if (!known) {
    throw new AppError(
      "VALIDATION",
      `Unknown kill switch scope '${scope}'. Use all_ai, release_path, use_case:<${Object.keys(DEFAULT_AI_USE_CASES).join("|")}>, ` +
        `tool:<${Object.keys(toolProviders).join("|")}>, or model:, provider:, connector: or pack: followed by a name.`
    );
  }
  return canonical;
}
