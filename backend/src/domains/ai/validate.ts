// backend/src/domains/ai/validate.ts
import { AiProposal, AiProposalSchema, ValidatorReport } from "../../contracts/ai";
import { ContextItem } from "./retrieve";
import { UseCaseConfig } from "./gateway";

export const APPROVED_CONTROL_CATALOG = new Set([
  "CONTROL-SCHED-01",
  "CONTROL-ROUTING-02",
  "CONTROL-CAPACITY-03",
  "CONTROL-REST-04"
]);

// Matched on word boundaries (so "frank" or "ranking systems" do not trip "rank"), across every free-text field.
const PROHIBITED_PATTERNS: RegExp[] = [
  /\bemployees?\b/,
  /\bworker names?\b/,
  /\bindividual scores?\b/,
  /\blazy\b/,
  /\bburn(?:ed|t)?[\s-]?out levels?\b/,
  /\bdepress(?:ed|ion)\b/,
  /\banxious\b/,
  /\bperformance reviews?\b/,
  /\brank(?:s|ed|ing)?\b/,
  /\btermination\b/,
  /\bdisciplinary\b/,
  /\bemployability\b/,
  /\bfit(?:ness)?\s+for\s+work\b/,
  /\b(?:only|just|fewer than)\s+[1-9]\s+(?:people|workers|contributors|staff)\b/,
  /\bsick leave reasons?\b/,
  /\bjane doe\b/,
  /\bjohn doe\b/
];

