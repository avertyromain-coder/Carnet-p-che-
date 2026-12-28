// Petite carte à tuiles OpenStreetMap (sans bibliothèque). Hors connexion : les points restent visibles.
const S = 256;
const px = (lat, lon, z) => { const n = S * 2 ** z, s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180); return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
const ll = (x, y, z) => { const n = S * 2 ** z; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, x / n * 360 - 180]; };
export class TileMap {
  constructor(el, onSelect) {
    this.el = el; this.onSelect = onSelect; this.z = 5; this.c = [46.6, 2.4]; this.points = []; this.ptr = new Map();
    this.tiles = document.createElement('div'); this.dots = document.createElement('div'); this.cache = new Map();
    el.append(this.tiles, this.dots);
    el.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; el.setPointerCapture(e.pointerId); this.ptr.set(e.pointerId, [e.clientX, e.clientY]); });
    el.addEventListener('pointermove', e => {
      const old = this.ptr.get(e.pointerId); if (!old) return;
      const other = [...this.ptr].find(([k]) => k !== e.pointerId)?.[1];
      this.ptr.set(e.pointerId, [e.clientX, e.clientY]);
      if (other) {
        const a = Math.hypot(old[0] - other[0], old[1] - other[1]), b = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        this.pinch = (this.pinch || 1) * (b / (a || 1));
        if (this.pinch > 1.6 || this.pinch < 0.62) { this.zoom(this.pinch > 1 ? 1 : -1); this.pinch = 1; }
      } else this.pan(old[0] - e.clientX, old[1] - e.clientY);
    });
    ['pointerup', 'pointercancel'].forEach(n => el.addEventListener(n, e => { this.ptr.delete(e.pointerId); this.pinch = 1; }));
  }
  pan(dx, dy) { const [x, y] = px(...this.c, this.z); this.c = ll(x + dx, y + dy, this.z); this.draw(); }
  zoom(d) { this.z = Math.max(3, Math.min(18, this.z + d)); this.draw(); }
  center(lat, lon, z = this.z) { this.c = [lat, lon]; this.z = z; this.draw(); }
  fit() {
    const p = this.points; if (!p.length) return this.draw();
    const lats = p.map(x => x.lat), lons = p.map(x => x.lon);
    this.c = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
    for (this.z = 16; this.z > 3; this.z--) {
      const a = px(Math.max(...lats), Math.min(...lons), this.z), b = px(Math.min(...lats), Math.max(...lons), this.z);
      if (b[0] - a[0] < this.el.clientWidth - 70 && b[1] - a[1] < this.el.clientHeight - 90) break;
    }
    this.draw();
  }
  set(points) { this.points = points; this.fit(); }
  draw() {
    const w = this.el.clientWidth, h = this.el.clientHeight; if (!w) return;
    const [cx, cy] = px(...this.c, this.z), x0 = cx - w / 2, y0 = cy - h / 2, n = 2 ** this.z, keep = new Set();
    for (let i = Math.floor(x0 / S); i <= Math.floor((x0 + w) / S); i++)
      for (let j = Math.floor(y0 / S); j <= Math.floor((y0 + h) / S); j++) {
        if (j < 0 || j >= n) continue;
        const key = `${this.z}/${i}/${j}`; keep.add(key);
        let img = this.cache.get(key);
        if (!img) {
          img = new Image(); img.alt = ''; img.draggable = false; img.referrerPolicy = 'strict-origin-when-cross-origin';
          img.onerror = () => { img.style.visibility = 'hidden'; this.cache.delete(key); };
          img.src = `https://tile.openstreetmap.org/${this.z}/${((i % n) + n) % n}/${j}.png`;
          this.cache.set(key, img); this.tiles.append(img);
        }
        img.style.transform = `translate(${Math.round(i * S - x0)}px,${Math.round(j * S - y0)}px)`;
      }
    for (const [k, img] of this.cache) if (!keep.has(k)) { img.remove(); this.cache.delete(k); }
    // Regroupement des points proches (lieux récurrents)
    const groups = [];
    for (const p of this.points) {
      const [x, y] = px(p.lat, p.lon, this.z), g = groups.find(g => Math.hypot(g.x - (x - x0), g.y - (y - y0)) < 34);
      if (g) g.items.push(p); else groups.push({ x: x - x0, y: y - y0, items: [p] });
    }
    this.dots.replaceChildren(...groups.filter(g => g.x > -30 && g.y > -30 && g.x < w + 30 && g.y < h + 30).map(g => {
      const b = document.createElement('button');
      b.className = 'dot'; b.textContent = g.items.length > 1 ? g.items.length : '●';
      b.setAttribute('aria-label', g.items.length + ' prise(s)');
      b.style.left = g.x + 'px'; b.style.top = g.y + 'px';
      b.onclick = () => this.onSelect(g.items);
      return b;
    }));
  }
}
