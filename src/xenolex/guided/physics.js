/*! Xenolex after Jade Ellipsis, A Read Her, p. 7. Trained data and glyph adaptations
 * CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/
 * Guided CPU simulation adapted from Fluoddity by Jesse Gelders, MIT.
 */

// This module and its weights are imported only when a guided save opens.
// Each key packs 3,410 spatial and 80 steering coefficients, little-endian float32.
import part0 from './weights/part0.js';
import part1 from './weights/part1.js';
import part2 from './weights/part2.js';
import part3 from './weights/part3.js';
import part4 from './weights/part4.js';
import part5 from './weights/part5.js';
import part6 from './weights/part6.js';
import part7 from './weights/part7.js';
import part8 from './weights/part8.js';
import part9 from './weights/part9.js';
import part10 from './weights/part10.js';
import part11 from './weights/part11.js';
import part12 from './weights/part12.js';
import part13 from './weights/part13.js';
import part14 from './weights/part14.js';
import part15 from './weights/part15.js';
const weights = {
  ...part0, ...part1, ...part2, ...part3, ...part4, ...part5, ...part6, ...part7,
  ...part8, ...part9, ...part10, ...part11, ...part12, ...part13, ...part14, ...part15
};

const F32 = Float32Array, W = 144, SZ = W * W, DIM = W - 1;
const settings = {
  trails: 0.31, pressure: 0.57, distance: 0.012, jitter: 0.016,
  drag: 0.83, force: 0.00285, spread: 0.38,
};
const ramps = [
  [86,62,255, 61,142,255, 62,243,247, 255,115,164],
  [252,58,67, 255,121,46, 255,214,94, 188,172,255],
  [36,89,255, 38,199,198, 91,252,190, 211,136,255],
];

function network(key) {
  if (typeof key !== 'string' || !Object.hasOwn(weights, key)) {
    throw new RangeError('Unknown Xenolex sign');
  }
  const bytes = Uint8Array.from(atob(weights[key]), c => c.charCodeAt(0));
  if (bytes.length !== 3490 * 4) throw new Error('Incomplete Xenolex weights');
  const view = new DataView(bytes.buffer);
  const values = new F32(3490);
  for (let i = 0; i < values.length; ++i) values[i] = view.getFloat32(i * 4, true);
  let offset = 0;
  const layers = [128,64,3072,48,96,2].map(n => values.subarray(offset, offset += n));
  return {
    key, layers, field: new F32(SZ * 2), filled: 0,
    rule: values.subarray(offset), ramp: ramps[+key.slice(-1)],
  };
}

// Bake the 2-64-48-2 sine network in strips to keep the swarm moving on sign changes.
function bake(net, rows = W) {
  const [a,b,c,d,e,f] = net.layers;
  const h = new F32(64), k = new F32(48);
  const end = Math.min(net.filled + W * rows, SZ);
  for (let q = net.filled; q < end; ++q) {
    const x = (q % W) * 2 / DIM - 1, y = (q / W | 0) * 2 / DIM - 1;
    for (let j = 0; j < 64; ++j) h[j] = Math.sin(x*a[j] + y*a[j+64] + b[j]);
    k.set(d);
    for (let j = 0, m = 0; j < 64; ++j) {
      for (let r = 0; r < 48; ++r) k[r] += h[j]*c[m++];
    }
    let s = f[0], t = f[1];
    for (let j = 0; j < 48; ++j) {
      const v = Math.sin(k[j]);
      s += v*e[2*j];
      t += v*e[2*j+1];
    }
    net.field[2*q] = s;
    net.field[2*q+1] = t;
  }
  net.filled = end;
  return net;
}
function read(field,x,y,vec,offset){
  x=Math.max(0,Math.min(DIM-.001,(x+1)*.5*DIM));
  y=Math.max(0,Math.min(DIM-.001,(y+1)*.5*DIM));
  let i=x|0,j=y|0,u=x-i,v=y-j;
  let a=2*(j*W+i),b=a+2*W;
  vec[offset]=(field[a]*(1-u)+field[a+2]*u)*(1-v)+(field[b]*(1-u)+field[b+2]*u)*v;
  vec[offset+1]=(field[a+1]*(1-u)+field[a+3]*u)*(1-v)+(field[b+1]*(1-u)+field[b+3]*u)*v;
}

// Equal-area octahedral coordinates are storage only. All sensor distances,
// movement and vector transport below are intrinsic to a sphere of area 4.
// Its local frame is the rotation carrying +Z to the particle normal.
// In packed form the tangent axes are (a,b,-nx) and (b,d,-ny).
const INV_RADIUS = Math.sqrt(Math.PI);

