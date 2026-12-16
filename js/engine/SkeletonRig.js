/**
 * SkeletonRig.js
 * Evaluates the hierarchical 2D Live2D bone tree, applies standard Live2D
 * parameters (AngleX/Y/Z, BodyAngle, Breath, EyeOpen/Smile, Gaze, Brows,
 * Mouth LipSync, Blush, Arm Gestures), and builds deformed triangle meshes
 * for each layer (including 2.5D head perspective warp & exploded view).
 */

const DEG = Math.PI / 180;

export class SkeletonRig {
  constructor(rigData, renderer) {
    this.rig = rigData;
    this.renderer = renderer;

    // Live parameter state
    this.params = {};
    for (const p of rigData.parameters) {
      this.params[p.id] = p.default;
    }

    // Active dynamic variants & states
    this.mouthVariant = 'smile';
    this.handVariant = 'wave';
    this.fxVariant = null;
    this.fxOpacity = 0;

    // Layer inspector controls
    this.layerVisibility = new Map();
    this.layerOpacity = new Map();
    for (const l of rigData.layers) {
      this.layerVisibility.set(l.id, true);
      this.layerOpacity.set(l.id, 1.0);
    }

    // 2.5D exploded layer view amount (0..1)
    this.explodeAmount = 0;
    this.selectedLayerId = null;

    // Evaluated world bone transforms (consumed by both mesh builder & DebugOverlay)
    this.boneWorld = new Map();
    this.lastDrawables = [];

    // Pre-allocate index & UV templates per grid size
    this._meshCache = new Map();
  }

