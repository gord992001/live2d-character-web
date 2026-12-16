/**
 * MotionController.js
 * Drives lifelike Live2D animation layers:
 *  - Natural breathing & subtle idle body sway
 *  - Organic randomized auto-blinking
 *  - Smooth pointer / touch gaze & head tracking
 *  - Smooth expression preset transitions
 *  - Interactive motion macros (Wave, Peace, Nod, Shake, Sparkle)
 *  - Manual slider override mode when user drags Live2D parameter sliders
 */

export class MotionController {
  constructor(rig) {
    this.rig = rig;
    this.expressions = rig.rig.expressions;

    this.autoBreath = true;
    this.autoBlink = true;
    this.mouseTrack = true;
    this.manualOverride = false;

    // Normalized pointer coordinates (-1..1)
    this.pointerX = 0;
    this.pointerY = 0;
    this.smoothPointerX = 0;
    this.smoothPointerY = 0;

    // Expression interpolation
    this.currentExprId = 'smile';
    this.targetExpr = this.expressions.smile;
    this.exprValues = { ...this.targetExpr.params };
    this.manualFxOverride = null; // if user toggles an FX badge manually

    // Organic blink state machine
    this.blinkTimer = 2.4;
    this.blinkPhase = 0; // 0 = idle, >0 = closing/opening
    this.blinkDuration = 0.16;

    // Active one-shot motion macro
    this.activeMotion = null;
  }

  setPointer(nx, ny) {
    this.pointerX = Math.max(-1, Math.min(1, nx));
    this.pointerY = Math.max(-1, Math.min(1, ny));
  }

  setExpression(exprId) {
    const expr = this.expressions[exprId];
    if (!expr) return;
    this.currentExprId = exprId;
    this.targetExpr = expr;
    this.rig.mouthVariant = expr.mouthVariant || 'smile';
    if (this.manualFxOverride === null) {
      this.rig.fxVariant = expr.fx || null;
    }
  }

  setManualFx(fxId) {
    if (this.manualFxOverride === fxId) {
      this.manualFxOverride = null;
      this.rig.fxVariant = this.targetExpr?.fx || null;
    } else {
      this.manualFxOverride = fxId;
      this.rig.fxVariant = fxId;
    }
  }

  triggerMotion(motionId) {
    const durations = {
      wave: 2.8,
      peace: 2.6,
      nod: 1.35,
      shake: 1.5,
      sparkle: 2.1,
    };
    const duration = durations[motionId] || 2.0;
    this.activeMotion = {
      id: motionId,
      elapsed: 0,
      duration,
      prevExpr: this.currentExprId,
    };

    if (motionId === 'wave') {
      this.rig.handVariant = 'wave';
      this.setExpression('happy');
    } else if (motionId === 'peace') {
      this.rig.handVariant = 'peace';
      this.setExpression('wink');
    } else if (motionId === 'shake') {
      this.setExpression('thinking');
    } else if (motionId === 'sparkle') {
      this.setExpression('laugh');
    } else if (motionId === 'nod') {
      this.setExpression('smile');
    }
  }

  triggerBlinkNow() {
    if (this.blinkPhase <= 0) {
      this.blinkPhase = 0.001;
    }
  }

  update(dt, timeSec, lipSync) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const p = this.rig.params;

    // 1. Smooth expression interpolation
    const lerpRate = 1.0 - Math.exp(-9.0 * safeDt);
    const targetParams = this.targetExpr?.params || {};
    for (const key of Object.keys(targetParams)) {
      const cur = this.exprValues[key] ?? targetParams[key];
      this.exprValues[key] = cur + (targetParams[key] - cur) * lerpRate;
    }

    // Smooth FX badge fade in/out
    const wantFx = Boolean(this.rig.fxVariant);
    const targetFxOp = wantFx ? 1.0 : 0.0;
    this.rig.fxOpacity += (targetFxOp - this.rig.fxOpacity) * (1.0 - Math.exp(-10.0 * safeDt));

    if (this.manualOverride) {
      // Only update lip sync if active, otherwise leave user sliders untouched
      if (lipSync && lipSync.active) {
        p.ParamMouthOpenY = lipSync.openY;
        this.rig.mouthVariant = lipSync.vowel;
      }
      return;
    }

    // 2. Smooth pointer tracking
    const trackLerp = 1.0 - Math.exp(-7.5 * safeDt);
    const aimX = this.mouseTrack ? this.pointerX : Math.sin(timeSec * 0.55) * 0.16;
    const aimY = this.mouseTrack ? this.pointerY : Math.cos(timeSec * 0.42) * 0.08;
    this.smoothPointerX += (aimX - this.smoothPointerX) * trackLerp;
    this.smoothPointerY += (aimY - this.smoothPointerY) * trackLerp;

    // 3. Natural breathing & idle micro-sway
    const breathVal = this.autoBreath ? (0.5 + 0.5 * Math.sin(timeSec * 1.85)) : 0.5;
    const idleHeadX = Math.sin(timeSec * 0.72) * 2.4;
    const idleHeadY = Math.sin(timeSec * 0.95 + 1.1) * 1.6;
    const idleHeadZ = Math.sin(timeSec * 0.58 + 0.5) * 2.2;
    const idleBodyX = Math.sin(timeSec * 0.48) * 1.8;
    const idleBodyZ = Math.sin(timeSec * 0.52 + 0.8) * 1.4;

    // 4. Evaluate active motion macro deltas
    let mHeadX = 0;
    let mHeadY = 0;
    let mHeadZ = 0;
    let mBodyZ = 0;
    let mArmRaise = 0;
    let mHandWave = 0;

