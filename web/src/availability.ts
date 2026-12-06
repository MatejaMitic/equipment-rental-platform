import type { Busy, Equipment } from '../../shared/contract';
import { parseBelgrade } from './ui';

export function dayAvailability(day: string, equipment: Equipment, calendar: Busy[], now: number) {
  const from = parseBelgrade(day + 'T00:00');
  if (!Number.isFinite(from)) return [];
  const next = new Date(day + 'T00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const to = parseBelgrade(next.toISOString().slice(0, 10) + 'T00:00');
  const slots = calendar.filter((row) => row.equipmentId === equipment.id);
  const late = slots.find((row) => row.status === 'active' && now >= row.end);
  const boundaries = new Set([from, to]);
  for (const row of slots) {
    for (const instant of [row.start, row.end])
      if (instant > from && instant < to) boundaries.add(instant);
  }
  const points = Array.from(boundaries).sort((a, b) => a - b);
  return points.slice(0, -1).map((start, index) => {
    const end = points[index + 1],
      labels: string[] = [];
    if (equipment.status !== 'ready')
      labels.push(equipment.status === 'maintenance' ? 'U održavanju' : 'Privremeno isključena');
    const overlapping = slots.filter((r) => r.start < end && r.end > start);
    if (overlapping.some((r) => r.status === 'active')) labels.push('Zauzeto · aktivno korišćenje');
    if (overlapping.some((r) => r.status === 'confirmed')) labels.push('Zauzeto · rezervisano');
    if (late && end > late.end) labels.push('Kašnjenje · dostupnost čeka vraćanje');
    return { start, end, free: labels.length === 0, label: labels.join(' / ') || 'Slobodno' };
  });
}
