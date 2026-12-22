// Draws the needlework. The view zooms so that the finished drawing always fits.
"use strict";
Backstitch.Cloth = class {
  constructor(canvas, hint) {
    Object.assign(this, { canvas, hint, shapes: [], pen: Backstitch.START_PEN, view: null });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  // The area to show. Taken from the whole drawing, so it doesn't jump around while stepping.
  static bounds(shapes) {
    let left = -70, right = 70, bottom = -70, top = 70;
    const include = (x, y, room) => {
      left = Math.min(left, x - room); right = Math.max(right, x + room);
      bottom = Math.min(bottom, y - room); top = Math.max(top, y + room);
    };
    for (const s of shapes) {
      if (s.kind === "knot") include(s.x, s.y, s.size);
      else { include(s.x1, s.y1, s.width / 2); include(s.x2, s.y2, s.width / 2); }
    }
    return { left, right, bottom, top };
  }

  show(shapes, pen, view) {
    Object.assign(this, { shapes, pen, view: view || Backstitch.Cloth.bounds(shapes) });
    this.draw();
  }

  draw() {
    const { canvas, shapes, pen } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio || 1);
    if (!w || !h || !this.view) return;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    this.hint.hidden = shapes.length > 0;
    canvas.setAttribute("aria-label", shapes.length ? `Drawing with ${shapes.length} stitches and knots` : "Drawing: empty cloth");

    const { left, right, bottom, top } = this.view;
    const scale = Math.min((w - 32) / (right - left), (h - 32) / (top - bottom), 3);
    const X = (x) => w / 2 + (x - (left + right) / 2) * scale;
    const Y = (y) => h / 2 - (y - (top + bottom) / 2) * scale;
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    c.lineCap = "round";
    for (const s of shapes) {
      c.strokeStyle = c.fillStyle = s.color;
      c.beginPath();
      if (s.kind === "knot") {
        c.arc(X(s.x), Y(s.y), Math.max(0.8, s.size * scale), 0, 2 * Math.PI);
        c.fill();
        continue;
      }
      const x1 = X(s.x1), y1 = Y(s.y1), x2 = X(s.x2), y2 = Y(s.y2);
      const width = Math.max(0.8, s.width * Math.min(scale, 1.5)), length = Math.hypot(x2 - x1, y2 - y1);
      // Long lines become a row of separate stitches, starting and ending on a full one.
      const stitches = Math.floor(length / (7 + width * 2.5));
      if (stitches >= 2) {
        const gap = width + 2.5, stitch = (length - gap * (stitches - 1)) / stitches;
        c.setLineDash([stitch, gap]);
      } else c.setLineDash([]);
      c.lineWidth = width;
      c.moveTo(x1, y1);
      c.lineTo(x2, y2);
      c.stroke();
    }
    c.setLineDash([]);
    if (!shapes.length) return;
    c.translate(X(pen.x), Y(pen.y));              // the needle, pointing where it will go next
    c.rotate(pen.facing * Math.PI / 180);
    c.beginPath();
    c.moveTo(0, -15); c.lineTo(3.2, 5); c.lineTo(0, 8); c.lineTo(-3.2, 5);
    c.closePath();
    c.fillStyle = "#fff"; c.strokeStyle = "#16213e"; c.lineWidth = 1.5;
    c.stroke(); c.fill();
  }
};
