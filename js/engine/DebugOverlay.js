/**
 * DebugOverlay.js
 * Renders real-time Live2D technical visualizations directly over the stage:
 *  1. Hierarchical Skeleton Bone Tree (tapered bone diamonds, joint pivots, physics vectors)
 *  2. Live Deforming Triangle Mesh Wireframe (shows every Warp Deformer grid in action)
 *  3. Highlighted Selected Layer bounding frame & anchor indicator
 */

export class DebugOverlay {
  constructor(canvas, logicalWidth = 900, logicalHeight = 1050) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.logicalWidth = logicalWidth;
    this.logicalHeight = logicalHeight;

    this.showSkeleton = false;
    this.showMesh = false;
  }

  resize(cssWidth, cssHeight, dpr = window.devicePixelRatio || 1) {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(rig, drawables, physics) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const hasSelection = Boolean(rig.selectedLayerId);
    if (!this.showSkeleton && !this.showMesh && !hasSelection) return;

    const sx = this.canvas.width / this.logicalWidth;
    const sy = this.canvas.height / this.logicalHeight;

    ctx.save();
    ctx.scale(sx, sy);

    // 1. Deformable Triangle Mesh Wireframes
    if (this.showMesh) {
      ctx.lineWidth = 1.1;
      for (const d of drawables) {
        const isSel = d.id === rig.selectedLayerId;
        ctx.strokeStyle = isSel ? 'rgba(217, 93, 57, 0.92)' : 'rgba(42, 134, 140, 0.36)';
        ctx.beginPath();
        const pos = d.positions;
        const idx = d.indices;
        for (let i = 0; i < idx.length; i += 3) {
          const i0 = idx[i] * 2;
          const i1 = idx[i + 1] * 2;
          const i2 = idx[i + 2] * 2;
          ctx.moveTo(pos[i0], pos[i0 + 1]);
          ctx.lineTo(pos[i1], pos[i1 + 1]);
          ctx.lineTo(pos[i2], pos[i2 + 1]);
          ctx.closePath();
        }
        ctx.stroke();
      }
    }

    // 2. Selected Layer Highlight Frame
    if (hasSelection) {
      const sel = drawables.find((d) => d.id === rig.selectedLayerId);
      if (sel) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < sel.positions.length; i += 2) {
          const x = sel.positions[i];
          const y = sel.positions[i + 1];
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
        ctx.save();
        ctx.strokeStyle = '#C86D44';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([8, 5]);
        ctx.strokeRect(minX - 6, minY - 6, maxX - minX + 12, maxY - minY + 12);
        ctx.setLineDash([]);

        // Floating tag
        const label = `${sel.label}  [Z:${sel.z} · ${sel.cols}×${sel.rows} Mesh]`;
        ctx.font = '600 16px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        const tw = ctx.measureText(label).width;
        const tx = Math.max(12, Math.min(this.logicalWidth - tw - 28, minX));
        const ty = Math.max(30, minY - 14);
        ctx.fillStyle = 'rgba(44, 36, 32, 0.90)';
        ctx.beginPath();
        ctx.roundRect(tx - 8, ty - 22, tw + 16, 28, 6);
        ctx.fill();
        ctx.fillStyle = '#FDFBF8';
        ctx.fillText(label, tx, ty - 3);
        ctx.restore();
      }
    }

    // 3. Live Hierarchical Skeleton Bone Tree
    if (this.showSkeleton) {
      const bones = rig.boneWorld;

      // Draw tapered bone links from parent -> child
      for (const bone of bones.values()) {
        if (!bone.parent) continue;
        const parent = bones.get(bone.parent);
        if (!parent) continue;

        const isPhys = bone.id.includes('hair') || bone.id.includes('necklace');
        this._drawBoneDiamond(
          ctx,
          parent.x,
          parent.y,
          bone.x,
          bone.y,
          isPhys ? 'rgba(196, 118, 62, 0.85)' : 'rgba(34, 139, 148, 0.85)',
          isPhys ? 'rgba(196, 118, 62, 0.24)' : 'rgba(34, 139, 148, 0.20)'
        );
      }

      // Draw leaf bone orientation pointers for physics hair & head
      const leafPointers = [
        { id: 'head', dx: 0, dy: -115, color: 'rgba(34, 139, 148, 0.85)' },
        { id: 'hair_front_bone', dx: 0, dy: 95, color: 'rgba(196, 118, 62, 0.9)' },
        { id: 'hair_side_l_bone', dx: -4, dy: 82, color: 'rgba(196, 118, 62, 0.9)' },
        { id: 'hair_side_r_bone', dx: 4, dy: 82, color: 'rgba(196, 118, 62, 0.9)' },
        { id: 'necklace_bone', dx: 0, dy: 74, color: 'rgba(196, 118, 62, 0.9)' },
      ];
      for (const lp of leafPointers) {
        const b = bones.get(lp.id);
        if (!b) continue;
        const cos = Math.cos(b.rot);
        const sin = Math.sin(b.rot);
        const ex = b.x + lp.dx * cos - lp.dy * sin;
        const ey = b.y + lp.dx * sin + lp.dy * cos;
        this._drawBoneDiamond(ctx, b.x, b.y, ex, ey, lp.color, 'rgba(196, 118, 62, 0.16)');
      }

      // Draw pivot joint circles & labels
      ctx.font = '600 13px "Plus Jakarta Sans", monospace';
      for (const bone of bones.values()) {
        const isPhys = bone.id.includes('hair') || bone.id.includes('necklace');
        ctx.beginPath();
        ctx.arc(bone.x, bone.y, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = isPhys ? '#C86D44' : '#1E7A82';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(bone.x, bone.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = isPhys ? '#C86D44' : '#1E7A82';
        ctx.fill();

        // Compact readable tag for key bones
        if (['root', 'chest', 'neck', 'head', 'shoulder_l', 'shoulder_r', 'hair_front_bone'].includes(bone.id)) {
          const shortName = bone.id.replace('_bone', '');
          const tw = ctx.measureText(shortName).width;
          ctx.fillStyle = 'rgba(34, 28, 25, 0.78)';
          ctx.beginPath();
          ctx.roundRect(bone.x + 11, bone.y - 10, tw + 10, 20, 4);
          ctx.fill();
          ctx.fillStyle = '#F9F6F1';
          ctx.fillText(shortName, bone.x + 16, bone.y + 4);
        }
      }
    }

    ctx.restore();
  }

  _drawBoneDiamond(ctx, x0, y0, x1, y1, strokeColor, fillColor) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 2) return;

    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const w = Math.min(11, Math.max(4.5, len * 0.085));
    const mx = x0 + ux * Math.min(22, len * 0.24);
    const my = y0 + uy * Math.min(22, len * 0.24);

    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(mx + px * w, my + py * w);
    ctx.lineTo(x1, y1);
    ctx.lineTo(mx - px * w, my - py * w);
    ctx.closePath();

    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = strokeColor;
    ctx.stroke();
  }
}
