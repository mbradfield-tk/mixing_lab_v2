/** What a typed number must satisfy. A blank input is never replaced by a default. */
export type Rule = "number" | "positive" | "nonNegative";
export type Check = [label: string, value: string | undefined, rule: Rule];

const parse = (value: string | undefined): number => (value === undefined || value.trim() === "" ? Number.NaN : Number(value));

/** Why ``value`` breaks ``rule`` (for display beside the input), or undefined when it is usable. */
export function ruleError(value: string | undefined, rule: Rule): string | undefined {
  const x = parse(value);
  if (!Number.isFinite(x)) return "Enter a number";
  if (rule === "positive" && !(x > 0)) return "Must be greater than 0";
  if (rule === "nonNegative" && x < 0) return "Cannot be negative";
  return undefined;
}

/** The message for the first check that fails, or null when every value is usable. */
export function firstInvalid(checks: Check[]): string | null {
  for (const [label, value, rule] of checks) {
    const x = parse(value);
    if (!Number.isFinite(x)) return `Enter a number for ${label}.`;
    if (rule === "positive" && !(x > 0)) return `${label} must be greater than 0.`;
    if (rule === "nonNegative" && x < 0) return `${label} cannot be negative.`;
  }
  return null;
}
