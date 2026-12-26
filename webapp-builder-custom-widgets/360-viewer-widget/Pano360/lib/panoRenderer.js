/**
 * Draws an equirectangular panorama on a canvas with WebGL, as seen from the inside of a sphere
 * (ported from the Experience Builder 360 viewer's pano-renderer.ts). One full-screen quad; the fragment
 * shader turns each pixel into a view direction and looks the panorama up there (the same math as
 * viewMath.screenToDirection + directionToUv). No library, nothing loaded from a CDN.
 */
define(['./viewMath'], function (viewMath) {
  'use strict';

  var VERTEX =
    'attribute vec2 aPos;\n' +
    'varying vec2 vPos;\n' +
    'void main() {\n' +
    '  vPos = aPos;\n' +
    '  gl_Position = vec4(aPos, 0.0, 1.0);\n' +
    '}\n';

  var FRAGMENT =
    '#ifdef GL_FRAGMENT_PRECISION_HIGH\n' +
    'precision highp float;\n' +
    '#else\n' +
    'precision mediump float;\n' +
    '#endif\n' +
    'varying vec2 vPos;\n' +
    'uniform sampler2D uTex;\n' +
    'uniform float uYaw;\n' +
    'uniform float uPitch;\n' +
    'uniform float uTanHalf;\n' +
    'uniform float uAspect;\n' +
    'uniform vec4 uCrop;\n' +
    'uniform vec3 uBackground;\n' +
    'const float PI = 3.141592653589793;\n' +
    'void main() {\n' +
    '  vec3 d = normalize(vec3(vPos.x * uTanHalf * uAspect, vPos.y * uTanHalf, 1.0));\n' +
    '  float cp = cos(uPitch);\n' +
    '  float sp = sin(uPitch);\n' +
    '  d = vec3(d.x, d.y * cp + d.z * sp, -d.y * sp + d.z * cp);\n' +
    '  float cy = cos(uYaw);\n' +
    '  float sy = sin(uYaw);\n' +
    '  d = vec3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy);\n' +
    '  float u = 0.5 + atan(d.x, d.z) / (2.0 * PI);\n' +
    '  float v = 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI;\n' +
    '  float du = fract(u - uCrop.x);\n' +
    '  float dv = v - uCrop.y;\n' +
    '  if (du > uCrop.z || dv < 0.0 || dv > uCrop.w) {\n' +
    '    gl_FragColor = vec4(uBackground, 1.0);\n' +
    '    return;\n' +
    '  }\n' +
    '  gl_FragColor = texture2D(uTex, vec2(du / uCrop.z, dv / uCrop.w));\n' +
    '}\n';

  function PanoRenderer (canvas) {
    var self = this;
    this.canvas = canvas;
    this.gl = null;
    this.program = null;
    this.buffer = null;
    this.texture = null;
    this.uniforms = {};
    this.source = null;
    this.crop = viewMath.FULL_CROP;
    this.lost = false;
    this.onContextRestored = null;
    this._onLost = function (e) { e.preventDefault(); self.lost = true; };
    this._onRestored = function () {
      self.lost = false;
      self._init();
      if (self.source) { self._upload(self.source); }
      if (self.onContextRestored) { self.onContextRestored(); }
    };
    canvas.addEventListener('webglcontextlost', this._onLost, false);
    canvas.addEventListener('webglcontextrestored', this._onRestored, false);
    this._init();
  }

  PanoRenderer.prototype.maxTextureSize = function () {
    if (!this.gl) { return 4096; }
    return Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE)) || 4096;
  };

  PanoRenderer.prototype.hasImage = function () { return !!this.source; };

  PanoRenderer.prototype._init = function () {
    var opts = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
    var gl = this.canvas.getContext('webgl', opts) || this.canvas.getContext('experimental-webgl', opts);
    if (!gl) { throw new Error('webgl-unavailable'); }
    this.gl = gl;
    var vs = this._compile(gl.VERTEX_SHADER, VERTEX);
    var fs = this._compile(gl.FRAGMENT_SHADER, FRAGMENT);
    var program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('webgl-link: ' + (gl.getProgramInfoLog(program) || ''));
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
    gl.useProgram(program);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var names = ['uTex', 'uYaw', 'uPitch', 'uTanHalf', 'uAspect', 'uCrop', 'uBackground'];
    for (var i = 0; i < names.length; i++) { this.uniforms[names[i]] = gl.getUniformLocation(program, names[i]); }
    gl.uniform1i(this.uniforms.uTex, 0);
    this.texture = null;
  };

  PanoRenderer.prototype._compile = function (type, src) {
    var gl = this.gl;
    var shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(shader) || '';
      gl.deleteShader(shader);
      throw new Error('webgl-compile: ' + log);
    }
    return shader;
  };

  PanoRenderer.prototype._upload = function (source) {
    var gl = this.gl;
    if (!gl || this.lost) { return; }
    if (!this.texture) { this.texture = gl.createTexture(); }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    // Panoramas are rarely power-of-two sized, so no mipmaps and no repeat (WebGL 1 rules).
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    var err = gl.getError();
    if (err !== gl.NO_ERROR && err !== gl.CONTEXT_LOST_WEBGL) { throw new Error('webgl-texture: ' + err); }
  };

  /** Shows an image (img, canvas or ImageData). crop says which part of the sphere it covers. */
  PanoRenderer.prototype.setImage = function (source, crop) {
    this.source = source;
    var c = crop || viewMath.FULL_CROP;
    this.crop = { left: c.left, top: c.top, width: c.width, height: c.height };
    this._upload(source);
  };

  PanoRenderer.prototype.clearImage = function () {
    this.source = null;
    if (this.gl && this.texture) { this.gl.deleteTexture(this.texture); }
    this.texture = null;
  };

  PanoRenderer.prototype._resize = function () {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cssW = Math.max(1, this.canvas.clientWidth);
    var cssH = Math.max(1, this.canvas.clientHeight);
    var w = Math.round(cssW * dpr);
    var h = Math.round(cssH * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return cssW / cssH;
  };

  PanoRenderer.prototype.render = function (view, background) {
    var gl = this.gl;
    var bg = background || [0.13, 0.13, 0.13];
    if (!gl || this.lost || !this.program) { return; }
    var aspect = this._resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (!this.source || !this.texture) {
      gl.clearColor(bg[0], bg[1], bg[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1f(this.uniforms.uYaw, view.yaw * Math.PI / 180);
    gl.uniform1f(this.uniforms.uPitch, view.pitch * Math.PI / 180);
    gl.uniform1f(this.uniforms.uTanHalf, Math.tan(view.fov * Math.PI / 360));
    gl.uniform1f(this.uniforms.uAspect, aspect);
    gl.uniform4f(this.uniforms.uCrop, this.crop.left, this.crop.top, this.crop.width, this.crop.height);
    gl.uniform3f(this.uniforms.uBackground, bg[0], bg[1], bg[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };

  PanoRenderer.prototype.destroy = function () {
    this.canvas.removeEventListener('webglcontextlost', this._onLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored, false);
    var gl = this.gl;
    if (gl && !this.lost) {
      if (this.texture) { gl.deleteTexture(this.texture); }
      if (this.buffer) { gl.deleteBuffer(this.buffer); }
      if (this.program) { gl.deleteProgram(this.program); }
    }
    this.texture = null;
    this.buffer = null;
    this.program = null;
    this.source = null;
    this.gl = null;
  };

  return PanoRenderer;
});
