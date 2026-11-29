/*
 * Scales and round ticks for the charts, drawn in plain SVG: d3's linear
 * scale and tick choice, without d3.
 */

const e10 = Math.sqrt(50);
const e5 = Math.sqrt(10);
const e2 = Math.sqrt(2);

/** d3-array's `tickIncrement`: the step between about `count` round ticks. */
const tickIncrement = (start: number, stop: number, count: number): number => {
  const step = (stop - start) / Math.max(0, count);
  const power = Math.floor(Math.log(step) / Math.LN10);
  const error = step / 10 ** power;
  const factor = error >= e10 ? 10 : error >= e5 ? 5 : error >= e2 ? 2 : 1;
  return power >= 0 ? factor * 10 ** power : -(10 ** -power) / factor;
};

/** About `count` round values from `start` to `stop`, as d3's `ticks` chooses them. */
export const linearTicks = (start: number, stop: number, count: number): ReadonlyArray<number> => {
  if (start === stop && count > 0) return [start];
  const reverse = stop < start;
  const [from, to] = reverse ? [stop, start] : [start, stop];
  const step = tickIncrement(from, to, count);
  if (step === 0 || !Number.isFinite(step)) return [];
  const ticks: Array<number> = [];
  if (step > 0) {
    let r0 = Math.round(from / step);
    let r1 = Math.round(to / step);
    if (r0 * step < from) ++r0;
    if (r1 * step > to) --r1;
    for (let r = r0; r <= r1; r++) ticks.push(r * step);
  } else {
    const inverse = -step;
    let r0 = Math.round(from * inverse);
    let r1 = Math.round(to * inverse);
    if (r0 / inverse < from) ++r0;
    if (r1 / inverse > to) --r1;
    for (let r = r0; r <= r1; r++) ticks.push(r / inverse);
  }
  return reverse ? ticks.reverse() : ticks;
};

/** A linear scale from `domain` to `range`, as d3's `scaleLinear`. */
export const linearScale =
  (domain: readonly [number, number], range: readonly [number, number]) =>
  (value: number): number =>
    domain[1] === domain[0]
      ? (range[0] + range[1]) / 2
      : range[0] + ((value - domain[0]) / (domain[1] - domain[0])) * (range[1] - range[0]);
