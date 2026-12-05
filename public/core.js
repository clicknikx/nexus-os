// The scene is drawn in design coordinates. Dashboard and chat frame the same
// moving subjects at different distances, independent of the display density.
const TAU = Math.PI * 2;
const AMBER = '255,163,53';
const RED = '255,64,40';

function path(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  if (fill) {
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function arc(ctx, x, y, rx, ry, start, end, stroke, width = 1, tilt = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, tilt, start, end);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function glow(ctx, x, y, radius, rgb, opacity) {
  const light = ctx.createRadialGradient(x,y,0,x,y,radius);
  light.addColorStop(0, 'rgba(' + rgb + ',' + opacity + ')');
  light.addColorStop(.36, 'rgba(' + rgb + ',' + (opacity * .38) + ')');
  light.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = light;
  ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
}

function metal(ctx, bounds, colors) {
  const gradient = ctx.createLinearGradient(...bounds);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length-1), color));
  return gradient;
}

function mixPoint(a, b, fraction) {
  return [a[0] + (b[0]-a[0])*fraction, a[1] + (b[1]-a[1])*fraction];
}

// Traces and flying pulses sit behind the operator. Wider panels reveal more
// of the instrument, without making the portrait smaller.
function instrument(ctx, t, hostile, halfWidth) {
  const rgb = hostile ? RED : AMBER;
  const xmax = Math.min(halfWidth, 270);
  glow(ctx, 0, -4, 124, rgb, hostile ? .17 : .16);
  for (const side of [-1,1]) {
    ctx.save();
    ctx.scale(side,1);
    for (let i=0; i<5; i++) {
      const y = -53 + i*27;
      const points = [[70, y+6], [89+i*4, y+6], [102+i*4, y-7], [Math.max(xmax-8-i*3,134), y-7]];
      path(ctx, points, null, 'rgba('+rgb+',.22)', .62);
      const phase = ((t*(.65 + i*.06) + i*.7 + side + 3) % 3);
      const leg = Math.floor(phase);
      const dot = mixPoint(points[leg], points[leg+1], phase-leg);
      const tail = mixPoint(points[leg], points[leg+1], Math.max(0,phase-leg-.19));
      path(ctx,[tail,dot],null,'rgba('+rgb+',.88)',1.15);
      ctx.fillStyle = 'rgba('+rgb+',.8)';
      ctx.fillRect(dot[0]-1,dot[1]-1,2,2);
    }
    ctx.restore();
  }
}

// A signed minor radius preserves which side of the gimbal is nearer as
// it rotates. The light and its short tail follow the actual tilted track.
function gimbal(ctx, t, radius, index, front) {
  const wave = t*(.43+index*.08) + [.25,1.85,3.2][index];
  const minor = radius * (.22 + Math.abs(Math.sin(wave))*.54);
  const tilt = [-.5,.76,-.92][index] + .42*Math.sin(wave*.82);
  ctx.save();
  ctx.rotate(tilt);
  const start = front ? .15 : Math.PI+.15;
  const end = front ? Math.PI-.15 : TAU-.15;
  const track = front ? 'rgba(252,170,74,.65)' : 'rgba(248,151,51,.35)';
  arc(ctx,0,0,radius,minor,start,end,track,front ? 1.85 : 1.05);
  arc(ctx,0,0,radius-2.6,minor-1.5,start,end,front ? '#a65c24' : '#6b4328',.55);
  const phase = (wave*(index%2 ? -2.75 : 2.95) + index + TAU*100) % TAU;
  if ((phase < Math.PI) === front) {
    const x = radius*Math.cos(phase), y = minor*Math.sin(phase);
    arc(ctx,0,0,radius,minor,phase-.25,phase,'#ffe0a6',2);
    glow(ctx,x,y,8,AMBER,.94);
    path(ctx,[[x-2.8,y],[x,y-2.8],[x+2.8,y],[x,y+2.8]],'#fff0cc');
  }
  ctx.restore();
}

