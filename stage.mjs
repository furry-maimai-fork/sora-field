// public/mods/builtin/sora-field/stage.mjs
// Sora 星河背景：GL_POINTS 星空，150 颗随时间漂移、闪烁的星点，配色跟随主题。
// 逐字移植自 Folia 社区版 src/components/visualizer/backgrounds/sora/SoraBackground.tsx：
// 那边唯一的依赖是 twgl.js —— 而它只用了 getContext / createProgramInfo /
// createBufferInfoFromArrays / setUniforms / drawBufferInfo 这一薄层，
// 这里用等价的裸 WebGL 调用替换（GLSL 逐字不动），模组因此零 vendor。
// useBlendedColors 的换歌混色依赖宿主 React 的交接进度，folium 拿不到 ——
// 落回 blendMs=0 的等价行为：主题一变立即换色（onChange 里更新 uniform）。

const PARTICLE_COUNT = 150;

const VERTEX_SHADER = `
attribute float a_index;
uniform vec2 u_resolution;
uniform float u_time;
varying float v_color_type;
varying float v_intensity_base;

float hash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main() {
  float seed = a_index * 123.456;
  
  float speed_rand = hash2(vec2(seed, 1.1));
  float size_rand = hash2(vec2(seed, 2.2));
  float y_rand = hash2(vec2(seed, 3.3));
  float x_rand = hash2(vec2(seed, 4.4));
  float blink_rand = hash2(vec2(seed, 5.5));
  float color_type_rand = hash2(vec2(seed, 6.6));

  float aspect = u_resolution.x / u_resolution.y;
  float speed = 0.008 + speed_rand * 0.024;
  float size = 0.0006 + 0.0032 * pow(size_rand, 3.8);
  
  float y = -0.45 + y_rand * 0.9;
  
  float margin = 0.05;
  float width = aspect + margin * 2.0;
  float x = fract(x_rand + u_time * speed);
  x = x * width - (aspect * 0.5 + margin);
  
  float wave = sin(u_time * 0.3 + y_rand * 6.283) * 0.005;
  
  float ndc_x = x / (aspect * 0.5);
  float ndc_y = (y + wave) / 0.5;
  
  gl_Position = vec4(ndc_x, ndc_y, 0.0, 1.0);
  
  // Point size in pixels. 
  float pointSize = size * u_resolution.y * 3.5;
  gl_PointSize = max(2.0, pointSize);
  
  float blink = 0.3 + 0.7 * sin(u_time * (1.0 + blink_rand * 2.5) + x_rand * 6.283);
  v_intensity_base = blink;
  v_color_type = color_type_rand;
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform vec3 u_particle_color;
uniform vec3 u_particle_accent_color;

varying float v_color_type;
varying float v_intensity_base;

void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float dist = length(pc);
  
  float alpha = smoothstep(0.5, 0.1, dist) * v_intensity_base;
  if (alpha < 0.01) discard;
  
  vec3 baseColor = v_color_type > 0.90 ? u_particle_accent_color : u_particle_color;
  
  // Pre-multiplied alpha blending
  gl_FragColor = vec4(baseColor * alpha, alpha);
}
`;

/** 颜色的 RGB 通道；认不得的输入（不是 hex 也不是 rgb()）退回 null。 */
const parseColorChannels = (color) => {
    const normalized = typeof color === 'string' ? color.trim() : '';
    if (!normalized) return null;
    if (normalized.startsWith('#')) {
        const hex = normalized.slice(1);
        const parse = (value) => Number.parseInt(value, 16);
        if (/^[0-9a-fA-F]{3}$/.test(hex)) {
            return { r: parse(hex[0] + hex[0]), g: parse(hex[1] + hex[1]), b: parse(hex[2] + hex[2]) };
        }
        if (/^[0-9a-fA-F]{6}$/.test(hex)) {
            return { r: parse(hex.slice(0, 2)), g: parse(hex.slice(2, 4)), b: parse(hex.slice(4, 6)) };
        }
        return null;
    }
    const rgbMatch = normalized.match(/^rgba?\(([^)]+)\)$/);
    if (rgbMatch) {
        const [r, g, b] = rgbMatch[1].split(',').slice(0, 3).map((part) => Number.parseFloat(part.trim()));
        if ([r, g, b].every(Number.isFinite)) return { r, g, b };
    }
    return null;
};

/** twgl.resizeCanvasToDisplaySize 的等价：CSS 尺寸 × 像素比，变了才写。 */
const resizeCanvasToDisplaySize = (canvas) => {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
};

