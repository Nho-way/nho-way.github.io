const canvas = document.getElementById('starCanvas');
let gl = canvas.getContext('webgl2');
const isWebGL2 = !!gl;
if (!isWebGL2) gl = canvas.getContext('webgl');

if (!gl) {
    console.error('WebGL not supported');
}

// ── Tuning constants ──────────────────────────────────────────────────
const CONFIG = {
    // Background shader
    speed:              0.02,
    maxPixels:          1920 * 1080,

    // Animation timing (seconds)
    introDuration:      3.5,
    cycleDuration:      8,
    nameEntranceDuration: 3.5,
    twinkleDelay:       1.0,
    twinkleFadeIn:      1.5,

    // Name animation ratios
    nameIntroRatio:          0.85,  // name reaches focus before intro ends
    nameCompletionThreshold: 0.92,  // progress at which name is treated as fully in

    // Star generation
    starSampleStep:   2,
    starDensity:      0.72,   // fraction of text pixels kept as stars
    starSizeMin:      0.5,
    starSizeMax:      2.0,
    starDepthMin:     0.6,
    starDepthMax:     1.4,
    twinkleSpeedMin:  0.8,
    twinkleSpeedMax:  3.2,
    starJitterScale:  1.2,

    // Font sizing
    fontSizeDivisor:      7,
    fontSizeMax:          180,
    contentMaxWidth:      1200,
    contentPadding:       60,
};

// ── WebGL2 / WebGL1 adapters ──────────────────────────────────────────

function adaptShader(isFragment, source) {
    if (!isWebGL2) return source;
    let src = '#version 300 es\n';
    if (isFragment) {
        src += source
            .replace('precision mediump float;', 'precision mediump float;\nout vec4 fragColor;')
            .replace(/\bvarying\b/g, 'in')
            .replace(/\bgl_FragColor\b/g, 'fragColor');
    } else {
        src += source
            .replace(/\battribute\b/g, 'in')
            .replace(/\bvarying\b/g, 'out');
    }
    return src;
}

function vertexAttribDivisor(index, divisor) {
    if (isWebGL2) gl.vertexAttribDivisor(index, divisor);
    else instancedExt.vertexAttribDivisorANGLE(index, divisor);
}

function drawArraysInstanced(mode, first, count, primcount) {
    if (isWebGL2) gl.drawArraysInstanced(mode, first, count, primcount);
    else instancedExt.drawArraysInstancedANGLE(mode, first, count, primcount);
}

// ── Shaders ───────────────────────────────────────────────────────────

const vertexShaderSource = `
    attribute vec4 a_position;
    void main() {
        gl_Position = a_position;
    }
`;

const fragmentShaderSource = `
    precision mediump float;
    uniform vec2 iResolution;
    uniform float iTime;
    uniform float iSpeed;

    #define iterations 17
    #define formuparam 0.53
    #define volsteps 20
    #define stepsize 0.1
    #define zoom 0.800
    #define tile 0.850
    #define brightness 0.0015
    #define darkmatter 0.300
    #define distfading 0.730
    #define saturation 0.850

    void main() {
        vec2 fragCoord = gl_FragCoord.xy;
        vec2 uv = fragCoord.xy / iResolution.xy - 0.5;
        uv.y *= iResolution.y / iResolution.x;
        vec3 dir = vec3(uv * zoom, 1.0);
        float time = iTime * iSpeed + 0.25;

        float a1 = 0.5;
        float a2 = 0.8;
        mat2 rot1 = mat2(cos(a1), sin(a1), -sin(a1), cos(a1));
        mat2 rot2 = mat2(cos(a2), sin(a2), -sin(a2), cos(a2));
        dir.xz *= rot1;
        dir.xy *= rot2;
        vec3 from = vec3(1.0, 0.5, 0.5);
        from += vec3(time * 2.0, time, -2.0);
        from.xz *= rot1;
        from.xy *= rot2;

        float s = 0.1, fade = 1.0;
        vec3 v = vec3(0.0);
        for (int r = 0; r < volsteps; r++) {
            vec3 p = from + s * dir * 0.5;
            p = abs(vec3(tile) - mod(p, vec3(tile * 2.0)));
            float pa, a = pa = 0.0;
            for (int i = 0; i < iterations; i++) {
                p = abs(p) / dot(p, p) - formuparam;
                a += abs(length(p) - pa);
                pa = length(p);
            }
            float dm = max(0.0, darkmatter - a * a * 0.001);
            a *= a * a;
            if (r > 6) fade *= 1.0 - dm;
            v += fade;
            v += vec3(s, s * s, s * s * s * s) * a * brightness * fade;
            fade *= distfading;
            s += stepsize;
        }
        v = mix(vec3(length(v)), v, saturation);
        gl_FragColor = vec4(v * 0.01, 1.0);
    }
`;

