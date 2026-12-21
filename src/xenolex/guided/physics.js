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
 step(net,other=net,mix=0){
  const a=net.field, b=other.field,h=this.hist,r=this.next,g=this.field,p=this.p,q=this.probe;
  const weights=net.rule,weights2=other.rule;
  if(!this.w)this.w=new Float64Array(80);
  const w=this.w;
  for(let j=0;j<80;j++)w[j]=weights[j]*(1-mix)+weights2[j]*mix;
  for(let i=0;i<80;i+=8)w[i+7]=1.2566*(i/8)+w[i+7]*3.14159;
  const gain=this.gain,trails=this.trails,rot=this.spin;
  for(let j=0;j<SZ*2;j+=2){
    let x=a[j]*(1-mix)+b[j]*mix,y=a[j+1]*(1-mix)+b[j+1]*mix;
    g[j]=gain*(x-y*rot)+h[j]*trails; g[j+1]=gain*(y+x*rot)+h[j+1]*trails;
  }
  for(let j=0;j<SZ*2;j++){
    let i=j>>1;
    r[j]=.938*.2*(h[j]+h[i%W?j-2:j]+h[i%W!==DIM?j+2:j]+h[i>=W?j-2*W:j]+h[i<SZ-W?j+2*W:j]);
  }
  const rho=this.rho,rho2=this.rho2;
  if(this.pressure){
    for(let i=0;i<SZ;i++){
      const left=rho[i%W?i-1:i],right=rho[i%W!==DIM?i+1:i],up=rho[i>=W?i-W:i],down=rho[i<SZ-W?i+W:i];
      rho2[i]=.925*.2*(rho[i]+left+right+up+down);
      let p=this.pressure/(1+.15*(left+right+up+down));
      g[2*i]+=p*(left-right);g[2*i+1]+=p*(up-down);
    }
  }
  let dep=.062*11*5000/this.n;
  for(let i=0,k=0;i<this.n;i++,k+=4){
    let x=p[k],y=p[k+1],vx=p[k+2],vy=p[k+3];
    let mag=Math.sqrt(vx*vx+vy*vy);
    if(mag<.00005){let a=this.random()*6.2831853;vx=.00005*Math.cos(a);vy=.00005*Math.sin(a);mag=.00005}
    let fx=vx/mag,fy=vy/mag;
    let senseDist=this.distance+(this.random()*2-1)*this.jitter, ang=this.angle;
    let u=Math.cos(ang)*senseDist,v=Math.sin(ang)*senseDist;
    read(g,x+u*fx+v*fy,y+u*fy-v*fx,q,0);
    read(g,x+u*fx-v*fy,y+u*fy+v*fx,q,2);
    let l0=q[0]*fx+q[1]*fy,l1=q[0]*fy-q[1]*fx,r0=q[2]*fx+q[3]*fy,r1=q[2]*fy-q[3]*fx;
    let ax=0,ay=0;
    // Strafe gain is zero. Force and its mirror use Fluoddity's original centers.
    for(let j=0;j<80;j+=8){
      let t=l0*w[j]+l1*w[j+1]+r0*w[j+2]+r1*w[j+3];
      let m=r0*w[j]-r1*w[j+1]+l0*w[j+2]-l1*w[j+3];
      let o=w[j+7];
      ax+=w[j+4]*(Math.sin(t+o)+Math.sin(m+o));
      ay+=w[j+5]*(Math.cos(t+.7*o)-Math.cos(m+.7*o));
    }
    let f=this.force*(1+this.spread*(this.tag[i]*2-1));
    vx=this.drag*vx+f*(ax*fx+ay*fy);
    vy=this.drag*vy+f*(ax*fy-ay*fx);
    x+=vx;y+=vy;
    if(x>1){x=2-x;vx=-vx}else if(x< -1){x=-2-x;vx=-vx}
    if(y>1){y=2-y;vy=-vy}else if(y< -1){y=-2-y;vy=-vy}
    p[k]=x;p[k+1]=y;p[k+2]=vx;p[k+3]=vy;
    let index=2*((.5*(x+1)*DIM+.5|0)+W*(.5*(y+1)*DIM+.5|0));
    if(this.pressure)rho2[index>>1]+=.075*5000/this.n;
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

  function advance() {
    if (pending && bake(pending, 6).filled === SZ) {
      // An interrupted blend starts from the actual in-flight field and rule.
      const t = amount();
      from = elapsed >= DURATION ? to : {
        field: from.field.map((v,i) => lerp(v,to.field[i],t)),
        rule: from.rule.map((v,i) => lerp(v,to.rule[i],t)),
        ramp: from.ramp.map((v,i) => lerp(v,to.ramp[i],t)),
      };
      to = pending;
      pending = null;
      elapsed = 0;
    }
    const m = amount(), release = 4*m*(1-m);
    world.gain = 1 - .58*release;
    world.trails = settings.trails + .18*release;
    world.pressure = settings.pressure + .38*release;
    world.step(from, to, m);
    if (++elapsed === DURATION) from = to;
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
    reset() {
      if (pending) to = bake(pending);
      pending = null;
      from = to;
      elapsed = DURATION;
      world = new World(COUNT,28415 + (++run)*527);
    },
    step(count) {
      const n = Math.max(0, count | 0);
      for (let t = 0; t < n; ++t) advance();
    },
  };
}