function sphereFrame(x, y, out) {
  const ax = Math.abs(x), ay = Math.abs(y);
  const h = 1 - ax - ay, r = 1 - Math.abs(h);
  const phi = Math.PI/4 * (1 + (ay-ax)/Math.max(r,1e-14));
  const c = (x < 0 ? -1 : 1) * Math.cos(phi);
  const s = (y < 0 ? -1 : 1) * Math.sin(phi);
  const xy = r * Math.sqrt(2 - r*r);
  const z = h < 0 ? r*r-1 : 1-r*r;
  out.nx = xy*c; out.ny = xy*s; out.nz = z;
  out.a = 1 - (1-z)*c*c;
  out.b = -(1-z)*c*s;
  out.d = 1 - (1-z)*s*s;
  return out;
}

// Walk a great circle from f in direction (u,v), then encode the endpoint.
// The radial expression also works for small displacements near either pole.
function sphereWalk(f, u, v, out) {
  const len = Math.sqrt(u*u + v*v);
  const c = Math.cos(len*INV_RADIUS);
  const s = len ? Math.sin(len*INV_RADIUS)/len : 0;
  const x = c*f.nx + s*(f.a*u + f.b*v);
  const y = c*f.ny + s*(f.b*u + f.d*v);
  const z = c*f.nz - s*(f.nx*u + f.ny*v);
  const r = Math.min(1, Math.sqrt((x*x+y*y)/(1+Math.abs(z))));
  const t = Math.atan2(Math.abs(y),Math.abs(x)) * (2/Math.PI);
  const a = r*(1-t), b = r*t;
  out.x = (x < 0 ? -1 : 1) * (z < 0 ? 1-b : a);
  out.y = (y < 0 ? -1 : 1) * (z < 0 ? 1-a : b);
}

// Parallel transport X from f to g along their short arc. Its components in
// g give the full two-dimensional rotation, including near chart boundaries.
function sphereRotation(f, g, out) {
  const t = (f.a*g.nx + f.b*g.ny - f.nx*g.nz) /
            (1 + f.nx*g.nx + f.ny*g.ny + f.nz*g.nz);
  const x = f.a - t*(f.nx+g.nx);
  const y = f.b - t*(f.ny+g.ny);
  const z = -f.nx - t*(f.nz+g.nz);
  out.c = x*g.a + y*g.b - z*g.nx;
  out.s = x*g.b + y*g.d - z*g.ny;
}

// Crossing a side of the square continues on that same side at the
// reflected coordinate. Folding both axes connects all four corners.
function sphereCell(i,j) {
  if (i < 0 || i >= W) { i = i < 0 ? 0 : DIM; j = DIM-j; }
  if (j < 0 || j >= W) { j = j < 0 ? 0 : DIM; i = DIM-i; }
  return j*W+i;
}

let sphereGrid;
class SphereGrid {
  constructor() {
    this.frames = Array.from({ length: SZ }, (_,i) => sphereFrame(
      (2*(i%W)+1)/W-1, (2*(i/W|0)+1)/W-1, {}));
    this.origin = {};
    this.endpoint = {};
    this.point = {};
    this.rot = {};
    this.rho = new Float64Array(4);
    // Cache four bilinear taps one cell-length away along orthogonal
    // tangent directions. Density is scalar. Trail vectors rotate into
    // the receiving cell's frame before averaging.
    this.cell = new Uint16Array(SZ*16);
    this.weight = new F32(SZ*16);
    this.cosine = new F32(SZ*16);
    this.sine = new F32(SZ*16);
    const h = 2/W;
    for (let i = 0; i < SZ; ++i) {
      const f = this.frames[i], k = i*16;
      this.stencil(f, -h, 0, k);
      this.stencil(f,  h, 0, k+4);
      this.stencil(f, 0, -h, k+8);
      this.stencil(f, 0,  h, k+12);
    }
  }

  stencil(f, dx, dy, k, field, probe, offset) {
    const p = this.point, r = this.rot;
    sphereWalk(f, dx, dy, p);
    const x = (p.x+1)*W/2-.5, y = (p.y+1)*W/2-.5;
    const i = Math.floor(x), j = Math.floor(y), u = x-i, v = y-j;
    let sx = 0, sy = 0;
    for (let t = 0; t < 4; ++t) {
      const id = sphereCell(i+(t&1), j+(t>>1));
      const w = (t&1 ? u : 1-u) * (t&2 ? v : 1-v);
      sphereRotation(this.frames[id], f, r);
      if (field) {
        const a = field[2*id], b = field[2*id+1];
        sx += w*(r.c*a - r.s*b);
        sy += w*(r.s*a + r.c*b);
      } else {
        this.cell[k+t] = id;
        this.weight[k+t] = w;
        this.cosine[k+t] = w*r.c;
        this.sine[k+t] = w*r.s;
      }
    }
    if (field) { probe[offset] = sx; probe[offset+1] = sy; }
  }