const starVertexShaderSource = `
    attribute vec2 a_quadPos;       // Quad vertex (-1 to 1)
    attribute vec2 a_starPos;       // Instance: star base position
    attribute float a_size;         // Instance: star size
    attribute float a_depth;        // Instance: parallax depth
    attribute vec3 a_color;         // Instance: star color (RGB)
    attribute float a_twinklePhase; // Instance: twinkle phase offset
    attribute float a_twinkleSpeed; // Instance: twinkle speed

    uniform vec2 u_resolution;
    uniform vec2 u_parallaxOffset;  // x,y offset based on animation
    uniform float u_time;           // For twinkling
    uniform float u_twinkleIntensity; // 0-1, fades in twinkling

    varying vec3 v_color;
    varying vec2 v_uv;
    varying float v_alpha;

    void main() {
        // Parallax: offset based on depth
        vec2 offset = u_parallaxOffset * a_depth;
        vec2 pos = a_starPos + offset;

        // Twinkle effect
        float twinkle = sin(u_time * a_twinkleSpeed + a_twinklePhase);
        float dip = max(0.0, -twinkle);
        float twinkleAlpha = mix(0.9, 0.9 - dip * dip * 0.58, u_twinkleIntensity);
        float twinkleSize = a_size * mix(1.0, 1.0 - dip * 0.12, u_twinkleIntensity);

        // Scale quad by star size (glow radius), position at star location
        vec2 screenPos = pos + (a_quadPos * twinkleSize * 2.5);

        // Convert to clip space (-1 to 1)
        vec2 clipSpace = (screenPos / u_resolution) * 2.0 - 1.0;
        clipSpace.y *= -1.0; // Flip Y

        gl_Position = vec4(clipSpace, 0.0, 1.0);
        v_color = a_color;
        v_uv = a_quadPos; // -1 to 1, used for glow falloff
        v_alpha = twinkleAlpha;
    }
`;

const starFragmentShaderSource = `
    precision mediump float;

    varying vec3 v_color;
    varying vec2 v_uv;
    varying float v_alpha;

    void main() {
        float dist = length(v_uv);

        // Discard pixels outside circle
        if (dist > 1.0) discard;

        float glow;
        if (dist < 0.35) {
            glow = mix(0.7, 0.08, dist / 0.35);
        } else {
            glow = mix(0.08, 0.0, (dist - 0.35) / 0.65);
        }

        float coreThreshold = 0.22;
        float core = 1.0 - smoothstep(0.0, coreThreshold, dist);

        // Approximate brightening for the star core
        vec3 coreColor = min(v_color + vec3(0.2), vec3(1.0));

        vec3 finalColor = mix(v_color, coreColor, core);
        float alpha = glow * v_alpha + core * 0.9 * v_alpha;

        gl_FragColor = vec4(finalColor, alpha);
    }
`;

// ── WebGL program setup ───────────────────────────────────────────────

function createShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('Shader compile error:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

const vertexShader = createShader(gl, gl.VERTEX_SHADER, adaptShader(false, vertexShaderSource));
const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, adaptShader(true, fragmentShaderSource));

const program = gl.createProgram();
gl.attachShader(program, vertexShader);
gl.attachShader(program, fragmentShader);
gl.linkProgram(program);

if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(program));
}

const positionAttributeLocation = gl.getAttribLocation(program, 'a_position');
const resolutionLocation = gl.getUniformLocation(program, 'iResolution');
const timeLocation = gl.getUniformLocation(program, 'iTime');
const speedLocation = gl.getUniformLocation(program, 'iSpeed');

const positionBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1,  1, -1, -1,  1,
    -1,  1,  1, -1,  1,  1,
]), gl.STATIC_DRAW);

// ── Star instanced rendering setup ────────────────────────────────────

const starVertexShader = createShader(gl, gl.VERTEX_SHADER, adaptShader(false, starVertexShaderSource));
const starFragmentShader = createShader(gl, gl.FRAGMENT_SHADER, adaptShader(true, starFragmentShaderSource));

const starProgram = gl.createProgram();
gl.attachShader(starProgram, starVertexShader);
gl.attachShader(starProgram, starFragmentShader);
gl.linkProgram(starProgram);

if (!gl.getProgramParameter(starProgram, gl.LINK_STATUS)) {
    console.error('Star program link error:', gl.getProgramInfoLog(starProgram));
}

let instancedExt = null;
if (!isWebGL2) {
    instancedExt = gl.getExtension('ANGLE_instanced_arrays');
    if (!instancedExt) console.error('ANGLE_instanced_arrays not supported');
}

const starAttribs = {
    quadPos:      gl.getAttribLocation(starProgram, 'a_quadPos'),
    starPos:      gl.getAttribLocation(starProgram, 'a_starPos'),
    size:         gl.getAttribLocation(starProgram, 'a_size'),
    depth:        gl.getAttribLocation(starProgram, 'a_depth'),
    color:        gl.getAttribLocation(starProgram, 'a_color'),
    twinklePhase: gl.getAttribLocation(starProgram, 'a_twinklePhase'),
    twinkleSpeed: gl.getAttribLocation(starProgram, 'a_twinkleSpeed'),
};

const starUniforms = {
    resolution:       gl.getUniformLocation(starProgram, 'u_resolution'),
    parallaxOffset:   gl.getUniformLocation(starProgram, 'u_parallaxOffset'),
    time:             gl.getUniformLocation(starProgram, 'u_time'),
    twinkleIntensity: gl.getUniformLocation(starProgram, 'u_twinkleIntensity'),
};

const starQuadBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, starQuadBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1,  1, -1,  -1, 1,
    -1,  1,  1, -1,   1, 1,
]), gl.STATIC_DRAW);

const starBuffers = {
    position:     gl.createBuffer(),
    size:         gl.createBuffer(),
    depth:        gl.createBuffer(),
    color:        gl.createBuffer(),
    twinklePhase: gl.createBuffer(),
    twinkleSpeed: gl.createBuffer(),
};

let starCount = 0;

// ── Animation state ───────────────────────────────────────────────────

let animationTime = 0;
let lastFrameTime = null;

let isIntroPlaying = true;
let isPlaying = false;
let introStartTime = null;

let elapsedPlayTime = 0;
let playSegmentStartTime = null;
let cycleStartAnimationTime = 0;

let nameAnimationTime = 0;
let nameAnimationStartTime = null;
let isNameAnimatingIn = true;
let isNameAnimatingOut = false;

let focusStartTime = null;

// ── Controls ──────────────────────────────────────────────────────────

const loopButton = document.getElementById('loopButton');

loopButton.addEventListener('click', () => {
    if (isIntroPlaying || isNameAnimatingIn || isNameAnimatingOut || isPlaying) return;
    isNameAnimatingOut = true;
    nameAnimationStartTime = null;
    isPlaying = true;
    loopButton.classList.add('disabled');
    lastFrameTime = null;
    playSegmentStartTime = null;
    elapsedPlayTime = 0;
});

// ── Resize ────────────────────────────────────────────────────────────

function resize() {
    const container = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const displayWidth = container.offsetWidth;
    const displayHeight = container.offsetHeight;
    const physWidth = Math.floor(displayWidth * dpr);
    const physHeight = Math.floor(displayHeight * dpr);
    const pixels = physWidth * physHeight;
    const scale = pixels > CONFIG.maxPixels ? Math.sqrt(CONFIG.maxPixels / pixels) : 1;

    canvas.width = Math.floor(physWidth * scale);
    canvas.height = Math.floor(physHeight * scale);
    gl.viewport(0, 0, canvas.width, canvas.height);

    generateNameStars();
}

