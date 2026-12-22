// Which creatures live only when they start from a dense clump, and how long
// one takes to come out of it? Reads sheets like grow.c, starts each in a dot
// in the middle of a big field, and prints how far the particles have got from
// it and how many are at rest, every 140 ticks. makeCore.mjs reads that.
//
//   cc -O3 -march=native -ffast-math -fno-finite-math-only -fopenmp-simd \
//      -DW=512 -DH=1024 -DN=300000 -o core tools/creatures/core.c -lm
//   ./core <ticks> < sheets.bin
#define CORE
#include "grow.c"
int main(int c,char**v){int ticks=c>1?atoi(v[1]):2800;float h[HEAD];static float r[80*64],K[120*64];tables();
  while(fread(h,4,HEAD,stdin)==HEAD){int G=(int)h[0];if(G<1||G>64||fread(r,4,80*G,stdin)!=(size_t)80*G)return 2;
    Set S=SHEET(h);compile(K,r,G);start(3,1);printf("[");
    for(int t=1;t<=ticks;t++){if(!step(&S,K,G)){printf("%s[%d,-1,1]",t>140?",":"",t);break;}
      if(t%140==126)for(int i=0;i<N;i++)nx_[i]=ny_[i]=0;
      if(t%140)continue;
      double far=0;int still=0;for(int i=0;i<N;i++){float x=px_[i]-W*.5f,y=py_[i]-H*.5f;far+=sqrtf(x*x+y*y);still+=nx_[i]*nx_[i]+ny_[i]*ny_[i]<1;}
      printf("%s[%d,%.4f,%.3f]",t>140?",":"",t,far/N/(.5*sqrt((double)W*H)),(double)still/N);}
    printf("]\n");fflush(stdout);}
  return 0;}
