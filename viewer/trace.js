export function drawTrace(canvas, times, frames, index, cursor, threshold) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);

  const traces = frames.map((series) => series.map((frame) => frame[index]));
  paintTrace(ctx, width, height, times, traces, cursor, threshold);
}

export function paintMigrationTrace(ctx, width, height, { track, children, minute, duration, voltage }) {
  const low = Math.floor(Math.min(...track.map(({ mv }) => mv))) - 1;
  const high = Math.ceil(Math.max(...track.map(({ mv }) => mv))) + 1;
  const left = 42, right = width - 15, top = 14, bottom = height - 24;
  const x = (time) => left + (right - left) * time / duration;
  const y = (mv) => bottom - (bottom - top) * (mv - low) / (high - low);
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.textAlign = "right";
  for (const mv of [low, Math.round((low + high) / 2), high]) {
    ctx.fillStyle = "#495b64";
    ctx.fillText(String(mv), left - 7, y(mv) + 4);
    ctx.fillStyle = "#e2eaec";
    ctx.fillRect(left, y(mv), right - left, 1);
  }
  ctx.textAlign = "center";
  ctx.fillStyle = "#495b64";
  for (const hour of [0, 6, 12, 18, 24]) {
    if (hour * 60 <= duration + 0.01) ctx.fillText(hour + " h", x(hour * 60), bottom + 16);
  }
  ctx.fillStyle = "#bb742d";
  for (const event of children) ctx.fillRect(x(event.minute), top, 1, bottom - top);
  ctx.strokeStyle = "#18736b";
  ctx.lineWidth = 2;
  ctx.beginPath();
  track.forEach((point, i) => i ? ctx.lineTo(x(point.minute), y(point.mv)) : ctx.moveTo(x(point.minute), y(point.mv)));
  ctx.stroke();
  ctx.fillStyle = "#364c58";
  ctx.fillRect(x(minute), top, 1, bottom - top);
  if (voltage !== null) {
    ctx.fillStyle = "#18736b";
    ctx.beginPath();
    ctx.arc(x(minute), y(voltage), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function paintTrace(ctx, width, height, times, [off, on], cursor, threshold) {
  const low = Math.min(threshold ?? Infinity, ...off, ...on);
  const high = Math.max(threshold ?? -Infinity, ...off, ...on);
  const pad = Math.max(0.075, (high - low) * 0.16);
  const lower = low - pad;
  const upper = high + pad;
  const left = 47, top = 9, right = width - 13, bottom = height - 28;
  const lastTime = times.at(-1);
  const x = (time) => left + (right - left) * time / lastTime;
  const y = (mv) => bottom - (bottom - top) * (mv - lower) / (upper - lower);

  ctx.font = "11px Segoe UI, sans-serif";
  ctx.fillStyle = "#425760";
  ctx.textAlign = "right";
  for (let i = 0; i <= 3; i++) {
    const voltage = upper - i * (upper - lower) / 3;
    const py = y(voltage);
    ctx.strokeStyle = "#e1e8ea";
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.fillText(voltage.toFixed(high - low < 3 ? 2 : 1), left - 7, py + 3);
  }
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    ctx.textAlign = i === 4 ? "right" : "center";
    const time = i * lastTime / 4;
    ctx.fillText(Math.round(time * 1000) + (i === 4 ? " ms" : ""), x(time), bottom + 18);
  }

  if (threshold !== undefined) {
    ctx.strokeStyle = "#a25121";
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(left, y(threshold));
    ctx.lineTo(right, y(threshold));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = "right";
    ctx.fillStyle = "#8b431e";
    ctx.fillText(threshold + " mV threshold", right, y(threshold) - 5);
  }

  ctx.strokeStyle = "#a8b7bb";
  ctx.beginPath();
  ctx.moveTo(x(times[cursor]), top);
  ctx.lineTo(x(times[cursor]), bottom);
  ctx.stroke();

  for (const [trace, color, dash] of [[on, "#087d78", []], [off, "#64748b", [4, 3]]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    trace.forEach((mv, i) => i ? ctx.lineTo(x(times[i]), y(mv)) : ctx.moveTo(x(times[i]), y(mv)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(times[cursor]), y(trace[cursor]), 3, 0, Math.PI * 2);
    ctx.fill();
  }
}
