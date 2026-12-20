// The neutral trail response of the color channel in entityUpdate.
// Sensitivity and offset are the camera's conversion from that response to turns.
export function baseHue(c) {
  let color=0;
  for(let i=0;i<10;i++)
    color+=2*c.rule[8*i+4]*Math.sin(1.2566*i+3.14159*c.rule[8*i+7]);
  return c.misc3.color_offset+c.misc2.color_sensitivity*color;
}
const arc=x=>x-Math.round(x);
export function applyContinuity(change,parents) {
  const {doc,line,name,block}=change;
  if(!block)return change;
  // Maintain motion through arrival and the next turn. Keep both saved documents intact.
  const motion=.8;
  if(block===36)return {...change,motion};
  const c=doc.configs[0],t=block/36,s=t*t*(3-2*t);
  const a=baseHue(parents[line].configs[0]),b=baseHue(parents[name].configs[0]);
  const offset=c.misc3.color_offset+arc(a+s*arc(b-a)-baseHue(c));
  const config={...c,misc3:{...c.misc3,color_offset:offset}};
  return {...change,motion,doc:{...doc,configs:[config]}};
}
