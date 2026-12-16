// Work in device pixels. Oversized display panels share the same ceiling as tablets.
export function frameSize(width, height, dpr, budget = 1) {
  const scale = Math.min(2, dpr, Math.sqrt(2_300_000 / (width * height))) * budget;
  return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
}

// Compute motion per host, not per model: two buttons can share one mesh.
export function tileMotion(slot, selected, time, dt, reduce) {
  if (selected && !slot.on) slot.pressed = time;
  slot.on = selected;
  const target = selected ? .19 : 0;
  const delta = ((slot.turn || 0) - target) * Math.exp(-11 * dt);
  const turning = !reduce && Math.abs(delta) > .001;
  slot.turn = turning ? target + delta : target;
  if (reduce || time - slot.pressed >= .53) slot.pressed = undefined;
  const pulsing = slot.pressed != null;
  const jump = pulsing ? Math.sin(Math.PI * (time - slot.pressed) / .53) : 0;
  return { moving: turning || pulsing, jump, turn: reduce ? 0 : slot.turn + .077 * jump };
}