// ── Helpers ───────────────────────────────────────────────────────────

function hslToRgb(h, s, l) {
    s /= 100;
    l /= 100;
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)];
}

function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
}

// f(t) = t + t² - t³  →  f'(0)=1 (matches linear), f'(1)=0 (smooth stop)
function easeOutSmooth(t) {
    return t + t * t - t * t * t;
}

// ── Star generation ───────────────────────────────────────────────────

function generateNameStars() {
    const text = 'NICHOLAS HO';
    const container = canvas.parentElement;
    const displayWidth = container.offsetWidth;
    const displayHeight = container.offsetHeight;

    const offscreen = document.createElement('canvas');
    const offCtx = offscreen.getContext('2d');
    offscreen.width = displayWidth;
    offscreen.height = displayHeight;

    // Match CSS content-box layout: max-width applies to content, padding is added on top
    const isMobile = displayWidth <= 789;
    const padding = isMobile ? 5 : CONFIG.contentPadding;
    const totalElementWidth = Math.min(CONFIG.contentMaxWidth + padding * 2, displayWidth);
    const containerLeft = Math.max(0, (displayWidth - totalElementWidth) / 2);
    const textX = containerLeft + padding;
    const availableWidth = totalElementWidth - padding * 2;

    let fontSize = Math.min(displayWidth / CONFIG.fontSizeDivisor, CONFIG.fontSizeMax);
    offCtx.font = `bold ${fontSize}px Arial`;
    const textWidth = offCtx.measureText(text).width;
    if (textWidth > availableWidth) {
        fontSize *= availableWidth / textWidth;
        offCtx.font = `bold ${fontSize}px Arial`;
    }

    offCtx.textAlign = 'left';
    offCtx.textBaseline = 'middle';
    offCtx.fillStyle = 'white';
    offCtx.fillText(text, textX, displayHeight / 2);

    const imageData = offCtx.getImageData(0, 0, displayWidth, displayHeight);
    const data = imageData.data;

    const starColor = hslToRgb(0, 0, 78);

    const positions = [], sizes = [], depths = [], colors = [];
    const twinklePhases = [], twinkleSpeeds = [];

    for (let y = 0; y < displayHeight; y += CONFIG.starSampleStep) {
        for (let x = 0; x < displayWidth; x += CONFIG.starSampleStep) {
            const i = (y * displayWidth + x) * 4;
            if (data[i + 3] > 128) {
                if (Math.random() > CONFIG.starDensity) continue;

                const jitterX = (Math.random() - 0.5) * CONFIG.starSampleStep * CONFIG.starJitterScale;
                const jitterY = (Math.random() - 0.5) * CONFIG.starSampleStep * CONFIG.starJitterScale;

                positions.push(x + jitterX, y + jitterY);
                const sizeMin = isMobile ? 0.7 : CONFIG.starSizeMin;
                const sizeMax = isMobile ? 2.2 : CONFIG.starSizeMax;
                sizes.push(Math.random() * (sizeMax - sizeMin) + sizeMin);
                depths.push(Math.random() * (CONFIG.starDepthMax - CONFIG.starDepthMin) + CONFIG.starDepthMin);
                colors.push(starColor[0], starColor[1], starColor[2]);
                twinklePhases.push(Math.random() * Math.PI * 2);
                twinkleSpeeds.push(Math.random() * (CONFIG.twinkleSpeedMax - CONFIG.twinkleSpeedMin) + CONFIG.twinkleSpeedMin);
            }
        }
    }

    starCount = positions.length / 2;

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.position);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.size);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(sizes), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.depth);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(depths), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.color);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(colors), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.twinklePhase);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(twinklePhases), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.twinkleSpeed);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(twinkleSpeeds), gl.STATIC_DRAW);
}

// ── Draw ──────────────────────────────────────────────────────────────