  diffuse(h, next, rho, rho2, g, pressure, trailKeep, trailMix, densityKeep, densityMix) {
    const { cell, weight, cosine, sine, rho: near } = this;
    for (let i = 0, k = 0; i < SZ; ++i) {
      let x = h[2*i], y = h[2*i+1];
      for (let a = 0; a < 4; ++a) {
        let density = 0;
        for (let j = 0; j < 4; ++j, ++k) {
          const id = cell[k], c = cosine[k], s = sine[k];
          const u = h[2*id], v = h[2*id+1];
          x += c*u - s*v;
          y += s*u + c*v;
          density += weight[k] * rho[id];
        }
        near[a] = density;
      }
      next[2*i] = trailKeep*h[2*i] + trailMix*x;
      next[2*i+1] = trailKeep*h[2*i+1] + trailMix*y;
      const sum = near[0]+near[1]+near[2]+near[3];
      rho2[i] = densityKeep*rho[i] + densityMix*(rho[i]+sum);
      const p = pressure/(1+.15*sum);
      g[2*i] += p*(near[0]-near[1]);
      g[2*i+1] += p*(near[2]-near[3]);
    }
  }

  advance(p, k, vx, vy, next, dep, rho, density, dt) {
    const f = this.origin, g = this.endpoint, q = this.point, r = this.rot;
    sphereWalk(f, vx*dt, vy*dt, q);
    sphereFrame(q.x, q.y, g);
    sphereRotation(f, g, r);
    const u = r.c*vx-r.s*vy, v = r.s*vx+r.c*vy;
    p[k] = q.x; p[k+1] = q.y; p[k+2] = u; p[k+3] = v;
    const id = sphereCell((q.x+1)*W/2|0, (q.y+1)*W/2|0);
    sphereRotation(g, this.frames[id], r);
    rho[id] += density;
    next[2*id] += dep*(r.c*u-r.s*v);
    next[2*id+1] += dep*(r.s*u+r.c*v);
  }
}

