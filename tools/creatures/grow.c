// Grow one creature on a small wrapping field and describe how it behaves.
//
// The same source is the tool that made the predictor's training set and the
// check every newborn gets in the browser, so the two can never disagree about
// what a trait means. See docs/creatures.md.
//
//   cc -O3 -march=native -ffast-math -fno-finite-math-only -fopenmp-simd -o grow tools/creatures/grow.c -lm
//   ./grow [ticks] [seeds] [clump] < sheets.bin > traits.bin
//   npm run build:grow      writes src/creatures/grow.wasm
//
// A sheet is float32: cohorts, gain, angle, angle jitter, distance, distance
// jitter, force, drag, strafe, axial, lateral, persistence, diffusion, color
// sensitivity, then 80 rule numbers for each cohort. A result is 20 traits.
//
// It reproduces entityUpdate.wgsl's sensing, forces and strafe and canvas.wgsl's
// decay and blur at the studio's own scale and density: 10,544 particles on
// 96 x 192 pixels. No gravity, hazard, walls, fences or camera.
#include <stdint.h>
#ifdef __wasm__
#define IMPORT(n) __attribute__((import_module("env"),import_name(n)))
IMPORT("sin") double js_sin(double); IMPORT("cos") double js_cos(double); IMPORT("log") double js_log(double);
IMPORT("exp") double js_exp(double); IMPORT("pow") double js_pow(double,double);
#define sinf(x) ((float)js_sin(x))
#define cosf(x) ((float)js_cos(x))
#define logf(x) ((float)js_log(x))
#define expf(x) ((float)js_exp(x))
#define powf(x,y) ((float)js_pow(x,y))
#define log js_log
#define sqrtf __builtin_sqrtf
#define sqrt __builtin_sqrt
#define fabs __builtin_fabs
#define floorf __builtin_floorf
#define floor __builtin_floor
#define isfinite __builtin_isfinite
#define fmaxf(a,b) ((a)>(b)?(a):(b))
#define fminf(a,b) ((a)<(b)?(a):(b))
#define fmax(a,b) ((a)>(b)?(a):(b))
#define memset __builtin_memset
#define M_PI 3.14159265358979323846
#define SIMD _Pragma("clang loop vectorize(enable) interleave(disable)")
#else
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define SIMD _Pragma("omp simd")
#endif
// core.c plays the same particles on a bigger field.
#ifndef W
#define W 96
#define H 192
#define N 10544
#endif
#define B 16
#define SCALE 512.0f
#define PX 362.0386f
#define TAU 6.2831853f
#define HEAD 14
static const float SIGMA=.163f, DOT=.003f*512;
enum{TRAITS=20};
static float px_[N],py_[N],vx_[N],vy_[N],nx_[N],ny_[N],wk[N],hue[N];
static uint32_t rs[N];
static float cx[W*H],cy[W*H],ax[W*H],ay[W*H];
static float *cX=cx,*cY=cy,*aX=ax,*aY=ay;
#ifndef __wasm__
static FILE *film; static int filmEvery=0;
#endif
static inline uint32_t rnd(uint32_t s){s^=s<<13;s^=s>>17;s^=s<<5;return s;}
#define F01(s) ((float)((s)>>8)*(1.0f/16777216.0f))
typedef struct{float gain,angle,aj,dist,dj,force,drag,strafe,axial,lateral,persist,diff,cs;}Set;
// sin and cos of 2*pi*t
#define SC(t,s,c) do{float u_=(t);u_-=__builtin_floorf(u_+.5f);float a_=__builtin_fabsf(u_);float w_=.25f-__builtin_fabsf(a_-.25f);\
  float q_=w_*w_;float n_=w_*(6.2831852f+q_*(-41.341700f+q_*(81.605249f+q_*(-76.70586f+q_*39.0f))));s=__builtin_copysignf(n_,u_);\
  float z_=.25f-a_;q_=z_*z_;c=z_*(6.2831852f+q_*(-41.341700f+q_*(81.605249f+q_*(-76.70586f+q_*39.0f))));}while(0)
