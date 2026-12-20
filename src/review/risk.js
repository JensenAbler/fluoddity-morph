// Study 17. Three tanh units and a fixed pressure skip forecast a 2–4 block motion proxy.
// This is neither an aesthetic vote nor an estimate of the probability of death.
const weights=[[[-0.1847561954,-0.2277341439,-0.2277174177],[0.7438583431,0.4290194373,0.4289903068],[-1.0231648225,0.8273862516,0.8273943773],[-0.4740911354,0.6366596644,0.6366815712],[-1.1419430566,0.9584768454,0.9584893306]],[-0.1041368812,0.4788358071,0.4788545178],[1.6926718416,-1.7968733434,-1.7968881276],-0.533889521];
function state(row) {
  const [,n,small,again,mean,flow]=row;
  return [mean*.01,flow*.01,100*small/n,100*(again??0)/n];
}
export function risk(rows,j) {
  if(!Array.isArray(rows)||rows.length<3||!Number.isFinite(j)||j<3||
    !Array.isArray(rows.at(-1))||!Array.isArray(rows.at(-3)))return 0;
  const [v,f,s,u]=state(rows.at(-1)), [a,b,c]=state(rows.at(-3));
  const q=Math.max((9-f)/4,(s-1)/1.5), old=Math.max((9-b)/4,(c-1)/1.5);
  const x=[q-.5,q-old,(j-18)/18,(v-13)/8,(v-a)/6];
  if(!x.every(Number.isFinite))return 0;
  const [W,bias,readout,offset]=weights;
  let z=offset+5*Math.min(.5,Math.max(-.5,x[0]));
  for(let h=0;h<bias.length;h++){
    let t=bias[h];
    for(let i=0;i<x.length;i++)t+=W[i][h]*Math.max(-2,Math.min(2,x[i]));
    z+=readout[h]*Math.tanh(t);
  }
  return 1/(1+Math.exp(-z));
}
