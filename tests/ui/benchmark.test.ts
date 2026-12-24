import { describe, expect, test } from 'vitest';
import { Benchmark, type BenchmarkResult } from '../../src/ui/benchmark';

/** Feeds frames until the run ends. `frame(i)` gives the time of frame i in milliseconds. */
function run(frame: (i: number) => number, gpu: number | null = null): { result: BenchmarkResult; frames: number } {
  const benchmark = new Benchmark();
  benchmark.start();
  for (let i = 0; i < 100000; i++) {
    if (gpu !== null) benchmark.addGpuTime(gpu);
    const result = benchmark.update(frame(i));
    if (result) return { result, frames: i + 1 };
  }
  throw new Error('The benchmark never finished');
}

describe('Benchmark', () => {
  test('measures 20 seconds after a 2 second warm-up', () => {
    const { result, frames } = run(() => 10);
    expect(frames).toBe(2200);
    expect(result.frames).toBe(2000);
    expect(result.averageFps).toBeCloseTo(100, 6);
  });

  test('stutter while warming up does not count', () => {
    const { result } = run((i) => (i < 5 ? 300 : 16.7));
    expect(result.worstMs).toBeCloseTo(16.7, 6);
    expect(result.held60).toBe(true);
  });

  test('a single dropped frame still counts as 60 fps', () => {
    expect(run((i) => (i === 500 ? 33.4 : 16.7)).result.held60).toBe(true);
  });

  test('repeated stutter does not', () => {
    const { result } = run((i) => (i % 60 === 0 ? 45 : 16.7));
    expect(result.averageFps).toBeGreaterThan(55);
    expect(result.held60).toBe(false);
  });

  test('a steady 45 fps does not', () => {
    expect(run(() => 1000 / 45).result.held60).toBe(false);
  });

  test('reports graphics card time when the browser can measure it', () => {
    expect(run(() => 16.7, 4.2).result.gpuMs).toBeCloseTo(4.2, 9);
    expect(run(() => 16.7).result.gpuMs).toBeNull();
  });

  test('tracks progress from 0 to 1, and stops when canceled', () => {
    const benchmark = new Benchmark();
    expect(benchmark.running).toBe(false);
    benchmark.start();
    for (let i = 0; i < 1100; i++) benchmark.update(10);
    expect(benchmark.running).toBe(true);
    expect(benchmark.progress).toBeCloseTo(0.5, 2);
    benchmark.cancel();
    expect(benchmark.running).toBe(false);
    expect(benchmark.update(10)).toBeNull();
  });

  test('a second run starts clean', () => {
    const benchmark = new Benchmark();
    benchmark.start();
    for (let i = 0; i < 500; i++) benchmark.update(50);
    benchmark.start();
    let result: BenchmarkResult | null = null;
    while (!result) result = benchmark.update(10);
    expect(result.worstMs).toBe(10);
  });
});