static float jx[4096],jy[4096]; // splat offsets, a Gaussian in table form
static void tables(void){
  for(int i=0;i<4096;i++){float u=((i*2531)%4096+.5f)/4096,z=TAU*(i*0.6180339887498949-floor(i*0.6180339887498949)),q=SIGMA*DOT*sqrtf(-logf(u));jx[i]=q*cosf(z);jy[i]=q*sinf(z);}
}
static int step(const Set*S,const float*K,int G){
  const float persist=fminf(.999f,fmaxf(.01f,S->persist));
  const float D0=(1-expf(-.25f/(SIGMA*SIGMA)))*DOT*DOT/(4*(float)M_PI*SIGMA*SIGMA);
  const float dep=D0*(1-persist)/persist, sensor=38.855f*S->gain/SCALE/TAU, MINV=.00005f*PX;
  const float force=S->force*SCALE/400, strafe=S->force*SCALE/20*S->strafe;
  const float fa=S->axial*force,fl=S->lateral*force,sa=S->axial*strafe,sl=S->lateral*strafe;
  const float A=S->angle*(float)M_PI,AJ=S->aj*(float)M_PI,D=.005f*SCALE*S->dist,DJ=.005f*SCALE*5*S->dj;
  memset(aX,0,sizeof(float)*W*H);memset(aY,0,sizeof(float)*W*H);
  const float drag=S->drag;
  for(int b=0;b<N;b+=B){
    const float*k0=K+120*(int)((long)G*b/N);
    float lx[B],ly[B],rx[B],ry[B],hx[B],hy[B],qx[B],qy[B],ox[4][B];
    float *x=px_+b,*y=py_+b,*vx=vx_+b,*vy=vy_+b; uint32_t*r=rs+b;
    SIMD
    for(int i=0;i<B;i++){
      uint32_t s=rnd(r[i]); float k=F01(s); float s1,c1; SC(k,s1,c1);
      float v2=vx[i]*vx[i]+vy[i]*vy[i]; int slow=v2<MINV*MINV;
      qx[i]=slow?MINV*c1:vx[i]; qy[i]=slow?MINV*s1:vy[i];
      float inv=1/sqrtf(qx[i]*qx[i]+qy[i]*qy[i]); hx[i]=qx[i]*inv; hy[i]=qy[i]*inv;
      s=rnd(s); float a=(A+AJ*(2*F01(s)-1))/TAU; s=rnd(s); float d=D+DJ*(2*F01(s)-1); r[i]=s;
      float sn,cs; SC(a,sn,cs); cs*=d; sn*=d;
      float mx=x[i]+hx[i]*cs,my=y[i]+hy[i]*cs;
      ox[0][i]=mx+hy[i]*sn-.5f; ox[1][i]=my-hx[i]*sn-.5f; ox[2][i]=mx-hy[i]*sn-.5f; ox[3][i]=my+hx[i]*sn-.5f;
    }
    for(int e=0;e<2;e++){
      float*tx=ox[2*e],*ty=ox[2*e+1],*ux=e?rx:lx,*uy=e?ry:ly;
      SIMD
      for(int i=0;i<B;i++){
        float gx=__builtin_floorf(tx[i]*(1.0f/W))*W, gy=__builtin_floorf(ty[i]*(1.0f/H))*H;
        float X=tx[i]-gx,Y=ty[i]-gy; int I=(int)X,J=(int)Y; I=I>=W?W-1:I; J=J>=H?H-1:J; float p=X-I,q=Y-J;
        int I1=I+1==W?0:I+1,J1=J+1==H?0:J+1; int a=J*W+I,bb=J*W+I1,c=J1*W+I,d=J1*W+I1;
        float w0=(1-p)*(1-q),w1=p*(1-q),w2=(1-p)*q,w3=p*q;
        float sx=w0*cX[a]+w1*cX[bb]+w2*cX[c]+w3*cX[d], sy=w0*cY[a]+w1*cY[bb]+w2*cY[c]+w3*cY[d];
        ux[i]=(hx[i]*sx+hy[i]*sy)*sensor; uy[i]=(hy[i]*sx-hx[i]*sy)*sensor;
      }
    }
    float f0[B]={0},f1[B]={0},s0[B]={0},s1[B]={0};
    for(int c=0;c<10;c++){const float*k=k0+12*c;
      SIMD
      for(int i=0;i<B;i++){
        float as,ac,bs,bc; float t=k[0]*lx[i]+k[1]*ly[i]+k[2]*rx[i]+k[3]*ry[i], m=k[0]*rx[i]-k[1]*ry[i]+k[2]*lx[i]-k[3]*ly[i];
        SC(t,as,ac); SC(m,bs,bc);
        f0[i]+=k[4]*(ac+bc)+k[5]*(as+bs); f1[i]+=k[6]*(ac-bc)+k[7]*(as-bs);
        float a2=ac*ac-as*as,a3=2*ac*as,b2=bc*bc-bs*bs,b3=2*bc*bs;
        s0[i]+=k[8]*(a2+b2)+k[9]*(a3+b3); s1[i]+=k[10]*(a2-b2)+k[11]*(a3-b3);
      }}
    float X[B],Y[B],dx[B],dy[B],l[B];
    SIMD
    for(int i=0;i<B;i++){
      X[i]=qx[i]*drag+hx[i]*f0[i]*fa+hy[i]*f1[i]*fl; Y[i]=qy[i]*drag+hy[i]*f0[i]*fa-hx[i]*f1[i]*fl;
      dx[i]=X[i]+hx[i]*s0[i]*sa+hy[i]*s1[i]*sl; dy[i]=Y[i]+hy[i]*s0[i]*sa-hx[i]*s1[i]*sl;
      l[i]=sqrtf(dx[i]*dx[i]+dy[i]*dy[i]);
    }
    SIMD
    for(int i=0;i<B;i++){
      vx[i]=X[i];vy[i]=Y[i];nx_[b+i]+=dx[i];ny_[b+i]+=dy[i];wk[b+i]+=l[i];hue[b+i]=f0[i];
      float a=x[i]+dx[i],c=y[i]+dy[i];x[i]=a-W*__builtin_floorf(a*(1.0f/W));y[i]=c-H*__builtin_floorf(c*(1.0f/H));
    }
    for(int i=0;i<B;i++)if(!(l[i]<1e6f))return 0;
    for(int i=0;i<B;i++){uint32_t s=rnd(r[i]);r[i]=s;int z=s>>20;int I=(int)floorf(x[i]+jx[z]),J=(int)floorf(y[i]+jy[z]);
      if(I<0)I+=W;else if(I>=W)I-=W; if(J<0)J+=H;else if(J>=H)J-=H;
      if((unsigned)I>=W||(unsigned)J>=H)continue;
      aX[J*W+I]+=X[i]*dep;aY[J*W+I]+=Y[i]*dep;}
  }
  float d=fminf(1,fmaxf(.001f,S->diff)),core=powf(5,-d*d),side=.25f*(1-core)*persist,cen=core*persist,L=60000*PX/SCALE;
  for(int e=0;e<2;e++){float*o=e?aY:aX,*n=e?cY:cX;
    for(int y=0;y<H;y++){const float*c=n+W*y,*u=n+W*((y+1)%H),*w=n+W*((y+H-1)%H);float*q=o+W*y;
      q[0]+=c[0]*cen+(u[0]+w[0]+c[1]+c[W-1])*side; q[W-1]+=c[W-1]*cen+(u[W-1]+w[W-1]+c[0]+c[W-2])*side;
      SIMD
      for(int x=1;x<W-1;x++)q[x]+=c[x]*cen+(u[x]+w[x]+c[x+1]+c[x-1])*side;
      SIMD
      for(int x=0;x<W;x++)q[x]=q[x]>L?L:q[x]<-L?-L:q[x];}}
  float*t=cX;cX=aX;aX=t;t=cY;cY=aY;aY=t;return 1;
}
static void compile(float*K,const float*r,int G){
  for(int g=0;g<G;g++)for(int i=0;i<10;i++){float*o=K+120*g+12*i;const float*q=r+80*g+8*i;
    float p=1.2566f*i+3.14159f*q[7];for(int k=0;k<4;k++)o[k]=q[k];
    o[4]=q[4]*sinf(p);o[5]=q[4]*cosf(p);o[6]=q[5]*cosf(.7f*p);o[7]=-q[5]*sinf(.7f*p);
    o[8]=q[6]*sinf(1.3f*p);o[9]=q[6]*cosf(1.3f*p);o[10]=q[7]*cosf(.5f*p);o[11]=-q[7]*sinf(.5f*p);}
}
static void start(uint32_t seed,int clump){
  uint32_t s=seed*0x9e3779b9u+0x31415927u;s|=1;
  #define R01 (s=rnd(s),F01(s))
  float a=TAU*R01,ux=.16f*cosf(a),uy=.16f*sinf(a);
  for(int i=0;i<N;i++){px_[i]=clump?W/2.f+4*R01:W*R01;py_[i]=clump?H/2.f+4*R01:H*R01;
    vx_[i]=.018f*(2*R01-1)+(clump?0:ux);vy_[i]=.018f*(2*R01-1)+(clump?0:uy);
    rs[i]=(s*2654435761u+i*0x9e3779b1u)|1;for(int k=0;k<4;k++)rs[i]=rnd(rs[i]);nx_[i]=ny_[i]=wk[i]=0;}
  memset(cx,0,sizeof cx);memset(cy,0,sizeof cy);memset(ax,0,sizeof ax);memset(ay,0,sizeof ay);
}
// density in cells of size c
static int density(float*d,int c){int w=W/c,h=H/c;memset(d,0,sizeof(float)*w*h);
  for(int i=0;i<N;i++){int X=(int)px_[i]/c,Y=(int)py_[i]/c;if(X>=w)X=w-1;if(Y>=h)Y=h-1;d[Y*w+X]++;}return w*h;}
