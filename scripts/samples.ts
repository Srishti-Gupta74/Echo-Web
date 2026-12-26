export function summarize(times: number[], failures: number, elapsed: number) {
  const sorted = times.toSorted((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  const attempts = times.length + failures;
  return {
    attempts,
    failures,
    errorRate: attempts ? failures / attempts : null,
    successesPerSecond:
      elapsed > 0 ? Number(((times.length * 1000) / elapsed).toFixed(2)) : null,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    maxMs: percentile(1),
  };
}
export async function sample(
  count: number,
  concurrency: number,
  run: (index: number) => Promise<void>,
) {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 200 ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 8
  )
    throw Error("Invalid sample size");
  const times: number[] = [];
  let failed = 0;
  const begin = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, lane) => {
      for (let i = lane; i < count; i += concurrency) {
        const start = performance.now();
        try {
          await run(i);
          times.push(Math.round(performance.now() - start));
        } catch {
          failed++;
        }
      }
    }),
  );
  return summarize(times, failed, performance.now() - begin);
}