class World{
 constructor(n=5000,seed=5,start=0){
   this.n=n;this.s=seed;this.p=new F32(n*4);this.tag=new F32(n);
   this.hist=new F32(SZ*2);this.next=new F32(SZ*2);this.field=new F32(SZ*2);
   this.probe=new F32(4);this.frame=0;this.rho=new F32(SZ);this.rho2=new F32(SZ);this.pressure=0;
   Object.assign(this,settings);this.gain=1;this.angle=1.1;
   this.spin=0;
   for(let i=0;i<n;i++){
     let a=this.random()*6.283185307, r=start===0?.94*Math.sqrt(this.random()):start===1?.8+.13*this.random():.125*Math.sqrt(this.random());
     let t=this.random()*6.283185307;
     this.p.set([Math.cos(a)*r,Math.sin(a)*r,.008*Math.cos(t),.008*Math.sin(t)],i*4);
     this.tag[i]=this.random();
   }
 }
 random(){let s=this.s;s^=s<<13;s^=s>>>17;s^=s<<5;this.s=s;return (s>>>0)/4294967296}
 step(net,other=net,mix=0,spherical=false,inspect=-1,dt=1){
  const globe = spherical ? (sphereGrid ??= new SphereGrid()) : null;
  const a=net.field, b=other.field,h=this.hist,r=this.next,g=this.field,p=this.p,q=this.probe;
  const weights=net.rule,weights2=other.rule;
  if(!this.w)this.w=new Float64Array(80);
  const w=this.w;
  for(let j=0;j<80;j++)w[j]=weights[j]*(1-mix)+weights2[j]*mix;
  const rule=inspect>=0 ? new F32(w) : null;
  const terms=inspect>=0 ? new F32(40) : null;
  for(let i=0;i<80;i+=8)w[i+7]=1.2566*(i/8)+w[i+7]*3.14159;
  const gain=this.gain,trails=this.trails,rot=this.spin;
  for(let j=0;j<SZ*2;j+=2){
    let x=a[j]*(1-mix)+b[j]*mix,y=a[j+1]*(1-mix)+b[j+1]*mix;
    g[j]=gain*(x-y*rot)+h[j]*trails; g[j+1]=gain*(y+x*rot)+h[j+1]*trails;
  }
  const rho=this.rho,rho2=this.rho2;
  // One unit is one trained update. Decay compounds over time, while
  // diffusion spends only dt of the five-point stencil per microstep.
  // Scale each source by the corresponding loss to preserve equilibrium.
  const trailDecay=.938**dt, densityDecay=.925**dt;
  const trailKeep=trailDecay*(1-dt), trailMix=trailDecay*.2*dt;
  const densityKeep=densityDecay*(1-dt), densityMix=densityDecay*.2*dt;
  if(globe){
    globe.diffuse(h,r,rho,rho2,g,this.pressure,trailKeep,trailMix,densityKeep,densityMix);
  }else{
    for(let j=0;j<SZ*2;j++){
      let i=j>>1;
      r[j]=trailKeep*h[j]+trailMix*(h[j]+h[i%W?j-2:j]+h[i%W!==DIM?j+2:j]+h[i>=W?j-2*W:j]+h[i<SZ-W?j+2*W:j]);
    }
    if(this.pressure){
      for(let i=0;i<SZ;i++){
        const left=rho[i%W?i-1:i],right=rho[i%W!==DIM?i+1:i],up=rho[i>=W?i-W:i],down=rho[i<SZ-W?i+W:i];
        rho2[i]=densityKeep*rho[i]+densityMix*(rho[i]+left+right+up+down);
        let p=this.pressure/(1+.15*(left+right+up+down));
        g[2*i]+=p*(left-right);g[2*i+1]+=p*(up-down);
      }
    }
  }
  const dep=(dt===1 ? .062 : 1-trailDecay)*11*5000/this.n;
  const density=this.pressure ? (dt===1 ? .075 : 1-densityDecay)*5000/this.n : 0;
  // Velocity stays in world units per full tick, including when we switch
  // back to ordinary playback. Only displacement is multiplied by dt.
  const drag=this.drag**dt, force=this.force*((1-drag)/(1-this.drag));
  for(let i=0,k=0;i<this.n;i++,k+=4){
    let x=p[k],y=p[k+1],vx=p[k+2],vy=p[k+3];
    let mag=Math.sqrt(vx*vx+vy*vy);
    if(mag<.00005){let a=this.random()*6.2831853;vx=.00005*Math.cos(a);vy=.00005*Math.sin(a);mag=.00005}
    let fx=vx/mag,fy=vy/mag;
    let senseDist=this.distance+(this.random()*2-1)*this.jitter, ang=this.angle;
    // The RNG stream includes earlier slots, including rescued velocities.
    // During a probe consume those draws, but never move an earlier particle.
    if(inspect>=0 && i!==inspect) continue;
    let u=Math.cos(ang)*senseDist,v=Math.sin(ang)*senseDist;
    if(globe){
      const origin = sphereFrame(x,y,globe.origin);
      globe.stencil(origin,u*fx+v*fy,u*fy-v*fx,0,g,q,0);
      globe.stencil(origin,u*fx-v*fy,u*fy+v*fx,0,g,q,2);
    }else{
      read(g,x+u*fx+v*fy,y+u*fy-v*fx,q,0);
      read(g,x+u*fx-v*fy,y+u*fy+v*fx,q,2);
    }
    let l0=q[0]*fx+q[1]*fy,l1=q[0]*fy-q[1]*fx,r0=q[2]*fx+q[3]*fy,r1=q[2]*fy-q[3]*fx;
    let ax=0,ay=0;
    // Strafe gain is zero. Force and its mirror use Fluoddity's original centers.
    for(let j=0;j<80;j+=8){
      let t=l0*w[j]+l1*w[j+1]+r0*w[j+2]+r1*w[j+3];
      let m=r0*w[j]-r1*w[j+1]+l0*w[j+2]-l1*w[j+3];
      let o=w[j+7];
      const tx=w[j+4]*(Math.sin(t+o)+Math.sin(m+o));
      const ty=w[j+5]*(Math.cos(t+.7*o)-Math.cos(m+.7*o));
      ax+=tx; ay+=ty;
      if(terms){terms[j/2]=tx;terms[j/2+1]=ty;}
    }
    if(terms){
      // Reflect all world vectors exactly as LetterPlayer does for rendering.
      // Local projections stay in their actual controller order. Guided has
      // only two force outputs. Its two unused strafe slots are padding.
      const n=globe?.origin;
      return {
        guided:true, index:i, frame:this.frame, slot:0, cohort:0,
        pos:[x,-y], vel:[vx,-vy], normal:n ? [n.nx,-n.ny,n.nz] : [0,0,1],
        angle:ang, distance:senseDist, gain:1, tapStrength:0,
        leftOffset:[u*fx+v*fy,-u*fy+v*fx],
        rightOffset:[u*fx-v*fy,-u*fy-v*fx],
        inputs:new F32([l0,l1,r0,r1]), rule, terms,
        outputs:new F32([ax,ay,0,0]),
      };
    }
    let f=force*(1+this.spread*(this.tag[i]*2-1));
    vx=drag*vx+f*(ax*fx+ay*fy);
    vy=drag*vy+f*(ax*fy-ay*fx);
    if(globe){
      globe.advance(p,k,vx,vy,r,dep,rho2,density,dt);
      continue;
    }
    x+=vx*dt;y+=vy*dt;
    if(x>1){x=2-x;vx=-vx}else if(x< -1){x=-2-x;vx=-vx}
    if(y>1){y=2-y;vy=-vy}else if(y< -1){y=-2-y;vy=-vy}
    p[k]=x;p[k+1]=y;p[k+2]=vx;p[k+3]=vy;
    let index=2*((.5*(x+1)*DIM+.5|0)+W*(.5*(y+1)*DIM+.5|0));
    if(this.pressure)rho2[index>>1]+=density;
    r[index]+=dep*vx;r[index+1]+=dep*vy;
  }
  this.rho=rho2;this.rho2=rho;this.hist=r;this.next=h;this.frame++;
 }
}