function drawStarsWebGL(time) {
    if (starCount === 0) return;

    const timeDiff = nameAnimationTime - CONFIG.nameEntranceDuration;
    const displayWidth = canvas.clientWidth;
    const displayHeight = canvas.clientHeight;
    const baseMove = Math.max(displayWidth, displayHeight);
    const moveX = -timeDiff * (baseMove / CONFIG.nameEntranceDuration);
    const moveY =  timeDiff * (baseMove / CONFIG.nameEntranceDuration) * 0.6;

    const isFocused = !isIntroPlaying && !isPlaying && !isNameAnimatingIn && !isNameAnimatingOut;
    if (isFocused) {
        if (focusStartTime === null) focusStartTime = time;
    } else {
        focusStartTime = null;
    }

    let twinkleIntensity = 0;
    if (isFocused && focusStartTime !== null) {
        const timeSinceFocus = time - focusStartTime;
        if (timeSinceFocus > CONFIG.twinkleDelay) {
            const fadeProgress = Math.min((timeSinceFocus - CONFIG.twinkleDelay) / CONFIG.twinkleFadeIn, 1);
            twinkleIntensity = fadeProgress * fadeProgress * (3 - 2 * fadeProgress);
        }
    }

    gl.useProgram(starProgram);
    gl.uniform2f(starUniforms.resolution, displayWidth, displayHeight);
    gl.uniform2f(starUniforms.parallaxOffset, moveX, moveY);
    gl.uniform1f(starUniforms.time, time);
    gl.uniform1f(starUniforms.twinkleIntensity, twinkleIntensity);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.bindBuffer(gl.ARRAY_BUFFER, starQuadBuffer);
    gl.enableVertexAttribArray(starAttribs.quadPos);
    gl.vertexAttribPointer(starAttribs.quadPos, 2, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.quadPos, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.position);
    gl.enableVertexAttribArray(starAttribs.starPos);
    gl.vertexAttribPointer(starAttribs.starPos, 2, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.starPos, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.size);
    gl.enableVertexAttribArray(starAttribs.size);
    gl.vertexAttribPointer(starAttribs.size, 1, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.size, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.depth);
    gl.enableVertexAttribArray(starAttribs.depth);
    gl.vertexAttribPointer(starAttribs.depth, 1, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.depth, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.color);
    gl.enableVertexAttribArray(starAttribs.color);
    gl.vertexAttribPointer(starAttribs.color, 3, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.color, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.twinklePhase);
    gl.enableVertexAttribArray(starAttribs.twinklePhase);
    gl.vertexAttribPointer(starAttribs.twinklePhase, 1, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.twinklePhase, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffers.twinkleSpeed);
    gl.enableVertexAttribArray(starAttribs.twinkleSpeed);
    gl.vertexAttribPointer(starAttribs.twinkleSpeed, 1, gl.FLOAT, false, 0, 0);
    vertexAttribDivisor(starAttribs.twinkleSpeed, 1);

    drawArraysInstanced(gl.TRIANGLES, 0, 6, starCount);
    gl.disable(gl.BLEND);
}

// ── Animation state machine ───────────────────────────────────────────

function updateIntro(currentTime) {
    if (!isIntroPlaying) return;

    if (introStartTime === null) {
        introStartTime = currentTime;
        nameAnimationStartTime = currentTime;
    }

    const introProgress = Math.min((currentTime - introStartTime) / CONFIG.introDuration, 1);
    animationTime = easeOutSmooth(introProgress) * CONFIG.introDuration;

    const nameProgress = Math.min(introProgress / CONFIG.nameIntroRatio, 1);
    nameAnimationTime = easeOutSmooth(nameProgress) * CONFIG.nameEntranceDuration;

    if (introProgress >= 1) {
        isIntroPlaying = false;
        isNameAnimatingIn = false;
        animationTime = CONFIG.introDuration;
        nameAnimationTime = CONFIG.nameEntranceDuration;
        loopButton.classList.remove('disabled');
    }
}