static float corr(const float*a,const float*b,int n){double sa=0,sb=0,aa=0,bb=0,ab=0;
  for(int i=0;i<n;i++){sa+=a[i];sb+=b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];ab+=a[i]*b[i];}
  double va=aa-sa*sa/n,vb=bb-sb*sb/n;return va>1e-9&&vb>1e-9?(ab-sa*sb/n)/sqrt(va*vb):1;}
static float excess(const float*a,int n){double s=0,q=0;for(int i=0;i<n;i++){s+=a[i];q+=a[i]*a[i];}double m=s/n,v=q/n-m*m;return (v-m)/(m*m);}
#define MAXW 400
// 0: it blew up. 2: more than `limit` of the particles were at rest for a second, so it stopped early.
static int one(const Set*S,const float*K,int G,uint32_t seed,int ticks,int clump,float limit,float*T){
  static float f4[MAXW][24*48],f12[MAXW][8*16],cur[W*H/4];
  static float act[MAXW],sti[MAXW],pol[MAXW],str[MAXW],hs[MAXW],e4[MAXW],e12[MAXW],e2[MAXW],ord[MAXW],aniso[MAXW],sig[MAXW],pop[MAXW],hx_[MAXW];
  start(seed,clump);int nw=0;static float last[N];for(int i=0;i<N;i++)last[i]=-1;
  static float hp[N];
  for(int t=1;t<=ticks;t++){
    if(!step(S,K,G))return 0;
#ifndef __wasm__
    if(film&&filmEvery&&t%filmEvery==0){fwrite(px_,4,N,film);fwrite(py_,4,N,film);fwrite(hue,4,N,film);}
#endif
    if(t%14)continue;
    double s=0,st=0,mx=0,my=0,wl=0,stop=0,hc=0,hz=0,hd=0;
    for(int i=0;i<N;i++){float d=sqrtf(nx_[i]*nx_[i]+ny_[i]*ny_[i]);s+=logf(1+d);st+=d<1;mx+=nx_[i];my+=ny_[i];wl+=wk[i];hx_[nw]=0;
      if(d<1&&last[i]>2)stop++;last[i]=d;
      float h=TAU*S->cs*hue[i];float cc=cosf(h),ss=sinf(h);hc+=cc;hz+=ss;if(nw){float q=TAU*S->cs*hp[i];hd+=1-(cc*cosf(q)+ss*sinf(q));}hp[i]=hue[i];}
    double nd=0;for(int i=0;i<N;i++)nd+=last[i];
    act[nw]=s/N;sti[nw]=st/N;pol[nw]=sqrt(mx*mx+my*my)/(nd+N*.05);str[nw]=nd/(wl+1e-3);hs[nw]=1-sqrt(hc*hc+hz*hz)/N;hx_[nw]=hd/N;pop[nw]=stop/N;
    int n=density(cur,2);e2[nw]=excess(cur,n);
    // direction of the grain: structure tensor of the 2px density
    {double a=0,b=0,g=0,co=0,we=0;int w=W/2,h=H/2;
     for(int by=0;by<h;by+=8)for(int bx=0;bx<w;bx+=8){a=b=g=0;for(int y=by;y<by+8;y++)for(int x=bx;x<bx+8;x++){
       float X=cur[y*w+(x+1)%w]-cur[y*w+(x+w-1)%w],Y=cur[((y+1)%h)*w+x]-cur[((y+h-1)%h)*w+x];a+=X*X;b+=Y*Y;g+=X*Y;}
       double tr=a+b;co+=sqrt((a-b)*(a-b)+4*g*g);we+=tr;}aniso[nw]=we>0?co/we:0;}
    n=density(f4[nw],4);e4[nw]=excess(f4[nw],n);n=density(f12[nw],12);e12[nw]=excess(f12[nw],n);
    double sc=0,vm=0;for(int i=0;i<W*H;i++)sc+=sqrtf(cX[i]*cX[i]+cY[i]*cY[i]);sig[nw]=logf(.01f+38.855f*S->gain/SCALE*sc/(W*H));
    double gx=0,gy=0,gw=0;for(int y=0;y<H;y+=6)for(int x=0;x<W;x+=6){double qx=0,qy=0,qw=0;for(int j=0;j<6;j++)for(int i=0;i<6;i++){int c=(y+j)*W+x+i;qx+=cX[c];qy+=cY[c];qw+=sqrtf(cX[c]*cX[c]+cY[c]*cY[c]);}gx+=sqrt(qx*qx+qy*qy);gw+=qw;}
    ord[nw]=gw>0?gx/gw:0;(void)vm;(void)gy;
    for(int i=0;i<N;i++)nx_[i]=ny_[i]=wk[i]=0;nw++;
    if(limit<1&&nw>ticks/56+4&&(sti[nw-1]+sti[nw-2]+sti[nw-3]+sti[nw-4])/4>limit)return 2;
  }
  int a=nw/4,m=(nw+a)/2;
  #define MEAN(v,p,q) ({double z=0;for(int i=p;i<q;i++)z+=v[i];z/(q-p);})
  #define SD(v,p,q) ({double u=MEAN(v,p,q),z=0;for(int i=p;i<q;i++)z+=(v[i]-u)*(v[i]-u);sqrt(z/(q-p));})
  float mic=0,mac=0,wan=0;int c=0;for(int i=a;i+2<nw;i++,c++)mic+=1-corr(f4[i],f4[i+2],24*48);mic/=c;
  c=0;for(int i=a;i+14<nw;i++,c++)mac+=1-corr(f12[i],f12[i+14],128);mac/=c;
  c=0;for(int i=a;i+56<nw;i++,c++)wan+=1-corr(f12[i],f12[i+56],128);wan/=c?c:1;
  #define LOGX(v,p,q) ({double z=0;for(int i=p;i<q;i++)z+=log(.05+fmax(0,v[i]));z/(q-p);})
  float worst=0;for(int i=a;i+4<nw;i++){float z=0;for(int k=0;k<4;k++)z+=sti[i+k]/4;worst=fmaxf(worst,z);}
  float big=0;for(int i=a;i<nw;i++)big=fmaxf(big,pop[i]);
  int k=0;
  T[k++]=MEAN(sti,a,nw);   // 0 still
  T[k++]=worst;            // 1 stillest
  T[k++]=big;              // 2 stop
  T[k++]=MEAN(act,a,nw);   // 3 speed
  T[k++]=MEAN(str,a,nw);   // 4 straight
  T[k++]=MEAN(pol,a,nw);   // 5 herd
  T[k++]=MEAN(ord,a,nw);   // 6 flow
  T[k++]=LOGX(e2,a,nw);    // 7 grain
  T[k++]=LOGX(e4,a,nw);    // 8 clump
  T[k++]=LOGX(e12,a,nw);   // 9 mass
  T[k++]=MEAN(aniso,a,nw); // 10 strand
  T[k++]=mic;              // 11 churn
  T[k++]=mac;              // 12 roam
  T[k++]=wan;              // 13 wander
  T[k++]=SD(act,a,nw)/(.05+MEAN(act,a,nw)); // 14 pulse
  T[k++]=log((.02+MEAN(act,m,nw))/(.02+MEAN(act,a,m))); // 15 fade
  T[k++]=fabs(LOGX(e4,m,nw)-LOGX(e4,a,m))+fabs(LOGX(e12,m,nw)-LOGX(e12,a,m)); // 16 shift
  T[k++]=MEAN(hs,a,nw);    // 17 color
  T[k++]=MEAN(hx_,a,nw);   // 18 shimmer
  T[k++]=MEAN(sig,a,nw);   // 19 signal
  for(int i=0;i<k;i++)if(!isfinite(T[i]))return 0;
  return 1;
}
#define SHEET(h) {h[1],h[2],h[3],h[4],h[5],h[6],h[7],h[8],h[9],h[10],h[11],h[12],h[13]}
#ifdef __wasm__
static float sheet_[HEAD+80*64],traits_[TRAITS],K_[120*64];static int ready;
__attribute__((export_name("sheet"))) float*sheet(void){return sheet_;}
__attribute__((export_name("traits"))) float*traits(void){return traits_;}
__attribute__((export_name("grow"))) int grow(int ticks,int seed,float limit){
  if(!ready){tables();ready=1;}
  const float*h=sheet_;int G=(int)h[0];if(G<1||G>64||ticks/14>MAXW)return 0;
  Set S=SHEET(h);compile(K_,h+HEAD,G);return one(&S,K_,G,seed,ticks,0,limit,traits_);}
#elif !defined(CORE)
int main(int c,char**v){
  int ticks=c>1?atoi(v[1]):2380,seeds=c>2?atoi(v[2]):1,clump=c>3?atoi(v[3]):0;
  if(c>5){film=fopen(v[4],"wb");filmEvery=atoi(v[5]);}
  tables();
  float h[HEAD];static float r[80*64],K[120*64];
  while(fread(h,4,HEAD,stdin)==HEAD){int G=(int)h[0];if(G<1||G>64||fread(r,4,80*G,stdin)!=(size_t)80*G)return 2;
    Set S=SHEET(h);compile(K,r,G);
    float T[TRAITS],A[TRAITS]={0};int ok=0;
    for(int s=1;s<=seeds;s++)if(one(&S,K,G,s,ticks,clump,1,T)==1){ok++;for(int i=0;i<TRAITS;i++)A[i]+=T[i];}
    for(int i=0;i<TRAITS;i++)A[i]=ok==seeds?A[i]/ok:NAN;
    fwrite(A,4,TRAITS,stdout);fflush(stdout);}
  return 0;}
#endif