const COUNT = 6000, DURATION = 108;
const lerp = (a,b,u) => a*(1-u) + b*u;

export function createPhysics(key) {
  let to = bake(network(key)), from = to, pending = null;
  let elapsed = DURATION, run = 0, world = new World(COUNT,28415);
  function amount() {
    const u = Math.min(1, elapsed/DURATION);
    return u*u*(3-2*u);
  }
  function setKey(next) {
    if (next === pending?.key) return;
    pending = next === to.key ? null : network(next);
  }

  let scratch;
  function advance(spherical, inspect = -1, dt = 1) {
    // Evaluate the very next decision at the currently displayed position.
    // Use separate writable buffers and RNG state. The history, density and
    // particle records are read only up to the early return inside World.step.
    const probing = inspect >= 0;
    const state = probing ? (scratch ??= new World(0)) : world;
    if (probing) {
      state.s = world.s; state.n = world.n; state.frame = world.frame;
      state.p = world.p; state.hist = world.hist; state.rho = world.rho;
    }
    let source = from, target = to, m = amount();
    // A newly baked glyph enters with weight zero. A probe can anticipate
    // that handoff without baking, consuming a row, or changing the blend.
    if (pending && (probing ? pending.filled + 6*W >= SZ : bake(pending, 6).filled === SZ)) {
      const t = m;
      source = elapsed >= DURATION ? to : {
        field: from.field.map((v,i) => lerp(v,to.field[i],t)),
        rule: from.rule.map((v,i) => lerp(v,to.rule[i],t)),
        ramp: from.ramp.map((v,i) => lerp(v,to.ramp[i],t)),
      };
      m = 0;
      target = pending;
      if (!probing) {
        from = source;
        to = pending;
        pending = null;
        elapsed = 0;
      }
    }
    const release = 4*m*(1-m);
    state.gain = 1 - .58*release;
    state.trails = settings.trails + .18*release;
    state.pressure = settings.pressure + .38*release;
    const snapshot = state.step(source, target, m, spherical, inspect, dt);
    if (probing) return snapshot;
    if (elapsed < DURATION) {
      elapsed = Math.min(DURATION, elapsed + dt);
      if (elapsed === DURATION) from = to;
    }
  }

  const palette = new F32(12);
  return {
    get p() { return world.p; },
    get tag() { return world.tag; },
    get ramp() {
      const m = amount();
      for (let i = 0; i < 12; ++i) palette[i] = lerp(from.ramp[i],to.ramp[i],m);
      return palette;
    },
    setKey,
    inspect(index, spherical=false) {
      if (!Number.isInteger(index) || index < 0 || index >= COUNT) return null;
      return advance(spherical, index);
    },
    reset() {
      if (pending) to = bake(pending);
      pending = null;
      from = to;
      elapsed = DURATION;
      world = new World(COUNT,28415 + (++run)*527);
    },
    step(count, spherical=false, timestep=1) {
      if (!(timestep > 0 && timestep <= 1)) return;
      const n = Math.max(0, count | 0);
      for (let t = 0; t < n; ++t) advance(spherical, -1, timestep);
    },
  };
}