const facePoints = {
  crown:[0,-68,5], top:[15,-65,3], temple:[29,-50,4], side:[33,-28,-3],
  back:[26,-10,-8], hinge:[29,-4,0], jaw:[20,14,8], chin:[0,24,16],
  hair:[0,-59,18], browTop:[16,-47,22], brow:[23,-36,20], eyeOut:[22,-29,24],
  eyeIn:[7,-26,26], bridge:[0,-33,26], nose:[0,-9,38], nostril:[7,-10,29],
  cheek:[22,-15,22], hollow:[18,0,18], lip:[0,1,29], mouth:[9,0,25],
  under:[0,8,27], neck:[11,17,4], tendon:[12,35,9], collar:[29,41,8],
  acromion:[49,43,-4], deltoid:[64,59,-3], chest:[26,62,13], sternum:[0,64,22],
  throat:[0,33,19], nape:[15,12,-7]
};
const facets = [
  ['crown','top','hair'],['top','temple','browTop'],['top','browTop','hair'],
  ['hair','browTop','bridge'],['temple','side','brow'],['temple','brow','browTop'],
  ['browTop','brow','eyeOut'],['browTop','eyeOut','eyeIn'],['browTop','eyeIn','bridge'],
  ['side','back','hinge'],['side','hinge','cheek'],['side','cheek','brow'],
  ['brow','cheek','eyeOut'],['eyeOut','cheek','eyeIn'],['eyeIn','nostril','bridge'],
  ['bridge','nostril','nose'],['eyeIn','cheek','nostril'],['nostril','cheek','mouth'],
  ['nostril','mouth','lip'],['nose','nostril','lip'],['cheek','hollow','mouth'],
  ['cheek','hinge','hollow'],['hinge','jaw','hollow'],['mouth','hollow','under'],
  ['lip','mouth','under'],['under','hollow','chin'],['hollow','jaw','chin'],
  ['nape','neck','tendon'],['neck','chin','throat'],['neck','throat','tendon'],
  ['nape','tendon','acromion'],['tendon','collar','acromion'],['tendon','throat','collar'],
  ['throat','sternum','collar'],['collar','sternum','chest'],['collar','chest','acromion'],
  ['acromion','chest','deltoid']
];

function projectFace(point, side, angle, nod) {
  const [x,y,z] = point;
  const depth = z*Math.cos(angle)-side*x*Math.sin(angle);
  return [side*x*Math.cos(angle) + z*Math.sin(angle), y + depth*nod, depth];
}

function guardian(ctx,t,look) {
  const angle = -.47 + Math.sin(t*.57)*.32 + look.x*.24;
  const nod = -.10 + Math.sin(t*.84)*.045 + look.y*.085;
  const sweep = (t*23+34)%148-73;
  const layers = [];
  const faces = [];
  for (const side of [-1,1]) {
    const verts = {};
    for (const [key,point] of Object.entries(facePoints)) verts[key]=projectFace(point,side,angle,nod);
    faces.push(verts);
    for (const facet of facets) {
      const points = facet.map(key=>verts[key]);
      const [a,b,c] = points;
      const nx = (b[1]-a[1])*(c[2]-a[2]) - (b[2]-a[2])*(c[1]-a[1]);
      const ny = (b[2]-a[2])*(c[0]-a[0]) - (b[0]-a[0])*(c[2]-a[2]);
      const nz = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
      const light = Math.max(0,side*(-.51*nx-.66*ny+.54*nz)/(Math.hypot(nx,ny,nz)||1));
      const y=(a[1]+b[1]+c[1])/3;
      const shine = Math.max(0,1-Math.abs(sweep-y)/11)*.32;
      const k = Math.min(1,.13+light*.75+shine);
      layers.push({points:points.map(([u,v])=>[u,v]),z:(a[2]+b[2]+c[2])/3,k});
    }
  }
  layers.sort((a,b)=>a.z-b.z);
  for(const {points,k} of layers) {
    const r=Math.round(59+174*k), g=Math.round(37+118*k), b=Math.round(27+44*k);
    path(ctx,points,'rgb('+r+','+g+','+b+')','rgba(255,202,124,'+(.28+.42*k)+')',.57);
  }
  for (const v of faces) {
    const outer=v.eyeOut.slice(0,2), inner=v.eyeIn.slice(0,2);
    const middle=mixPoint(inner,outer,.57);
    path(ctx,[inner,[middle[0],middle[1]-1.65],outer,[middle[0],middle[1]+1.2]],'#fff1bd','#ffcc7a',.62);
    glow(ctx,...middle,6.5,AMBER,.58);
    for (const key of ['browTop','cheek','tendon','acromion']) {
      const [x,y] = v[key];
      ctx.fillStyle='#ffdfa2';
      ctx.fillRect(x-.7,y-.7,1.4,1.4);
    }
  }
}

