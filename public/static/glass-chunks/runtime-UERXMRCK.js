import"./chunk-KPIWJMDQ.js";function V(u,m,{omega:t,zeta:v},w){let i=u.x-m;if(v>.9995){let M=u.v+t*i,S=Math.exp(-t*w);u.x=m+(i+M*w)*S,u.v=(u.v-t*M*w)*S}else{let M=t*Math.sqrt(1-v*v),S=(u.v+v*t*i)/M,y=Math.exp(-v*t*w),L=Math.cos(M*w),R=Math.sin(M*w),x=(i*L+S*R)*y;u.x=m+x,u.v=y*M*(S*L-i*R)-v*t*x}let l=Math.max(1,Math.abs(m)),T=Math.abs(u.x-m)<5e-4*l&&Math.abs(u.v)<.005*l;return T&&(u.x=m,u.v=0),!T}var q={amount:3.55,stack:3,select:.45,selectReach:1.6,selectSpread:1.2,selectLeave:.5,reach:1.65,spread:3,hold:.2,riseSpeed:60,fadeSpeed:5.5,spreadSpeed:5,cover:.9,coverUntil:.1,coverFadeSpeed:10,halo:.35};var oe={...q,reach:.7,spread:.7,riseSpeed:24,coverUntil:.5};var W={...q,stack:3.5,hold:.5},de={...oe,stack:W.stack,hold:W.hold},p={on:!0,strength:.3,strengthDark:.16,press:1,size:.9,sizeMin:36,sizeMax:180,rise:.24,riseBounce:.2,fade:.42};var Y=new WeakSet;var $={light:{surface:"#dedfe2",track:"#c6c5c9",accent:"#3291FF",accentDeep:"#02458f",frostCenter:"#f9fafc",frostEdge:"#e2e4e9",text:"#1d1d1f",textMuted:"#6e6e75",well:"rgba(0, 0, 0, 0.055)"},dark:{surface:"#17181c",track:"#34353b",accent:"#3291FF",accentDeep:"#02458f",frostCenter:"#2a2c31",frostEdge:"#1c1d21",text:"#f5f5f7",textMuted:"#8d8d95",well:"rgba(255, 255, 255, 0.06)"}};function K(u){let m=u.replace("#",""),t=parseInt(m.length===3?m.replace(/./g,"$&$&"):m.slice(0,6),16);return[(t>>16&255)/255,(t>>8&255)/255,(t&255)/255]}var re=2.27;function ne(){return{size:[1,1],unit:1,devicePx:1,blurShift:0,center:[0,0],half:[1,1],radius:1,bevel:1,refract:0,mag:0,disp:0,blurC:.35,blurE:2.2,frost:0,rim:.55,caustic:.08,inner:.1,topRefl:.3,shOp:.12,shSoft:34,shOff:22,stretch:[1,1],shift:[0,0],frostCenter:[.98,.98,.99],frostEdge:[.89,.89,.91],surface:[.87,.87,.89],lensOn:1,lightDir:[0,-1],lightMix:0,light:[0,0,1,0],fgHide:0}}var se=new Float32Array([-1,1,0,1,-1,-1,0,0,1,1,1,1,-1,-1,0,0,1,-1,1,0,1,1,1,1]),ie=`#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`,le=`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout( std140 ) uniform Lens {
  vec2 uSize;
  float uUnit;
  vec2 uCenter;
  vec2 uStretch;
  vec2 uHalf;
  float uRadius;
  float uBevel;
  float uRefract;
  vec2 uShift;
  float uMag;
  float uDisp;
  float uBlurC;
  float uBlurE;
  float uBlurShift;
  vec3 uSurface;
  float uTopRefl;
  vec3 uFrostCenter;
  vec3 uFrostEdge;
  float uFrost;
  float uInner;
  vec2 uLightDir;
  float uLightMix;
  float uDevicePx;
  float uRim;
  float uCaustic;
  vec4 uLight;
  float uLensOn;
  float uFgHide;
  float uShSoft;
  float uShOff;
  float uShOp;
};
uniform sampler2D uBack;
uniform sampler2D uFront;

in vec2 vUv;
out vec4 outColor;

vec2 px;
vec2 p;
vec2 st;
vec2 stBack;
vec4 baseTexel;
vec4 base;
vec2 local;
vec2 q;
float dist;
vec2 qH;
float h;
vec2 qHx;
vec2 qHy;
vec3 normal;
float depth;
float edge;
vec2 qDx;
vec2 qDy;
vec2 sdfSlope;
vec2 sdfDir;
vec2 refr;
vec2 origin;
vec2 magnified;
vec2 atG;
vec2 uvG;
float disp;
vec2 atR;
vec2 uvR;
vec2 stR;
float lod;
vec4 texelR;
vec2 uvGreen;
vec2 stG;
vec4 texelG;
vec2 atB;
vec2 uvB;
vec2 stB;
vec4 texelB;
vec3 glass;
float nx;
float up;
float left;
float right;
float down;
float lightCos;
float facing;
vec3 rimCol;
float away;
float lean;
float rimW;
float aa;
float mask;
vec2 stFg;
vec2 stFront;
vec4 fgTexel;
vec4 fg;
vec2 qNear;
vec2 qFar;
float keep;
vec4 col;

void main() {
  px = ( vec2( vUv.x, ( 1.0 - vUv.y ) ) * uSize );
  p = ( px / vec2( uUnit ) );
  st = vec2( vUv.x, vUv.y );
  stBack = st;
  baseTexel = texture( uBack, stBack );
  base = baseTexel;

  // The lens: this pixel from its centre, and how far outside its edge (negative inside)
  local = ( ( p - uCenter ) / uStretch );
  q = ( ( abs( local ) - uHalf ) + vec2( uRadius ) );
  dist = ( ( length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) ) - uRadius );

  // Surface normal from the bevel height field (0 at the rim, 1 across the flat middle)
  qH = ( ( abs( local ) - uHalf ) + vec2( uRadius ) );
  h = sqrt( ( 1.0 - pow( ( 1.0 - pow( clamp( ( ( - ( ( length( max( qH, 0.0 ) ) + min( max( qH.x, qH.y ), 0.0 ) ) - uRadius ) ) / uBevel ), 0.0, 1.0 ), 0.7142857142857143 ) ), 2.0 ) ) );
  qHx = ( ( abs( ( local + vec2( 1.25, 0.0 ) ) ) - uHalf ) + vec2( uRadius ) );
  qHy = ( ( abs( ( local + vec2( 0.0, 1.25 ) ) ) - uHalf ) + vec2( uRadius ) );
  normal = normalize( vec3( ( - ( ( vec2( ( sqrt( ( 1.0 - pow( ( 1.0 - pow( clamp( ( ( - ( ( length( max( qHx, 0.0 ) ) + min( max( qHx.x, qHx.y ), 0.0 ) ) - uRadius ) ) / uBevel ), 0.0, 1.0 ), 0.7142857142857143 ) ), 2.0 ) ) ) - h ), ( sqrt( ( 1.0 - pow( ( 1.0 - pow( clamp( ( ( - ( ( length( max( qHy, 0.0 ) ) + min( max( qHy.x, qHy.y ), 0.0 ) ) - uRadius ) ) / uBevel ), 0.0, 1.0 ), 0.7142857142857143 ) ), 2.0 ) ) ) - h ) ) / vec2( 1.25 ) ) * vec2( 42.0 ) ) ), 1.0 ) );
  depth = clamp( ( 1.0 - h ), 0.0, 1.0 );
  edge = smoothstep( ( uBevel * 0.35 ), 0.0, ( - dist ) );
  qDx = ( ( abs( ( local + vec2( 1.25, 0.0 ) ) ) - uHalf ) + vec2( uRadius ) );
  qDy = ( ( abs( ( local + vec2( 0.0, 1.25 ) ) ) - uHalf ) + vec2( uRadius ) );
  // On the diagonal of a box's flat middle a step to either side leaves the distance as it was:
  // the slope is ( 0, 0 ), and normalize() of that is not a number, which some GPUs draw as a
  // stray pixel. There the glass is flat, so it faces nowhere. Every other pixel is as it was.
  sdfSlope = vec2( ( ( ( length( max( qDx, 0.0 ) ) + min( max( qDx.x, qDx.y ), 0.0 ) ) - uRadius ) - dist ), ( ( ( length( max( qDy, 0.0 ) ) + min( max( qDy.x, qDy.y ), 0.0 ) ) - uRadius ) - dist ) );
  sdfDir = ( dot( sdfSlope, sdfSlope ) > 0.0 ) ? normalize( sdfSlope ) : vec2( 0.0 );

  // Refraction with chromatic dispersion; the layers are read where nothing was drawn as the
  // surface the control sits on
  refr = ( - ( ( sdfDir * vec2( uRefract ) ) * vec2( pow( edge, 1.6 ) ) ) );
  origin = ( uCenter + uShift );
  magnified = ( local * vec2( ( 1.0 / ( ( uMag * h ) + 1.0 ) ) ) );
  atG = ( ( ( origin + magnified ) + refr ) * vec2( uUnit ) );
  uvG = clamp( vec2( ( atG.x / uSize.x ), ( 1.0 - ( atG.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
  disp = ( uDisp * 0.35 );
  atR = ( ( ( origin + magnified ) + ( refr * vec2( ( disp + 1.0 ) ) ) ) * vec2( uUnit ) );
  uvR = clamp( vec2( ( atR.x / uSize.x ), ( 1.0 - ( atR.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
  stR = uvR;
  lod = max( ( mix( uBlurC, uBlurE, pow( edge, 1.3 ) ) + uBlurShift ), 0.0 );
  texelR = textureLod( uBack, stR, lod );
  uvGreen = uvG;
  stG = uvGreen;
  texelG = textureLod( uBack, stG, lod );
  atB = ( ( ( origin + magnified ) + ( refr * vec2( ( 1.0 - disp ) ) ) ) * vec2( uUnit ) );
  uvB = clamp( vec2( ( atB.x / uSize.x ), ( 1.0 - ( atB.y / uSize.y ) ) ), vec2( 0.0005, 0.0005 ), vec2( 0.9995, 0.9995 ) );
  stB = uvB;
  texelB = textureLod( uBack, stB, lod );
  glass = vec3( ( texelR.xyz + ( vec3( ( 1.0 - texelR.w ) ) * uSurface ) ).x, ( texelG.xyz + ( vec3( ( 1.0 - texelG.w ) ) * uSurface ) ).y, ( texelB.xyz + ( vec3( ( 1.0 - texelB.w ) ) * uSurface ) ).z );

  // Top reflection
  nx = ( local.x / uHalf.x );
  glass = ( glass * pow( clamp( ( vec3( 1.0 ) - ( vec3( 1.0, 1.0, 0.72 ) * vec3( ( ( ( ( smoothstep( 0.75, -0.05, ( local.y / uHalf.y ) ) * ( ( nx * -0.12 ) + 1.0 ) ) * uTopRefl ) * 0.6 ) + 0.02 ) ) ) ), vec3( 0.0 ), vec3( 1.0 ) ), vec3( 0.45454545454545453 ) ) );

  // Frosted resting state
  glass = mix( glass, mix( uFrostCenter, uFrostEdge, pow( depth, 1.6 ) ), uFrost );

  // Inner shading
  up = clamp( ( - sdfDir.y ), 0.0, 1.0 );
  left = clamp( ( - sdfDir.x ), 0.0, 1.0 );
  right = clamp( sdfDir.x, 0.0, 1.0 );
  down = clamp( sdfDir.y, 0.0, 1.0 );
  glass = ( glass * vec3( pow( clamp( ( 1.0 - ( ( ( smoothstep( ( uBevel * -0.19 ), ( uBevel * -0.024 ), dist ) * ( ( ( up + ( left * 0.6 ) ) + ( right * 0.3 ) ) + ( down * 0.15 ) ) ) * uInner ) * 2.2 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );
  glass = ( glass * vec3( pow( clamp( ( 1.0 - ( ( ( smoothstep( ( uBevel * -0.73 ), ( uBevel * -0.13 ), dist ) * left ) * uInner ) * 2.0 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );
  glass = ( glass * vec3( pow( clamp( ( 1.0 - ( ( ( exp( ( - pow( abs( ( ( dist + ( uBevel * 0.45 ) ) / ( uBevel * 0.26 ) ) ), 2.0 ) ) ) * ( ( ( ( right * 0.9 ) + ( up * 0.5 ) ) + ( left * 0.4 ) ) + ( down * 0.3 ) ) ) * uInner ) * 1.5 ) ), 0.0, 1.0 ), 0.45454545454545453 ) ) );

  // Rim light + fresnel. With a pointer on the page the rim faces the cursor instead: a bright
  // lit side and a faint cool bounce on the far side, so the highlight drifts a little as the
  // cursor moves. Only lean the fixed studio lighting toward the cursor (0.4): a full swing
  // reads as fake.
  lightCos = dot( sdfDir, uLightDir );
  facing = clamp( lightCos, 0.0, 1.0 );
  rimCol = mix( vec3( 1.0, 1.0, 1.0 ), mix( vec3( 0.82, 0.9, 1.08 ), vec3( 1.2, 0.95, 0.78 ), smoothstep( 0.1, -0.5, nx ) ), ( down * 0.6 ) );
  away = clamp( ( - lightCos ), 0.0, 1.0 );
  lean = ( uLightMix * 0.4 );
  rimCol = mix( rimCol, vec3( 0.12, 0.6, 1.2 ), ( mix( left, away, lean ) * 0.85 ) );
  rimW = max( ( uDevicePx * 1.1 ), 1.0 );
  glass = ( glass + ( rimCol * vec3( ( ( ( smoothstep( ( rimW * 1.6 ), 0.0, abs( ( dist + ( rimW * 1.8 ) ) ) ) * mix( ( ( ( ( pow( right, 2.0 ) * exp( ( - pow( abs( ( local.y / 30.0 ) ), 2.0 ) ) ) ) * 0.9 ) + ( pow( down, 2.0 ) * 0.2 ) ) + ( pow( left, 2.0 ) * 0.55 ) ), ( ( pow( facing, 2.0 ) * 0.9 ) + ( pow( away, 2.0 ) * 0.55 ) ), lean ) ) * uRim ) + ( ( pow( clamp( ( 1.0 - normal.z ), 0.0, 1.0 ), 6.0 ) * mix( right, facing, lean ) ) * 0.02 ) ) ) ) );

  // Caustic
  glass = ( glass + ( vec3( 1.0, 0.92, 0.86 ) * vec3( ( ( smoothstep( 0.72, 0.98, depth ) * down ) * uCaustic ) ) ) );

  // Pointer light (LIGHT in engine.ts): white laid over the glass, strongest under the
  // pointer and falling off evenly to nothing at its radius.
  glass = mix( glass, vec3( 1.0, 1.0, 1.0 ), ( uLight.w * max( ( 1.0 - ( length( ( ( p - uCenter ) - uLight.xy ) ) / max( uLight.z, 0.001 ) ) ), 0.0 ) ) );

  // The edge of the lens, one pixel soft
  aa = max( fwidth( dist ), 0.0001 );
  mask = ( smoothstep( aa, ( - aa ), dist ) * uLensOn );

  // Foreground layer on top (optionally hidden inside the clear lens)
  stFg = vec2( vUv.x, vUv.y );
  stFront = stFg;
  fgTexel = texture( uFront, stFront );
  fg = ( fgTexel * vec4( ( 1.0 - ( ( mask * ( 1.0 - uFrost ) ) * uFgHide ) ) ) );

  // Glass drop shadow (tight + ambient), kept close to the glass and faded at the canvas border
  qNear = ( ( abs( ( local - vec2( 0.0, uShOff ) ) ) - uHalf ) + vec2( uRadius ) );
  qFar = ( ( abs( ( local - vec2( 0.0, ( uShOff * 1.6 ) ) ) ) - uHalf ) + vec2( uRadius ) );
  keep = pow( clamp( ( 1.0 - ( ( clamp( ( ( ( ( ( 1.0 - smoothstep( -6.0, uShSoft, ( ( length( max( qNear, 0.0 ) ) + min( max( qNear.x, qNear.y ), 0.0 ) ) - uRadius ) ) ) * uShOp ) + ( ( 1.0 - smoothstep( -10.0, ( uShSoft * 1.5 ), ( ( length( max( qFar, 0.0 ) ) + min( max( qFar.x, qFar.y ), 0.0 ) ) - uRadius ) ) ) * uShOp ) ) * ( ( smoothstep( -0.1, 0.9, ( local.y / uHalf.y ) ) * 0.92 ) + 0.08 ) ) * smoothstep( -4.0, 14.0, dist ) ), 0.0, 0.85 ) * smoothstep( 0.0, 14.0, min( min( px.x, px.y ), min( ( uSize.x - px.x ), ( uSize.y - px.y ) ) ) ) ) * uLensOn ) ), 0.0, 1.0 ), 0.45454545454545453 );

  // Outside the lens the backdrop under its shadow, inside it the glass, and the foreground over both
  col = ( fg + ( mix( vec4( ( base.xyz * vec3( keep ) ), ( base.w + ( ( 1.0 - base.w ) * ( 1.0 - keep ) ) ) ), vec4( clamp( glass, vec3( 0.0 ), vec3( 1.0 ) ), 1.0 ), mask ) * vec4( ( 1.0 - fg.w ) ) ) );
  outColor = max( vec4( col.xyz, col.w ), 0.0 );
}
`,j=["uSize","uUnit","uCenter","uStretch","uHalf","uRadius","uBevel","uRefract","uShift","uMag","uDisp","uBlurC","uBlurE","uBlurShift","uSurface","uTopRefl","uFrostCenter","uFrostEdge","uFrost","uInner","uLightDir","uLightMix","uDevicePx","uRim","uCaustic","uLight","uLensOn","uFgHide","uShSoft","uShOff","uShOp"];function J(){let u=document.createElement("canvas");return u.width=2,u.height=2,u}function Z(u){let m=u.closest("[data-theme]")?.getAttribute("data-theme");return m?m==="dark"?"dark":"light":document.documentElement.classList.contains("dark")?"dark":"light"}function D(u,m){let[t,v,w]=K(m);u[0]=t,u[1]=v,u[2]=w}async function ue(){let u=document.createElement("canvas"),m=u.getContext("webgl2",{alpha:!0,premultipliedAlpha:!0,antialias:!1,depth:!1,stencil:!1});if(!m)throw new Error("WebGL2 is not available");let t=m,v=0,w=0,i,l=new Float32Array(0),T=!1;function M(){let e=(d,g)=>{let o=t.createShader(d);return t.shaderSource(o,g),t.compileShader(o),o},a=e(t.VERTEX_SHADER,ie),n=e(t.FRAGMENT_SHADER,le),r=t.createProgram();if(t.attachShader(r,a),t.attachShader(r,n),t.bindAttribLocation(r,0,"aPos"),t.bindAttribLocation(r,1,"aUv"),t.linkProgram(r),!t.getProgramParameter(r,t.LINK_STATUS)){if(t.isContextLost())return!1;for(let d of[a,n])t.getShaderParameter(d,t.COMPILE_STATUS)||console.warn("[liquid-glass] control shader failed to compile",t.getShaderInfoLog(d));throw new Error("The glass shader did not link")}t.useProgram(r),t.bindBuffer(t.ARRAY_BUFFER,t.createBuffer()),t.bufferData(t.ARRAY_BUFFER,se,t.STATIC_DRAW),t.enableVertexAttribArray(0),t.vertexAttribPointer(0,2,t.FLOAT,!1,16,0),t.enableVertexAttribArray(1),t.vertexAttribPointer(1,2,t.FLOAT,!1,16,8);let c=t.getUniformBlockIndex(r,"Lens");t.uniformBlockBinding(r,c,0);let h=t.getActiveUniforms(r,t.getUniformIndices(r,[...j]),t.UNIFORM_OFFSET);return i=Object.fromEntries(j.map((d,g)=>[d,h[g]/4])),l=new Float32Array(t.getActiveUniformBlockParameter(r,c,t.UNIFORM_BLOCK_DATA_SIZE)/4),t.bindBufferBase(t.UNIFORM_BUFFER,0,t.createBuffer()),t.bufferData(t.UNIFORM_BUFFER,l.byteLength,t.DYNAMIC_DRAW),t.uniform1i(t.getUniformLocation(r,"uBack"),0),t.uniform1i(t.getUniformLocation(r,"uFront"),1),t.disable(t.BLEND),t.disable(t.DEPTH_TEST),t.pixelStorei(t.UNPACK_FLIP_Y_WEBGL,!0),t.pixelStorei(t.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!0),t.pixelStorei(t.UNPACK_COLORSPACE_CONVERSION_WEBGL,t.NONE),!0}T=M();function S(e,a,n,r){return t.activeTexture(t.TEXTURE0+a),e?t.bindTexture(t.TEXTURE_2D,e):(e=t.createTexture(),t.bindTexture(t.TEXTURE_2D,e),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_S,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_WRAP_T,t.CLAMP_TO_EDGE),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MAG_FILTER,t.LINEAR),t.texParameteri(t.TEXTURE_2D,t.TEXTURE_MIN_FILTER,r?t.LINEAR_MIPMAP_LINEAR:t.LINEAR)),t.texImage2D(t.TEXTURE_2D,0,t.RGBA8,t.RGBA,t.UNSIGNED_BYTE,n),r&&t.generateMipmap(t.TEXTURE_2D),e}let y=new Set,L=window.matchMedia("(prefers-reduced-motion: reduce)"),R=0,x=()=>{R||(R=requestAnimationFrame(_))};u.addEventListener("webglcontextlost",e=>{e.preventDefault(),T=!1}),u.addEventListener("webglcontextrestored",()=>{for(let e of y)e.bgTex=e.fgTex=null,e.dirty=!0;v=u.width,w=u.height,T=M(),x()});let N=new IntersectionObserver(e=>{for(let a of e)for(let n of y)n.canvas===a.target&&(n.visible=a.isIntersecting,n.visible&&(n.dirty=!0));x()}),G=()=>{y.forEach(e=>e.dirty=!0),x()};new MutationObserver(G).observe(document.documentElement,{attributes:!0,attributeFilter:["data-theme"],subtree:!0}),new MutationObserver(G).observe(document.documentElement,{attributes:!0,attributeFilter:["class"]});function P(e,a){let n=Math.min(window.devicePixelRatio||1,2),r=Math.max(2,Math.round(a.width*n)),c=Math.max(2,Math.round(a.height*n));if(!(r===e.devW&&c===e.devH&&n===e.dpr)){e.devW=r,e.devH=c,e.dpr=n,e.canvas.width=r,e.canvas.height=c;for(let h of[e.bgCanvas,e.fgCanvas])h.width=r,h.height=c}}let f={x:0,y:0,active:!1,moved:!1,mix:0};window.addEventListener("pointermove",e=>{f.x=e.clientX,f.y=e.clientY,f.active=!0,f.moved=!0,x()},{passive:!0}),window.addEventListener("scroll",()=>{f.moved=!0,x()},{passive:!0,capture:!0}),document.documentElement.addEventListener("pointerleave",()=>{f.active=!1,f.moved=!0,x()});for(let e of["pointerdown","pointerup","pointercancel","pointerout"])window.addEventListener(e,x,{passive:!0,capture:!0});let b={x:0,y:0,over:null,id:-1};window.addEventListener("pointermove",e=>{!p.on||e.pointerId!==b.id||(b.x=e.clientX,b.y=e.clientY,b.over=e.target)},{passive:!0,capture:!0}),window.addEventListener("pointerdown",e=>{!p.on||e.button!==0||Y.has(e)||(b.x=e.clientX,b.y=e.clientY,b.over=e.target,b.id=e.pointerId)},{passive:!0,capture:!0});let U=e=>{if(e.pointerId===b.id){b.id=-1;for(let a of y)a.light.press=!1}};window.addEventListener("pointerup",U,{passive:!0,capture:!0}),window.addEventListener("pointercancel",U,{passive:!0,capture:!0});let O=e=>{if(e.key!==" "&&e.key!=="Enter")return;let a=e.type==="keydown";if(a&&(!p.on||e.repeat))return;let n=document.activeElement;for(let r of y){let c=r.canvas.parentElement,h=a&&!!n&&!!c&&(c.contains(n)||n.contains(c));h&&!r.light.key&&!r.light.press&&(r.light.x=r.light.y=0),r.light.key=h}x()};window.addEventListener("keydown",O,!0),window.addEventListener("keyup",O,!0),window.addEventListener("focusout",()=>{for(let e of y)e.light.key=!1;x()},!0);function ee(e,a,n,r){let c=e.light,h=e.u.light;if(!p.on&&c.glow.x===0&&h[3]===0)return{changed:!1,moving:!1};if(p.on&&e.lensHx>0&&b.id!==-1&&!c.press){let k=e.canvas.getBoundingClientRect(),I=k.left+e.lensX*a.unit,X=k.top+e.lensY*a.unit,A=e.canvas.parentElement;Math.abs(b.x-I)<=e.lensHx*a.unit&&Math.abs(b.y-X)<=e.lensHy*a.unit&&!!A&&b.over instanceof Node&&A.contains(b.over)&&!A.matches(':disabled, [data-disabled], [aria-disabled="true"]')&&(c.press=!0,c.x=b.x-I,c.y=b.y-X)}let d=c.press||c.key,g=p.on&&d?p.press:0,o=!1;r?(c.glow.x=g,c.glow.v=0):o=V(c.glow,g,d?{omega:2*Math.PI/Math.max(p.rise,.01),zeta:Math.min(1,Math.max(.05,1-p.riseBounce))}:{omega:2*Math.PI/Math.max(p.fade,.01),zeta:1},n);let s=Math.min(1,Math.max(0,c.glow.x)),E=Z(e.canvas)==="dark"?p.strengthDark:p.strength,ae=Math.min(Math.max(p.sizeMin,p.sizeMax),Math.max(p.sizeMin,p.size*2*Math.max(e.lensHx,e.lensHy)*a.unit)),B=s>0?[c.x/a.unit,c.y/a.unit,ae/a.unit,s*Math.min(1,Math.max(0,E))]:[0,0,1,0],H=B[0]!==h[0]||B[1]!==h[1]||B[2]!==h[2]||B[3]!==h[3];if(H)for(let k=0;k<4;k++)h[k]=B[k];return{changed:H,moving:o}}function z(e,a){let n=e.canvas.getBoundingClientRect(),r=f.x-(n.left+e.lensX*a.unit),c=f.y-(n.top+e.lensY*a.unit),d=Math.hypot(r,c)>.5?Math.round(Math.atan2(c,r)*(360/Math.PI)):e.aim,g=a.cursorLight?f.mix:0,o=g===e.u.lightMix&&(g===0||d===e.aim);return d!==e.aim&&(e.aim=d,e.u.lightDir[0]=Math.cos(d*Math.PI/360),e.u.lightDir[1]=Math.sin(d*Math.PI/360)),e.u.lightMix=g,!o}function F(e){if(!T||!e.bgTex||!e.fgTex)return;(v<e.devW||w<e.devH)&&(v=u.width=Math.max(v,e.devW),w=u.height=Math.max(w,e.devH)),t.viewport(0,w-e.devH,e.devW,e.devH),t.activeTexture(t.TEXTURE0),t.bindTexture(t.TEXTURE_2D,e.bgTex),t.activeTexture(t.TEXTURE1),t.bindTexture(t.TEXTURE_2D,e.fgTex);let a=e.u;l.set(a.size,i.uSize),l[i.uUnit]=a.unit,l[i.uDevicePx]=a.devicePx,l[i.uBlurShift]=a.blurShift,l.set(a.center,i.uCenter),l.set(a.half,i.uHalf),l[i.uRadius]=a.radius,l[i.uBevel]=a.bevel,l[i.uRefract]=a.refract,l[i.uMag]=a.mag,l[i.uDisp]=a.disp,l[i.uBlurC]=a.blurC,l[i.uBlurE]=a.blurE,l[i.uFrost]=a.frost,l[i.uRim]=a.rim,l[i.uCaustic]=a.caustic,l[i.uInner]=a.inner,l[i.uTopRefl]=a.topRefl,l[i.uShOp]=a.shOp,l[i.uShSoft]=a.shSoft,l[i.uShOff]=a.shOff,l.set(a.stretch,i.uStretch),l.set(a.shift,i.uShift),l.set(a.frostCenter,i.uFrostCenter),l.set(a.frostEdge,i.uFrostEdge),l.set(a.surface,i.uSurface),l[i.uLensOn]=a.lensOn,l.set(a.lightDir,i.uLightDir),l[i.uLightMix]=a.lightMix,l.set(a.light,i.uLight),l[i.uFgHide]=a.fgHide,t.bufferSubData(t.UNIFORM_BUFFER,0,l),t.drawArrays(t.TRIANGLES,0,6),e.ctx.clearRect(0,0,e.devW,e.devH),e.ctx.drawImage(u,0,0,e.devW,e.devH,0,0,e.devW,e.devH)}function te(e,a){let n=performance.now(),r=e.spec();P(e,r);let c=Z(e.canvas),h=$[c],d=e.bgCanvas.getContext("2d"),g=e.fgCanvas.getContext("2d");for(let E of[d,g])E.setTransform(1,0,0,1,0,0),E.clearRect(0,0,e.devW,e.devH),E.setTransform(e.dpr,0,0,e.dpr,0,0);let o=r.draw(d,g,h,c);T&&(e.bgTex=S(e.bgTex,0,e.bgCanvas,!0),e.fgTex=S(e.fgTex,1,e.fgCanvas,!1));let s=e.u;s.size[0]=e.devW,s.size[1]=e.devH,s.unit=r.unit*e.dpr,s.devicePx=1/(r.unit*e.dpr),s.blurShift=Math.log2(Math.max(r.unit*e.dpr/re,.001)),s.center[0]=o.x,s.center[1]=o.y,s.half[0]=Math.max(o.hx,.5),s.half[1]=Math.max(o.hy,.5),s.radius=Math.max(0,Math.min(o.radius,Math.min(o.hx,o.hy)-.5)),s.bevel=Math.max(o.bevel,1),s.refract=o.refract,s.mag=o.mag,s.disp=o.disp,s.blurC=o.blurCenter,s.blurE=o.blurEdge,s.frost=o.frost,s.rim=o.rim,s.caustic=o.caustic,s.inner=o.inner,s.topRefl=o.topRefl,s.shOp=o.shadowOpacity,s.shSoft=o.shadowSoftness,s.shOff=o.shadowOffset,s.stretch[0]=o.stretchX,s.stretch[1]=o.stretchY,s.shift[0]=o.shiftX,s.shift[1]=0,D(s.frostCenter,o.frostCenter??h.frostCenter),D(s.frostEdge,o.frostEdge??h.frostEdge),(a||!e.surface)&&(e.surface=getComputedStyle(e.canvas).getPropertyValue("--glass-surface").trim()||h.surface),D(s.surface,e.surface.startsWith("#")?e.surface:h.surface),s.lensOn=o.visible===!1?0:1,s.fgHide=r.fgUnderLens??0,e.lensX=o.x,e.lensY=o.y,e.lensHx=o.visible===!1?0:o.hx*o.stretchX,e.lensHy=o.visible===!1?0:o.hy*o.stretchY,z(e,r),F(e),e.renders++,e.renderMs+=performance.now()-n}let C=0;function _(e){R=0;let a=C?Math.min((e-C)/1e3,1/30):1/60;C=e;let n=f.active?1:0,r=f.mix;f.mix=L.matches?n:f.mix+(n-f.mix)*Math.min(1,a*6),Math.abs(f.mix-n)<.002&&(f.mix=n);let c=f.moved||f.mix!==r;f.moved=!1;let h=f.mix!==n;for(let d of y){let g=d.spec(),o=g.step?.(a,L.matches)??!1;if(o&&(h=!0),!d.visible)continue;let s=ee(d,g,a,L.matches);if(s.moving&&(h=!0),o||d.dirty||g.alwaysRender){let E=d.dirty;d.dirty=!1,te(d,E),g.alwaysRender&&(h=!0)}else if(c&&d.devW>0){let E=d.spec();(E.cursorLight&&z(d,E)||s.changed)&&F(d)}else s.changed&&d.devW>0&&F(d)}h?R=requestAnimationFrame(_):C=0}return x(),{async createView(e,a){let n={canvas:e,ctx:e.getContext("2d",{willReadFrequently:!1}),spec:a,bgCanvas:J(),fgCanvas:J(),bgTex:null,fgTex:null,u:ne(),devW:0,devH:0,dpr:0,dirty:!0,visible:!0,surface:"",lensX:0,lensY:0,aim:9999,lensHx:0,lensHy:0,light:{glow:{x:0,v:0},x:0,y:0,press:!1,key:!1},renders:0,renderMs:0};return y.add(n),N.observe(e),P(n,a()),x(),{invalidate:()=>{n.dirty=!0,x()},stats:()=>({renders:n.renders,ms:n.renderMs}),dispose:()=>{y.delete(n),N.unobserve(e),t.deleteTexture(n.bgTex),t.deleteTexture(n.fgTex)}}}}}var Q=null;function be(){return Q??=ue(),Q}export{be as getGlassRuntime};
