// A traversal is fixed before each crossing. A request to linger changes
// only the NEXT destination. The simulation and motion history keep running.
export class Tour {
  constructor(pairs,firstIndex=0) {
    if (!pairs.length || !Number.isInteger(firstIndex) || !pairs[firstIndex] ||
        pairs.some((p,i)=>!p.id || !p.a || p.a===p.b || p.b!==pairs[(i+1)%pairs.length].a))
      throw Error('Expected a closed circuit of connected pairs.');
    this.pairs=pairs;
    this.start=firstIndex;
    this.slot=0;
    this.reverse=false;
    this.leg=0;
    this.hold=false;
  }
  get pair(){return this.pairs[(this.start+this.slot)%this.pairs.length];}
  next(leg){
    if(leg!==this.leg+1)throw Error('Missing crossing');
    if(this.leg){
      const n=this.slot+(this.reverse?-1:1);
      if(this.hold || n<0 || n===this.pairs.length)this.reverse=!this.reverse;
      else this.slot=n;
    }
    this.leg=leg;
    return {...this.pair,reverse:this.reverse,held:this.hold};
  }
}
