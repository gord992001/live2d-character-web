/**
 * PhysicsEngine.js
 * 2nd-order spring-damper pendulum physics for Live2D secondary motion:
 * front hair bangs, side locks, back hair, necklace, and suit jacket sway.
 */

export class PhysicsEngine {
  constructor(physicsSpecs = []) {
    this.chains = new Map();
    this.strength = 1.0;

    for (const spec of physicsSpecs) {
      this.chains.set(spec.id, {
        spec,
        x: 0,
        vx: 0,
        y: 0,
        vy: 0,
      });
    }

    this.prevHeadX = 0;
    this.prevHeadY = 0;
    this.prevHeadZ = 0;
    this.prevBodyX = 0;
    this.initialized = false;
  }

  reset() {
    for (const c of this.chains.values()) {
      c.x = 0;
      c.vx = 0;
      c.y = 0;
      c.vy = 0;
    }
    this.initialized = false;
  }

  update(dt, params, timeSec) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.033);
    const headX = params.ParamAngleX || 0;
    const headY = params.ParamAngleY || 0;
    const headZ = params.ParamAngleZ || 0;
    const bodyX = params.ParamBodyAngleX || 0;

    if (!this.initialized) {
      this.prevHeadX = headX;
      this.prevHeadY = headY;
      this.prevHeadZ = headZ;
      this.prevBodyX = bodyX;
      this.initialized = true;
    }

    const velHeadX = (headX - this.prevHeadX) / safeDt;
    const velHeadY = (headY - this.prevHeadY) / safeDt;
    const velHeadZ = (headZ - this.prevHeadZ) / safeDt;
    const velBodyX = (bodyX - this.prevBodyX) / safeDt;

    this.prevHeadX = headX;
    this.prevHeadY = headY;
    this.prevHeadZ = headZ;
    this.prevBodyX = bodyX;

    // Gentle ambient studio breeze
    const breeze = Math.sin(timeSec * 1.45) * 0.06 + Math.sin(timeSec * 2.9) * 0.025;

    for (const [id, chain] of this.chains.entries()) {
      const { stiffness, damping, mass, sensitivityX, sensitivityZ } = chain.spec;

      // Gravity tilt target + inertial lag impulse from head/body velocity
      const gravityTargetX = (-headZ * 0.032 * sensitivityZ) + breeze * sensitivityX;
      const inertiaX = (-velHeadX * 0.0048 - velBodyX * 0.0065 - velHeadZ * 0.0038) * sensitivityX;
      const targetX = (gravityTargetX + inertiaX) * this.strength;

      const targetY = (-velHeadY * 0.0036 * sensitivityX + Math.sin(timeSec * 2.1 + mass) * 0.025) * this.strength;

      // Semi-implicit Euler spring-damper integration
      const ax = (stiffness * (targetX - chain.x) - damping * chain.vx) / mass;
      const ay = (stiffness * (targetY - chain.y) - damping * chain.vy) / mass;

      chain.vx += ax * safeDt;
      chain.vy += ay * safeDt;
      chain.x += chain.vx * safeDt;
      chain.y += chain.vy * safeDt;

      // Soft clamp to prevent blowups on extreme slider jumps
      chain.x = Math.max(-1.6, Math.min(1.6, chain.x));
      chain.y = Math.max(-1.2, Math.min(1.2, chain.y));
    }
  }

  getValue(id) {
    return this.chains.get(id) || { x: 0, y: 0, vx: 0, vy: 0 };
  }
}