  _getGridTopology(cols, rows, flipX = false, flipY = false) {
    const key = `${cols}x${rows}_${flipX ? 1 : 0}_${flipY ? 1 : 0}`;
    if (this._meshCache.has(key)) return this._meshCache.get(key);

    const vertCount = (cols + 1) * (rows + 1);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array(cols * rows * 6);

    let vi = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        uvs[vi * 2] = flipX ? (1 - u) : u;
        uvs[vi * 2 + 1] = flipY ? (1 - v) : v;
        vi++;
      }
    }

    let ii = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tl = r * (cols + 1) + c;
        const tr = tl + 1;
        const bl = tl + (cols + 1);
        const br = bl + 1;
        indices[ii++] = tl;
        indices[ii++] = tr;
        indices[ii++] = bl;
        indices[ii++] = tr;
        indices[ii++] = br;
        indices[ii++] = bl;
      }
    }

    const topo = { uvs, indices, vertCount };
    this._meshCache.set(key, topo);
    return topo;
  }

  /**
   * Forward kinematics evaluation of the 15-bone Live2D skeleton hierarchy.
   */
  evaluateBones(physics, timeSec) {
    const p = this.params;
    const breathWave = (p.ParamBreath - 0.5) * 2.0; // -1..1
    const bodyX = p.ParamBodyAngleX || 0;
    const bodyY = p.ParamBodyAngleY || 0;
    const bodyZ = p.ParamBodyAngleZ || 0;
    const headX = p.ParamAngleX || 0;
    const headY = p.ParamAngleY || 0;
    const headZ = p.ParamAngleZ || 0;
    const armRaise = Math.max(0, Math.min(1, p.ParamArmRaise || 0));
    const handWave = p.ParamHandWave || 0;

    const clothPhys = physics.getValue('clothSway');
    const hfPhys = physics.getValue('hairFront');
    const hslPhys = physics.getValue('hairSideL');
    const hsrPhys = physics.getValue('hairSideR');
    const hbPhys = physics.getValue('hairBack');

    // Local per-bone animated delta transforms (dx, dy, rotRad)
    const anim = {
      root: {
        dx: bodyX * 0.40,
        dy: 0,
        rot: bodyZ * 0.12 * DEG,
      },
      torso: {
        dx: bodyX * 0.78,
        dy: -breathWave * 2.2 + bodyY * 0.45,
        rot: bodyZ * 0.34 * DEG,
      },
      chest: {
        dx: bodyX * 0.68,
        dy: -breathWave * 4.0 + bodyY * 0.40,
        rot: bodyZ * 0.36 * DEG,
      },
      shoulder_l: {
        dx: -breathWave * 1.4,
        dy: -breathWave * 3.0,
        rot: (-bodyZ * 0.25 + clothPhys.x * 2.0 - breathWave * 0.8) * DEG,
      },
      shoulder_r: {
        dx: breathWave * 1.4,
        dy: -breathWave * 3.0 - armRaise * 3,
        rot: (-bodyZ * 0.25 + clothPhys.x * 2.0 + breathWave * 0.8 - armRaise * 5) * DEG,
      },
      elbow_r: {
        dx: -armRaise * 4,
        dy: -armRaise * 18,
        rot: (26 - armRaise * 14 + handWave * 7) * DEG,
      },
      wrist_r: {
        dx: 0,
        dy: 0,
        rot: (handWave * 20) * DEG,
      },
      neck: {
        dx: headX * 0.12,
        dy: -breathWave * 1.2 + headY * 0.12,
        rot: (headZ * 0.22 + bodyZ * 0.10) * DEG,
      },
      head: {
        dx: headX * 0.55,
        dy: -headY * 0.48 - breathWave * 1.2,
        rot: (headZ * 0.68) * DEG,
      },
      face_center: {
        dx: headX * 0.38,
        dy: -headY * 0.32,
        rot: 0,
      },
      hair_front_bone: {
        dx: headX * 0.05 + hfPhys.x * 2.2,
        dy: -headY * 0.08 + hfPhys.y * 1.6,
        rot: (hfPhys.x * 1.6) * DEG,
      },
      hair_side_l_bone: {
        dx: hslPhys.x * 2.5,
        dy: hslPhys.y * 1.6,
        rot: (hslPhys.x * 7.5) * DEG,
      },
      hair_side_r_bone: {
        dx: hsrPhys.x * 2.5,
        dy: hsrPhys.y * 1.6,
        rot: (hsrPhys.x * 7.5) * DEG,
      },
      hair_back_bone: {
        dx: -headX * 0.12 + hbPhys.x * 3.2,
        dy: headY * 0.12 + hbPhys.y * 1.8,
        rot: (hbPhys.x * 3.0) * DEG,
      },
      necklace_bone: {
        dx: clothPhys.x * 4.2,
        dy: -breathWave * 1.4 + clothPhys.y * 2.0,
        rot: (clothPhys.x * 7.5 + Math.sin(timeSec * 1.8) * 0.4) * DEG,
      },
    };

    this.boneWorld.clear();
    for (const bone of this.rig.bones) {
      const a = anim[bone.id] || { dx: 0, dy: 0, rot: 0 };
      const parent = bone.parent ? this.boneWorld.get(bone.parent) : null;

      let wx, wy, wrot;
      if (!parent) {
        wx = bone.x + a.dx;
        wy = bone.y + a.dy;
        wrot = a.rot;
      } else {
        const cos = Math.cos(parent.rot);
        const sin = Math.sin(parent.rot);
        const lx = bone.x + a.dx;
        const ly = bone.y + a.dy;
        wx = parent.x + lx * cos - ly * sin;
        wy = parent.y + lx * sin + ly * cos;
        wrot = parent.rot + a.rot;
      }

      this.boneWorld.set(bone.id, {
        id: bone.id,
        label: bone.label,
        parent: bone.parent,
        x: wx,
        y: wy,
        rot: wrot,
        length: bone.length || 60,
      });
    }
  }

  /**
   * Build deformed mesh drawables for all layers in Z-order.
   */
  evaluateDrawables(physics, timeSec) {
    this.evaluateBones(physics, timeSec);

    const p = this.params;
    const headX = (p.ParamAngleX || 0) / 30.0; // -1..1
    const headY = (p.ParamAngleY || 0) / 30.0; // -1..1
    const breathWave = (p.ParamBreath - 0.5) * 2.0; // -1..1
    const armRaise = Math.max(0, Math.min(1, p.ParamArmRaise || 0));

    const midZ = 17;
    const drawables = [];

    for (const layer of this.rig.layers) {
      let visible = this.layerVisibility.get(layer.id) !== false;
      let opacity = this.layerOpacity.get(layer.id) ?? 1.0;
      let src = layer.src;

      // Conditional arm gesture visibility
      if (layer.hideWhenArmRaised) {
        opacity *= Math.max(0, 1.0 - armRaise * 2.2);
      }
      if (layer.showWhenArmRaised) {
        opacity *= Math.min(1.0, Math.max(0, (armRaise - 0.12) * 1.65));
      }

      // Dynamic hand gesture sprite
      if (layer.handRole && layer.variants) {
        src = layer.variants[this.handVariant] || layer.src;
      }

      // Dynamic mouth sprite based on expression / lip sync
      let mouthScaleY = 1.0;
      let mouthScaleX = 1.0;
      if (layer.mouthRole && layer.variants) {
        const openY = Math.max(0, Math.min(1, p.ParamMouthOpenY || 0));
        const form = p.ParamMouthForm || 0;
        let variant = this.mouthVariant;

        // If speaking/open via slider or lip sync, automatically pick best vowel/open shape!
        if (openY > 0.08) {
          if (variant === 'closed' || variant === 'smile' || variant === 'frown') {
            if (openY > 0.72 && form > 0.45) variant = 'laugh';
            else if (openY > 0.48 && form < -0.15) variant = 'o';
            else if (openY > 0.35 && form > 0.2) variant = 'a';
            else if (openY > 0.25 && form < 0.0) variant = 'e';
            else variant = 'u';
          }
          // Subtle live vertical stretch for ultra-smooth lip sync
          mouthScaleY = 0.72 + openY * 0.42;
          mouthScaleX = 0.94 + Math.abs(form) * 0.12;
        } else {
          // Closed mouth responds smoothly to ParamMouthForm (-1 frown -> 0 closed -> +1 smile)
          if (variant !== 'grin' && variant !== 'frown' && variant !== 'closed' && variant !== 'smile') {
            variant = form > 0.18 ? 'smile' : (form < -0.25 ? 'frown' : 'closed');
          }
          mouthScaleX = 0.92 + Math.max(0, form) * 0.12;
        }
        src = layer.variants[variant] || layer.src;
      }

      // Blush opacity driven by ParamCheek
      if (layer.blushRole === 'soft') {
        opacity *= Math.max(0, Math.min(1, p.ParamCheek || 0)) * 0.78;
      } else if (layer.blushRole === 'lines') {
        const ch = p.ParamCheek || 0;
        opacity *= ch > 0.55 ? ((ch - 0.55) / 0.45) * 0.85 : 0;
      }

      // Expression FX floating badge
      let fxBobY = 0;
      let fxScale = 1.0;
      if (layer.fxRole) {
        if (!this.fxVariant || this.fxOpacity <= 0.01) {
          visible = false;
        } else {
          src = layer.variants[this.fxVariant] || layer.src;
          opacity *= this.fxOpacity;
          fxBobY = Math.sin(timeSec * 3.8) * 6.5;
          fxScale = 0.96 + Math.sin(timeSec * 4.5) * 0.06;
        }
      }

      // Eye state logic (Open / Blink / Smile / Closed)
      let eyeOpen = 1.0;
      let eyeSmile = 0.0;
      let irisOffsetX = 0;
      let irisOffsetY = 0;
      if (layer.eyeSide) {
        const isL = layer.eyeSide === 'L';
        eyeOpen = Math.max(0, Math.min(1, isL ? p.ParamEyeLOpen : p.ParamEyeROpen));
        eyeSmile = Math.max(0, Math.min(1, isL ? p.ParamEyeLSmile : p.ParamEyeRSmile));

        if (layer.eyeRole === 'smile') {
          const showSmile = eyeSmile > 0.45 && (eyeOpen < 0.95 || eyeSmile > 0.7);
          opacity *= showSmile ? Math.min(1, (eyeSmile - 0.35) * 1.8) : 0;
        } else if (layer.eyeRole === 'closed') {
          const isClosed = eyeOpen < 0.16 && eyeSmile <= 0.45;
          opacity *= isClosed ? Math.min(1, (0.18 - eyeOpen) / 0.14) : 0;
        } else {
          // white / iris / lash visible when eye is not fully smile-closed or shut
          const smileFade = eyeSmile > 0.45 ? Math.max(0, 1 - (eyeSmile - 0.45) * 2.6) : 1.0;
          const blinkFade = eyeOpen < 0.14 ? Math.max(0, eyeOpen / 0.14) : 1.0;
          opacity *= smileFade * blinkFade;

          if (layer.eyeRole === 'iris') {
            irisOffsetX = (p.ParamEyeBallX || 0) * 10.5;
            irisOffsetY = -(p.ParamEyeBallY || 0) * 6.2;
          }
        }
      }

      // Eyebrow height & anger/worry tilt
      let browDy = 0;
      let browRot = 0;
      if (layer.browSide) {
        const isL = layer.browSide === 'L';
        const by = isL ? (p.ParamBrowLY || 0) : (p.ParamBrowRY || 0);
        const ba = isL ? (p.ParamBrowLAngle || 0) : (p.ParamBrowRAngle || 0);
        browDy = -by * 12.5;
        browRot = (isL ? -ba : ba) * 14 * DEG;
      }

      if (!visible || opacity <= 0.004) {
        continue;
      }

      const bone = this.boneWorld.get(layer.bone) || { x: 450, y: 525, rot: 0 };
      const imgSize = this.renderer.getImageSize(src);
      const baseW = imgSize.width * layer.scale * mouthScaleX * fxScale;
      const baseH = imgSize.height * layer.scale * mouthScaleY * fxScale;

      // 2.5D Head Turn Parallax & Depth Foreshortening
      let px = (layer.parallaxX || 0) * headX * 26.0;
      let py = -(layer.parallaxY || 0) * headY * 18.0;

      // Far-side eye subtle perspective foreshortening when turning head
      let perspScaleX = 1.0;
      if (layer.eyeSide === 'L') {
        perspScaleX = 1.0 - Math.max(0, -headX) * 0.16;
      } else if (layer.eyeSide === 'R') {
        perspScaleX = 1.0 - Math.max(0, headX) * 0.16;
      } else if (layer.earSide) {
        // Ear tucks inward slightly on the turning-away side
        perspScaleX = 1.0 - Math.max(0, headX * layer.earSide) * 0.24;
      }

      // 2.5D Isometric Exploded Layer View offset
      const exp = this.explodeAmount;
      const zDelta = layer.z - midZ;
      const expX = zDelta * 13.5 * exp;
      const expY = -zDelta * 3.6 * exp;

      // Local anchor in bone space
      const localCx = layer.offsetX + px + irisOffsetX;
      const localCy = layer.offsetY + py + irisOffsetY + browDy + fxBobY;

      const cosB = Math.cos(bone.rot + browRot);
      const sinB = Math.sin(bone.rot + browRot);

      // World center of the layer
      const worldCx = bone.x + localCx * Math.cos(bone.rot) - localCy * Math.sin(bone.rot) + expX;
      const worldCy = bone.y + localCx * Math.sin(bone.rot) + localCy * Math.cos(bone.rot) + expY;

      // Build subdivided grid mesh & apply vertex-level Live2D Warp Deformers!
      const [cols, rows] = layer.grid || [3, 3];
      const topo = this._getGridTopology(cols, rows, Boolean(layer.flipX), Boolean(layer.flipY));
      const positions = new Float32Array(topo.vertCount * 2);

      const phys = layer.physicsId ? physics.getValue(layer.physicsId) : null;
      const physW = layer.physicsWeight || 0;

      let vi = 0;
      for (let r = 0; r <= rows; r++) {
        const v = r / rows; // 0 = top, 1 = bottom
        for (let c = 0; c <= cols; c++) {
          const u = c / cols; // 0 = left, 1 = right
          // Local vertex relative to layer center
          let vx = (u - 0.5) * baseW * perspScaleX;
          let vy = (v - 0.5) * baseH;

          // --- WARP DEFORMER 1: Head 2.5D Spherical Volume Shift ---
          if (layer.faceVolumeWarp) {
            // Smooth 2.5D cheek/jaw volume contour shift during head yaw & pitch
            const ny = (v - 0.5) * 2.0; // -1..1
            const nx = (u - 0.5) * 2.0;
            // Subtle perspective shear & cheek contour push
            vx += headX * (1.0 - ny * ny * 0.35) * 7.5 * (1.0 - Math.abs(nx) * 0.4);
            vy += -headY * (1.0 - nx * nx * 0.4) * 6.5 + headX * nx * 3.5;
          }

          // --- WARP DEFORMER 2: Eye Blink Lid Compression toward lower lid ---
          if (layer.eyeSide && (layer.eyeRole === 'white' || layer.eyeRole === 'lash')) {
            // Compress upper vertices (v=0) smoothly down toward lower lid (v=0.82)
            const lowerAnchor = 0.34 * baseH;
            const openFactor = 0.08 + 0.92 * eyeOpen;
            vy = lowerAnchor + (vy - lowerAnchor) * openFactor;
            // Slight arch curvature on upper lid during blink
            const arch = Math.sin(u * Math.PI) * (1.0 - eyeOpen) * 4.5;
            vy += arch * (1.0 - v);
          }

          // --- WARP DEFORMER 3: Chest Breathing Expansion ---
          if (layer.breathScale) {
            const chestMask = Math.sin(Math.min(1, v * 1.35) * Math.PI);
            vx *= 1.0 + breathWave * layer.breathScale * chestMask;
            vy -= breathWave * 4.0 * (1.0 - v);
          }

          // --- WARP DEFORMER 4: Hair & Fabric Secondary Physics Swing ---
          if (phys && physW > 0) {
            // Roots at top (v=0) stay pinned; tips at bottom (v=1) swing quadratically!
            const flex = v * v;
            vx += phys.x * 16.0 * physW * flex;
            vy += phys.y * 8.0 * physW * flex;
            // Gentle 3D head-turn fringe sweep on front hair tips only
            if (layer.id === 'hair_front') {
              vx += headX * 3.5 * flex;
              vy += -headY * 4.5 * (1.0 - v * 0.5);
            }
          }

          // --- WARP DEFORMER 5: Seamless Elbow Fold on Right Sleeve during Wave/Peace ---
          if (layer.id === 'jacket_sleeve_r' && armRaise > 0.01 && v > 0.44) {
            // Smoothly fold lower half of resting sleeve upward behind the bent elbow
            const foldT = (v - 0.44) / 0.56;
            const elbowAnchorY = (0.44 - 0.5) * baseH;
            vy = elbowAnchorY + (vy - elbowAnchorY) * (1.0 - armRaise * 0.84);
            vx += armRaise * foldT * 18.0;
          }

          // Transform vertex into canvas space
          const wx = worldCx + vx * cosB - vy * sinB;
          const wy = worldCy + vx * sinB + vy * cosB;

          positions[vi * 2] = wx;
          positions[vi * 2 + 1] = wy;
          vi++;
        }
      }

      drawables.push({
        id: layer.id,
        label: layer.label,
        group: layer.group,
        src,
        z: layer.z,
        visible: true,
        opacity,
        clipMask: layer.clipMask || null,
        positions,
        uvs: topo.uvs,
        indices: topo.indices,
        cols,
        rows,
        centerX: worldCx,
        centerY: worldCy,
        width: baseW * perspScaleX,
        height: baseH,
        rotation: bone.rot + browRot,
        scaleX: layer.scale * mouthScaleX * fxScale * perspScaleX,
        scaleY: layer.scale * mouthScaleY * fxScale,
        flipX: Boolean(layer.flipX),
        boneId: layer.bone,
      });
    }

    drawables.sort((a, b) => a.z - b.z);
    this.lastDrawables = drawables;
    return drawables;
  }
}