// Handles name flying in when outside a play cycle (standalone fallback).
// During a cycle, updateCycle drives nameAnimationTime directly.
function updateNameIn(currentTime) {
    if (!isNameAnimatingIn || isIntroPlaying || isPlaying) return;

    if (nameAnimationStartTime === null) nameAnimationStartTime = currentTime;

    const animProgress = Math.min((currentTime - nameAnimationStartTime) / CONFIG.nameEntranceDuration, 1);
    nameAnimationTime = -CONFIG.nameEntranceDuration + easeOutCubic(animProgress) * CONFIG.nameEntranceDuration * 2;

    if (animProgress >= CONFIG.nameCompletionThreshold) {
        isNameAnimatingIn = false;
        nameAnimationTime = CONFIG.nameEntranceDuration;
        loopButton.classList.remove('disabled');
    }
}

// Name flies forward (same direction as background) before play begins.
function updateNameOut(currentTime) {
    if (!isNameAnimatingOut) return;

    if (nameAnimationStartTime === null) nameAnimationStartTime = currentTime;

    const animProgress = Math.min((currentTime - nameAnimationStartTime) / CONFIG.nameEntranceDuration, 1);
    nameAnimationTime = CONFIG.nameEntranceDuration + (animProgress * animProgress) * CONFIG.nameEntranceDuration * 2;

    if (animProgress >= 1) {
        isNameAnimatingOut = false;
        nameAnimationStartTime = null;
        playSegmentStartTime = currentTime;
        cycleStartAnimationTime = animationTime;
        isNameAnimatingIn = true;
    }
}

// Drives the background and name together through one full cycle.
function updateCycle(currentTime) {
    if (isIntroPlaying || (!isPlaying && !isNameAnimatingIn)) {
        if (!isIntroPlaying) lastFrameTime = null;
        return;
    }

    if (isPlaying && !isNameAnimatingOut && playSegmentStartTime !== null) {
        const totalPlayTime = elapsedPlayTime + (currentTime - playSegmentStartTime);
        const cycleProgress = Math.min(totalPlayTime / CONFIG.cycleDuration, 1);

        // Linear phase, then ease into the stop over the final introDuration seconds
        const easeStart = CONFIG.cycleDuration - CONFIG.introDuration;
        let easedProgress;
        if (totalPlayTime < easeStart) {
            easedProgress = totalPlayTime / CONFIG.cycleDuration;
        } else {
            const easeProgress = Math.min((totalPlayTime - easeStart) / CONFIG.introDuration, 1);
            easedProgress = (easeStart / CONFIG.cycleDuration) + easeOutSmooth(easeProgress) * (CONFIG.introDuration / CONFIG.cycleDuration);
        }

        animationTime = cycleStartAnimationTime + easedProgress * CONFIG.cycleDuration;

        // Name flies back in during the eased tail of the cycle
        if (isNameAnimatingIn && totalPlayTime >= easeStart) {
            const nameProgress = Math.min((totalPlayTime - easeStart) / CONFIG.introDuration, 1);
            nameAnimationTime = -CONFIG.nameEntranceDuration + easeOutSmooth(nameProgress) * CONFIG.nameEntranceDuration * 2;
        }

        if (cycleProgress >= 1) {
            isPlaying = false;
            isNameAnimatingIn = false;
            nameAnimationTime = CONFIG.nameEntranceDuration;
            elapsedPlayTime = 0;
            playSegmentStartTime = null;
            loopButton.classList.remove('disabled');
        }
    } else if (lastFrameTime !== null) {
        animationTime += currentTime - lastFrameTime;
    }

    lastFrameTime = currentTime;
}

// ── Render loop ───────────────────────────────────────────────────────

resize();

let resizeTimer = null;
new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
}).observe(canvas.parentElement);

function render(timestamp) {
    const currentTime = timestamp * 0.001;

    updateIntro(currentTime);
    updateNameIn(currentTime);
    updateNameOut(currentTime);
    updateCycle(currentTime);

    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(program);
    gl.enableVertexAttribArray(positionAttributeLocation);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.vertexAttribPointer(positionAttributeLocation, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(resolutionLocation, canvas.width, canvas.height);
    gl.uniform1f(timeLocation, animationTime);
    gl.uniform1f(speedLocation, CONFIG.speed);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (!isPlaying || isNameAnimatingIn || isNameAnimatingOut) {
        drawStarsWebGL(currentTime);
    }

    requestAnimationFrame(render);
}

requestAnimationFrame(render);
