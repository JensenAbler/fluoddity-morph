// Release an incoming field after varying amounts of uniform radial travel.
// Build and experimental protocol in measureGathering.mjs. One float32 sheet
// per call. Outputs late means of stillness, log travel and 4px density.
#define CORE
#include "grow.c"

static int compare(const void *a,const void *b){
  float d=*(const float*)a-*(const float*)b;
  return (d>0)-(d<0);
}

int main(int argc,char **argv){
  float h[HEAD],r[80],K[120];
  if(argc!=4 || fread(h,4,HEAD,stdin)!=HEAD || h[0]!=1 || fread(r,4,80,stdin)!=80) return 2;
  int seed=atoi(argv[1]),ticks=atoi(argv[3]);
  float fraction=atof(argv[2]);
  if(fraction<0 || fraction>1 || ticks<560 || ticks%140) return 2;
  Set S=SHEET(h);
  tables(); compile(K,r,1); start(seed,0);
  const float radius=.03f*.5f*sqrtf(W*H);
  static float radii[N],grid[W*H/16];
  for(int i=0;i<N;i++) radii[i]=hypotf(px_[i]-W*.5f,py_[i]-H*.5f);
  qsort(radii,N,sizeof(float),compare);
  float travel=fmaxf(0,radii[(int)(fraction*(N-1))]-radius);
  uint32_t s=seed*131u+101;
  for(int i=0;i<N;i++){
    float x=px_[i]-.5f*W,y=py_[i]-.5f*H,d=hypotf(x,y);
    // Particles already at the centre have small residual oscillations.
    float reach=fmaxf(d-travel,.7f*R01);
    px_[i]=.5f*W+reach*x/fmaxf(.001f,d);
    py_[i]=.5f*H+reach*y/fmaxf(.001f,d);
    vx_[i]=.018f*(2*R01-1);
    vy_[i]=.018f*(2*R01-1);
  }
  double rest=0,speed=0,clump=0;
  for(int t=1;t<=ticks;t++){
    if(!step(&S,K,1))return 3;
    if(t<=ticks-560)continue;
    if(t%140==126)for(int i=0;i<N;i++)nx_[i]=ny_[i]=0;
    if(t%140)continue;
    for(int i=0;i<N;i++){
      float d=hypotf(nx_[i],ny_[i]);
      rest+=d<1; speed+=log1pf(d);
    }
    int cells=density(grid,4);
    clump+=log1p(fmax(0,excess(grid,cells)));
  }
  printf("%.5f %.5f %.5f\n",rest/(4*N),speed/(4*N),clump/4);
  return 0;
}
