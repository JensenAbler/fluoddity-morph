// Forecast the shader's *stable* per-cohort twist. Only for planning.
// The GPU still bakes the actual rule. Match the float32 hash inputs in
// hash.wgsl and rule.wgsl, including the rounding BEFORE adding the index.
const f = Math.fround;
const word = new Float32Array(1), bits = new Uint32Array(word.buffer);
function pcg(seed) {
  const s = (Math.imul(seed,747796405) + 2891336453) >>> 0;
  const w = Math.imul((s >>> ((s >>> 28)+4)) ^ s,277803737);
  return ((w >>> 22) ^ w) >>> 0;
}
function draw(x,y) {
  word[0]=x;
  const a=bits[0];
  word[0]=y;
  return f(pcg(a ^ pcg(bits[0])) / 4294967296);
}
function four(x,y) {
  return [draw(x,y),draw(5-x,5-y),draw(y-100,x-100),draw(25-y,25-x)];
}
export function twist(seed,group) {
  const s=f(f(Math.max(1e-6,Math.abs(seed)))+group);
  const out=[];
  for(let i=0;i<10;i++) {
    out.push(...four(s,i).map(v=>f(v-.5)),
      ...four(f(f(s-i)-.5),i-.5).map(v=>f(2*v-1)));
  }
  return out;
}
export function member(c,delta,scale) {
  const amount=f(scale);
  const rule=c.rule.map((v,k)=>{
    const d=f(amount*delta[k]);
    return k%8 < 4 ? f(f(v)*f(1+d)) : f(f(v)+d);
  });
  return {...c, rule, mutationScale:scale};
}