const compile = (gl, type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('[Sora] shader compile error:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }
    return shader;
};

/**
 * @param {HTMLElement} container
 * @param {import('../../../mods/folium').FoliumBackgroundContext} ctx
 */
export const mountSora = (container, ctx) => {
    /* 外层底色与 Folia 社区版的 entry 一致：白天白、夜里黑；blank=true 时只留这块底色。 */
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;inset:0;';
    container.appendChild(host);

    let canvas = null;
    let gl = null;
    let program = null;
    let indexBuffer = null;
    let aIndex = -1;
    let uResolution = null;
    let uTime = null;
    let uParticleColor = null;
    let uParticleAccentColor = null;

    /** 帧内读到的最新输入（onChange 刷新；uniform 渲染时才取）。 */
    let particleColor = [1, 1, 1];
    let particleAccentColor = [1, 1, 1];
    let bgColor = [0, 0, 0];
    let timeSeconds = 0;
    let lastTimestamp = null;
    /** 暂停时只画「脏了」的那一帧（输入或尺寸变了），与 Folia 社区版的 invalidate 一致。 */
    let dirty = true;

    const syncInputs = () => {
        const theme = ctx.getTheme();
        const isDaylight = theme.isDaylight === true;
        const primaryChannels = parseColorChannels(theme.primaryColor)
            || (isDaylight ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 });
        particleColor = [primaryChannels.r / 255, primaryChannels.g / 255, primaryChannels.b / 255];
        const accentChannels = parseColorChannels(theme.accentColor) || primaryChannels;
        particleAccentColor = [accentChannels.r / 255, accentChannels.g / 255, accentChannels.b / 255];
        bgColor = isDaylight ? [1.0, 1.0, 1.0] : [0.0, 0.0, 0.0];
        host.style.background = isDaylight ? '#ffffff' : '#000000';
        dirty = true;
    };

    const render = (now) => {
        if (!gl || !program || !canvas) return;
        if (!ctx.isPaused() && lastTimestamp !== null) {
            timeSeconds += (now - lastTimestamp) / 1000;
        }
        lastTimestamp = ctx.isPaused() ? null : now;

        resizeCanvasToDisplaySize(canvas);
        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

        gl.clearColor(bgColor[0], bgColor[1], bgColor[2], 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, indexBuffer);
        gl.enableVertexAttribArray(aIndex);
        gl.vertexAttribPointer(aIndex, 1, gl.FLOAT, false, 0, 0);
        gl.uniform2f(uResolution, gl.canvas.width, gl.canvas.height);
        gl.uniform1f(uTime, timeSeconds);
        gl.uniform3fv(uParticleColor, particleColor);
        gl.uniform3fv(uParticleAccentColor, particleAccentColor);

        gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);
        dirty = false;
    };

    const setup = () => {
        syncInputs();
        /* blank：纯底色，不挂 canvas（社区版 的 entry 同样不渲染这个组件）。 */
        if (ctx.getSettings().blank === true) return;
        canvas = document.createElement('canvas');
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;will-change:transform;transform:translateZ(0);';
        host.appendChild(canvas);
        gl = canvas.getContext('webgl', { alpha: false, depth: false, antialias: false });
        if (!gl) return;

        const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        if (!vs || !fs) return;
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('[Sora] program link error:', gl.getProgramInfoLog(program));
            gl.deleteProgram(program);
            program = null;
            return;
        }

        const indices = new Float32Array(PARTICLE_COUNT);
        for (let i = 0; i < PARTICLE_COUNT; i++) indices[i] = i;
        indexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, indexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, indices, gl.STATIC_DRAW);

        aIndex = gl.getAttribLocation(program, 'a_index');
        uResolution = gl.getUniformLocation(program, 'u_resolution');
        uTime = gl.getUniformLocation(program, 'u_time');
        uParticleColor = gl.getUniformLocation(program, 'u_particle_color');
        uParticleAccentColor = gl.getUniformLocation(program, 'u_particle_accent_color');
        dirty = true;
    };

    const teardown = () => {
        if (gl) {
            if (program) gl.deleteProgram(program);
            if (indexBuffer) gl.deleteBuffer(indexBuffer);
        }
        gl = null;
        program = null;
        indexBuffer = null;
        canvas?.remove();
        canvas = null;
    };

    setup();

    ctx.onChange(() => {
        const hadCanvas = canvas !== null;
        syncInputs();
        /* blank 开关变了要装/拆 canvas。 */
        const wantCanvas = ctx.getSettings().blank !== true;
        if (wantCanvas && !hadCanvas) setup();
        else if (!wantCanvas && hadCanvas) teardown();
        dirty = true;
        if (ctx.staticMode || ctx.isPaused()) render(performance.now());
    });
    ctx.onResize(() => {
        dirty = true;
        if (ctx.staticMode || ctx.isPaused()) render(performance.now());
    });

    if (ctx.staticMode) {
        // 静态预览：画一帧就收工。
        render(performance.now());
    } else {
        ctx.onFrame((timestamp) => {
            if (ctx.isPaused() && !dirty) return;
            render(timestamp);
        });
    }

    return () => {
        teardown();
        host.remove();
    };
};
