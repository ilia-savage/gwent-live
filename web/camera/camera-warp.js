(function(root){
'use strict';
// Normalized, column-major homography for WebGL; same mapping as Geometry.transform.
function matrix(points){
  if(!root.GwentGeometry.validCorners(points,true))throw new Error(globalThis.GwentLocale?.serverError('Invalid corners') ?? 'Invalid corners');
  const [a,b,c,d]=points,x1=b.x-c.x,x2=d.x-c.x,x3=a.x-b.x+c.x-d.x,y1=b.y-c.y,y2=d.y-c.y,y3=a.y-b.y+c.y-d.y,det=x1*y2-x2*y1;
  const g=Math.abs(det)<1e-12?0:(x3*y2-x2*y3)/det,h=Math.abs(det)<1e-12?0:(x1*y3-x3*y1)/det;
  return new Float32Array([b.x-a.x+g*b.x,b.y-a.y+g*b.y,g,d.x-a.x+h*d.x,d.y-a.y+h*d.y,h,a.x,a.y,1]);
}
function create(width,height){
  if(!root.document)return null;
  let gl,canvas;
  try{
    canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});
    if(!gl||!gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT).precision)return null;
    function shader(type,source){const value=gl.createShader(type);gl.shaderSource(value,source);gl.compileShader(value);if(!gl.getShaderParameter(value,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(value));return value;}
    const vertex=shader(gl.VERTEX_SHADER,'attribute vec2 position; varying vec2 uv; void main(){uv=(position+1.0)*0.5;gl_Position=vec4(position,0.,1.);}');
    const fragment=shader(gl.FRAGMENT_SHADER,'precision highp float; varying vec2 uv; uniform sampler2D image; uniform mat3 warp; void main(){vec3 p=warp*vec3(uv.x,1.-uv.y,1.);vec2 q=p.xy/p.z;if(abs(p.z)<0.00001||q.x<0.||q.x>1.||q.y<0.||q.y>1.)gl_FragColor=vec4(0.1294,0.0588,0.0471,1.);else gl_FragColor=texture2D(image,q);}');
    const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);gl.disable(gl.DITHER);
    const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const attribute=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(attribute);gl.vertexAttribPointer(attribute,2,gl.FLOAT,false,0,0);
    const texture=gl.createTexture();gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
    for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
    for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
    gl.uniform1i(gl.getUniformLocation(program,'image'),0);const warp=gl.getUniformLocation(program,'warp');
    let lost=false;canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true;});
    return {backend:'webgl',canvas,render(source,corners,w=width,h=height){
      if(lost||gl.isContextLost())return null;
      try{if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;gl.viewport(0,0,w,h);gl.uniformMatrix3fv(warp,false,matrix(corners));gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);return canvas;}
      catch{lost=true;return null;}
    }};
  }catch{gl?.getExtension('WEBGL_lose_context')?.loseContext();return null;}
}
const api={matrix,create};root.GwentCameraWarp=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