function jarvis(ctx,t,look,close) {
  ctx.save();
  const rise=Math.sin(t*1.17)*2.8;
  ctx.translate(look.x*2,rise+look.y*1.2);
  if (!close) {
    // Segmented fixed bezel makes the changing axes of the rings legible.
    for(let i=0;i<72;i++) {
      const a=TAU*i/72;
      arc(ctx,0,-4,89,89,a,a+(i%6===0?.048:.020),'rgba(255,188,105,'+(i%6===0?.78:.34)+')',i%6===0?2.8:1);
    }
    for(let i=0;i<3;i++) gimbal(ctx,t,[84,77,69][i],i,false);
  }
  ctx.save();
  ctx.translate(0,close ? 6 : 0);
  guardian(ctx,t,look);
  ctx.restore();
  // Projector field is below the face and the primary ring sweeps the shoulders.
  if (!close) {
    for(let i=0;i<3;i++) {
      ctx.save();
      // The solid head occludes the near side of central gimbals at face level.
      ctx.beginPath();
      ctx.rect(-102,-100,204,200);
      ctx.ellipse(-6,-23,27,43,0,0,TAU,true);
      ctx.clip('evenodd');
      gimbal(ctx,t,[84,77,69][i],i,true);
      ctx.restore();
    }
    const scan = (t*27+20)%157-77;
    const extent=Math.sqrt(Math.max(0,80*80-scan*scan));
    const band=metal(ctx,[-extent,scan,extent,scan],['#ffbf6b00','#ffdf985e','#ffbf6b00']);
    path(ctx,[[-extent,scan],[extent,scan]],null,band,.85);
    const beam=metal(ctx,[0,40,0,100],['#ffae4d00','#ffa13620','#ffb55006']);
    path(ctx,[[-49,45],[49,45],[17,96],[-17,96]],beam);
    for(let i=0;i<3;i++) arc(ctx,0,93+i*3,27-i*4,4.4-i*.65,0,TAU,i===0?'#d59149':'#794724',1.15);
    glow(ctx,0,91,17,AMBER,.58);
  } else {
    const a=t*1.2;
    arc(ctx,0,-13,48,57,a,a+1.8,'#e8a754',1.25);
  }
  ctx.restore();
}

const armorColors = [
  ['#9d898b','#51545d','#292d38','#141721'],
  ['#c1b3aa','#807b7c','#41434b','#222631'],
  ['#665a65','#403a44','#25252e','#151923'],
  ['#a48682','#73565a','#413941','#24242e']
];
function armor(ctx, points, kind=0) {
  const x=points.map(p=>p[0]), y=points.map(p=>p[1]);
  const fill=metal(ctx,[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)],armorColors[kind]);
  path(ctx,points,fill,'#a397964f',.72);
  path(ctx,points.slice(0,2),null,'#f2dbbf80',.82);
}

const helmet = [
  [0,[[0,-69],[16,-76],[36,-66],[44,-50],[28,-43],[13,-54],[0,-48]]],
  [1,[[0,-67],[16,-72],[13,-55],[5,-35],[0,-25]]],
  [0,[[19,-70],[32,-61],[28,-45],[13,-27],[7,-31],[14,-53]]],
  [2,[[32,-61],[46,-44],[49,-23],[42,-17],[35,-34],[26,-42]]],
  [1,[[8,-31],[23,-45],[34,-40],[43,-24],[32,-27],[11,-14],[3,-15]]],
  [3,[[43,-26],[49,-23],[44,8],[28,35],[22,32],[33,2],[38,-8]]],
  [2,[[5,-15],[16,-18],[34,-28],[40,-25],[30,-13],[13,-5],[4,-7]]],
  [1,[[8,-3],[30,-12],[36,-18],[32,-1],[22,11],[19,21],[13,14],[18,1]]],
  [0,[[4,-5],[11,-4],[15,1],[9,11],[4,8]]],
  [2,[[8,11],[13,10],[23,21],[18,30],[10,25],[6,18]]],
  [1,[[23,18],[32,4],[29,25],[16,43],[4,51],[0,47],[10,35]]],
  [0,[[6,25],[12,28],[7,38],[2,43],[0,36]]]
];

