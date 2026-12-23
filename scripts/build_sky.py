"""Sky picture for web/js/sky.js.

clouds.webp : panorama of the upper half of the sky (azimuth from north clockwise x sqrt(sin elevation)). Cumulus and cirrus
              are ray-marched once in a browser shader; upper half of the picture = sunlight
              reaching the cloud, lower half = opacity.
"""
from __future__ import annotations

import base64

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

from common import WEB_DATA

OUT = WEB_DATA / "sky"
W, H, TILE = 4096, 1024, 256

NOISE = """
float h(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
vec3 h3(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float n(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
  mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p,int o){ float a=.5,s=0.,t=0.; for(int k=0;k<o;k++){ s+=a*n(p); t+=a; a*=.5; p=p*2.03+vec3(17.1,9.2,3.7);} return s/t; }
float cells(vec3 p){ vec3 i=floor(p),f=fract(p); float d=1.; for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int z=-1;z<2;z++){ vec3 g=vec3(x,y,z),r=g+h3(i+g)-f; d=min(d,dot(r,r)); } return 1.-sqrt(d); }
"""
CLOUDS = """#version 300 es
precision highp float; uniform vec2 o,size; out vec4 c;
""" + NOISE + """
const float R=900., LO=1.25, HI=2.75; const vec3 SUN=normalize(vec3(.62,-.42,.66));   // km; east, north, up
float density(vec3 p,bool fine){
  float z=(length(p+vec3(0,0,R))-R-LO)/(HI-LO); if(z<0.||z>1.) return 0.;
  float cover=smoothstep(.47,.70,fbm(vec3(p.xy*.21,3.),4)); if(cover<=.0) return 0.;
  float top=mix(.25,1.,cover), shape=smoothstep(0.,.10,z)*smoothstep(top,top*.35,z);
  float b=fbm(p*1.15,3)*.55+cells(p*1.5)*.30+cells(p*3.4)*.15;
  float d=b*shape*(.55+.75*cover)-.36; if(d<=0.) return 0.;
  if(fine) d-=(.5-cells(p*8.)*.5+.25*n(p*19.))*.10*(1.-smoothstep(.0,.25,d));
  return max(d,0.)*13.;
}
float shell(vec3 d,float h){ float b=R*d.z; return -b+sqrt(b*b+2.*R*h+h*h); }
void main(){
  vec2 u=(gl_FragCoord.xy-.5+o+.5)/size; float az=u.x*6.2831853, s=u.y*u.y; float q=sqrt(1.-s*s);
  vec3 d=vec3(sin(az)*q,cos(az)*q,s);
  float a=shell(d,LO), b=min(shell(d,HI),a+16.), t=a, T=1., L=0.; const int N=96; float dt=(b-a)/float(N);
  t+=dt*h(vec3(gl_FragCoord.xy+o,1.));
  float mu=dot(d,SUN), phase=.75+.9*pow(max(mu,0.),6.);
  if(a<30.) for(int k=0;k<N;k++){
    vec3 p=d*t; float e=density(p,true);
    if(e>0.){
      float s0=0.,st=.05; vec3 q=p; for(int j=0;j<7;j++){ q+=SUN*st; s0+=density(q,j<2)*st; st*=1.55; }
      float hgt=clamp((length(p+vec3(0,0,R))-R-LO)/(HI-LO),0.,1.);
      float light=(.62*exp(-s0*2.4)+.38*exp(-s0*.55))*phase*(1.-.55*exp(-e*1.2)*(1.-mu*.5)) + .20+.34*hgt;
      float k0=exp(-e*dt*3.4); L+=T*(1.-k0)*light; T*=k0; if(T<.01) break;
    } t+=dt; }
  float A=1.-T, C=A>0.?L/A:0.; A*=1.-smoothstep(11.,30.,a);
  float t2=shell(d,8.5); vec3 p=d*t2;                                             // cirrus
  vec2 w=p.xy*.055+vec2(fbm(vec3(p.xy*.04,8.),3),fbm(vec3(p.yx*.04,5.),3))*1.4;
  float ci=smoothstep(.50,.86,fbm(vec3(w.x*.9+w.y*.5,(w.y-w.x*.35)*4.2,2.),6))*smoothstep(.42,.66,fbm(vec3(p.xy*.03,1.),3))*.55*(1.-smoothstep(60.,150.,t2));
  float A2=A+ci*(1.-A); C=A2>0.?(C*A+.95*ci*(1.-A))/A2:.9;
  c=vec4(vec3(clamp(C/1.15,0.,1.)),A2);
}"""
JS = """([fs,W,H,T])=>{ const cv=document.createElement('canvas'); cv.width=cv.height=T; const g=cv.getContext('webgl2',{premultipliedAlpha:false,preserveDrawingBuffer:true});
 const sh=(t,s)=>{const x=g.createShader(t);g.shaderSource(x,s);g.compileShader(x);if(!g.getShaderParameter(x,g.COMPILE_STATUS))throw new Error(g.getShaderInfoLog(x));return x;};
 const p=g.createProgram();g.attachShader(p,sh(g.VERTEX_SHADER,'#version 300 es\\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'));g.attachShader(p,sh(g.FRAGMENT_SHADER,fs));g.linkProgram(p);g.useProgram(p);
 g.uniform2f(g.getUniformLocation(p,'size'),W,H); window.tile=(x,y)=>{g.uniform2f(g.getUniformLocation(p,'o'),x,y);g.drawArrays(g.TRIANGLES,0,3);const b=new Uint8Array(T*T*4);g.readPixels(0,0,T,T,g.RGBA,g.UNSIGNED_BYTE,b);let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode.apply(null,b.subarray(i,i+32768));return btoa(s);} }"""


def clouds():
    out = np.zeros((H, W, 4), np.uint8)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", headless=True, args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--force_high_performance_gpu"])
        page = b.new_page()
        page.evaluate(JS, [CLOUDS, W, H, TILE])
        for y in range(0, H, TILE):
            for x in range(0, W, TILE):
                a = np.frombuffer(base64.b64decode(page.evaluate("([x,y])=>window.tile(x,y)", [x, y])), np.uint8).reshape(TILE, TILE, 4)
                out[y:y + TILE, x:x + TILE] = a
        b.close()
    im = Image.fromarray(out[::-1])                                          # zenith on top
    stack(np.asarray(im.convert("RGB").resize((3072, 768), Image.LANCZOS)), np.asarray(im.getchannel("A").resize((3072, 768), Image.LANCZOS)), "clouds", 72)


def stack(rgb, alpha, name, quality):
    """Opacity as a second picture underneath: WebP's own alpha channel shows contour lines at small sizes."""
    Image.fromarray(np.concatenate([rgb, np.repeat(alpha[..., None], 3, -1)])).save(OUT / f"{name}.webp", quality=quality, method=6)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    clouds()
    print({f.name: f"{f.stat().st_size / 1e3:.0f} kB" for f in OUT.iterdir()})
