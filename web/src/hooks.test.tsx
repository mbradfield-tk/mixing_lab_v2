import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoCompute } from "./hooks";

describe("useAutoCompute", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const settle = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
  };

  it("runs once the request settles, skips current results and drops superseded ones", async () => {
    const resolvers: Record<string, (v: string) => void> = {};
    const run = vi.fn((key: string) => new Promise<string>((resolve) => (resolvers[key] = resolve)));
    const onResult = vi.fn();
    const { result, rerender } = renderHook(
      ({ requestKey, resultKey }: { requestKey: string | null; resultKey: string | null }) =>
        useAutoCompute({ requestKey, resultKey, run: () => run(requestKey!), onResult }),
      { initialProps: { requestKey: "a" as string | null, resultKey: "a" as string | null } },
    );
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(result.current.pending).toBe(false);

    rerender({ requestKey: "b", resultKey: "a" });
    expect(result.current.pending).toBe(true);
    rerender({ requestKey: "c", resultKey: "a" });
    await settle();
    expect(run.mock.calls.map((c) => c[0])).toEqual(["c"]);

    rerender({ requestKey: "d", resultKey: "a" });
    await settle();
    await act(async () => resolvers.c("stale"));
    expect(onResult).not.toHaveBeenCalled();
    await act(async () => resolvers.d("fresh"));
    expect(onResult).toHaveBeenCalledWith("fresh", "d");

    rerender({ requestKey: null, resultKey: "d" });
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
    expect(result.current.pending).toBe(false);
  });

  it("reports a failure for the request that failed and retries on demand", async () => {
    let fail = true;
    const run = vi.fn(() => (fail ? Promise.reject(new Error("boom")) : Promise.resolve("ok")));
    const onResult = vi.fn();
    const { result, rerender } = renderHook(
      ({ requestKey }: { requestKey: string }) => useAutoCompute({ requestKey, resultKey: null, run, onResult }),
      { initialProps: { requestKey: "a" } },
    );
    await settle();
    expect(result.current.error).toBe("boom");
    expect(result.current.pending).toBe(false);

    fail = false;
    act(() => result.current.retry());
    await settle();
    expect(onResult).toHaveBeenCalledWith("ok", "a");

    rerender({ requestKey: "b" });
    expect(result.current.error).toBeNull();
  });
});