    if (this.activeMotion) {
      this.activeMotion.elapsed += safeDt;
      const t = Math.min(1, this.activeMotion.elapsed / this.activeMotion.duration);
      const env = Math.sin(t * Math.PI); // smooth 0 -> 1 -> 0 envelope
      const easeHold = t < 0.2 ? (t / 0.2) : (t > 0.8 ? (1 - t) / 0.2 : 1.0);
      const smoothHold = easeHold * easeHold * (3 - 2 * easeHold);

      if (this.activeMotion.id === 'wave') {
        mArmRaise = smoothHold;
        mHandWave = Math.sin(this.activeMotion.elapsed * 12.5) * smoothHold;
        mHeadZ = -6.5 * smoothHold + Math.sin(this.activeMotion.elapsed * 6.2) * 2.2 * smoothHold;
        mBodyZ = -3.2 * smoothHold;
      } else if (this.activeMotion.id === 'peace') {
        mArmRaise = smoothHold;
        mHandWave = Math.sin(this.activeMotion.elapsed * 4.5) * 0.28 * smoothHold;
        mHeadZ = 7.5 * smoothHold;
        mHeadY = 4.0 * smoothHold;
        mBodyZ = 2.8 * smoothHold;
      } else if (this.activeMotion.id === 'nod') {
        mHeadY = -Math.sin(t * Math.PI * 3.0) * 16.0 * env;
      } else if (this.activeMotion.id === 'shake') {
        mHeadX = Math.sin(t * Math.PI * 4.0) * 18.0 * env;
        mHeadZ = Math.sin(t * Math.PI * 2.0) * 6.0 * env;
      } else if (this.activeMotion.id === 'sparkle') {
        mHeadY = Math.sin(t * Math.PI) * 10.0;
        mHeadZ = Math.sin(t * Math.PI * 2.0) * 7.5;
        mBodyZ = Math.sin(t * Math.PI * 2.0) * 3.5;
      }

      if (this.activeMotion.elapsed >= this.activeMotion.duration) {
        const restore = this.activeMotion.prevExpr;
        this.activeMotion = null;
        if (restore && restore !== this.currentExprId) {
          this.setExpression(restore);
        }
      }
    }

    // 5. Organic randomized auto-blink
    let blinkMult = 1.0;
    if (this.autoBlink) {
      if (this.blinkPhase <= 0) {
        this.blinkTimer -= safeDt;
        if (this.blinkTimer <= 0) {
          this.blinkPhase = 0.001;
          this.blinkTimer = 2.6 + Math.random() * 3.4;
        }
      }
      if (this.blinkPhase > 0) {
        this.blinkPhase += safeDt / this.blinkDuration;
        if (this.blinkPhase >= 1.0) {
          this.blinkPhase = 0;
          blinkMult = 1.0;
        } else {
          // Fast close (0..0.42), smooth open (0.42..1.0)
          const b = this.blinkPhase < 0.42
            ? 1.0 - (this.blinkPhase / 0.42)
            : (this.blinkPhase - 0.42) / 0.58;
          blinkMult = Math.max(0, Math.min(1, b * b * (3 - 2 * b)));
        }
      }
    }

    // 6. Write final evaluated parameters to rig
    p.ParamBreath = breathVal;
    p.ParamAngleX = this.smoothPointerX * 24.0 + idleHeadX + mHeadX;
    p.ParamAngleY = -this.smoothPointerY * 18.0 + idleHeadY + mHeadY;
    p.ParamAngleZ = -this.smoothPointerX * 9.5 + idleHeadZ + mHeadZ;

    p.ParamBodyAngleX = this.smoothPointerX * 8.5 + idleBodyX;
    p.ParamBodyAngleY = -this.smoothPointerY * 4.5;
    p.ParamBodyAngleZ = -this.smoothPointerX * 4.2 + idleBodyZ + mBodyZ;

    p.ParamEyeBallX = this.smoothPointerX * 0.92;
    p.ParamEyeBallY = -this.smoothPointerY * 0.78;

    p.ParamEyeLOpen = (this.exprValues.ParamEyeLOpen ?? 1) * blinkMult;
    p.ParamEyeROpen = (this.exprValues.ParamEyeROpen ?? 1) * blinkMult;
    p.ParamEyeLSmile = this.exprValues.ParamEyeLSmile ?? 0;
    p.ParamEyeRSmile = this.exprValues.ParamEyeRSmile ?? 0;

    p.ParamBrowLY = this.exprValues.ParamBrowLY ?? 0;
    p.ParamBrowRY = this.exprValues.ParamBrowRY ?? 0;
    p.ParamBrowLAngle = this.exprValues.ParamBrowLAngle ?? 0;
    p.ParamBrowRAngle = this.exprValues.ParamBrowRAngle ?? 0;

    p.ParamMouthForm = this.exprValues.ParamMouthForm ?? 0.35;
    p.ParamMouthOpenY = this.exprValues.ParamMouthOpenY ?? 0;
    p.ParamCheek = this.exprValues.ParamCheek ?? 0.2;

    p.ParamArmRaise = mArmRaise;
    p.ParamHandWave = mHandWave;

    // 7. Lip sync overrides mouth openness & vowel smoothly when active
    if (lipSync && lipSync.active) {
      p.ParamMouthOpenY = Math.max(p.ParamMouthOpenY * 0.25, lipSync.openY);
      this.rig.mouthVariant = lipSync.vowel;
    }
  }
}
