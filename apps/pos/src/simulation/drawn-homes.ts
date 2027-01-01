// Rooms for the practice version's "In real homes": drawn here, so no customer's home is ever in this
// repository. Each is a picture of its own, upright or lying, with the sofa in the colour asked for.

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number): string => { const to = rgb(b); return `#${rgb(a).map((v, i) => Math.round(v + (to[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`; };
const up = (c: string, t: number): string => mix(c, '#ffffff', t);
const down = (c: string, t: number): string => mix(c, '#120d0c', t);

const box = (x: number, y: number, w: number, h: number, r: number, fill: string, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;

/** 304 wide, its chaise on the right. */
function sofa(chaise: boolean, c: string, pillow: string): string {
  const back = (x: number, w: number) => box(x, 17, w, 56, 12, up(c, 0.1)) + `<path d="M${x + 8} 24q${w / 2 - 8} -7 ${w - 16} 0" stroke="${up(c, 0.22)}" stroke-width="3" fill="none" stroke-linecap="round"/>`;
  const arm = (x: number) => `<path d="M${x} 46q0 -13 13 -13h4q13 0 13 13v84q0 4 -4 4h-22q-4 0 -4 -4z" fill="${c}"/>`;
  const legs = (at: Array<[number, number]>) => at.map(([x, y]) => `<path d="M${x} ${y}h7l-1.500 13h-4z" fill="#3a2a22"/>`).join('');
  const loose = box(44, 35, 33, 33, 7, pillow, 'transform="rotate(-9 60 51)"') + box(78, 35, 33, 33, 7, up(pillow, 0.3), 'transform="rotate(7 94 51)"');
  const body = legs(chaise ? [[30, 126], [168, 126], [196, 150], [276, 150]] : [[30, 128], [264, 128]]) + box(14, 8, 276, 80, 14, down(c, 0.16));
  if (!chaise) return `${body}${[34, 113, 192].map((x) => back(x, 77)).join('')}${box(30, 70, 242, 28, 6, up(c, 0.22))}${box(30, 94, 242, 36, 6, c)}${loose}${arm(6)}${arm(268)}`;
  return `${body}${back(34, 75)}${back(111, 75)}${back(188, 82)}${box(30, 70, 160, 26, 6, up(c, 0.22))}${box(30, 92, 160, 36, 6, c)}
    <path d="M190 70h82q5 0 6.500 5l13 50q1 6 -5 6h-100q-6 0 -5.500 -6z" fill="${up(c, 0.22)}"/><path d="M181 126h110v22q0 6 -6 6h-98q-6 0 -6 -6z" fill="${down(c, 0.16)}"/>${loose}${arm(6)}`;
}

export interface Drawn { /** Taken upright, as most photos from a phone are. */ tall?: boolean; chaise?: boolean; /** The chaise on the left. */ flip?: boolean; sofa: string; wall: string; floor: string; pillow: string }
export function drawnHome({ tall = false, chaise = false, flip = false, sofa: c, wall, floor, pillow }: Drawn): string {
  const [w, h, line] = tall ? [300, 400, 246] : [400, 300, 184];
  const [s, x, y] = tall ? [0.93, 8, 176] : [1.06, 38, 92];
  const [wx, wy, ww, wh] = tall ? [26, 42, 118, 138] : [34, 24, 126, 112];
  const art = tall ? [192, 60, 76, 92] : [262, 30, 78, 56];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 4}" height="${h * 4}" viewBox="0 0 ${w} ${h}">
  ${box(0, 0, w, h, 0, up(wall, 0.15))}${box(0, line, w, h - line, 0, floor)}${box(0, line - 6, w, 6, 0, up(wall, 0.5))}
  ${[0.28, 0.52, 0.78].map((k) => box(0, line + (h - line) * k, w, 1, 0, down(floor, 0.12), 'opacity=".55"')).join('')}
  ${box(wx - 5, wy - 5, ww + 10, wh + 10, 0, '#ffffff')}${box(wx, wy, ww, wh, 0, '#d9e5ea')}<circle cx="${wx + 30}" cy="${wy + wh}" r="26" fill="#8fa97a"/><circle cx="${wx + 74}" cy="${wy + wh + 6}" r="38" fill="#7b976a"/>${box(wx, wy + wh + 5, ww, 42, 0, up(wall, 0.15))}${box(wx - 5, wy + wh, ww + 10, 5, 0, '#ffffff')}${box(wx + ww / 2 - 2, wy, 4, wh, 0, '#ffffff')}
  ${box(0, line, w, 4, 0, floor)}${box(art[0]!, art[1]!, art[2]!, art[3]!, 0, '#ffffff')}${box(art[0]! + 5, art[1]! + 5, art[2]! - 10, art[3]! - 10, 0, up(pillow, 0.45))}<circle cx="${art[0]! + art[2]! / 2}" cy="${art[1]! + art[3]! / 2}" r="14" fill="${pillow}"/>
  <ellipse cx="${w / 2}" cy="${tall ? 326 : 258}" rx="${w * 0.46}" ry="${tall ? 30 : 25}" fill="${up(pillow, 0.62)}"/>
  <g transform="translate(${flip ? x + 304 * s : x} ${y}) scale(${flip ? -s : s} ${s})">${sofa(chaise, c, pillow)}</g>
  <text x="${w - 21}" y="${h - 13}" text-anchor="end" font-family="Arial Black, sans-serif" font-weight="900" font-size="19" letter-spacing="-.8" fill="#ffffff">2990</text><text x="${w - 13}" y="${h - 21}" text-anchor="end" font-family="Arial Black, sans-serif" font-weight="900" font-size="8" fill="#ffffff">S</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg.replace(/\s*\n\s*/g, ''))}`;
}
