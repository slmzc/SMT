/** A small pattern made from the address, so wallets can be told apart at a glance. It says nothing about the owner. */
export function Identicon({ value, size = 56 }: { value: string; size?: number }) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619) >>> 0;
  const hue = h % 360;
  // 5×5, mirrored left to right: 15 free cells.
  const cells = Array.from({ length: 25 }, (_, i) => {
    const x = i % 5, y = Math.floor(i / 5);
    return { x, y, on: ((h >>> ((y * 3 + Math.min(x, 4 - x)) % 31)) & 1) === 1 };
  });
  return (
    <svg width={size} height={size} viewBox="-0.5 -0.5 6 6" aria-hidden className="shrink-0 rounded-xl" style={{ background: `hsl(${hue} 60% 50% / 0.15)` }}>
      {cells.filter((c) => c.on).map((c) => <rect key={`${c.x}${c.y}`} x={c.x} y={c.y} width={1.02} height={1.02} fill={`hsl(${hue} 55% 45%)`} />)}
    </svg>
  );
}
