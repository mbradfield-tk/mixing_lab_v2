import { describe, expect, it } from "vitest";
import { ApiError, unwrap } from "./client";

describe("unwrap", () => {
  it("names the field of a validation error", () => {
    const response = new Response(null, { status: 422 });
    const error = { detail: [{ loc: ["body", "fluid", "rho_kg_m3"], msg: "Input should be greater than 0" }] };
    expect(() => unwrap({ error, response })).toThrowError(
      new ApiError(422, "fluid.rho_kg_m3: Input should be greater than 0"),
    );
  });
});