function torso(ctx,t) {
  const piston=Math.sin(t*1.18)*2;
  for(const side of [-1,1]) {
    ctx.save();
    ctx.scale(side,1);
    armor(ctx,[[8,23],[26,19],[36,35],[32,50],[49,57],[40,75],[13,68],[0,57]],2);
    for(let i=0;i<4;i++) {
      const x=16+i*4;
      path(ctx,[[x,29+piston],[x+4,43],[x-3,60]],null,'#15151c',4.7);
      path(ctx,[[x,28+piston],[x+4,43],[x-3,59]],null,i%2?'#aaa3a2':'#665c63',1.5);
    }
    armor(ctx,[[0,60],[17,53],[34,45],[63,49],[87,65],[81,90],[46,99],[0,95]],2);
    armor(ctx,[[21,56],[41,45],[63,46],[87,58],[105,79],[76,73],[54,62],[34,67]],0);
    armor(ctx,[[38,57],[61,51],[82,62],[92,71],[65,63],[53,62]],1);
    armor(ctx,[[0,74],[22,65],[46,64],[66,72],[43,79],[19,79],[0,91]],0);
    armor(ctx,[[6,91],[25,81],[46,81],[61,76],[53,88],[25,99],[5,100]],2);
    path(ctx,[[16,70],[29,65],[41,65]],null,'#e4614a',1.3);
    path(ctx,[[55,53],[66,56],[75,61]],null,'#ff9a77',.9);
    ctx.restore();
  }
  const y=80+piston*.35;
  glow(ctx,0,y,19,RED,.55);
  path(ctx,[[-10,y-5],[0,y-3],[10,y-5],[4,y+2],[0,y+5],[-4,y+2]],'#ff6849','#ffbf99',.8);
}

function ultron(ctx,t,look,close) {
  const breath=Math.sin(t*1.18);
  if(!close) {
    for(let i=0;i<3;i++) {
      const a=t*(i%2?.26:-.32)+i*1.3;
      arc(ctx,0,-8,77+i*5,77+i*5,a,a+1.85,i%2?'#ff7b545e':'#a247414b',i%2?1.45:.65);
      arc(ctx,0,-8,77+i*5,77+i*5,a+Math.PI,a+Math.PI+1.85,'#c757454f',.65);
    }
  }
  ctx.save();
  ctx.translate(0,close?0:2+breath*1.15);
  torso(ctx,t);
  ctx.translate(look.x*4+Math.sin(t*.77)*3, Math.sin(t*.87)*1.6+look.y*2);
  ctx.rotate(Math.sin(t*.69)*.033+look.x*.033);
  const turn = Math.sin(t*.77)*.08+look.x*.09;
  const jaw = .9+Math.sin(t*1.22)*.85;
  const intensity=.66 + .28*Math.sin(t*2.5) + .055*Math.sin(t*8.3);
  for(const side of [-1,1]) {
    ctx.save();
    ctx.scale(side*(1+turn*side),1);
    armor(ctx,[[0,-69],[16,-76],[37,-67],[49,-43],[50,-17],[41,13],[28,34],[11,49],[0,53]],2);
    helmet.forEach(([kind,points],index)=>{
      ctx.save();
      if (index>=8) ctx.translate(jaw*.5,jaw);
      armor(ctx,points,kind);
      ctx.restore();
    });
    armor(ctx,[[46,-31],[53,-35],[50,-7],[43,8],[45,-13]],2);
    for(let i=0;i<4;i++) {
      path(ctx,[[3+i*2.4,11],[6+i*2.2,17+jaw],[8+i*1.7,24+jaw]],null,'#ae9893',.8);
    }
    const eyelid = Math.pow(Math.max(0,Math.cos(t*1.17+.8)),18)*2.1;
    glow(ctx,23,-17,14,RED,intensity);
    path(ctx,[[7,-11],[20,-16],[36,-25],[30,-16-eyelid],[14,-8-eyelid]],'#ff5538','#ffad80',1);
    path(ctx,[[12,-11],[21,-15],[31,-20]],null,'#fff0d4',1.35);
    path(ctx,[[19,-66],[13,-49],[8,-40]],null,'#ff8569',1.15);
    ctx.restore();
  }
  armor(ctx,[[0,-29],[5,-16],[4,0],[0,6],[-4,0],[-5,-16]],1);
  path(ctx,[[-8,27+jaw],[-4,24],[0,26],[4,24],[8,27+jaw],[0,30+jaw]],'#1a1720','#a07c78',.85);
  ctx.restore();
  if (!close) {
    for(let i=0;i<26;i++) {
      const p=(t*(.18+(i%4)*.045)+i*.618)%1;
      const side=i%2 ? 1 : -1;
      const x=side*(37+(i*31)%75+Math.sin(p*5+i)*13);
      const y=91-p*(130+i%5*11);
      ctx.globalAlpha=Math.sin(p*Math.PI)*.8;
      path(ctx,[[x,y+2+i%3],[x+side*.8,y]],null,i%4?'#f67149':'#ffcf91',i%3===0?1.35:.74);
    }
    ctx.globalAlpha=1;
  }
}