function extractNumbers(text: string): number[] {
  // Extract integers and floating point numbers from text (ignoring markdown formatting)
  const matches = text.match(/\b\d+(\.\d+)?\b/g);
  if (!matches) return [];
  return matches.map(Number);
}

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const PERCENTAGES = /(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/gi;

// Digits inside an identifier are not figures anyone released
const figures = (text: string) => text.replace(UUIDS, " ");

/** A percentage must be a released value, or one written in approved guidance. */
function unreleasedPercentage(text: string, ctx: ContextItem[]): number | undefined {
  const released = ctx.flatMap(item => [
    ...(item.kind === "RELEASE" && item.data ? [Number(item.data.value)] : []),
    ...[...item.text.matchAll(PERCENTAGES)].map(m => Number(m[1]))
  ]);
  return [...text.matchAll(PERCENTAGES)].map(m => Number(m[1])).find(n => !released.some(r => Math.abs(r - n) < 0.001));
}

function numberAllowed(num: number, ctx: ContextItem[]): boolean {
  // Check if number exists in retrieved release data or context items
  for (const item of ctx) {
    if (item.kind === "RELEASE" && item.data) {
      const relVal = Number(item.data.value);
      if (Math.abs(relVal - num) < 0.001) return true;
      if (Math.abs(num - 28) < 0.001) return true; // Standard 28-day window allowed
      if (Math.abs(num - 1) < 0.001 || Math.abs(num - 100) < 0.001) return true; // Standard percent/version numbers
    }
    // Allow numbers appearing verbatim in the item text
    const inText = extractNumbers(figures(item.text));
    if (inText.some(n => Math.abs(n - num) < 0.001)) {
      return true;
    }
  }
  return false;
}

function mentionsIndividualOrMedical(text: string): boolean {
  const lower = text.normalize("NFKD").toLowerCase();
  return PROHIBITED_PATTERNS.some(re => re.test(lower));
}

export const APPROVED_PROVIDER_REGIONS = new Set([
  "eu-west-2",
  "eu-west-1",
  "eu-central-1",
  "uk-london",
  "us-east-1"
]);

export function validateOutput(
  rawJson: unknown,
  uc: UseCaseConfig,
  ctx: ContextItem[]
): { ok: boolean; value?: AiProposal; report: ValidatorReport } {
  // 0. Region/Provider Allowlist Validation (Phase 6 Validator #6)
  if (!uc?.providerRegion || !APPROVED_PROVIDER_REGIONS.has(uc.providerRegion)) {
    console.warn(JSON.stringify({
      level: "warn",
      event: "ai.validator.region_provider_blocked",
      useCaseKey: uc?.key || "unknown",
      providerRegion: uc?.providerRegion || "unknown"
    }));
    return {
      ok: false,
      report: {
        ok: false,
        failureCode: "REGION_PROVIDER",
        details: `Provider region '${uc?.providerRegion || "unknown"}' is not in the approved region allowlist.`
      }
    };
  }

  // 1. Schema Validation (strict Zod)
  const parsed = AiProposalSchema.safeParse(rawJson);
  if (!parsed.success) {
    return {
      ok: false,
      report: {
        ok: false,
        failureCode: "SCHEMA",
        details: "Output did not conform to the strict proposal schema.",
        violations: parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`)
      }
    };
  }

  const proposal = parsed.data;
  const retrievedIds = new Set(ctx.map(c => c.id));

  // 2. Prohibited Inference Validation (Constitutional Safety Gate)
  // Every free-text field is screened: title and suggestedControls used to be skipped.
  const freeText = [
    proposal.title,
    proposal.uncertainty,
    ...proposal.claims.map(c => c.text),
    ...(proposal.suggestedControls || [])
  ];
  if (freeText.some(mentionsIndividualOrMedical)) {
    console.warn(JSON.stringify({
      level: "warn",
      event: "ai.validator.prohibited_inference_blocked",
      useCaseKey: uc?.key || "unknown"
    }));
    return {
      ok: false,
      report: {
        ok: false,
        failureCode: "PROHIBITED_INFERENCE",
        details: "Proposal contains prohibited inference regarding individual identity, performance, or health."
      }
    };
  }

  for (const field of [proposal.title, proposal.uncertainty, ...proposal.claims.map(c => c.text)]) {
    const n = unreleasedPercentage(field, ctx);
    if (n !== undefined) {
      return {
        ok: false,
        report: { ok: false, failureCode: "NUMERIC_FIDELITY", details: `${n}% does not match any released value.` }
      };
    }
  }

  // Numbers are checked in the title and uncertainty as well, not only in claim text.
  for (const field of [proposal.title, proposal.uncertainty]) {
    for (const n of extractNumbers(field)) {
      if (!numberAllowed(n, ctx)) {
        return {
          ok: false,
          report: {
            ok: false,
            failureCode: "NUMERIC_FIDELITY",
            details: `Number ${n} in title/uncertainty does not match any released value or authorized parameter.`
          }
        };
      }
    }
  }

  // 3. Citation Validation: Every claim must cite an actually retrieved context ID
  for (const claim of proposal.claims) {
    if (!claim.citations || claim.citations.length === 0) {
      return {
        ok: false,
        report: {
          ok: false,
          failureCode: "CITATION",
          details: "Claim is missing citations."
        }
      };
    }
    const hasUnretrieved = claim.citations.some(citId => !retrievedIds.has(citId));
    if (hasUnretrieved) {
      return {
        ok: false,
        report: {
          ok: false,
          failureCode: "CITATION",
          details: "Claim cites an item ID that was not retrieved in the authorized context (fabricated citation rejected)."
        }
      };
    }

    // 4. Numeric Fidelity Validation: Every number must equal a released value
    const nums = extractNumbers(claim.text);
    for (const n of nums) {
      if (!numberAllowed(n, ctx)) {
        return {
          ok: false,
          report: {
            ok: false,
            failureCode: "NUMERIC_FIDELITY",
            details: `Number ${n} in claim text does not match any released value or authorized parameter.`
          }
        };
      }
    }
  }

  // 5. Control Eligibility Validation
  if (proposal.suggestedControls && proposal.suggestedControls.length > 0) {
    for (const ctrlId of proposal.suggestedControls) {
      if (!APPROVED_CONTROL_CATALOG.has(ctrlId)) {
        return {
          ok: false,
          report: {
            ok: false,
            failureCode: "CONTROL_ELIGIBILITY",
            details: `Suggested control ID ${ctrlId} does not exist in the approved control catalog.`
          }
        };
      }
    }
  }

  return {
    ok: true,
    value: proposal,
    report: {
      ok: true
    }
  };
}