export function drawCore(canvas, mode) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const hostile = mode.startsWith('ultron');
  const compact = canvas.id === 'chat-core';
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const surface = canvas.parentElement || canvas;
  const look = {x:0,y:0};
  const target = {x:0,y:0};
  let w=0,h=0,density=1,frame=0,last=null,inView=true,closed=false;
  let time=0,arrival=0;

  function moves() {
    const preference=document.documentElement.dataset.motion;
    return preference === 'on' || (preference !== 'off' && !media.matches);
  }

  function paint() {
    if (!w || !h) return;
    ctx.setTransform(density,0,0,density,0,0);
    ctx.clearRect(0,0,w,h);
    ctx.lineCap='round';
    ctx.lineJoin='round';
    const close=compact && (w<140 || h<92);
    const width=close ? (hostile?110:100) : compact?203:225;
    const height=close ? (hostile?124:120) : compact?202:218;
    const scale=Math.min(w/width,h/height);
    ctx.translate(w*.5,h*(close ? (hostile?.6:.61) : .5));
    ctx.scale(scale,scale);
    if(!compact) instrument(ctx,time,hostile,w/(2*scale));
    if(hostile) ultron(ctx,time,look,close);
    else jarvis(ctx,time,look,close);
    if(arrival<.65 && moves() && !close) {
      const progress=arrival/.65;
      ctx.globalAlpha=Math.sin(progress*Math.PI)*.58;
      const radius=37+progress*76;
      arc(ctx,0,-3,radius,radius,0,TAU,hostile?'#ffa588':'#ffda99',1.2-progress*.7);
      ctx.globalAlpha=1;
    }
  }

  function resize() {
    w=canvas.clientWidth;
    h=canvas.clientHeight;
    density=Math.min(window.devicePixelRatio||1,2);
    const px=Math.round(w*density),py=Math.round(h*density);
    if(canvas.width!==px || canvas.height!==py) {
      canvas.width=px;
      canvas.height=py;
    }
    paint();
  }

  function animate(now) {
    frame=0;
    if(closed || document.hidden || !inView || !moves()) return;
    if(last===null || now-last>=1000/30-1) {
      const elapsed=last===null?0:Math.min(.12,(now-last)/1000);
      last=now;
      arrival+=elapsed;
      time+=elapsed*(canvas.dataset.active==='true'?1.55:1);
      const ease=1-Math.exp(-elapsed*6);
      look.x+=(target.x-look.x)*ease;
      look.y+=(target.y-look.y)*ease;
      paint();
    }
    frame=requestAnimationFrame(animate);
  }

  function schedule() {
    cancelAnimationFrame(frame);
    last=null;
    if(closed || !inView || document.hidden) return;
    if(moves()) frame=requestAnimationFrame(animate);
    else {
      look.x=look.y=0;
      paint();
    }
  }
  function pointer(event) {
    if(!moves() || event.pointerType==='touch') return;
    const rect=canvas.getBoundingClientRect();
    if(!rect.width || !rect.height) return;
    target.x=Math.max(-1,Math.min(1,(event.clientX-rect.left)/rect.width*2-1));
    target.y=Math.max(-1,Math.min(1,(event.clientY-rect.top)/rect.height*2-1));
  }
  function leave() {target.x=target.y=0;}
  const bounds=new ResizeObserver(resize);
  const visible=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;schedule();});
  const settings=new MutationObserver(schedule);
  bounds.observe(canvas);
  visible.observe(canvas);
  settings.observe(document.documentElement,{attributes:true,attributeFilter:['data-motion']});
  surface.addEventListener('pointermove',pointer,{passive:true});
  surface.addEventListener('pointerleave',leave);
  media.addEventListener('change',schedule);
  document.addEventListener('visibilitychange',schedule);
  resize();
  schedule();
  return () => {
    closed=true;
    cancelAnimationFrame(frame);
    bounds.disconnect();
    visible.disconnect();
    settings.disconnect();
    surface.removeEventListener('pointermove',pointer);
    surface.removeEventListener('pointerleave',leave);
    media.removeEventListener('change',schedule);
    document.removeEventListener('visibilitychange',schedule);
  };
}
